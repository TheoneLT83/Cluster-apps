// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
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
const lotsOf = require('./road_lots.js');

const W = 1600, H = 520, TOP = 30;   // the display covers the top 30 px
const FAR = 115, BEHIND = -13;       // metres of road drawn ahead of and behind the car's zero point
const FAR_MOST = 260, LANE_FADE = 30;   // with the map's line the road is drawn further; a lane from the map fades out over this length where it ends
// The viewpoint: behind and above the own car, looking down the road.
const CAM = { back: 21, up: 5.4, pitch: 0.24, focal: 1400, cx: 800, horizon: 44, near: 2.5 };
const COS = Math.cos(CAM.pitch), SIN = Math.sin(CAM.pitch), CY = CAM.horizon + CAM.focal * Math.tan(CAM.pitch);
const EGO_NOSE = 0.6;
// From 0.9.4 the picture stands on a ground that is lightest at the horizon, the road has a verge on each side, and
// the lanes against are asphalt a shade darker than the car's own side (they were tinted red, which read as a warning).
const P = { top: '#03060d', haze: '#1d2b3f', ground: '#090d13', verge: '#141b25', road: '#222a35', own: '#2b3543', against: '#1a1f28', shoulder: '#171d25', median: '#11161d',
    line: '#e1e7ee', yellow: '#eabf45', kerb: '#8a94a3', warn: '#ff4b3e', amber: '#ffb62a', mark: '#8fb6ee', rim: '#ffffff26',
    body: '#8f98a3', person: '#cfd5dc', cargo: '#a9b1bb', under: '#090b0e', glass: '#1b222b', ego: '#e3e8ee', egoGlass: '#18202a',
    brake: '#ff3a2f', brakeOff: '#7c211d', head: '#fff1c9', blink: '#ffab1f', follow: '#35c49a', accent: '#4a93ff',
    text: '#eef2f6', dim: '#9ba5b1', faint: '#66707c', plate: '#0a0d11d0', plateFull: '#0b0f14ee', shadow: '#00000048', lampOff: '#39424f', pole: '#5c6877' };
