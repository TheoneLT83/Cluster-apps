// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * look.js - the look of this app's pages, over the kit's (kit/runtime/look.js, shared with Engine Config and Fault
 * Scanner: a dark room, light in the theme's colour, no filled boxes): open rows, switches and choices that slide, line
 * icons, and the pictures (a map at night, the cluster's dials, the road through the windscreen). Everything is
 * drawn on the kit's recorder from shapes, so it is sharp at any size; what stands still is a cached layer the
 * renderer draws once.
 *
 *   const L = look();            one per screen
 *   L.begin(cv, th, plain)       a new frame, its background drawn (plain: one colour): without the renderer (software drawing) nothing moves
 *   L.moving()                   something is still sliding: draw again at the next refresh
 *   L.glide(key, to, ms)         key's value on its way to `to`
 *   L.enter(name)                a page or part opened: its rows come in one after the other (L.come)
 */
const G = require('./kit/gauges'), K = require('./kit/look');
const { withAlpha } = require('./kit/canvas');

const SLIDE_MS = 280, COME_MS = 280, COME_STEP = 32, SWITCH_W = 66, W = '#ffffff';
const BLACK0 = '#00000000';
const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

/* ---- icons: rounded lines over a faint fill, on a 24 x 24 grid ---- */
const LINE_W = 1.9;
const ICONS = {
    map(p) { p.lo.quad([[3, 5.5], [9, 3], [9, 18.5], [3, 21]]); p.lo.quad([[15, 5.5], [21, 3], [21, 18.5], [15, 21]]); p.path([[3, 5.5], [9, 3], [15, 5.5], [21, 3], [21, 18.5], [15, 21], [9, 18.5], [3, 21], [3, 5.5]]); p.path([[9, 3], [9, 18.5]]); p.path([[15, 5.5], [15, 21]]); },
    turn(p) { p.lo.box(2, 2, 20, 20, 6); p.path([[7.5, 18], [7.5, 11.5], [9.5, 9.5], [17, 9.5]]); p.path([[13.5, 6], [17, 9.5], [13.5, 13]]); },
    bar(p) { p.lo.box(2, 5.5, 20, 13, 4); p.frame(2, 5.5, 20, 13, 4); [6.5, 12, 17.5].forEach((x) => p.path([[x, 10], [x, 14]], 2.2)); },
    full(p) { p.lo.box(7, 8, 10, 8, 2); [[2.5, 3.5, 1, 1], [21.5, 3.5, -1, 1], [2.5, 20.5, 1, -1], [21.5, 20.5, -1, -1]].forEach(([x, y, a, b]) => p.path([[x, y + b * 5], [x, y + b * 1.2], [x + a * 1.2, y], [x + a * 5, y]])); },
    alert(p) { p.lo.box(6.5, 1, 11, 22, 5.5); p.frame(6.5, 1, 11, 22, 5.5); [6.4, 12, 17.6].forEach((y) => p.dot(12, y, 1.9)); },
    place(p) { p.lo.dot(12, 12, 4); p.path([[12, 2], [12, 22]]); p.path([[2, 12], [22, 12]]); [[12, 2, 0, 1], [12, 22, 0, -1], [2, 12, 1, 0], [22, 12, -1, 0]].forEach(([x, y, a, b]) => p.path([[x + a * 3 + b * 3, y + b * 3 + a * 3], [x, y], [x + a * 3 - b * 3, y + b * 3 - a * 3]])); },
    drive(p) { p.lo.dot(12, 13, 10); p.round(12, 13, 10, -125, 125); p.path([[12, 13], [16.2, 8.2]], 2.4); p.dot(12, 13, 2.2); },
    sun(p) { p.lo.dot(12, 12, 4.6); p.round(12, 12, 5); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, c = Math.cos(a), n = Math.sin(a); p.path([[12 + c * 8.4, 12 + n * 8.4], [12 + c * 10.6, 12 + n * 10.6]]); } },
    eye(p) { p.lo.quad([[2, 12], [12, 5], [22, 12], [12, 19]]); p.path([[1.8, 12], [5, 8], [9, 5.9], [12, 5.4], [15, 5.9], [19, 8], [22.2, 12], [19, 16], [15, 18.1], [12, 18.6], [9, 18.1], [5, 16], [1.8, 12]]); p.round(12, 12, 3.4); },
    two(p) { p.lo.box(9, 9.5, 13, 11, 3); p.frame(9, 9.5, 13, 11, 3); p.path([[6, 14.5], [4.5, 14.5], [3, 13], [3, 5.6], [4.6, 4], [13, 4], [14.6, 5.6], [14.6, 6.5]]); },
    music(p) { p.lo.quad([[9, 5], [20, 3], [20, 7], [9, 9]]); p.path([[9, 17.8], [9, 5], [20, 3], [20, 15.8]]); p.round(6.2, 17.8, 2.8); p.round(17.2, 15.8, 2.8); },
    camera(p) { p.lo.box(2, 6.5, 20, 14, 4); p.path([[8, 7.5], [9.6, 4], [14.4, 4], [16, 7.5]]); p.frame(2, 6.5, 20, 14, 4); p.round(12, 13.5, 3.7); },
    temp(p) { p.lo.dot(12, 17.5, 4.6); p.path([[9, 14], [9, 5]]); p.path([[15, 14], [15, 5]]); p.round(12, 5, 3, -90, 90); p.round(12, 17.4, 4.6, 40, 320); p.path([[12, 9], [12, 16]], 2.2); p.dot(12, 17.4, 2.1); },
    logo(p) { p.lo.box(1.5, 4, 21, 16, 5); p.frame(1.5, 4, 21, 16, 5); p.path([[7, 15.5], [7, 8.8], [12, 13.6], [17, 8.8], [17, 15.5]], 2.1); },
    star(p) {
        const spark = (q, x, y, r) => { q.quad([[x, y - r], [x + r * 0.26, y - r * 0.26], [x, y + r], [x - r * 0.26, y - r * 0.26]]); q.quad([[x - r, y], [x, y - r * 0.26], [x + r, y], [x, y + r * 0.26]]); };
        spark(p, 10, 13.5, 9); spark(p, 19.2, 5.2, 4);
    },
    clock(p) { p.lo.dot(12, 12, 10); p.round(12, 12, 10); p.path([[12, 6.5], [12, 12], [15.8, 14.2]]); },
    phone(p) { p.lo.box(5.5, 1, 13, 22, 4); p.frame(5.5, 1, 13, 22, 4); p.path([[10.3, 19.2], [13.7, 19.2]]); },
    gear(p) { p.lo.box(2.5, 2.5, 19, 19, 6); p.frame(2.5, 2.5, 19, 19, 6); p.text('D', 12, 16.7, 13); },
    save(p) { p.lo.quad([[3, 15], [21, 15], [19.5, 21], [4.5, 21]]); p.path([[3, 15], [3, 18.8], [5.2, 21], [18.8, 21], [21, 18.8], [21, 15]]); p.path([[12, 3], [12, 14.6]]); p.path([[7.5, 10.2], [12, 14.7], [16.5, 10.2]]); },
    redo(p) { p.lo.dot(12, 12.5, 6); p.round(12, 12.8, 8.6, 75, 360); p.path([[12.4, 0.8], [15.8, 4.2], [12.4, 7.6]]); },
    warn(p) { p.lo.quad([[12, 3], [22, 20.5], [12, 20.5], [2, 20.5]]); p.path([[12, 3], [22, 20.5], [2, 20.5], [12, 3]]); p.path([[12, 9.6], [12, 14]]); p.dot(12, 17.3, 1.2); },
    moon(p) { p.lo.dot(11.5, 12.5, 8.5); p.round(11.5, 12.5, 9, 95, 355); p.path([[20.4, 13.3], [16.8, 14.4], [13.2, 13.4], [10.7, 10.8], [9.7, 7.2], [10.8, 3.6]]); },
    person(p) { p.lo.dot(12, 7.4, 4.4); p.round(12, 7.4, 4.4); p.path([[3.8, 21], [4.4, 18.4], [6.4, 16.2], [9.4, 15.1], [14.6, 15.1], [17.6, 16.2], [19.6, 18.4], [20.2, 21]]); },
    roundel(p) { p.round(12, 12, 10.4); p.lo.ring(12, 12, 0, 6.4, 90, 180); p.lo.ring(12, 12, 0, 6.4, 270, 360); p.ring(12, 12, 0, 6.4, 0, 90); p.ring(12, 12, 0, 6.4, 180, 270); },
    size(p) { p.lo.box(2, 3.5, 20, 17, 5); p.path([[14, 4.5], [20.5, 4.5], [20.5, 11]]); p.path([[10, 19.5], [3.5, 19.5], [3.5, 13]]); p.path([[20, 5], [14, 11]]); p.path([[4, 19], [10, 13]]); },
    list(p) { [5.5, 12, 18.5].forEach((y) => { p.dot(3.8, y, 1.7); p.path([[9, y], [21, y]]); }); },
    chip(p) { p.lo.box(5, 5, 14, 14, 3.5); p.frame(5, 5, 14, 14, 3.5); [9, 15].forEach((v) => { p.path([[v, 1.5], [v, 4]]); p.path([[v, 20], [v, 22.5]]); p.path([[1.5, v], [4, v]]); p.path([[20, v], [22.5, v]]); }); p.dot(12, 12, 2.4); },
    sound(p) { p.lo.quad([[3, 9], [12, 4], [12, 20], [3, 15]]); p.path([[3, 9.2], [6.8, 9.2], [12, 4.6], [12, 19.4], [6.8, 14.8], [3, 14.8], [3, 9.2]]); p.round(12, 12, 4.4, 50, 130); p.round(12, 12, 8.6, 50, 130); },
    tyre(p) { p.lo.dot(12, 12, 10); p.round(12, 12, 10); p.round(12, 12, 5.2); p.dot(12, 12, 1.6); for (let i = 0; i < 5; i++) { const a = i * Math.PI * 0.4 - Math.PI / 2, c = Math.cos(a), n = Math.sin(a); p.path([[12 + c * 7, 12 + n * 7], [12 + c * 8.4, 12 + n * 8.4]], 1.5); } },
    limit(p) { p.lo.dot(12, 12, 7); p.ring(12, 12, 7.8, 10.8, 0, 360); p.text('50', 12, 15.6, 10); },
    car(p) { p.lo.quad([[7, 4.5], [17, 4.5], [20, 11], [4, 11]]); p.path([[3.4, 11], [6.6, 4.6], [17.4, 4.6], [20.6, 11]]); p.frame(2.2, 10.2, 19.6, 7.6, 3); p.path([[5, 18], [5, 20]], 2.6); p.path([[19, 18], [19, 20]], 2.6); p.dot(6.4, 14, 1.2); p.dot(17.6, 14, 1.2); },
    bolt(p) { p.lo.quad([[13.5, 2], [4.5, 13.8], [12, 13.8], [13.5, 2]]); p.lo.quad([[10.5, 22], [19.5, 10.2], [12, 10.2], [10.5, 22]]); p.path([[13.5, 2], [4.5, 13.8], [11.6, 13.8], [10.5, 22], [19.5, 10.2], [12.4, 10.2], [13.5, 2]]); },
    fuel(p) { p.lo.box(3, 2.5, 11, 19, 3); p.frame(3, 2.5, 11, 19, 3); p.path([[6.4, 8.8], [10.6, 8.8]], 2.2); p.path([[14, 12], [16, 12], [17.4, 13.4], [17.4, 17], [19.2, 18.4], [21, 17], [21, 9.4], [17.6, 5.6]]); },
};
/* Icon `name` s px across, its middle at cx, cy, in colour c (its fill fainter). */
function icon(cv, name, cx, cy, s, c) {
    const fn = ICONS[name];
    if (!fn) return;
    const k = s / 24, X = (v) => cx + (v - 12) * k, Y = (v) => cy + (v - 12) * k, H = LINE_W / 2;
    const pen = (col) => ({
        box: (x, y, w, h, r) => cv.roundRect(X(x), Y(y), w * k, h * k, (r || 0) * k, col),
        frame: (x, y, w, h, r) => cv.strokeRoundRect(X(x - H), Y(y - H), (w + LINE_W) * k, (h + LINE_W) * k, (r + H) * k, LINE_W * k, col),
        dot: (x, y, r) => cv.circle(X(x), Y(y), r * k, col),
        ring: (x, y, r0, r1, a0, a1) => cv.arc(X(x), Y(y), r0 * k, r1 * k, a0, a1, col),
        round: (x, y, r, a0, a1) => cv.arc(X(x), Y(y), (r - H) * k, (r + H) * k, a0 || 0, a1 === undefined ? 360 : a1, col, { round: a1 !== undefined }),
        path: (pts, w) => cv.polyline(pts.map(([x, y]) => [X(x), Y(y)]), (w || LINE_W) * k, col),
        quad: (pts) => cv.quad(pts.map(([x, y]) => [X(x), Y(y)]), col),
        text: (t, x, y, size) => cv.text(t, X(x), Y(y), size * k, col, { font: 'bold', align: 'center', literal: true }),
    });
    fn(Object.assign(pen(c), { lo: pen(withAlpha(c, 0.22)) }));
}

