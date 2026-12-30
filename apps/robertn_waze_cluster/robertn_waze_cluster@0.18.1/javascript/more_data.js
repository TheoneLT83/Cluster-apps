// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * more_data.js - the info bars' other readings, from what the car sends by itself (read only):
 *
 *   temps()    { FL, FR, RL, RR } tyre temperatures, deg C, or null   TPMS.statusTyreTemperature (raw - 40 in the car's
 *              temperature unit: deg F on a car that sends psi; 65532 and up, or out of -40..150 deg C: none)
 *   tyres()    { FL, FR, RL, RR } bar, or null      TPMS.statusTyrePressure (0.1 per bit in the car's pressure unit:
 *              targets()  the same from statusTargetTyrePressure  bar, psi or kPa; each unit's tyre pressures lie apart)
 *   lowTyre()  the tyre(s) LOW_BAR or more under their target (no target: under MIN_BAR)
 *   gearbox()  gearbox oil, deg C, or null            BasicDataSet.basicDataSet valueTemperatureTransmissionOil (- 48); a
 *              car that leaves it empty, or sends one value that never moves: the gearbox unit (EGS 0x18) asked over the
 *              diagnostic link, as M Vitals does, while wantGearbox(true): ZF 8HP 22 6000 (deg C + 40), else 22 DA12
 *              (deg C + 48), every EGS_MS (never with the car locked and left, its VehicleCondition parked or standby: the
 *              car can sleep). Its answer wins for EGS_FRESH_MS; after EGS_TRIES rounds without one, the broadcast's
 *              value stays and the unit is not asked again.
 *   range()    km left in the tank, or null           KombiIF.statusRangeTankStatus range
 *   tank()     the fuel in the tank, whole litres, or null   its fluidLevelFuelTank
 *   checkControl() true while the cluster lists a Check Control message (KombiIF.statusMenuCCMessage
 *              numberCheckControlMessage1-3: 1-65533), so its pop-up may show; one that stays listed after its pop-up
 *              (CC_LASTING, seen by james10424's Custom Cluster) counts CC_LASTING_MS; one that leaves the list before
 *              its pop-up does (the 3 degree warning) counts CC_MIN_MS from its start, any other CC_END_MS after its end
 *   clock()    'H:MM' as the car's clock shows it: UTC and the time zone set in BMW's menu, from the cluster
 *              (KombiIF.timeDateUTC: statusTimeZonesId, a CommonTypes.TimeZone, and summer time when
 *              offsetWintertimeSummertimeUTC is 1); without it the head unit's own clock
 *   driveTime() 'H:MM' since the head unit started (the car switched on)
 *   left()     true while the car is locked and left (VehicleCondition parked or standby, nobody in it)
 *
 *   const m = new MoreData({ signals, log, diag }); m.start(); m.on('change', fn), m.on('inUse', fn) (the car in use again after it was locked and left)
 */
const EventEmitter = require('events');

const TPMS = 'de.bmw.infotainment.vehicle.TPMS', BASIC = 'de.bmw.infrastructure.analytics.BasicDataSet', KOMBI = 'de.bmw.infotainment.KombiIF';
const WHEELS = { FL: 'FLH', FR: 'FRH', RL: 'RLH', RR: 'RRH' };
const LOW_BAR = 0.5, MIN_BAR = 1.8;
const EGS = 0x18, EGS_MS = 5000, BASIC_WAIT_MS = 10000, EGS_FRESH_MS = 20000, EGS_TRIES = 3;
const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
// statusConditionVehicle, names or wire numbers (the kit's car.js): 1-3 = parked or standby, nobody in the car
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const EGS_DIDS = [{ did: [0x60, 0x00], offset: -40 }, { did: [0xda, 0x12], offset: -48 }];
/* CommonTypes.TimeZone: the enum's numbers in order with their offsets from UTC, minutes (UNKNOWN 0 has none). */
const ZONES = [null, -660, -600, -540, -480, -480, -480, -420, -420, -420, -420, -360, -360, -360, -360, -360, -300, -300, -300, -300,
    -270, -240, -240, -240, -240, -240, -240, -240, -210, -180, -180, -180, -180, -180, -60, -60, 0, 0, 0, 60, 60, 60, 60,
    120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 180, 180, 210, 240, 240, 240, 240, 240, 300, 300, 300, 330, 345, 360, 360,
    390, 420, 420, 480, 480, 480, 540, 540, 570, 570, 600, 600, 600, 600, 600, 660, 660, 720, 720, 720];

const isNum = (v) => typeof v === 'number' && isFinite(v);
/* A raw tyre pressure in bar: raw x 0.1 is bar (0.5-6), psi (7-60) or kPa (60-600); 65532 and up: none. */
function bar(raw) {
    if (!isNum(raw) || raw >= 65532) return null;
    const v = raw * 0.1;
    if (v >= 0.5 && v <= 6) return v;
    if (v > 6 && v < 60) return v / 14.5038;
    if (v >= 60 && v <= 600) return v / 100;
    return null;
}
/* A raw tyre temperature in deg C: raw - 40 in the car's unit (deg F on a car whose pressures come in psi). */
function tyreC(raw, fahrenheit) {
    if (!isNum(raw) || raw >= 65532) return null;
    const v = fahrenheit ? (raw - 40 - 32) * 5 / 9 : raw - 40;
    return v >= -40 && v <= 150 ? v : null;
}
const two = (n) => (n < 10 ? '0' : '') + n;

const CC_LASTING = [275], CC_LASTING_MS = 12000, CC_MIN_MS = 12000, CC_END_MS = 3000;

class MoreData extends EventEmitter {
    constructor(o) {
        super();
        this.signals = o.signals; this.log = o.log || { info() {}, warn() {} };
        this.now = o.now || (() => new Date());
        this.started = this.now().getTime();
        this._p = null; this._t = null; this._temps = null; this._psi = false; this._basic = null; this._egsC = null; this._egsT = 0; this._egsFails = 0; this._range = null; this._tank = null; this._cc = false; this._ccKey = ''; this._ccIds = []; this._ccT = 0; this._ccEnd = null;
        this.diag = o.diag || null; this._egs = null; this._wantGear = false; this._basicT = 0; this._left = false; this._offset = null; this._zoneLogged = false;
    }

    start() {
        const watch = (iface, h, opts) => this.signals.watch(iface, '1', h, this.log, opts)
            .catch((e) => this.log.warn(iface.split('.').pop() + ': ' + (e && e.message || e)));
        const wheels = (v, f) => {
            const out = {};
            Object.keys(WHEELS).forEach((w) => { out[w] = bar(v && v[f + WHEELS[w]]); });
            return Object.keys(out).some((w) => out[w] !== null) ? out : null;
        };
        // a car that stands may not send its pressures again: asked every 10 s, not while it is locked and left
        if (this.signals.holdPolls) this.signals.holdPolls(() => !!this._left);
        watch(TPMS, {
            statusTyrePressure: (v) => {
                // pressures in psi (raw x 0.1 between 6 and 60): its temperatures come in deg F
                this._psi = Object.keys(WHEELS).some((w) => { const r = v && v['actualValuePressureTyre' + WHEELS[w]]; return isNum(r) && r < 65532 && r * 0.1 > 6 && r * 0.1 < 60; });
                this._set('_p', wheels(v, 'actualValuePressureTyre'));
            },
            // a change only when a whole degree changes (it comes every few seconds)
            statusTyreTemperature: (v) => {
                const out = {};
                Object.keys(WHEELS).forEach((w) => { out[w] = tyreC(v && v['actualValueTemperatureTyre' + WHEELS[w]], this._psi); });
                const now = Object.keys(out).some((w) => out[w] !== null) ? out : null;
                const key = (o) => (o ? Object.keys(WHEELS).map((w) => (o[w] === null ? '-' : Math.round(o[w]))).join() : '');
                const changed = key(now) !== key(this._temps);
                this._temps = now;
                if (changed) this.emit('change');
            },
            statusTargetTyrePressure: (v) => { this._set('_t', wheels(v, 'targetPressureTyre')); },
        }, { pollMs: 10000 });
        // the car locked and left (its own state: parked or standby, nobody in it): the gearbox unit and the
        // tyre pressures are not asked, so the car can sleep (with the car off its broadcast stops, which is when the unit would be asked)
        watch(CONDITION, {
            VehicleCondition: (v) => {
                const raw = v && v.statusConditionVehicle, n = typeof raw === 'number' ? raw : CONDITIONS[raw];
                if (!(n >= 1 && n <= 12) || this._left === (n <= 3)) return;
                this._left = n <= 3;
                this.log.info(this._left ? 'the car is locked and left: the gearbox unit and the tyre pressures are not asked, so it can sleep'
                    : 'the car is in use again');
                if (!this._left) this.emit('inUse');
                this.emit('change');
            },
        });
        watch(BASIC, {
            basicDataSet: (v) => {
                const raw = v && v.valueTemperatureTransmissionOil;
                if (!isNum(raw) || raw === 255) return;
                if (this._basicFirst === undefined) this._basicFirst = raw;
                else if (raw !== this._basicFirst) this._basicMoved = true;
                this._basicT = Date.now(); this._set('_basic', raw - 48);
            },
        });
        watch(KOMBI, {
            timeDateUTC: (v) => {
                const id = v && v.statusTimeZonesId, summer = v && v.offsetWintertimeSummertimeUTC;
                if (!this._zoneLogged && v) { this._zoneLogged = true; this.log.info('clock: zone ' + id + ', summer ' + summer + ', auto ' + v.timeZonesOffsetAutomaticallyUTC); }
                const base = isNum(id) ? ZONES[id] : null;
                this._set('_offset', isNum(base) ? base + (summer === 1 ? 60 : 0) : null);
            },
            statusMenuCCMessage: (v) => {
                const ids = [1, 2, 3].map((i) => v && v['numberCheckControlMessage' + i]).filter((n) => isNum(n) && n > 0 && n < 65534);
                const key = ids.join(', ');
                if (key === this._ccKey) return;
                this._ccKey = key;
                this.log.info('check control: ' + (key ? 'message ' + key : 'none'));
                clearTimeout(this._ccEnd);
                const now = Date.now(), end = (ms) => { this._ccEnd = setTimeout(() => this._set('_cc', false), ms); };
                if (ids.some((n) => this._ccIds.indexOf(n) < 0)) this._ccT = now;
                this._ccIds = ids;
                const left = Math.min(CC_MIN_MS, Math.max(CC_END_MS, this._ccT + CC_MIN_MS - now));
                if (!ids.length) { if (this._cc) end(left); return; }
                if (ids.every((n) => CC_LASTING.indexOf(n) >= 0)) end(CC_LASTING_MS);
                this._set('_cc', true);
            },
            statusRangeTankStatus: (v) => {
                const r = v && v.range;
                this._set('_range', isNum(r) && r < 4095 ? r : null);
                const l = v && v.fluidLevelFuelTank;
                this._tank = isNum(l) && l < 255 ? l : null;
            },
        });
        setInterval(() => this._askEgs(), EGS_MS);
        return this;
    }

    /* A value as the car sent it: a change is told only when it is another (the car repeats them). */
    _set(name, v) {
        const same = JSON.stringify(v) === JSON.stringify(this[name]);
        this[name] = v;
        if (!same) this.emit('change');
    }

    /* The gearbox unit asked while the gearbox oil is shown and the car's broadcast has none (recently). */
    wantGearbox(on) { this._wantGear = !!on; }
    _askEgs() {
        const basic = Date.now() - this._basicT < BASIC_WAIT_MS;
        if (!this.diag || !this._wantGear || this._left || this._asking || (basic && (this._basicMoved || this._egsFails >= EGS_TRIES))) return;
        const tries = this._egs ? [this._egs] : EGS_DIDS;
        this._asking = true;
        const next = (i) => {
            if (i >= tries.length) { this._egsFails = (this._egsFails || 0) + 1; this._asking = false; return; }
            const c = tries[i];
            this.diag.physical(EGS, 0x22, c.did, 2500, (u) => (u[0] === 0x62 && u[1] === c.did[0] && u[2] === c.did[1]) || (u[0] === 0x7f && u[1] === 0x22))
                .then((u) => {
                    if (u && u[0] === 0x62 && u.length > 3 && u[3] !== 0xff) {
                        if (!this._egs) this.log.info('gearbox oil: from the gearbox unit, 22 ' + c.did.map((b) => b.toString(16)).join(''));
                        this._egs = c; this._egsC = u[3] + c.offset; this._egsT = Date.now(); this._egsFails = 0; this.emit('change');
                        this._asking = false;
                    } else next(i + 1);
                }, () => next(i + 1));
        };
        next(0);
    }

    tyres() { return this._p; }
    temps() { return this._temps; }
    targets() { return this._t; }
    lowTyre() {
        const p = this._p, t = this._t;
        if (!p) return [];
        return Object.keys(p).filter((w) => isNum(p[w]) && (t && isNum(t[w]) ? p[w] <= t[w] - LOW_BAR : p[w] < MIN_BAR));
    }
    left() { return this._left; }
    gearbox() {
        if (isNum(this._egsC) && Date.now() - this._egsT < EGS_FRESH_MS) return this._egsC;
        return isNum(this._basic) ? this._basic : isNum(this._egsC) ? this._egsC : null;
    }
    range() { return this._range; }
    tank() { return this._tank; }
    checkControl() { return this._cc; }
    clock() {
        const d = this.now();
        if (this._offset === null) return d.getHours() + ':' + two(d.getMinutes());
        const m = ((Math.floor(d.getTime() / 60000) + this._offset) % 1440 + 1440) % 1440;
        return Math.floor(m / 60) + ':' + two(m % 60);
    }
    driveTime() {
        const m = Math.max(0, Math.floor((this.now().getTime() - this.started) / 60000));
        return Math.floor(m / 60) + ':' + two(m % 60);
    }
}

module.exports = { MoreData, bar, LOW_BAR, MIN_BAR, ZONES };
