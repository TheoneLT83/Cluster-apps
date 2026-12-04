// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// Car parks of the downloaded map, laid out for the picture (from 0.9.8): the outlines and aisles round the car,
// turned into the car's own frame. Nothing here touches a file or the network.
//
// What this rests on: the car's own position (position.js) and the direction it drives in. Both are good to a few
// metres and a few degrees at best, and an aisle is about six metres wide; so the picture is a sketch of the car
// park the car is in and of where its aisles run, not a measurement of where the car stands in it.
const { flat } = require('./road_mapmatch.js');
const REACH = 160;        // metres round the car that are laid out
const AISLE_NEAR = 5;     // metres from an aisle's line within which the car counts as on it
const AISLE_WIDE = 6;     // metres an aisle is drawn wide: the map gives no width
const EARS_MOST = 120;    // corners up to which an outline is filled; a longer one is drawn as its edge only

function boxOf(pts) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    pts.forEach(p => { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; });
    return b;
}
// Twice the area an outline encloses: more than 0 where it runs counter-clockwise.
function twice(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return a;
}
function cross(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
// Whether a place lies inside an outline.
function inside(p, pts) {
    let odd = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i], b = pts[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd;
    }
    return odd;
}
// How far a place is from a piece of line.
function gap(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    return Math.sqrt(Math.pow(p[0] - a[0] - t * dx, 2) + Math.pow(p[1] - a[1] - t * dy, 2));
}
// An outline cut into triangles, each three numbers of its corners: a corner that sticks out and has no other
// corner in its triangle is cut off, until three are left. An outline that crosses itself is filled as far as that goes.
function ears(pts) {
    const n = pts.length;
    if (n < 3 || n > EARS_MOST) return [];
    const ccw = twice(pts) > 0, idx = [], out = [];
    for (let i = 0; i < n; i++) idx.push(ccw ? i : n - 1 - i);
    const within = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
    for (let guard = 0; idx.length > 3 && guard < n * n; guard++) {
        let cut = -1;
        for (let i = 0; i < idx.length && cut < 0; i++) {
            const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length], a = pts[ia], b = pts[ib], c = pts[ic];
            if (cross(a, b, c) <= 1e-9) continue;
            let empty = true;
            for (let j = 0; j < idx.length && empty; j++) { const k = idx[j]; if (k !== ia && k !== ib && k !== ic && within(pts[k], a, b, c)) empty = false; }
            if (empty) { out.push([ia, ib, ic]); cut = i; }
        }
        if (cut < 0) return out;
        idx.splice(cut, 1);
    }
    if (idx.length === 3 && cross(pts[idx[0]], pts[idx[1]], pts[idx[2]]) > 1e-9) out.push([idx[0], idx[1], idx[2]]);
    return out;
}
// The car parks of some squares (osm.lotOpen), laid out flat: metres east and north of `origin` ([longitude,
// latitude]). A car park that lies in two squares is kept once.
function lay(tiles, origin) {
    const k = Math.cos(origin[1] * Math.PI / 180), seen = {}, lots = [], aisles = [];
    const once = (what, pts) => { const a = pts[0], b = pts[pts.length - 1], name = what + pts.length + '/' + Math.round(a[0]) + ',' + Math.round(a[1]) + '/' + Math.round(b[0]) + ',' + Math.round(b[1]); if (seen[name]) return false; seen[name] = true; return true; };
    (tiles || []).forEach(t => {
        if (!t) return;
        t.lots.forEach(l => { const pts = l.pts.map(p => flat(p, origin, k)); if (once('l', pts)) lots.push({ kind: l.kind, access: l.access, spaces: l.spaces, fee: l.fee, pts: pts, box: boxOf(pts), size: Math.abs(twice(pts)) / 2, tris: null }); });
        t.aisles.forEach(a => { const pts = a.pts.map(p => flat(p, origin, k)); if (once('a', pts)) aisles.push({ one: a.one, pts: pts, box: boxOf(pts) }); });
    });
    return { origin: origin, k: k, lots: lots, aisles: aisles };
}
// What of it lies round the car, in the car's frame: metres ahead, metres to the left.
//   at       the car's place, flat (east, north)
//   heading  the direction it points in: radians, east 0, turning left counted up; null where not known
// Returns { inside, on, near, lots, aisles }:
//   inside   the car park the car is in ({ kind, access, spaces, fee }; the smallest, where one lies in another), or null
//   on       the car is in a car park or on an aisle of one
//   near     how many outlines and aisles lie within REACH
//   lots     [{ pts, tris, mine }] and aisles [{ pts, one }], only where `on` and the heading is known
function view(laid, at, heading) {
    const close = b => b[0] - REACH < at[0] && b[2] + REACH > at[0] && b[1] - REACH < at[1] && b[3] + REACH > at[1];
    const lots = laid.lots.filter(l => close(l.box)), aisles = laid.aisles.filter(a => close(a.box));
    let mine = null, onAisle = false;
    lots.forEach(l => { if (at[0] >= l.box[0] && at[0] <= l.box[2] && at[1] >= l.box[1] && at[1] <= l.box[3] && inside(at, l.pts) && (!mine || l.size < mine.size)) mine = l; });
    aisles.forEach(a => { for (let i = 1; i < a.pts.length && !onAisle; i++) if (gap(at, a.pts[i - 1], a.pts[i]) <= AISLE_NEAR) onAisle = true; });
    const out = { inside: mine ? { kind: mine.kind, access: mine.access, spaces: mine.spaces, fee: mine.fee } : null, on: !!mine || onAisle,
        near: { lots: lots.length, aisles: aisles.length }, lots: [], aisles: [] };
    if (!out.on || typeof heading !== 'number' || !isFinite(heading)) return out;
    const c = Math.cos(heading), s = Math.sin(heading), turn = p => { const dx = p[0] - at[0], dy = p[1] - at[1]; return [dx * c + dy * s, dy * c - dx * s]; };
    lots.forEach(l => { if (!l.tris) l.tris = ears(l.pts); out.lots.push({ pts: l.pts.map(turn), tris: l.tris, mine: l === mine }); });
    aisles.forEach(a => out.aisles.push({ pts: a.pts.map(turn), one: a.one }));
    return out;
}
// A car park in a few words, for the picture: "Car park, multi-storey, 240 spaces, for customers".
function words(lot) {
    if (!lot) return '';
    const kind = { surface: '', 'multi-storey': 'multi-storey', underground: 'underground', rooftop: 'on a roof', carports: 'carports', garage_boxes: 'garages', sheds: 'sheds' }[lot.kind] || '';
    const who = { customers: 'for customers', private: 'private', permit: 'with a permit', residents: 'for residents', employees: 'for staff', no: 'no entry', delivery: 'for deliveries' }[lot.access] || '';
    return ['Car park', kind, lot.spaces ? lot.spaces + (lot.spaces === 1 ? ' space' : ' spaces') : '', who, lot.fee === 'yes' ? 'a fee' : ''].filter(Boolean).join(', ');
}
module.exports = { lay, view, ears, inside, gap, words, REACH, AISLE_NEAR, AISLE_WIDE };
