// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* warm_timer.js: the oil's time to warm, the turbo's time to cool. */
const assert = require('assert');
const { WarmTimer } = require('../app/warm_timer');

const idle = { rpm: 800, torque: 40, speed: 0, boost: 0 }, drive = { rpm: 2000, torque: 120, speed: 50, boost: 0.1 }, hard = { rpm: 5500, torque: 550, speed: 120, boost: 1.2 };
/* `s` seconds of v, a call a second; the oil by oil(t). */
function run(w, t, s, v, oil) {
    let r = null;
    for (let i = 0; i < s; i++) { t.ms += 1000; r = w.note(Object.assign({ oil: oil(t.ms / 1000) }, v), t.ms); }
    return r;
}

let w = new WarmTimer(70), t = { ms: 0 };
assert.strictEqual(w.note(Object.assign({ oil: null }, idle), 0), null, 'no oil temperature: nothing');
// 20 deg C, 6 deg C a minute, in whole degrees as the car sends it
const rise = (s) => Math.floor(20 + s / 10);
assert.deepStrictEqual(run(w, t, 10, drive, rise), { phase: 'warm', min: null }, 'the rise not known yet');
let r = run(w, t, 110, drive, rise);          // 32 deg C at 120 s: 38 to go
assert.ok(r.phase === 'warm' && r.min >= 6 && r.min <= 7, 'about 6 min left: ' + r.min);
assert.strictEqual(run(w, t, 30, Object.assign({}, drive, { rpm: 0 }), () => 35).min, null, 'the engine off: no time');
assert.strictEqual(run(w, t, 60, drive, () => 40).min, null, 'the oil not rising: no time');
assert.deepStrictEqual(run(w, t, 1, drive, () => 70), { phase: 'ok' });
assert.deepStrictEqual(run(w, t, 5, drive, () => 67), { phase: 'ok' }, 'a few degrees under: still warm');
assert.strictEqual(run(w, t, 1, drive, () => 60).phase, 'warm', 'cold again');

w = new WarmTimer(70); t = { ms: 0 };
run(w, t, 5, drive, () => 95);
assert.deepStrictEqual(run(w, t, 30, idle, () => 95), { phase: 'ok' }, 'gentle driving: nothing to cool');
assert.deepStrictEqual(run(w, t, 30, hard, () => 110), { phase: 'ok' }, 'no time while driving hard');
r = run(w, t, 1, idle, () => 110);
assert.ok(r.phase === 'cool' && r.s > 80 && r.s <= 90, 'stopped after it: up to 90 s, ' + r.s);
const s0 = r.s;
r = run(w, t, 20, idle, () => 105);
assert.strictEqual(r.s, s0 - 20, 'a second a second');
assert.deepStrictEqual(run(w, t, 1, Object.assign({}, drive, { speed: 30 }), () => 105), { phase: 'ok' }, 'driving off: gone');
assert.strictEqual(run(w, t, 1, idle, () => 105).phase, 'cool', 'stopped again: on');
assert.deepStrictEqual(run(w, t, 80, idle, () => 100), { phase: 'ok' }, 'cool');
run(w, t, 10, hard, () => 100);
t.ms += 600000;
assert.deepStrictEqual(run(w, t, 1, idle, () => 90), { phase: 'ok' }, 'not asked for ten minutes: cooled meanwhile');
console.log('test_warm: ok');
