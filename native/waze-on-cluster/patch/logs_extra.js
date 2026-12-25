#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/* logs_extra — the parts of the Save logs archive (collect-logs.sh) that
 * are read with care: only read, each file at most CAP bytes, and every text
 * passed through scrub(), which replaces anything shaped like a VIN (17
 * characters) or a short VIN (7) with <VIN>.
 *
 *   node logs_extra.js report <dir>
 *       as the logs service's user, into dir:
 *       patch-record-carplay.json, patch-record-aapd.json
 *                          the patchers' records (patch_record.js)
 *       aa-boot-recovery.json
 *                          the aapd boot recovery's state (recovery.js)
 *       inmem-carplay.json, inmem-aapd.json
 *                          the records of the patches in memory (inmem.js)
 *       inmem-carplay-result.json, inmem-aapd-result.json
 *                          what libwocpatch.so did at the last armed start
 *                          of this boot
 *       restart-record-<n>-<boot id>-<recmgr|crashhandler>.xml
 *                          the restart records the carplay boot step kept
 *                          (recovery.js keepRestartRecords)
 *       deploy.txt         the deploy tool's version; each tool installed
 *                          (/var/opt/<id>/current/component.json: id, kind,
 *                          version); and from the deploy tool's state.json
 *                          the tools' versions and firmware, the apps'
 *                          versions, the restarts pending in this boot and
 *                          the last bounce; and from last-verify.json the
 *                          outcome of its last check of new versions at a
 *                          start (each tool's version, ok or its error, and
 *                          whether it went back). Nothing else of it or of
 *                          the updater: not their tokens, credentials,
 *                          sources, config or backups.
 *       system.txt         how /var/opt is mounted (rw, or ro once the
 *                          head unit prepares to sleep) and its free space
 *                          (df), and for each tool's service (SERVICES) its
 *                          state, its last result and exit status and how
 *                          often systemd restarted it (systemctl show
 *                          NRestarts) in this boot
 *
 *   node logs_extra.js processes <dir>
 *       processes.txt: the unit's load and memory, and every process with its
 *       CPU over PROCESSES_MS, memory, app or service and command line, the
 *       busiest first (processes.js)
 *
 *   node logs_extra.js snapshot [dir]
 *       as root (waze-on-cluster-logs-fw.service before the logs service
 *       starts and at each save it asks for, logs_fw.js, or collect-logs.sh
 *       run by root): BMW's records under
 *       /var/opt/public, which only root reads, into dir (default SNAPSHOT,
 *       made group systemd-journal, mode 2750; files 0640; written into
 *       SNAPSHOT.new and renamed into place whole):
 *       restartInfo-recmgr.xml, restartInfo-crashhandler.xml
 *                          recmgr's and crashhandler's restart records, when
 *                          there (each deletes its own at its start)
 *       recmgr-crashes.txt recmgr_stats.db's modification time and its Crash
 *                          table's newest ROWS rows: key, the application's
 *                          name, crash id (and Timestamp and LC, which recmgr
 *                          leaves empty and 0). Not its UserID column (7
 *                          characters, the size of a short VIN). The
 *                          firmware's sqlite3 opens the database read-only
 *                          (file:...?mode=ro) and is killed after SQLITE_MS.
 *       core-dumps.txt     the names and modification times (UTC) of what
 *                          the crash handler and the kernel keep of crashes
 *                          (DUMPS, two levels deep, at most ENTRIES each),
 *                          never their contents
 *       perf.txt           what uses the CPU and memory, sampled for 3 s: load,
 *                          pressure, the busiest processes by app (their
 *                          uid's folder) and systemd unit, their busiest
 *                          threads, the most memory, node processes' apps
 *                          (perf.js)
 *       coding.txt         the cluster the car is coded with, the name the
 *                          firmware's provider gives it (coding.js), from
 *                          /run/variant/kombi, which only root and the
 *                          provider read
 *       store-updater.log, store-updater.log.1
 *                          the Store's updater's own log (storeLogs)
 *       software.txt       MainApp's version
 *       system.txt         as report's, whose user systemctl does not answer
 *       varopt-open.txt    every file a process holds open on /var/opt, and
 *                          programs running from a deleted file there: the
 *                          pid, fd, read or WRITE, DELETED, the file and the
 *                          command line. One open to write, or deleted,
 *                          keeps /var/opt from its read-only remount, and
 *                          the head unit from its sleep (varOptOpenText)
 *       aapd-crashes.txt   of the crash handler's records of aapd's newest
 *                          CONTEXTS crashes, where it crashed: signal,
 *                          kernel stack, executable mappings, crash ids and
 *                          summary (aapdCrashesText)
 *
 *   node logs_extra.js kombi-net <dir>
 *       kombi-net.txt, when Save logs makes the archive: the head unit's link
 *       to the cluster (KOMBI), whose display service the map needs
 *       (kombiNet): strongSwan's IPsec associations (ipsec statusall) and
 *       its journal, the kernel's IPsec counters, the head unit's TCP and UDP
 *       sockets to it, vsomeipd's journal lines about services coming and
 *       going, and last a ping of it. Each command only reads, with fixed
 *       arguments, no shell, and is killed after NET_MS; SPIs, long hex runs
 *       and hex dumps are left out. Run as root it collects them itself;
 *       otherwise patchd (root) does, asked on its logs socket within
 *       KOMBI_MS; what went wrong when it did not answer. The cluster's fault
 *       codes are not read: that takes diagnostic requests to the cluster.
 *
 *   node logs_extra.js patchd <dir>
 *       patchd-logs.json: patchd's carplay, marker and AVB lines, its DLT
 *       reader's health and its own log, asked on its logs socket
 *       (PATCHD_SOCK, the systemd-journal group's), within PATCHD_MS; what
 *       went wrong when it did not answer
 *
 *   node logs_extra.js incidents <dir>
 *       incidents.txt: the INCIDENT lines of the tools' logs in dir
 *       (cluster-render.log*, waze-on-cluster.log*), each boot the kept
 *       journal in dir saw (kept-journal*: journal-keep's "boot" lines) and
 *       this export,
 *       oldest first, at most INCIDENTS lines
 *
 *   node logs_extra.js summary <dir>
 *       0-summary.txt: what a reader looks for first, taken from the other
 *       files in dir (summaryText): the car's software, the map now, the
 *       versions installed, and the problems the logs hold
 *
 *   node logs_extra.js scrub <from> <to>
 *       every file in from, scrubbed (Scrubber), into to: VINs (any
 *       17-character VIN, and each one found there or in the coding image,
 *       with its last 7 characters, wherever it stands), MAC addresses, IP
 *       addresses outside the car's own ranges, Wi-Fi network names, phone
 *       and device names, USB serial numbers, keys, passwords and tokens; a
 *       .json file's strings one by one. A MAC or IP address becomes a tag the same
 *       within the archive and unlike any other archive's (an HMAC with a
 *       key made for this run). Each file is read up to SCRUB_FILE_MAX; one
 *       that is not text, cannot be read, or is left when SCRUB_MS have
 *       passed is not written, and left-out.txt names it.
 *
 * A source that is absent is left out; one that cannot be read says why in
 * its file. A file cut short of its source says so in its last line. WOC_LOGS_ROOT
 * prefixes every path read (tests).
 *
 * Node 8 on the unit. No dependencies.
 */
var fs = require('fs');
var net = require('net');
var path = require('path');
var crypto = require('crypto');
var cp = require('child_process');

var ROOT = process.env.WOC_LOGS_ROOT || '';
var SNAPSHOT = '/run/waze-on-cluster-logs';
var CAP = 64 * 1024;
/* Read past CAP by this much, so a VIN that crosses CAP is whole when
 * scrubbed; cut to CAP - CUT_NOTE after it, with a note saying so. */
var OVERREAD = 128;
var CUT_NOTE = 64;
var ROWS = 200;
var ENTRIES = 100;
var SQLITE_MS = 2000;
var SIN = '/var/opt/public/sin';
var PATCHD_SOCK = process.env.WOC_PATCH_LOGS_SOCK || '/dev/shm/waze-on-cluster/patch-logs.sock';
var PATCHD_MS = 3000;
var KOMBI_MS = Number(process.env.WOC_KOMBI_MS) || 45000;
var PATCHD_MAX = 8 * 1024 * 1024;
var INCIDENTS = 2000;
var SCRUB_MS = Number(process.env.WOC_SCRUB_MS) || 60000;
var SCRUB_FILE_MAX = 8 * 1024 * 1024;
var CODING = '/dev/shm/rawcodingdata';
var SYSTEMCTL = process.env.WOC_SYSTEMCTL || 'systemctl';
var SERVICES = ['cluster-render', 'waze-on-cluster', 'waze-on-cluster-side', 'waze-on-cluster-patchd', 'waze-on-cluster-journal', 'turn-view', 'mgu-render', 'mgu-updater'];
var SHOW = ['ActiveState', 'SubState', 'Result', 'NRestarts', 'ExecMainStatus', 'ExecMainCode', 'ActiveEnterTimestamp'];
var CMD_MS = 3000;
var OPEN_MAX = 400;
var PROCESSES_MS = Number(process.env.WOC_PROCESSES_MS) || 3000;
var KOMBI = require('./coding.js').KOMBI_DIR;
var CONTEXTS = 3;
var CONTEXT_MAX = 4 * 1024 * 1024;
/* The cluster on the car's internal network, and the tools of the head
 * unit's firmware (BusyBox ping and netstat; strongSwan's stroke, which
 * its ipsec script runs for statusall). */
var KOMBI_ADDR = process.env.WOC_KOMBI_ADDR || '160.48.199.96';
var NET_TOOLS = {
    ping: process.env.WOC_PING || '/bin/ping',
    stroke: process.env.WOC_STROKE || '/usr/libexec/ipsec/stroke',
    netstat: process.env.WOC_NETSTAT || '/bin/netstat',
    journalctl: process.env.WOC_JOURNALCTL || '/bin/journalctl'
};
var NET_MS = Number(process.env.WOC_NET_MS) || 5000;
var NET_LINES = 60;
var NET_JOURNAL_MAX = 2 * 1024 * 1024;
var DUMPS = [SIN + '/crashhandler/coredumps', SIN + '/crashhandler/gpu_hangs', SIN + '/gcd', SIN + '/dlt-cdh', '/var/opt/kerneldump'];

function r(p) { return ROOT + p; }

/* A VIN (17 of A-HJ-NPR-Z0-9, with a letter and a digit) or a short VIN (a
 * letter and 6 digits, or 2 and 5), standing alone: <VIN>. */
var VIN = /(^|[^A-Za-z0-9])([A-HJ-NPR-Z0-9]{17}|[A-Z][0-9]{6}|[A-Z]{2}[0-9]{5})(?![A-Za-z0-9])/gi;
function scrub(text) {
    return String(text).replace(VIN, function (m, pre, tok) {
        if (tok.length === 17 && !(/[0-9]/.test(tok) && /[A-Z]/i.test(tok))) return m;
        return pre + '<VIN>';
    });
}

/* A regular file's first cap + OVERREAD bytes as { text, more } (more: the
 * file holds more than that), never through a link; null when absent;
 * throws when it cannot be read. */
function readSource(file, cap) {
    var st;
    try { st = fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (!st.isFile()) return null;
    var fd = fs.openSync(file, 'r');
    try {
        var b = Buffer.alloc(Math.min(st.size, cap + OVERREAD)), n = fs.readSync(fd, b, 0, b.length, 0);
        return { text: b.slice(0, n).toString('utf8'), more: st.size > n };
    } finally { fs.closeSync(fd); }
}

/* text scrubbed, then cut to cap bytes with a note when it is longer or
 * its source was (more), as a Buffer. */
function redact(text, cap, more) {
    var b = Buffer.from(scrub(text), 'utf8');
    if (b.length <= cap && !more) return b;
    var keep = Math.min(b.length, cap - CUT_NOTE);
    return Buffer.concat([b.slice(0, keep), Buffer.from('\n... (cut at ' + keep + ' bytes)\n')]);
}

function put(dir, name, part) {
    var src = typeof part === 'string' ? { text: part, more: false } : part;
    fs.writeFileSync(path.join(dir, name), redact(src.text, CAP, src.more), { mode: 0o640 });
}

/* Each part [name, text()] into dir: text() (a string or readSource's
 * result) null leaves it out, a throw writes why. */
function writeParts(dir, parts) {
    parts.forEach(function (p) {
        var text;
        try { text = p[1](); } catch (e) { text = '(failed: ' + (e.code || e.message) + ')\n'; }
        if (text !== null) put(dir, p[0], text);
    });
}

function fileText(file) { return function () { return readSource(file, CAP); }; }

function readJson(file) {
    var src = readSource(file, CAP);
    return src === null ? null : JSON.parse(src.text);
}

function iso(ms) { return new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z'); }
function str(v) { return typeof v === 'string' || typeof v === 'number' ? String(v) : '?'; }

/* ---- report ---------------------------------------------------------------- */

function deployText() {
    var out = [], varOpt = r('/var/opt'), v = null;
    try { v = fs.readlinkSync(path.join(varOpt, 'mgu-deploy', 'current')); } catch (e) { /* not installed */ }
    out.push('mgu-deploy ' + (v ? path.basename(v) : 'absent'));
    out.push('tools installed (/var/opt/<id>/current):');
    var names = [];
    try { names = fs.readdirSync(varOpt).sort(); } catch (e) { out.push('  (' + e.code + ')'); }
    names.forEach(function (n) {
        var cur = path.join(varOpt, n, 'current');
        try { if (!fs.lstatSync(cur).isSymbolicLink()) return; } catch (e) { return; }
        var c = null;
        try { c = readJson(path.join(cur, 'component.json')); } catch (e) { out.push('  ' + n + ' (component.json: ' + (e.code || 'not JSON') + ')'); return; }
        if (c && typeof c === 'object') out.push('  ' + str(c.kind) + ' ' + str(c.id) + ' ' + str(c.version));
    });
    var s = null;
    try { s = readJson(path.join(varOpt, 'mgu-deploy', 'state.json')); } catch (e) { out.push('state.json: ' + (e.code || 'not JSON')); }
    if (s && typeof s === 'object') {
        out.push('state.json:');
        var tools = s.tools && typeof s.tools === 'object' ? s.tools : {};
        Object.keys(tools).sort().forEach(function (id) {
            var t = tools[id] || {};
            out.push('  tool ' + id + ' ' + str(t.version) + (t.firmware ? ' firmware ' + str(t.firmware) : '') +
                (t.needsSetup ? ' (needs setup: ' + str(t.needsSetup) + ')' : '') + (t.afterFirmware ? ' (after a firmware update)' : ''));
        });
        var apps = s.apps && typeof s.apps === 'object' ? s.apps : {};
        Object.keys(apps).sort().forEach(function (id) { out.push('  app ' + id + ' ' + str((apps[id] || {}).version)); });
        var boot = require('./boot_id.js').bootId();
        (Array.isArray(s.pending_reboot) ? s.pending_reboot : []).forEach(function (p) {
            if (p && typeof p === 'object' && boot && p.boot === boot) out.push('  pending restart: ' + str(p.id) + ' - ' + str(p.reason));
        });
        if (typeof s.lastBounceAt === 'number' && s.lastBounceAt > 0) out.push('  last bounce: ' + iso(s.lastBounceAt * 1000));
    }
    var lv = null;
    try { lv = readJson(path.join(varOpt, 'mgu-deploy', 'last-verify.json')); } catch (e) { out.push('last-verify.json: ' + (e.code || 'not JSON')); }
    if (lv && typeof lv === 'object') {
        out.push('last check of new versions' + (typeof lv.at === 'number' && lv.at > 0 ? ' ' + iso(lv.at < 1e12 ? lv.at * 1000 : lv.at) : '') + ':');
        (Array.isArray(lv.results) ? lv.results : []).forEach(function (x) {
            if (!x || typeof x !== 'object') return;
            out.push('  ' + str(x.id) + ' ' + str(x.version) + (x.ok ? ' ok' : ' FAILED' + (x.error ? ': ' + str(x.error).slice(0, 200) : '')) +
                (x.rolledBack ? ' (back to ' + str(x.previous) + ')' : ''));
        });
    }
    return out.join('\n') + '\n';
}

/* A command's output (fixed arguments, no shell, killed after CMD_MS), or
 * why there is none. */
function cmdText(file, args) {
    try { return cp.execFileSync(file, args, { timeout: CMD_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return '(' + file + ': ' + (e.code || e.status || e.message) + ')\n' + (e.stdout || ''); }
}

function systemText() {
    var out = ['/var/opt mount:'];
    var mounts = '';
    try { mounts = fs.readFileSync(r('/proc/mounts'), 'utf8'); } catch (e) { out.push('  (' + e.code + ')'); }
    mounts.split('\n').forEach(function (l) { if (l.split(' ')[1] === '/var/opt') out.push('  ' + l); });
    out.push('', 'free space (df -k):', cmdText('df', ['-k', r('/var/opt'), r('/tmp')]).replace(/\n$/, ''), '', 'services (systemctl show):');
    SERVICES.forEach(function (u) {
        var props = {};
        cmdText(SYSTEMCTL, ['show', u + '.service'].concat(SHOW.reduce(function (a, p) { return a.concat(['-p', p]); }, [])))
            .split('\n').forEach(function (l) { var i = l.indexOf('='); if (i > 0) props[l.slice(0, i)] = l.slice(i + 1); });
        if (props.ActiveState === 'inactive' && props.NRestarts === '0' && !props.ActiveEnterTimestamp) return;
        out.push('  ' + u + ': ' + SHOW.filter(function (p) { return props[p] !== undefined && props[p] !== ''; })
            .map(function (p) { return p + '=' + props[p]; }).join(' '));
    });
    return out.join('\n') + '\n';
}

function report(dir) {
    var records = r('/var/opt/waze-on-cluster/restart-records'), names = [];
    try { names = fs.readdirSync(records).filter(function (n) { return /\.xml$/.test(n); }).sort(); } catch (e) { /* none kept */ }
    writeParts(dir, [
        ['patch-record-carplay.json', fileText(r('/usr/bin/carplay.woc-patch.json'))],
        ['patch-record-aapd.json', fileText(r('/usr/bin/aapd.woc-patch.json'))],
        ['aa-boot-recovery.json', fileText(r('/var/opt/waze-on-cluster/aa-boot-recovery.json'))],
        ['inmem-carplay.json', fileText(r('/var/opt/waze-on-cluster/inmem-carplay.json'))],
        ['inmem-aapd.json', fileText(r('/var/opt/waze-on-cluster/inmem-aapd.json'))],
        ['inmem-carplay-result.json', fileText(r('/run/woc-preload/carplay.result'))],
        ['inmem-aapd-result.json', fileText(r('/run/woc-preload/aapd.result'))],
        ['deploy.txt', deployText],
        ['system.txt', systemText],
    ].concat(names.map(function (n) { return ['restart-record-' + n, fileText(path.join(records, n))]; })));
}

/* ---- processes ------------------------------------------------------------- */

function processesFile(dir) {
    require('./processes.js').table({ proc: r('/proc'), state: r('/var/opt/mgu-deploy/state.json'), ms: PROCESSES_MS },
        function (text) { put(dir, 'processes.txt', text); });
}

/* ---- snapshot -------------------------------------------------------------- */

function codingText() {
    var coding = require('./coding.js');
    return coding.statusText(coding.readCoding(r(KOMBI))) + '\n';
}

function crashesText() {
    var db = r(SIN + '/recmgr/recmgr_stats.db'), st;
    try { st = fs.lstatSync(db); } catch (e) { return null; }
    if (!st.isFile()) return null;
    var sql = 'SELECT c.CrashKey, c.Timestamp, a.Name, c.CrashID, c.LC FROM Crash c LEFT JOIN Appl a ON a.ID = c.AppID ' +
        'ORDER BY c.CrashKey DESC LIMIT ' + ROWS + ';';
    var res = cp.spawnSync('sqlite3', ['-header', 'file:' + db + '?mode=ro', sql],
        { cwd: '/', encoding: 'utf8', timeout: SQLITE_MS, killSignal: 'SIGKILL', maxBuffer: 4 * CAP, stdio: ['ignore', 'pipe', 'pipe'] });
    var head = '-- ' + SIN + '/recmgr/recmgr_stats.db, modified ' + iso(st.mtime.getTime()) + '\n' +
        '-- Crash, newest first (at most ' + ROWS + ')\n';
    if (res.error) return head + '(' + (res.error.code === 'ETIMEDOUT' ? 'sqlite3 killed after ' + SQLITE_MS + ' ms' : 'sqlite3: ' + res.error.code) + ')\n';
    return head + (res.stdout || '') + (res.status ? '(sqlite3 exit ' + res.status + ': ' + String(res.stderr || '').trim().slice(0, 300) + ')\n' :
        res.stdout ? '' : '(no rows)\n');
}

function dumpsText() {
    var out = [];
    DUMPS.forEach(function (base) {
        var lines = [];
        function walk(rel, depth) {
            var names;
            try { names = fs.readdirSync(r(base) + rel); } catch (e) {
                if (!rel) { if (e.code !== 'ENOENT') out.push('-- ' + base + '\n(' + e.code + ')'); return; }
                lines.push({ t: 0, s: '(' + e.code + ') ' + rel.slice(1) + '/' });
                return;
            }
            names.forEach(function (n) {
                var st;
                try { st = fs.lstatSync(r(base) + rel + '/' + n); } catch (e) { return; }
                lines.push({ t: st.mtime.getTime(), s: iso(st.mtime.getTime()) + '  ' + (rel + '/' + n).slice(1) + (st.isDirectory() ? '/' : '') });
                if (st.isDirectory() && depth < 2) walk(rel + '/' + n, depth + 1);
            });
            if (!rel) {
                lines.sort(function (a, b) { return b.t - a.t; });
                out.push('-- ' + base + (lines.length > ENTRIES ? ' (the newest ' + ENTRIES + ' of ' + lines.length + ')' : ''));
                lines.slice(0, ENTRIES).forEach(function (l) { out.push(l.s); });
                if (!lines.length) out.push('(empty)');
            }
        }
        walk('', 1);
    });
    return out.join('\n') + '\n';
}

/* The apps' own logs (the idrive7-apps kit's <id>.log and .log.1, in each app's data folder under the app manager's
 * OAP folders): the newest CAP bytes of each, their folders walked APP_DEPTH deep, at most APP_LOGS of them. eDrive,
 * Ambient config and the others log only there. */
var OAP = '/var/opt/public/oap', APP_DEPTH = 5, APP_LOGS = 48;
function tailText(file) {
    return function () {
        var st = fs.lstatSync(file);
        if (!st.isFile()) return null;
        var n = Math.min(st.size, CAP - 200), fd = fs.openSync(file, 'r'), b = Buffer.alloc(n);
        try { fs.readSync(fd, b, 0, n, st.size - n); } finally { fs.closeSync(fd); }
        var text = b.toString('utf8');
        if (n < st.size) text = '-- the last ' + n + ' of ' + st.size + ' bytes\n' + text.slice(text.indexOf('\n') + 1);
        return text;
    };
}
function appLogs() {
    var found = [];
    function walk(dir, depth) {
        var names;
        try { names = fs.readdirSync(dir); } catch (e) { return; }
        names.sort().forEach(function (n) {
            if (found.length >= APP_LOGS) return;
            var f = path.join(dir, n), st;
            try { st = fs.lstatSync(f); } catch (e) { return; }
            if (st.isDirectory() && depth < APP_DEPTH && n !== 'node_modules') walk(f, depth + 1);
            else if (st.isFile() && path.basename(dir) === 'data' && /^[A-Za-z0-9_.-]+\.log(\.1)?$/.test(n)) found.push(f);
        });
    }
    var roots;
    try { roots = fs.readdirSync(r(OAP)).filter(function (n) { return /^oap_\d+$/.test(n); }).sort(); } catch (e) { roots = []; }
    roots.forEach(function (n) { walk(path.join(r(OAP), n), 1); });
    return found.map(function (f) { return ['app-' + path.basename(f), tailText(f)]; });
}
/* The Store's updater's own log and its rotation (updater.conf state_dir): sources, updates, installs and errors. */
function storeLogs() {
    return ['updater.log', 'updater.log.1'].filter(function (n) {
        try { return fs.lstatSync(r('/var/opt/mgu-updater/state/' + n)).isFile(); } catch (e) { return false; }
    }).map(function (n) { return ['store-' + n, tailText(r('/var/opt/mgu-updater/state/' + n))]; });
}
/* MainApp's version. */
function softwareText() {
    var out = [];
    ['oap-mainapp', 'oap-mainapp21'].forEach(function (n) {
        try { out.push(n + ' ' + str(readJson(r('/usr/lib/' + n + '/package.json')).version)); } catch (e) { /* not this one */ }
    });
    return out.length ? out.join('\n') + '\n' : null;
}
/* The crash handler's record of aapd's newest CONTEXTS crashes
 * (dlt-cdh/context.<time>.aapd.<pid>.txt), only what tells where it
 * crashed: its first lines (process, thread, signal), the kernel stack,
 * the executable mappings (where each module was loaded), the crash ids
 * and the summary (the instruction and return addresses, their modules and
 * file offsets). Never its environment, open files, other mappings, memory
 * use or the core dump. */
function aapdCrashesText() {
    var d = r(SIN + '/dlt-cdh'), names, re = /^context\.(\d+)\.aapd\.\d+\.txt$/;
    try { names = fs.readdirSync(d); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    var ctx = names.filter(function (n) { return re.test(n); })
        .sort(function (a, b) { return Number(re.exec(b)[1]) - Number(re.exec(a)[1]); });
    if (!ctx.length) return null;
    return (ctx.length > CONTEXTS ? '-- the newest ' + CONTEXTS + ' of ' + ctx.length + '\n' : '') + ctx.slice(0, CONTEXTS).map(function (n) {
        return '-- ' + n + ' (' + iso(Number(re.exec(n)[1]) * 1000) + ')\n' + contextParts(readSource(path.join(d, n), CONTEXT_MAX));
    }).join('\n');
}
function contextParts(src) {
    if (!src) return '(unreadable)\n';
    var out = [], sect = null, keep = true;
    src.text.split('\n').forEach(function (l) {
        var m = /^==== (.*) ====$/.exec(l);
        if (m) {
            sect = m[1];
            keep = /\/stack>$|\/maps>$|^Crash (Coarse )?ID$|^Summary$/.test(sect);
            if (keep) out.push(l);
        } else if (/^=+$/.test(l)) keep = false;
        else if (sect === null || (keep && (!/\/maps>$/.test(sect) || / r-xp /.test(l)))) out.push(l);
    });
    return out.join('\n') + (src.more ? '(cut at ' + CONTEXT_MAX + ' bytes)\n' : '');
}

/* IPsec SPIs (8 or 16 hex digits with _i, _o or _r, or after "SPI"), hex
 * runs of 16 or more digits and lines holding a hex dump: left out. */
function hideKeys(text) {
    return text.split('\n').filter(function (l) { return !/(^|\s)[0-9a-f]+:(\s+[0-9a-f]{2}){4,}/i.test(l); }).join('\n')
        .replace(/\b[0-9a-f]{8}(?:[0-9a-f]{8})?_[ior]\b\*?/gi, '<spi>')
        .replace(/\b(SPIs?\b[\s:=]*)(?:0x)?[0-9a-f]{8}(?:[0-9a-f]{8})?\b/gi, '$1<spi>')
        .replace(/(0x)?[0-9a-f]{16,}/gi, '<hex>');
}

/* A /proc file, which says it is empty: read until its end, at most CAP. */
function procText(file) {
    var fd;
    try { fd = fs.openSync(file, 'r'); } catch (e) { return '(' + e.code + ')\n'; }
    try {
        var b = Buffer.alloc(CAP), n = 0, k;
        while (n < CAP && (k = fs.readSync(fd, b, n, CAP - n, null)) > 0) n += k;
        return n ? b.slice(0, n).toString('utf8') : '(empty)\n';
    } catch (e) {
        return '(' + (e.code || e.message) + ')\n';
    } finally { fs.closeSync(fd); }
}

/* The last n lines of a tool's output that match re, then how it ended. */
function lastLines(r, re, n) {
    var lines = r.out.split('\n').filter(function (l) { return re.test(l); });
    return (lines.length > n ? '(the last ' + n + ' of ' + lines.length + ')\n' : '') +
        (lines.length ? lines.slice(-n).join('\n') + '\n' : '(none)\n') + r.note;
}

/* A tool's output (stdout and stderr), killed after ms, at most max bytes
 * (more: none), to cb({out, note}); note: how it ended when not with exit
 * 0. Returns the child, so the caller can kill it. */
function runTool(tool, args, ms, max, cb) {
    return cp.execFile(tool, args, { cwd: '/', encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', maxBuffer: max || 4 * CAP },
        function (err, stdout, stderr) {
            var out = String(stdout || '') + String(stderr || '');
            if (!err) return cb({ out: out, note: '' });
            if (/maxBuffer/.test(err.message)) return cb({ out: '', note: '(' + tool + ': more than ' + (max || 4 * CAP) + ' bytes)\n' });
            if (typeof err.code === 'number') return cb({ out: out, note: '(exit ' + err.code + ')\n' });
            if (err.code) return cb({ out: '', note: '(' + tool + ': ' + err.code + ')\n' });
            if (err.killed) return cb({ out: '', note: '(killed after ' + ms + ' ms)\n' });
            cb({ out: out, note: '(' + (err.signal || err.message) + ')\n' });
        });
}

function toolText(r) {
    return (r.out || (r.note ? '' : '(no output)\n')) + r.note;
}

/* kombi-net.txt's text to cb(text): the commands one after another, the
 * ping last (its packets may make strongSwan set up an association).
 * Returns abort(), which kills the command under way and ends it with
 * cb(null). */
function kombiNet(cb) {
    var t = NET_TOOLS, at = KOMBI_ADDR, out = [], child = null, over = false;
    var re = new RegExp('(^|\\s)' + escapeRe(at) + ':');
    var journal = ['-b', '-q', '-o', 'short-precise', '--no-pager', '-n'];
    var steps = [
        ['-- IPsec associations (ipsec statusall; SPIs left out)',
            function (k) { return runTool(t.stroke, ['statusall'], NET_MS, 0, function (r) { k(hideKeys(toolText(r))); }); }],
        ['-- strongSwan\'s journal, this boot (the last ' + NET_LINES + ' lines; SPIs left out)',
            function (k) {
                return runTool(t.journalctl, journal.concat([String(NET_LINES), '-u', 'strongswan', '-u', 'ipseccontroller']), NET_MS, 0,
                    function (r) { k(hideKeys(lastLines(r, /\S/, NET_LINES))); });
            }],
        ['-- the kernel\'s IPsec counters (/proc/net/xfrm_stat)',
            function (k) { k(procText(r('/proc/net/xfrm_stat'))); return null; }],
        ['-- the head unit\'s TCP and UDP sockets to ' + at + ' (netstat -tun)',
            function (k) { return runTool(t.netstat, ['-tun'], NET_MS, 0, function (r) { k(lastLines(r, re, NET_LINES)); }); }],
        ['-- vsomeipd\'s journal, this boot: services coming and going (the last ' + NET_LINES + ')',
            function (k) {
                return runTool(t.journalctl, journal.concat(['3000', '-u', 'vsomeipd']), NET_MS, NET_JOURNAL_MAX,
                    function (r) { k(lastLines(r, /availab|offer|subscri/i, NET_LINES)); });
            }],
        ['-- ping ' + at + ' (2, at most 2 s)',
            function (k) { return runTool(t.ping, ['-c', '2', '-w', '2', at], NET_MS, 0, function (r) { k(toolText(r)); }); }],
    ];
    function next(i) {
        if (over) return;
        if (i === steps.length) { over = true; return cb(out.join('\n')); }
        out.push(steps[i][0]);
        var done = false;
        var started = steps[i][1](function (text) {
            done = true;
            child = null;
            out.push(text);
            next(i + 1);
        });
        if (!done) child = started;   /* a step done at once has started the next one's child */
    }
    next(0);
    return function abort() {
        if (over) return;
        over = true;
        if (child) try { child.kill('SIGKILL'); } catch (e) { /* gone */ }
        cb(null);
    };
}

function snapshot(dir) {
    writeParts(dir, appLogs().concat(storeLogs(), [
        // again as root: systemctl does not answer the logs service's user
        ['system.txt', systemText],
        ['software.txt', softwareText],
        ['restartInfo-recmgr.xml', fileText(r(SIN + '/recmgr/restartInfo.xml'))],
        ['restartInfo-crashhandler.xml', fileText(r(SIN + '/crashhandler/restartInfo.xml'))],
        ['coding.txt', codingText],
        ['recmgr-crashes.txt', crashesText],
        ['core-dumps.txt', dumpsText],
        ['aapd-crashes.txt', aapdCrashesText],
        ['varopt-open.txt', varOptOpenText],
        // what uses the CPU and memory now, by app and unit, and the busiest threads (perf.js)
        ['perf.txt', function () { return require('./perf.js').report(); }],
    ]));
}

/* Every file open on /var/opt and every program running from a deleted
 * file there, from /proc (root reads every process's fds): at most
 * OPEN_MAX lines, then the count. fdinfo's flags are octal, their last digit
 * the access mode: 1 write only, 2 read and write. */
function varOptOpenText() {
    var proc = r('/proc'), out = [], n = 0, pids = [];
    var link = function (f) { try { return fs.readlinkSync(f); } catch (e) { return ''; } };
    try { pids = fs.readdirSync(proc).filter(function (x) { return /^\d+$/.test(x); }).sort(function (a, b) { return a - b; }); } catch (e) { return '(' + e.code + ')\n'; }
    pids.forEach(function (pid) {
        var p = path.join(proc, pid), fds = [], cmd = null;
        try { fds = fs.readdirSync(path.join(p, 'fd')); } catch (e) { /* gone, or a kernel thread */ }
        var line = function (what) {
            if (cmd === null) { try { cmd = fs.readFileSync(path.join(p, 'cmdline'), 'utf8').replace(/\0+$/, '').replace(/\0/g, ' ').slice(0, 100); } catch (e) { cmd = '?'; } }
            if (++n <= OPEN_MAX) out.push('pid ' + pid + ' ' + what + ' [' + cmd + ']');
        };
        var exe = link(path.join(p, 'exe'));
        if (exe.indexOf('/var/opt/') === 0 && / \(deleted\)$/.test(exe)) line('exe DELETED ' + exe);
        fds.filter(function (x) { return /^\d+$/.test(x); }).sort(function (a, b) { return a - b; }).forEach(function (fd) {
            var f = link(path.join(p, 'fd', fd));
            if (f.indexOf('/var/opt/') !== 0) return;
            var fl = '';
            try { fl = (/^flags:\s*([0-7]+)/m.exec(fs.readFileSync(path.join(p, 'fdinfo', fd), 'utf8')) || [])[1] || ''; } catch (e) { /* closed meanwhile */ }
            line('fd ' + fd + ' ' + (/[12]$/.test(fl) ? 'WRITE' : 'read') + (/ \(deleted\)$/.test(f) ? ' DELETED' : '') + ' ' + f);
        });
    });
    return out.concat([n + ' open on /var/opt' + (n > OPEN_MAX ? ' (the first ' + OPEN_MAX + ' listed)' : '')]).join('\n') + '\n';
}

/* The snapshot into SNAPSHOT.new, then renamed into place whole: a copy
 * from SNAPSHOT under way never reads a file half written or emptied. */
function snapshotInPlace() {
    var next = SNAPSHOT + '.new', old = SNAPSHOT + '.old';
    cp.execFileSync('rm', ['-rf', next, old]);
    fs.mkdirSync(next, 0o750);
    fs.chownSync(next, 0, require('./group_dir.js').gid('systemd-journal'));
    fs.chmodSync(next, 0o2750);
    snapshot(next);
    try { fs.renameSync(SNAPSHOT, old); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    fs.renameSync(next, SNAPSHOT);
    cp.execFileSync('rm', ['-rf', old]);
}

/* ---- patchd ---------------------------------------------------------------- */

/* patchd's answer to {"cmd":"logs"} on sock within ms, into file:
 * cb(null) once written. */
function patchdLogs(sock, file, ms, cb) {
    var buf = '', done = false, c = net.connect(sock);
    function finish(why, obj) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        c.destroy();
        var text = obj ? JSON.stringify(obj, null, 1) + '\n' : JSON.stringify({ error: why }) + '\n';
        try { fs.writeFileSync(file, text, { mode: 0o640 }); } catch (e) { return cb(e); }
        cb(null);
    }
    var timer = setTimeout(function () { finish('patchd did not answer in ' + ms + ' ms'); }, ms);
    c.setEncoding('utf8');
    c.on('connect', function () { c.write(JSON.stringify({ cmd: 'logs' }) + '\n'); });
    c.on('data', function (d) {
        buf += d;
        if (buf.length > PATCHD_MAX) return finish('answer past ' + PATCHD_MAX + ' bytes');
        var i;
        while ((i = buf.indexOf('\n')) >= 0) {
            var msg = null;
            try { msg = JSON.parse(buf.slice(0, i)); } catch (e) { /* not a message */ }
            buf = buf.slice(i + 1);
            if (msg && msg.ev === 'logs') return finish(null, msg);
        }
    });
    c.on('error', function (e) { finish('patchd: ' + (e.code || e.message)); });
    c.on('close', function () { finish('patchd closed without an answer'); });
}

/* kombi-net.txt into dir (kombiNet, above), then cb(): collected here as
 * root, otherwise asked of patchd on sock within ms. */
function kombiNetFile(dir, sock, ms, cb) {
    function write(text) {
        try { put(dir, 'kombi-net.txt', text); } catch (e) { /* the archive goes on without it */ }
        cb();
    }
    if (process.getuid && process.getuid() === 0) return kombiNet(write);
    var buf = '', done = false, c = net.connect(sock);
    function finish(text) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        c.destroy();
        write(text);
    }
    var timer = setTimeout(function () { finish('(patchd did not answer in ' + ms + ' ms)\n'); }, ms);
    c.setEncoding('utf8');
    c.on('connect', function () { c.write(JSON.stringify({ cmd: 'kombi-net' }) + '\n'); });
    c.on('data', function (d) {
        buf += d;
        if (buf.length > PATCHD_MAX) return finish('(patchd\'s answer past ' + PATCHD_MAX + ' bytes)\n');
        var i;
        while ((i = buf.indexOf('\n')) >= 0) {
            var msg = null;
            try { msg = JSON.parse(buf.slice(0, i)); } catch (e) { /* not a message */ }
            buf = buf.slice(i + 1);
            if (msg && msg.ev === 'kombi-net' && typeof msg.text === 'string') return finish(msg.text);
        }
    });
    c.on('error', function (e) { finish('(patchd: ' + (e.code || e.message) + ')\n'); });
    c.on('close', function () { finish('(patchd closed without an answer)\n'); });
}

/* ---- incidents --------------------------------------------------------------- */

/* "2026-11-15 06:37:23.000" from ms */
function stamp(ms) { return new Date(ms).toISOString().replace('T', ' ').replace(/Z$/, ''); }

function incidentsText(dir, now) {
    var names = [];
    try { names = fs.readdirSync(dir).sort(); } catch (e) { /* none */ }
    var rows = [], boots = {};
    function each(name, fn) {
        var src = null;
        try { src = readSource(path.join(dir, name), SCRUB_FILE_MAX); } catch (e) { return; }
        if (src) src.text.split('\n').forEach(fn);
    }
    names.forEach(function (n) {
        var tool = /^(cluster-render|waze-on-cluster)\.log(\.\d+)?$/.exec(n);
        if (tool) {
            each(n, function (l) {
                if (!/\bINCIDENT\b/.test(l)) return;
                var m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d(\.\d+)?)Z? ?(.*)$/.exec(l);
                rows.push(m ? { t: m[1] + ' ' + (m[2] + (m[3] ? '' : '.000')).slice(0, 12), s: tool[1] + ': ' + m[4] } : { t: '~', s: tool[1] + ': ' + l });
            });
        } else if (/^kept-journal(\.log(\.\d+)?|-[\w-]+\.log)$/.test(n)) {
            each(n, function (l) {
                var m = /^(\S+Z) (?:.* )?journal-keep: boot (\w+), up (\d+) s$/.exec(l), t = m && Date.parse(m[1]);
                if (!t) return;
                var at = t - Number(m[3]) * 1000;
                if (!boots[m[2]] || at < boots[m[2]]) boots[m[2]] = at;
            });
        }
    });
    Object.keys(boots).forEach(function (id) { rows.push({ t: stamp(boots[id]), s: '-- boot ' + id }); });
    rows.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : 0; });
    rows = rows.slice(-INCIDENTS);
    rows.push({ t: stamp(now), s: '-- this export' });
    return '-- INCIDENT lines of cluster-render.log* and waze-on-cluster.log*, the boots the kept journal saw and this export; ' +
        'oldest first, UTC' + (rows.some(function (r) { return r.t === '~'; }) ? ' (~: no time)' : '') + '\n' +
        rows.map(function (r) { return r.t + ' ' + r.s; }).join('\n') + '\n';
}

/* ---- summary --------------------------------------------------------------- */

var LAST = 3;
/* The archive's first page. Every part is taken from a file already in dir, and one that is absent is left out. */
function summaryText(dir, now) {
    function text(n) { try { var s = readSource(path.join(dir, n), SCRUB_FILE_MAX); return s ? s.text : ''; } catch (e) { return ''; } }
    function find(re, s) { var m = re.exec(s); return m ? m[1] : null; }
    var out = [], deploy = text('deploy.txt'), system = text('system.txt'), names = [];
    try { names = fs.readdirSync(dir).sort(); } catch (e) { /* none */ }
    function part(title, lines) { if (lines.length) out.push(title, lines.map(function (l) { return '  ' + l; }).join('\n'), ''); }
    function versions(kind) {
        var all = {}, m, re = new RegExp('^  ' + kind + ' (\\S+) (\\S+)', 'gm');
        while ((m = re.exec(deploy))) if (!all[m[1]]) all[m[1]] = m[2];
        return Object.keys(all).sort().map(function (id) { return id + ' ' + all[id]; });
    }

    var car = [], fw = find(/ firmware (.+?)(?: \(.*)?$/m, deploy), mainapp = text('software.txt').trim(), kombi = text('coding.txt').trim();
    var room = /^\S+ +(\d+) +\d+ +(\d+) +\d+% +\/var\/opt$/m.exec(system);
    car.push('saved: ' + stamp(now).slice(0, 16) + ' UTC');
    if (fw) car.push('software: ' + fw);
    if (mainapp) car.push('MainApp: ' + mainapp.replace(/\n/g, ', '));
    if (kombi) car.push('cluster: ' + kombi);
    // the cluster enables a HUD's slot (0x323; the F Series' 0x373) only on a car with one
    var slots = text('run-cluster-render-status.txt');
    var hud = /slot 0x3[27]3:? (?:0x[0-9a-f]+ class \d+ map \d+ )?status [12]\b/.test(slots + text('cluster-render.log') + text('cluster-render.log.1')) ? 'yes'
        : /^slot 0x(?:100|200) status [12]:/m.test(slots) && /^slot 0x3[27]3 status 0:/m.test(slots) ? 'no (its slot is off)' : 'not known';
    car.push('HUD: ' + hud);
    if (room) car.push('free space: ' + (room[2] / 1048576).toFixed(1) + ' of ' + (room[1] / 1048576).toFixed(1) + ' GB');
    part('CAR', car);

    var st = null;
    try { st = JSON.parse(text('run-waze-on-cluster-status.json')); } catch (e) { /* not running */ }
    part('MAP NOW', st ? ['cluster: ' + (st.cluster === 0 ? 'off' : [st.state, st.page, st.reason].filter(Boolean).map(str).join(', ')),
        'head-up display: ' + (st.hud ? str(st.hud_state) : 'off')] : ['the map service gave no status']);

    // [last time (or ''), words]
    var bad = [];
    function count(what, rows) { if (rows.length) bad.push(rows.length + ' x ' + what + ', last ' + rows[rows.length - 1].slice(0, 19)); }
    var inc = text('incidents.txt').split('\n');
    count('the cluster map lost', inc.filter(function (l) { return /INCIDENT target (map|panel) lost/.test(l); }));
    count('the head-up display map lost', inc.filter(function (l) { return /INCIDENT target hud lost/.test(l); }));
    count('the head unit started', inc.filter(function (l) { return / -- boot /.test(l); }));
    if (st && /display service not available/.test(str(st.reason))) bad.push('the instrument cluster offers no display now');
    system.split('\n').forEach(function (l) {
        var m = /^  (\S+): ActiveState=(\S+)/.exec(l), n = Number(find(/ NRestarts=(\d+)/, l));
        if (m && (m[2] === 'failed' || n > 0)) bad.push('service ' + m[1] + ': ' + m[2] + (n ? ', restarted ' + n + ' x' : ''));
    });
    deploy.split('\n').forEach(function (l) { if (/ FAILED|pending restart:/.test(l)) bad.push(l.trim()); });
    if (names.indexOf('aapd-crashes.txt') >= 0) bad.push('Android Auto crashed before: aapd-crashes.txt');
    part('PROBLEMS', bad.length ? bad : ['none found']);

    // each log's warnings and errors: how many, and the last ones
    var logs = [];
    names.forEach(function (n) {
        if (!/^(app-|store-|cluster-render\.log|waze-on-cluster\.log)/.test(n) || /\.1$/.test(n)) return;
        var rows = text(n).split('\n').filter(function (l) { return / (WARN|ERROR|E) /.test(l.slice(0, 40)) || (/^store-/.test(n) && /\b(error|failed|refused)\b/i.test(l)); });
        if (!rows.length) return;
        logs.push(n + ': ' + rows.length);
        rows.slice(-LAST).forEach(function (l) { logs.push('  ' + l.slice(0, 200)); });
    });
    part('WARNINGS AND ERRORS IN THE LOGS (the last ' + LAST + ' of each)', logs);
    part('APPS', versions('app'));
    part('COMPONENTS', versions('tool'));
    return out.join('\n');
}

/* ---- scrub ------------------------------------------------------------------- */

var SECRET_KEY = 'token|secret|password|passwd|passphrase|psk|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|session[_-]?id';
var SECRET = new RegExp('((?:' + SECRET_KEY + ')["\']?\\s*[:=]\\s*)(?!(?:Bearer|Basic) <)("[^"\\n]*"?|\'[^\'\\n]*\'?|[^\\s"\',;&<>]{4,})', 'gi');
var BEARER = /\b(Bearer|Basic) [A-Za-z0-9._~+\/=-]{8,}/g;
var PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
var TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;
var LONG = /(^|[^A-Za-z0-9+_-])([A-Za-z0-9+_-]{32,}={0,2})(?![A-Za-z0-9+_=-])/g;
var MAC = /(?:[0-9A-Fa-fXx]{2}:){5,}[0-9A-Fa-fXx]{2}|(^|[^0-9A-Za-z-])((?:[0-9A-Fa-f]{2}-){5}[0-9A-Fa-f]{2})(?![0-9A-Za-z-])/g;
var IP4 = /(^|[^0-9A-Za-z.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z]|\.\d)/g;
var IP6 = /(^|[^0-9A-Za-z.])([0-9A-Fa-f]{0,4}(?::[0-9A-Fa-f]{0,4}){2,7})(?![0-9A-Za-z:])/g;
var SSID = /(\b(?:ssid|network name)\b["']?\s*[:=]?\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;"'<>]+)/gi;
var DEVICE_KEY = '(?:device ?name|friendly ?name|phone ?name|bt ?name|bluetooth ?name|local ?name|remote ?name|owner ?name|user ?name)';
var DEVICE_FIELD = new RegExp('(\\b' + DEVICE_KEY + '\\b["\']?\\s*[:=]\\s*)("[^"\\n]*"|\'[^\'\\n]*\'|[^,;\\n]+)', 'gi');
var DEVICE_OWNED = /[^\s"',;:()\[\]<>]{1,40}['\u2019]s\s+(?:iPhone|iPad|Galaxy|Pixel|Phone|phone|Android|Xperia|OnePlus|Xiaomi|Redmi|Huawei|Honor|Nokia|Motorola)\b[^\s,;"'()\]\\]{0,40}/g;
var DEVICE_OF = /\b(?:iPhone|iPad|Galaxy|Pixel)\s+(?:de la|de|von|di|van|da|du|of|od)\s+[^\s,;"'()\]<>\\]{1,40}/g;
var SERIAL = /(\bSerial ?(?:Number|No)?\s*[:=]\s*)[^\s,;"'<>]+/gi;
/* JSON keys whose string value is a name or a secret as a whole */
var KEY_SSID = /^(ssid|network ?name)$/i, KEY_DEVICE = new RegExp('^' + DEVICE_KEY + '$', 'i'), KEY_SECRET = new RegExp('(?:' + SECRET_KEY + ')$', 'i');
var VIN_UPPER = /(^|[^A-Za-z0-9])([A-HJ-NPR-Z0-9]{17})(?![A-Za-z0-9])/g;
/* as scrub()'s VIN, in upper case only: a log's lower-case words of a
 * letter and 6 digits are no VIN */
var VIN_LOG = /(^|[^A-Za-z0-9])([A-HJ-NPR-Z0-9]{17}|[A-Z][0-9]{6}|[A-Z]{2}[0-9]{5})(?![A-Za-z0-9])/g;

function internal4(a, b) {
    return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
        (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || (a === 160 && b >= 48 && b <= 51);
}

/* Shaped like a random key: upper and lower case and digits, the kind
 * changing between most neighbours (a name's words change it seldom). */
function random(tok) {
    if (!/[A-Z]/.test(tok) || !/[a-z]/.test(tok) || !/[0-9]/.test(tok)) return false;
    function kind(c) { return /[A-Z]/.test(c) ? 1 : /[a-z]/.test(c) ? 2 : /[0-9]/.test(c) ? 3 : 4; }
    var changes = 0;
    for (var i = 1; i < tok.length; i++) if (kind(tok[i]) !== kind(tok[i - 1])) changes++;
    return changes / (tok.length - 1) >= 0.45;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* Scrubs texts with a key of its own (or key, tests). */
function Scrubber(key) {
    this.key = key || crypto.randomBytes(16);
    this.vins = [];
    this.known = null;
}
Scrubber.prototype.tag = function (kind, value) {
    return '<' + kind + '-' + crypto.createHmac('sha256', this.key).update(kind + ' ' + value.toLowerCase()).digest('hex').slice(0, 6) + '>';
};
/* Remembers the VINs text holds (a letter and a digit among 17 of
 * A-HJ-NPR-Z0-9, upper case), at most 16. */
Scrubber.prototype.learn = function (text) {
    var m, self = this;
    VIN_UPPER.lastIndex = 0;
    while ((m = VIN_UPPER.exec(text)) && self.vins.length < 16) {
        var v = m[2];
        if (/[0-9]/.test(v) && /[A-Z]/.test(v) && self.vins.indexOf(v) < 0) self.vins.push(v);
    }
    this.known = null;
};
Scrubber.prototype.text = function (t) {
    var self = this;
    if (this.vins.length && !this.known) {
        this.known = new RegExp(this.vins.map(function (v) { return escapeRe(v) + '|' + escapeRe(v.slice(-7)); }).join('|'), 'gi');
    }
    t = String(t);
    if (this.known) t = t.replace(this.known, '<VIN>');
    t = t.replace(PEM, '<PRIVATE KEY>').replace(BEARER, '$1 <SECRET>').replace(TOKEN, '<TOKEN>').replace(SECRET, function (m, pre, v) {
        return pre + (v[0] === '"' ? '"<SECRET>"' : v[0] === "'" ? "'<SECRET>'" : '<SECRET>');
    }).replace(SERIAL, '$1<SERIAL>');
    t = t.replace(VIN_LOG, function (m, pre, tok) {
        return tok.length === 17 && !(/[0-9]/.test(tok) && /[A-Z]/.test(tok)) ? m : pre + '<VIN>';
    });
    t = t.replace(MAC, function (m, pre, mac) { return mac ? pre + self.tag('MAC', mac) : self.tag('MAC', m); });
    t = t.replace(IP4, function (m, pre, a, b, c, d, at, all) {
        a = Number(a); b = Number(b);
        if (a > 255 || b > 255 || Number(c) > 255 || Number(d) > 255 || internal4(a, b)) return m;
        if (/(^|[^A-Za-z])(version|ver|v)[\s=:]*$/i.test(all.slice(Math.max(0, at - 12), at + pre.length))) return m;
        return pre + self.tag('IP', [a, b, c, d].join('.'));
    });
    t = t.replace(IP6, function (m, pre, ip) {
        var groups = ip.split(':');
        if (ip.indexOf('::') < 0 && groups.length !== 8) return m;
        if (ip.indexOf(':::') >= 0 || groups.some(function (g) { return g.length > 4; })) return m;
        if (/^ff/i.test(ip) || ip === '::1' || ip === '::' || !/[0-9a-f]/i.test(ip)) return m;
        return pre + self.tag('IP', ip);
    });
    t = t.replace(SSID, function (m, pre, v) { return pre + (v[0] === '"' ? '"<SSID>"' : v[0] === "'" ? "'<SSID>'" : '<SSID>'); });
    t = t.replace(DEVICE_FIELD, function (m, pre, v) {
        return /^<[A-Z]+(-[0-9a-f]+)?>$/.test(v.trim()) ? m : pre + (v[0] === '"' ? '"<DEVICE>"' : v[0] === "'" ? "'<DEVICE>'" : '<DEVICE>');
    });
    t = t.replace(DEVICE_OWNED, '<DEVICE>').replace(DEVICE_OF, '<DEVICE>');
    t = t.replace(LONG, function (m, pre, tok) { return random(tok) ? pre + '<TOKEN>' : m; });
    return t;
};

/* JSON text with each string scrubbed on its own (escaped quotes would
 * hide a value from the text's patterns), a name or secret field's value
 * replaced whole; null when text is not JSON. */
Scrubber.prototype.json = function (text) {
    var self = this, v;
    try { v = JSON.parse(text); } catch (e) { return null; }
    function walk(x, key) {
        if (typeof x === 'string') {
            return KEY_SSID.test(key) ? '<SSID>' : KEY_DEVICE.test(key) ? '<DEVICE>' : KEY_SECRET.test(key) ? '<SECRET>' : self.text(x);
        }
        if (Array.isArray(x)) return x.map(function (y) { return walk(y, key); });
        if (x && typeof x === 'object') {
            var o = {};
            Object.keys(x).forEach(function (k) { o[self.text(k)] = walk(x[k], k); });
            return o;
        }
        return x;
    }
    return JSON.stringify(walk(v, ''), null, /\n/.test(text.trim()) ? 1 : 0) + '\n';
};

function monoMs() { var t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/* The order files are scrubbed in, so one out of the time budget is the
 * least needed: by name, the journal keeper's samples last, newest first
 * (samples.log, .1, .2 ...), as they are the largest. */
var SAMPLES = /^samples\.log(?:\.(\d+))?$/;
function scrubOrder(names) {
    function rank(n) { var m = SAMPLES.exec(n); return m ? 1 + Number(m[1] || 0) : 0; }
    return names.slice().sort(function (a, b) { return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0); });
}

/* Every file in from, scrubbed, into to (see the top). Streams one file at
 * a time across two passes (pass 1 learns VINs, pass 2 scrubs and writes)
 * so peak memory stays bounded to a single file. */
function scrubDir(from, to, budgetMs) {
    var t0 = monoMs(), left = [], s = new Scrubber(), names = [];
    try { names = scrubOrder(fs.readdirSync(from)); } catch (e) { /* nothing */ }
    var status = {};
    try { s.learn(fs.readFileSync(r(CODING), 'latin1')); } catch (e) { /* no coding image */ }
    function read(n) {
        var st = fs.lstatSync(path.join(from, n));
        if (!st.isFile()) return null;
        var fd = fs.openSync(path.join(from, n), 'r');
        try {
            var b = Buffer.alloc(Math.min(st.size, SCRUB_FILE_MAX)), got = fs.readSync(fd, b, 0, b.length, 0);
            b = b.slice(0, got);
            if (b.indexOf(0) >= 0) throw new Error('not text');
            return { text: b.toString('utf8'), more: st.size > got };
        } finally { fs.closeSync(fd); }
    }
    for (var i = 0; i < names.length; i++) {
        var n = names[i];
        if (monoMs() - t0 > budgetMs) break;
        if (s.vins.length >= 16) { status[n] = 'pending'; continue; }
        try {
            var src = read(n);
            if (src) { s.learn(src.text); status[n] = 'ok'; }
            else status[n] = null;
        } catch (e) { status[n] = { error: e.code || e.message }; }
    }
    for (var j = 0; j < names.length; j++) {
        var name = names[j], st = status[name];
        if (st === null) continue;
        if (!st) { left.push(name + ': not scrubbed within ' + budgetMs / 1000 + ' s'); continue; }
        if (st.error) { left.push(name + ': ' + st.error); continue; }
        if (monoMs() - t0 > budgetMs) { left.push(name + ': not scrubbed within ' + budgetMs / 1000 + ' s'); continue; }
        try {
            var src2 = read(name);
            if (!src2) continue;
            var out = /\.json$/.test(name) && !src2.more ? s.json(src2.text) : null;
            if (out === null) out = s.text(src2.text) + (src2.more ? '\n... (cut at ' + SCRUB_FILE_MAX + ' bytes)\n' : '');
            fs.writeFileSync(path.join(to, name), out, { mode: 0o640 });
        } catch (e) {
            try { fs.unlinkSync(path.join(to, name)); } catch (e2) { /* none */ }
            left.push(name + ': ' + (e.code || e.message));
        }
    }
    if (left.length) fs.writeFileSync(path.join(to, 'left-out.txt'), '-- left out of the archive, not scrubbed\n' + left.join('\n') + '\n', { mode: 0o640 });
}

if (require.main === module) {
    var cmd = process.argv[2], dir = process.argv[3];
    if (cmd === 'report' && dir) report(dir);
    else if (cmd === 'processes' && dir) processesFile(dir);
    else if (cmd === 'snapshot' && dir) snapshot(dir);
    else if (cmd === 'snapshot') snapshotInPlace();
    else if (cmd === 'kombi-net' && dir) kombiNetFile(dir, PATCHD_SOCK, KOMBI_MS, function () {});
    else if (cmd === 'patchd' && dir) patchdLogs(PATCHD_SOCK, path.join(dir, 'patchd-logs.json'), PATCHD_MS, function (e) { if (e) process.exit(1); });
    else if (cmd === 'incidents' && dir) fs.writeFileSync(path.join(dir, 'incidents.txt'), incidentsText(dir, Date.now()), { mode: 0o640 });
    else if (cmd === 'summary' && dir) fs.writeFileSync(path.join(dir, '0-summary.txt'), summaryText(dir, Date.now()), { mode: 0o640 });
    else if (cmd === 'scrub' && dir && process.argv[4]) scrubDir(dir, process.argv[4], SCRUB_MS);
    else {
        process.stderr.write('usage: logs_extra.js report <dir> | processes <dir> | snapshot [dir] | kombi-net <dir> | patchd <dir> | incidents <dir> | summary <dir> | scrub <from> <to>\n');
        process.exit(2);
    }
}

module.exports = { scrub: scrub, readSource: readSource, redact: redact, report: report, snapshot: snapshot, CAP: CAP, ROWS: ROWS, ENTRIES: ENTRIES, SQLITE_MS: SQLITE_MS,
    Scrubber: Scrubber, scrubDir: scrubDir, scrubOrder: scrubOrder, incidentsText: incidentsText, summaryText: summaryText, patchdLogs: patchdLogs, PATCHD_MS: PATCHD_MS,
    kombiNet: kombiNet };
