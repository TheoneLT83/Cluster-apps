// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * cpu_report - the CPU report (the Log page's CPU report button): for MS, where the head unit's processor time goes,
 * written to the app's log (so Save logs takes it along) as lines starting "cpu report:".
 *
 *   - every process's and its busiest threads' share of one core (from /proc: names and numbers only), the apps by
 *     their name (their folder's package.json);
 *   - this app's own functions by the time they took themselves (Node's sampling profiler, inspector), and its time
 *     in the garbage collector;
 *   - what this app drew for the cluster and the HUD: each layer's draws a second and the KB a second it sent
 *     (count(), called by hud_overlay.js and full_map.js).
 *
 *   const r = new CpuReport({ log });   r.start()   r.statusText()   r.busy()   CpuReport.count(layer, bytes)
 *
 * Nothing runs until start(); the profiler samples every SAMPLE_US while it does, and stops with the report.
 */
const fs = require('fs');
const path = require('path');

const MS = 60000, SAMPLE_US = 4000, TOP_PROCS = 12, TOP_THREADS = 4, TOP_FUNCS = 25;
const PROC = '/proc', OAP = '/var/opt/public/oap';

const counts = {};
let counting = false;
/* A layer drawn: its name, the bytes sent (while a report runs; else nothing). */
function count(layer, bytes) {
    if (!counting) return;
    const c = counts[layer] || (counts[layer] = { n: 0, bytes: 0 });
    c.n += 1;
    c.bytes += bytes || 0;
}

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return null; } };
/* a /proc stat: { name, ticks } */
function stat(file) {
    const s = read(file);
    if (!s) return null;
    const a = s.indexOf('('), b = s.lastIndexOf(')');
    if (a < 0 || b < a) return null;
    const f = s.slice(b + 2).split(' ');
    return { name: s.slice(a + 1, b).replace(/[^\x21-\x7e]/g, '_'), ticks: Number(f[11]) + Number(f[12]) };
}
/* the apps by uid, from their folders */
function apps() {
    const out = {};
    let names = [];
    try { names = fs.readdirSync(OAP); } catch (e) { return out; }
    names.forEach((n) => {
        const m = /^oap_(\d+)$/.exec(n);
        if (!m) return;
        let name = n;
        try { name = JSON.parse(read(path.join(OAP, n, 'source', 'package.json')) || '{}').name || n; } catch (e) { /* the folder's */ }
        out[m[1]] = String(name).replace(/[^\w.@/-]/g, '_').slice(0, 48);
    });
    return out;
}
/* every process and thread: { pid: { name, uid, ticks, threads: { tid: { name, ticks } } } } */
function snapshot() {
    const out = {};
    let pids = [];
    try { pids = fs.readdirSync(PROC).filter((n) => /^\d+$/.test(n)); } catch (e) { return out; }
    pids.forEach((pid) => {
        const p = stat(PROC + '/' + pid + '/stat');
        if (!p) return;
        const uid = (/^Uid:\s+(\d+)/m.exec(read(PROC + '/' + pid + '/status') || '') || [])[1];
        const threads = {};
        let tids = [];
        try { tids = fs.readdirSync(PROC + '/' + pid + '/task'); } catch (e) { tids = []; }
        if (tids.length > 1) tids.forEach((tid) => { const t = stat(PROC + '/' + pid + '/task/' + tid + '/stat'); if (t) threads[tid] = t; });
        out[pid] = { name: p.name, uid, ticks: p.ticks, threads };
    });
    return out;
}
/* the processes' and threads' shares of one core (%) between two snapshots, busiest first */
function shares(a, b, ms) {
    const byUid = apps(), pct = (t) => Math.round(t * 10 * 1000 / ms) / 10;   // ticks are 1/100 s
    const rows = Object.keys(b).filter((pid) => a[pid]).map((pid) => {
        const p = b[pid], q = a[pid];
        const name = (p.name === 'node' || /^oap/.test(p.name)) && byUid[p.uid] ? byUid[p.uid] : p.name;
        const threads = Object.keys(p.threads).filter((tid) => q.threads[tid])
            .map((tid) => ({ name: p.threads[tid].name, pct: pct(p.threads[tid].ticks - q.threads[tid].ticks) }))
            .filter((t) => t.pct >= 0.5).sort((x, y) => y.pct - x.pct);
        return { name, pid, pct: pct(p.ticks - q.ticks), threads };
    });
    return rows.filter((r) => r.pct >= 0.5).sort((x, y) => y.pct - x.pct);
}
/* the profile's functions by self time: [{ name, where, ms }], and the total ms profiled */
function functions(profile) {
    const nodes = {}, self = {};
    (profile.nodes || []).forEach((n) => { nodes[n.id] = n; });
    const samples = profile.samples || [], deltas = profile.timeDeltas || [];
    let total = 0;
    samples.forEach((id, i) => {
        const n = nodes[id], d = (deltas[i] || 0) / 1000;
        if (!n) return;
        const cf = n.callFrame || {}, file = String(cf.url || '').split('/').pop();
        const key = (cf.functionName || '(anonymous)') + (file ? ' ' + file + ':' + (cf.lineNumber + 1) : '');
        self[key] = (self[key] || 0) + d;
        total += d;
    });
    return { total, rows: Object.keys(self).map((k) => ({ key: k, ms: self[k] })).sort((x, y) => y.ms - x.ms) };
}

