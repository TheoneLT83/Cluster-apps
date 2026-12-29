// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Offline check of the app's buttons under the iDrive controller (app/look.js): their order, that the one it is on
 * stays while it can't be pressed, that none is there twice, and that a tile's own target is the only one.
 *
 *   node tools/test_controller.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HERE = path.join(__dirname, '..');
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-controller-'));
fs.cpSync(path.join(HERE, '..', '..', 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
fs.copyFileSync(path.join(HERE, 'app', 'look.js'), path.join(STAGE, 'look.js'));
const { Recorder } = require(path.join(STAGE, 'kit', 'record.js'));
const { theme } = require(path.join(STAGE, 'kit', 'themes.js'));
const L = require(path.join(STAGE, 'look.js'))(), th = theme();

const draw = (fn) => {
    const cv = new Recorder(1600, 560, { textScale: 1 });
    cv.own = true;
    L.begin(cv, th);
    fn(cv);
    return cv.targets;
};
const keys = (list) => list.map((q) => q.key);
const run = () => 'ran';

// - before +, as they stand
const stepper = (minus, plus) => draw((cv) => L.stepper(cv, th, 1500, 100, '80 %', minus, plus, 'size'));
assert.deepStrictEqual(keys(stepper(run, run)), ['size-', 'size+'], 'a stepper: - then +');
// at its end: + goes, unless the controller is on it, and then a press does nothing
assert.deepStrictEqual(keys(stepper(run, null)), ['size-'], 'at the end: no +');
L.on = 'size+';
const end = stepper(run, null);
assert.deepStrictEqual(keys(end), ['size-', 'size+'], 'at the end with the controller on +: it stays');
assert.strictEqual(end[1].run(), null, 'and does nothing');
assert.strictEqual(stepper(run, run)[1].run(), 'ran', 'back in reach: it runs');

// a row that can't be switched stays under the controller too
const row = (off) => draw((cv) => L.row(cv, th, 0, 0, 600, 74, { icon: 'moon', name: 'Speed', key: 'sw-a', run, off }));
L.on = null;
assert.deepStrictEqual(keys(row(true)), [], 'a row off: passed over');
L.on = 'sw-a';
assert.deepStrictEqual(keys(row(true)), ['sw-a'], 'a row off under the controller: it stays');

// how each is marked: a row by its own blade (the kit draws nothing over it), the others by the kit's lines of light
assert.deepStrictEqual(row(false).map((q) => q.look), ['own'], 'a row marks itself');
assert.deepStrictEqual(stepper(run, run).map((q) => q.look), ['line', 'line'], 'a button: lines of light');
const words = (on) => { L.on = on; const cv = new Recorder(1600, 560, { textScale: 1 }); cv.own = true; L.begin(cv, th); const n = cv.n; L.row(cv, th, 0, 0, 600, 74, { icon: 'moon', name: 'Speed', key: 'sw-a', run }); return cv.n - n; };
assert(words('sw-a') > words(null), 'the row under the controller has its blade');

// a tile whose caller makes its target: that one alone, the controller on it or not
[null, 'reading-oil'].forEach((on) => {
    L.on = on;
    const t = draw((cv) => { L.tile(cv, th, 0, 0, 200, 74, { key: 'reading-oil', own: true }); L.target(cv, 0, 0, 200, 74, run, 'reading-oil'); });
    assert.deepStrictEqual(keys(t), ['reading-oil'], 'a tile of its own target: once');
    assert.strictEqual(t[0].run(), 'ran');
});

// where the controller goes on once a list is open
L.lead('back');
assert.strictEqual(L.want.key, 'back');
fs.rmSync(STAGE, { recursive: true, force: true });
console.log('controller: the order, what stays under it, one target each');
