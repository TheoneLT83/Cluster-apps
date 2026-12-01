// SPDX-License-Identifier: MIT
// Road Sight 0.8.0 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The drive view: the scene page as a calm picture of the road, drawn from what steady.js remembers
// instead of from one moment's messages. A plain road that fades into the distance, vehicles as
// shaped models in one colour, and only what matters right now on top: the speed limit, a traffic
// light, the road user ahead. Everything else is on the details view (scene.js), unchanged.
//
// The style is this app's own. Nothing here decodes a value: that is done in scene.js.
const { pathAt, slopeAt } = require('./road_steady.js');
const base = require('./road_scene.js');
const mesh = require('./road_mesh.js');

const W = 1600, H = 520, TOP = 30;   // the display covers the top 30 px
const FAR = 115, BEHIND = -13;       // metres of road drawn ahead of and behind the car's zero point
const FAR_MOST = 260, LANE_FADE = 30;   // with the map's line the road is drawn further; a lane from the map fades out over this length where it ends
// The viewpoint: behind and above the own car, looking down the road.
const CAM = { back: 21, up: 5.4, pitch: 0.24, focal: 1400, cx: 800, horizon: 44, near: 2.5 };
const COS = Math.cos(CAM.pitch), SIN = Math.sin(CAM.pitch), CY = CAM.horizon + CAM.focal * Math.tan(CAM.pitch);
const EGO_NOSE = 0.6;
const P = { top: '#05070a', haze: '#151b22', ground: '#0b0e12', road: '#1e242c', own: '#262d37', against: '#231a1d', shoulder: '#14181d', median: '#10151a',
    line: '#d9dfe6', yellow: '#e4b93d', kerb: '#7f8995', warn: '#ff4b3e', amber: '#ffb62a',
    body: '#8f98a3', person: '#cfd5dc', cargo: '#a9b1bb', under: '#090b0e', glass: '#1b222b', ego: '#e3e8ee', egoGlass: '#18202a',
    brake: '#ff3a2f', brakeOff: '#7c211d', head: '#fff1c9', blink: '#ffab1f', follow: '#35c49a', accent: '#4a93ff',
    text: '#eef2f6', dim: '#9ba5b1', faint: '#66707c', plate: '#0a0d11d0', shadow: '#00000048', lampOff: '#39424f', pole: '#5c6877' };
const LIGHT = [-0.64, 0.77];         // where the light comes from, seen from above: behind and to the left

function clamp(v, low, high) { return v < low ? low : v > high ? high : v; }
// A point in metres (ahead, left, up) to canvas pixels; null when it is behind the viewpoint.
function project(x, y, z) {
    const dx = x + CAM.back, dz = (z || 0) - CAM.up, depth = dx * COS - dz * SIN;
    if (!(depth >= CAM.near)) return null;
    return [CAM.cx - CAM.focal * y / depth, CY - CAM.focal * (dx * SIN + dz * COS) / depth, depth];
}
const mixes = {};
function part(hex, i) { return parseInt(hex.slice(i, i + 2), 16); }
function two(v) { const n = clamp(Math.round(v), 0, 255); return (n < 16 ? '0' : '') + n.toString(16); }
// From colour a (t = 0) to colour b (t = 1), in sixteen steps so that few colours are ever made.
function mix(a, b, t) {
    const q = Math.round(clamp(t, 0, 1) * 16);
    if (q <= 0) return a;
    if (q >= 16) return b;
    const key = a + b + q;
    if (!mixes[key]) { const k = q / 16; mixes[key] = '#' + two(part(a, 1) + (part(b, 1) - part(a, 1)) * k) + two(part(a, 3) + (part(b, 3) - part(a, 3)) * k) + two(part(a, 5) + (part(b, 5) - part(a, 5)) * k); }
    return mixes[key];
}
function shade(hex, k) { return k >= 1 ? mix(hex, '#ffffff', k - 1) : mix('#000000', hex, k); }
// How much of a thing at this distance is lost in the haze, 0 to 1. `sight` is how far the camera says it
// can see, when that is less than the road drawn: fog and heavy rain close the picture in.
// `depth` is how far the road is drawn: FAR as the camera sees it, further where the map's line carries it on.
let sight = FAR, depth = FAR;
function haze(x) { const from = Math.min(38, sight * 0.3), t = clamp((x - from) / (Math.min(depth - 5, sight) - from), 0, 1); return t * t * (3 - 2 * t) * 0.94; }
function quad(cv, p, colour) {
    let area = 0;
    for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4]; if (!a || !b) return; area += a[0] * b[1] - b[0] * a[1]; }
    if (!isFinite(area) || Math.abs(area) < 0.6) return;
    cv.quad(area < 0 ? [p[3], p[2], p[1], p[0]] : p, colour);
}
function label(cv, text, x, y, size, colour, opts) { return cv.text(String(text), x, y, size, colour, opts ? Object.assign({ literal: true }, opts) : { literal: true }); }
function width(cv, text, size, opts) {
    return typeof cv.textWidth === 'function' ? cv.textWidth(String(text), size, opts ? Object.assign({ literal: true }, opts) : { literal: true }) : String(text).length * size * 0.52;
}
function step(x) { return Math.max(2.5, (x + CAM.back) * 0.11); }