class CpuReport {
    constructor(o) {
        this.log = o.log;
        this.ms = o.ms || MS;
        this.state = 'idle';
        this.until = 0;
        this.onChange = o.onChange || (() => {});
    }

    busy() { return this.state === 'running'; }

    statusText() {
        if (this.state === 'running') return 'Measuring the CPU: ' + Math.max(0, Math.ceil((this.until - Date.now()) / 1000)) + ' s';
        if (this.state === 'done') return 'CPU report in the log: Save logs to send it';
        if (this.state === 'failed') return 'CPU report failed: see the log';
        return 'CPU report: 60 s with the map and the info bar as you use them';
    }

    start() {
        if (this.busy()) return;
        this.state = 'running';
        this.until = Date.now() + this.ms;
        Object.keys(counts).forEach((k) => delete counts[k]);
        counting = true;
        const before = snapshot(), t0 = Date.now();
        let session = null;
        try {
            const inspector = require('inspector');
            session = new inspector.Session();
            session.connect();
            session.post('Profiler.enable');
            session.post('Profiler.setSamplingInterval', { interval: SAMPLE_US });
            session.post('Profiler.start');
        } catch (e) { session = null; this.log.info('cpu report: no profiler here (' + (e && e.message || e) + '): processes only'); }
        this.log.info('cpu report: measuring for ' + Math.round(this.ms / 1000) + ' s');
        const tick = setInterval(() => this.onChange(), 1000);
        setTimeout(() => {
            clearInterval(tick);
            counting = false;
            const done = (profile) => {
                try { this._write(shares(before, snapshot(), Date.now() - t0), profile, Date.now() - t0); this.state = 'done'; } catch (e) {
                    this.log.warn('cpu report: ' + (e && e.message || e)); this.state = 'failed';
                }
                if (session) try { session.disconnect(); } catch (e) { /* gone */ }
                this.onChange();
            };
            if (!session) return done(null);
            session.post('Profiler.stop', (err, r) => done(err ? null : r && r.profile));
        }, this.ms);
        this.onChange();
    }

    _write(procs, profile, ms) {
        const L = (s) => this.log.info('cpu report: ' + s);
        L('over ' + Math.round(ms / 1000) + ' s; ' + read(PROC + '/loadavg').trim().split(' ').slice(0, 3).join(' ') + ' load; % of one core:');
        procs.slice(0, TOP_PROCS).forEach((p) => {
            L('  ' + p.pct + '% ' + p.name + (p.threads.length ? '  [' + p.threads.slice(0, TOP_THREADS).map((t) => t.name + ' ' + t.pct + '%').join(', ') + ']' : ''));
        });
        const layers = Object.keys(counts).map((k) => ({ k, n: counts[k].n, kb: counts[k].bytes / 1024 })).sort((x, y) => y.kb - x.kb);
        if (layers.length) {
            L('layers drawn (a second): ' + layers.map((l) => l.k + ' ' + (l.n * 1000 / ms).toFixed(1) + 'x ' + Math.round(l.kb * 1000 / ms) + ' KB').join(', '));
        }
        if (!profile) return;
        const f = functions(profile), pct = (v) => (f.total ? Math.round(v * 1000 / f.total) / 10 : 0);
        const special = (k) => /^\((idle|program|garbage collector|root)\)/.test(k);
        const idle = f.rows.filter((r) => /^\(idle\)/.test(r.key)).reduce((s, r) => s + r.ms, 0);
        const gc = f.rows.filter((r) => /^\(garbage collector\)/.test(r.key)).reduce((s, r) => s + r.ms, 0);
        L('this app: busy ' + pct(f.total - idle) + '% of its time, garbage collector ' + pct(gc) + '%; its functions by their own time:');
        f.rows.filter((r) => !special(r.key)).slice(0, TOP_FUNCS).forEach((r) => L('  ' + pct(r.ms) + '% ' + r.key));
    }
}

module.exports = { CpuReport, count, functions, shares };