/* ---- pictures ---- */
/* The map at night (light: by day) in perspective: blocks of buildings, streets, the route glowing up to the horizon
 * and the car's arrow; the road network and the buildings are made up. Coordinates of a 1600 x 700 picture. */
const CAM = { y: 330, z: -330, f: 760, cos: Math.cos(0.62), sin: Math.sin(0.62) };
const NIGHT = { sky: '#0a111c', ground: ['#0c1522', '#152235', '#1a2940'], street: '#34455c', main: '#41546e', park: '#1b3b34', water: '#17385a',
    side: [38, 52, 74], front: [52, 69, 96], top: [70, 90, 122], far: [18, 30, 46], route: '#3f9bff', core: '#b5dcff' };
const DAY = { sky: '#c4d6e8', ground: ['#c4d6e8', '#d3dbe4', '#dde2e8'], street: '#ffffff', main: '#fff3cf', park: '#b9dcb6', water: '#a9cdec',
    side: [176, 186, 200], front: [196, 205, 217], top: [230, 235, 241], far: [200, 212, 226], route: '#1f78f0', core: '#7fb8ff' };
function project(x, y, z) {
    const Y = CAM.y - y, Z = z - CAM.z, d = Z * CAM.cos + Y * CAM.sin, v = Y * CAM.cos - Z * CAM.sin;
    return [800 + x * CAM.f / d, 280 + v * CAM.f / d];
}
let blocks = null;
function buildings(Xs, Zs) {
    if (blocks) return blocks;
    let s = 7;
    const R = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    blocks = [];
    for (let i = 0; i < Xs.length - 1; i++) {
        for (let j = 1; j < Zs.length - 1; j++) {
            if (((i === 6 || i === 7) && j === 2) || (i <= 2 && j === 4)) continue;
            const x0 = Xs[i] + 26, x1 = Xs[i + 1] - 26, z0 = Zs[j] + 26, z1 = Zs[j + 1] - 26;
            for (let k = 0; k < 3; k++) {
                const w = (x1 - x0) * 0.3, d = (z1 - z0) * (0.35 + R() * 0.4), x = x0 + k * (x1 - x0) * 0.35, z = z0 + R() * ((z1 - z0) - d);
                if ((x < 60 && x + w > -60) || Math.abs(240 + (x + 1500) * 0.32 - z - d / 2) < d / 2 + 50) continue;
                blocks.push([x, z, w, d, 20 + R() * (j > 2 ? 110 : 46)]);
            }
        }
    }
    return blocks.sort((a, b) => b[1] - a[1]);
}
/* The map filling w x h of cv from 0, 0: `zoom` 1 shows the picture's whole width. */
function drawMap(cv, w, h, o) {
    const C = o.light ? DAY : NIGHT, k = Math.max(w / 1600, h / 700) * (o.zoom || 1);
    // the car's arrow about the middle
    const y0 = h * 0.53 - project(0, 0, 160)[1] * k;
    const P = (x, y, z) => { const p = project(x, y, z); return [w / 2 + (p[0] - 800) * k, y0 + p[1] * k]; };
    const strip = (pts, sw, c) => {
        for (let i = 0; i < pts.length - 1; i++) {
            const [ax, az] = pts[i], [bx, bz] = pts[i + 1], l = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / l * sw / 2, nz = (bx - ax) / l * sw / 2;
            cv.quad([P(ax + nx, 0, az + nz), P(bx + nx, 0, bz + nz), P(bx - nx, 0, bz - nz), P(ax - nx, 0, az - nz)], c);
        }
    };
    const flat = (x0, z0, x1, z1, c) => cv.quad([P(x0, 0, z0), P(x1, 0, z0), P(x1, 0, z1), P(x0, 0, z1)], c);
    cv.gradientRect(0, 0, w, h, [[0, C.ground[0]], [0.3, C.ground[1]], [1, C.ground[2]]]);
    const Xs = [-1500, -1140, -800, -470, -160, 160, 470, 800, 1140, 1500], Zs = [-120, 130, 400, 700, 1020, 1360, 1740, 2160, 2620];
    flat(480, 410, 1130, 690, C.park);
    flat(-1500, 1040, -480, 1350, C.water);
    Xs.forEach((x) => strip([[x, -150], [x, 2620]], 26, C.street));
    Zs.slice(1).forEach((z) => strip([[-1500, z], [1500, z]], 26, C.street));
    strip([[-1500, 240], [1500, 1200]], 34, C.main);
    strip([[0, -190], [0, 2620]], 40, C.main);
    // the route: a glow, its line, a light core; the corners filled square
    const route = [[0, 170], [0, 400], [160, 400], [160, 1020], [470, 1020], [470, 2620]];
    [[92, withAlpha(C.route, 0.1)], [68, withAlpha(C.route, 0.16)], [50, withAlpha(C.route, 0.24)], [34, C.route], [13, C.core]].forEach(([sw, c]) => {
        strip(route, sw, c);
        if (sw <= 34) route.slice(1, -1).forEach(([x, z]) => flat(x - sw / 2, z - sw / 2, x + sw / 2, z + sw / 2, c));
    });
    buildings(Xs, Zs).forEach(([x, z, bw, d, bh]) => {
        const f = Math.min(1, z / 2400), m = (a) => '#' + a.map((v, i) => hex2(v + (C.far[i] - v) * f)).join(''), sx = x + bw / 2 > 0 ? x : x + bw;
        cv.quad([P(sx, 0, z), P(sx, 0, z + d), P(sx, bh, z + d), P(sx, bh, z)], m(C.side));
        cv.quad([P(x, 0, z), P(x + bw, 0, z), P(x + bw, bh, z), P(x, bh, z)], m(C.front));
        cv.quad([P(x, bh, z), P(x + bw, bh, z), P(x + bw, bh, z + d), P(x, bh, z + d)], m(C.top));
    });
    cv.gradientRect(0, 0, w, y0 + 190 * k, [[0, C.sky], [1, withAlpha(C.sky, 0)]]);
    // the car's arrow
    const A = [P(0, 2, 236), P(42, 2, 124), P(0, 2, 152), P(-42, 2, 124)];
    [34, 26, 18].forEach((r) => cv.circle(A[2][0], A[2][1] - 8 * k, r * k * 1.7, withAlpha('#4aa3ff', 0.12)));
    cv.quad([A[0], A[2], A[3], A[0]], '#ffffff');
    cv.quad([A[0], A[1], A[2], A[0]], '#dce8f7');
}
/* The map as a layer. fade: how much of each side melts into black (0..0.5). */
function mapLayer(cv, w, h, o) {
    w = Math.round(w); h = Math.round(h);
    const key = ['map', w, h, o.light ? 1 : 0, o.fade || 0, o.zoom || 1].join('|');
    return G.layer(key, w, h, (c) => {
        drawMap(c, w, h, o);
        if (o.fade) {
            const f = Math.round(w * o.fade);
            c.rampRect(0, 0, f, h, 0, ['#000000', '#000000cc', '#00000055', BLACK0]);
            c.rampRect(w - f, 0, f + 1, h, 0, [BLACK0, '#00000055', '#000000cc', '#000000']);
            c.gradientRect(0, 0, w, h * 0.16, [[0, '#000000'], [1, BLACK0]]);
            c.gradientRect(0, h * 0.86, w, h * 0.14 + 1, [[0, BLACK0], [1, '#000000']]);
        }
    }, cv.textScale);
}
/* The road through the windscreen, dusk over hills: what the head-up display floats over. */
function roadLayer(cv, w, h) {
    w = Math.round(w); h = Math.round(h);
    return G.layer(['road', w, h].join('|'), w, h, (c) => {
        const hz = h * 0.6, X = (v) => v * w, hill = (pts, col) => {
            for (let i = 0; i + 1 < pts.length; i++) c.quad([[X(pts[i][0]), hz * pts[i][1]], [X(pts[i + 1][0]) + 0.5, hz * pts[i + 1][1]], [X(pts[i + 1][0]) + 0.5, hz + 2], [X(pts[i][0]), hz + 2]], col);
        };
        c.gradientRect(0, 0, w, hz, [[0, '#0b1322'], [0.55, '#1c2b44'], [1, '#4b5b78']]);
        hill([[0, 0.8], [0.1, 0.62], [0.2, 0.78], [0.33, 0.58], [0.46, 0.82], [0.58, 0.7], [0.7, 0.8], [0.82, 0.55], [1, 0.8]], '#1c2739');
        hill([[0, 0.95], [0.16, 0.82], [0.3, 0.94], [0.5, 0.88], [0.68, 0.95], [0.86, 0.8], [1, 0.9]], '#141c2a');
        c.gradientRect(0, hz, w, h - hz, [[0, '#151b26'], [1, '#090c12']]);
        c.quad([[X(0.482), hz], [X(0.518), hz], [X(0.93), h], [X(0.07), h]], '#0e121a');
        [[0.02, 0.1], [0.18, 0.34], [0.5, 0.78]].forEach(([a, b]) => {
            const y = (f) => hz + (h - hz) * f, hw = (f) => w * (0.0012 + 0.013 * f);
            c.quad([[w / 2 - hw(a), y(a)], [w / 2 + hw(a), y(a)], [w / 2 + hw(b), y(b)], [w / 2 - hw(b), y(b)]], '#454c58');
        });
    }, cv.textScale);
}
/* A dial of the cluster, r its arc: its track and marks (a layer), the arc lit to f (0..1) in colour S, words in it.
 * right: the arc on its right side. */
