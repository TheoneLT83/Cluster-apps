// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * fuel_use - the fuel used now and on average, for the fullscreen map's pages. Read only, from what the car sends by itself:
 *
 *   now()          { value, unit, lph, coast } or null: the engine's fuel injection counter (CDS2.statusInjectionVolume, 16
 *                  bit, it wraps), its rate over at least RATE_MS. value: per distance in the car's unit (null below
 *                  SLOW_KMH: standing), lph litres an hour, coast: rolling with no fuel used. The car sends the counter only
 *                  while it counts: quiet for QUIET times its usual pause (QUIET_MIN_MS to STOPPED_MS), no fuel is used
 *   average(trip)  { value, unit } or null: with trip, this drive's (null under MIN_KM), else the board computer's since its
 *                  reset (KombiIF.statusBordcomputerAverage consumptionAverage1BC1, 0.1 a step)
 *
 * A drive, as Live Data's trip computer (idrive7-apps) has it: from the engine's start or the first movement until the
 * engine is off and the car standing for END_MS; its distance is the speed over time, its fuel the counter's, both only while
 * the car drives (SLOW_KMH and faster): standing with the engine on leaves the average as it is. It counts while need() says
 * trip, and is kept in KEPT (tmpfs), so an app restart goes on with it.
 *
 * The unit is the car's (statusUnitOfMeasurementConsumptionBC): l/100km, mpg (UK or US gallons) or km/l.
 *
 *   const f = new FuelUse({ signals, log, speed: () => km/h or null });
 *   f.need({ page, trip });   // page: a page that shows it is up; trip: count the drive
 *   f.tick();                 // once a second; the drive's figures in the log every SAY_MS
 */
const fs = require('fs');

const CDS2 = 'de.bmw.infotainment.vehicle.CDS2', KOMBI = 'de.bmw.infotainment.KombiIF';
const KEPT = '/dev/shm/robertn_waze_cluster-trip', KEEP_MS = 10000;
const RATE_MS = 500, STOPPED_MS = 3000, QUIET = 2.5, QUIET_MIN_MS = 700, SAY_MS = 5 * 60000, GAP_MS = 5000, SLOW_KMH = 5, NONE_LPH = 0.1, MIN_KM = 1, END_MS = 10 * 60000;
/* Litres a count: about a microlitre, measured against the engine unit's own consumption (Live Data on a DME8FF:
 * 0.00376 and 0.00372 l/h per count a second). */
const LITRES = 0.00374 / 3600;
const UNITS = { VERBRAUCH_IN_L_S_100KM: 1, VERBRAUCH_IN_MPG_UK: 2, VERBRAUCH_IN_MPG_US: 3, VERBRAUCH_IN_KM_S_L: 4 };
/* By the car's number: its words, and what l/100 km goes into (null: as it is). */
const SCALE = { 1: ['l/100km', null], 2: ['mpg', 282.481], 3: ['mpg', 235.215], 4: ['km/l', 100] };

const isNum = (v) => typeof v === 'number' && isFinite(v);
const en = (v) => (v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v);

class FuelUse {
    constructor(o) {
        this.signals = o.signals;
        this.log = o.log;
        this.speed = o.speed || (() => null);
        this.file = o.file || KEPT;
        this.subs = {};
        this.unit = 1;
        this.avg = null;
        this.trip = null;           // { km, l, end }: the drive going on
        this.pause = null;          // the counter's usual time between two values, ms
        this._fresh();
    }

    _fresh() { this.last = null; this.acc = 0; this.accT = 0; this.rate = null; }

    need(w) {
        const trip = !!w.trip, page = !!w.page;
        if (trip !== !!this.counting) {
            this.counting = trip;
            this.trip = trip ? this._kept() : null;
            this.tickAt = null;
        }
        if (!this._watch('counter', page || trip, CDS2, { statusInjectionVolume: (v) => this.feed(v && v.injectionVolumeFuelEngine, Date.now()) })) this._fresh();
        this._watch('board', page, KOMBI, { statusBordcomputerAverage: (v) => this.board(v) });
    }

    /* Watches or lets go of an interface; true while it is watched. */
    _watch(name, on, iface, handlers) {
        const sub = this.subs[name];
        if (on && !sub) {
            this.subs[name] = this.signals.watch(iface, '1', handlers, this.log)
                .catch((e) => { this.log.warn('fuel: ' + (e && e.message || e)); return null; });
        } else if (!on && sub) {
            delete this.subs[name];
            sub.then((s) => s && s.shutdown && s.shutdown());
        }
        return on;
    }

