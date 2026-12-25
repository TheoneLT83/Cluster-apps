'use strict';
/**
 * car.js - the common driving signals, scaled, with demo fallback.
 *
 *   const car = new Car(ctx, ['rpm', 'speed', 'accel', 'temps', 'gear', 'torque'], extra);
 *   extra (optional) = { iface: { field: fn } }, more fields on the same watches (one proxy per interface)
 *   car.setRedline(rpm) -> the demo drive revs to this rpm (default 7000)
 *   car.data()      -> { rpm, speed, gLong, gLat, coolant, oil, gear, torque, demo }
 *   car.onSample(fn)-> fn(data, tMs) on every new speed/rpm/accel sample (also in demo, 20 Hz)
 *   car.need(['rpm', 'speed', 'statusSwitchDriveDynamicSport2']) -> only these groups and extra fields are read (until
 *                      it is called: all); car.watching(name) -> whether one is read
 *
 * Scalings are BMW's own (M Laptimer TypeConverters); an app's app.json
 * "config.scaling" entries override them. The app's app.json "signals" must
 * list the interfaces (see SIGNALS below for the exact entries).
 * Demo: setting "demo" = auto (until the car answers) / on / off.
 * data().stage = the selector position 'P' / 'R' / 'N' / 'D' (gearbox signal), else undefined.
 * data().mode = the gearbox programme 'S' (sport) / 'M' (manual) from the gearbox signal's selector fields, else
 * 'D' / 'P' / 'R' / 'N' or undefined (field names differ between cars; each new set is logged).
 * data().condition = BMW's vehicle state number ('condition' group; 10 = drive-ready), else undefined.
 */
const Sim = require('./sim');

const SCALE = {
    rpm: { factor: 0.25, offset: 0, invalid: 65535 },
    speed: { factor: 0.015625, offset: 0, invalid: 65535 },
    accel: { factor: 0.002, offset: -65, invalid: 65535 },
    temp: { factor: 1, offset: -48, invalid: 255 },
    // 12 bit, 0.5 Nm per bit with 0 Nm at raw 2047 (negative = engine braking), 4095 = 'no value'
    torque: { factor: 0.5, offset: -1023.5, invalid: 65535, invalidFrom: 4095 },
};
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
// the binding may hand enums over as names or as wire numbers (G1 = 3 ... G10 = 12, R = 1, N_OR_P = 2)
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
// selector position (statusActualStageDrive): names or wire numbers (P = 1, R = 2, N = 3, D = 4);
// the gear field alone can't tell P from N (both N_OR_P)
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
const stageOf = (x) => STAGES[x];
/* The programme (S / M, or D / P / R / N) from a gearbox status's selector-like fields: enum names or on/off flags
 * (as idrive7-apps' M Vitals reads it). */
function modeOf(o) {
    for (const k of Object.keys(o || {})) {
        if (k === 'statusActualGearDrive' || /StageDrive/.test(k) || !/select|lever|position|program|mode|range|manual|sport|tip/i.test(k)) continue;
        const v = o[k];
        if (v === true || v === 1) { if (/manual|tip/i.test(k)) return 'M'; if (/sport/i.test(k)) return 'S'; continue; }
        const x = String(v).toUpperCase();
        if (/NOT|INACTIVE|INVALID|SIGNAL|UNKNOWN|OFF|NO_/.test(x)) continue;
        if (/MANU|TIPP|^M$|^M_|_M$|^M\d/.test(x)) return 'M';
        if (/SPORT|^S$|_S$|^DS$/.test(x)) return 'S';
        if (/PARK|^P$/.test(x)) return 'P';
        if (/REVERSE|^R$/.test(x)) return 'R';
        if (/NEUTRAL|^N$/.test(x)) return 'N';
        if (/DRIVE|^D$|^D_|_D$/.test(x)) return 'D';
    }
    return undefined;
}
// VehicleCondition.statusConditionVehicle (BMW's vehicle state): names or wire numbers -> number.
// 5 = WOHNEN (living, no ignition), 7 = PRUEFEN_ANALYSE_DIAGNOSE (ignition on), 8 = drive
// readiness starting, 10 = FAHREN (drive-ready / READY, also with the engine off on a hybrid),
// 12 = drive readiness ending; 15 = no value.
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const conditionOf = (x) => { const n = typeof x === 'number' ? x : CONDITIONS[x]; return n >= 1 && n <= 12 ? n : undefined; };
/**
 * DataPowerTrain2.statusGearSelectionDrive: P / R / N and the engaged gear in one enum, names or
 * wire numbers (N = 1, R = 2, P = 3, NP = 4, _1 = 5 ... _9 = 13) -> { stage, gear } or undefined.
 * Some cars never send statusGearboxDrive; this field comes in another event group.
 */
