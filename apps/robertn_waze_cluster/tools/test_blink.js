// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Offline check of the turn arrows' blink (app/blink_clock.js, app/turn_signals.js): in step with the car's flashes at
 * 637 ms for a long signal, with late, missed and echoed messages; a broken lamp's pace; the pace kept for the next
 * drive; a car that sends no flash.
 *
 *   node tools/test_blink.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP = path.join(__dirname, '..', 'app');
const { BlinkClock, lampLit, PERIOD_MS } = require(path.join(APP, 'blink_clock.js'));
const { TurnSignals } = require(path.join(APP, 'turn_signals.js'));
let n = 0;
const ok = (v, what) => { assert(v, what); n++; };
const eq = (a, b, what) => { assert.deepStrictEqual(a, b, what); n++; };

// how far the clock's flash is from the car's nearest, at time t (lead 0)
const off = (c, t0, per, t) => {
    const a = ((t - c.anchor) % c.period + c.period) % c.period, b = ((t - t0) % per + per) % per;
    const d = Math.abs(a - b);
    return Math.min(d, Math.abs(d - per));
};
// late(i): how late flash i's message comes; null: lost
function drive(c, per, flashes, late, source, echo) {
    let worst = 0;
    c.start(1000);
    for (let i = 1; i < flashes; i++) {
        const t = 1000 + i * per, l = late(i);
        if (l !== null) { c.flash(source, t + l); if (echo) c.flash(source, t + l + 80); }
        if (i >= 5) worst = Math.max(worst, off(c, 1000, per, t + per * 0.9));
    }
    return worst;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blink-'));
try {
    const free = new BlinkClock({ lead: 0 });
    free.start(1000);
    eq(free.period, PERIOD_MS, 'nothing known: the usual pace');
    ok(free.lit(1000) && free.lit(1319) && !free.lit(1321) && !free.lit(1639) && free.lit(1641), 'half lit, half dark, lit first');
    eq([free.next(1000), free.next(1320)], [320, 320], 'when that changes');
    const ahead = new BlinkClock({ lead: 100 });
    ahead.start(1000);
    ok(ahead.lit(1000) && !ahead.lit(1221) && ahead.lit(1541), 'drawn ahead by the time to the windscreen');

    const logged = [];
    const c = new BlinkClock({ lead: 0, dataDir: dir, log: { info: (s) => logged.push(s), warn: (s) => logged.push(s) } });
    ok(drive(c, 637, 60, () => 0, 'repeat', true) < 5, 'the turn signal sent again, with its echoes: in step for 60 flashes');
    ok(Math.abs(c.period - 637) < 2, 'the pace measured (' + c.period + ')');
    eq(logged, ['turn signals: the car blinks every 637 ms (repeat)'], 'said once');
    ok(drive(c, 637, 60, (i) => (i * 37) % 60, 'repeat', true) < 40, 'messages up to 60 ms late: still in step');
    ok(drive(c, 637, 60, (i) => (i % 4 === 2 ? null : 0), 'repeat', true) < 25, 'one in four lost: still in step');
    eq(new BlinkClock({ dataDir: dir }).period, 637, 'the next drive starts at it');

    drive(c, 320, 12, () => 0, 'lamp');
    ok(Math.abs(c.period - 320) < 5, 'a broken lamp: twice as fast');
    c.start(1000);
    ok(c.period > 600, 'the next turn signal: the usual pace again');
    eq(new BlinkClock({ dataDir: dir }).period, 637, 'and the fast one not kept');

    c.start(1000);
    c.flash('lamp', 1060);
    eq(c.anchor, 1060, 'the first lamp says when the first flash begins');
    c.flash('repeat', 1900);
    eq(c.anchor, 1060, 'the lamp known: the repeats left out');
    fs.writeFileSync(path.join(dir, 'blink.json'), '{"ms":9}');
    eq(new BlinkClock({ dataDir: dir }).period, PERIOD_MS, 'a file that makes no sense: left out');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

eq([0, 1, 2, 3, 255, '1', { statusIndicateDirection: 2 }, 'BLINKER_LINKS_EIN', 'BLINKER_AUS', null, undefined].map(lampLit),
    [false, true, true, true, null, true, true, true, false, null, null], 'the lamp: lit, off, no value');

// what the car sends, to the clock
const told = [];
const ts = new TurnSignals({ clock: { start: () => told.push('start'), flash: (s) => told.push(s) } });
const v = (stalk, a) => ({ controlIndicateDirection: stalk, activeFunctionIndicateDirection: a });
ts.onRepeated(v('BLINKEN_AUS', 'BLINKEN_AUS')); ts.onRepeated(v('BLINKEN_AUS', 'BLINKEN_AUS'));
eq(told, [], 'nothing on: no flash');
ts.onValue(v('DAUER_BLINKEN_LINKS_EIN', 'DAUERBLINKEN_LINKS')); ts.onRepeated(v('DAUER_BLINKEN_LINKS_EIN', 'DAUERBLINKEN_LINKS'));
eq(told, ['start'], 'left on: the blink starts');
ts.onRepeated(v('DAUER_BLINKEN_LINKS_EIN', 'DAUERBLINKEN_LINKS'));
ts.onLamp({ statusIndicateDirection: 1 }); ts.onLamp({ statusIndicateDirection: 1 }); ts.onLamp({ statusIndicateDirection: 0 }); ts.onLamp({ statusIndicateDirection: 1 });
eq(told, ['start', 'repeat', 'lamp', 'lamp'], 'sent again: a flash; the lamp coming on: a flash');
console.log('blink: ' + n + ' checks passed');
