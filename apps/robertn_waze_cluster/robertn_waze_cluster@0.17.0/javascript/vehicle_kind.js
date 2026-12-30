// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * vehicle_kind - what drives this car: 'ice' (petrol or diesel only), 'phev' (a plug-in hybrid) or 'bev' (electric
 * only), or null while not known. The app then offers only what the car has: no battery readings on an ICE car, no
 * oil, coolant, gearbox, boost, revs or fuel on an electric one. The idea from Hyperionism's idrive7-cockpit-plus
 * (vehicle_profile.js); worked out here from what this app already reads.
 *
 * Evidence, from see({ rpm, oil, speed, fuelRange, hvSoc, hvRange }) at each car sample and mode(raw):
 *   engine    the revs above 300, an oil temperature, or fuel range left
 *   electric  a plug-in hybrid's own driving mode (FES actualValueModeDrivingExperience 15-28, or a name with HYBRID,
 *             ELECTRIC or PHEV), or eDrive's battery data
 *   not       a driving mode only petrol and diesel cars have (1-10: Sport ... Adaptive) says no plug-in hybrid
 * Decided: engine and electric -> phev; engine and a petrol/diesel mode, or engine for ICE_MS of driving with no
 * electric evidence -> ice; electric and no engine for BEV_MS of driving -> bev. Saved (dataDir/vehicle.json), so it is
 * known at once next time; new evidence moves it on (an ICE car seen electric is a plug-in hybrid).
 */
const fs = require('fs');
const path = require('path');

const ICE_MS = 120000, BEV_MS = 180000, MOVING_KMH = 5;
const KINDS = { ice: 1, phev: 1, bev: 1 };

/* A driving mode's evidence: 'electric', 'ice' or null. */
function modeEvidence(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    if (!isNaN(n)) return n >= 15 && n <= 28 ? 'electric' : n >= 1 && n <= 10 ? 'ice' : null;
    const s = String(raw).toUpperCase();
    return /HYBRID|ELECTRIC|ELEKTR|PHEV|EDRIVE/.test(s) ? 'electric' : /SPORT|COMFORT|ECO|ADAPTIVE/.test(s) ? 'ice' : null;
}

class VehicleKind {
    constructor(o) {
        this.log = o.log;
        this.now = o.now || Date.now;
        this.file = o.dataDir ? path.join(o.dataDir, 'vehicle.json') : null;
        this.kindNow = null;
        try { const k = JSON.parse(fs.readFileSync(this.file, 'utf8')).kind; if (KINDS[k]) this.kindNow = k; } catch (e) { /* not yet */ }
        this.engine = false;
        this.electric = false;
        this.iceMode = false;
        this.drivenMs = 0;
        this.lastAt = 0;
    }

    kind() { return this.kindNow; }

    /* The driving mode as the car sends it (FES statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience). */
    mode(raw) {
        const e = modeEvidence(raw);
        if (e === 'electric') this.electric = true;
        else if (e === 'ice') this.iceMode = true;
        this.decide();
    }

    see(t) {
        const num = (v) => typeof v === 'number' && isFinite(v);
        if ((num(t.rpm) && t.rpm > 300) || num(t.oil) || (num(t.fuelRange) && t.fuelRange > 0)) this.engine = true;
        if (num(t.hvSoc) || num(t.hvRange)) this.electric = true;
        const at = this.now();
        if (num(t.speed) && t.speed > MOVING_KMH && this.lastAt) this.drivenMs += Math.min(5000, at - this.lastAt);
        this.lastAt = at;
        this.decide();
    }

    decide() {
        let k = this.kindNow;
        if (this.engine && this.electric) k = 'phev';
        else if (this.engine && k !== 'phev' && (this.iceMode || this.drivenMs >= ICE_MS)) k = 'ice';
        else if (this.electric && !this.engine && (k === null || k === 'ice') && this.drivenMs >= BEV_MS) k = 'bev';
        else if (this.electric && k === 'ice') k = 'phev';
        if (k === this.kindNow) return;
        this.log.info('vehicle: ' + ({ ice: 'petrol or diesel', phev: 'plug-in hybrid', bev: 'electric' })[k] + (this.kindNow ? ' (was ' + this.kindNow + ')' : ''));
        this.kindNow = k;
        if (this.file) try { fs.writeFileSync(this.file, JSON.stringify({ kind: k })); } catch (e) { this.log.warn('vehicle save: ' + e); }
    }
}

/* Whether a reading fits the car: the battery's not on an ICE car, the engine's not on an electric one (null: all). */
const BATTERY = { kw: 1, ev: 1, soc: 1, power: 1 }, ENGINE = { oil: 1, coolant: 1, boost: 1, rpm: 1, gearbox: 1, fuel: 1, turbo: 1 };
function fits(k, kind, battery) {
    const isBattery = battery !== undefined ? battery : !!BATTERY[k];
    if (kind === 'ice' && isBattery) return false;
    if (kind === 'bev' && ENGINE[k]) return false;
    return true;
}

module.exports = { VehicleKind, modeEvidence, fits };