function selectionOf(x) {
    const n = typeof x === 'number' ? x : { N: 1, R: 2, P: 3, NP: 4 }[x] || (/^_\d$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : undefined);
    if (n === 1) return { stage: 'N', gear: 0 };
    if (n === 2) return { stage: 'R', gear: -1 };
    if (n === 3) return { stage: 'P', gear: 0 };
    if (n === 4) return { stage: undefined, gear: 0 };              // N or P, not told apart
    if (n >= 5 && n <= 13) return { stage: 'D', gear: n - 4 };
    return undefined;                                               // initialising / invalid
}

// app.json "signals" entries per group (copy into the app)
const SIGNALS = {
    rpm: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2'],
    temps: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature'],
    speed: ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    accel: ['de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', 'statusLateralAccelerationMassCenter'],
    gear: ['de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', 'DataPowerTrain2'],
    torque: ['de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2'],
    condition: ['de.bmw.infrastructure.VehicleCondition', 'VehicleCondition'],
};

/* The group of each field Car reads (an extra field is its own group), and the values a group gives (data()). */
const FIELD_GROUP = {
    statusEngineSpeed2: 'rpm', statusEngineTemperature: 'temps', statusCarSpeed2: 'speed',
    statusLongitudinalAccelerationMassCenter: 'accel', statusLateralAccelerationMassCenter: 'accel',
    statusGearboxDrive: 'gear', DataPowerTrain2: 'gear', VehicleCondition: 'condition', statusActualValueTorque2: 'torque',
};
const LIVE_KEYS = { rpm: ['rpm'], temps: ['coolant', 'oil'], speed: ['speed'], accel: ['gLong', 'gLat'], gear: ['gear', 'stage', 'mode'],
    condition: ['condition'], torque: ['torque'] };
// fewer fields are let go after this long without them (Car.need)
const NEED_HOLD_MS = 20000;

/* No engine runs below this. A hybrid's engine stopping leaves its last value of the run-down as
 * the signal (160 rpm seen with the engine off), so anything lower reads as stopped. */
const ENGINE_STOPPED_RPM = 400;
const engineRpm = (v) => (typeof v === 'number' && v < ENGINE_STOPPED_RPM ? 0 : v);

/**
 * Learns the gearbox from rpm/speed ratios (one cluster per gear) so a gear
 * can be shown even when the car doesn't publish statusGearboxDrive.
 */
class GearGuess {
    constructor() { this.cl = []; }
    feed(rpm, kmh) {
        if (!(rpm > 1100 && kmh > 8)) return null;
        const k = rpm / kmh;
        let c = this.cl.find((x) => Math.abs(x.k - k) / x.k < 0.05);
        if (!c) { if (this.cl.length > 24) this.cl.sort((a, b) => b.n - a.n).pop(); c = { k, n: 0 }; this.cl.push(c); }
        c.n++; c.k += (k - c.k) / Math.min(c.n, 50);
        const gears = this.cl.filter((x) => x.n > 30).sort((a, b) => b.k - a.k);
        const i = gears.findIndex((x) => Math.abs(x.k - k) / x.k < 0.05);
        return i < 0 ? null : i + 1;
    }
}

