#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/* patchd's cp-zoom command: CarPlay's map zoom is saved (cp-zoom in its
 * state folder) and in every status with the zooms offered; a zoom not
 * offered, or a second change within the spacing, is refused, nothing
 * written. Without a CarPlay patch nothing is planned. */
'use strict';
var cp = require('child_process');
var fs = require('fs');
var net = require('net');
var path = require('path');
var tmp = require('./tmp.js');

var PATCHD = path.join(__dirname, '..', 'patchd.js');
var dir = tmp.dir();
var SOCK = path.join(dir, 'sock', 'patch.sock');
var CONF = path.join(dir, 'waze-on-cluster.local.conf');
var FEATURES = path.join(dir, 'features.conf');
fs.writeFileSync(CONF, 'upload_kb_per_s = 3000\n');

var ENV = Object.assign({}, process.env, {
    WOC_PATCH_SOCK: SOCK,
    WOC_PATCH_GROUP: '',
    WOC_LOCAL_CONF: CONF,
    WOC_STATE_DIR: dir,
    WOC_CARPLAY: path.join(dir, 'no-carplay'),
    WOC_STREAM_STATE: path.join(dir, 'no-stream.json'),
    WOC_RESYNC_FILE: path.join(dir, 'resync.json'),
    WOC_RECMGR_CONF: path.join(dir, 'no-recmgr'),
    WOC_RECMGR_AT_BOOT: path.join(dir, 'no-recmgr-at-boot.json'),
    WOC_PROC_STAT: path.join(dir, 'no-stat'),
    WOC_BOOT_ID: path.join(dir, 'no-boot-id'),
    WOC_MOUNT: path.join(dir, 'no-mount'),
    WOC_PROC_MOUNTS: path.join(dir, 'no-mounts'),
    WOC_CAPTURE_SOCK: path.join(dir, 'no-capture.sock'),
    WOC_DLT_RECEIVE: path.join(dir, 'no-dlt-receive'),
    WOC_DLT_RETRY_MS: '600000',
    WOC_REMOUNT_LOCK: path.join(dir, 'remount.lock'),
    WOC_DENSITY_SPACING_MS: '5000',
});
var out = '';
var p = null;
var passed = 0, total = 0;
function ok(name, cond, detail) {
    total++;
    if (cond) passed++;
    process.stdout.write((cond ? 'ok   ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' (' + detail + ')') + '\n');
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function start() {
    p = cp.spawn(process.execPath, [PATCHD], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', function (d) { out += d; });
    p.stderr.on('data', function (d) { out += d; });
    for (var t = 0; t < 5000 && out.indexOf('patchd listening') < 0; t += 50) await sleep(50);
}
/* What patchd sends in the ms after obj: refusals and statuses. */
function ask(obj, ms) {
    return new Promise(function (resolve, reject) {
        var s = net.connect(SOCK), buf = '', got = [];
        s.setEncoding('utf8');
        s.on('connect', function () { setTimeout(function () { s.write(JSON.stringify(obj) + '\n'); }, 300); });
        s.on('data', function (d) {
            buf += d;
            var i;
            while ((i = buf.indexOf('\n')) >= 0) {
                try { got.push(JSON.parse(buf.slice(0, i))); } catch (e) {}
                buf = buf.slice(i + 1);
            }
        });
        s.on('error', reject);
        setTimeout(function () { s.end(); resolve(got); }, (ms || 1200) + 300);
    });
}
function saved() { try { return fs.readFileSync(path.join(dir, 'cp-zoom'), 'utf8'); } catch (e) { return null; } }
function last(got, ev) { return got.filter(function (m) { return m.ev === ev; }).pop() || null; }

(async function () {
    await start();
    var g = await ask({ cmd: 'status' }), st = last(g, 'status');
    ok('nothing chosen: zoom 100 of 100, 133, 176', st && st.zoom === 100 && JSON.stringify(st.zooms) === '[100,133,176]', JSON.stringify(st));
    g = await ask({ cmd: 'cp-zoom', value: 200 });
    ok('200: refused, nothing saved', /zoom must be 100, 133, 176/.test((last(g, 'refused') || {}).reason) && saved() === null, JSON.stringify(g));
    g = await ask({ cmd: 'cp-zoom', value: 176 });
    st = last(g, 'status');
    ok('176: saved, in the status, no plan without a patch', !last(g, 'refused') && saved() === '176\n' && st && st.zoom === 176 &&
        !fs.existsSync(path.join(dir, 'inmem')), JSON.stringify(g));
    g = await ask({ cmd: 'cp-zoom', value: 133 });
    ok('again at once: refused, 176 kept', /changed moments ago/.test((last(g, 'refused') || {}).reason) && saved() === '176\n', JSON.stringify(g));
    await sleep(5000);
    g = await ask({ cmd: 'cp-zoom', value: 100 });
    ok('after the spacing: 100 saved', !last(g, 'refused') && saved() === '100\n' && last(g, 'status').zoom === 100, JSON.stringify(g));
    fs.writeFileSync(path.join(dir, 'cp-zoom'), '150\n');
    g = await ask({ cmd: 'status' });
    ok("an earlier release's 150: read as 133", last(g, 'status').zoom === 133, JSON.stringify(g));
    p.kill();
    process.stdout.write(passed + '/' + total + ' passed\n');
    process.exit(passed === total ? 0 : 1);
})().catch(function (e) { if (p) p.kill(); process.stdout.write('FAIL ' + e.stack + '\n' + out); process.exit(1); });
