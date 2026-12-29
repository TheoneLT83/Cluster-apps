// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * turbo_timer - how long to let the turbo cool after hard driving (chyiz/idrive7-cluster-plus,
 * daemon/src/domain/warmup.rs: its estimate).
 *
 * Hard driving (boost, torque, revs) heats a 0-100 % figure, gentle driving and standing cool it; standing with it over
 * COOL_FROM gives the seconds left, until it is cool or the car drives off.
 *
 *   note({ rpm, torque Nm, speed km/h, boost bar }, now)   values not known: null
 *   -> the seconds left, 0: nothing to cool; null: no engine speed
 */
const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const GAP_MS = 10000;                                                  // not asked this long: time passed unseen, no hard driving in it
const HARD = { boost: 0.5, torque: 250, rpm: 3500 }, GENTLE = { boost: 0.25, torque: 180, rpm: 2600 };
const COOL_FROM = 25, S_PER_PCT = 0.9, STOPPED = 5, AWAY = 15;          // %; s; km/h

class TurboTimer {
    constructor() {
        this.heat = 0;
        this.cooling = false;
        this.at = null;
    }

    note(v, now) {
        const dt = this.at === null ? 0 : Math.max(0, now - this.at), num = (x) => (isNum(x) ? x : 0);
        const runs = num(v.rpm) >= 300, boost = num(v.boost), torque = num(v.torque), rpm = num(v.rpm);
        const stopped = isNum(v.speed) && v.speed < STOPPED;
        this.at = now;
        const hard = runs && (boost > HARD.boost || torque > HARD.torque || rpm > HARD.rpm);
        let rate;
        if (hard && dt <= GAP_MS) rate = 2 + 3 * clamp(Math.max(boost - HARD.boost, (torque - HARD.torque) / 200, (rpm - HARD.rpm) / 2500), 0, 1.5);
        else if (!runs) rate = -0.8;
        else if (stopped) rate = -1 / S_PER_PCT;
        else rate = rpm < GENTLE.rpm && torque < GENTLE.torque && boost < GENTLE.boost ? -1.25 : -0.35;
        this.heat = clamp(this.heat + rate * dt / 1000, 0, 100);
        if (!runs || hard || (isNum(v.speed) && v.speed > AWAY) || this.heat <= 0.5) this.cooling = false;
        else if (stopped && this.heat >= COOL_FROM) this.cooling = true;
        return !isNum(v.rpm) ? null : this.cooling ? Math.ceil(this.heat * S_PER_PCT) : 0;
    }
}

module.exports = { TurboTimer };
