// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// Which roads of the downloaded map the path ahead runs on, and what the map says along it: the
// lanes and their arrows, the side roads that join, and the traffic lights and stop signs that
// stand on it. Plain numbers in, plain numbers out: nothing here reads a file or the car.
//
// The path is BMW's own (the map service's most probable path, as a line of places). The map is
// OpenStreetMap's. The two are different maps of the same roads, a few metres apart, so a road
// of the one is taken as the path's where it runs beside it, in its direction, and best of all
// where it is the road the path was on a moment ago.
//
// Where the navigation's map sends no path, the road ahead is worked out from the downloaded map
// alone (follow): the road the car is on, by its own position and direction, and then that road
// as it goes on. That is a guess at every fork, and is used as one (see follow).
const osm = require('./road_osm.js');
const NORTH = 110540, EAST = 111320;   // metres to a degree of latitude, and of longitude at the equator
const CELL = 50;                       // metres: the grid the roads are sorted into
const STEP = 8;                        // metres between the places of the path that are looked up
const MOST = 2400;                     // metres of path looked at
const NEAR = 14, TURNED = 0.6;         // a road further aside (m) or more across (radians) is not the path's
const STAY = 5;                        // metres a road already followed is preferred by
const JOIN = 0.38;                     // radians: a road that leaves at less than this is the road itself going on
const BACK = 2.45;                     // radians: one that leaves at more than this runs back alongside and is not drawn as a side road
const REACH = 40;                      // metres within which a sign belongs to the junction it stands before
const OWN_NEAR = 30;                   // metres the car's own position may lie beside the road it is on
const OWN_KEEP = 12;                   // metres the road followed a moment ago is preferred by
const OWN_BEHIND = 30;                 // metres of road kept behind the car
const OWN_MOST = 2600;                 // metres of road followed
const STRAIGHT = 0.9;                  // radians: at a road's end, a road that leaves at more than this is a turn, and the line ends
const RANK = 0.15;                     // radians a road of another class counts as turned, for each step between the classes

function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
// A place [longitude, latitude] in metres east and north of `origin`.
function flat(p, origin, k) { return [(p[0] - origin[0]) * EAST * k, (p[1] - origin[1]) * NORTH]; }
function nameOf(p) { return Math.round(p[0] * 1e6) + ',' + Math.round(p[1] * 1e6); }

// The roads of some squares, laid out flat round `origin` and sorted for looking up by place; with `reach` (metres),
// only those with a corner within that far of it (less to hold). A piece of road (way `at`, from its corner i) is
// held as one number, at * PIECE + i; a place's name (nameOf) is worked out from the way's own corners when asked.
const PIECE = 65536;
class Roads {
    constructor(tiles, origin, reach) {
        this.origin = origin; this.k = Math.cos(origin[1] * Math.PI / 180);
        this.ways = []; this.cells = {}; this.joins = {}; this.signs = [];
        const have = {}, first = {};
        tiles.forEach(tile => {
            if (!tile) return;
            tile.ways.forEach(w => {
                const id = w.id || ('n' + this.ways.length);
                if (have[id]) return;      // a road that crosses a square's edge is in both squares
                const xy = w.pts.map(p => flat(p, origin, this.k));
                if (reach && !xy.some(p => Math.abs(p[0]) <= reach && Math.abs(p[1]) <= reach) || w.pts.length > PIECE) return;
                have[id] = true;
                const at = this.ways.length;
                this.ways.push({ way: w, xy: xy });
                // where roads meet: a place two corners share (of two roads, or of one that comes round to itself)
                w.pts.forEach((p, i) => {
                    const n = nameOf(p), j = this.joins[n];
                    if (j) j.push(at * PIECE + i);
                    else if (first[n] !== undefined) { this.joins[n] = [first[n], at * PIECE + i]; }
                    else first[n] = at * PIECE + i;
                });
                for (let i = 0; i + 1 < xy.length; i++) {
                    const a = xy[i], b = xy[i + 1];
                    const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
                    const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
                    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue;    // a single piece kilometres long: left out
                    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) { const c = cx + ':' + cy; (this.cells[c] = this.cells[c] || []).push(at * PIECE + i); }
                }
            });
            tile.nodes.forEach(n => { const name = nameOf(n.at); if (!have['s' + name]) { have['s' + name] = true; this.signs.push({ kind: n.kind, facing: n.facing, name: name }); } });
        });
    }
    // Places [longitude, latitude] in this layout's metres.
    lay(points) { return points.map(p => flat(p, this.origin, this.k)); }
    // The pieces of road in the grid cells round a place: [way, corner] each.
    round(p) {
        const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL), out = [];
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const c = this.cells[(cx + a) + ':' + (cy + b)]; if (c) for (let i = 0; i < c.length; i++) out.push(piece(c[i])); }
        return out;
    }
    // The place's name of way `at`'s corner i.
    nameAt(at, i) { return nameOf(this.ways[at].way.pts[i]); }
    // Every corner at a place where roads meet, [way, corner] each (none where only one corner lies there).
    joinsAt(name) { const j = this.joins[name]; return j ? j.map(piece) : []; }
}
function piece(v) { const at = Math.floor(v / PIECE); return [at, v - at * PIECE]; }
// A line of points with the distance along it at each, as ahead.js makes them.
function lineOf(pts) {
    const at = [0];
    for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.sqrt(Math.pow(pts[i][0] - pts[i - 1][0], 2) + Math.pow(pts[i][1] - pts[i - 1][1], 2)));
    return { pts: pts, at: at, len: at[at.length - 1] };
}
function pointAt(line, s) {
    const at = line.at, pts = line.pts, d = Math.max(0, Math.min(line.len, s));
    let lo = 0, hi = at.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= d) lo = mid; else hi = mid; }
    const span = at[hi] - at[lo], f = span > 0 ? (d - at[lo]) / span : 0;
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
}
function headingAt(line, s) { const a = pointAt(line, s - 6), b = pointAt(line, s + 6); return Math.atan2(b[1] - a[1], b[0] - a[0]); }