/* ---------- the road ---------- */
function drawSky(cv) {
    cv.gradientRect(0, 0, W, CAM.horizon, [[0, P.top], [1, P.haze]]);
    cv.gradientRect(0, CAM.horizon, W, 110, [[0, P.haze], [1, P.ground]]);
    cv.fillRect(0, CAM.horizon + 110, W, H - CAM.horizon - 110, P.ground);
}
// A strip of road surface between two sideways positions, each a function of the distance ahead, up to `end` metres.
function band(cv, ya, yb, colour, end) {
    const last = Math.min(depth, end || depth);
    let prev = null, x = BEHIND;
    for (let guard = 0; guard < 200; guard++) {
        const pa = project(x, ya(x), 0), pb = project(x, yb(x), 0), cur = pa && pb ? [pa, pb] : null;
        if (prev && cur) quad(cv, [prev[0], [cur[0][0], cur[0][1] - 1], [cur[1][0], cur[1][1] - 1], prev[1]], colour(x));
        prev = cur;
        if (x >= last) break;
        x = Math.min(x + step(x), last);
    }
}
// Where a lane from the map ends, in metres ahead (never so near that it would flicker at the car); 0: it runs on.
function endOf(l) { return typeof l.to === 'number' ? Math.max(l.to, 45) : 0; }
function drawLanes(cv, road) {
    road.lanes.forEach(l => {
        // a lane the car reports; one the map adds (a shade darker); a divider; or (darker, and without lines) road
        // that must be there because a vehicle drives on it
        const tone = l.kind === 'oncoming' ? P.against : l.kind === 'median' ? P.median : l.kind === 'shoulder' || l.guess ? P.shoulder : l.own ? P.own : P.road;
        const there = mix(P.ground, tone, l.alpha * (l.map ? 0.88 : 1)), end = endOf(l);
        band(cv, x => l.y + l.wide / 2 + pathAt(road, x), x => l.y - l.wide / 2 + pathAt(road, x),
            x => mix(end ? mix(there, P.ground, (x - (end - LANE_FADE)) / LANE_FADE) : there, P.haze, haze(x)), end);
        // a divider has a kerb on each side
        if (l.kind === 'median') [1, -1].forEach(d => solid(cv, road, l.y + d * l.wide / 2, mix(P.road, P.kerb, l.alpha * 0.8), end || depth));
    });
}
// One piece of a line on the road, 15 cm wide, from x1 to x2; a thin stroke where it is too far to have a width.
function piece(cv, road, y, x1, x2, colour) {
    const ya = y + pathAt(road, x1), yb = y + pathAt(road, x2), half = 0.085;
    const a = project(x1, ya + half, 0.01), b = project(x1, ya - half, 0.01), c = project(x2, yb - half, 0.01), d = project(x2, yb + half, 0.01);
    if (!a || !b || !c || !d) return;
    const tone = mix(colour, P.haze, haze((x1 + x2) / 2));
    if (Math.abs(a[0] - b[0]) < 1.7) cv.line((a[0] + b[0]) / 2, a[1], (c[0] + d[0]) / 2, c[1], 1.5, tone);
    else quad(cv, [a, b, c, d], tone);
}
// An unbroken line along the road at a sideways position, up to `last` metres ahead.
function solid(cv, road, y, tone, last) {
    let x = BEHIND;
    for (let guard = 0; guard < 200 && x < last; guard++) { const next = Math.min(x + step(x), last); piece(cv, road, y, x, next, tone); x = next; }
}
// The lines between the lanes. Dashes move towards the car as it drives.
function drawEdges(cv, road, travel) {
    road.edges.forEach(e => {
        const warn = e.state === 'near' ? P.amber : e.state ? P.warn : '', last = Math.min(depth, endOf(e) || depth);
        const tone = mix(P.road, warn || (e.colour === 'YELLOW' ? P.yellow : /EDGE|CURB/.test(e.type) ? P.kerb : P.line), e.alpha);
        (/DOUBLE|MULTIPLE/.test(e.type) ? [-0.13, 0.13] : [0]).forEach(shift => {
            if (e.type === 'DASHED' || e.type === 'DOTTED') {
                const period = e.type === 'DOTTED' ? 4 : 12, on = e.type === 'DOTTED' ? 1.2 : 4, slide = ((travel || 0) % period + period) % period;
                for (let d = Math.floor(BEHIND / period) * period - slide; d < last; d += period) {
                    const from = Math.max(d, BEHIND), to = Math.min(d + on, last);
                    if (to - from > 0.3) piece(cv, road, e.y + shift, from, to, tone);
                }
                return;
            }
            solid(cv, road, e.y + shift, tone, last);
        });
    });
}
// The navigation's arrows for the lanes ahead, painted on the road in front of the car as the head-up display
// shows them in its row: white in a lane to take, faint in the others. `guide` comes from the memory between
// frames: one entry for each lane of the navigation's row that is drawn.
const TURN_ANGLE = { STRAIGHT_ON: 0, SLIGHT_LEFT: 0.8, LEFT: 1.57, HARD_LEFT: 2.3, UTURN_LEFT: 2.85, SLIGHT_RIGHT: -0.8, RIGHT: -1.57, HARD_RIGHT: -2.3, UTURN_RIGHT: -2.85 };
function drawGuide(cv, road, guide) {
    // An arrow is laid out flat, one unit a metre across the lane, and stretched along the road: seen from behind the
    // car a road is much foreshortened, which is why painted arrows are long.
    const x0 = 9.5, long = 2.9;
    (guide || []).forEach(g => {
        const dirs = g.take.map(d => [d, g.on]).concat(g.other.map(d => [d, false])).filter(d => TURN_ANGLE[d[0]] !== undefined);
        if (!dirs.length) return;
        const at = (u, v) => project(x0 + u * long, g.y + pathAt(road, x0 + u * long) + v, 0.02);
        const tone = lit => mix(mix(P.road, P.line, g.alpha * (lit ? 0.95 : 0.3)), P.haze, haze(x0 + 3));
        const strip = (u1, v1, u2, v2, half, colour) => {
            const du = u2 - u1, dv = v2 - v1, n = Math.sqrt(du * du + dv * dv) || 1, ou = -dv / n * half, ov = du / n * half;
            quad(cv, [at(u1 + ou, v1 + ov), at(u1 - ou, v1 - ov), at(u2 - ou, v2 - ov), at(u2 + ou, v2 + ov)], colour);
        };
        const ahead = dirs.some(d => TURN_ANGLE[d[0]] === 0), fork = 0.95, top = ahead ? 1.3 : fork + 0.12;
        strip(0, 0, top, 0, 0.14, tone(dirs.some(d => d[1])));
        // the faint ones first, so that the arrow to follow lies on top
        dirs.sort((p, q) => (p[1] ? 1 : 0) - (q[1] ? 1 : 0)).forEach(d => {
            const turn = TURN_ANGLE[d[0]], c = Math.cos(turn), sn = Math.sin(turn), colour = tone(d[1]);
            const u = turn === 0 ? top : fork + 0.5 * c, v = turn === 0 ? 0 : 0.5 * sn, head = turn === 0 ? 0.8 : 0.72, wide = 0.44;
            if (turn !== 0) strip(fork, 0, u, v, 0.14, colour);
            quad(cv, [at(u + head * c, v + head * sn), at(u - sn * wide, v + c * wide), at(u - 0.1 * c, v - 0.1 * sn), at(u + sn * wide, v - c * wide)], colour);
        });
    });
}
// Arrows on the road towards the lane the car is moving into.
function drawChange(cv, road, change, now) {
    if (!change || !change.shown) return;
    // three arrowheads side by side, pointing into the lane the car is moving to, lit one after the other
    const d = change.dir === 'left' ? 1 : -1, lit = Math.floor((now || 0) / 280) % 3, x = 11;
    [0, 1, 2].forEach(i => {
        const y = d * (0.35 + i * 1.05) + pathAt(road, x), at = (ax, ay) => project(x + ax, y + d * ay, 0.02);
        const tone = mix(P.road, P.accent, i === lit ? 1 : 0.5);
        quad(cv, [at(0, 0.8), at(1.5, 0), at(1.5, -0.42), at(0, 0.38)], tone);
        quad(cv, [at(0, 0.8), at(-1.5, 0), at(-1.5, -0.42), at(0, 0.38)], tone);
    });
}

