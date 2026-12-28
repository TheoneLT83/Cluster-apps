// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * warm_timer - how long until the engine oil is warm, and how long to let the turbo cool after hard driving
 * (chyiz/idrive7-cluster-plus, daemon/src/domain/warmup.rs: its estimate).
 *
 * Warming: the oil's rise over the last WINDOW_MS (a straight line through its samples) carried on to `warmAt`; no time
 * while the rise is not known yet. Cooling: hard driving (boost, torque, revs) heats a 0-100 % figure, gentle driving and
 * standing cool it; standing with it over COOL_FROM shows the seconds left, until it is cool or the car drives off.
 *
 *   note({ rpm, oil, torque Nm, speed km/h, boost bar }, now)   values not known: null
 *   -> { phase: 'warm', min (null: not known yet) } | { phase: 'cool', s } | { phase: 'ok' } | null: no oil temperature
 */
const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const SAMPLE_MS = 2000, WINDOW_MS = 90000, SPAN_MS = 15000, LEAST = 4;   // the oil's samples
const RISE = { least: 0.2, lo: 0.25, hi: 15 }, MAX_MIN = 60;             // deg C a minute; the longest time shown
const REARM = 4;                                                       // deg C under warmAt: warming again
const GAP_MS = 10000;                                                  // not asked this long: time passed unseen, no hard driving in it
const HARD = { boost: 0.5, torque: 250, rpm: 3500 }, GENTLE = { boost: 0.25, torque: 180, rpm: 2600 };
const COOL_FROM = 25, S_PER_PCT = 0.9, STOPPED = 5, AWAY = 15;          // %; s; km/h

class WarmTimer {
    constructor(warmAt) {
        this.warmAt = warmAt;
        this.samples = [];
        this.warming = null;   // null: no oil temperature seen yet
        this.heat = 0;
        this.cooling = false;
        this.at = null;
    }

    /* The oil's rise, deg C a minute; null: too few samples yet. */
    _rise() {
        const s = this.samples, n = s.length;
        if (n < LEAST || s[n - 1][0] - s[0][0] < SPAN_MS) return null;
        const t0 = s[0][0], mt = s.reduce((a, [t]) => a + (t - t0), 0) / n, mv = s.reduce((a, [, v]) => a + v, 0) / n;
        let top = 0, under = 0;
        s.forEach(([t, v]) => { top += (t - t0 - mt) * (v - mv); under += Math.pow(t - t0 - mt, 2); });
        return under > 0 ? top / under * 60000 : null;
    }

    note(v, now) {
        const dt = this.at === null ? 0 : Math.max(0, now - this.at), num = (x) => (isNum(x) ? x : 0);
        const runs = num(v.rpm) >= 300, boost = num(v.boost), torque = num(v.torque), rpm = num(v.rpm);
        this.at = now;
        // the turbo's heat
        const hard = runs && (boost > HARD.boost || torque > HARD.torque || rpm > HARD.rpm), seen = dt <= GAP_MS;
        let rate;
        if (hard && seen) rate = 2 + 3 * clamp(Math.max(boost - HARD.boost, (torque - HARD.torque) / 200, (rpm - HARD.rpm) / 2500), 0, 1.5);
        else if (!runs) rate = -0.8;
        else if (isNum(v.speed) && v.speed < STOPPED) rate = -1 / S_PER_PCT;
        else rate = rpm < GENTLE.rpm && torque < GENTLE.torque && boost < GENTLE.boost ? -1.25 : -0.35;
        this.heat = clamp(this.heat + rate * dt / 1000, 0, 100);

        if (!isNum(v.oil)) { this.cooling = false; return null; }
        if (v.oil >= this.warmAt) this.warming = false;
        else if (this.warming === null || v.oil < this.warmAt - REARM) this.warming = true;
        // the oil's samples while the engine runs; a stop or a gap starts them again
        const last = this.samples[this.samples.length - 1];
        if (!runs || !this.warming || (last && now - last[0] > SPAN_MS)) this.samples = [];
        else if (!last || now - last[0] >= SAMPLE_MS) {
            this.samples.push([now, v.oil]);
            while (now - this.samples[0][0] > WINDOW_MS) this.samples.shift();
        }
        if (this.warming) {
            this.cooling = false;
            const r = this._rise();
            return { phase: 'warm', min: r === null || r < RISE.least ? null : clamp(Math.round((this.warmAt - v.oil) / clamp(r, RISE.lo, RISE.hi)), 1, MAX_MIN) };
        }
        if (!runs || hard || (isNum(v.speed) && v.speed > AWAY) || this.heat <= 0.5) this.cooling = false;
        else if (isNum(v.speed) && v.speed < STOPPED && this.heat >= COOL_FROM) this.cooling = true;
        return this.cooling ? { phase: 'cool', s: Math.ceil(this.heat * S_PER_PCT) } : { phase: 'ok' };
    }
}

module.exports = { WarmTimer };
