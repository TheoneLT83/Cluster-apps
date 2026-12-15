// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * cpu_report - the CPU report (the Log page's CPU report button): for MS, where the head unit's processor time goes,
 * written to the app's log (so Save logs takes it along) as lines starting "cpu report:".
 *
 *   - every process's share of one core over MS (from /proc: names and numbers only), the apps by their name (their
 *     folder's package.json); then the busiest processes' busiest threads over THREAD_MS;
 *   - this app's own time (process.cpuUsage) and how late its timers ran (the event loop's lag, every LAG_MS);
 *   - what this app drew for the cluster and the HUD: each layer's draws a second and the KB a second it sent
 *     (count(), called by hud_overlay.js and full_map.js).
 *
 *   const r = new CpuReport({ log });   r.start()   r.statusText()   r.busy()   CpuReport.count(layer, bytes)
 *
 * Nothing runs until start(), and a start while one runs does nothing. No profiler: Node's inspector can take the
 * app down on the head unit.
 */
const fs = require('fs');
const path = require('path');

const MS = 60000, THREAD_MS = 1000, LAG_MS = 100, TOP_PROCS = 12, TOP_THREADS = 4;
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
/* every process: { pid: { name, uid, ticks } } */
function snapshot() {
    const out = {};
    let pids = [];
    try { pids = fs.readdirSync(PROC).filter((n) => /^\d+$/.test(n)); } catch (e) { return out; }
    pids.forEach((pid) => {
        const p = stat(PROC + '/' + pid + '/stat');
        if (!p) return;
        const uid = (/^Uid:\s+(\d+)/m.exec(read(PROC + '/' + pid + '/status') || '') || [])[1];
        out[pid] = { name: p.name, uid, ticks: p.ticks };
    });
    return out;
}
/* the threads of pids: { pid: { tid: { name, ticks } } } */
function threads(pids) {
    const out = {};
    pids.forEach((pid) => {
        const t = out[pid] = {};
        let tids = [];
        try { tids = fs.readdirSync(PROC + '/' + pid + '/task'); } catch (e) { tids = []; }
        tids.forEach((tid) => { const x = stat(PROC + '/' + pid + '/task/' + tid + '/stat'); if (x) t[tid] = x; });
    });
    return out;
}
const pctOf = (ticks, ms) => Math.round(ticks * 10 * 1000 / ms) / 10;   // ticks are 1/100 s
/* the processes' shares of one core (%) between two snapshots, busiest first */
function shares(a, b, ms) {
    const byUid = apps();
    const rows = Object.keys(b).filter((pid) => a[pid]).map((pid) => {
        const p = b[pid];
        const name = (p.name === 'node' || /^oap/.test(p.name)) && byUid[p.uid] ? byUid[p.uid] : p.name;
        return { name, pid, pct: pctOf(p.ticks - a[pid].ticks, ms), threads: [] };
    });
    return rows.filter((r) => r.pct >= 0.5).sort((x, y) => y.pct - x.pct);
}
/* each row's busiest threads between two thread snapshots */
function threadShares(rows, a, b, ms) {
    rows.forEach((r) => {
        const x = a[r.pid] || {}, y = b[r.pid] || {};
        if (Object.keys(y).length < 2) return;
        r.threads = Object.keys(y).filter((tid) => x[tid]).map((tid) => ({ name: y[tid].name, pct: pctOf(y[tid].ticks - x[tid].ticks, ms) }))
            .filter((t) => t.pct >= 0.5).sort((p, q) => q.pct - p.pct);
    });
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
        const before = snapshot(), t0 = Date.now(), cpu0 = process.cpuUsage();
        // the event loop's lag: how late a LAG_MS timer runs
        const lag = { n: 0, sum: 0, max: 0 };
        let due = Date.now() + LAG_MS;
        const lagTimer = setInterval(() => {
            const late = Math.max(0, Date.now() - due);
            lag.n += 1; lag.sum += late; lag.max = Math.max(lag.max, late);
            due = Date.now() + LAG_MS;
        }, LAG_MS);
        this.log.info('cpu report: measuring for ' + Math.round(this.ms / 1000) + ' s');
        const tick = setInterval(() => this.onChange(), 1000);
        setTimeout(() => {
            clearInterval(tick);
            clearInterval(lagTimer);
            counting = false;
            const ms = Date.now() - t0, cpu = process.cpuUsage(cpu0);
            let rows = [];
            try { rows = shares(before, snapshot(), ms).slice(0, TOP_PROCS); } catch (e) { this.log.warn('cpu report: ' + (e && e.message || e)); }
            const pids = rows.map((r) => r.pid), th0 = threads(pids), t1 = Date.now();
            setTimeout(() => {
                try {
                    threadShares(rows, th0, threads(pids), Date.now() - t1);
                    this._write(rows, ms, cpu, lag);
                    this.state = 'done';
                } catch (e) { this.log.warn('cpu report: ' + (e && e.message || e)); this.state = 'failed'; }
                this.onChange();
            }, Math.min(THREAD_MS, this.ms));
        }, this.ms);
        this.onChange();
    }

    _write(procs, ms, cpu, lag) {
        const L = (s) => this.log.info('cpu report: ' + s);
        L('over ' + Math.round(ms / 1000) + ' s; ' + (read(PROC + '/loadavg') || '? ? ?').trim().split(' ').slice(0, 3).join(' ') + ' load; % of one core:');
        procs.forEach((p) => {
            L('  ' + p.pct + '% ' + p.name + (p.threads.length ? '  [' + p.threads.slice(0, TOP_THREADS).map((t) => t.name + ' ' + t.pct + '%').join(', ') + ']' : ''));
        });
        const layers = Object.keys(counts).map((k) => ({ k, n: counts[k].n, kb: counts[k].bytes / 1024 })).sort((x, y) => y.kb - x.kb);
        if (layers.length) {
            L('layers drawn (a second): ' + layers.map((l) => l.k + ' ' + (l.n * 1000 / ms).toFixed(1) + 'x ' + Math.round(l.kb * 1000 / ms) + ' KB').join(', '));
        }
        L('this app: ' + Math.round((cpu.user + cpu.system) / (ms * 10)) + '% of one core (user ' + Math.round(cpu.user / (ms * 10)) +
            '%, system ' + Math.round(cpu.system / (ms * 10)) + '%); its timers late ' + (lag.n ? Math.round(lag.sum / lag.n) : 0) + ' ms on average, ' + lag.max + ' ms at most');
    }
}

module.exports = { CpuReport, count, shares };