/* ---------- vehicles ---------- */
// A footprint with cut corners, counter-clockwise seen from above: from the front left along the
// left side to the rear, across, and back along the right side.
function ring(front, rear, half, cut) {
    const c = Math.min(cut, half * 0.6, (front - rear) * 0.3);
    return [[front - c, half], [rear + c, half], [rear, half - c], [rear, -half + c], [rear + c, -half], [front - c, -half], [front, -half + c], [front, half - c]];
}
// A slab between a footprint at height z0 and one at z1 (a smaller one on top makes sloped sides).
// Sides turned away from the viewpoint are left out; `top` null leaves the lid out.
function slab(cv, o, low, high, z0, z1, side, top, tint) {
    const cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), n = low.length;
    const world = p => [o.x + p[0] * cos - p[1] * sin, o.y + p[0] * sin + p[1] * cos];
    const wl = low.map(world), pl = wl.map(p => project(p[0], p[1], z0)), ph = high.map(world).map(p => project(p[0], p[1], z1));
    if (pl.some(p => !p) || ph.some(p => !p)) return;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, nx = wl[j][1] - wl[i][1], ny = -(wl[j][0] - wl[i][0]);   // this side's outward direction
        if (nx * (-CAM.back - (wl[i][0] + wl[j][0]) / 2) + ny * (0 - (wl[i][1] + wl[j][1]) / 2) <= 0) continue;
        const lit = 0.6 + 0.24 * (nx * LIGHT[0] + ny * LIGHT[1]) / (Math.sqrt(nx * nx + ny * ny) || 1);
        quad(cv, [pl[i], pl[j], ph[j], ph[i]], tint(shade(side, Math.round(lit * 16) / 16)));
    }
    if (top) for (let i = 1; i + 2 <= n - 1; i += 2) quad(cv, [ph[0], ph[i], ph[i + 1], ph[i + 2]], tint(top));
}
// A flat patch on a vehicle's front or rear: at `x` along it, from ya to yb across, z0 to z1 up.
function patch(cv, o, x, ya, yb, z0, z1, colour) {
    const cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), at = (y, z) => project(o.x + x * cos - y * sin, o.y + x * sin + y * cos, z);
    quad(cv, [at(ya, z0), at(yb, z0), at(yb, z1), at(ya, z1)], colour);
}
// Whether the front (+1) or the rear (-1) of a vehicle is turned towards the viewpoint.
function faces(o, end) {
    const fx = o.x + end * o.len / 2 * Math.cos(o.yaw), fy = o.y + end * o.len / 2 * Math.sin(o.yaw);
    return end * (Math.cos(o.yaw) * (-CAM.back - fx) + Math.sin(o.yaw) * (0 - fy)) > 0;
}
// Head lamps or tail lamps, a pair, with the turn signal taking over its side while it is lit.
function lamps(cv, o, x, end, inner, outer, z0, z1, now, tint) {
    if (!faces(o, end)) return;
    const blink = Math.floor((now || 0) / 350) % 2 === 0, base0 = end < 0 ? (o.brake ? P.brake : P.brakeOff) : P.head;
    [[1, 'left'], [-1, 'right']].forEach(s => {
        const lit = blink && (o.flash === s[1] || o.flash === 'both');
        patch(cv, o, x, s[0] * inner, s[0] * outer, z0, z1, lit ? P.blink : tint(base0));
    });
}
function head(cv, o, lx, z, r, colour) {
    const p = project(o.x + lx * Math.cos(o.yaw), o.y + lx * Math.sin(o.yaw), z);
    if (p) cv.circle(p[0], p[1], Math.max(1.5, CAM.focal * r / p[2]), colour);
}
function shadow(cv, o, grow) {
    const cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), hl = o.len / 2 + grow, hw = o.wid / 2 + grow;
    const at = (lx, ly) => project(o.x + lx * cos - ly * sin + 0.1, o.y + lx * sin + ly * cos - 0.12, 0.005);
    quad(cv, [at(hl, hw), at(hl, -hw), at(-hl, -hw), at(-hl, hw)], P.shadow);
}
// One road user as a shaped model. `paint` is its body colour, `tint` what the haze and its
// fading in or out do to any of its colours, `plain` a simpler shape for one far away.
function model(cv, o, paint, glass, tint, now, plain) {
    const L = o.len, Wd = o.wid, Hh = o.hgt, hl = L / 2, hw = Wd / 2, kind = o.kind;
    if (kind === 'pedestrian') {
        slab(cv, o, ring(0.13, -0.13, 0.17, 0.05), ring(0.13, -0.13, 0.17, 0.05), 0, 0.86, shade(paint, 0.62), null, tint);
        slab(cv, o, ring(0.16, -0.16, 0.25, 0.07), ring(0.14, -0.14, 0.22, 0.07), 0.86, Math.max(1.2, Hh - 0.28), paint, paint, tint);
        head(cv, o, 0, Math.max(1.36, Hh - 0.12), 0.125, tint(paint));
        return;
    }
    if (kind === 'bike' || kind === 'cyclist') {
        const thin = kind === 'cyclist' ? 0.1 : 0.19;
        slab(cv, o, ring(hl, -hl, thin, 0.06), ring(hl - 0.15, -hl + 0.1, thin, 0.06), 0.05, 0.82, shade(paint, 0.55), shade(paint, 0.7), tint);
        slab(cv, o, ring(0.12, -0.4, 0.25, 0.08), ring(0.18, -0.26, 0.22, 0.08), 0.82, 1.42, P.person, P.person, tint);
        head(cv, o, 0.06, 1.58, 0.13, tint(P.person));
        if (kind === 'bike') lamps(cv, o, -hl - 0.01, -1, 0.02, 0.1, 0.72, 0.84, now, tint);
        return;
    }
    const cut = plain ? 0.12 : 0.3;
    if (kind === 'truck') {
        const cab = Math.min(2.4, L * 0.3), deck = Math.min(1, Hh * 0.3), cabTop = Math.min(Hh * 0.86, 3.1);
        slab(cv, o, ring(hl - 0.1, -hl + 0.1, hw - 0.1, 0.1), ring(hl - 0.1, -hl + 0.1, hw - 0.1, 0.1), 0, deck, P.under, null, tint);
        slab(cv, o, ring(hl - cab - 0.25, -hl, hw, 0.08), ring(hl - cab - 0.25, -hl, hw, 0.08), deck, Hh, P.cargo, shade(P.cargo, 1.06), tint);
        slab(cv, o, ring(hl, hl - cab, hw - 0.04, 0.22), ring(hl - 0.3, hl - cab, hw - 0.1, 0.2), deck * 0.5, cabTop, paint, shade(paint, 0.9), tint);
        if (faces(o, 1)) patch(cv, o, hl - 0.12, -hw + 0.22, hw - 0.22, cabTop * 0.55, cabTop * 0.9, tint(glass));
        lamps(cv, o, -hl - 0.02, -1, hw - 0.55, hw - 0.12, deck - 0.05, deck + 0.2, now, tint);
        lamps(cv, o, hl + 0.02, 1, hw - 0.55, hw - 0.15, deck * 0.6, deck * 0.6 + 0.22, now, tint);
        return;
    }
    if (kind === 'bus') {
        const sill = Hh * 0.42, roof = Hh * 0.8, big = ring(hl, -hl, hw, 0.25), in1 = ring(hl - 0.04, -hl + 0.04, hw - 0.04, 0.25);
        slab(cv, o, ring(hl - 0.2, -hl + 0.2, hw - 0.08, 0.1), ring(hl - 0.2, -hl + 0.2, hw - 0.08, 0.1), 0, 0.32, P.under, null, tint);
        slab(cv, o, big, big, 0.32, sill, paint, null, tint);
        slab(cv, o, in1, in1, sill, roof, glass, null, tint);
        slab(cv, o, big, big, roof, Hh, paint, shade(paint, 0.92), tint);
        lamps(cv, o, -hl - 0.02, -1, hw - 0.6, hw - 0.15, 0.45, 0.72, now, tint);
        lamps(cv, o, hl + 0.02, 1, hw - 0.6, hw - 0.15, 0.45, 0.68, now, tint);
        return;
    }
    if (kind === 'van') {
        const belt = Hh * 0.5;
        slab(cv, o, ring(hl - 0.15, -hl + 0.15, hw - 0.07, 0.15), ring(hl - 0.15, -hl + 0.15, hw - 0.07, 0.15), 0, 0.26, P.under, null, tint);
        slab(cv, o, ring(hl, -hl, hw, cut), ring(hl - 0.04, -hl + 0.02, hw - 0.03, cut), 0.26, belt, paint, shade(paint, 0.95), tint);
        slab(cv, o, ring(hl - 0.5, -hl + 0.02, hw - 0.05, 0.2), ring(hl - 1.25, -hl + 0.08, hw - 0.16, 0.2), belt, Hh, paint, shade(paint, 0.9), tint);
        lamps(cv, o, -hl - 0.02, -1, hw - 0.36, hw - 0.1, belt - 0.15, belt + 0.45, now, tint);
        lamps(cv, o, hl + 0.02, 1, hw - 0.6, hw - 0.2, belt - 0.38, belt - 0.2, now, tint);
        return;
    }
    // a car (and anything not known better): a low body, a cabin of glass set back on it
    const belt = clamp(Hh * 0.56, 0.68, 1.02), simple = kind !== 'car';
    if (!plain) slab(cv, o, ring(hl - 0.15, -hl + 0.15, hw - 0.07, 0.2), ring(hl - 0.15, -hl + 0.15, hw - 0.07, 0.2), 0, 0.24, P.under, null, tint);
    slab(cv, o, ring(hl, -hl, hw, cut), ring(hl - 0.06, -hl + 0.05, hw - 0.05, cut), plain ? 0.1 : 0.24, belt, paint, shade(paint, 0.97), tint);
    if (!simple) slab(cv, o, ring(L * 0.17, -L * 0.37, hw - 0.1, 0.18), ring(L * 0.02, -L * 0.25, hw - 0.3, 0.16), belt, Math.max(belt + 0.3, Hh), glass, shade(paint, 0.86), tint);
    lamps(cv, o, -hl - 0.02, -1, Wd * 0.17, hw - 0.3, belt - 0.3, belt - 0.11, now, tint);
    if (o.brake === 2 && !simple && faces(o, -1)) patch(cv, o, -L * 0.37 - 0.03, -Wd * 0.2, Wd * 0.2, belt + 0.06, belt + 0.14, P.brake);
    lamps(cv, o, hl + 0.02, 1, Wd * 0.2, hw - 0.3, belt - 0.34, belt - 0.18, now, tint);
}
// [red, green, blue] of a '#rrggbb' colour.
function rgb(hex) { return [part(hex, 1), part(hex, 3), part(hex, 5)]; }
const RGB = { body: rgb('#a9b1bc'), away: rgb('#8a929d'), person: rgb('#cfd5dc'), glass: rgb('#1a222c'), ego: rgb('#eceff3'), egoGlass: rgb('#161d26'),
    warn: rgb('#d9695e'), road: rgb(P.road), haze: rgb(P.haze) };