const LIGHT = [-0.64, 0.77];         // where the light comes from, seen from above: behind and to the left
// A road user keeps one of a few plain body shades for as long as it is followed, through being lost from sight and
// found again (its tag, from 0.9.5). The camera sends no colour: the shade tells two vehicles apart and shows that one
// is still the same one. It is not the vehicle's colour.
const SHADES = ['#8f98a3', '#aab2bd', '#d0d5dc', '#7b8592', '#9ba6b4', '#bfc3c9', '#687280'];
function shadeOf(u) { return (u.tag || 0) % SHADES.length; }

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
function hazeFor(x, far, see) { const from = Math.min(38, see * 0.3), t = clamp((x - from) / (Math.min(far - 5, see) - from), 0, 1); return t * t * (3 - 2 * t) * 0.94; }
function haze(x) { return hazeFor(x, depth, sight); }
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
    // The ground has the haze's colour as far down as the far road dissolves into it, and is darker towards the
    // viewer: its colour at a height in the picture is the one a thing on the road at that distance fades to (haze()
    // with the road drawn FAR metres). A side road a hundred metres off then no longer stands out as two light lines.
    const tall = 132, stops = [[0, P.haze]];
    [58, 70, 82, 94, 106, 118].forEach(d => stops.push([d / tall, mix(P.ground, P.haze, hazeFor(CAM.focal * CAM.up / d - CAM.back, FAR, FAR))]));
    stops.push([1, P.ground]);
    cv.gradientRect(0, CAM.horizon, W, tall, stops);
    cv.fillRect(0, CAM.horizon + tall, W, H - CAM.horizon - tall, P.ground);
}
// The verge: a strip of lighter ground along each side of the road, so that the road does not end in a bare edge.
// It is as wide as a hard shoulder and thins out towards the far end; nothing of it is measured.
function drawVerges(cv, road) {
    if (!road.lanes.some(l => l.alpha > 0.3 && l.kind !== 'median')) return;
    const there = Math.max.apply(null, road.lanes.map(l => l.alpha));
    [['left', 1], ['right', -1]].forEach(s => {
        const y0 = edgeOf(road, s[0]);
        [[0, 1.3, 1], [1.3, 2.6, 0.45]].forEach(b => band(cv, x => y0 + s[1] * b[1] + pathAt(road, x), x => y0 + s[1] * b[0] + pathAt(road, x),
            x => mix(mix(P.ground, P.verge, there * b[2]), P.haze, haze(x))));
    });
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
        // a lane the camera measures; one that stands where the map has it and the camera does not measure it (a shade
        // darker); a divider; or (darker, and without lines) road that must be there because a vehicle drives on it
        const tone = l.kind === 'oncoming' ? P.against : l.kind === 'median' ? P.median : l.kind === 'shoulder' || l.guess ? P.shoulder : l.own ? P.own : P.road;
        const there = mix(P.ground, tone, l.alpha * (l.map ? 0.88 : 1)), end = endOf(l);
        band(cv, x => l.y + l.wide / 2 + pathAt(road, x), x => l.y - l.wide / 2 + pathAt(road, x),
            x => mix(end ? mix(there, P.ground, (x - (end - LANE_FADE)) / LANE_FADE) : there, P.haze, haze(x)), end);
        // a divider has a kerb on each side
        if (l.kind === 'median') [1, -1].forEach(d => solid(cv, road, l.y + d * l.wide / 2, mix(P.road, P.kerb, l.alpha * 0.8), end || depth));
    });
}
/* ---------- what the downloaded map places ahead: side roads, traffic lights, stop signs ---------- */
// The road's outer edge on one side: the outermost lane that is drawn, or half a lane where none is.
function edgeOf(road, side) {
    let y = side === 'left' ? 1.75 : -1.75;
    road.lanes.forEach(l => { if (l.alpha > 0.3 && l.kind !== 'median') y = side === 'left' ? Math.max(y, l.y + l.wide / 2) : Math.min(y, l.y - l.wide / 2); });
    return y;
}
// A side road: a piece of road surface from the road's edge, in the direction the map has it leave in. Where it
// stands and how it leaves are the map's; its width is the map's lanes at a usual width.
const SIDE_LONG = 26;
function drawSideRoad(cv, road, t) {
    if (!(t.x > 3) || t.x > depth - 4) return;
    const out = t.side === 'left' ? 1 : -1, a = clamp(Math.abs(t.angle), 0.5, 2.5), ux = Math.cos(a), uy = Math.sin(a) * out;
    const half = t.wide / 2, mouth = half / Math.sin(a), y0 = edgeOf(road, t.side) + pathAt(road, t.x);
    const at = (dx, dy) => project(t.x + dx, y0 + dy, 0.004);
    const tone = k => mix(mix(P.ground, P.road, k), P.haze, haze(t.x));
    // two pieces, the far one fainter, so that the stub ends softly: the map knows the road goes on, the picture does not follow it
    [[0, 0.6, 1], [0.6, 1, 0.55]].forEach(part => {
        const n = part[0] * SIDE_LONG, f = part[1] * SIDE_LONG;
        const near = n ? [at(n * ux + out * half * -uy, n * uy + out * half * ux), at(n * ux - out * half * -uy, n * uy - out * half * ux)] : [at(-mouth, 0), at(mouth, 0)];
        const far = [at(f * ux - out * half * -uy, f * uy - out * half * ux), at(f * ux + out * half * -uy, f * uy + out * half * ux)];
        quad(cv, [near[0], near[1], far[0], far[1]], tone(part[2]));
        // its two edges, as the kerb of the road is drawn: not where the stub is so far off that it is a few pixels
        // thick, where its edges would be all there is of it (two light lines across the picture). Its thickness is
        // how far its far corner lies from its other edge, in the picture
        const ex = near[0] && far[1] ? far[1][0] - near[0][0] : 0, ey = near[0] && far[1] ? far[1][1] - near[0][1] : 0, el = Math.sqrt(ex * ex + ey * ey);
        const thick = far[0] && el > 0 ? Math.abs((far[0][0] - near[0][0]) * ey - (far[0][1] - near[0][1]) * ex) / el : 0;
        if (near[0] && near[1] && far[0] && far[1] && thick >= 9) {
            const kerb = mix(mix(P.road, P.kerb, 0.55 * part[2]), P.haze, haze(t.x));
            cv.line(near[0][0], near[0][1], far[1][0], far[1][1], 1.5, kerb); cv.line(near[1][0], near[1][1], far[0][0], far[0][1], 1.5, kerb);
        }
    });
}
// A traffic light or a sign on its post (stop, give way, level crossing, roundabout), at the road's right edge where the map has it. `lit`: the colour the camera
// reports for the light it follows ('red', 'green' or ''), shown on the nearest light ahead only.
function drawPost(cv, road, t, lit) {
    if (!(t.x > 2) || t.x > depth - 2) return;
    const y = edgeOf(road, 'right') - 1.3 + pathAt(road, t.x), tall = t.kind === 'light' ? 4.6 : 2.2;
    const foot = project(t.x, y, 0), top = project(t.x, y, tall);
    if (!foot || !top) return;
    const k = CAM.focal / top[2], fade = haze(t.x), dim = c => mix(c, P.haze, fade);
    // Larger than life, as the signs the camera reads are: a signal head true to size would be a dot at a hundred metres.
    cv.line(foot[0], foot[1], top[0], top[1], Math.max(1.5, 0.14 * k), dim(P.pole));
    if (t.kind === 'light') {
        const w = Math.max(9, 0.85 * k), h = w * 2.5, x = top[0] - w / 2, yTop = top[1] - h;
        cv.roundRect(x, yTop, w, h, w * 0.22, dim('#2a323d'));
        [['red', P.brake], ['yellow', P.blink], ['green', P.follow]].forEach((lamp, i) => cv.circle(top[0], yTop + h * (0.19 + i * 0.31), w * 0.27, dim(lit === lamp[0] ? lamp[1] : '#0d1116')));
    } else if (t.kind === 'stop') {
        const r = Math.max(6, 0.7 * k);
        cv.circle(top[0], top[1] - r * 0.6, r, dim('#e9edf2')); cv.circle(top[0], top[1] - r * 0.6, r * 0.8, dim('#c8281e'));
    } else if (t.kind === 'rail' || t.kind === 'railopen' || t.kind === 'round') {
        // a warning triangle, point up: the level crossing with barriers (a gate), without (a locomotive), a roundabout
        const r = Math.max(6, 0.7 * k), cx = top[0], cy = top[1] - r * 0.7, ink = dim('#11161d');
        const tri = (f, c) => quad(cv, [[cx, cy - r * 0.95 * f], [cx, cy - r * 0.95 * f], [cx + r * f, cy + r * 0.75 * f], [cx - r * f, cy + r * 0.75 * f]], c);
        tri(1, dim('#c8281e')); tri(0.66, dim('#e9edf2'));
        const u = r * 0.12, by = cy + r * 0.3;
        if (t.kind === 'rail') {
            cv.fillRect(cx - u * 2.6, by - u * 2.2, u * 5.2, u * 0.7, ink);
            [-2, 0, 2].forEach(i => cv.fillRect(cx + i * u - u * 0.35, by - u * 3, u * 0.7, u * 3.2, ink));
        } else if (t.kind === 'railopen') {
            cv.fillRect(cx - u * 2.4, by - u * 1.6, u * 4, u * 1.6, ink);
            cv.fillRect(cx + u * 0.6, by - u * 3, u * 1.2, u * 1.5, ink);
            cv.fillRect(cx - u * 2, by - u * 2.8, u * 0.8, u * 1.3, ink);
            [-1.4, 0.8].forEach(i => cv.circle(cx + i * u, by + u * 0.25, u * 0.6, ink));
        } else {
            const ry = by - u * 1.2;
            cv.circle(cx, ry, u * 2.2, ink); cv.circle(cx, ry, u * 1.4, dim('#e9edf2'));
            [0, 2.094, 4.189].forEach(a => {
                const px = cx + Math.cos(a) * u * 1.8, py = ry + Math.sin(a) * u * 1.8, tx = -Math.sin(a), ty = Math.cos(a);
                quad(cv, [[px + tx * u * 1.1, py + ty * u * 1.1], [px + tx * u * 1.1, py + ty * u * 1.1], [px + Math.cos(a) * u * 0.9, py + Math.sin(a) * u * 0.9], [px - Math.cos(a) * u * 0.9, py - Math.sin(a) * u * 0.9]], ink);
            });
        }
    } else if (t.kind === 'yield') {
        const r = Math.max(6, 0.7 * k), cy = top[1] - r * 0.5;
        quad(cv, [[top[0] - r, cy - r * 0.8], [top[0] + r, cy - r * 0.8], [top[0], cy + r * 0.9], [top[0], cy + r * 0.9]], dim('#c8281e'));
        quad(cv, [[top[0] - r * 0.55, cy - r * 0.52], [top[0] + r * 0.55, cy - r * 0.52], [top[0], cy + r * 0.42], [top[0], cy + r * 0.42]], dim('#e9edf2'));
    }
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
        if (e.type === 'NONE') return;   // between two lanes of a road the map gives no lane count for, where the camera sees no line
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
// shows them in its row: white for the direction of the route in a lane, faint for an arrow that is not the
// route's. (0.8.0 also wanted the lane marked as recommended, which left one of two straight-on lanes faint on
// the test car while the instrument cluster showed both white.) `guide` comes from the memory between frames:
// one entry for each lane of the navigation's row that is drawn.
const TURN_ANGLE = { STRAIGHT_ON: 0, SLIGHT_LEFT: 0.8, LEFT: 1.57, HARD_LEFT: 2.3, UTURN_LEFT: 2.85, SLIGHT_RIGHT: -0.8, RIGHT: -1.57, HARD_RIGHT: -2.3, UTURN_RIGHT: -2.85 };
function drawGuide(cv, road, guide) {
    // An arrow is laid out flat, one unit a metre across the lane, and stretched along the road: seen from behind the
    // car a road is much foreshortened, which is why painted arrows are long.
    const x0 = 9.5, long = 2.9;
    (guide || []).forEach(g => {
        const dirs = g.take.map(d => [d, true]).concat(g.other.map(d => [d, false])).filter(d => TURN_ANGLE[d[0]] !== undefined);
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
// Distance marks on the road ahead, in the car's own lane: the picture's own scale (from 0.9.4).
// Seen from behind and above the car, a stretch of road is drawn far shorter than it is: 20 m of road ahead of the
// car take up little more of the picture than the car's own 5 m do, so a road user 70 ft off looks a car's length
// or two away. The number over it was right and the picture was to scale, and the two still did not agree to the
// eye. The marks carry the scale into the picture: a tick at each of the lane's two lines with the distance from
// the car's nose beside it, every 50 ft where the car counts in miles and every 20 m elsewhere, and a shorter tick
// halfway between. They are measured from the same point as the number over the road user ahead.
const MARKS = { feet: [50, 300], metres: [20, 100] };
function drawMarks(cv, road, m) {
    const own = road.lanes.filter(l => l.own && l.alpha > 0.5)[0];
    if (!own) return;
    const feet = m.unit === 'mph', plan = feet ? MARKS.feet : MARKS.metres, each = plan[0], k = feet ? 0.3048 : 1;
    let lastTick = null, lastText = null;
    for (let d = each / 2; d <= plan[1] + 0.01; d += each / 2) {
        const x = EGO_NOSE + d * k, whole = Math.abs(d / each - Math.round(d / each)) < 0.01;
        if (x > Math.min(depth, sight) - 12) break;
        const fade = haze(x), tone = mix(mix(P.road, P.mark, own.alpha * (whole ? 0.9 : 0.6)), P.haze, fade), long = whole ? 0.75 : 0.4, inset = 0.14;
        const at = y => project(x, own.y + y + pathAt(road, x), 0.015), p = at(-(own.wide / 2 + 0.12));
        // far off the marks would run into one another: they end where two of them come closer than a few pixels
        if (!p || (lastTick !== null && lastTick - p[1] < 7)) break;
        lastTick = p[1];
        // a tick is a stroke: flat on the road it would be thinner than a pixel a little way off
        [1, -1].forEach(side => {
            const a = at(side * (own.wide / 2 - inset)), b = at(side * (own.wide / 2 - inset - long));
            if (a && b) cv.line(a[0], a[1], b[0], b[1], whole ? 2.5 : 1.8, tone);
        });
        if (!whole) continue;
        // the number stands beside the lane, right of its right-hand line, where no road user in the lane covers it:
        // smaller the further off it is, and left out where it would touch the one before it
        const size = clamp(Math.round(CAM.focal * 0.6 / p[2]), 11, 17);
        if (lastText !== null && lastText - p[1] < size + 3) continue;
        lastText = p[1];
        label(cv, d + (feet ? ' ft' : ' m'), p[0] + 4, p[1] + size * 0.34, size, mix(mix(P.road, P.mark, own.alpha), P.haze, fade));
    }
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
const RGB = { person: rgb('#cfd5dc'), glass: rgb('#141b24'), ego: rgb('#e4e8ee'), egoGlass: rgb('#10161e'),
    warn: rgb('#d9695e'), road: rgb(P.road), haze: rgb(P.haze),
    follow: rgb(P.follow), alarm: rgb(P.warn), accent: rgb(P.accent), amber: rgb(P.blink), head: rgb('#fff0cc'), tail: [255, 46, 36],
    glow: rgb('#4c7cc2'), glowCore: rgb('#93b7e8'), carpet: rgb('#9cc4ff'), ghost: rgb('#86a5d2'), ghostGlass: rgb('#22324a'), night: [2, 4, 9] };
const SHADE_RGB = SHADES.map(h => rgb(mix(h, '#ffffff', 0.12))), SHADE_AWAY = SHADES.map(h => rgb(mix('#000000', h, 0.94)));
const EYE = [-CAM.back, 0, CAM.up];
// What distance and fading in do to a model's colours: the colour they move to, and how far.
function fadeOf(there, far) {
    const keep = there * (1 - far), k = 1 - keep;
    if (k <= 0.001) return [0, 0, 0, 0];
    return [0, 1, 2].map(i => (RGB.road[i] * (1 - there) * (1 - far) + RGB.haze[i] * far) / k).concat([k]);
}
/* ---------- light (0.9.5, with the head unit's renderer) ---------- */
// The renderer blends colours that are partly see-through, so light can be drawn as what it is: something without an
// edge that lies over the picture. All of this is left out where the head unit draws by itself (too slow there).
// The far end of the road stands in a glow, as a road does that runs towards a lit sky; it follows the road's bend.
function drawGlow(cv, road) {
    const end = project(depth, pathAt(road, depth), 0), cx = end ? clamp(end[0], 260, W - 260) : CAM.cx;
    mesh.spot(cv, cx, CAM.horizon + 8, 820, 76, RGB.glow, 0.3);
    mesh.spot(cv, cx, CAM.horizon + 5, 330, 26, RGB.glowCore, 0.24);
}
// The picture is darker towards its left, right and lower edge, which keeps the eye on the road.
function drawVignette(cv) {
    const dark = mesh.pack(RGB.night, 0.6), low = mesh.pack(RGB.night, 0.42), none = mesh.pack(RGB.night, 0), wide = 300, tall = 110;
    const xy = [], col = [];
    const four = (a, b, c, d, edge) => { [a, b, c, a, c, d].forEach(q => xy.push(q[0], q[1])); col.push(edge, none, none, edge, none, edge); };
    four([0, 0], [wide, 0], [wide, H], [0, H], dark);
    four([W, 0], [W - wide, 0], [W - wide, H], [W, H], dark);
    four([0, H], [0, H - tall], [W, H - tall], [W, H], low);
    mesh.triangles(cv, 6, Float32Array.from(xy), Uint32Array.from(col));
}
// The car's own lane is lit ahead of it, strongest in front of the car and gone at the lane's lines: faintly white;
// green as far as the road user ahead while the cruise control follows it (`mode` 'follow'); blue while the car
// steers itself ('hands'). It says nothing that the picture did not say before: it is light.
function drawCarpet(cv, road, lead, mode) {
    const own = road.lanes.filter(l => l.own && l.alpha > 0.5)[0];
    if (!own) return;
    const tied = mode === 'follow' && lead && lead.x > EGO_NOSE + 4, tone = mode === 'follow' ? RGB.follow : mode === 'hands' ? RGB.accent : RGB.carpet;
    const from = EGO_NOSE + 0.3, to = tied ? clamp(lead.x - (lead.len || 4.5) / 2 - 0.4, from + 5, 80) : Math.min(54, Math.min(depth, sight) - 10);
    if (!(to > from + 3)) return;
    const N = 14, half = own.wide / 2 - 0.2, soft = Math.min(0.62, half * 0.5), ys = [half, half - soft, soft - half, -half], strong = (mode ? 0.3 : 0.15) * own.alpha, rows = [];
    for (let i = 0; i <= N; i++) {
        const t = i / N, x = from + (to - from) * Math.pow(t, 1.5);
        const a = strong * Math.min(1, t * 7) * Math.min(1, (1 - t) * 8) * (tied ? 0.45 + 0.55 * (1 - t) : Math.pow(1 - t, 1.2)) * (1 - haze(x));
        const pts = ys.map(y => project(x, own.y + y + pathAt(road, x), 0.008));
        if (pts.some(q => !q)) return;
        rows.push({ pts: pts, on: mesh.pack(tone, a), off: mesh.pack(tone, 0) });
    }
    const xy = new Float32Array(N * 36), col = new Uint32Array(N * 18);
    let c = 0;
    const put = (a, ca, b, cb, d, cd) => { xy.set([a[0], a[1], b[0], b[1], d[0], d[1]], c * 6); col[c * 3] = ca; col[c * 3 + 1] = cb; col[c * 3 + 2] = cd; c++; };
    for (let i = 0; i < N; i++) for (let j = 0; j < 3; j++) {
        const n = rows[i], f = rows[i + 1], of = (row, k) => (k === 1 || k === 2 ? row.on : row.off);
        put(n.pts[j], of(n, j), n.pts[j + 1], of(n, j + 1), f.pts[j + 1], of(f, j + 1));
        put(n.pts[j], of(n, j), f.pts[j + 1], of(f, j + 1), f.pts[j], of(f, j));
    }
    mesh.triangles(cv, c, xy, col);
}
// Which kinds of road user have lamps. Where they are is the model's own business (mesh.lampsOf).
const LAMPS = { car: true, van: true, bus: true, truck: true };
// What a vehicle's lamps do to the road: head lamps turned towards the viewpoint light it in front of the vehicle,
// brake lamps redden it behind. `k`: how much of the vehicle is there (fading in, distance).
function lampLight(cv, o, kind, k) {
    if (!LAMPS[kind] || k < 0.2) return;
    const pool = (tone, a, hl, hw, ahead) => mesh.onRoad(cv, o, project, hl, hw, [[0, mesh.pack(tone, a)], [0.45, mesh.pack(tone, a * 0.5)], [1, mesh.pack(tone, 0)]], ahead, 14);
    if (faces(o, 1)) pool(RGB.head, 0.2 * k, 6.5, o.wid / 2 + 0.7, o.len / 2 + 5.2);
    if (o.brake && faces(o, -1)) pool(RGB.tail, (o.brake === 2 ? 0.36 : 0.26) * k, 2.6, o.wid / 2 + 0.5, -(o.len / 2 + 1.5));
}
// The glow round each lamp that is turned towards the viewpoint: tail lamps faintly, brake lamps strongly and the more
// the harder the braking, head lamps, and a turn signal while it is lit.
function lampGlow(cv, o, kind, k, now) {
    if (!LAMPS[kind] || k < 0.15) return;
    const set = mesh.lampsOf(kind), cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), blink = Math.floor((now || 0) / 350) % 2 === 0;
    [-1, 1].forEach(end => {
        if (!faces(o, end)) return;
        const spec = end < 0 ? set.tail : set.head;
        ['left', 'right'].forEach((name, i) => {
            if (!spec[i]) return;
            const lx = spec[i][0] * o.len / 2, ly = spec[i][1] * o.wid / 2, q = project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, spec[i][2] * o.hgt);
            if (!q) return;
            const flash = blink && (o.flash === name || o.flash === 'both');
            const size = flash ? 0.5 : end > 0 ? 0.55 : o.brake === 2 ? 0.95 : o.brake ? 0.7 : 0.32, strength = flash ? 0.8 : end > 0 ? 0.5 : o.brake ? 0.85 : 0.42;
            const r = Math.max(2.5, CAM.focal * size / q[2]);
            mesh.spot(cv, q[0], q[1], r * 1.3, r, flash ? RGB.amber : end > 0 ? RGB.head : RGB.tail, strength * k);
        });
    });
}
// One road user as a rounded model, lit smoothly: for the head unit's own renderer (see mesh.js).
// How many steps simpler than their size in the picture asks for the models are built (0 to 2).
let less = 0;
// The models cost time to make, and nobody has measured how much on a car. So the app measures: a picture that takes
// longer than PACE.heavy ms to make leaves no room in the 31 ms between two pictures, and the models are then built
// one step simpler (two at most). They go back up when a picture takes less than PACE.light, but not before
// PACE.hold has passed, and after twice as long each time that going back up proved too much.
const PACE = { heavy: 22, light: 8, hold: 60000, most: 960000 };
function pacing() { return { less: 0, hold: PACE.hold, until: 0, raised: false }; }
// What the last few seconds say: `state` from pacing(), `each` the ms a picture took to make, `now` in ms.
function pace(state, each, now) {
    if (each > PACE.heavy && state.less < 2) {
        if (state.raised) state.hold = Math.min(PACE.most, state.hold * 2);
        state.less++; state.until = now + state.hold; state.raised = false;
    } else if (each < PACE.light && state.less > 0 && now >= state.until) { state.less--; state.until = now + state.hold; state.raised = true; }
    return state;
}
function smoothUser(cv, u, now, following) {
    if (u.x < BEHIND + 1 || u.x > depth) return;
    // one drawn from memory (0.9.5): the camera has stopped reporting it, and this is where it probably is
    const ghost = u.held > 0, sure = ghost ? clamp(typeof u.sure === 'number' ? u.sure : 1, 0, 1) : 1;
    const there = clamp(u.alpha, 0, 1), far = haze(u.x), mid = project(u.x, u.y, 0), side = project(u.x, u.y + u.wid, 0);
    if (!mid || !side) return;
    const k = there * (1 - far), person = u.kind === 'pedestrian' || u.kind === 'cyclist', kind = u.kind === 'other' ? 'car' : u.kind;
    // the one the cruise control follows, or one BMW warns about, stands in a ring of light: green, or red and beating
    const mark = ghost ? null : u.mark === 'WARNING' ? RGB.alarm : u.mark === 'FOLLOWING' || (u.lead && following) ? RGB.follow : null;
    if (mark && there > 0.6) mesh.halo(cv, u, project, mark, (u.mark === 'WARNING' ? 0.72 + 0.24 * Math.sin((now || 0) / 150) : 0.8) * (1 - far));
    if (ghost) {
        // a faint ring on the road instead of a shadow, longer along the road the less sure its place is
        if (k > 0.2) mesh.halo(cv, u, project, RGB.ghost, 0.5 * k * (0.4 + 0.6 * sure), (1 - sure) * 5);
    } else {
        if (there > 0.5 && far < 0.85) mesh.shadow(cv, u, project, 0.62 * k);
        if (!person) lampLight(cv, u, kind, k);
    }
    const paint = ghost ? RGB.ghost : u.mark === 'WARNING' ? RGB.warn : person ? RGB.person : (u.oncoming ? SHADE_AWAY : SHADE_RGB)[shadeOf(u)];
    // how much of a model is worth building: by how wide the road user is in the picture
    const wide = Math.abs(mid[0] - side[0]), fine = Math.max(0, (wide > 100 ? 2 : wide > 38 ? 1 : 0) - less), blink = Math.floor((now || 0) / 350) % 2 === 0;
    // see-through, the more the less sure its place is, and without lamps
    mesh.drawModel(cv, mesh.modelOf(kind, fine), u, project, EYE, mesh.paints(paint, ghost ? RGB.ghostGlass : RGB.glass, u, blink, ghost), fadeOf(there, far),
        ghost ? 0.34 + 0.3 * sure : undefined);
    if (!ghost && !person) lampGlow(cv, u, kind, k, now);
}
function smoothEgo(cv, car, change, now, mode) {
    // `band`: its tail lamps are joined by a thin band of light across the rear, which sets the own car apart from every other
    const o = { x: EGO_NOSE - car.len / 2, y: 0, yaw: 0, len: car.len, wid: car.wid, hgt: 1.46, brake: 0, flash: change && change.shown ? change.dir : '', band: true };
    // the road round the own car is lit a little, in the colour of what the car is doing (see drawCarpet)
    const tone = mode === 'hands' ? RGB.accent : mode === 'follow' ? RGB.follow : RGB.carpet, a = mode ? 0.3 : 0.15;
    mesh.onRoad(cv, o, project, o.len / 2 + 2.4, o.wid / 2 + 1.7, [[0, mesh.pack(tone, a)], [0.55, mesh.pack(tone, a * 0.6)], [1, mesh.pack(tone, 0)]], 0, 18);
    mesh.shadow(cv, o, project, 0.72);
    mesh.drawModel(cv, mesh.modelOf('car', less ? 1 : 2), o, project, EYE, mesh.paints(RGB.ego, RGB.egoGlass, o, Math.floor((now || 0) / 350) % 2 === 0), [0, 0, 0, 0]);
    const lamp = mesh.lampsOf('car').tail[0], rear = o.x + lamp[0] * o.len / 2, out = lamp[1] * o.wid / 2, up = lamp[2] * o.hgt, left = project(rear, out, up), right = project(rear, -out, up);
    if (left && right) mesh.spot(cv, (left[0] + right[0]) / 2, (left[1] + right[1]) / 2, Math.abs(right[0] - left[0]) * 0.72, 15, RGB.tail, 0.34);
    lampGlow(cv, o, 'car', 0.95, now);
}
function drawUser(cv, u, now, following) {
    if (u.x < BEHIND + 1 || u.x > depth) return;
    // one drawn from memory (0.9.5) is fainter, the more the less sure its place is, bluish, and has no shadow
    const ghost = u.held > 0, sure = ghost ? clamp(typeof u.sure === 'number' ? u.sure : 1, 0, 1) : 1;
    const there = clamp(u.alpha, 0, 1) * (ghost ? 0.38 + 0.22 * sure : 1), far = haze(u.x), tint = c => mix(mix(P.road, c, there), P.haze, far);
    const mid = project(u.x, u.y, 0);
    if (!mid) return;
    const person = u.kind === 'pedestrian' || u.kind === 'cyclist', own = SHADES[shadeOf(u)];
    // the one the cruise control follows, or one BMW warns about, stands on a patch of colour
    const mark = u.mark === 'WARNING' ? P.warn : u.mark === 'FOLLOWING' || (u.lead && following) ? P.follow : '';
    if (mark && there > 0.6) {
        const cos = Math.cos(u.yaw), sin = Math.sin(u.yaw), hl = u.len / 2 + 0.55, hw = u.wid / 2 + 0.4;
        const at = (lx, ly) => project(u.x + lx * cos - ly * sin, u.y + lx * sin + ly * cos, 0.012);
        quad(cv, [at(hl, hw), at(hl, -hw), at(-hl, -hw), at(-hl, hw)], mix(P.road, mark, 0.5 * (1 - far)));
    }
    if (there > 0.6 && far < 0.8) shadow(cv, u, 0.12);
    const paint = ghost ? mix(own, P.accent, 0.4) : u.mark === 'WARNING' ? mix(P.body, P.warn, 0.45) : person ? P.person : u.oncoming ? shade(own, 0.82) : own;
    model(cv, u, paint, P.glass, tint, now, mid[2] > 62);
}
function drawEgo(cv, car, change, now) {
    const o = { x: EGO_NOSE - car.len / 2, y: 0, yaw: 0, len: car.len, wid: car.wid, hgt: 1.46, kind: 'car', brake: 0,
        flash: change && change.shown ? change.dir : '' };
    shadow(cv, o, 0.18);
    model(cv, o, P.ego, P.egoGlass, c => c, now, false);
}

/* ---------- what stands on top of the picture ---------- */
// A plate for what stands on top of the picture: dark, with a thin light rim so that it keeps its shape over the road.
function plate(cv, x, y, w, h, r) {
    cv.roundRect(x - 1, y - 1, w + 2, h + 2, r + 1, P.rim);
    // like dark glass, lighter towards its upper edge, where the drawing surface can blend a card
    if (typeof cv.card === 'function') cv.card(x, y, w, h, r, [[0, '#1c2633f2'], [0.42, '#0e1319f2'], [1, '#080b10f2']]);
    else cv.roundRect(x, y, w, h, r, P.plateFull);
}
function disc(cv, cx, cy, r) { cv.circle(cx, cy, r + 1, P.rim); cv.circle(cx, cy, r, P.plateFull); }
function pill(cv, text, x, y, size, colour) {
    const w = width(cv, text, size) + 22;
    plate(cv, x - w / 2, y - size - 4, w, size + 13, (size + 13) / 2);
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
// The navigation's lane row as a plate, the way the instrument cluster shows it: one box for each lane with its
// arrows, white for the route's direction and grey for the others; a recommended lane has a lighter box; the car's
// lane has a mark under it; between the lanes a solid or a dashed line. The row for the road the car is on is at the
// bottom, the rows further along the route are stacked above it, smaller. Returns the plate's width.
function arrowIn(cv, cx, top, w, h, dir, colour) {
    const turn = TURN_ANGLE[dir], foot = top + h - 5, fork = top + h * 0.56, stroke = Math.max(2, w * 0.1);
    if (turn === undefined) return;
    if (turn === 0) {
        const tip = top + 4, base = top + h * 0.42, half = w * 0.24;
        cv.line(cx, foot, cx, base, stroke, colour);
        quad(cv, [[cx, tip], [cx - half, base + 1], [cx, base - 1], [cx + half, base + 1]], colour);
        return;
    }
    // on the screen "left" is to the left and "ahead" is up: an angle counted from straight on, left positive
    const ux = -Math.sin(turn), uy = -Math.cos(turn), reach = h * 0.2, head = h * 0.3, half = w * 0.2;
    const ex = cx + ux * reach, ey = fork + uy * reach;
    cv.line(cx, foot, cx, fork, stroke, colour);
    cv.line(cx, fork, ex, ey, stroke, colour);
    quad(cv, [[ex + ux * head, ey + uy * head], [ex - uy * half, ey + ux * half], [ex - ux * 2, ey - uy * 2], [ex + uy * half, ey - ux * half]], colour);
}
function rowOf(cv, row, x, y, w, h, car, dim) {
    const k = dim ? 0.7 : 1, white = mix(P.plate, P.text, 0.95 * k), grey = mix(P.plate, P.dim, 0.55 * k), edge = mix(P.plate, P.dim, 0.8 * k);
    row.lanes.forEach((l, i) => {
        const left = x + i * w;
        if (l.on) cv.fillRect(left + 1, y, w - 2, h, mix(P.plate, P.dim, 0.3 * k));
        // the arrows that are not the route's first, so that the route's lies on top
        l.other.forEach(d => arrowIn(cv, left + w / 2, y, w, h, d, grey));
        l.take.forEach(d => arrowIn(cv, left + w / 2, y, w, h, d, white));
        if (!l.take.length && !l.other.length) cv.fillRect(left + w / 2 - 1, y + h * 0.3, 2, h * 0.4, grey);
        if (i === car) quad(cv, [[left + w / 2, y + h + 2], [left + w / 2 + 6, y + h + 9], [left + w / 2, y + h + 7], [left + w / 2 - 6, y + h + 9]], P.accent);
        // the line on the lane's right: between two lanes as the navigation says, at the row's end a solid one
        const last = i === row.lanes.length - 1, dashed = !last && row.markers[i] === 'DASHED';
        if (dashed) [0.08, 0.42, 0.76].forEach(f => cv.fillRect(left + w - 1, y + h * f, 2, h * 0.18, edge));
        else cv.fillRect(left + w - 1, y, 2, h, edge);
    });
    cv.fillRect(x - 1, y, 2, h, edge);
    const dots = (px) => [0, 5, 10].forEach(d => cv.fillRect(px + d, y + h - 6, 2, 2, grey));
    if (row.moreLeft) dots(x - 17);
    if (row.moreRight) dots(x + row.lanes.length * w + 5);
}
function drawRow(cv, row, x, top) {
    if (!row || !row.lanes || !row.lanes.length) return 0;
    const above = (row.next || []).filter(r => r.lanes && r.lanes.length).slice(0, 2), w = 34, h = 38, sw = 26, sh = 27, pad = 20;
    const wide = Math.max.apply(null, [row.lanes.length * w].concat(above.map(r => r.lanes.length * sw))) + pad * 2;
    const tall = h + 14 + above.length * (sh + 7) + 12;
    plate(cv, x, top, wide, tall, 12);
    // the furthest row at the top
    above.slice().reverse().forEach((r, i) => rowOf(cv, r, x + (wide - r.lanes.length * sw) / 2, top + 7 + i * (sh + 7), sw, sh, -1, true));
    rowOf(cv, row, x + (wide - row.lanes.length * w) / 2, top + 7 + above.length * (sh + 7), w, h, row.car === null || row.car === undefined ? -1 : row.car, false);
    return wide;
}
// Top left: the speed limit last seen and the traffic light, then the navigation's lane row. Top right: hands-off driving and the
// weather. Bottom right: the road's name and the next junction, when the navigation gives them.
function drawHud(cv, m, view) {
    let x = 34;
    const limit = [m.lastSign].concat(m.signs || []).filter(s => s && base.isLimit(s))[0];
    if (limit) { disc(cv, x + 36, 86, 39); base.signIcon(cv, x + 36, 86, 34, limit); x += 92; }
    if (view.light) {
        plate(cv, x, 46, 50, 86, 12);
        base.signal(cv, x + 11, 53, 28, view.light.colour);
        x += 62;
    }
    // the map's lanes are a plate only where they have arrows: a row of empty boxes says nothing
    if (m.rowShown !== false && m.nav && m.nav.row && m.nav.row.plate !== false) x += drawRow(cv, m.nav.row, x, 46) + 12;
    let rx = W - 34;
    const hands = m.bmw ? m.bmw.hands : '';
    if (hands === 'AVAILABLE' || hands === 'ACTIVE') {
        disc(cv, rx - 30, 80, 34);
        wheel(cv, rx - 30, 80, 23, hands === 'ACTIVE' ? P.accent : P.dim);
        rx -= 76;
    }
    if (m.sky && m.sky.kind) { disc(cv, rx - 30, 80, 34); weatherIcon(cv, m.sky, rx - 30, 80); rx -= 76; }
    const nav = m.nav || {}, lines = [];
    if (nav.road) lines.push([nav.road, 20, P.text]);
    if (nav.next) lines.push([nav.next, 15, P.dim]);
    lines.forEach((l, i) => {
        const text = base.fit(cv, l[0], l[1], 420), y = 500 - (lines.length - 1 - i) * 24, w = width(cv, text, l[1]);
        plate(cv, W - 44 - w, y - l[1] - 3, w + 20, l[1] + 10, 7);
        label(cv, text, W - 34 - w, y, l[1], l[2]);
    });
}
// How far the road user ahead is, on a plate above it.
function drawLeadTag(cv, m, view) {
    const lead = view.lead;
    if (!lead || lead.alpha < 0.6 || lead.dist < 1) return;
    const top = project(lead.x, lead.y, lead.hgt + 0.7);
    if (!top || top[1] < TOP + 28 || top[0] < 60 || top[0] > W - 60) return;
    // the gap to it, in feet where the car counts in miles; a number that does not flip between two neighbours
    const feet = m.unit === 'mph', value = feet ? lead.dist * 3.28084 : lead.dist, step = feet && value > 60 ? 5 : 1;
    const dist = view.whole ? view.whole('lead distance', value, step) : Math.round(value / step) * step;
    const braking = lead.brake === 2 ? 'braking hard' : lead.brake ? 'braking' : '';
    pill(cv, dist + (feet ? ' ft' : ' m') + (braking ? '  ' + braking : ''), top[0], top[1], 19, lead.brake ? P.amber : P.text);
}

/* ---------- the car park (from 0.9.8) ---------- */
// The car park the car is in, from the downloaded map (lots.js): its outline as lighter ground with a pale edge, its
// aisles as road. It is placed by the car's own position, which is good to a few metres: a sketch of the place and of
// where its aisles run, not a measurement. Nothing of it is seen by the camera.
const LOT_FAR = 78, LOT_BANDS = [[BEHIND, 10], [10, 26], [26, 46], [46, LOT_FAR]];
// A shape with straight sides and no dents, cut off at a distance ahead: what lies beyond it, or what lies nearer.
function cutAt(poly, x, beyond) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length], ina = beyond ? a[0] >= x : a[0] <= x, inb = beyond ? b[0] >= x : b[0] <= x;
        if (ina) out.push(a);
        if (ina !== inb) out.push([x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])]);
    }
    return out;
}
// Such a shape on the ground. The drawing surface fills four-cornered shapes: three corners are one with a corner twice.
function ground(cv, poly, colour) {
    const px = poly.map(p => project(p[0], p[1], 0));
    if (px.length < 3 || px.some(p => !p)) return;
    for (let i = 1; i + 1 < px.length; i += 2) quad(cv, [px[0], px[i], px[i + 1], px[Math.min(i + 2, px.length - 1)]], colour);
}
// A strip on the ground along a line, `wide` metres across, in pieces short enough to fade with the distance.
function strip(cv, pts, wide, colour) {
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.sqrt(dx * dx + dy * dy);
        if (len < 0.05) continue;
        const nx = -dy / len * wide / 2, ny = dx / len * wide / 2, n = Math.min(40, Math.max(1, Math.ceil(len / 7)));
        for (let j = 0; j < n; j++) {
            const p = [a[0] + dx * j / n, a[1] + dy * j / n], q = [a[0] + dx * (j + 1) / n, a[1] + dy * (j + 1) / n], mid = (p[0] + q[0]) / 2;
            if (mid < BEHIND || mid > LOT_FAR) continue;
            const c = [project(p[0] + nx, p[1] + ny, 0), project(q[0] + nx, q[1] + ny, 0), project(q[0] - nx, q[1] - ny, 0), project(p[0] - nx, p[1] - ny, 0)];
            if (!c.some(v => !v)) quad(cv, c, colour(mid));
        }
    }
}
function drawLot(cv, lot) {
    if (!lot || !lot.on || !Array.isArray(lot.lots)) return;
    const tone = (hex, x) => mix(hex, P.haze, haze(Math.max(0, x)));
    lot.lots.forEach(l => {
        const base = mix(P.ground, P.verge, l.mine ? 1 : 0.55);
        l.tris.forEach(t => {
            const tri = [l.pts[t[0]], l.pts[t[1]], l.pts[t[2]]], xs = tri.map(p => p[0]);
            if (Math.max.apply(null, xs) < BEHIND || Math.min.apply(null, xs) > LOT_FAR) return;
            LOT_BANDS.forEach(b => { const part = cutAt(cutAt(tri, b[0], true), b[1], false); if (part.length >= 3) ground(cv, part, tone(base, (b[0] + b[1]) / 2)); });
        });
    });
    lot.aisles.forEach(a => strip(cv, a.pts, lotsOf.AISLE_WIDE, x => tone(P.road, x)));
    lot.lots.forEach(l => strip(cv, l.pts.concat([l.pts[0]]), 0.3, x => tone(l.mine ? P.kerb : P.pole, x)));
}