class Car {
    constructor(ctx, groups, extra) {
        this.ctx = ctx; this.log = ctx.log;
        const over = (ctx.spec.config && ctx.spec.config.scaling) || {};
        this.S = Object.assign({}, SCALE, over);
        this.live = {}; this.lastCar = 0; this.listeners = [];
        this.sim = new Sim(); this.simData = this.sim.sample();
        this.demoActive = false; this.guess = new GearGuess();
        const sc = (k, raw) => {
            const c = this.S[k];
            if (!c || raw === undefined || raw === null || raw === c.invalid || (c.invalidFrom !== undefined && raw >= c.invalidFrom)) return null;
            return raw * c.factor + (c.offset || 0);
        };
        const put = (k, v, tick) => {
            if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) return;
            this.live[k] = v; this.lastCar = Date.now();
            // learned gear while driving; nothing at a standstill - the guess can't tell P, N or D
            // there, and "N" shown in park or in D was wrong
            if (k === 'rpm' || k === 'speed') { const g = this.guess.feed(this.live.rpm, this.live.speed); if (g !== null || this.live.speed < 3) this.guessed = this.live.speed < 3 ? undefined : g; }
            if (tick && !this.demoActive) this._emit(this.live, this.lastCar);
        };
        const watches = {};
        const add = (iface, field, fn) => { (watches[iface] = watches[iface] || {})[field] = fn; };
        if (groups.includes('rpm')) add('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', (v) => put('rpm', engineRpm(sc('rpm', v.actualValueRPMEngineCrankshaft)), true));
        if (groups.includes('temps')) add('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', (v) => { put('coolant', sc('temp', v.temperatureEngineDrive)); put('oil', sc('temp', v.temperatureEngineOilDrive)); });
        if (groups.includes('speed')) add('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', (v) => put('speed', sc('speed', v.speedVehicleCentreOfGravity), true));
        if (groups.includes('accel')) {
            add('de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', (v) => { const a = sc('accel', v.longitudinalAccelerationCentreOfGravity); put('gLong', a === null ? null : a / 9.80665, true); });
            add('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', (v) => { const a = sc('accel', v.lateralAccelerationCentreOfGravity); put('gLat', a === null ? null : a / 9.80665); });
        }
        if (groups.includes('gear')) {
            add('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', (v) => {
                const g = gearOf(v.statusActualGearDrive), s = stageOf(v.statusActualStageDrive);
                const keyOf = JSON.stringify(Object.keys(v || {}).filter((x) => x !== 'statusActualGearDrive').map((x) => [x, v[x]]));
                if (boxSeen.length < 24 && boxSeen.indexOf(keyOf) < 0) { boxSeen.push(keyOf); this.log.info('gearbox: ' + JSON.stringify(v)); }
                this.live.mode = modeOf(v);
                if (s !== undefined) put('stage', s);
                if (g !== undefined) put('gear', g);
            });
            const selSeen = [], boxSeen = [];
            add('de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2', (v) => {
                const raw = v && v.statusGearSelectionDrive, sel = selectionOf(raw);
                if (selSeen.length < 12 && selSeen.indexOf(String(raw)) < 0) { selSeen.push(String(raw)); this.log.info('gear selection: ' + JSON.stringify(raw)); }
                if (!sel) return;
                if (sel.stage !== undefined) put('stage', sel.stage);
                put('gear', sel.gear);
            });
        }
        if (groups.includes('condition')) add('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', (v) => put('condition', conditionOf(v && v.statusConditionVehicle)));
        // negative torque (engine braking while the rpm falls) counts as 0
        if (groups.includes('torque')) add('de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2', (v) => { const tq = sc('torque', v.actualValueTorqueCrankshaft); put('torque', tq === null ? null : Math.max(0, tq)); });
        Object.keys(extra || {}).forEach((iface) => Object.keys(extra[iface]).forEach((f) => add(iface, f, extra[iface][f])));
        // a parked car sends nothing new for minutes (fields are notified on change), so "no data for
        // a while" doesn't mean "no car": once a signal's provider is there, stay on live data
        // each interface watched for the fields wanted (need(); all until it is called): iface -> { fields, sub, shrinkAt }
        this.watches = watches; this.subs = {}; this.wanted = null; this.seenProvider = false;
        this.t0 = Date.now();
        this._sync(Date.now());

