// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * fuel_use - the fuel used now and on average, for the fullscreen map's fuel widget. Read only, and only while that
 * widget is shown (start() / stop()):
 *
 *   now()      { lph, per100 } litres an hour and litres per 100 km now, or null: from the engine's fuel injection
 *              counter (CDS2.statusInjectionVolume, 16 bit, it wraps), its rate over at least RATE_MS, times the
 *              litres a count that Live Data learned from the engine unit (its data/signals.json fuelK); without
 *              Live Data's figure, null
 *   average()  { value, unit } the board computer's average since its reset (KombiIF.statusBordcomputerAverage
 *              consumptionAverage1BC1, 0.1 a step, in the car's unit: l/100km, mpg, mpg US or km/l), or null
 *
 *   const f = new FuelUse({ signals, log, appRoot, speed: () => km/h });  f.start(); f.on('change', fn); f.stop();
 */
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const CDS2 = 'de.bmw.infotainment.vehicle.CDS2', KOMBI = 'de.bmw.infotainment.KombiIF';
const RATE_MS = 1000, STOPPED_MS = 3000, SLOW_KMH = 5;
const UNITS = { VERBRAUCH_IN_L_S_100KM: 'l/100km', VERBRAUCH_IN_MPG_UK: 'mpg', VERBRAUCH_IN_MPG_US: 'mpg', VERBRAUCH_IN_KM_S_L: 'km/l',
    1: 'l/100km', 2: 'mpg', 3: 'mpg', 4: 'km/l' };

const isNum = (v) => typeof v === 'number' && isFinite(v);
const en = (v) => (v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v);

/* Live Data's litres a count of the injection counter: its data/signals.json, in the app folder beside this one. */
function learnedK(appRoot) {
    try {
        const parent = path.dirname(appRoot);
        for (const d of fs.readdirSync(parent)) {
            try {
                const spec = JSON.parse(fs.readFileSync(path.join(parent, d, 'source', 'javascript', 'kit', 'app-spec.json'), 'utf8'));
                if (spec.id !== 'live_data') continue;
                const k = JSON.parse(fs.readFileSync(path.join(parent, d, 'data', 'signals.json'), 'utf8')).fuelK;
                return isNum(k) && k > 0 ? k : null;
            } catch (e) { /* not an app, or not readable */ }
        }
    } catch (e) { /* no folder to look in */ }
    return null;
}

class FuelUse extends EventEmitter {
    constructor(o) {
        super();
        this.signals = o.signals;
        this.log = o.log;
        this.appRoot = o.appRoot;
        this.speed = o.speed || (() => null);
        this.subs = [];
        this.k = null;
        this.last = null; this.acc = 0; this.accT = 0; this.rate = null;
        this.avg = null;
    }

    start() {
        if (this.subs.length) return;
        this.k = this.appRoot ? learnedK(this.appRoot) : null;
        this.log.info('fuel: ' + (this.k ? 'Live Data\'s ' + this.k.toPrecision(3) + ' l a count' : 'no Live Data figure: the average only'));
        const watch = (iface, h) => {
            const p = this.signals.watch(iface, '1', h, this.log).catch((e) => { this.log.warn('fuel: ' + (e && e.message || e)); return null; });
            this.subs.push(p);
        };
        if (this.k) watch(CDS2, { statusInjectionVolume: (v) => this.feed(v && v.injectionVolumeFuelEngine, Date.now()) });
        watch(KOMBI, {
            statusBordcomputerAverage: (v) => {
                const raw = v && v.consumptionAverage1BC1, unit = UNITS[en(v && v.statusUnitOfMeasurementConsumptionBC)] || 'l/100km';
                const avg = isNum(raw) && raw < 4095 ? { value: raw / 10, unit } : null;
                if (JSON.stringify(avg) !== JSON.stringify(this.avg)) { this.avg = avg; this.emit('change'); }
            },
        });
    }

    stop() {
        const subs = this.subs;
        this.subs = [];
        this.last = null; this.rate = null;
        subs.forEach((p) => p.then((s) => s && s.shutdown && s.shutdown()));
    }

    feed(raw, t) {
        if (!isNum(raw)) return;
        if (this.last && t > this.last.t) {
            const d = (raw - this.last.raw + 65536) % 65536, dt = t - this.last.t;
            if (dt > 5000 || d > 40000) { this.acc = 0; this.accT = 0; } else {
                this.acc += d; this.accT += dt;
                if (this.accT >= RATE_MS) { this.rate = this.acc / this.accT * 1000; this.acc = 0; this.accT = 0; this.emit('change'); }
            }
        }
        this.last = { raw, t };
    }

    now(at) {
        if (!this.k || !this.last || this.rate === null) return null;
        const lph = (at || Date.now()) - this.last.t > STOPPED_MS ? 0 : this.rate * this.k;      // as Live Data: l/h = counts a second x k
        const kmh = this.speed();
        return { lph, per100: isNum(kmh) && kmh >= SLOW_KMH ? lph / kmh * 100 : null };
    }

    average() { return this.avg; }
}

module.exports = { FuelUse, learnedK };
