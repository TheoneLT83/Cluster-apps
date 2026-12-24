// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The camera's distances, checked against the car's own speed (from 0.9.7).
//
// The owner has reported three times that a road user is nearer than the app says, the last time as "double", with
// the distance marks of 0.9.4 on the road. Nothing in the app's arithmetic doubles a distance, and the camera sends
// its number as a plain decimal; what the number counts in has only ever been judged from three photos. So the app
// measures it, with the one ruler the car carries: a thing that stands still comes towards the car at exactly the
// car's own speed. For every road user the camera itself calls parked or stopped, the app compares how much the
// camera's number for it fell with how far the car drove meanwhile:
//
//     scale = fall of the camera's number / metres driven
//
// 1 means the camera counts in metres; 2 means its number is twice the metres; 3.28 would be feet. Each stretch of GAUGE.run metres
// driven towards one such road user gives one sample; the scale is the median of the last GAUGE.keep samples, and
// counts as sure once there are GAUGE.sure of them from GAUGE.users different road users and they agree
// (GAUGE.spread). It is measured from the numbers as sent, so applying it does not change what is measured.
//
// The car's speed is BMW's own scene's (metres a second, counted against the map's lengths on the car: 0.93).
// Nothing here is tuned against a recording; the first drive with 0.9.7 is the first time it runs on a car.
const GAUGE = {
    speed: 4, fast: 70,        // m/s: the car's speed between these
    run: 10,                   // metres driven towards one road user for one sample
    least: 700,                // ms a sample must span
    near: 7, far: 120,         // the camera's number for the road user: between these
    aside: 9,                  // its number sideways: within this
    jump: 3, jumpShare: 4.5,   // a step of the number larger than this, plus this times the metres driven since, is another road user
    low: 0.3, high: 5.5,       // a sample outside these is not a measurement
    keep: 60, sure: 12, users: 5, spread: 0.25,
    same: 0.15,                // a scale this close to 1 is 1: the camera counts in metres
    least_k: 0.4, most_k: 4    // a scale outside these is not applied
};
// Where the scale is not 1, the zero point has to come from somewhere too. The only ground truth there is are two
// photos of 2026-11-28 and 2026-12-01 that show the app's number and the vehicle through the windscreen: 11 with
// about 4 m between the bumpers, 14 with 5 to 6 m. Their middle is kept whatever the scale: a road user sent at
// ANCHOR.sent stands ANCHOR.gap metres from the car's nose. The gap is then
//
//     gap = ANCHOR.gap + (sent - ANCHOR.sent) / scale
//
// With a scale of 2 that is sent / 2 - 1.5: half the number, counted from a point 1.5 m behind the car's nose to the
// nearest face of the road user. With a scale of 1 the app's older reading stays as it is (scene.js, AXLE).
const ANCHOR = { sent: 12.5, gap: 4.75 };
const FEET = 3.28084;   // feet in a metre

