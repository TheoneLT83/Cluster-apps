// SPDX-License-Identifier: MIT
// Road Sight 0.7.0 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The memory between frames.
//
// scene.build() reads one moment: the newest message of each kind, and nothing else. Drawn as it
// is, every bit of sensor noise shows as movement and anything close to a threshold flickers.
// This module remembers the frames before:
//
// - Road users are followed by their id. Position and heading are smoothed, and between
//   messages each one moves on at the speed it has shown, so it glides instead of stepping.
// - Its size settles once, and its class changes only after the new class has held for a second.
// - It is shown after a few steady sightings and carried on for a moment after it is lost.
// - The camera's road users and BMW's are paired once, and the pair is kept.
// - All lanes share one bend, and a lane appears or goes only after a moment.
// - Things that cannot be are left out: two road users in one place, one inside the own car, a
//   jump no speed explains, a lane too narrow to be one.
//
// Nothing here knows about pixels. Every time and distance below is this app's own choice; none is
// tuned against a recording from a car.
const TIME = {
    along: 0.22, across: 0.34, turn: 0.55,   // smoothing of a road user's position and heading, seconds
    settle: 0.3, locked: 3,                  // its size: quick in its first second, nearly fixed after
    lane: 0.3, bend: 0.45,                   // a lane's place and width; the road's bend
    born: 3,                                 // sightings before a road user is shown
    bornSure: 2,                             // ... when the camera is at least 90 % sure of it
    coast: 700,                              // ms a lost road user is carried on before it fades
    fade: 350, appear: 250,                  // ms to fade out and in
    relabel: 1000,                           // ms a new class must hold
    turnRound: 500, turnRoundDivided: 1500,  // ms "oncoming" must hold; on a road without oncoming traffic
    person: 0, personFast: 1000,             // ms a pedestrian or cyclist must hold; on a motorway
    lead: 300,                               // ms a new road user ahead must hold before it takes over
    cover: 400,                              // ms a road user stays hidden after it stopped overlapping another
    laneHold: 600,                           // ms a lane is kept after it was last reported
    light: 300, lightFast: 1000, lightHold: 400,
    idle: 1000,                              // ms without a frame after which everything starts afresh
    mapHold: 2000,                           // ms the map's lanes stay where they were put while the car's lanes do not say where they go
    mapClash: 1000, mapRest: 10000,          // ms traffic must contradict the map's lanes before they are dropped; and for how long
    farAgree: 600                            // ms the map's line must agree with the camera's before it is drawn; and disagree before it goes
};
// The road beyond what the camera sees, from the map's line: a point every `step` metres up to
// `most`; where the road turns away by more than `turn` (radians) it ends. `agree`: how far the
// map's turn over the camera's reach may differ from the camera's own.
const FARS = { step: 5, least: 115, most: 240, turn: 1.0, agree: 0.2, grow: 80, room: 30 };
const GATE = { along: 4, alongShare: 0.2, across: 2, jumps: 3 };   // a step further than this is not followed at once
const PAIR = { across: 1.6, along: 6, share: 0.35, keepAcross: 2.4, keepAlong: 9, keepShare: 0.5, votes: 2, lost: 8 };
const LANE = { narrow: 2.2, wide: 5.5, match: 1.2, usual: 3.5, most: 7 };
const SHAPE = { car: [[3.2, 6], [1.5, 2.2], [1.1, 2.1]], van: [[4, 7.5], [1.7, 2.4], [1.7, 3]], truck: [[5, 20], [2, 2.6], [2.2, 4.2]],
    bus: [[8, 19], [2.2, 2.6], [2.6, 4.2]], bike: [[1.4, 2.6], [0.5, 1.1], [1, 1.9]], cyclist: [[1.2, 2.2], [0.4, 0.9], [1.2, 2]],
    pedestrian: [[0.3, 1], [0.3, 1], [0.9, 2.1]], other: [[0.5, 12], [0.4, 2.6], [0.5, 4]] };

function clamp(v, low, high) { return v < low ? low : v > high ? high : v; }
function blend(dt, seconds) { return seconds <= 0 ? 1 : 1 - Math.exp(-dt / seconds); }
function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
function isPerson(kind) { return kind === 'pedestrian' || kind === 'cyclist'; }

// The road's bend as the camera sees it: sideways shift at a distance ahead, carried on straight beyond its reach.
function nearAt(road, x) {
    if (x <= 0) return road.a * x;
    const s = Math.min(x, road.reach), y = road.a * s + road.c * s * s / 2 + road.k * s * s * s / 6;
    return x <= road.reach ? y : y + (road.a + road.c * s + road.k * s * s / 2) * (x - s);
}
function nearSlope(road, x) { const s = clamp(x, 0, road.reach); return road.a + road.c * s + road.k * s * s / 2; }
// The same with the map's line (road.far) where there is one: from where the camera's reach ends,
// the road goes on as the map draws it.
function pathAt(road, x) {
    if (!road) return 0;
    const far = road.far;
    if (!far || x <= far.from) return nearAt(road, x);
    const n = far.y.length, i = (x - far.from) / far.step;
    if (i >= n - 1) return far.y[n - 1] + far.t[n - 1] * (x - far.from - (n - 1) * far.step);
    const k = Math.floor(i);
    return far.y[k] + (far.y[k + 1] - far.y[k]) * (i - k);
}
function slopeAt(road, x) {
    if (!road) return 0;
    const far = road.far;
    if (!far || x <= far.from) return nearSlope(road, x);
    return far.t[clamp(Math.round((x - far.from) / far.step), 0, far.t.length - 1)];
}
// The map's line: the direction it runs in at a distance along it (as headingAt in ahead.js, kept
// here so that this module needs nothing but plain values).
function lineAt(line, s) {
    const at = line.at, pts = line.pts, d = clamp(s, 0, line.len);
    let lo = 0, hi = at.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= d) lo = mid; else hi = mid; }
    const span = at[hi] - at[lo], f = span > 0 ? (d - at[lo]) / span : 0;
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
}
function lineHeading(line, s) { const a = lineAt(line, s - 10), b = lineAt(line, s + 10); return Math.atan2(b[1] - a[1], b[0] - a[0]); }

