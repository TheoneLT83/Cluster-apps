// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * fuel_use - the fuel used now and on average, for the fullscreen map's pages. Read only, from what the car sends by itself:
 *
 *   now()          { value, unit, lph, coast } or null: the engine's fuel injection counter (CDS2.statusInjectionVolume, 16
 *                  bit, it wraps), what it counted over the last WINDOW_MS. value: per distance driven meanwhile, in the
 *                  car's unit (null below SLOW_KMH: standing), lph litres an hour, coast: rolling with no fuel used. The
 *                  car sends the counter only while it counts, and its values can arrive late and several at once: quiet
 *                  for longer than QUIET_MS (or QUIET times its usual pause), the figure falls, and is 0 once the window
 *                  has none. A value that is no reading (NONE_RAW, or more than an engine can use: MAX_LPH) is left out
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
const WINDOW_MS = 1500, SAME_MS = 40, QUIET = 2.5, QUIET_MS = 800, NONE_RAW = 65535, MAX_LPH = 200, SAY_MS = 5 * 60000, GAP_MS = 5000, SLOW_KMH = 5, NONE_LPH = 0.1, MIN_KM = 1, END_MS = 10 * 60000;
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
        this.longest = 0;           // the longest one while driving since the last line in the log
        this.left = 0;              // values left out since then
        this._fresh();
    }

    /* seen: the values of the window and the one before it, oldest first: { t, l, km } with l the litres, km the way driven up
     * to it; last: the counter's last value. */
    _fresh() { this.last = null; this.seen = []; }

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
        if (raw === NONE_RAW) { this.left++; return; }
        const last = this.last, dt = last ? t - last.t : 0;
        if (!last || dt < 0 || dt > GAP_MS) { this.last = { raw, t, odd: 0 }; this.seen = [{ t, l: 0, km: 0 }]; return; }
        const l = (raw - last.raw + 65536) % 65536 * LITRES;
        // more than an engine uses: left out; a second one running, the counter began again: on from there
        if (l > MAX_LPH * (dt + 200) / 3600000) {
            this.left++;
            if (last.odd) { this.last = null; this.feed(raw, t); } else last.odd = 1;
            return;
        }
        const drives = this._drives(), end = this.seen[this.seen.length - 1];
        if (this.trip && drives) this.trip.l += l;
        if (drives) this.longest = Math.max(this.longest, dt);
        this.last = { raw, t, odd: 0 };
        // several at once: one
        if (dt < SAME_MS && this.seen.length > 1) { end.l += l; return; }
        this.pause = this.pause === null ? dt : this.pause + (Math.min(dt, WINDOW_MS) - this.pause) * 0.1;
        this.seen.push({ t, l: end.l + l, km: end.km + (this.speed() || 0) * dt / 3600000 });
        while (this.seen.length > 2 && this.seen[1].t <= t - WINDOW_MS) this.seen.shift();
    }

    /* The litres used and the way driven over the last WINDOW_MS, in ms; null before there is one. */
    _window(at) {
        const n = this.seen.length;
        if (n < 2) return null;
        const end = this.seen[n - 1], late = at - end.t;
        // a value due soon is not awaited: up to the last one; overdue: up to now
        const over = late > Math.max(QUIET_MS, (this.pause || 0) * QUIET) ? late : 0, from = end.t + over - WINDOW_MS;
        let i = 0;
        while (i < n - 1 && this.seen[i + 1].t <= from) i++;
        const a = this.seen[i], b = this.seen[i + 1];
        if (!b) return { l: 0, km: 0, ms: WINDOW_MS };
        const f = from > a.t ? (from - a.t) / (b.t - a.t) : 0, start = Math.max(from, a.t);
        return { l: end.l - a.l - (b.l - a.l) * f, km: end.km - a.km - (b.km - a.km) * f + (this.speed() || 0) * over / 3600000, ms: end.t + over - start };
    }

    _drives() { const kmh = this.speed(); return isNum(kmh) && kmh >= SLOW_KMH; }

    /* Litres an hour now, or null; none once the counter stands still. */
    _lph(at) { const w = this._window(at); return w && w.ms >= WINDOW_MS / 3 ? w.l / w.ms * 3600000 : null; }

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

    _say(what) {
        this.log.info('fuel: the drive ' + what + ', ' + this.trip.km.toFixed(1) + ' km, ' + this.trip.l.toFixed(2) + ' l'
        + (this.trip.km >= MIN_KM ? ' (' + (this.trip.l / this.trip.km * 100).toFixed(1) + ' l/100 km)' : '')
        + (this.pause === null ? '' : ', the counter every ' + Math.round(this.pause) + ' ms, at most ' + this.longest + ' ms, ' + this.left + ' left out'));
        this.longest = 0; this.left = 0;
    }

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
        const t = at || Date.now(), lph = this._lph(t), rolls = this._drives();
        if (lph === null) return null;
        const w = this._window(t), km = w.km || this.speed() * w.ms / 3600000;
        return Object.assign(rolls ? this._shown(w.l / km * 100) : { value: null, unit: SCALE[this.unit][0] }, { lph, coast: rolls && lph < NONE_LPH });
    }

    average(trip) {
        if (!trip) return this.avg === null ? null : { value: this.avg, unit: SCALE[this.unit][0] };
        const t = this.trip;
        return t && t.km >= MIN_KM && t.l > 0 ? this._shown(t.l / t.km * 100) : null;
    }
}

module.exports = { FuelUse, LITRES };
