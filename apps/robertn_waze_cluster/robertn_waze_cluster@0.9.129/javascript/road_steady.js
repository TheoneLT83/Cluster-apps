// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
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
const { Gauge } = require('./road_gauge.js');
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
    farDoubt: 1200, farAgree: 600,           // ms the camera must see the road turn otherwise before the map's course goes; and agree before it returns
    doubt: 1500, trust: 1000                 // ms the camera must contradict the map's lanes before it takes over; and agree before they return
};
// The map first, from 0.9.3. Up to 0.9.2 the camera's lanes were the road, and the map was drawn
// only where it fitted them: its lanes were added beside the camera's, its course of the road was
// believed after it had agreed with the camera for a while. The owner turned that round on
// 2026-12-02: the downloaded map is what is drawn, and the camera overrides it only where it is
// sure that it sees something else. What that means here:
// - The lanes (_laid): the map's count each way is the road. The camera overrides it after it has
//   been sure of a contradiction for TIME.doubt: more lanes the car's way than the map has, the
//   road's end seen on both sides of fewer, or a lane against on a one-way road. Seeing fewer
//   lanes without seeing where the road ends contradicts nothing: the camera knows two lanes on
//   each side at most, and none where there is no paint.
// - The course (_far): the map's is drawn at once, and from the car itself while the camera sees
//   no lines. The camera overrides it after it has seen the road turn otherwise for TIME.farDoubt.
// What stays the camera's, because no map has it: where the lines of the car's lane and of its
// neighbours lie, which lane the car is in, how a line looks, and every road user.

// The road beyond what the camera sees, from the map's line: a point every `step` metres up to
// `most`; where the road turns away by more than `turn` (radians) it ends. `agree`: how far the
// map's turn over the camera's reach may differ from the camera's own. `sure`: the metres of line
// the camera must see before its word on the road's turn counts against the map's. `slide`:
// metres a second by which the place where the map's course takes over moves.
const FARS = { step: 5, least: 115, most: 240, turn: 1.0, agree: 0.2, grow: 80, room: 30, sure: 25, slide: 60 };
const GATE = { along: 4, alongShare: 0.2, across: 2, jumps: 3 };   // a step further than this is not followed at once
// BMW's scene is a picture for its own view, not a measurement: its program (SAbController) has
// settings that squeeze distances so that far road users fit the view (xCompression...), that
// carry a lost road user on by prediction (predictLostObjects) and that pull the one followed
// into the own lane. Put beside the camera's list as it is, the same vehicle stands twice: where
// the camera sees it, and nearer in the same lane, moving at another pace. So a road user of
// BMW's is the camera's one (a twin) when it is in the same lane, `across` metres sideways
// measured from the road's line, and stands where BMW's squeezing could have put it: no more
// than `along` metres beyond the camera's, and nearer by no more than `along` metres plus,
// beyond the first `near` metres, what a squeezing down to `squeeze` of the distance would make.
// A pair only hands BMW's highlight and speed to the camera's road user.
//
// What is drawn of BMW's list, from 0.8.2: ahead of the car, nothing, while the camera's list is
// alive. 0.8.0 drew a road user only BMW has wherever it did not fit one of the camera's by the
// rule above, and ghost cars stayed (the owner's report on 2026-12-01: they come out of the own
// car or split off another car, move more slowly, and show more the faster the car goes). That is
// what one vehicle in two lists looks like when the two do not agree on its distance, and no
// rule about how far they may disagree has held on the car. So the two lists are no longer mixed
// where both can see: ahead, the camera's is the only one. BMW's is drawn where the camera cannot
// see, beside and behind the car (up to `beside` metres ahead in BMW's own count, and not in the
// car's own lane in front of the car's middle), and everywhere while the camera's list is silent
// (`quiet` ms without it). One more place: in the car's own lane ahead, once the camera has had
// no road user there for `ownQuiet` ms. With nothing of the camera's in that lane there is
// nothing to draw twice, and the car the cruise control follows by radar is then still shown.
const PAIR = { across: 1.6, along: 6, squeeze: 0.3, keepAcross: 2.4, keepAlong: 9, keepSqueeze: 0.2, votes: 2, lost: 8, near: 10, beside: 5, quiet: 3000, ownQuiet: 2000 };
// A road user the camera stops reporting has not stopped existing (from 0.9.5). Up to 0.9.4 it was carried on for
// TIME.coast and then faded, wherever it was: a car being passed vanished beside the own car's nose, and the car in
// front of the one ahead came and went as that one hid it. Now a road user that has been followed for a while
// (`least` ms, `hits` sightings) is remembered: it moves on along its lane at the speed it had, and how long it is
// kept depends on why the camera may have lost it.
// - `view`: outside what the camera sees, beside or behind the car. Kept up to `beside` ms. How far the camera sees
//   to each side is learnt from where it has reported road users; until it has shown more it is taken as `half`
//   (radians), seen from `eye` (metres from this app's zero point, at a height of `eyeUp`).
// - `hidden`: behind a nearer road user the camera does report, and not so much taller that it shows over it. Kept
//   up to `hidden` ms.
// - `clear`: where the camera should see it, and the camera reports nothing there. Kept `clear` ms, as before: that
//   is the camera's word that it is not there, and what keeps a remembered road user from becoming a ghost.
// Its place gets less sure by the second (`sigma`, metres along the road: `start`, plus `grow` and `growSpeed` times
// its speed against the car's for every second); at `most` it is given up. A pedestrian or cyclist is kept `person`
// ms at most, and one that was crossing is not remembered: where it went is anyone's guess.
// A road user that appears is the remembered one where it stands where that one would be by now (`along` and
// `across` metres, more with sigma) and carries the same tag. The tag is what the camera sends that tells one road
// user from another: its kind (a person, a two-wheeler, a vehicle), its direction, its width and its height (`wide`,
// `tall`: how far they may differ). The camera sends no colour and no shape. It then goes on as the same road user
// under the camera's new number, without the wait and the fading in of a new one, and slides to where it is seen.
const KEEP = { least: 1000, hits: 6, sure: 0.5, miss: 2, clear: 700, hidden: 6000, beside: 12000, person: 3500,
    half: 0.4, halfMost: 1.25, margin: 0.06, eye: -1.6, eyeUp: 1.3, far: 105, behind: -14,
    start: 0.8, grow: 1, growSpeed: 0.12, most: 10, along: 3, across: 1.5, acrossMost: 3.2, wide: 0.6, tall: 0.8, slide: 0.25 };