// What one frame says about the lanes: where each is and how wide, before any smoothing.
function measureLanes(m, usual) {
    let out = [];
    const beside = m.beside || null, kindOf = info => (info && info.exists && info.kind === 'oncoming' ? 'oncoming' : info && info.exists && info.kind === 'hard shoulder' ? 'shoulder' : 'same');
    if (m.bmw && m.bmw.lanes && m.bmw.lanes.length) {
        out = m.bmw.lanes.map(l => ({ y: l.y, wide: l.wide, kind: 'same' }));
        const own = out.filter(l => Math.abs(l.y) < l.wide / 2)[0];
        if (own && beside) {
            const left = out.filter(l => l.y > own.y).sort((a, b) => a.y - b.y)[0], right = out.filter(l => l.y < own.y).sort((a, b) => b.y - a.y)[0];
            if (left) left.kind = kindOf(beside.left);
            if (right) right.kind = kindOf(beside.right);
        }
    } else {
        const at = slot => (m.lanes || []).filter(l => l.slot === slot)[0] || null, left = at(0), right = at(1);
        let wide = m.laneWidth || (left && right ? left.y0 - right.y0 : usual);
        if (!(wide > LANE.narrow && wide < LANE.wide)) wide = usual;
        const centre = left && right ? (left.y0 + right.y0) / 2 : left ? left.y0 - wide / 2 : right ? right.y0 + wide / 2 : null;
        if (centre !== null) {
            out.push({ y: centre, wide: wide, kind: 'same' });
            [[2, 1, 'left'], [3, -1, 'right']].forEach(s => {
                const far = at(s[0]), info = beside && beside[s[2]];
                if (beside ? !(info && info.exists) : !far) return;
                const w = far ? Math.abs(far.y0 - (centre + s[1] * wide / 2)) : wide;
                out.push({ y: centre + s[1] * (wide / 2 + w / 2), wide: w, kind: kindOf(info) });
            });
        }
    }
    // what cannot be a lane is left out: too narrow, too wide, or lying on another one
    const kept = [];
    out.filter(l => l.wide > LANE.narrow && l.wide < LANE.wide && Math.abs(l.y) < 30).sort((a, b) => Math.abs(a.y) - Math.abs(b.y)).forEach(l => {
        if (kept.length < LANE.most && !kept.some(k => Math.abs(k.y - l.y) < 0.6 * Math.min(k.wide, l.wide))) kept.push(l);
    });
    return kept;
}
// The bend one frame reports: heading, curvature and its change, from the camera's lines of the own lane.
function measureBend(m) {
    const lines = (m.lanes || []), own = lines.filter(l => l.slot < 2), use = own.length ? own : lines.slice(0, 2);
    if (!use.length) return null;
    const mean = key => use.reduce((sum, l) => sum + l[key], 0) / use.length;
    return { a: clamp(mean('a'), -0.25, 0.25), c: clamp(mean('c'), -0.03, 0.03), k: clamp(mean('k1'), -0.002, 0.002),
        reach: clamp(use.reduce((sum, l) => sum + l.end, 0) / use.length, 15, 100) };
}

