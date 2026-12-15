// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* dest_info.js: the route's end read from Guidance.finalDestinationInfo, and the text shown under the fullscreen map's speed. */
const assert = require('assert');
const path = require('path');
const { DestInfo, destOf, arrivalAt, leftText, distText, GUIDANCE } = require(path.join(__dirname, '..', 'app', 'dest_info.js'));

// the struct, a list of waypoints read at its last one
const wp = (tt, raw, h, m) => ({ travelTime: tt, formattedDistance: { distance: '12,4', unit: 1, rawDistance: raw }, estimatedArrivalTime: { time: { invalid: false, hour: h, minute: m } } });
assert.deepStrictEqual(destOf(wp(1380, 12400, 14, 32)), { arrival: [14, 32], seconds: 1380, metres: 12400 });
assert.deepStrictEqual(destOf([wp(60, 500, 9, 0), wp(1380, 12400, 14, 32)]).metres, 12400);
assert.deepStrictEqual(destOf({ waypoints: [wp(600, 9000, 8, 5)] }).seconds, 600);
// no rawDistance: the formatted one in its unit
assert.strictEqual(destOf({ travelTime: 60, formattedDistance: { distance: '12,4', unit: 'KM' } }).metres, 12400);
assert.strictEqual(destOf({ travelTime: 60, formattedDistance: { distance: '2.5', unit: 'MI' } }).metres, 4023);
// an invalid arrival time: the rest still shown
assert.strictEqual(destOf({ travelTime: 60, estimatedArrivalTime: { time: { invalid: true, hour: 1, minute: 2 } } }).arrival, null);
// no route
[null, undefined, {}, [], { travelTime: 0 }, { travelTime: -5, formattedDistance: { rawDistance: 0 } }, 'x'].forEach((v) => assert.strictEqual(destOf(v), null, JSON.stringify(v)));

// the arrival time only where it agrees with the clock plus the time left
const now = new Date(2026, 11, 15, 14, 9, 0).getTime();
assert.strictEqual(arrivalAt({ arrival: [14, 32], seconds: 1380 }, now), '14:32');
assert.strictEqual(arrivalAt({ arrival: [14, 34], seconds: 1380 }, now), '14:34');
assert.strictEqual(arrivalAt({ arrival: [15, 32], seconds: 1380 }, now), '');
assert.strictEqual(arrivalAt({ arrival: [14, 32], seconds: null }, now), '');
// over midnight
assert.strictEqual(arrivalAt({ arrival: [0, 5], seconds: 1200 }, new Date(2026, 11, 15, 23, 45, 0).getTime()), '00:05');

assert.strictEqual(leftText(null), '');
assert.strictEqual(leftText(20), '1 min');
assert.strictEqual(leftText(1380), '23 min');
assert.strictEqual(leftText(3900), '1 h 05 min');
assert.strictEqual(distText(0), '');
assert.strictEqual(distText(847), '850 m');
assert.strictEqual(distText(8400), '8.4 km');
assert.strictEqual(distText(12400), '12 km');
assert.strictEqual(distText(123400), '123 km');
assert.strictEqual(distText(12400, true), '7.7 mi');
assert.strictEqual(distText(100, true), '109 yd');

(async () => {
    // watched only while on; a change of what's shown tells onChange once
    const subs = [], log = { info() {}, warn() {} };
    const signals = { watch(iface, inst, h) { const s = { iface, inst, h, shut: false, shutdown() { this.shut = true; } }; subs.push(s); return Promise.resolve(s); } };
    const d = new DestInfo({ signals, log });
    let n = 0;
    d.onChange(() => n++);
    d.watch(true); d.watch(true);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(subs.length, 1);
    assert.strictEqual(subs[0].iface, GUIDANCE);
    assert.strictEqual(subs[0].inst, 'Main_Instance');
    subs[0].h.finalDestinationInfo(wp(1380, 12400, 14, 32));
    subs[0].h.finalDestinationInfo(wp(1380, 12400, 14, 32));
    assert.strictEqual(n, 1);
    assert.deepStrictEqual(d.now(false, now), { arrival: '14:32', left: '23 min', dist: '12 km' });
    subs[0].h.finalDestinationInfo({});
    assert.strictEqual(n, 2);
    assert.strictEqual(d.now(false, now), null);
    d.watch(false);
    await new Promise((r) => setImmediate(r));
    assert.ok(subs[0].shut);
    console.log('test_dest_info: OK');
})().catch((e) => { console.error(e); process.exit(1); });