function dial(cv, cx, cy, r, f, S, right, big, sub) {
    const A0 = 218, A1 = 334, turn = (a0, a1) => (right ? [360 - a1, 360 - a0] : [a0, a1]), size = Math.ceil(r * 2.6);
    const back = G.layer(['dial', size, right ? 1 : 0].join('|'), size, size, (c) => {
        const m = size / 2;
        for (let i = 0; i < 10; i++) c.circle(m, m, r * (1.28 - i * 0.045), withAlpha('#000000', 0.2));
        const [a, b] = turn(A0, A1);
        c.arc(m, m, r - r * 0.035, r + r * 0.035, a, b, withAlpha('#ffffff', 0.13), { round: true });
        for (let i = 0; i <= 12; i++) {
            const t = (turn(A0, A1)[0] + (A1 - A0) * i / 12) * Math.PI / 180, q = (rr) => [m + Math.sin(t) * rr, m - Math.cos(t) * rr];
            const p0 = q(r * 0.87), p1 = q(r * (i % 3 ? 0.91 : 0.83));
            c.line(p0[0], p0[1], p1[0], p1[1], Math.max(1.2, r * 0.014), withAlpha('#ffffff', i % 3 ? 0.25 : 0.7));
        }
    }, cv.textScale);
    cv.blit(back, cx - size / 2, cy - size / 2);
    const at = A0 + (A1 - A0) * Math.max(0, Math.min(1, f));
    if (at > A0 + 1) {
        const [a, b] = turn(A0, at);
        [[0.13, 0.08], [0.09, 0.12], [0.06, 0.18]].forEach(([d, al]) => cv.arc(cx, cy, r * (1 - d), r * (1 + d), a, b, withAlpha(S, al), { round: true }));
        cv.arc(cx, cy, r * 0.965, r * 1.035, a, b, S, { round: true });
    }
    cv.text(big, cx, cy + r * 0.14, r * 0.5, '#ffffff', { font: 'bold', align: 'center', literal: true });
    if (sub) cv.text(sub, cx, cy + r * 0.36, r * 0.14, '#a8b0be', { font: 'label', align: 'center', literal: true });
}