class Steady {
    constructor(options) {
        const opts = options || {};
        this.car = opts.car || { len: 5, wid: 1.9 };
        this.reset(0);
    }
    reset(now) {
        this.last = now; this.started = now; this.tracks = {}; this.serial = 0;
        this.road = { a: 0, c: 0, k: 0, reach: 40, bendSeen: 0, far: null };
        this.depth = FARS.least; this.farGood = 0; this.farBad = 0; this.farOk = false; this.farWhy = '';
        this.side = 1; this.sideWant = 0; this.sideVotes = 0;   // which side the traffic against is on: 1 the left
        this.plan = null; this.mapOff = 0; this.clash = 0; this.mapWhy = '';
        this.lanes = []; this.edges = []; this.usual = LANE.usual;
        this.stamps = {}; this.travel = 0; this.leadKey = ''; this.leadWant = ''; this.leadSince = 0;
        this.light = { since: 0, seen: 0, value: null }; this.shown = {};
    }
    // Whether a source has sent something new since the frame before. Without a counter every frame counts as new.
    _fresh(name, stamp) {
        if (stamp === undefined || stamp === null) return true;
        const before = this.stamps[name];
        this.stamps[name] = stamp;
        return before !== stamp;
    }
    // One frame: `m` is what scene.build() returned, `now` the time in ms. Returns what to draw.
    update(m, now) {
        if (!this.last || now - this.last > TIME.idle || now < this.last) this.reset(now);
        const dt = clamp((now - this.last) / 1000, 0.001, 0.5), stamps = m.stamps || {};
        this.last = now;
        if (m.car) this.car = m.car;
        const cold = now - this.started < 500;   // the first moments: show what is there at once
        const speed = m.bmw && typeof m.bmw.speed === 'number' ? m.bmw.speed : null;
        if (speed !== null) this.travel += clamp(speed, -5, 90) * dt;
        const nav = m.nav || {};
        this.dt = dt;
        this._bend(m, now, dt, this._fresh('lanes', stamps.lanes));
        this._far(m, now, dt);
        this._lanes(m, now, dt, cold);
        const road = { a: this.road.a, c: this.road.c, k: this.road.k, reach: this.road.reach, far: this.road.far };
        const newCamera = this._fresh('camera', stamps.camera), newScene = this._fresh('scene', stamps.scene);
        this._follow('camera', m.camera || [], now, dt, newCamera, cold, nav);
        this._follow('scene', m.bmw ? m.bmw.objects.map(o => this._fromScene(o, m.bmw, road)) : [], now, dt, newScene, cold, nav);
        this._pair();
        const users = this._users(road, now, nav);
        const lead = this._lead(m, users, now);
        users.forEach(u => { u.lead = !!lead && u.key === lead.key; });
        const fromMap = this.lanes.filter(l => l.map && l.alpha > 0);
        return { road: Object.assign(road, { lanes: this.lanes.map(l => ({ y: l.y, wide: l.wide, kind: l.kind, guess: !!l.guess, map: !!l.map, to: typeof l.to === 'number' ? l.to : null,
            own: !l.guess && Math.abs(l.y) < l.wide / 2, alpha: l.alpha })),
            edges: this._edges(m, now) }), users: users, lead: lead, light: this._light(m, now, nav), travel: this.travel, speed: speed, cold: cold,
            // how far the road is drawn, and what of it comes from the map (for the details view's small print)
            depth: this.depth, mapped: { mine: fromMap.filter(l => l.kind === 'same').length, against: fromMap.filter(l => l.kind === 'oncoming').length,
                divider: fromMap.some(l => l.kind === 'median'), line: !!this.road.far, why: this.mapWhy, lineWhy: this.farWhy } };
    }
    // The road beyond the camera's reach, from the map's line. The map is believed only where it
    // agrees with what the camera sees: over the camera's own reach the two must turn alike.
    _far(m, now, dt) {
        const r = this.road, ah = m.ahead, line = ah && ah.line, s0 = ah ? ah.s : null;
        let far = null, why = '';
        if (!line) why = ah ? 'no line from the map yet' : '';
        else if (s0 === null || s0 === undefined) why = 'the place on the path is not known';
        else if (line.len - s0 < r.reach + FARS.room) why = 'the map\'s line ends too soon';
        else {
            const base = lineHeading(line, s0 + r.reach), end = Math.atan(nearSlope(r, r.reach));
            const seen = r.bendSeen > 0 && now - r.bendSeen < 800;
            const agree = !seen || Math.abs((end - Math.atan(r.a)) - wrap(base - lineHeading(line, s0))) < FARS.agree;
            if (agree) { this.farBad = 0; this.farGood = Math.min(this.farGood + dt * 1000, 5000); if (this.farGood >= TIME.farAgree) this.farOk = true; }
            else { this.farGood = 0; this.farBad += dt * 1000; if (this.farBad >= TIME.farAgree) this.farOk = false; }
            if (!this.farOk) why = agree ? 'the map\'s line is being checked against the camera' : 'the map\'s line does not turn as the camera sees the road turn';
            else {
                const y = [], t = [];
                let x = r.reach, yy = nearAt(r, x), th = end, s = s0 + r.reach;
                for (let guard = 0; guard < 80; guard++) {
                    y.push(yy); t.push(Math.tan(th));
                    if (x >= FARS.most || s >= line.len - 2 || Math.abs(th) > FARS.turn) break;
                    yy += Math.tan(th) * FARS.step; s += FARS.step / Math.cos(th); x += FARS.step;
                    th = end + wrap(lineHeading(line, s) - base);
                }
                if (y.length >= 3) far = { from: r.reach, step: FARS.step, y: y, t: t, to: x };
                else why = 'the road turns away';
            }
        }
        if (!line || s0 === null || s0 === undefined) { this.farGood = 0; this.farBad = 0; this.farOk = false; }
        r.far = far; this.farWhy = why;
        const want = far ? clamp(far.to, FARS.least, FARS.most) : FARS.least;
        this.depth += clamp(want - this.depth, -FARS.grow * dt, FARS.grow * dt);
    }