const EYE = [-CAM.back, 0, CAM.up];
// What distance and fading in do to a model's colours: the colour they move to, and how far.
function fadeOf(there, far) {
    const keep = there * (1 - far), k = 1 - keep;
    if (k <= 0.001) return [0, 0, 0, 0];
    return [0, 1, 2].map(i => (RGB.road[i] * (1 - there) * (1 - far) + RGB.haze[i] * far) / k).concat([k]);
}
// One road user as a rounded model, lit smoothly: for the head unit's own renderer (see mesh.js).
function smoothUser(cv, u, now, following) {
    if (u.x < BEHIND + 1 || u.x > depth) return;
    const there = clamp(u.alpha, 0, 1), far = haze(u.x), mid = project(u.x, u.y, 0), side = project(u.x, u.y + u.wid, 0);
    if (!mid || !side) return;
    const mark = u.mark === 'WARNING' ? P.warn : u.mark === 'FOLLOWING' || (u.lead && following) ? P.follow : '';
    if (mark && there > 0.6) {
        const cos = Math.cos(u.yaw), sin = Math.sin(u.yaw), hl = u.len / 2 + 0.6, hw = u.wid / 2 + 0.45;
        const at = (lx, ly) => project(u.x + lx * cos - ly * sin, u.y + lx * sin + ly * cos, 0.012);
        quad(cv, [at(hl, hw), at(hl, -hw), at(-hl, -hw), at(-hl, hw)], mix(P.road, mark, 0.5 * (1 - far)));
    }
    if (there > 0.5 && far < 0.85) mesh.shadow(cv, u, project, 0.5 * there * (1 - far));
    const person = u.kind === 'pedestrian' || u.kind === 'cyclist', paint = u.mark === 'WARNING' ? RGB.warn : person ? RGB.person : u.oncoming ? RGB.away : RGB.body;
    const kind = u.kind === 'other' ? 'car' : u.kind, fine = Math.abs(mid[0] - side[0]) > 48;
    mesh.drawModel(cv, mesh.modelOf(kind, fine), u, project, EYE, mesh.paints(paint, RGB.glass, u, Math.floor((now || 0) / 350) % 2 === 0), fadeOf(there, far));
}
function smoothEgo(cv, car, change, now) {
    const o = { x: EGO_NOSE - car.len / 2, y: 0, yaw: 0, len: car.len, wid: car.wid, hgt: 1.46, brake: 0, flash: change && change.shown ? change.dir : '' };
    mesh.shadow(cv, o, project, 0.6);
    mesh.drawModel(cv, mesh.modelOf('car', true), o, project, EYE, mesh.paints(RGB.ego, RGB.egoGlass, o, Math.floor((now || 0) / 350) % 2 === 0), [0, 0, 0, 0]);
}
function drawUser(cv, u, now, following) {
    if (u.x < BEHIND + 1 || u.x > depth) return;
    const there = clamp(u.alpha, 0, 1), far = haze(u.x), tint = c => mix(mix(P.road, c, there), P.haze, far);
    const mid = project(u.x, u.y, 0);
    if (!mid) return;
    const person = u.kind === 'pedestrian' || u.kind === 'cyclist';
    // the one the cruise control follows, or one BMW warns about, stands on a patch of colour
    const mark = u.mark === 'WARNING' ? P.warn : u.mark === 'FOLLOWING' || (u.lead && following) ? P.follow : '';
    if (mark && there > 0.6) {
        const cos = Math.cos(u.yaw), sin = Math.sin(u.yaw), hl = u.len / 2 + 0.55, hw = u.wid / 2 + 0.4;
        const at = (lx, ly) => project(u.x + lx * cos - ly * sin, u.y + lx * sin + ly * cos, 0.012);
        quad(cv, [at(hl, hw), at(hl, -hw), at(-hl, -hw), at(-hl, hw)], mix(P.road, mark, 0.5 * (1 - far)));
    }
    if (there > 0.6 && far < 0.8) shadow(cv, u, 0.12);
    const paint = u.mark === 'WARNING' ? mix(P.body, P.warn, 0.45) : person ? P.person : u.oncoming ? shade(P.body, 0.82) : P.body;
    model(cv, u, paint, P.glass, tint, now, mid[2] > 62);
}
function drawEgo(cv, car, change, now) {
    const o = { x: EGO_NOSE - car.len / 2, y: 0, yaw: 0, len: car.len, wid: car.wid, hgt: 1.46, kind: 'car', brake: 0,
        flash: change && change.shown ? change.dir : '' };
    shadow(cv, o, 0.18);
    model(cv, o, P.ego, P.egoGlass, c => c, now, false);
}

