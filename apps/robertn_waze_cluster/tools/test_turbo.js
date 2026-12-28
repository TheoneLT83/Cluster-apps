// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* turbo_timer.js: the turbo's time to cool. */
const assert = require('assert');
const { TurboTimer } = require('../app/turbo_timer');

const idle = { rpm: 800, torque: 40, speed: 0, boost: 0 }, drive = { rpm: 2000, torque: 120, speed: 50, boost: 0.1 }, hard = { rpm: 5500, torque: 550, speed: 120, boost: 1.2 };
const w = new TurboTimer();
let ms = 0;
/* `s` seconds of v, a call a second. */
function run(s, v) {
    let r = null;
    for (let i = 0; i < s; i++) { ms += 1000; r = w.note(v, ms); }
    return r;
}

assert.strictEqual(run(1, { rpm: null }), null, 'no engine speed: not known');
run(5, drive);
assert.strictEqual(run(30, idle), 0, 'gentle driving: nothing to cool');
assert.strictEqual(run(30, hard), 0, 'no time while driving hard');
const s0 = run(1, idle);
assert.ok(s0 > 80 && s0 <= 90, 'stopped after it: up to 90 s, ' + s0);
assert.strictEqual(run(20, idle), s0 - 20, 'a second a second');
assert.strictEqual(run(1, Object.assign({}, drive, { speed: 30 })), 0, 'driving off: gone');
assert.ok(run(1, idle) > 0, 'stopped again: on');
assert.strictEqual(run(1, Object.assign({}, idle, { rpm: 0 })), 0, 'the engine off: gone');
assert.strictEqual(run(80, idle), 0, 'cool');
run(10, hard);
ms += 600000;
assert.strictEqual(run(1, idle), 0, 'not asked for ten minutes: cooled meanwhile');
console.log('test_turbo: ok');
