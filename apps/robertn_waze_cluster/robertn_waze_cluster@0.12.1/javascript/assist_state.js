// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * assist_state - what BMW's cluster shows of the driving assistance, read from the car's own display signals:
 *
 *   dds     the cluster's own display data (DisplayDataServer2.functionalLibraryData; DisplayDataServer on older
 *           units): the cruise control's or limiter's symbol (ldmIconId) and its state (ldmIconState: ACTIVE green,
 *           OVERRIDE grey while the accelerator overrides it, STANDBY), the set speed and its colour, the distance
 *           bars, and the steering wheel (trafficJamAssist.steeringWheel: ACTIVE_GREEN, STAND_BY_GREY, ...). Taken
 *           over the others when it is sent.
 *   long    the cruise control and the speed limiter (TrafficSignDisplayControl.displayDriverAssistanceLongitudinal;
 *           FASuS.displayDriverAssistenceSystemLongitudinalGuidance on cars that send only that): which one is on,
 *           active or on standby, and its set speed
 *   wheel   the steering wheel symbol (DisplayDriverAssistanceLateralCoordinated.displaySteeringWheel): shown or not,
 *           its colour (green: steering; grey: not available now), blinking, the hands-on symbol
 *   xad     what of the assistance can be shown (StatusDisplayXADAndSpeed.statusDisplayXAD)
 *
 * What is shown is logged once when it changes ("assist: ..."); a signal's own values are not (65 lines in a few minutes
 * of driving), only the first of each source, so the log says which the car sends.
 * state() is what is known now; onChange(fn) is called after each change.
 */
const LONG = 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl';
const FASUS = 'de.bmw.infotainment.fasus.FASuS';
const LATERAL = 'de.bmw.dass.driverassistanceapplications.DisplayDriverAssistanceLateralCoordinated';
const XAD = 'de.bmw.dass.driverassistanceapplications.StatusDisplayXADAndSpeed';
const DDS2 = 'de.bmw.infotainment.displaydata.DisplayDataServer2';
const DDS = 'de.bmw.infotainment.displaydataserver.DisplayDataServer';

/* Of the cluster's display data, only what the assistance shows (the rest, the speed and revs, changes all the time). */
function fromDds2(v) {
    if (!v || typeof v !== 'object') return null;
    const t = v.trafficJamAssist || {}, ss = v.ldmSetSpeed || {};
    return { icon: v.ldmIconId, state: v.ldmIconState, set: ss.ldmSetSpeedValue, setColour: ss.ldmSetSpeedColour, bars: v.ldmAccBars,
        wheel: t.steeringWheel, hands: t.handsOn, unit: v.speed && v.speed.unitFirstSpeed };
}
function fromDds(v) {
    if (!v || typeof v !== 'object') return null;
    const t = v.trafficJamAssist || {}, a = v.activeCruiseControl || {};
    return { sym: v.ldmSym, symColour: v.ldmSymColor, limiter: v.statusLimiter, set: v.cruiseCtrlSpeedHUD, accSym: a.symbolACC, bars: a.barsColorACC, dist: a.accBarsHUD,
        wheel: t.steeringWheel, hands: t.ldmHandsSymbol };
}

// the signal's own housekeeping, not what it shows
const SKIP = { length: 1, counter: 1, dataID: 1, cRC: 1 };
function plain(v) {
    if (!v || typeof v !== 'object') return v;
    const o = {};
    Object.keys(v).forEach((k) => { if (!SKIP[k] && !/^(cRC|alive|cHL)/.test(k)) o[k] = v[k]; });
    return o;
}

class AssistState {
    constructor(o) {
        this.signals = o.signals;
        this.log = o.log;
        this.raw = {};
        this.subs = [];
        this.fns = [];
    }

    start() {
        if (this.subs.length) return;
        const watch = (iface, field, name, pick) => {
            this.subs.push(this.signals.watch(iface, '1', { [field]: (v) => this.got(name, pick ? pick(v) : v) }, this.log)
                .catch((e) => { this.log.warn('assist: ' + name + ': ' + (e && e.message || e)); return null; }));
        };
        watch(LONG, 'displayDriverAssistanceLongitudinal', 'long');
        watch(FASUS, 'displayDriverAssistenceSystemLongitudinalGuidance', 'fasus');
        watch(LATERAL, 'displaySteeringWheel', 'wheel');
        watch(XAD, 'statusDisplayXAD', 'xad');
        watch(DDS2, 'functionalLibraryData', 'dds', fromDds2);
        watch(DDS, 'functionalLibraryData', 'dds1', fromDds);
    }

    stop() {
        this.subs.forEach((p) => p.then((s) => s && s.shutdown && s.shutdown()));
        this.subs = [];
    }

    onChange(fn) { this.fns.push(fn); }

    got(name, v) {
        const p = plain(v), key = JSON.stringify(p);
        if (this.raw[name] && this.raw[name].key === key) return;
        if (!this.raw[name]) this.log.info('assist: ' + name + ' sent ' + key);
        this.raw[name] = { key, v: p };
        const shown = JSON.stringify(this.state());
        if (shown === this.shown) return;
        this.shown = shown;
        this.log.info('assist: shown ' + shown);
        this.fns.forEach((fn) => fn());
    }

