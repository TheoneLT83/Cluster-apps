// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * blink_clock - the turn signals' blink, in step with the car's own lamps.
 *
 * The car says when a flash begins, by one of (the better one, once it came, over the other):
 *
 *   lamp     CDS2.statusIndicate going from no lamp to a lamp
 *   repeat   the turn signal's own message (Light.StatusFunctionsIndicators2) sent again unchanged at each flash, and once
 *            more some 80 ms later (an echo, left out)
 *
 * The time between flashes is measured (633 to 687 ms in drives logged) and the clock runs on by itself, so a message
 * late or missed does not move the picture. What was measured is kept in dataDir/blink.json for the next drive. A car
 * that sends neither blinks at that pace from the turn signal's start.
 *
 *   const clock = new BlinkClock({ dataDir, log });
 *   clock.start(now)            a turn signal came on: a flash begins
 *   clock.flash(source, now)    the car said a flash begins
 *   clock.lit(now)              whether the arrow is lit
 *   clock.next(now)             ms until that changes
 */
const fs = require('fs');
const path = require('path');

const PERIOD_MS = 640;
/* The pace of a turn signal, and about twice it with a lamp broken. */
const NORMAL = [500, 1100], FAST = [270, 450];
/* A message nearer the flash before than this is its echo. */
const ECHO_MS = 200;
/* The arrow is drawn this much ahead: what a picture takes from here to the windscreen. */
const LEAD_MS = 100;
const RANK = { repeat: 1, lamp: 2 };
const KEEP = 9, ENOUGH = 3;
const within = (v, r) => v >= r[0] && v <= r[1];
/* The pace of some gaps: the mean of those near the middle one (messages late by turns make each gap long or short). */
const pace = (a) => {
    const mid = a.slice().sort((x, y) => x - y)[a.length >> 1], near = a.filter((g) => Math.abs(g - mid) < mid * 0.15);
    return near.reduce((x, y) => x + y, 0) / near.length;
};
/* A clock that nothing sets (the car's time can jump), ms. */
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };

class BlinkClock {
    constructor(opts) {
        const o = opts || {};
        this.log = o.log || { info() {}, warn() {} };
        this.now = o.now || mono;
        this.lead = o.lead === undefined ? LEAD_MS : o.lead;
        this.file = o.dataDir ? path.join(o.dataDir, 'blink.json') : null;
        this.normal = PERIOD_MS;            // the car's own pace
        this.saved = 0;
        try {
            const ms = JSON.parse(fs.readFileSync(this.file, 'utf8')).ms;
            if (within(ms, NORMAL)) this.normal = this.saved = ms;
        } catch (e) { /* none yet */ }
        this.told = false;
        this.start();
    }

    start(at) {
        this.anchor = at === undefined ? this.now() : at;   // where a flash began
        this.period = this.normal;          // this signal's pace
        this.source = null;
        this.last = null;                   // the car's last flash
        this.gaps = [];
    }

    flash(source, at) {
        const t = at === undefined ? this.now() : at;
        if (RANK[source] < (RANK[this.source] || 0)) return;
        if (source !== this.source) { this.source = source; this.last = null; this.gaps = []; }
        const since = t - (this.last === null ? this.anchor : this.last);
        if (since < ECHO_MS) {
            // the signal's first flash: a lamp says it itself, a repeated message only follows it
            if (this.last === null && source === 'lamp') this.anchor = t;
            if (this.last === null) this.last = this.anchor;
            return;
        }
        this.last = t;
        this._gap(since);
        // a message comes late, never early: an early one is followed more than a late one; far off starts afresh
        const off = t - (this.anchor + Math.round((t - this.anchor) / this.period) * this.period);
        this.anchor = Math.abs(off) > this.period / 4 ? t : t - off + off * (off < 0 ? 0.8 : 0.15);
    }

    /* The pace from the gaps between flashes: those at a turn signal's, or at a broken lamp's. */
    _gap(ms) {
        // a flash not told: its gap is two of them
        this.gaps.push(ms > 1.6 * this.normal && ms < 2.4 * this.normal ? ms / 2 : ms);
        if (this.gaps.length > KEEP) this.gaps.shift();
        const lately = this.gaps.slice(-ENOUGH), normal = this.gaps.filter((g) => within(g, NORMAL));
        if (lately.length === ENOUGH && lately.every((g) => within(g, FAST))) { this.period = pace(lately); return; }
        if (normal.length < ENOUGH) return;
        this.period = pace(normal);
        if (!this.told) { this.told = true; this.log.info('turn signals: the car blinks every ' + Math.round(this.period) + ' ms (' + this.source + ')'); }
        if (normal.length < KEEP) return;
        this.normal = this.period;
        if (!this.file || Math.abs(this.normal - this.saved) < 5) return;
        this.saved = Math.round(this.normal);
        try { fs.writeFileSync(this.file, JSON.stringify({ ms: this.saved })); } catch (e) { this.log.warn('turn signals: ' + e.message); }
    }

    _phase(at) {
        const t = (at === undefined ? this.now() : at) + this.lead - this.anchor;
        // (before a flash begins at the anchor: that flash's own)
        return ((t % this.period) + this.period) % this.period;
    }
    lit(at) { return this._phase(at) < this.period / 2; }
    next(at) { const p = this._phase(at), half = this.period / 2; return Math.max(1, Math.ceil(p < half ? half - p : this.period - p)); }
}

/* Whether a lamp is lit, from CDS2.statusIndicate: 0 off, 1 left, 2 right, 3 both; null: no value. */
function lampLit(v) {
    const raw = v && typeof v === 'object' ? v.statusIndicateDirection : v;
    if (typeof raw === 'string' && !/^\d+$/.test(raw)) return /_EIN$/.test(raw) ? true : /AUS/.test(raw) ? false : null;
    const n = raw === null || raw === undefined ? NaN : Number(raw);
    return n >= 0 && n <= 3 ? n > 0 : null;
}

module.exports = { BlinkClock, lampLit, PERIOD_MS, LEAD_MS };