/* ---------- what stands on top of the picture ---------- */
function pill(cv, text, x, y, size, colour) {
    const w = width(cv, text, size) + 18;
    cv.roundRect(x - w / 2, y - size - 3, w, size + 11, (size + 11) / 2, P.plate);
    label(cv, text, x, y, size, colour, { align: 'center' });
}
function wheel(cv, cx, cy, r, colour) {
    cv.circle(cx, cy, r, colour); cv.circle(cx, cy, r * 0.74, P.ground); cv.circle(cx, cy, r * 0.27, colour);
    const w = r * 0.2;
    cv.line(cx - r * 0.78, cy, cx - r * 0.24, cy, w, colour); cv.line(cx + r * 0.24, cy, cx + r * 0.78, cy, w, colour); cv.line(cx, cy + r * 0.24, cx, cy + r * 0.78, w, colour);
}
function weatherIcon(cv, w, cx, cy) {
    const cloud = () => { cv.circle(cx - 7, cy - 2, 7, P.dim); cv.circle(cx + 2, cy - 6, 9, P.dim); cv.circle(cx + 10, cy - 1, 6, P.dim); cv.roundRect(cx - 13, cy - 2, 28, 8, 4, P.dim); };
    if (w.kind === 'clear' || w.kind === 'glare') {
        const reach = w.kind === 'glare' ? 19 : 15, colour = w.kind === 'glare' ? P.head : P.yellow;
        cv.circle(cx, cy, 8, colour);
        for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; cv.line(cx + 11 * Math.cos(a), cy + 11 * Math.sin(a), cx + reach * Math.cos(a), cy + reach * Math.sin(a), 2, colour); }
    } else if (w.kind === 'fog') [-8, 0, 8].forEach((dy, k) => cv.line(cx - 14 + k * 3, cy + dy, cx + 14 - k * 3, cy + dy, 3, P.dim));
    else if (w.kind === 'rain') { cloud(); [-8, 0, 8].forEach(dx => cv.line(cx + dx + 2, cy + 9, cx + dx - 2, cy + 17, 2, '#9fc4e8')); }
    else if (w.kind === 'snow') { cloud(); [-8, 0, 8].forEach(dx => cv.circle(cx + dx, cy + 13, 2.2, P.line)); }
}
// Rain, snow and glare over the picture. Fog and a short range of sight shorten how far the road is drawn (haze).
function drawWeather(cv, w, now) {
    if (!w) return;
    const t = (now || 0) / 1000;
    if (w.kind === 'glare') [['2a', -26], ['55', -10], ['55', 6], ['2a', 22]].forEach(b => cv.fillRect(0, CAM.horizon + b[1], W, 16, P.head + b[0]));
    if (w.kind === 'rain' || w.kind === 'snow') {
        const count = 40 + Math.min(Math.max(w.strength || 0, 0), 7) * 10, room = H - CAM.horizon - 20, speed = w.kind === 'rain' ? 900 : 110;
        for (let i = 0; i < count; i++) {
            const x = ((i * 97 + 13) % 1000) / 1000 * W, y = CAM.horizon + ((i * 61 + 7) % 400 + t * speed) % room;
            if (w.kind === 'rain') cv.line(x, y, x - 5, y + 16, 1.2, '#9fc4e866'); else cv.circle(x, y, 2, '#e9eff8aa');
        }
    }
}
function drawSign(cv, sign) {
    const foot = project(sign.x, sign.y, 0), top = project(sign.x, sign.y, sign.z);
    if (!foot || !top || sign.x > depth) return;
    const r = Math.max(9, Math.min(30, CAM.focal * 0.7 / top[2]));
    cv.line(foot[0], foot[1], top[0], top[1], Math.max(1.5, r * 0.13), P.pole);
    base.signIcon(cv, top[0], top[1], r, sign);
}
// Top left: the speed limit last seen and the traffic light. Top right: hands-off driving and the
// weather. Bottom right: the road's name and the next junction, when the navigation gives them.
function drawHud(cv, m, view) {
    let x = 34;
    const limit = [m.lastSign].concat(m.signs || []).filter(s => s && base.isLimit(s))[0];
    if (limit) { cv.circle(x + 36, 86, 39, P.plate); base.signIcon(cv, x + 36, 86, 34, limit); x += 92; }
    if (view.light) {
        cv.roundRect(x, 46, 50, 86, 12, P.plate);
        base.signal(cv, x + 11, 53, 28, view.light.colour);
        x += 62;
    }
    let rx = W - 34;
    const hands = m.bmw ? m.bmw.hands : '';
    if (hands === 'AVAILABLE' || hands === 'ACTIVE') {
        cv.circle(rx - 30, 80, 34, P.plate);
        wheel(cv, rx - 30, 80, 23, hands === 'ACTIVE' ? P.accent : P.dim);
        rx -= 76;
    }
    if (m.sky && m.sky.kind) { cv.circle(rx - 30, 80, 34, P.plate); weatherIcon(cv, m.sky, rx - 30, 80); rx -= 76; }
    const nav = m.nav || {}, lines = [];
    if (nav.road) lines.push([nav.road, 20, P.text]);
    if (nav.next) lines.push([nav.next, 15, P.dim]);
    lines.forEach((l, i) => {
        const text = base.fit(cv, l[0], l[1], 420), y = 500 - (lines.length - 1 - i) * 24, w = width(cv, text, l[1]);
        cv.roundRect(W - 44 - w, y - l[1] - 3, w + 20, l[1] + 10, 7, P.plate);
        label(cv, text, W - 34 - w, y, l[1], l[2]);
    });
}
// How far the road user ahead is, on a plate above it.
function drawLeadTag(cv, m, view) {
    const lead = view.lead;
    if (!lead || lead.alpha < 0.6 || lead.dist < 1) return;
    const top = project(lead.x, lead.y, lead.hgt + 0.7);
    if (!top || top[1] < TOP + 28 || top[0] < 60 || top[0] > W - 60) return;
    const dist = view.whole ? view.whole('lead distance', lead.dist, 1) : Math.round(lead.dist);
    const braking = lead.brake === 2 ? 'braking hard' : lead.brake ? 'braking' : '';
    pill(cv, dist + ' m' + (braking ? '  ' + braking : ''), top[0], top[1], 19, lead.brake ? P.amber : P.text);
}