    /* What is shown now: { cruise: 'ACC'|'CC'|null, active, speed, limiter: 'active'|'standby'|null, wheel: 'green'|'grey'|'warning'|null, blink, handsOn } */
    state() {
        const l = this.raw.long && this.raw.long.v, f = this.raw.fasus && this.raw.fasus.v, w = this.raw.wheel && this.raw.wheel.v;
        const s = { cruise: null, active: false, speed: null, limiter: null, wheel: null, blink: false, handsOn: false };
        const d = this.raw.dds && this.raw.dds.v;
        if (d && d.icon !== undefined) {
            const on = d.state === 'ACTIVE' || d.state === 'BRAKE_ONLY';
            if (d.icon === 'SLD') s.limiter = on ? 'active' : d.state && d.state !== 'OFF' ? 'standby' : null;
            else if (/^ACC|^DCC/.test(d.icon || '')) { s.cruise = /^ACC/.test(d.icon) ? 'ACC' : 'CC'; s.active = on; }
            if (d.setColour && d.setColour !== 'OFF' && typeof d.set === 'number') s.speed = d.set;
            if (d.setColour === 'ACTIVE_GREEN' && (s.cruise || s.limiter)) { s.active = true; if (s.limiter) s.limiter = 'active'; }
            if (d.wheel && d.wheel !== 'OFF') {
                s.wheel = d.wheel === 'ACTIVE_GREEN' ? 'green' : /^RED/.test(d.wheel) ? 'warning' : /^YELLOW/.test(d.wheel) ? 'warning' : 'grey';
                s.blink = /BLINKING/.test(d.wheel);
            }
            s.handsOn = d.hands === 'ANIMATION_ON';
            s.bars = d.bars;
            return s;
        }
        const o = this.raw.dds1 && this.raw.dds1.v;
        if (o && o.sym !== undefined) {
            // ldmSym: the symbol (ACC, DCC, SLD the limiter, ASSIST the Driving Assistant's cruise); ldmSymColor: green while it
            // holds the speed, grey on standby or while the accelerator overrides it (UEBERTRETEN; the bars then PASSOVER)
            const sym = String(o.sym || ''), col = String(o.symColour || ''), over = col === 'LDM_UEBERTRETEN' || o.bars === 'LDM_PASSOVER';
            const on = (col === 'LDM_ACTIVE' || col === 'LDM_BRAKE_ONLY') && !over;
            if (/_SLD/.test(sym)) s.limiter = on ? 'active' : col && col !== 'LDM_OFF' ? 'standby' : null;
            else if (sym && sym !== 'LDM_SYM_NONE' && col !== 'LDM_OFF') { s.cruise = /DCC/.test(sym) ? 'CC' : 'ACC'; s.active = on; }
            if ((s.cruise || s.limiter) && typeof o.set === 'number' && o.set > 0 && o.set < 400) s.speed = o.set;
            const w = String(o.wheel || '');
            if (w && w !== 'LDM_STW_OFF') s.wheel = w === 'LDM_STW_GREEN' ? 'green' : w === 'LDM_STW_GREY' ? 'grey' : 'warning';
            s.handsOn = o.hands === 'LDM_HANDS_ON';
            // the distance to the car in front as set (activeCruiseControl.accBarsHUD: the bars BMW shows, 1-4)
            if (s.cruise && typeof o.dist === 'number' && o.dist > 0) {
                s.distance = o.dist;
                // the bars' colour (barsColorACC): green while it keeps the distance, grey while the accelerator overrides it or on
                // standby, red when too close
                s.distanceColour = o.bars === 'LDM_ACTIVE' ? 'green' : o.bars === 'LDM_CRITICAL' ? 'red' : 'grey';
            }
            return s;
        }
        if (l && !l.invalidFlag) {
            const x = l.dispXCC || {}, sld = l.dispSLD || {}, rq = l.dispRequestedSpeed || {};
            if (x.dispXCCStatus === 'DISP_ACC' || x.dispXCCStatus === 'DISP_XCC') {
                s.cruise = x.dispXCCStatus === 'DISP_ACC' ? 'ACC' : 'CC';
                s.active = !!x.functionActive;
            }
            if (sld.dispSLDStatus === 'SLD_ACTIVE') s.limiter = 'active';
            else if (sld.dispSLDStatus === 'SLD_STANDBY') s.limiter = 'standby';
            if (rq.dispRequestedSpeedStatus && rq.dispRequestedSpeedStatus !== 'NO_DISP_OF_REQUESTED_SPEED' && typeof l.valueRequestedSpeed === 'number')
                s.speed = l.valueRequestedSpeed;
        } else if (f) {
            if (f.activeFunctionDriverAssistenceSystemLDM === 'XCC_AKTIV') { s.cruise = 'CC'; s.active = true; }
            if (f.activeFunctionDriverAssistenceSystemLDM === 'SLD_AKTIV') s.limiter = 'active';
            if (f.displayRequestSpeed && typeof f.valueRequestSpeed === 'number') s.speed = f.valueRequestSpeed;
        }
        if (w && w.steeringWheelDisplay === 'DISPLAY') {
            s.wheel = w.steeringWheelColor === 'DISPLAY_ACTIVE_GUIDING' ? 'green' : w.steeringWheelColor === 'DISPLAY_WARNING' ? 'warning' : 'grey';
            s.blink = w.steeringWheelAnimation === 'BLINKING';
            s.handsOn = w.handsOnSymbol === 'DISPLAY';
        }
        return s;
    }
}

module.exports = { AssistState, plain };