function median(sorted) { const n = sorted.length; return n ? (n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : null; }

class Gauge {
    constructor() { this.samples = []; this.open = {}; this.odo = 0; this.serial = 0; this.result = null; }
    // The car stood, the picture was closed, or time jumped: what was being measured is dropped. The samples stay.
    pause() { this.open = {}; }
    // One frame. `list`: the camera's road users as scene.objects() gives them (`sent`, `side`, `state`, `predicted`,
    // `crossing`, `id`); `fresh`: the camera has sent a new list since the frame before; `speed`: the car's, m/s.
    note(list, speed, now, dt, fresh) {
        const moving = typeof speed === 'number' && isFinite(speed) && speed >= GAUGE.speed && speed <= GAUGE.fast;
        if (!moving) { this.open = {}; return; }
        this.odo += speed * dt;
        if (!fresh) return;
        const met = {};
        (list || []).forEach(o => {
            if (!o || o.id === null || o.id === undefined || typeof o.sent !== 'number' || !isFinite(o.sent)) return;
            const still = (o.state === 'parked' || o.state === 'stopped') && !o.predicted && !o.crossing;
            if (!still || o.sent < GAUGE.near || o.sent > GAUGE.far || Math.abs(o.side || 0) > GAUGE.aside) return;
            met[o.id] = true;
            const seg = this.open[o.id];
            if (!seg || Math.abs(seg.last - o.sent) > GAUGE.jump + GAUGE.jumpShare * (this.odo - seg.lastOdo)) {
                this.open[o.id] = { sent0: o.sent, odo0: this.odo, at0: now, last: o.sent, lastOdo: this.odo, user: ++this.serial };
                return;
            }
            seg.last = o.sent; seg.lastOdo = this.odo;
            const run = this.odo - seg.odo0;
            if (run < GAUGE.run || now - seg.at0 < GAUGE.least) return;
            const k = (seg.sent0 - o.sent) / run;
            if (k > GAUGE.low && k < GAUGE.high) {
                this.samples.push({ k: k, user: seg.user });
                if (this.samples.length > GAUGE.keep) this.samples.shift();
                this.result = null;
            }
            seg.sent0 = o.sent; seg.odo0 = this.odo; seg.at0 = now;
        });
        Object.keys(this.open).forEach(id => { if (!met[id]) delete this.open[id]; });
    }
    // What has been measured: { k, n, users, spread, sure }. `k` is null before the first sample.
    value() {
        if (this.result) return this.result;
        const ks = this.samples.map(s => s.k).sort((a, b) => a - b), n = ks.length, users = {};
        this.samples.forEach(s => { users[s.user] = true; });
        const k = median(ks), quarter = i => ks[Math.min(n - 1, Math.max(0, Math.round(i * (n - 1))))];
        const spread = n >= 4 && k ? (quarter(0.75) - quarter(0.25)) / k : null, count = Object.keys(users).length;
        this.result = { k: k, n: n, users: count, spread: spread, sure: n >= GAUGE.sure && count >= GAUGE.users && spread !== null && spread <= GAUGE.spread };
        return this.result;
    }
}
// The scale the picture uses, and where it comes from.
//   mode      the setting: 'auto' (measured), 'sent' (the camera's number as it is), 'half', 'feet'
//   measured  Gauge.value() of this drive, or null
//   saved     the scale an earlier drive measured, or anything else where there is none
// Returns { k, how, measured }: `k` is what the camera's number is divided by (1: nothing changes).
function scaleFor(mode, measured, saved) {
    const usable = k => typeof k === 'number' && isFinite(k) && k >= GAUGE.least_k && k <= GAUGE.most_k;
    const snap = k => (Math.abs(k - 1) < GAUGE.same ? 1 : Math.round(k * 100) / 100);
    if (mode === 'half') return { k: 2, how: 'halved (a setting)', measured: measured || null };
    if (mode === 'feet') return { k: FEET, how: 'taken as feet (a setting)', measured: measured || null };
    if (mode === 'sent') return { k: 1, how: 'as the camera sends them (a setting)', measured: measured || null };
    if (measured && measured.sure && usable(measured.k)) return { k: snap(measured.k), how: 'measured on this drive', measured: measured };
    if (usable(saved)) return { k: snap(saved), how: 'measured on an earlier drive', measured: measured || null };
    return { k: 1, how: measured && measured.sure ? 'measured, but not believable: left as sent' : 'not measured yet: as the camera sends them', measured: measured || null };
}
// The scale to keep for the next drive: a sure, believable one that differs from the one kept; else null.
function keepable(measured, saved) {
    if (!measured || !measured.sure || !(measured.k >= GAUGE.least_k && measured.k <= GAUGE.most_k)) return null;
    const k = Math.round(measured.k * 100) / 100;
    return typeof saved === 'number' && isFinite(saved) && Math.abs(saved - k) < 0.05 ? null : k;
}
// The gap from the car's nose to the nearest face of a road user the camera sends at `sent`, for a scale other than 1.
function gapFor(sent, k) { return ANCHOR.gap + (sent - ANCHOR.sent) / k; }
// One line for the details view's small print.
function text(gap) {
    if (!gap) return '';
    const m = gap.measured, two = v => String(Math.round(v * 100) / 100);
    const seen = m && m.n ? 'the camera\'s number falls ' + two(m.k) + ' for each metre driven towards a parked or stopped road user (' + m.n + (m.n === 1 ? ' sample, ' : ' samples, ') +
        m.users + (m.users === 1 ? ' road user' : ' road users') + (m.sure ? '' : ', not sure yet') + ')' : 'no parked or stopped road user measured on this drive yet';
    return 'distances: ' + gap.how + (gap.k === 1 ? '' : ', the camera\'s number divided by ' + two(gap.k)) + ' | ' + seen;
}
module.exports = { Gauge, GAUGE, ANCHOR, FEET, scaleFor, keepable, gapFor, text };