module.exports = function look() {
    const L = { icon, mapLayer, roadLayer, dial };
    let until = 0, still = false, level = 1, came = 0, cameName = null;
    const values = new Map();
    const now = () => Date.now();
    const ease = (f) => 1 - Math.pow(1 - Math.max(0, Math.min(1, f)), 3);
    const at = (s, t) => (s.at ? s.from + (s.to - s.from) * ease((t - s.at) / s.ms) : s.to);

    L.begin = (cv, th, plain) => {
        still = !cv.own; level = 1; K.level(1);
        // without the renderer the plain colour: the room's picture would be scaled by the CPU for each frame
        if (cv.own && !plain) K.stage(cv, th); else { K.use(th.id); cv.clear(th.bg); }
    };
    L.moving = () => !still && now() < until;
    L.glide = (key, to, ms) => {
        const s = values.get(key), t = now();
        if (!s || still) { values.set(key, { from: to, to, at: 0, ms: 1 }); return to; }
        if (s.to !== to) { s.from = at(s, t); s.to = to; s.at = t; s.ms = ms || SLIDE_MS; until = Math.max(until, t + s.ms + 40); }
        return at(s, t);
    };
    L.enter = (name) => {
        if (name === cameName) return;
        cameName = name; came = still ? 0 : now();
        if (came) until = Math.max(until, came + COME_MS + 12 * COME_STEP);
    };
    /* What draw() draws at a (0..1) of its brightness. */
    L.at = (cv, a, draw) => {
        if (a <= 0.004) return;
        const was = level;
        level = was * a; K.level(level); cv.alpha(level); draw(); level = was; K.level(was); cv.alpha(was);
    };
    /* Part i of what just opened: draw(dy) fading in from a little lower. */
    L.come = (cv, i, draw) => {
        const f = came ? ease((now() - came - i * COME_STEP) / COME_MS) : 1;
        if (f >= 1) return draw(0);
        return L.at(cv, f, () => draw(18 * (1 - f)));
    };

    /* s cut to w px. */
    L.fit = (cv, s, size, w, opt) => {
        s = String(s);
        if (cv.textWidth(s, size, opt) <= w) return s;
        while (s.length > 1 && cv.textWidth(s + '…', size, opt) > w) s = s.slice(0, -1);
        return s.replace(/\s+$/, '') + '…';
    };
    /* s at `size`, smaller (to min) to fit w, else cut. */
    L.words = (cv, s, x, y, size, w, c, opt, min) => {
        let z = size;
        const o = Object.assign({ font: 'label' }, opt);
        while (z > (min || size * 0.78) && cv.textWidth(s, z, o) > w) z -= 0.5;
        cv.text(L.fit(cv, s, z, w, o), x, y - (size - z) * 0.35, z, c, o);
    };
    /* s in lines of at most w px. */
    L.wrap = (cv, s, size, w, opt) => {
        const out = [], o = Object.assign({ font: 'label' }, opt);
        let line = '';
        String(s).split(' ').forEach((word) => {
            const next = line ? line + ' ' + word : word;
            if (line && cv.textWidth(next, size, o) > w) { out.push(line); line = word; } else line = next;
        });
        if (line) out.push(line);
        return out;
    };
    /* A part of the page: a corner of light. */
    L.panel = (cv, x, y, w, h) => K.tile(cv, x, y, w, h);
    /* The place the controller is on (its key, or null: main.js), kept while its button can't be pressed, so the controller
     * stays where it is; and the one it goes to once the view asked for with a press is drawn (L.lead, main.js). */
    L.on = null;
    L.want = null;
    L.lead = (key) => { L.want = { key, until: Date.now() + 1000 }; };
    const nothing = () => null;
    /* mark 'own': the app marks it itself while the controller is on it (a row's blade), else the kit's lines of light. */
    L.target = (cv, x, y, w, h, run, key, mark) => {
        const act = run || (key && key === L.on ? nothing : null);
        if (cv.own && act) cv.target(x, y, w, h, act, key, 0, mark || 'line');
    };

    /* The line of light under what is chosen, w wide from x, its lower edge at y. */
    const under = (cv, x, y, w, a) => {
        K.ramp(cv, x, y - 3, w, 3, K.R.redLine, a);
        K.glow(cv, x + w / 2, y, Math.min(56, w * 0.42), K.C.glow, 0.2 * a);
    };
    /* Words side by side, bw each, their middle at cy, the one at p (sliding) over the line of light. */
    const side = (cv, x, cy, bw, h, list, p, size, off) => {
        if (p >= 0) {
            under(cv, x + p * bw + 6, cy + h / 2, bw - 12, off ? 0.3 : 0.95);
            K.ramp(cv, x + p * bw + 6, cy - h / 2, bw - 12, h, K.R.red, off ? 0.08 : 0.26);
        }
        list.forEach(([, s], j) => {
            const near = Math.abs(p - j) < 0.5;
            L.words(cv, s, x + (j + 0.5) * bw, cy + size * 0.36, size, bw - 14, off ? K.white(0.35) : near ? W : K.DIM, { font: near ? 'bold' : 'label', align: 'center' }, 13);
        });
    };
    /* A switch, SWITCH_W wide, its right edge at xr: a line with a knob on it, lit while it is on. Its width is returned. */
    L.toggle = (cv, th, xr, cy, on, key, off) => {
        const p = L.glide('tg-' + key, on ? 1 : 0), x = xr - SWITCH_W, a = off ? 0.4 : 1, kx = x + 13 + (SWITCH_W - 26) * p;
        cv.roundRect(x, cy - 4, SWITCH_W, 8, 4, K.white(0.16 * a));
        if (p > 0.02) {
            K.glow(cv, x + SWITCH_W / 2, cy, 46, K.C.glow, 0.34 * p * a);
            cv.roundRect(x, cy - 4, kx - x, 8, 4, K.hex(K.C.rgb, p * a));
        }
        cv.circle(kx, cy, 14, off ? '#5b626d' : p > 0.5 ? W : '#a3abb7');
        return SWITCH_W;
    };
    /* Choices side by side, their right edge at xr, the picked one over a line of light that slides: list [[value,
     * words]]. Their width is returned; the row they stand in is the target. */
    L.choice = (cv, th, xr, cy, list, picked, key, off) => {
        const bw = Math.max(72, Math.min(104, Math.max(...list.map(([, s]) => cv.textWidth(s, 21, { font: 'bold' }) + 28)))), w = bw * list.length;
        const i = list.findIndex(([v]) => v === picked), p = L.glide('ch-' + key, Math.max(0, i));
        K.ramp(cv, xr - w, cy + 21, w, 1, K.R.pale, 0.4);
        side(cv, xr - w, cy, bw, 44, list, i < 0 ? -1 : p, 21, off);
        return w;
    };
    /* A right arrow, its tip at x. */
    L.next = (cv, x, cy, c) => cv.polyline([[x - 8, cy - 9], [x, cy], [x - 8, cy + 9]], 2.8, c);

    /* An open row, h high: its icon, its name (note: { text, color } smaller under it), right(xr, cy) draws its end and
     * returns the end's width; a tap anywhere on it runs run. The blade while the controller is on it, else a line under it. */
    L.row = (cv, th, x, y, w, h, o, i) => L.come(cv, i || 0, (dy) => {
        const Y = y + dy, cy = Y + h / 2, off = !!o.off, on = !!o.key && L.on === o.key, a = off ? 0.42 : 1, c = K.white((on ? 1 : 0.92) * a);
        if (on) K.blade(cv, x, Y + 2, w, h - 4, 1, 0); else K.hair(cv, x + 14, Y + h + 3, w - 20, 0.17);
        icon(cv, o.icon, x + 36, cy, 32, K.white((on ? 1 : 0.8) * a));
        const end = o.right ? o.right(x + w - 18, cy) || 0 : 0, tx = x + 72, tw = x + w - 18 - end - 16 - tx;
        if (o.note) {
            L.words(cv, o.name, tx, cy - 3, 25, tw, c);
            L.words(cv, o.note.text, tx, cy + 22, 19, tw, o.note.color || K.DIM, null, 14);
        } else if (cv.textWidth(o.name, 21, { font: 'label' }) > tw) {
            // two lines, a longer name three smaller ones; what is left over stands on the last, cut with dots
            const two = [22, 20, 18].find((z) => L.wrap(cv, o.name, z, tw).length <= 2), z = two || 17, max = two ? 2 : 3, step = z * 1.18;
            const all = L.wrap(cv, o.name, z, tw), lines = all.slice(0, max - 1).concat(all.slice(max - 1).join(' ')).filter(Boolean);
            lines.forEach((s, n) => cv.text(L.fit(cv, s, z, tw, { font: 'label' }), tx, cy + z * 0.35 + (n - (lines.length - 1) / 2) * step, z, c, { font: 'label' }));
        } else L.words(cv, o.name, tx, cy + 9, 26, tw, c, null, 21);
        L.target(cv, x, y, w, h, off && !o.always ? null : o.run, o.key, 'own');
    });
    /* What stands large over a column of rows: its name, on the right a switch (sw: { on, run, key, off }). back: a tap
     * on the name goes back. */
    L.title = (cv, th, x, y, w, h, s, sw, back) => {
        const cy = y + h / 2, opt = { font: 'bold' };
        let tx = x + 14;
        if (back) {
            cv.polyline([[x + 24, cy - 11], [x + 13, cy], [x + 24, cy + 11]], 3.4, W);
            tx = x + 48;
            L.target(cv, x, y, Math.min(w, 48 + cv.textWidth(s, 36, opt) + 24), h, back, 'back');
        }
        L.words(cv, s, tx, cy + 12, 36, x + w - tx - (sw ? 110 : 0), W, opt);
        if (sw) {
            L.toggle(cv, th, x + w - 18, cy, sw.on, sw.key, sw.off);
            L.target(cv, x + w - 100, y, 100, h, sw.off ? null : sw.run, sw.key);
        }
    };
    /* The parts of a page side by side, an icon over its words, the one shown lit from below; the light slides: list
     * [[id, icon, words]]. */
    L.dock = (cv, th, x, y, w, h, list, picked, pick, key) => {
        const bw = w / list.length, p = L.glide('dock-' + key, Math.max(0, list.findIndex(([id]) => id === picked)));
        cv.fillRect(x, y + h - 1, w, 1, K.white(0.14));
        K.ramp(cv, x + p * bw, y, bw, h, K.R.red, 0.36);
        under(cv, x + p * bw, y + h, bw, 0.95);
        list.forEach(([id, ic, s], j) => {
            const on = Math.max(0, 1 - Math.abs(p - j)), bx = x + (j + 0.5) * bw, c = on > 0.5 ? W : K.SOFT;
            icon(cv, ic, bx, y + h * 0.36, 38 + 4 * on, c);
            L.words(cv, s, bx, y + h * 0.82, 23, bw - 14, c, { font: on > 0.5 ? 'bold' : 'label', align: 'center' }, 14);
            L.target(cv, x + j * bw, y, bw, h, () => pick(id), 'dock-' + id);
        });
    };
    /* Two or more sides to a page, the shown one over the line of light: list [[id, words, run]]. */
    L.sides = (cv, th, x, y, w, h, list, picked, pick, key, size) => {
        const bw = w / list.length;
        cv.fillRect(x, y + h - 1, w, 1, K.white(0.12));
        side(cv, x, y + h / 2, bw, h, list, L.glide('sides-' + key, Math.max(0, list.findIndex(([id]) => id === picked))), size || 24);
        list.forEach(([id, , run], j) => L.target(cv, x + j * bw, y, bw, h, run || (() => pick(id)), key + '-' + id));
    };
    /* A tile (a 0..1: how much it is the chosen one): a corner of light, the chosen one a blade. */
    L.plate = (cv, x, y, w, h, a) => {
        if (a < 1) K.tile(cv, x, y, w, h);
        if (!(a > 0)) return;
        K.ramp(cv, x, y, w, h, K.R.blade, (h > 120 ? 0.62 : 0.85) * a);
        K.ramp(cv, x, y, w * 0.9, 1, K.R.edge, 0.6 * a); K.ramp(cv, x, y + h - 1, w * 0.9, 1, K.R.edge, 0.35 * a);
        if (h < 120) K.glow(cv, x + 2, y + h / 2, 40, K.C.glow, 0.3 * a);
        cv.roundRect(x - 1, y, 6, h, 3, K.hex(K.C.bar, a)); cv.roundRect(x + 1, y + 4, 2, h - 8, 1, K.hex(K.C.core, a));
    };
    /* A tile to pick, its number (n; true: a tick) in the corner while picked; own: the caller makes its target. */
    L.tile = (cv, th, x, y, w, h, o, i) => L.come(cv, i || 0, (dy) => {
        const Y = y + dy, on = L.glide('tile-' + o.key, o.on ? 1 : 0, 180);
        L.plate(cv, x, Y, w, h, on * (o.off ? 0.45 : 1));
        if (o.draw) L.at(cv, o.off ? 0.4 : 1, () => o.draw(x, Y));
        if (on > 0.5 && o.n) {
            if (o.n === true) K.tick(cv, x + w - 24, Y + 22, 9, W, 3.4);
            else cv.text(String(o.n), x + w - 14, Y + 32, 24, W, { font: 'bold', align: 'right', literal: true });
        }
        if (!o.own) L.target(cv, x, y, w, h, o.off ? null : o.run, o.key);
    });
    /* A button: words over a line of light, or a sign (glyph: minus, plus, up, down, left, right, centre); opts: { icon,
     * red (the main one, or on), busy, key, note (a smaller line under the words), confirm
     * (a second press within 5 s does it) }. */
    const armed = new Map();
    let onArmed = null;
    L.onArmed = (fn) => { onArmed = fn; };
    L.button = (cv, th, x, y, w, h, s, run, o) => {
        o = o || {};
        const key = o.key || s, t = now(), live = o.confirm && armed.has(key) && t - armed.get(key) < 5000, main = (o.red || live) && !o.busy;
        if (live) s = 'Confirm';
        if (!cv.own) return;
        K.ramp(cv, x, y, w, h, main ? K.R.red : K.R.pale, o.busy ? 0.04 : main ? 0.3 : 0.1);
        K.ramp(cv, x, y + h - 3, w, 3, main ? K.R.redLine : K.R.pale, o.busy ? 0.16 : main ? 0.95 : 0.42);
        if (main) K.glow(cv, x + w / 2, y + h, Math.min(76, w * 0.42), K.C.glow, 0.2);
        const c = o.busy ? K.white(0.34) : main ? W : '#d5dde8', cy = y + h / 2;
        if (o.glyph) G.glyph(cv, o.glyph, x + w / 2, cy, 11, c);
        else {
            const size = Math.min(25, h * 0.46), opt = { font: 'bold' }, iw = o.icon && !live ? 38 : 0, up = o.note ? 10 : 0;
            let z = size;
            while (z > 14 && cv.textWidth(s, z, opt) > w - 20 - iw) z -= 0.5;
            const txt = L.fit(cv, s, z, w - 20 - iw, opt), tw = cv.textWidth(txt, z, opt), x0 = x + (w - tw - iw) / 2;
            if (iw) icon(cv, o.icon, x0 + 12, cy - up, 27, c);
            cv.text(txt, x0 + iw, cy + z * 0.35 - up, z, c, opt);
            if (o.note) L.words(cv, o.note, x + w / 2, cy + 25, 18, w - 20, o.noteColor || K.DIM, { align: 'center' }, 13);
        }
        L.target(cv, x, y, w, h, o.busy ? null : !o.confirm ? run : () => {
            if (armed.has(key) && now() - armed.get(key) < 5000) { armed.delete(key); if (onArmed) onArmed(); return run(); }
            armed.set(key, now());
            if (onArmed) { onArmed(); setTimeout(onArmed, 5050); }
            return null;
        }, key);
    };
    /* - value + : the three together end at xr; the width is returned. minus / plus: null while it can't. */
    L.stepper = (cv, th, xr, cy, value, minus, plus, key, vw) => {
        const b = 56, h = 48, V = vw || 86;
        L.button(cv, th, xr - 2 * b - V, cy - h / 2, b, h, '-', minus, { glyph: 'minus', busy: !minus, key: key + '-' });
        L.words(cv, value, xr - b - V / 2, cy + 8, 23, V - 8, minus || plus ? W : K.DIM, { font: 'bold', align: 'center' }, 14);
        L.button(cv, th, xr - b, cy - h / 2, b, h, '+', plus, { glyph: 'plus', busy: !plus, key: key + '+' });
        return 2 * b + V;
    };
    return L;
};