    board(v) {
        const raw = v && v.consumptionAverage1BC1, u = en(v && v.statusUnitOfMeasurementConsumptionBC);
        this.unit = SCALE[u] ? u : UNITS[u] || 1;
        this.avg = isNum(raw) && raw < 4095 ? raw / 10 : null;
    }

    feed(raw, t) {
        if (!isNum(raw)) return;
        if (this.last && t > this.last.t) {
            const d = (raw - this.last.raw + 65536) % 65536, dt = t - this.last.t;
            // a gap or a reset: start again
            if (dt > GAP_MS || d > 40000) { this.acc = 0; this.accT = 0; } else {
                if (this.trip && this._drives()) this.trip.l += d * LITRES;
                // the first value after a quiet time: the rate from here on
                if (dt > this._quiet()) { this.acc = 0; this.accT = 0; this.rate = 0; } else { this.acc += d; this.accT += dt; }
                const p = Math.min(dt, STOPPED_MS);
                this.pause = this.pause === null ? p : this.pause + (p - this.pause) * 0.1;
                if (this.accT >= RATE_MS) { this.rate = this.acc / this.accT * 1000; this.acc = 0; this.accT = 0; }
            }
        }
        this.last = { raw, t };
    }

    /* How long without a value means no fuel used. */
    _quiet() { return this.pause === null ? STOPPED_MS : Math.min(STOPPED_MS, Math.max(QUIET_MIN_MS, this.pause * QUIET)); }

    _drives() { const kmh = this.speed(); return isNum(kmh) && kmh >= SLOW_KMH; }

    /* Litres an hour now, or null; none once the counter stands still. */
    _lph(at) {
        if (!this.last) return null;
        if (at - this.last.t > this._quiet()) return 0;
        return this.rate === null ? null : this.rate * LITRES * 3600;
    }

    tick(now) {
        if (!this.counting) return;
        const at = now || Date.now(), kmh = this.speed(), dt = this.tickAt === null ? 0 : at - this.tickAt;
        this.tickAt = at;
        const moving = isNum(kmh) && kmh > 2, alive = moving || this._lph(at) > 0;
        if (this.trip && at - this.trip.end > END_MS) { this._say('ended'); this.trip = null; }
        if (!alive) return;
        if (!this.trip) this.trip = { km: 0, l: 0, end: at };
        if (!this.saidAt || Math.abs(at - this.saidAt) >= SAY_MS) { this.saidAt = at; this._say('so far'); }
        this.trip.end = at;
        if (this._drives() && dt > 0 && dt <= GAP_MS) this.trip.km += kmh * dt / 3600000;
        if (!this.keptAt || Math.abs(at - this.keptAt) >= KEEP_MS) {
            this.keptAt = at;
            try { fs.writeFileSync(this.file, JSON.stringify(this.trip)); } catch (e) { /* an app restart starts a new drive */ }
        }
    }

    _say(what) { this.log.info('fuel: the drive ' + what + ', ' + this.trip.km.toFixed(1) + ' km, ' + this.trip.l.toFixed(2) + ' l'
        + (this.trip.km >= MIN_KM ? ' (' + (this.trip.l / this.trip.km * 100).toFixed(1) + ' l/100 km)' : '')
        + (this.pause === null ? '' : ', the counter every ' + Math.round(this.pause) + ' ms')); }

    _kept() {
        try {
            const t = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            if (t && isNum(t.km) && isNum(t.l) && isNum(t.end)) return { km: t.km, l: t.l, end: t.end };
        } catch (e) { /* none yet */ }
        return null;
    }

    /* l/100 km in the car's unit. */
    _shown(per100) {
        const [unit, k] = SCALE[this.unit];
        return { value: k === null ? per100 : per100 > 0 ? Math.min(999, k / per100) : null, unit };
    }

    now(at) {
        const lph = this._lph(at || Date.now()), kmh = this.speed(), rolls = this._drives();
        if (lph === null) return null;
        return Object.assign(rolls ? this._shown(lph / kmh * 100) : { value: null, unit: SCALE[this.unit][0] }, { lph, coast: rolls && lph < NONE_LPH });
    }

    average(trip) {
        if (!trip) return this.avg === null ? null : { value: this.avg, unit: SCALE[this.unit][0] };
        const t = this.trip;
        return t && t.km >= MIN_KM && t.l > 0 ? this._shown(t.l / t.km * 100) : null;
    }
}

module.exports = { FuelUse, LITRES };