// `sure`: how sure the car must be of every lane it reports beside its own before they count against the map's.
const LANE = { narrow: 2.2, wide: 5.5, match: 1.2, usual: 3.5, most: 7, sure: 0.7 };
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
    // The car's lane detection knows two lanes on each side of its own, with their kind. The nearer one
    // usually has a measured place (above). Where it has none, and for the one beyond it, the lane is put
    // next to the last one at the usual width. Nothing is put beyond a hard shoulder.
    const own = out.filter(l => Math.abs(l.y) < l.wide / 2)[0];
    if (own && beside) [[1, beside.left, beside.leftNext], [-1, beside.right, beside.rightNext]].forEach(s => {
        const dir = s[0], onSide = () => out.filter(l => (l.y - own.y) * dir > 0.5 * own.wide).sort((a, b) => Math.abs(a.y - own.y) - Math.abs(b.y - own.y));
        const add = (after, info) => out.push({ y: after.y + dir * (after.wide / 2 + usual / 2), wide: usual, kind: kindOf(info) });
        if (s[1] && s[1].exists && !onSide().length) add(own, s[1]);
        const have = onSide();
        if (s[2] && s[2].exists && have.length === 1 && have[0].kind !== 'shoulder') add(have[0], s[2]);
    });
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
        this.viewHalf = KEEP.half;   // how far the camera sees to each side, as far as it has shown (kept over a reset: it is the camera's, not the drive's)
        this.gauge = new Gauge();    // the scale of the camera's distances, measured against the car's speed (gauge.js; kept over a reset too)
        this.reset(0);
    }
    reset(now) {
        this.last = now; this.started = now; this.tracks = {}; this.serial = 0; this.tags = 0; this.foundAll = 0; this.heldAll = 0; this.kept = '';
        this.road = { a: 0, c: 0, k: 0, reach: 40, bendSeen: 0, far: null };
        this.depth = FARS.least; this.farGood = 0; this.farBad = 0; this.farOk = true; this.farWhy = ''; this.from = null;
        this.side = 1; this.sideWant = 0; this.sideVotes = 0;   // which side the traffic against is on: 1 the left
        this.mapWhy = ''; this.twins = ''; this.rowUsed = null; this.rowWhy = '';
        // the map's lanes: how long the camera has contradicted them, whether it has taken over, and the car's lane among them
        this.doubt = 0; this.trust = 0; this.over = false; this.clash = ''; this.spot = null; this.spotHow = ''; this.ownY = null; this.laidOut = null;
        this.lanes = []; this.edges = []; this.usual = LANE.usual;
        this.stamps = {}; this.travel = 0; this.leadKey = ''; this.leadWant = ''; this.leadSince = 0;
        this.light = { since: 0, seen: 0, value: null }; this.shown = {};
        this.cameraSeen = 0;   // when the camera's list of road users last spoke
        if (this.gauge) this.gauge.pause();
        this.ownSeen = 0;      // when the camera last had a road user ahead in the car's own lane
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
        // the map only (a setting, from 0.9.4): see _laid
        this.only = m.mapOnly === true;
        this._bend(m, now, dt, this._fresh('lanes', stamps.lanes));
        // ... the road's bend is then the map's alone: of the camera's lines only the angle the car stands at in its lane is kept
        if (this.only) { this.road.c = 0; this.road.k = 0; }
        this._far(m, now, dt);
        this._lanes(m, now, dt, cold);
        const road = { a: this.road.a, c: this.road.c, k: this.road.k, reach: this.road.reach, far: this.road.far };
        const newCamera = this._fresh('camera', stamps.camera), newScene = this._fresh('scene', stamps.scene);
        // the camera's list is alive while it names a road user, or while its messages are fresh (an empty road is still the camera's word)
        if ((m.camera && m.camera.length) || (typeof m.objectAge === 'number' && m.objectAge < 1500)) this.cameraSeen = now;
        // the camera's distances against the car's own speed: parked and stopped road users come nearer as fast as the car drives
        this.gauge.note(m.camera || [], speed, now, dt, newCamera);
        this._follow('camera', m.camera || [], now, dt, newCamera, cold, nav, road, speed);
        this._follow('scene', m.bmw ? m.bmw.objects.map(o => this._fromScene(o, m.bmw, road)) : [], now, dt, newScene, cold, nav, road, speed);
        this._pair(road);
        const users = this._users(road, now, nav);
        const lead = this._lead(m, users, now);
        users.forEach(u => { u.lead = !!lead && u.key === lead.key; });
        return { road: Object.assign(road, { lanes: this.lanes.map(l => ({ y: l.y, wide: l.wide, kind: l.kind, guess: !!l.guess, map: !!l.map, to: typeof l.to === 'number' ? l.to : null,
            own: !l.guess && l.kind === 'same' && Math.abs(l.y) < l.wide / 2, alpha: l.alpha })),
            edges: this._edges(m, now) }), users: users, lead: lead, light: this._light(m, now, nav), travel: this.travel, speed: speed, cold: cold,
            // how far the road is drawn, what of it comes from the map, and how BMW's list of road users was used (for the details view's small print)
            depth: this.depth, mapped: { divider: this.lanes.some(l => l.kind === 'median' && l.alpha > 0), line: !!this.road.far, why: this.mapWhy, lineWhy: this.farWhy },
            twins: this.twins,
            // the road users remembered after the camera stopped reporting them (KEEP), for the small print
            kept: this.kept,
            // the downloaded map's lanes: whether they are the road drawn, and if not, what the camera saw instead
            laid: this.laidOut,
            // the navigation's lane row: what was drawn from it, and its arrows for the lanes drawn
            guided: m.nav && m.nav.row ? { used: !!this.rowUsed, added: this.rowUsed ? this.rowUsed.added : 0, car: this.rowUsed ? this.rowUsed.car : null,
                how: this.rowUsed ? this.rowUsed.how : '', why: this.rowWhy } : null, guide: this._guide() };
    }
    // The road's course from the map's line. It is drawn at once: the map is the first word on where
    // the road goes (from 0.9.3; before, it was believed only after it had agreed with the camera for
    // a while). Where the camera sees the lines of the car's lane, their shape is the road as far as
    // they reach, and the map's course goes on from there. Where it sees none, the map's course is the
    // road from the car itself. The camera overrides the map only when it is sure: it sees its lines
    // for FARS.sure metres or more, and over that reach the road has turned otherwise than the map
    // has it for TIME.farDoubt. Then the road is the camera's, and straight on beyond its reach.
    _far(m, now, dt) {
        const r = this.road, ah = m.ahead, line = ah && ah.line, s0 = ah ? ah.s : null, ms = dt * 1000;
        // with the map only, the camera's lines never carry the road: the map's course is drawn from the car, and nothing overrides it
        const seen = !this.only && r.bendSeen > 0 && now - r.bendSeen < 800;
        // where the map's course takes over: the end of the camera's reach, or the car itself; it slides between the two
        const start = seen ? r.reach : 0;
        this.from = this.from === null ? start : this.from + clamp(start - this.from, -FARS.slide * dt, FARS.slide * dt);
        const from = this.from;
        let far = null, why = '';
        if (!line) why = ah ? 'no course of the road from the map yet' : '';
        else if (s0 === null || s0 === undefined) why = 'the place on the path is not known';
        else if (line.len - s0 < from + FARS.room) why = 'the map\'s course of the road ends too soon';
        else {
            const sure = seen && r.reach >= FARS.sure;
            const agree = !sure || Math.abs((Math.atan(nearSlope(r, r.reach)) - Math.atan(r.a)) - wrap(lineHeading(line, s0 + r.reach) - lineHeading(line, s0))) < FARS.agree;
            if (agree) { this.farBad = 0; this.farGood = Math.min(this.farGood + ms, 5000); if (this.farGood >= TIME.farAgree) this.farOk = true; }
            else { this.farGood = 0; this.farBad += ms; if (this.farBad >= TIME.farDoubt) this.farOk = false; }
            if (!this.farOk) why = agree ? 'the camera saw the road turn otherwise than the map has it; the map\'s course returns in a moment' : 'the camera sees the road turn otherwise than the map has it';
            else {
                const base = lineHeading(line, s0 + from), end = Math.atan(nearSlope(r, from)), y = [], t = [];
                let x = from, yy = nearAt(r, x), th = end, s = s0 + from;
                for (let guard = 0; guard < 80; guard++) {
                    y.push(yy); t.push(Math.tan(th));
                    if (x >= FARS.most || s >= line.len - 2 || Math.abs(th) > FARS.turn) break;
                    yy += Math.tan(th) * FARS.step; s += FARS.step / Math.cos(th); x += FARS.step;
                    th = end + wrap(lineHeading(line, s) - base);
                }
                if (y.length >= 3) far = { from: from, step: FARS.step, y: y, t: t, to: x };
                else why = 'the road turns away';
            }
        }
        if (!line || s0 === null || s0 === undefined) { this.farGood = 0; this.farBad = 0; this.farOk = true; }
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
            // moving, or stopped after moving (a queue at a light); not one the car calls parked
            if (!t.shown || isPerson(t.kind) || !(t.state === 'moving' || t.state === 'stopped') || t.crossing || t.x < 3 || t.x > 90) return;
            const y = t.y - pathAt(this.road, t.x), side = y > top ? 1 : y < low ? -1 : 0;   // where it is on the road drawn straight
            if (!side || (side > 0 ? y - top : low - y) > 3 * w) return;   // inside the known lanes, or so far out that it is another road
            const centre = side > 0 ? Math.max(y, top + w / 2) : Math.min(y, low - w / 2);
            if (!out.some(g => Math.abs(g.y - centre) < 0.6 * w)) out.push({ y: centre, wide: w, kind: t.oncoming ? 'oncoming' : 'same', guess: true });
        });
        return out;
    }
    // What the car's own data says of one side of its lane (`dir` 1: the left): how many lanes its way
    // lie there, where the last of them ends, and what, if anything, shows that the car's side of the
    // road ends there: a lane against or a hard shoulder, a yellow or double line or the road's edge,
    // or the car being sure that no lane lies beyond.
    _side(seen, own, dir, m) {
        const rest = seen.filter(l => l !== own && (l.y - own.y) * dir > 0).sort((p, q) => Math.abs(p.y - own.y) - Math.abs(q.y - own.y));
        let n = 0, edge = own.y + dir * own.wide / 2, ends = '';
        for (let i = 0; i < rest.length && !ends; i++) { if (rest[i].kind === 'same') { n++; edge = rest[i].y + dir * rest[i].wide / 2; } else ends = rest[i].kind; }
        if (!ends) {
            const lines = m.lanes || [], b = m.beside || null;
            const line = lines.filter(l => typeof l.y0 === 'number' && Math.abs(l.y0 - edge) < 0.9).sort((p, q) => Math.abs(p.y0 - edge) - Math.abs(q.y0 - edge))[0] || null;
            const said = b ? [dir > 0 ? b.left : b.right, dir > 0 ? b.leftNext : b.rightNext][n] || null : null;
            if (line && (line.colour === 'YELLOW' || /DOUBLE|EDGE|CURB/.test(line.type || ''))) ends = 'line';
            else if (said && said.sure !== null && said.sure < 0.2) ends = 'no lane';
        }
        return { n: n, edge: edge, ends: ends };
    }
    // The navigation's lane row (m.nav.row, from scene.js). While route guidance shows the lanes
    // before a turn or an exit, it lists every lane the car's way and says which of them the car is
    // in. That is more than the car's sensors give (two lanes on each side), so the lanes the row
    // has and the car does not report are added, at the usual width.
    // - Which lane of the row the car is in comes from the navigation. Where it does not say, the
    //   car's own data places it: by the side on which its part of the road is seen to end.
    // - The row is used only while it fits what the car reports: not fewer lanes on a side than the
    //   car sees there, and no more where the car sees the road end. Else nothing is added: the row
    //   may describe the road further ahead, where lanes have been added or dropped.
    // A lane from the row is drawn like one from the map: a shade darker, and no vehicle is pulled into it.
    _guided(seen, m) {
        const row = m.nav && m.nav.row;
        this.rowUsed = null; this.rowWhy = '';
        if (!row || !row.lanes.length) return [];
        const own = seen.filter(l => l.kind === 'same' && Math.abs(l.y) < l.wide / 2)[0];
        if (!own) { this.rowWhy = 'the car reports no lane of its own'; return []; }
        const left = this._side(seen, own, 1, m), right = this._side(seen, own, -1, m), count = row.lanes.length;
        let car = row.car, how = 'as the navigation says';
        if (car === null) {
            if (left.ends && !row.moreLeft) { car = left.n; how = 'by the road\'s end on the left'; }
            else if (right.ends && !row.moreRight) { car = count - 1 - right.n; how = 'by the road\'s end on the right'; }
            else { this.rowWhy = 'which lane of the row the car is in is not known'; return []; }
        }
        const wantLeft = car, wantRight = count - 1 - car;
        const fits = car >= 0 && car < count && (left.n <= wantLeft || row.moreLeft) && (right.n <= wantRight || row.moreRight) &&
            !(left.n < wantLeft && left.ends) && !(right.n < wantRight && right.ends);
        if (!fits) { this.rowWhy = 'the row does not fit the lanes the car reports'; return []; }
        const w = this.usual, out = [];
        for (let i = left.n; i < wantLeft; i++) out.push({ y: left.edge + (i - left.n + 0.5) * w, wide: w, kind: 'same', map: true });
        for (let i = right.n; i < wantRight; i++) out.push({ y: right.edge - (i - right.n + 0.5) * w, wide: w, kind: 'same', map: true });
        this.rowUsed = { car: car, how: how, added: out.length, endsLeft: !row.moreLeft, endsRight: !row.moreRight, lanes: row.lanes };
        return out;
    }
    // Which drawn lane each lane of the row is, for the arrows on the road: counted from the car's own lane.
    _guide() {
        const used = this.rowUsed;
        if (!used) return [];
        const same = this.lanes.filter(l => l.kind === 'same' && !l.guess).sort((p, q) => q.y - p.y), own = same.findIndex(l => Math.abs(l.y) < l.wide / 2);
        if (own < 0) return [];
        return used.lanes.map((r, j) => { const l = same[own + j - used.car]; return l ? { y: l.y, wide: l.wide, alpha: l.alpha, take: r.take, other: r.other, on: r.on, info: r.info } : null; }).filter(Boolean);
    }
    // The one thing the navigation's map adds to the lanes: a divider. The map gives an app no lane
    // count, only the kind of road (m.ahead.here, from ahead.js). Where it says the two directions
    // are kept apart, and it is known where the car's side of the road ends towards the traffic
    // against (a yellow or double line or the road's edge at its last lane there, the car being sure
    // that no lane lies beyond it, or the navigation's lane row ending there), a strip is drawn
    // there as the divider. Without such a sign nothing is drawn: there may be more lanes than the
    // car reports.
    _divider(seen, m) {
        const here = m.ahead && m.ahead.here;
        this.mapWhy = '';
        if (!here) return [];
        if (!here.known) { this.mapWhy = 'not asked yet'; return []; }
        if (!(here.oneway && here.divided)) return [];
        const own = seen.filter(l => l.kind === 'same' && Math.abs(l.y) < l.wide / 2)[0];
        if (!own) { this.mapWhy = 'the car reports no lane of its own'; return []; }
        const side = this.side, inner = this._side(seen, own, side, m), used = this.rowUsed, laid = !!(this.laidOut && this.laidOut.used);
        if (inner.ends === 'oncoming') { this.mapWhy = laid ? 'a lane against lies on that side' : 'the car reports a lane against on that side'; return []; }
        if (inner.ends === 'shoulder') { this.mapWhy = 'a hard shoulder lies on that side'; return []; }
        // where the car's side of the road ends: seen by the car, said by the lane row, or the last of the downloaded map's lanes
        if (!inner.ends && !laid && !(used && (side > 0 ? used.endsLeft : used.endsRight))) { this.mapWhy = 'the car\'s lanes do not say where the road ends'; return []; }
        return [{ y: inner.edge + side * 1.2, wide: 2, kind: 'median', map: true, guess: true, to: typeof here.to === 'number' ? here.to : null }];
    }
    // Which side the traffic against is on: the left, until the car has reported lanes against on the right for a while.
    _against(camera) {
        const own = camera.filter(l => l.kind === 'same' && Math.abs(l.y) < l.wide / 2)[0];
        if (own) camera.forEach(l => {
            if (l.kind !== 'oncoming') return;
            const s = l.y > own.y ? 1 : -1;
            if (s === this.sideWant) { if (++this.sideVotes >= 10) this.side = s; } else { this.sideWant = s; this.sideVotes = 1; }
        });
    }
    // Whether the car is sure of the lanes it reports beside its own: every one it says is there at LANE.sure or more.
    // (BMW's own scene gives its lanes without a number: they count as sure.)
    _certain(m) {
        const b = m.beside;
        if (!b) return true;
        return [b.left, b.right, b.leftNext, b.rightNext].every(l => !l || !l.exists || l.sure === null || l.sure === undefined || l.sure >= LANE.sure);
    }
    // The downloaded map's lanes as the road (m.laid, from mapmatch.view(): how many lanes the road has the car's
    // way, how many against, how many between). Returns the lanes to draw, or null where the camera's are drawn:
    // no map for this stretch, or the camera has contradicted the map (see the head of this file).
    //
    // The map has the count; the camera has the places. The car's own lane and each neighbour the camera reports
    // are drawn where the camera measures them, the others beside them at the usual width. Without any line (a road
    // with no paint, snow, the dark) the car is taken to be in the middle of its lane.
    //
    // Which of the map's lanes the car is in, the map cannot say. In this order: the navigation's lane row, where
    // it has as many lanes; the side on which the camera sees the car's side of the road end (a lane against, a hard
    // shoulder, a yellow or double line, the road's edge); the lanes the camera reports beside the car's, where they
    // leave one place only; the side on which the car is sure that no lane lies; the lane it was in a moment ago;
    // and with nothing at all, the lane furthest from the traffic against. A jump of the camera's own lane by a
    // lane's width is a lane change, and moves the car's place with it.
    //
    // Where the map gives no count (most small roads), the usual stands in: one lane each way. There is then nothing
    // on the map to contradict: lanes the camera reports beyond it are drawn at once, and a lane of this kind gets a
    // line only where the camera sees one (`bare`).
    //
    // The map only (a setting, from 0.9.4; the owner's wish of 2026-12-02: "only use the data from openmaps for all
    // road data. And only use the cameras to determine what lane we are in and where the objects and cars are").
    // Then every lane is the map's: its count, at the usual width, with the lines a road of that kind usually has
    // (_edges). The camera gives two things only: which of the map's lanes the car is in (the order above), and where
    // in that lane it stands. Nothing the camera sees overrides the map, and where the map has no road for the car's
    // place, no road is drawn at all.
    _laid(camera, m, dt) {
        const road = m.laid, ms = dt * 1000, only = this.only;
        this.laidOut = null;
        if (!road || !(road.n >= 1)) {
            this.doubt = 0; this.trust = 0; this.over = false; this.clash = ''; this.spot = null; this.ownY = null;
            if (only) this.laidOut = { used: false, only: true, none: true, why: 'the downloaded map has no road for this place' };
            return null;
        }
        const w = only ? LANE.usual : this.usual, found = camera.filter(l => l.kind === 'same' && Math.abs(l.y) < l.wide / 2)[0] || null;
        const own = only ? { y: found ? found.y : 0, wide: w, kind: 'same', map: true, bare: !!road.guess }
            : found || { y: 0, wide: w, kind: 'same', map: true, bare: !!road.guess }, cam = found ? camera : [];
        const left = this._side(cam, own, 1, m), right = this._side(cam, own, -1, m), way = left.n + 1 + right.n;
        const firm = e => e === 'line' || e === 'oncoming' || e === 'shoulder', lanes = k => k + (k === 1 ? ' lane' : ' lanes');
        // what the camera sees that the map does not have
        let n = road.n, clash = '';
        if (road.guess) { if (only) clash = way > n ? 'the camera sees ' + lanes(way) + ' your way, the map gives no count' : ''; else n = Math.max(n, way); }
        else if (way > n) clash = 'the camera sees ' + lanes(way) + ' your way, the map has ' + n;
        else if (way < n && firm(left.ends) && firm(right.ends)) clash = 'the camera sees ' + lanes(way) + ' between two road ends, the map has ' + n;
        if (!clash && road.oneway && (left.ends === 'oncoming' || right.ends === 'oncoming')) clash = 'the camera sees a lane against, the map has a one-way road';
        const sure = !only && !!clash && this._certain(m);
        if (only) { this.doubt = 0; this.trust = 0; this.over = false; this.clash = clash; }
        else if (sure) { this.clash = clash; this.trust = 0; this.doubt = Math.min(this.doubt + ms, TIME.doubt); if (this.doubt >= TIME.doubt) this.over = true; }
        else if (!clash) { this.doubt = 0; if (this.over) { this.trust += ms; if (this.trust >= TIME.trust) { this.over = false; this.trust = 0; } } }
        const said = { n: road.n, against: road.against, middle: road.middle || 0, guess: !!road.guess, oneway: !!road.oneway };
        if (this.over) {
            // `past`: the two agree again, and the map's lanes return in a moment
            this.spot = null; this.ownY = null;
            this.laidOut = Object.assign(said, { used: false, why: this.clash, past: !clash });
            return null;
        }
        // the car's lane among the map's, counted from the left
        const lo = clamp(left.n, 0, n - 1), hi = Math.max(lo, clamp(n - 1 - right.n, 0, n - 1));
        if (found && this.spot !== null && this.ownY !== null && Math.abs(own.y - this.ownY) > 0.6 * w) this.spot += own.y > this.ownY ? -1 : 1;
        this.ownY = found ? own.y : null;
        const row = m.nav && m.nav.row, inner = this.side > 0 ? left : right, outer = this.side > 0 ? right : left;
        const pin = s => (s === left ? left.n : n - 1 - right.n), name = s => (s === left ? 'left' : 'right');
        let c, how;
        if (n === 1) { c = 0; how = 'the only lane your way'; }
        else if (row && row.source !== 'map' && typeof row.car === 'number' && row.lanes.length === n && row.car >= 0 && row.car < n) { c = row.car; how = 'as the navigation says'; }
        else if (firm(inner.ends) || firm(outer.ends)) { const s = firm(inner.ends) ? inner : outer; c = pin(s); how = 'by the road\'s end on the ' + name(s); }
        else if (lo === hi) { c = lo; how = 'by the lanes the camera sees beside it'; }
        else if (inner.ends || outer.ends) { const s = inner.ends ? inner : outer; c = pin(s); how = 'the car sees no lane further ' + name(s); }
        else if (this.spot !== null && this.spot >= lo && this.spot <= hi) { c = this.spot; how = /^(taken|as last)/.test(this.spotHow) ? this.spotHow : 'as last placed (' + this.spotHow + ')'; }
        else { c = this.side > 0 ? hi : lo; how = 'taken to be the lane furthest from the traffic against'; }
        c = clamp(c, 0, n - 1);
        this.spot = c; this.spotHow = how;
        // the lanes, outwards from the car's own on each side: the camera's where it reports one of that kind there
        const out = [own];
        let added = found ? 0 : 1;
        [[1, c], [-1, n - 1 - c]].forEach(s => {
            const dir = s[0], have = cam.filter(l => l !== own && (l.y - own.y) * dir > 0).sort((p, q) => Math.abs(p.y - own.y) - Math.abs(q.y - own.y));
            let edge = own.y + dir * own.wide / 2, i = 0;
            const put = (kind, take) => {
                const seen = !only && take !== false && have[i] && have[i].kind === kind ? have[i++] : null;
                const lane = seen || { y: edge + dir * w / 2, wide: w, kind: kind, map: true, bare: !!road.guess };
                if (!seen) added++;
                out.push(lane); edge = lane.y + dir * lane.wide / 2;
            };
            for (let k = 0; k < s[1]; k++) put('same');
            if (dir === this.side) {
                // between the two directions, unless the camera reports the lane against right beside the car's side
                if (only || !(have[i] && have[i].kind === 'oncoming')) for (let k = 0; k < said.middle; k++) put('middle', false);
                for (let k = 0; k < road.against; k++) put('oncoming');
            }
            // a hard shoulder the camera reports beyond the last lane stays: the map says nothing of shoulders
            if (!only && have[i] && have[i].kind === 'shoulder') out.push(have[i]);
        });
        // `doubt`: what the camera sees otherwise while the map still stands; `unsure`: and the car is not sure of it, so the map stays
        // `only`: the map only (a setting): the camera's word is named, and never used
        this.laidOut = Object.assign(said, { used: true, n: n, car: c, how: how, added: only ? out.length : added, blind: !found, doubt: clash, unsure: !only && !!clash && !sure, only: only });
        return out;
    }
    _lanes(m, now, dt, cold) {
        const camera = measureLanes(m, this.usual), f = blend(dt, TIME.lane), taken = [];
        this._against(camera);
        this.rowUsed = null; this.rowWhy = '';
        // the downloaded map's lanes first; the camera's where there is no map, or where it has contradicted the map
        // (with the map only: the map's lanes, or no road at all, and nothing is added to them from the car's own data)
        const only = this.only, laid = this._laid(camera, m, dt), seen = laid || (only ? [] : camera), row = m.nav && m.nav.row;
        if (!laid) { if (!only) this._guided(seen, m).forEach(z => seen.push(z)); }
        else if (row && row.lanes.length) {
            // a lane row gives the map's lanes its arrows where it has a lane for each of them; it adds no lane to them
            const o = this.laidOut;
            if (row.lanes.length === o.n) this.rowUsed = { car: o.car, how: o.how, added: 0, endsLeft: !row.moreLeft, endsRight: !row.moreRight, lanes: row.lanes };
            else this.rowWhy = 'the row has ' + row.lanes.length + (row.lanes.length === 1 ? ' lane' : ' lanes') + ', the map ' + o.n + ' here: the row is for the road further on';
        }
        if (only) this.mapWhy = '';
        else {
            this._divider(seen, m).forEach(z => seen.push(z));
            this._guessed(seen).forEach(g => seen.push(g));
        }
        seen.forEach(z => {
            let best = null, off = LANE.match;
            this.lanes.forEach((l, i) => { const d = Math.abs(l.y - z.y); if (!taken[i] && d < off) { best = i; off = d; } });
            if (best === null) { this.lanes.push({ y: z.y, wide: z.wide, kind: z.kind, guess: !!z.guess, map: !!z.map, bare: !!z.bare, to: z.to, alpha: cold ? 1 : 0, seen: now, born: now }); taken[this.lanes.length - 1] = true; return; }
            const l = this.lanes[best];
            taken[best] = true;
            l.y += (z.y - l.y) * f; l.wide += (z.wide - l.wide) * f; l.kind = z.kind; l.guess = !!z.guess; l.map = !!z.map; l.bare = !!z.bare; l.to = z.to; l.seen = now;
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
        this.lanes.filter(l => !l.guess).forEach(l => [1, -1].forEach(d => raw.push({ y: l.y + d * l.wide / 2, alpha: l.alpha, kind: l.kind, to: typeof l.to === 'number' ? l.to : Infinity, bare: !!l.bare })));
        raw.sort((a, b) => b.y - a.y);
        const edges = [];
        raw.forEach(e => {
            const last = edges[edges.length - 1];
            if (last && Math.abs(last.y - e.y) < 0.7) { last.y = (last.y * last.n + e.y) / (last.n + 1); last.n++; last.alpha = Math.max(last.alpha, e.alpha); last.to = Math.max(last.to, e.to); last.centre = last.centre || last.kind !== e.kind; last.mid = last.mid || e.kind === 'middle'; last.bare = last.bare && e.bare; }
            else edges.push({ y: e.y, alpha: e.alpha, n: 1, to: e.to, kind: e.kind, centre: false, mid: e.kind === 'middle', bare: e.bare });
        });
        const lines = m.lanes || [], warned = m.warned || [], memory = [], only = this.only;
        // With the map only, how a line looks is not the camera's word either. The map has no paint, so each line is the one
        // a road of this kind usually has: solid at the road's two edges, dashed between two lanes the same way, solid
        // between the two directions. Where the car counts in miles and drives on the right (the United States), the line
        // between the directions is a double yellow one, and so are the lines of a lane between them and a one-way road's left edge.
        const us = m.unit === 'mph' && this.side > 0, oneway = !!(this.laidOut && this.laidOut.oneway);
        const ruled = (e, outer, first) => (e.bare ? [outer ? 'ROAD_EDGE' : 'NONE', 'WHITE'] : outer ? ['SOLID', us && first && oneway ? 'YELLOW' : 'WHITE']
            : e.centre ? [us && !e.mid ? 'DOUBLE_LINE_UNCROSSABLE' : 'SOLID', us ? 'YELLOW' : 'WHITE'] : ['DASHED', 'WHITE']);
        edges.forEach((e, i) => {
            const line = lines.filter(l => Math.abs(l.y0 - e.y) < 0.9).sort((a, b) => Math.abs(a.y0 - e.y) - Math.abs(b.y0 - e.y))[0] || null;
            // without a camera line: the road's edges and the line between the two directions are solid, the others dashed.
            // Between lanes that stand for a road the map gives no lane count for, no line is painted (NONE), and the
            // road's edge is its edge, not a painted line
            const outer = i === 0 || i === edges.length - 1, usual = e.bare ? (outer ? 'ROAD_EDGE' : 'NONE') : outer || e.centre ? 'SOLID' : 'DASHED';
            const rule = only ? ruled(e, outer, i === 0) : null;
            const seenType = rule ? rule[0] : line && line.type && line.type !== 'UNKNOWN' ? line.type : usual, seenColour = rule ? rule[1] : line && line.colour === 'YELLOW' ? 'YELLOW' : 'WHITE';
            const old = only ? null : this.edges.filter(o => Math.abs(o.y - e.y) < 0.8).sort((a, b) => Math.abs(a.y - e.y) - Math.abs(b.y - e.y))[0];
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
            len: o.len || 0, wid: o.wid || 0, hgt: o.hgt || 0, tube: o.lane === null || bmw.egoLane === null ? '' : o.lane === bmw.egoLane ? 'OBJECT_IN_EGO_LANE' : 'OBJECT_IN_ANOTHER_LANE',
            state: o.speed === null ? '' : Math.abs(o.speed) > 0.5 ? 'moving' : 'stopped', oncoming: back, crossing: false,
            speed: o.speed === null ? null : Math.abs(o.speed), brake: 0, flash: '', mark: o.mark, sure: null };
    }
    _follow(source, seen, now, dt, fresh, cold, nav, road, ego) {
        const tracks = this.tracks, met = {};
        if (fresh) seen.forEach(z => {
            if (typeof z.x !== 'number' || typeof z.y !== 'number' || !isFinite(z.x) || !isFinite(z.y)) return;
            const key = source + ':' + (z.id === null || z.id === undefined ? 'n' + Math.round(z.x / 4) + '/' + Math.round(z.y / 2) : z.id);
            if (met[key]) return;
            met[key] = true;
            // how far the camera sees to each side: it has reported a road user there
            if (source === 'camera' && z.x - KEEP.eye > 4) this.viewHalf = clamp(Math.atan2(Math.abs(z.y), z.x - KEEP.eye), this.viewHalf, KEEP.halfMost);
            let t = tracks[key];
            if (!t) {
                // a remembered road user that would stand here by now, with the same tag: it goes on as that one (KEEP)
                const old = source === 'camera' && road ? this._recall(z, road) : null;
                if (!old) { tracks[key] = this._born(key, source, z, now, cold); return; }
                t = this._found(old, key, z);
            }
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
            t.tube = z.tube || ''; t.mark = z.mark || ''; t.sure = z.sure === undefined ? null : z.sure; t.predicted = !!z.predicted;
            if (z.speed !== null && z.speed !== undefined) t.speed = t.speed === null ? z.speed : t.speed + (z.speed - t.speed) * blend(dt, 0.4);
            t.seen = now; t.hits++; t.misses = 0;
        });
        Object.keys(tracks).forEach(key => {
            const t = tracks[key];
            if (t.source !== source) return;
            // one found again is drawn where it was remembered and slides to where it is seen
            if (t.ox || t.oy) { const f = blend(dt, KEEP.slide); t.ox = Math.abs(t.ox) < 0.03 ? 0 : t.ox - t.ox * f; t.oy = Math.abs(t.oy) < 0.03 ? 0 : t.oy - t.oy * f; }
            if (t.held) { this._keep(t, now, dt, road, ego); return; }
            if (!met[key]) {   // not in this frame: it moves on at the speed it had, more slowly as time passes
                t.x += t.vx * dt; t.y += t.vy * dt * 0.5;
                const slow = blend(dt, 1.5); t.vx -= t.vx * slow; t.vy -= t.vy * blend(dt, 0.4);
                // the camera has sent its list without it: one followed long enough is remembered from here on (KEEP)
                if (fresh && source === 'camera' && road && ++t.misses >= KEEP.miss && this._worth(t, now)) { this._hold(t, key, now, dt, road, ego); return; }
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
            pair: '', want: '', votes: 0, apart: 0, covered: 0, lane: null,
            // KEEP: the frames of the camera's list without it, since when it is remembered and why the camera may not see it, how unsure its
            // place is, its speed against the car's and the car's own speed when it was lost, its place across the road, how often it was found
            // again, and how far it is still drawn from where it is seen. `tag`: a number of its own that it keeps through all of that
            misses: 0, held: 0, why: '', clearFor: 0, sigma: 0, gone: false, rel: 0, ego0: null, flat: 0, found: 0, ox: 0, oy: 0,
            tag: source === 'camera' ? ++this.tags : 0, predicted: !!z.predicted };
    }
    // Whether a road user the camera has stopped reporting is worth remembering: shown, followed for a while, and not one whose way nobody knows.
    _worth(t, now) {
        return t.shown && t.alpha > 0.5 && !t.crossing && t.seen - t.first >= KEEP.least && t.hits >= KEEP.hits && (t.sure === null || t.sure >= KEEP.sure);
    }
    // From here on it is remembered. It leaves the camera's number, which the camera will give to another road user.
    _hold(t, key, now, dt, road, ego) {
        delete this.tracks[key];
        t.key = 'camera:~' + (++this.serial); this.tracks[t.key] = t; this.heldAll++;
        t.held = t.seen; t.rel = t.vx; t.ego0 = typeof ego === 'number' ? ego : null; t.flat = t.y - pathAt(road, t.x);
        t.why = ''; t.sigma = KEEP.start; t.gone = false; t.pair = '';
        t.clearFor = now - t.seen;   // where the camera should see it, the time counts from when it last did, as it always has
        t.brake = 0; t.flash = ''; t.mark = '';   // its lamps and BMW's highlight are not remembered
        this._keep(t, now, 0, road, ego);
    }
    // A remembered road user, one frame on: where it probably is, why the camera may not see it, and whether it is given up.
    _keep(t, now, dt, road, ego) {
        // against the car it moves as it did when it was lost; where the car's own speed is known, a change of that counts
        const rel = t.rel - (typeof ego === 'number' && t.ego0 !== null ? ego - t.ego0 : 0);
        t.x += rel * dt; t.dist += rel * dt; t.vx = rel; t.vy = 0;
        t.y = pathAt(road, t.x) + t.flat;
        t.yaw = Math.atan(slopeAt(road, t.x)) + (t.oncoming ? Math.PI : 0);
        t.sigma = KEEP.start + (KEEP.grow + KEEP.growSpeed * Math.abs(rel)) * (now - t.held) / 1000;
        const dx = t.x - KEEP.eye, range = Math.sqrt(dx * dx + t.y * t.y);
        t.why = t.x > KEEP.far ? 'far' : dx < 1 || Math.atan2(Math.abs(t.y), dx) > this.viewHalf - KEEP.margin ? 'view' : this._hidden(t, range) ? 'hidden' : 'clear';
        t.clearFor = t.why === 'clear' ? t.clearFor + dt * 1000 : Math.max(0, t.clearFor - dt * 500);
        const most = isPerson(t.kind) ? KEEP.person : t.why === 'hidden' ? KEEP.hidden : KEEP.beside;
        if (t.why === 'far' || t.clearFor >= KEEP.clear || now - t.held > most || t.sigma > KEEP.most || t.x < KEEP.behind) t.gone = true;
        t.alpha = clamp(t.alpha + (t.gone ? -1 : 1) * dt * 1000 / (t.gone ? TIME.fade : TIME.appear), 0, 1);
        if (t.gone && t.alpha <= 0) delete this.tracks[t.key];
    }
    // Whether a road user the camera reports stands between the camera and this place, and hides it.
    _hidden(t, range) {
        const tracks = this.tracks, at = Math.atan2(t.y, t.x - KEEP.eye);
        return Object.keys(tracks).some(k => {
            const o = tracks[k];
            if (o === t || o.source !== 'camera' || o.held || !o.shown) return false;
            const ox = o.x - KEEP.eye, near = Math.sqrt(ox * ox + o.y * o.y);
            if (ox < 1 || near > range - 2) return false;
            const b = Math.atan2(o.y, ox), half = Math.atan((o.wid / 2 * Math.cos(b) + o.len / 2 * Math.abs(Math.sin(b))) / near);
            // behind the nearer one, and not so much taller that the camera sees it over that one's roof
            return Math.abs(at - b) < half + 0.01 && t.hgt - 0.4 < KEEP.eyeUp + (o.hgt - KEEP.eyeUp) * range / near;
        });
    }
    // The remembered road user that a newly reported one is, or null: of those that would stand where it appears and
    // carry the same tag, the one that fits best.
    _recall(z, road) {
        const tracks = this.tracks, person = isPerson(z.kind), flat = z.y - pathAt(road, z.x);
        let best = null, least = Infinity;
        Object.keys(tracks).forEach(k => {
            const t = tracks[k];
            if (t.source !== 'camera' || !t.held || t.gone) return;
            if (isPerson(t.kind) !== person || (person && t.kind !== z.kind) || (z.kind === 'bike') !== (t.kind === 'bike') || !!z.oncoming !== t.oncoming) return;
            const along = KEEP.along + 2 * t.sigma, across = Math.min(KEEP.acrossMost, KEEP.across + 0.3 * t.sigma);
            const dx = Math.abs(z.x - t.x), dy = Math.abs(flat - t.flat);
            if (dx > along || dy > across) return;
            if ((z.wid > 0 && Math.abs(z.wid - t.wid) > KEEP.wide) || (z.hgt > 0 && Math.abs(z.hgt - t.hgt) > KEEP.tall)) return;
            // the camera's own number, where it gives the same one again, speaks for it; another kind of vehicle against it
            const score = dx / along + dy / across + (z.kind === t.kind ? 0 : 0.4) - (z.id !== null && z.id !== undefined && z.id === t.id ? 0.3 : 0);
            if (score < least) { least = score; best = t; }
        });
        return best;
    }
    // A remembered road user is reported again: it goes on under the camera's new number, drawn where it was
    // remembered, from where it slides to where it is seen.
    _found(t, key, z) {
        delete this.tracks[t.key];
        t.ox = clamp(t.ox + t.x - z.x, -12, 12); t.oy = clamp(t.oy + t.y - z.y, -3.5, 3.5);
        t.key = key; t.id = z.id; t.x = z.x; t.y = z.y; t.dist = typeof z.dist === 'number' ? z.dist : z.x;
        t.held = 0; t.why = ''; t.clearFor = 0; t.sigma = 0; t.misses = 0; t.gone = false; t.jumps = 0; t.found++; this.foundAll++;
        this.tracks[key] = t;
        return t;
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
    // two have fitted twice running (PAIR, above) and kept until they have clearly not fitted for a
    // while. Where several fit, the best fit is paired first.
    _pair(road) {
        const tracks = this.tracks, keys = Object.keys(tracks), cameras = keys.filter(k => tracks[k].source === 'camera' && !tracks[k].held);
        const flat = t => t.y - pathAt(road, t.x);   // sideways from the road's line, so that a bend does not pull a pair apart
        const fits = (c, s, across, along, squeeze) => Math.abs(flat(c) - flat(s)) <= across && s.x <= c.x + along &&
            c.x <= s.x + along + Math.max(0, s.x - PAIR.near) * (1 / squeeze - 1);
        const taken = {}, open = [];
        keys.forEach(k => { const t = tracks[k]; if (t.source === 'scene' && t.pair && tracks[t.pair]) taken[t.pair] = true; });
        keys.filter(k => tracks[k].source === 'scene').forEach(k => {
            const s = tracks[k];
            if (s.pair) {
                const c = tracks[s.pair];
                if (!c) { s.pair = ''; s.apart = 0; }
                else if (fits(c, s, PAIR.keepAcross, PAIR.keepAlong, PAIR.keepSqueeze)) s.apart = 0;
                else if (++s.apart > PAIR.lost) { delete taken[s.pair]; s.pair = ''; s.apart = 0; }
            }
            if (!s.pair) open.push(k);
        });
        // every way one of BMW's could be one of the camera's, the best fit first
        const options = [];
        open.forEach(k => cameras.forEach(ck => {
            const s = tracks[k], c = tracks[ck];
            if (!taken[ck] && fits(c, s, PAIR.across, PAIR.along, PAIR.squeeze)) options.push({ s: k, c: ck, d: Math.abs(c.x - s.x) + Math.abs(flat(c) - flat(s)) });
        }));
        options.sort((p, q) => p.d - q.d);
        const got = {}, used = {};
        options.forEach(o => { if (got[o.s] === undefined && !used[o.c]) { got[o.s] = o.c; used[o.c] = true; } });
        open.forEach(k => {
            const s = tracks[k], best = got[k] || '';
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
        const flat = t => t.y - pathAt(road, t.x), seen = keys.map(k => tracks[k]).filter(t => t.source === 'camera' && t.shown && !t.held);
        const mine = this.lanes.filter(l => !l.guess && Math.abs(l.y) < l.wide / 2)[0], half = mine ? mine.wide / 2 : this.usual / 2;   // half the own lane's width
        const out = [], alive = this.cameraSeen > 0 && now - this.cameraSeen < PAIR.quiet, middle = 0.6 - this.car.len / 2;
        if (seen.some(c => c.x > middle && Math.abs(flat(c)) < half)) this.ownSeen = now;
        const ownEmpty = now - this.ownSeen > PAIR.ownQuiet;
        let twins = 0, alone = 0, left = 0;
        keys.forEach(k => {
            const t = tracks[k];
            if (t.source === 'scene' && t.pair && tracks[t.pair]) { twins++; return; }   // its camera twin is drawn instead
            const x = t.x + t.ox, at = t.y + t.oy, dist = t.dist;
            if (t.source === 'scene') {
                // ahead of the car the camera's list is the only one drawn while it is alive: one of BMW's there is a
                // second picture of a vehicle the camera has, or one the camera would have seen
                const ownAhead = Math.abs(flat(t)) < half && t.x > middle;
                if (alive && (ownAhead ? !ownEmpty : t.x > PAIR.beside)) { left++; return; }
                alone++;
            }
            if (t.alpha <= 0) return;
            const twin = partner[k] || null, kind = t.kind, person = isPerson(kind);
            let y = at, yaw = t.yaw;
            const along = Math.atan(slopeAt(road, x)) + (t.oncoming ? Math.PI : 0);
            // the lane it is in: the one it was in while it stays near it, else the nearest
            const centre = l => l.y + pathAt(road, x);
            let lane = t.lane && this.lanes.indexOf(t.lane) >= 0 && Math.abs(at - centre(t.lane)) < t.lane.wide / 2 + 0.8 ? t.lane : null;
            if (!lane) lane = this.lanes.filter(l => l.kind !== 'median' && Math.abs(at - centre(l)) < l.wide / 2 + 0.3).sort((p, q) => Math.abs(at - centre(p)) - Math.abs(at - centre(q)))[0] || null;
            t.lane = lane;
            const turned = Math.abs(wrap(t.yaw - along));
            // the car's own word that it is in another lane than the car's: it is then not drawn into the own lane
            const tube = t.tube || (twin ? twin.tube : ''), elsewhere = !!lane && Math.abs(lane.y) < lane.wide / 2 && /NEXT|ANOTHER/.test(tube);
            if (lane && !person && !t.crossing && turned < 0.6) {
                // kept inside its lane unless it is moving across, and pointing along the lane
                const moving = Math.abs(t.vy) > 0.8 || (t.flash === 'left' || t.flash === 'right');
                if (!moving && !lane.guess && !lane.map && !elsewhere) { const off = at - centre(lane), room = Math.max(0.15, (lane.wide - t.wid) / 2 - 0.1); y = centre(lane) + room * Math.tanh(off / room); }
                const d = wrap(t.yaw - along);
                yaw = along + (Math.abs(d) <= 0.1 ? 0 : d - (d > 0 ? 0.1 : -0.1));
            } else if (!person && !t.crossing && turned < 0.12) yaw = along;
            out.push({ key: k, id: t.id, source: t.source, kind: kind, label: t.label, x: x, y: y, yaw: yaw, len: t.len, wid: t.wid, hgt: t.hgt,
                dist: dist, speed: t.speed !== null ? t.speed : twin ? twin.speed : null, state: t.state, oncoming: t.oncoming, crossing: t.crossing,
                brake: t.brake, flash: t.flash, tube: tube, mark: t.mark || (twin ? twin.mark : ''),
                alpha: t.alpha, age: now - t.first, lane: lane ? this.lanes.indexOf(lane) : -1, track: t,
                // remembered (KEEP): for how long, why the camera may not see it, and how sure its place still is, 1 to 0.
                // `tag`: its own number, the same before and after; `found`: how often it was found again
                held: t.held ? Math.max(1, now - t.held) : 0, why: t.held ? t.why : '', sure: t.held ? clamp(1 - (t.sigma - KEEP.start) / (KEEP.most - KEEP.start), 0, 1) : 1,
                tag: t.tag, found: t.found, predicted: !t.held && !!t.predicted });
        });
        // for the small print: how BMW's list was used
        this.twins = twins + alone + left ? twins + ' the camera has too, ' + alone + ' drawn from BMW alone, ' + left + ' ahead not drawn' : '';
        // what cannot be: a road user inside the own car, or two in one place (the camera's and the older one stay)
        const car = this.car, mid = 0.6 - car.len / 2;
        // ... and a remembered one gives way to any that is reported: where one of those stands, or nearly, that one is it
        const rank = u => (u.held ? 2 : u.source === 'camera' ? 0 : 1) * 1e9 - u.age;
        out.sort((a, b) => rank(a) - rank(b));
        out.forEach((u, i) => {
            let covered = Math.abs(u.x - mid) < (u.len + car.len) / 2 - 0.4 && Math.abs(u.y) < (u.wid + car.wid) / 2 - 0.3;
            for (let k = 0; k < i && !covered; k++) {
                const o = out[k], yields = u.held && !o.held;
                if (o.hidden) continue;
                covered = Math.abs(u.x - o.x) < (yields ? 0.5 : 0.4) * (u.len + o.len) + (yields ? 1 : 0) && Math.abs(u.y - o.y) < (yields ? 0.5 : 0.4) * (u.wid + o.wid);
                if (covered && yields) u.track.gone = true;
            }
            if (covered) u.track.covered = now;
            u.hidden = covered || (u.track.covered > 0 && now - u.track.covered < TIME.cover);
        });
        const drawn = out.filter(u => !u.hidden), kept = drawn.filter(u => u.held), count = why => kept.filter(u => u.why === why).length;
        // for the small print: what is drawn from memory and why, how often a road user was found again, and how far the camera is taken to see
        this.kept = this.heldAll ? 'remembered: ' + kept.length + (kept.length ? ' (' + count('hidden') + ' behind another, ' + count('view') + ' out of view, ' +
            (kept.length - count('hidden') - count('view')) + ' not seen)' : '') + ' | found again: ' + this.foundAll + ' of ' + this.heldAll + ', camera view ' +
            Math.round(this.viewHalf * 180 / Math.PI) + ' deg each side' : '';
        return drawn.map(u => { delete u.track; delete u.hidden; return u; });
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
module.exports = { Steady, pathAt, slopeAt, measureLanes, measureBend, TIME, GATE, PAIR, LANE, SHAPE, FARS, KEEP };