    /* ---------- the road ---------- */
    _bend(m, now, dt, fresh) {
        const seen = measureBend(m), r = this.road;
        if (seen && fresh) {
            const first = !r.bendSeen, f = first ? 1 : blend(dt, TIME.bend);
            r.a += (seen.a - r.a) * f; r.c += (seen.c - r.c) * f; r.k += (seen.k - r.k) * f; r.reach += (seen.reach - r.reach) * f;
            r.bendSeen = now;
        } else if (!seen && now - r.bendSeen > 800) {   // no lines for a while: the road straightens out slowly
            const f = blend(dt, 1.5);
            r.a -= r.a * f; r.c -= r.c * f; r.k -= r.k * f; r.reach += (40 - r.reach) * f;
        }
    }
    // The probable road. A vehicle that drives outside every lane the car reports is on a road
    // too: one lane's width of surface is put under it, beside the known lanes, so that oncoming
    // traffic does not float next to the road. Such a lane is a guess: it gets no lines, and
    // nothing is pulled into it.
    _guessed(seen) {
        if (!seen.length) return [];
        const top = Math.max.apply(null, seen.map(l => l.y + l.wide / 2)), low = Math.min.apply(null, seen.map(l => l.y - l.wide / 2)), w = this.usual, out = [];
        Object.keys(this.tracks).forEach(k => {
            const t = this.tracks[k];
            if (!t.shown || isPerson(t.kind) || t.state !== 'moving' || t.crossing || t.x < 3 || t.x > 90) return;
            const y = t.y - pathAt(this.road, t.x), side = y > top ? 1 : y < low ? -1 : 0;   // where it is on the road drawn straight
            if (!side || (side > 0 ? y - top : low - y) > 3 * w) return;   // inside the known lanes, or so far out that it is another road
            const centre = side > 0 ? Math.max(y, top + w / 2) : Math.min(y, low - w / 2);
            if (!out.some(g => Math.abs(g.y - centre) < 0.6 * w)) out.push({ y: centre, wide: w, kind: t.oncoming ? 'oncoming' : 'same', guess: true });
        });
        return out;
    }
    // The lanes the navigation's map adds to the ones the car reports. The map says how many lanes
    // there are each way on this stretch (m.ahead.here, from ahead.js); the car says which lanes it
    // sees and of what kind. Put together:
    // - Lanes the car's way that the car does not report are added on the side where the road is
    //   still open. A side is closed where the car reports a lane against or a hard shoulder
    //   there, or where the line at the edge of its last lane is yellow or double (towards the
    //   traffic against) or a road edge (away from it).
    // - Beyond the lanes the car's way come the lanes against, or a divider where the map says the
    //   road has one.
    // - Where the car sees more lanes its way than the map has, or the road closed on both sides,
    //   the car is believed and no lane its way is added.
    // - Without a sign of where the road ends, nothing is added (what was added stays for a moment).
    // A lane from the map is drawn like a reported one but no vehicle is pulled into it.
    _mapped(seen, m, now) {
        const here = m.ahead && m.ahead.here;
        this.mapWhy = '';
        if (!here) return [];
        if (now < this.mapOff) { this.mapWhy = 'traffic contradicted the map\'s lanes: left out for a moment'; return []; }
        if (typeof here.mine !== 'number' || here.mine < 1 || here.mine > 6) { this.mapWhy = here.how === 'unclear' ? 'the map\'s lane count is not understood yet' : here.known ? 'the map has no lane count here' : 'not asked yet'; return []; }
        const own = seen.filter(l => l.kind === 'same' && Math.abs(l.y) < l.wide / 2)[0];
        if (!own) { this.mapWhy = 'the car reports no lane of its own'; return []; }
        seen.forEach(l => {
            if (l.kind !== 'oncoming') return;
            const s = l.y > own.y ? 1 : -1;
            if (s === this.sideWant) { if (++this.sideVotes >= 10) this.side = s; } else { this.sideWant = s; this.sideVotes = 1; }
        });
        const side = this.side, w = this.usual, lines = m.lanes || [];
        const lineAtEdge = y => lines.filter(l => typeof l.y0 === 'number' && Math.abs(l.y0 - y) < 0.9).sort((a, b) => Math.abs(a.y0 - y) - Math.abs(b.y0 - y))[0] || null;
        // from the own lane outwards on one side: the lanes the car's way, and what ends them
        const walk = dir => {
            const rest = seen.filter(l => l !== own && (l.y - own.y) * dir > 0).sort((a, b) => Math.abs(a.y - own.y) - Math.abs(b.y - own.y));
            let n = 0, edge = own.y + dir * own.wide / 2, closed = '';
            for (let i = 0; i < rest.length && !closed; i++) { if (rest[i].kind === 'same') { n++; edge = rest[i].y + dir * rest[i].wide / 2; } else closed = rest[i].kind; }
            return { same: n, edge: edge, closed: closed };
        };
        const inner = walk(side), outer = walk(-side), innerLine = lineAtEdge(inner.edge), outerLine = lineAtEdge(outer.edge);
        if (!inner.closed && innerLine && (innerLine.colour === 'YELLOW' || /DOUBLE/.test(innerLine.type || ''))) inner.closed = 'line';
        if (!outer.closed && outerLine && /EDGE|CURB/.test(outerLine.type || '')) outer.closed = 'edge';
        const sameSeen = 1 + inner.same + outer.same, mine = here.mine;
        if (sameSeen < mine && !inner.closed && !outer.closed && outerLine && outerLine.type === 'SOLID') outer.closed = 'solid line';
        let gapIn = null, gapOut = null;
        if (sameSeen >= mine || (inner.closed && outer.closed)) { gapIn = 0; gapOut = 0; }
        else if (inner.closed) { gapIn = 0; gapOut = mine - sameSeen; }
        else if (outer.closed) { gapOut = 0; gapIn = mine - sameSeen; }
        if (gapIn === null) {
            const old = this.plan;
            if (!(old && now - old.at < TIME.mapHold && old.mine === mine && old.seen === sameSeen)) { this.mapWhy = 'the car\'s lanes do not say where the road ends'; return []; }
            gapIn = old.gapIn; gapOut = old.gapOut;
        } else this.plan = { gapIn: gapIn, gapOut: gapOut, mine: mine, seen: sameSeen, at: now };
        const out = [], to = typeof here.to === 'number' ? here.to : null, add = (centre, kind, wide) => out.push({ y: centre, wide: wide || w, kind: kind, map: true, guess: kind === 'median', to: to });
        for (let i = 0; i < gapIn; i++) add(inner.edge + side * (i + 0.5) * w, 'same');
        for (let i = 0; i < gapOut; i++) add(outer.edge - side * (i + 0.5) * w, 'same');
        // beyond the lanes the car's way: the lanes against, or a divider
        const against = seen.filter(l => l.kind === 'oncoming' && (l.y - own.y) * side > 0);
        let edge = inner.edge + side * gapIn * w;
        against.forEach(l => { if ((l.y + side * l.wide / 2 - edge) * side > 0) edge = l.y + side * l.wide / 2; });
        if (inner.closed === 'shoulder') return out;
        if (here.oneway) { if (here.divided && !against.length) add(edge + side * 1.2, 'median', 2); }
        else if (typeof here.against === 'number') for (let i = against.length; i < Math.min(here.against, 4); i++) add(edge + side * (i - against.length + 0.5) * w, 'oncoming');
        return out;
    }
    _lanes(m, now, dt, cold) {
        const seen = measureLanes(m, this.usual), f = blend(dt, TIME.lane), taken = [];
        this._mapped(seen, m, now).forEach(z => seen.push(z));
        this._guessed(seen).forEach(g => seen.push(g));
        seen.forEach(z => {
            let best = null, off = LANE.match;
            this.lanes.forEach((l, i) => { const d = Math.abs(l.y - z.y); if (!taken[i] && d < off) { best = i; off = d; } });
            if (best === null) { this.lanes.push({ y: z.y, wide: z.wide, kind: z.kind, guess: !!z.guess, map: !!z.map, to: z.to, alpha: cold ? 1 : 0, seen: now, born: now }); taken[this.lanes.length - 1] = true; return; }
            const l = this.lanes[best];
            taken[best] = true;
            l.y += (z.y - l.y) * f; l.wide += (z.wide - l.wide) * f; l.kind = z.kind; l.guess = !!z.guess; l.map = !!z.map; l.to = z.to; l.seen = now;
        });
        this.lanes.forEach(l => {
            const going = now - l.seen > TIME.laneHold;
            l.alpha = clamp(l.alpha + (going ? -1 : 1) * dt * 1000 / (going ? TIME.fade : TIME.appear), 0, 1);
        });
        this.lanes = this.lanes.filter(l => l.alpha > 0 || now - l.seen <= TIME.laneHold).sort((a, b) => b.y - a.y);
        const own = this.lanes.filter(l => Math.abs(l.y) < l.wide / 2)[0];
        if (own) this.usual = own.wide;
    }
    // The lines between and beside the lanes. Each takes its look from the camera line nearest to
    // it; without one, the outer lines are solid and the inner ones dashed. A look changes only
    // after the camera has reported the new one a few times.
    _edges(m, now) {
        const raw = [];
        // a lane from the map may end before the picture does (`to`): its lines end with it
        this.lanes.filter(l => !l.guess).forEach(l => [1, -1].forEach(d => raw.push({ y: l.y + d * l.wide / 2, alpha: l.alpha, kind: l.kind, to: typeof l.to === 'number' ? l.to : Infinity })));
        raw.sort((a, b) => b.y - a.y);
        const edges = [];
        raw.forEach(e => {
            const last = edges[edges.length - 1];
            if (last && Math.abs(last.y - e.y) < 0.7) { last.y = (last.y * last.n + e.y) / (last.n + 1); last.n++; last.alpha = Math.max(last.alpha, e.alpha); last.to = Math.max(last.to, e.to); last.centre = last.centre || last.kind !== e.kind; }
            else edges.push({ y: e.y, alpha: e.alpha, n: 1, to: e.to, kind: e.kind, centre: false });
        });
        const lines = m.lanes || [], warned = m.warned || [], memory = [];
        edges.forEach((e, i) => {
            const line = lines.filter(l => Math.abs(l.y0 - e.y) < 0.9).sort((a, b) => Math.abs(a.y0 - e.y) - Math.abs(b.y0 - e.y))[0] || null;
            // without a camera line: the road's edges and the line between the two directions are solid, the others dashed
            const outer = i === 0 || i === edges.length - 1, usual = outer || e.centre ? 'SOLID' : 'DASHED';
            const seenType = line && line.type && line.type !== 'UNKNOWN' ? line.type : usual, seenColour = line && line.colour === 'YELLOW' ? 'YELLOW' : 'WHITE';
            const old = this.edges.filter(o => Math.abs(o.y - e.y) < 0.8).sort((a, b) => Math.abs(a.y - e.y) - Math.abs(b.y - e.y))[0];
            const look = old ? { type: old.type, colour: old.colour, want: old.want, votes: old.votes } : { type: seenType, colour: seenColour, want: '', votes: 0 };
            const want = seenType + '/' + seenColour;
            if (want === look.type + '/' + look.colour) { look.want = ''; look.votes = 0; }
            else if (want === look.want) { if (++look.votes >= 5) { look.type = seenType; look.colour = seenColour; look.want = ''; look.votes = 0; } }
            else { look.want = want; look.votes = 1; }
            // red or amber: BMW's own warning for this line, or the car's side close to a line of its lane
            let state = line && line.state ? line.state : '';
            warned.forEach(w => {
                const at = w.slot !== null && w.slot !== undefined ? (lines.filter(l => l.slot === w.slot)[0] || {}).y0 : w.edge;
                if (typeof at === 'number' && Math.abs(at - e.y) < 1.2) state = w.kind;
            });
            e.type = look.type; e.colour = look.colour; e.state = state;
            memory.push({ y: e.y, type: look.type, colour: look.colour, want: look.want, votes: look.votes });
        });
        this.edges = memory;
        return edges.map(e => ({ y: e.y, type: e.type, colour: e.colour, state: e.state, alpha: e.alpha, to: isFinite(e.to) ? e.to : null }));
    }

