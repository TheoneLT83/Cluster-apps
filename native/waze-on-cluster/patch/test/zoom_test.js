#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/* CarPlay's map zoom (carplay_patch.js --zoom) on a synthetic carplay build:
 * each zoom advertises its size at the same pixel density (ZOOMS), reads
 * back as our patch with the default safe area scaled to it, and the wrong
 * uses of --zoom are refused before any plan.
 *
 *   node zoom_test.js
 */
'use strict';

require('./head_unit_env.js');

var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var tmp = require('./tmp.js');
var synthetic = require('./synthetic_carplay.js');

var PATCHER = path.join(__dirname, '..', 'carplay_patch.js');
var fails = 0;
function ok(name, cond, detail) {
    process.stdout.write((cond ? 'ok   ' : 'FAIL ') + name + (detail !== undefined && !cond ? '  — ' + detail : '') + '\n');
    if (!cond) fails++;
}
function run(args) {
    var r = cp.spawnSync(process.execPath, [PATCHER].concat(args), { encoding: 'utf8' });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

var dir = tmp.dir(), tgt = path.join(dir, 'carplay'), out = path.join(dir, 'carplay.plan');
fs.writeFileSync(tgt, synthetic.build({}).buf, { mode: 0o755 });
function plan(extra) {
    try { fs.unlinkSync(out); } catch (e) {}
    var r = run(['plan', '--panel', 'high', '--target', tgt, '--out', out, '--unproven'].concat(extra));
    r.planned = fs.existsSync(out);
    return r;
}

[['100', '1088x480 at 138x61mm, safe 8x368 at 534,72'],
 ['133', '1452x640 at 184x81mm, safe 10x491 at 713,96'],
 ['176', '1920x848 at 244x108mm, safe 14x650 at 942,127']].forEach(function (c) {
    var r = plan(['--zoom', c[0]]);
    ok('--zoom ' + c[0] + ': planned', r.code === 0 && r.planned, r.out);
    var o = run(['overlay', '--target', tgt, '--plan', out]);
    ok('--zoom ' + c[0] + ': advertises ' + c[1] + ', read as our patch', o.code === 0 &&
        new RegExp('res:\\s+PATCHED \\(IC_HIGH advertises ' + c[1].replace(/[().]/g, '\\$&') + '\\)').test(o.out) && /overlay:\s+ok/.test(o.out), o.out);
});

/* The same pixel density at every zoom: px per mm within 2 % of 1088/138. */
[[1088, 138, 480, 61], [1452, 184, 640, 81], [1920, 244, 848, 108]].forEach(function (z) {
    var d = 1088 / 138, e = 480 / 61;
    ok('density at ' + z[0] + 'x' + z[2], Math.abs(z[0] / z[1] - d) / d < 0.02 && Math.abs(z[2] / z[3] - e) / e < 0.02);
});

[[['--zoom', '150'], /--zoom must be 100, 133, 176/, 'a zoom not offered'],
 [['--zoom'], /--zoom must be/, '--zoom without a value'],
 [['--zoom', '176', '--res', '1920x848'], /without --res/, '--zoom with --res']].forEach(function (c) {
    var r = plan(c[0]);
    ok(c[2] + ': refused, no plan', r.code !== 0 && c[1].test(r.out) && !r.planned, r.out);
});
var r = run(['plan', '--panel', 'mid', '--zoom', '176', '--target', tgt, '--out', out, '--unproven']);
ok('--zoom with --panel mid: refused', r.code !== 0 && /--panel high/.test(r.out), r.out);

process.stdout.write(fails ? fails + ' failed\n' : 'zoom: all passed\n');
process.exit(fails ? 1 : 0);