// The whole drive view. `m` is what scene.build() returned, `view` what Steady.update() made of it.
// `smooth`: rounded, smoothly shaded models, for the head unit's own renderer; without it the light,
// flat-sided ones, which the head unit can also draw by itself.
function drawDrive(cv, m, view, now, smooth) {
    const road = view.road;
    less = clamp(view.less | 0, 0, 2);
    depth = clamp(view.depth || FAR, FAR, FAR_MOST);
    sight = m.sky && m.sky.reach ? clamp(m.sky.reach, 30, depth) : m.sky && m.sky.kind === 'fog' ? 70 : depth;
    drawSky(cv);
    // from the downloaded map: the car park the car is in, under everything; then the side roads, under the road itself
    drawLot(cv, m.lot);
    const mapped = view.things || [];
    mapped.filter(t => t.kind === 'road').forEach(t => drawSideRoad(cv, road, t));
    drawVerges(cv, road);
    drawLanes(cv, road);
    drawEdges(cv, road, view.travel);
    const car = m.car || { len: 5, wid: 1.9 }, mid = EGO_NOSE - car.len / 2, following = !!(m.bmw && /FOLLOWING/.test(m.bmw.following || '') && !/NOT_/.test(m.bmw.following || ''));
    // what the car is doing, for the colour of the light round it: steering itself, following a road user, or neither
    const mode = m.bmw && m.bmw.hands === 'ACTIVE' ? 'hands' : following && view.lead ? 'follow' : '';
    if (smooth) drawCarpet(cv, road, view.lead, mode);
    if (view.marks !== false) drawMarks(cv, road, m);
    drawGuide(cv, road, view.guide);
    drawChange(cv, road, m.change, now);
    if (smooth) drawGlow(cv, road);
    // the light the camera follows is taken to be the nearest one the map has ahead: its colour is shown there
    const posts = mapped.filter(t => t.kind !== 'road' && t.kind !== 'circle'), nearest = posts.filter(t => t.kind === 'light' && t.x > 0).sort((a, b) => a.x - b.x)[0] || null;
    const colour = view.light && view.light.present ? base.colourOf(view.light.colour) : '';
    const things = (m.signs || []).filter(s => s.x !== null).map(s => ({ depth: s.x, sign: s }))
        .concat(posts.map(t => ({ depth: t.x, post: t })))
        .concat(view.users.map(u => ({ depth: u.x, user: u }))).sort((a, b) => b.depth - a.depth);
    const paint = t => {
        if (t.sign) drawSign(cv, t.sign); else if (t.post) drawPost(cv, road, t.post, t.post === nearest && nearest.x < 160 ? colour : '');
        else if (smooth) smoothUser(cv, t.user, now || 0, following); else drawUser(cv, t.user, now || 0, following);
    };
    things.filter(t => t.depth >= mid).forEach(paint);
    if (smooth) smoothEgo(cv, car, m.change, now || 0, mode); else drawEgo(cv, car, m.change, now || 0);
    things.filter(t => t.depth < mid).forEach(paint);   // beside the car's rear half or behind it: nearer to the viewpoint
    drawWeather(cv, m.sky, now);
    if (smooth) drawVignette(cv);
    drawLeadTag(cv, m, view);
    if (m.parking && m.parking.nearest) base.drawParking(cv, m.parking);
    drawHud(cv, m, view);
    if (!m.live) pill(cv, 'No camera data yet: lanes and cars show while driving', CAM.cx, 250, 20, P.dim);
    // in a car park of the downloaded map: what the map says of it, above the picture's middle where nothing else is drawn
    else if (m.lot && m.lot.on) pill(cv, (lotsOf.words(m.lot.inside) || 'Car park') + ' (from the map)', CAM.cx, 62, 19, P.text);
    // the map only (a setting), and no road of the downloaded map here: the picture says why it has no road
    else if (view.laid && view.laid.none) pill(cv, 'Map only: ' + view.laid.why, CAM.cx, 150, 19, P.dim);
}
module.exports = { drawDrive, drawLot, cutAt, project, mix, haze, ring, pace, pacing, CAM, P, FAR, BEHIND, MARKS, EGO_NOSE, SHADES, PACE };