        // demo feed (20 Hz), only while the demo is on; with the car's data it looks once a second whether the demo is
        // wanted (the app in the background, on a car, costs no timer 20 times a second). On a busy or slow CPU the
        // timer fires late; replay every missed 50 ms step (up to 3 s) with its own timestamp, so timers, dyno and
        // brake maths see the same data on any machine.
        let simT = Date.now();
        const step = () => {
            const now = Date.now();
            const d = this._wantDemo();
            if (d !== this.demoActive) {
                this.demoActive = d; this.log.info(d ? 'demo data on' : 'live car data');
                if (d) { simT = now - 50; this.simData = this.sim.sample(simT); }
                this.listeners.forEach((l) => l.reset && l.reset());
            }
            if (d) {
                if (now - simT > 3000) simT = now - 3000;
                while (simT + 50 <= now) {
                    simT += 50;
                    this.simData = this.sim.sample(simT);
                    this._emit(this.simData, simT);
                }
            }
            const t = setTimeout(step, d ? 50 : 1000);
            if (!d && t.unref) t.unref();
        };
        setTimeout(step, 50);
    }

    /** Has the car answered: a value arrived, or a signal's provider is available. */
    carPresent() {
        if (!this.seenProvider) this.seenProvider = Object.keys(this.subs).some((i) => this.subs[i].sub && this.subs[i].sub.available);
        return this.lastCar > 0 || this.seenProvider;
    }

    /**
     * Only these are read from now on: groups ('rpm', 'temps', ...) and fields of `extra` by name. An interface none of
     * whose fields is wanted is let go (its proxy shut down), so the car stops sending them; a group no longer read loses
     * its value (data() has none). A new field is watched at once; fewer are let go after NEED_HOLD_MS of not being
     * wanted, so a choice that comes and goes (Auto) does not build proxies over and over, except at the first call.
     */
    need(list) {
        const first = this.wanted === null;
        this.wanted = new Set(list);
        this._sync(Date.now(), first);
    }
    /** Whether a group, or an extra field, is read now. */
    watching(name) { return this.wanted === null || this.wanted.has(name); }

    /* now: fewer fields held NEED_HOLD_MS from it; at once (the first need()) */
    _sync(now, atOnce) {
        Object.keys(this.watches).forEach((iface) => {
            const all = this.watches[iface], fields = Object.keys(all).filter((f) => this.watching(FIELD_GROUP[f] || f));
            const cur = this.subs[iface], have = cur ? cur.fields : [];
            const more = fields.some((f) => have.indexOf(f) < 0), fewer = have.some((f) => fields.indexOf(f) < 0);
            if (!more && !fewer) { if (cur) cur.shrinkAt = 0; return; }
            if (!more && fewer) {
                if (!cur.shrinkAt) cur.shrinkAt = now;
                if (now - cur.shrinkAt < NEED_HOLD_MS && !atOnce) return;
            }
            const gone = have.filter((f) => fields.indexOf(f) < 0);
            gone.forEach((f) => (LIVE_KEYS[FIELD_GROUP[f]] || []).forEach((k) => { delete this.live[k]; }));
            const name = iface.split('.').pop(), next = { fields, sub: null, shrinkAt: 0 };
            this.subs[iface] = next;
            const before = cur && cur.ready ? cur.ready.then((s) => s.shutdown()) : Promise.resolve();
            if (cur && !fields.length) this.log.info('signal ' + name + ' let go');
            if (!fields.length) { delete this.subs[iface]; before.catch(() => {}); return; }
            const handlers = {};
            fields.forEach((f) => { handlers[f] = all[f]; });
            next.ready = before.catch(() => {}).then(() => this.ctx.signals.watch(iface, '1', handlers, this.log)).then((s) => {
                next.sub = s;
                this.log.info('signal ' + name + (s.error ? ' error: ' + s.error : ' subscribed') + (this.wanted ? ' (' + fields.join(', ') + ')' : ''));
                return s;
            });
        });
    }

    _wantDemo() {
        const m = this.ctx.settings.get('demo');
        return m === 'on' || (m !== 'off' && !this.carPresent() && Date.now() - this.t0 > 5000);
    }

    data() {
        const src = this.demoActive ? this.simData : this.live;
        const d = Object.assign({}, src, { demo: this.demoActive });
        if (d.gear === undefined && !this.demoActive) { d.gear = this.guessed; d.gearGuessed = true; }
        return d;
    }

    /** fn(data, tMs) per sample; fn.reset() (optional) when the source switches live<->demo. */
    onSample(fn, reset) { this.listeners.push({ fn, reset }); }
    /** The demo drive's rev limit (the app's redline). */
    setRedline(rpm) { this.sim.setRedline(rpm); }

    _emit(d, t) {
        const data = Object.assign({}, d, { demo: this.demoActive });
        this.listeners.forEach((l) => { try { l.fn(data, t); } catch (e) { this.log.warn('sample: ' + e); } });
    }
}

Car.SIGNALS = SIGNALS;
Car.GearGuess = GearGuess;
Car.selectionOf = selectionOf;
Car.conditionOf = conditionOf;
module.exports = Car;
module.exports.modeOf = modeOf;