// The whole drive view. `m` is what scene.build() returned, `view` what Steady.update() made of it.
// `smooth`: rounded, smoothly shaded models, for the head unit's own renderer; without it the light,
// flat-sided ones, which the head unit can also draw by itself.
function drawDrive(cv, m, view, now, smooth) {
    const road = view.road;
    depth = clamp(view.depth || FAR, FAR, FAR_MOST);
    sight = m.sky && m.sky.reach ? clamp(m.sky.reach, 30, depth) : m.sky && m.sky.kind === 'fog' ? 70 : depth;
    drawSky(cv);
    drawLanes(cv, road);
    drawEdges(cv, road, view.travel);
    drawGuide(cv, road, view.guide);
    drawChange(cv, road, m.change, now);
    const car = m.car || { len: 5, wid: 1.9 }, mid = EGO_NOSE - car.len / 2, following = !!(m.bmw && /FOLLOWING/.test(m.bmw.following || '') && !/NOT_/.test(m.bmw.following || ''));
    const things = (m.signs || []).filter(s => s.x !== null).map(s => ({ depth: s.x, sign: s }))
        .concat(view.users.map(u => ({ depth: u.x, user: u }))).sort((a, b) => b.depth - a.depth);
    const paint = t => { if (t.sign) drawSign(cv, t.sign); else if (smooth) smoothUser(cv, t.user, now || 0, following); else drawUser(cv, t.user, now || 0, following); };
    things.filter(t => t.depth >= mid).forEach(paint);
    if (smooth) smoothEgo(cv, car, m.change, now || 0); else drawEgo(cv, car, m.change, now || 0);
    things.filter(t => t.depth < mid).forEach(paint);   // beside the car's rear half or behind it: nearer to the viewpoint
    drawWeather(cv, m.sky, now);
    drawLeadTag(cv, m, view);
    if (m.parking && m.parking.nearest) base.drawParking(cv, m.parking);
    drawHud(cv, m, view);
    if (!m.live) pill(cv, 'No camera data yet: lanes and cars show while driving', CAM.cx, 250, 20, P.dim);
}
module.exports = { drawDrive, project, mix, haze, ring, CAM, P, FAR, BEHIND };
