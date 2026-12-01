#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* patchd's features command: Cluster functions asks for waze-on-cluster's
 * opt-in upload settings (hosted_vpp_scale, always_packed) in features.conf,
 * which patchd owns. Each one missing is added; a line the owner set, 0
 * included, is kept; another key or value is refused, nothing written. */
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
function ask(obj) {
    return new Promise(function (resolve, reject) {
        var s = net.connect(SOCK), buf = '';
        s.setEncoding('utf8');
        s.on('connect', function () { s.write(JSON.stringify(obj) + '\n'); });
        s.on('data', function (d) {
            buf += d;
            var i;
            while ((i = buf.indexOf('\n')) >= 0) {
                var m = null;
                try { m = JSON.parse(buf.slice(0, i)); } catch (e) {}
                buf = buf.slice(i + 1);
                if (m && m.ev === 'features-reply') { s.end(); resolve(m); return; }
            }
        });
        s.on('error', reject);
        setTimeout(function () { reject(new Error('no reply to ' + JSON.stringify(obj))); }, 5000);
    });
}
function features() { try { return fs.readFileSync(FEATURES, 'utf8'); } catch (e) { return null; } }

(async function () {
    await start();
    var r = await ask({ cmd: 'features', set: { always_packed: 1, hosted_vpp_scale: 1 } });
    ok('no features.conf: both added', r.ok && r.added.length === 2 && features() === 'always_packed = 1\nhosted_vpp_scale = 1\n', features());
    r = await ask({ cmd: 'features', set: { always_packed: 1, hosted_vpp_scale: 1 } });
    ok('asked again: nothing more written', r.ok && r.added.length === 0 && features() === 'always_packed = 1\nhosted_vpp_scale = 1\n');
    fs.writeFileSync(FEATURES, '# mine\nhosted_vpp_scale = 0\n');
    r = await ask({ cmd: 'features', set: { always_packed: 1, hosted_vpp_scale: 1 } });
    ok('the owner\'s 0 kept, the other added', r.ok && r.added.join() === 'always_packed' && features() === '# mine\nhosted_vpp_scale = 0\nalways_packed = 1\n', features());
    var before = features();
    r = await ask({ cmd: 'features', set: { upload_kb_per_s: 1 } });
    ok('another key: refused, nothing written', !r.ok && features() === before);
    r = await ask({ cmd: 'features', set: { always_packed: 2 } });
    ok('a value other than 0 or 1: refused', !r.ok && features() === before);
    r = await ask({ cmd: 'features' });
    ok('no set: refused', !r.ok && features() === before);
})().catch(function (e) {
    ok('no error: ' + e.message, false);
}).then(function () {
    if (p) p.kill();
    process.stdout.write(passed + '/' + total + ' passed\n');
    if (passed !== total) { process.stdout.write(out); process.exitCode = 1; }
});