    /* ---------- road users ---------- */
    // A road user of BMW's scene in the same form as the camera's. BMW's road is drawn straight, so
    // the bend of the own lane is added back.
    _fromScene(o, bmw, road) {
        const back = o.speed !== null && o.speed < -2;
        return { id: o.id, kind: o.look, label: o.label, x: o.x, y: o.y + pathAt(road, o.x), dist: o.x, yaw: (back ? Math.PI : 0) + Math.atan(slopeAt(road, o.x)),
            len: o.len || 0, wid: o.wid || 0, hgt: o.hgt || 0, tube: o.lane !== null && o.lane === bmw.egoLane ? 'OBJECT_IN_EGO_LANE' : '',
            state: o.speed === null ? '' : Math.abs(o.speed) > 0.5 ? 'moving' : 'stopped', oncoming: back, crossing: false,
            speed: o.speed === null ? null : Math.abs(o.speed), brake: 0, flash: '', mark: o.mark, sure: null };
    }
    _follow(source, seen, now, dt, fresh, cold, nav) {
        const tracks = this.tracks, met = {};
        if (fresh) seen.forEach(z => {
            if (typeof z.x !== 'number' || typeof z.y !== 'number' || !isFinite(z.x) || !isFinite(z.y)) return;
            const key = source + ':' + (z.id === null || z.id === undefined ? 'n' + Math.round(z.x / 4) + '/' + Math.round(z.y / 2) : z.id);
            if (met[key]) return;
            met[key] = true;
            let t = tracks[key];
            if (!t) { tracks[key] = this._born(key, source, z, now, cold); return; }
            const px = t.x + t.vx * dt, py = t.y + t.vy * dt, rx = z.x - px, ry = z.y - py;
            if (Math.abs(rx) > Math.max(GATE.along, GATE.alongShare * Math.abs(z.x)) || Math.abs(ry) > GATE.across) {
                // a jump no speed explains: carried on as it was; if the new place holds, it is another road user under the same id
                if (++t.jumps < GATE.jumps) { t.x = px; t.y = py; t.seen = now; return; }
                tracks[key] = t = this._born(key, source, z, now, false);
                return;
            }
            t.jumps = 0;
            const fa = blend(dt, TIME.along), fy = blend(dt, TIME.across);
            t.x = px + fa * rx; t.vx = clamp(t.vx + 0.5 * fa * fa * rx / dt, -70, 70);
            t.y = py + fy * ry; t.vy = clamp(t.vy + 0.5 * fy * fy * ry / dt, -8, 8);
            t.yaw = wrap(t.yaw + wrap(z.yaw - t.yaw) * blend(dt, TIME.turn));
            t.dist += (z.dist - t.dist) * fa;
            this._size(t, z, dt, now);
            this._label(t, z, now);
            const wantOncoming = !!z.oncoming;
            if (wantOncoming === t.oncoming) t.turnSince = 0;
            else if (!t.turnSince) t.turnSince = now;
            else if (now - t.turnSince >= (nav.noOncoming && wantOncoming ? TIME.turnRoundDivided : TIME.turnRound)) { t.oncoming = wantOncoming; t.turnSince = 0; }
            t.crossing = !!z.crossing; t.state = z.state || t.state; t.brake = z.brake || 0; t.flash = z.flash || '';
            t.tube = z.tube || ''; t.mark = z.mark || ''; t.sure = z.sure === undefined ? null : z.sure;
            if (z.speed !== null && z.speed !== undefined) t.speed = t.speed === null ? z.speed : t.speed + (z.speed - t.speed) * blend(dt, 0.4);
            t.seen = now; t.hits++;
        });
        Object.keys(tracks).forEach(key => {
            const t = tracks[key];
            if (t.source !== source) return;
            if (!met[key]) {   // not in this frame: it moves on at the speed it had, more slowly as time passes
                t.x += t.vx * dt; t.y += t.vy * dt * 0.5;
                const slow = blend(dt, 1.5); t.vx -= t.vx * slow; t.vy -= t.vy * blend(dt, 0.4);
            }
            const lost = now - t.seen > TIME.coast;
            if (!t.shown && !lost) {
                const wait = isPerson(t.kind) ? (nav.fast ? TIME.personFast : TIME.person) : 0;
                if ((t.hits >= TIME.born || (t.sure !== null && t.sure >= 0.9 && t.hits >= TIME.bornSure)) && now - t.first >= wait) t.shown = true;
            }
            t.alpha = clamp(t.alpha + (lost || !t.shown ? -1 : 1) * dt * 1000 / (lost ? TIME.fade : TIME.appear), 0, 1);
            if ((lost && t.alpha <= 0) || now - t.seen > TIME.coast + 1500) delete tracks[key];
        });
    }
    _born(key, source, z, now, cold) {
        const kind = z.kind || 'other', box = SHAPE[kind] || SHAPE.other, mid = r => (r[0] + r[1]) / 2;
        return { key: key, source: source, id: z.id, x: z.x, y: z.y, vx: 0, vy: 0, yaw: z.yaw || 0, dist: typeof z.dist === 'number' ? z.dist : z.x,
            len: z.len > 0 ? clamp(z.len, box[0][0], box[0][1]) : mid(box[0]) * 0.8, wid: z.wid > 0 ? clamp(z.wid, box[1][0], box[1][1]) : mid(box[1]),
            hgt: z.hgt > 0 ? clamp(z.hgt, box[2][0], box[2][1]) : mid(box[2]) * 0.9,
            kind: kind, label: z.label || '', wantKind: '', wantSince: 0, oncoming: !!z.oncoming, turnSince: 0, crossing: !!z.crossing,
            state: z.state || '', brake: z.brake || 0, flash: z.flash || '', tube: z.tube || '', mark: z.mark || '', sure: z.sure === undefined ? null : z.sure,
            speed: z.speed === undefined ? null : z.speed, first: now, seen: now, hits: 1, jumps: 0, shown: cold, alpha: cold ? 1 : 0,
            pair: '', want: '', votes: 0, apart: 0, covered: 0, lane: null };
    }
    _size(t, z, dt, now) {
        const f = blend(dt, now - t.first < 1000 ? TIME.settle : TIME.locked), box = SHAPE[t.kind] || SHAPE.other;
        if (z.len > 0) t.len += (clamp(z.len, box[0][0], box[0][1]) - t.len) * f;
        if (z.wid > 0) t.wid += (clamp(z.wid, box[1][0], box[1][1]) - t.wid) * f;
        if (z.hgt > 0) t.hgt += (clamp(z.hgt, box[2][0], box[2][1]) - t.hgt) * f;
    }
    _label(t, z, now) {
        const kind = z.kind || 'other';
        if (kind === t.kind) { t.wantKind = ''; if (z.label) t.label = z.label; return; }
        if (now - t.first < 400) { t.kind = kind; t.label = z.label || ''; return; }   // still settling
        if (t.wantKind !== kind) { t.wantKind = kind; t.wantSince = now; return; }
        if (now - t.wantSince >= TIME.relabel) { t.kind = kind; t.label = z.label || ''; t.wantKind = ''; }
    }
    // The camera's road users and BMW's are two lists of the same traffic. A pair is made after the
    // two have been close twice running and kept until they have been clearly apart for a while.
    _pair() {
        const tracks = this.tracks, keys = Object.keys(tracks), cameras = keys.filter(k => tracks[k].source === 'camera');
        const taken = {};
        keys.forEach(k => { const t = tracks[k]; if (t.source === 'scene' && t.pair && tracks[t.pair]) taken[t.pair] = true; });
        keys.filter(k => tracks[k].source === 'scene').forEach(k => {
            const s = tracks[k];
            if (s.pair) {
                const c = tracks[s.pair];
                const near = c && Math.abs(c.y - s.y) <= PAIR.keepAcross && Math.abs(c.x - s.x) <= Math.max(PAIR.keepAlong, PAIR.keepShare * Math.abs(c.x));
                if (!c) { s.pair = ''; s.apart = 0; }
                else if (near) s.apart = 0;
                else if (++s.apart > PAIR.lost) { delete taken[s.pair]; s.pair = ''; s.apart = 0; }
                if (s.pair) return;
            }
            let best = '', off = Infinity;
            cameras.forEach(ck => {
                const c = tracks[ck], dx = Math.abs(c.x - s.x), dy = Math.abs(c.y - s.y);
                if (taken[ck] || dy > PAIR.across || dx > Math.max(PAIR.along, PAIR.share * Math.abs(c.x)) || dx + dy >= off) return;
                best = ck; off = dx + dy;
            });
            if (!best) { s.want = ''; s.votes = 0; return; }
            if (s.want === best) s.votes++; else { s.want = best; s.votes = 1; }
            if (s.votes >= PAIR.votes) { s.pair = best; taken[best] = true; s.want = ''; s.votes = 0; s.apart = 0; }
        });
    }
    // What is drawn: each followed road user, in its lane and pointing along it where that is the
    // likely truth, without the ones that cannot be.
    _users(road, now, nav) {
        const tracks = this.tracks, keys = Object.keys(tracks), partner = {};
        keys.forEach(k => { const t = tracks[k]; if (t.source === 'scene' && t.pair && tracks[t.pair]) partner[t.pair] = t; });
        const out = [];
        let clash = false;
        keys.forEach(k => {
            const t = tracks[k];
            if (t.alpha <= 0) return;
            if (t.source === 'scene' && t.pair && tracks[t.pair]) return;   // its camera twin is drawn instead
            const twin = partner[k] || null, kind = t.kind, person = isPerson(kind);
            let y = t.y, yaw = t.yaw;
            const along = Math.atan(slopeAt(road, t.x)) + (t.oncoming ? Math.PI : 0);
            // the lane it is in: the one it was in while it stays near it, else the nearest
            const centre = l => l.y + pathAt(road, t.x);
            let lane = t.lane && this.lanes.indexOf(t.lane) >= 0 && Math.abs(t.y - centre(t.lane)) < t.lane.wide / 2 + 0.8 ? t.lane : null;
            if (!lane) lane = this.lanes.filter(l => l.kind !== 'median' && Math.abs(t.y - centre(l)) < l.wide / 2 + 0.3).sort((a, b) => Math.abs(t.y - centre(a)) - Math.abs(t.y - centre(b)))[0] || null;
            t.lane = lane;
            const turned = Math.abs(wrap(t.yaw - along));
            // what cannot be: a vehicle that drives the car's way in a lane the map calls against, or the other way round
            if (lane && lane.map && t.shown && !person && !t.crossing && t.state === 'moving' && Math.abs(t.y - centre(lane)) < lane.wide / 2 - 0.4 && (lane.kind === 'oncoming') !== !!t.oncoming) clash = true;
            if (lane && !person && !t.crossing && turned < 0.6) {
                // kept inside its lane unless it is moving across, and pointing along the lane
                const moving = Math.abs(t.vy) > 0.8 || (t.flash === 'left' || t.flash === 'right');
                if (!moving && !lane.guess && !lane.map) { const off = t.y - centre(lane), room = Math.max(0.15, (lane.wide - t.wid) / 2 - 0.1); y = centre(lane) + room * Math.tanh(off / room); }
                const d = wrap(t.yaw - along);
                yaw = along + (Math.abs(d) <= 0.1 ? 0 : d - (d > 0 ? 0.1 : -0.1));
            } else if (!person && !t.crossing && turned < 0.12) yaw = along;
            out.push({ key: k, id: t.id, source: t.source, kind: kind, label: t.label, x: t.x, y: y, yaw: yaw, len: t.len, wid: t.wid, hgt: t.hgt,
                dist: t.dist, speed: t.speed !== null ? t.speed : twin ? twin.speed : null, state: t.state, oncoming: t.oncoming, crossing: t.crossing,
                brake: t.brake, flash: t.flash, tube: t.tube || (twin ? twin.tube : ''), mark: t.mark || (twin ? twin.mark : ''),
                alpha: t.alpha, age: now - t.first, lane: lane ? this.lanes.indexOf(lane) : -1, track: t });
        });
        // traffic that contradicts the map's lanes for a second: the lanes are wrong here, and are left out for a while
        this.clash = clash ? this.clash + (this.dt || 0) * 1000 : Math.max(0, this.clash - (this.dt || 0) * 1000);
        if (this.clash >= TIME.mapClash) { this.mapOff = now + TIME.mapRest; this.clash = 0; this.plan = null; }
        // what cannot be: a road user inside the own car, or two in one place (the camera's and the older one stay)
        const car = this.car, mid = 0.6 - car.len / 2;
        const rank = u => (u.source === 'camera' ? 0 : 1) * 1e9 - u.age;
        out.sort((a, b) => rank(a) - rank(b));
        out.forEach((u, i) => {
            let covered = Math.abs(u.x - mid) < (u.len + car.len) / 2 - 0.4 && Math.abs(u.y) < (u.wid + car.wid) / 2 - 0.3;
            for (let k = 0; k < i && !covered; k++) {
                const o = out[k];
                if (o.hidden) continue;
                covered = Math.abs(u.x - o.x) < 0.4 * (u.len + o.len) && Math.abs(u.y - o.y) < 0.4 * (u.wid + o.wid);
            }
            if (covered) u.track.covered = now;
            u.hidden = covered || (u.track.covered > 0 && now - u.track.covered < TIME.cover);
        });
        return out.filter(u => !u.hidden).map(u => { delete u.track; delete u.hidden; return u; });
    }
    // The road user ahead in the own lane. A new one takes over only after it has held for a moment.
    _lead(m, users, now) {
        const want = m.lead ? (m.lead.scene ? 'scene:' : 'camera:') + m.lead.id : '', find = key => users.filter(u => u.key === key)[0] || null;
        let wanted = want ? find(want) : null;
        // BMW's twin of the camera's lead is not drawn: its camera partner is
        if (!wanted && want && this.tracks[want] && this.tracks[want].pair) wanted = find(this.tracks[want].pair);
        const current = this.leadKey ? find(this.leadKey) : null, key = wanted ? wanted.key : '';
        if (!current) { this.leadKey = key; this.leadWant = ''; }
        else if (key === this.leadKey) this.leadWant = '';
        else if (this.leadWant !== key) { this.leadWant = key; this.leadSince = now; }
        else if (now - this.leadSince >= TIME.lead) { this.leadKey = key; this.leadWant = ''; }
        return this.leadKey ? find(this.leadKey) : null;
    }
    // A traffic light is shown once it has been there for a moment (longer on a motorway, where
    // there are none), and kept for a moment after its last message.
    _light(m, now, nav) {
        const tl = m.light && m.light.present ? m.light : null, l = this.light;
        if (tl) { if (!l.since) l.since = now; l.seen = now; l.value = tl; }
        else if (now - l.seen > TIME.lightHold) { l.since = 0; l.value = null; }
        return l.value && l.since && now - l.since >= (nav.fast ? TIME.lightFast : TIME.light) ? l.value : null;
    }
    // A number for display that does not flip between two neighbours: it changes once the value has moved clearly.
    whole(name, value, step) {
        if (value === null || value === undefined || !isFinite(value)) { delete this.shown[name]; return null; }
        const s = step || 1, old = this.shown[name];
        if (old === undefined || Math.abs(value - old) >= 0.75 * s) this.shown[name] = Math.round(value / s) * s;
        return this.shown[name];
    }
}
module.exports = { Steady, pathAt, slopeAt, measureLanes, measureBend, TIME, GATE, PAIR, LANE, SHAPE, FARS };