// The path laid onto the map. `line`: the path in the layout's metres ({ pts, at, len }).
//   stretches  [{ from, to, way, forward, lanes: { n, arrows, how } }]: the road the path is on, by distance along the path
//   things     [{ s, kind: 'road' | 'light' | 'stop' | 'yield' | 'circle' | 'rail' | 'railopen' | 'round', side, angle, wide }]: what
//              stands or joins along it (rail: a level crossing with barriers, railopen: without; round: a roundabout begins)
//   matched    metres of the path that lie on a road of the map, of `looked` metres looked at
function match(roads, line) {
    const most = Math.min(line.len, MOST), samples = [];
    let prev = -1;
    for (let s = 0; s <= most; s += STEP) {
        const p = pointAt(line, s), h = headingAt(line, s), near = roads.round(p);
        let best = null;
        for (let n = 0; n < near.length; n++) {
            const w = roads.ways[near[n][0]], i = near[n][1], a = w.xy[i], b = w.xy[i + 1];
            const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
            if (len2 < 0.01) continue;
            const along = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2, t = Math.max(0, Math.min(1, along));
            const d = Math.sqrt(Math.pow(p[0] - a[0] - t * dx, 2) + Math.pow(p[1] - a[1] - t * dy, 2));
            if (d > NEAR) continue;
            const across = Math.abs(wrap(Math.atan2(dy, dx) - h)), forward = across < Math.PI / 2, off = forward ? across : Math.PI - across;
            if (off > TURNED || (w.way.one === 1 && !forward) || (w.way.one === -1 && forward)) continue;
            // the road already followed is preferred, but only beside it: not beyond its end, where the next road takes over
            const score = d + 18 * off - (near[n][0] === prev && along >= 0 && along <= 1 ? STAY : 0);
            if (!best || score < best.score) best = { score: score, at: near[n][0], forward: forward, piece: i };
        }
        samples.push({ s: s, p: p, h: h, at: best ? best.at : -1, forward: best ? best.forward : false });
        prev = best ? best.at : -1;
    }
    // a single place that fell on another road between two places on the same one (a bridge above, a road beside) is put right
    for (let i = 1; i + 1 < samples.length; i++) {
        const a = samples[i - 1], b = samples[i + 1], c = samples[i];
        if (a.at >= 0 && a.at === b.at && a.forward === b.forward && c.at !== a.at) { c.at = a.at; c.forward = a.forward; }
    }
    const stretches = [];
    let matched = 0;
    samples.forEach((c, i) => {
        const last = stretches[stretches.length - 1], end = Math.min(most, c.s + STEP);
        if (c.at >= 0) matched += end - c.s;
        if (last && last.at === c.at && last.forward === c.forward) { last.to = end; last.last = i; return; }
        const w = c.at >= 0 ? roads.ways[c.at].way : null;
        stretches.push({ from: c.s, to: end, at: c.at, way: w, forward: c.forward, lanes: w ? osm.lanesFor(w, c.forward) : { n: null, arrows: null, how: '' }, first: i, last: i });
    });
    return { stretches: stretches, things: thingsOf(roads, samples, stretches), matched: matched, looked: most };
}
// Where along the path a place of a matched road lies: the nearest looked-up place of that stretch, set right
// by how far along its direction the place is from it. Null where it is not within reach of the stretch.
function alongOf(samples, stretch, xy) {
    let best = null, bestD = 1e9;
    for (let i = Math.max(0, stretch.first - 2); i <= Math.min(samples.length - 1, stretch.last + 2); i++) {
        const c = samples[i], d = Math.pow(xy[0] - c.p[0], 2) + Math.pow(xy[1] - c.p[1], 2);
        if (d < bestD) { bestD = d; best = c; }
    }
    if (!best || bestD > 30 * 30) return null;
    return { s: best.s + (xy[0] - best.p[0]) * Math.cos(best.h) + (xy[1] - best.p[1]) * Math.sin(best.h), h: best.h };
}
function thingsOf(roads, samples, stretches) {
    const mine = {}, things = [], seen = {};
    stretches.forEach(st => { if (st.at >= 0) mine[st.at] = true; });
    // every corner point of a road the path is on, with its place along the path
    const corners = {};   // name of the place -> { s, h, at, i, forward }
    stretches.forEach(st => {
        if (st.at < 0) return;
        const w = roads.ways[st.at];
        w.way.pts.forEach((p, i) => {
            const name = nameOf(p), where = alongOf(samples, st, w.xy[i]);
            if (!where || where.s < st.from - STEP || where.s > st.to + STEP) return;
            if (!corners[name]) corners[name] = { s: where.s, h: where.h, at: st.at, i: i, forward: st.forward };
        });
    });
    Object.keys(corners).forEach(name => {
        const c = corners[name];
        // roads that join here: every other road through this place, by the direction it leaves in
        roads.joinsAt(name).forEach(j => {
            if (mine[j[0]]) return;
            const o = roads.ways[j[0]];
            [1, -1].forEach(dir => {
                const next = o.xy[j[1] + dir];
                if (!next) return;
                const here = o.xy[j[1]], angle = wrap(Math.atan2(next[1] - here[1], next[0] - here[0]) - c.h);
                if (Math.abs(angle) < JOIN || Math.abs(angle) > BACK) return;   // the same road going on; or one coming back alongside (a slip road, the other carriageway)
                const side = angle > 0 ? 'left' : 'right', mark = Math.round(c.s / 6) + side;
                if (seen[mark]) return;
                seen[mark] = true;
                const lanes = o.way.lanes || (o.way.f + o.way.b) || 2;
                things.push({ s: c.s, kind: 'road', side: side, angle: angle, wide: Math.max(5.5, Math.min(18, lanes * 3.3)), rank: o.way.rank });
            });
        });
    });
    // signs and lights: one that stands on a road of the path, for the direction driven
    roads.signs.forEach(sign => {
        const c = corners[sign.name];
        if (!c) return;
        const w = roads.ways[c.at];
        if (sign.facing && (sign.facing === 1) !== c.forward) return;
        if (!sign.facing && sign.kind !== 'light' && sign.kind !== 'rail' && sign.kind !== 'railopen') {
            // a stop or give-way sign with no direction mapped stands before the junction it is for: it is for the direction
            // in which the nearest joining road lies ahead of it
            // (a place where the map merely cuts one road in two is no junction: the other road must leave to a side)
            const joined = i => {
                const a = w.xy[Math.max(0, i - 1)], b = w.xy[Math.min(w.xy.length - 1, i + 1)], own = Math.atan2(b[1] - a[1], b[0] - a[0]);
                return roads.joinsAt(roads.nameAt(c.at, i)).some(j => {
                    if (j[0] === c.at) return false;
                    const o = roads.ways[j[0]], here = o.xy[j[1]];
                    return [1, -1].some(dir => { const n = o.xy[j[1] + dir]; if (!n) return false; const turn = Math.abs(wrap(Math.atan2(n[1] - here[1], n[0] - here[0]) - own)); return turn >= JOIN && turn <= Math.PI - JOIN; });
                });
            };
            const reach = step => { let d = 0; for (let i = c.i; w.xy[i + step] && d <= REACH; i += step) { d += Math.sqrt(Math.pow(w.xy[i + step][0] - w.xy[i][0], 2) + Math.pow(w.xy[i + step][1] - w.xy[i][1], 2)); if (joined(i + step)) return d; } return null; };
            if (!joined(c.i)) {
                const ahead = reach(c.forward ? 1 : -1), behind = reach(c.forward ? -1 : 1);
                if (ahead === null || (behind !== null && behind < ahead)) return;
            }
        }
        things.push({ s: c.s, kind: sign.kind });
    });
    // a roundabout the path enters (after giuseppesalatino-boop's driving-assistant, MIT): its sign where it begins
    stretches.forEach((st, i) => {
        const before = stretches[i - 1];
        if (st.way && st.way.round && before && before.way && !before.way.round) things.push({ s: st.from, kind: 'round' });
    });
    return things.sort((a, b) => a.s - b.s);
}
/* ---------- the road ahead from this map alone ---------- */
function hop(a, b) { return Math.sqrt(Math.pow(a[0] - b[0], 2) + Math.pow(a[1] - b[1], 2)); }
// The road ahead, worked out from the map itself. `p`: the car's place in the layout's metres. `heading`: the
// direction it drives in, in radians, east 0 and turning left counted up. `prev`: { id, forward } of the road
// followed a moment ago, which is kept where two roads fit.
//
// The road the car is on is the nearest one that runs in the car's direction. It is followed to its end, and
// there the road that leaves straightest is taken, one of the same class before another. The line ends where
// nothing leaves near enough to straight on (a T, a turn), at a roundabout, where the map on the head unit
// ends, or after OWN_MOST metres. Which way the car will go at a fork is not known: the line is the road going
// on, and what stands beyond a fork is right only if the car stays on it.
//
// Null where no road of the map fits. Else
//   line   { pts, at, len }, beginning up to OWN_BEHIND metres behind the car;  s: the car's place along it
//   aside  metres from the car to the road;  on: { id, forward };  end: why the line ends
function follow(roads, p, heading, prev) {
    const near = roads.round(p);
    let best = null;
    for (let n = 0; n < near.length; n++) {
        const w = roads.ways[near[n][0]], i = near[n][1], a = w.xy[i], b = w.xy[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
        if (len2 < 0.01) continue;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
        const d = Math.sqrt(Math.pow(p[0] - a[0] - t * dx, 2) + Math.pow(p[1] - a[1] - t * dy, 2));
        if (d > OWN_NEAR) continue;
        const across = Math.abs(wrap(Math.atan2(dy, dx) - heading)), forward = across < Math.PI / 2, off = forward ? across : Math.PI - across;
        if (off > TURNED || (w.way.one === 1 && !forward) || (w.way.one === -1 && forward)) continue;
        const score = d + 18 * off - (prev && prev.id === w.way.id && prev.forward === forward ? OWN_KEEP : 0);
        if (!best || score < best.score) best = { score: score, at: near[n][0], i: i, t: t, forward: forward, d: d };
    }
    if (!best) return null;
    let w = roads.ways[best.at], dir = best.forward ? 1 : -1;
    const a = w.xy[best.i], b = w.xy[best.i + 1], here = [a[0] + (b[0] - a[0]) * best.t, a[1] + (b[1] - a[1]) * best.t];
    // the road behind the car, a short way
    const back = [];
    let gone = 0, last = here;
    for (let j = best.forward ? best.i : best.i + 1; j >= 0 && j < w.xy.length && gone < OWN_BEHIND; j -= dir) {
        const q = w.xy[j], d = hop(last, q);
        if (d < 0.05) continue;
        if (gone + d > OWN_BEHIND) { const f = (OWN_BEHIND - gone) / d; back.push([last[0] + (q[0] - last[0]) * f, last[1] + (q[1] - last[1]) * f]); gone = OWN_BEHIND; break; }
        back.push(q); gone += d; last = q;
    }
    const pts = back.reverse().concat([here]), s = gone;
    // and the road ahead: to the end of each road, then on along the one that leaves straightest
    let at = best.at, j = best.forward ? best.i + 1 : best.i, len = 0, end = 'as far as is looked';
    const been = {};
    for (let guard = 0; guard < 80 && len < OWN_MOST; guard++) {
        been[at + ':' + dir] = true;
        for (; j >= 0 && j < w.xy.length && len < OWN_MOST; j += dir) {
            const q = w.xy[j], d = hop(pts[pts.length - 1], q);
            if (d < 0.05) continue;
            pts.push(q); len += d;
        }
        if (len >= OWN_MOST) break;
        const tip = dir > 0 ? w.xy.length - 1 : 0, from = pts[pts.length - 2], to = pts[pts.length - 1];
        const going = Math.atan2(to[1] - from[1], to[0] - from[0]);
        let next = null, turns = 0;
        roads.joinsAt(roads.nameAt(at, tip)).forEach(k => {
            const o = roads.ways[k[0]];
            [1, -1].forEach(step => {
                const q = o.xy[k[1] + step];
                if (!q || (k[0] === at && step === -dir && k[1] === tip)) return;       // back the way it came
                if ((o.way.one === 1 && step < 0) || (o.way.one === -1 && step > 0)) return;
                const turn = Math.abs(wrap(Math.atan2(q[1] - to[1], q[0] - to[0]) - going));
                if (turn > BACK) return;
                turns++;
                if (turn > STRAIGHT) return;
                const cost = turn + RANK * Math.abs(o.way.rank - w.way.rank);
                if (!next || cost < next.cost) next = { cost: cost, at: k[0], i: k[1], step: step };
            });
        });
        if (!next) { end = turns ? 'the road ends in a turn' : 'the map on the head unit ends, or the road does'; break; }
        if (roads.ways[next.at].way.round && !w.way.round) { end = 'a roundabout'; break; }
        if (been[next.at + ':' + next.step]) { end = 'the road comes round to itself'; break; }
        at = next.at; w = roads.ways[at]; dir = next.step; j = next.i + dir;
    }
    if (pts.length < 2) return null;
    const first = roads.ways[best.at].way;
    return { line: lineOf(pts), s: s, aside: best.d, on: { id: first.id, forward: best.forward }, end: end };
}
// Where on a line a place lies: the nearest point of the line between `from` and `to` metres along it.
// { s, aside } - aside: metres from the place to the line. Null for a line without length.
function along(line, p, from, to) {
    let best = null;
    for (let i = 0; i + 1 < line.pts.length; i++) {
        if (line.at[i + 1] < from || line.at[i] > to) continue;
        const a = line.pts[i], b = line.pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
        if (len2 < 0.0001) continue;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
        const d = Math.sqrt(Math.pow(p[0] - a[0] - t * dx, 2) + Math.pow(p[1] - a[1] - t * dy, 2));
        if (!best || d < best.aside) best = { s: line.at[i] + t * Math.sqrt(len2), aside: d };
    }
    return best;
}

// What the map says where the car is and just ahead, for the picture. `s`: the car's place along the path in
// metres, or null where that is not known (the lanes are then those of the path's beginning, and nothing is
// placed ahead).
//   row     the lanes here as a lane row (the form of the navigation's own, scene.laneRow), or null
//   things  what stands or joins within `far` metres ahead: the same as match()'s, with `x` metres ahead
//   road    the whole road here as the picture lays it out where the map is drawn first (osm.layoutFor), with `len`,
//           the metres it holds for; null where the car's place is not known or lies on no road of the map
function view(found, s, far) {
    if (!found) return { row: null, things: [], lanes: null, road: null };
    const at = s === null || s === undefined ? 0 : s, list = found.stretches;
    const here = list.filter(st => at >= st.from && at < st.to)[0] || null;
    const rowOf = st => ({ lanes: Array.apply(null, Array(st.lanes.n)).map((u, i) => ({ take: st.lanes.arrows ? st.lanes.arrows[i] : [], other: [], on: false, info: 'NONE' })),
        markers: [], best: null, moreLeft: false, moreRight: false, sentBest: null, len: Math.round(st.to - Math.max(at, st.from)), toGo: null });
    const sign = st => (st.lanes.n || 0) + '/' + JSON.stringify(st.lanes.arrows || 0);
    let row = null;
    if (here && here.lanes.n) {
        // the rows further on: the next stretches with arrows that differ from the row shown before them
        const next = [];
        let last = sign(here);
        list.filter(st => st.from > at && st.from - at < 700 && st.lanes.n && st.lanes.arrows).forEach(st => {
            if (sign(st) !== last && next.length < 2) { next.push(Object.assign(rowOf(st), { toGo: Math.round(st.from - at) })); last = sign(st); }
        });
        row = Object.assign(rowOf(here), { car: null, sentCar: null, rows: 1 + next.length, next: next, source: 'map', how: here.lanes.how,
            plate: !!here.lanes.arrows || next.length > 0 });
    }
    const things = s === null || s === undefined ? [] : found.things.filter(t => t.s - s > -8 && t.s - s < (far || 260)).map(t => Object.assign({}, t, { x: t.s - s }));
    const laid = here && here.way && s !== null && s !== undefined ? osm.layoutFor(here.way, here.forward) : null;
    return { row: row, things: things, lanes: here ? here.lanes : null, road: laid ? Object.assign(laid, { len: Math.round(here.to - at) }) : null };
}
module.exports = { Roads, match, view, follow, along, lineOf, pointAt, headingAt, flat, nameOf, wrap, NORTH, EAST, STEP, OWN_NEAR, OWN_BEHIND, OWN_MOST };
