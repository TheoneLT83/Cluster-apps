// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * dest_info - the route's end for the fullscreen map: the time and the distance left, and the arrival time, from the
 * navigation's Guidance.finalDestinationInfo (CarPlay's, Android Auto's or BMW's route, NavController forwards the
 * phone's last waypoint). Watched only while the fullscreen map shows (watch(true)).
 *
 * The struct (de_bmw_infotainment_navigation_guiding_Guidance): travelTime (s left), estimatedArrivalTime
 * { date, time { invalid, hour, minute } }, formattedDistance { distance "12,4", unit, rawDistance (m) }; a list of
 * waypoints is taken at its last one. now() is { arrival 'HH:MM' or '', seconds, metres } or null without a route.
 * The arrival time is shown only where it agrees with this clock plus the time left (within ARRIVE_SLACK_MS): the
 * phone's hour can be another time zone's, and the head unit's clock can be off; no arrival rather than a wrong one.
 */
const GUIDANCE = 'de.bmw.infotainment.navigation.guiding.Guidance';
const MAX_S = 7 * 86400, MAX_M = 40000000;
const ARRIVE_SLACK_MS = 3 * 60000;
// formattedDistance's unit as the navigation names it, in metres
const UNIT_M = { 0: null, 1: 1000, 4: 1, KM: 1000, KILOMETERS: 1000, KILOMETRES: 1000, M: 1, METERS: 1, METRES: 1,
    MI: 1609.344, MILES: 1609.344, FT: 0.3048, FEET: 0.3048, YD: 0.9144, YARDS: 0.9144 };

const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

function metresOf(fd) {
    if (!obj(fd)) return null;
    const raw = num(fd.rawDistance);
    if (raw !== null && raw >= 0 && raw < MAX_M) return Math.round(raw);
    if (fd.distance === undefined || fd.distance === null) return null;
    const n = parseFloat(String(fd.distance).trim().replace(',', '.'));
    const u = obj(fd.unit) ? fd.unit.name || fd.unit.value : fd.unit;
    const k = UNIT_M[typeof u === 'string' ? u.toUpperCase() : u];
    return isFinite(n) && n >= 0 && k ? Math.round(n * k) : null;
}

/* { arrival: [h, m] or null, seconds, metres } from the field's value, or null: no route. */
function destOf(v) {
    const list = Array.isArray(v) ? v : obj(v) && Array.isArray(v.waypoints) ? v.waypoints : [v];
    const w = list.length ? list[list.length - 1] : null;
    if (!obj(w)) return null;
    const tt = num(w.travelTime), seconds = tt !== null && tt > 0 && tt < MAX_S ? Math.round(tt) : null;
    const metres = metresOf(w.formattedDistance || w.distanceToDestination);
    const at = obj(w.estimatedArrivalTime) ? w.estimatedArrivalTime : null, t = at && obj(at.time) ? at.time : at;
    const h = t && num(t.hour), m = t && num(t.minute);
    const arrival = t && !t.invalid && Number.isInteger(h) && Number.isInteger(m) && h < 24 && m < 60 ? [h, m] : null;
    if (seconds === null && !metres) return null;
    return { arrival, seconds, metres };
}

/* 'HH:MM' where the given arrival agrees with now plus the time left, else ''. */
function arrivalAt(d, nowMs) {
    if (!d || !d.arrival || d.seconds === null) return '';
    const due = new Date(nowMs + d.seconds * 1000);
    const at = new Date(due.getTime());
    at.setHours(d.arrival[0], d.arrival[1], 0, 0);
    // the nearest such time of day to when it is due (a route over midnight)
    const day = 86400000, diff = ((at - due) % day + day * 1.5) % day - day / 2;
    if (Math.abs(diff) > ARRIVE_SLACK_MS) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return pad(d.arrival[0]) + ':' + pad(d.arrival[1]);
}

/* The time left as the cluster shows it: '8 min', '1 h 05 min'. */
function leftText(s) {
    if (s === null) return '';
    const min = Math.max(1, Math.ceil(s / 60));
    return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') + ' min';
}

/* The distance left: '850 m', '8.4 km', '123 km'; in miles (and yards under a tenth) with mi. */
function distText(m, mi) {
    if (!m) return '';
    if (mi) {
        const miles = m / 1609.344;
        return miles < 0.1 ? Math.round(m / 0.9144) + ' yd' : (miles < 10 ? miles.toFixed(1) : String(Math.round(miles))) + ' mi';
    }
    return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m < 10000 ? (m / 1000).toFixed(1) : String(Math.round(m / 1000))) + ' km';
}

class DestInfo {
    constructor(o) {
        this.signals = o.signals;
        this.log = o.log;
        this.sub = null;
        this.fns = [];
        this.dest = null;
        this.odd = false;
    }

    onChange(fn) { this.fns.push(fn); }

    /* Watched (on) or not; idempotent. Nothing's kept when off. */
    watch(on) {
        if (!!on === !!this.sub) return;
        if (!on) {
            this.sub.then((s) => s && s.shutdown && s.shutdown());
            this.sub = null;
            this.dest = null;
            return;
        }
        this.sub = this.signals.watch(GUIDANCE, 'Main_Instance', { finalDestinationInfo: (v) => this.got(v) }, this.log)
            .catch((e) => { this.log.warn('destination: ' + (e && e.message || e)); return null; });
    }

    got(v) {
        const d = destOf(v);
        if (!d && v && !this.odd && typeof v === 'object' && Object.keys(v).length) {
            this.odd = true;
            this.log.info('destination: not read: ' + JSON.stringify(v).slice(0, 400));
        }
        const key = JSON.stringify(d), was = JSON.stringify(this.dest);
        this.dest = d;
        if (key !== was) this.fns.forEach((fn) => fn());
    }

    /* { arrival, left, dist } as shown, or null: no route. */
    now(mi, nowMs) {
        const d = this.dest;
        if (!d) return null;
        return { arrival: arrivalAt(d, nowMs === undefined ? Date.now() : nowMs), left: leftText(d.seconds), dist: distText(d.metres, mi) };
    }
}

module.exports = { DestInfo, destOf, arrivalAt, leftText, distText, GUIDANCE };
