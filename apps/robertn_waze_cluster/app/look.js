// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * look.js - the look of this app's pages: big rounded buttons and rows, switches and choices that slide, line
 * icons, and the pictures (a map at night, the cluster's dials, the road through the windscreen). Everything is
 * drawn on the kit's recorder from shapes, so it is sharp at any size; what stands still is a cached layer the
 * renderer draws once.
 *
 *   const L = look();            one per screen
 *   L.begin(cv)                  a new frame: without the renderer (software drawing) nothing moves
 *   L.moving()                   something is still sliding: draw again at the next refresh
 *   L.glide(key, to, ms)         key's value on its way to `to`
 *   L.enter(name)                a page or part opened: its rows come in one after the other (L.come)
 */
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');

const SLIDE_MS = 280, COME_MS = 280, COME_STEP = 32;
const BLACK0 = '#00000000';
const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
/* Colour a towards b by f (0..1). */
const mix = (a, b, f) => '#' + [1, 3, 5].map((i) => hex2(parseInt(a.substr(i, 2), 16) * (1 - f) + parseInt(b.substr(i, 2), 16) * f)).join('');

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
/* The corners of w x h cut round, r px, by the colour behind. */
function corners(cv, w, h, r, c) {
    [[r, r, 270], [w - r, r, 0], [w - r, h - r, 90], [r, h - r, 180]].forEach(([x, y, a]) => cv.arc(x, y, r, r * 1.5, a, a + 90, c));
}
/* The map as a layer. fade: how much of each side melts into black (0..0.5); r, behind: round corners. */
function mapLayer(cv, w, h, o) {
    w = Math.round(w); h = Math.round(h);
    const key = ['map', w, h, o.light ? 1 : 0, o.fade || 0, o.r || 0, o.behind || '', o.zoom || 1].join('|');
    return G.layer(key, w, h, (c) => {
        drawMap(c, w, h, o);
        if (o.fade) {
            const f = Math.round(w * o.fade);
            c.rampRect(0, 0, f, h, 0, ['#000000', '#000000cc', '#00000055', BLACK0]);
            c.rampRect(w - f, 0, f + 1, h, 0, [BLACK0, '#00000055', '#000000cc', '#000000']);
            c.gradientRect(0, 0, w, h * 0.16, [[0, '#000000'], [1, BLACK0]]);
            c.gradientRect(0, h * 0.86, w, h * 0.14 + 1, [[0, BLACK0], [1, '#000000']]);
        }
        if (o.r) corners(c, w, h, o.r, o.behind);
    }, cv.textScale);
}
/* The road through the windscreen, dusk over hills: what the head-up display floats over. */
function roadLayer(cv, w, h, r, behind) {
    w = Math.round(w); h = Math.round(h);
    return G.layer(['road', w, h, r, behind].join('|'), w, h, (c) => {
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
        corners(c, w, h, r, behind);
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
    const L = { mix, icon, mapLayer, roadLayer, dial, corners };
    let until = 0, still = false, level = 1, came = 0, cameName = null;
    const values = new Map();
    const now = () => Date.now();
    const ease = (f) => 1 - Math.pow(1 - Math.max(0, Math.min(1, f)), 3);
    const at = (s, t) => (s.at ? s.from + (s.to - s.from) * ease((t - s.at) / s.ms) : s.to);

    L.begin = (cv) => { still = !cv.own; level = 1; };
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
        level = was * a; cv.alpha(level); draw(); level = was; cv.alpha(was);
    };
    /* Part i of what just opened: draw(dy) fading in from a little lower. */
    L.come = (cv, i, draw) => {
        const f = came ? ease((now() - came - i * COME_STEP) / COME_MS) : 1;
        if (f >= 1) return draw(0);
        return L.at(cv, f, () => draw(18 * (1 - f)));
    };

    /* the theme's colour, as a button's two shades and what reads on it */
    L.colour = (th) => { const S = th.sel || th.accent; return { S, hi: mix(S, '#ffffff', 0.14), lo: mix(S, '#000000', 0.3), on: G.onColour(S) }; };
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
    L.panel = (cv, x, y, w, h, r) => {
        cv.card(x, y, w, h, r || 26, [[0, '#ffffff13'], [1, '#ffffff08']]);
        cv.strokeRoundRect(x, y, w, h, r || 26, 1, '#ffffff14');
    };
    /* The place the controller is on (its key, or null: main.js), kept while its button can't be pressed, so the controller
     * stays where it is; and the one it goes to once the view asked for with a press is drawn (L.lead, main.js). */
    L.on = null;
    L.want = null;
    L.lead = (key) => { L.want = { key, until: Date.now() + 1000 }; };
    const nothing = () => null;
    L.target = (cv, x, y, w, h, run, key, r) => {
        const act = run || (key && key === L.on ? nothing : null);
        if (cv.own && act) cv.target(x, y, w, h, act, key, r);
    };

    /* A switch, 72 x 40, its right edge at xr. */
    L.toggle = (cv, th, xr, cy, on, key, off) => {
        const C = L.colour(th), p = L.glide('tg-' + key, on ? 1 : 0), x = xr - 72, y = cy - 20;
        cv.roundRect(x, y, 72, 40, 20, '#ffffff22');
        if (p > 0) {
            L.at(cv, p * (off ? 0.45 : 1), () => {
                if (!off) G.halo(cv, x, y, 72, 40, 20, C.S, 0.3, 12);
                cv.card(x, y, 72, 40, 20, [[0, C.hi], [1, C.lo]]);
            });
        }
        cv.card(x + 4 + 32 * p, y + 4, 32, 32, 16, off ? [[0, '#8a8f98'], [1, '#6f747d']] : [[0, '#ffffff'], [1, '#d5d9e0']]);
    };
    /* Choices in one box, their right edge at xr, the picked one a white pill that slides: list [[value, words]]. The
     * box's width is returned; pick(value) makes each its own target (else the row is one). */
    L.choice = (cv, th, xr, cy, list, picked, key, off) => {
        const size = 17, w = Math.max(64, Math.min(96, Math.max(...list.map(([, s]) => cv.textWidth(s, size, { font: 'bold' }) + 26)))), W = w * list.length + 8, x = xr - W, h = 44;
        const i = list.findIndex(([v]) => v === picked), p = L.glide('ch-' + key, Math.max(0, i));
        cv.roundRect(x, cy - h / 2, W, h, h / 2, '#00000066');
        cv.strokeRoundRect(x, cy - h / 2, W, h, h / 2, 1, '#ffffff12');
        if (i >= 0) cv.card(x + 4 + p * w, cy - h / 2 + 4, w, h - 8, h / 2 - 4, off ? [[0, '#8a8f98'], [1, '#6f747d']] : [[0, '#ffffff'], [1, '#d9dde5']]);
        list.forEach(([v, s], j) => {
            const near = i >= 0 && Math.abs(p - j) < 0.5;
            L.words(cv, s, x + 4 + (j + 0.5) * w, cy + 6, size, w - 12, near ? '#0b0d11' : off ? withAlpha(th.dim, 0.5) : th.dim, { font: near ? 'bold' : 'label', align: 'center' }, 12);
        });
        return W;
    };
    /* A right arrow, its tip at x. */
    L.next = (cv, x, cy, c) => cv.polyline([[x - 8, cy - 8], [x, cy], [x - 8, cy + 8]], 2.6, c);

    /* A row, h high: its icon, its name (note: { text, color } smaller under it), right(xr, cy) draws its end and returns
     * the end's width; a tap anywhere on it runs run. */
    L.row = (cv, th, x, y, w, h, o, i) => L.come(cv, i || 0, (dy) => {
        const Y = y + dy, cy = Y + h / 2, off = !!o.off, fg = off ? withAlpha(th.text, 0.42) : th.text, t = Math.min(48, h - 18);
        L.panel(cv, x, Y, w, h, 22);
        cv.roundRect(x + 14, cy - t / 2, t, t, 15, off ? '#ffffff0c' : '#ffffff18');
        icon(cv, o.icon, x + 14 + t / 2, cy, 26, off ? withAlpha('#ffffff', 0.4) : '#ffffff');
        const end = o.right ? o.right(x + w - 18, cy) || 0 : 0, tx = x + 14 + t + 16, tw = x + w - 18 - end - 14 - tx;
        if (o.note) {
            L.words(cv, o.name, tx, cy - 2, 21, tw, fg);
            L.words(cv, o.note.text, tx, cy + 19, 15, tw, o.note.color || th.dim, null, 13);
        } else if (cv.textWidth(o.name, 17.5, { font: 'label' }) > tw) {
            // two lines, a longer name three smaller ones; what is left over stands on the last, cut with dots
            const two = [18, 16].find((z) => L.wrap(cv, o.name, z, tw).length <= 2), z = two || 15, max = two ? 2 : 3, step = z * 1.22;
            const all = L.wrap(cv, o.name, z, tw), lines = all.slice(0, max - 1).concat(all.slice(max - 1).join(' ')).filter(Boolean);
            lines.forEach((s, n) => cv.text(L.fit(cv, s, z, tw, { font: 'label' }), tx, cy + z * 0.35 + (n - (lines.length - 1) / 2) * step, z, fg, { font: 'label' }));
        } else L.words(cv, o.name, tx, cy + 8, 22, tw, fg, null, 17.5);
        L.target(cv, x, y, w, h, off && !o.always ? null : o.run, o.key, 22);
    });
    /* What stands large over a column of rows: its name, on the right a switch (sw: { on, run, key, off }). back: a tap
     * on the name goes back. */
    L.title = (cv, th, x, y, w, h, s, sw, back) => {
        const cy = y + h / 2;
        let tx = x + 6;
        if (back) {
            cv.roundRect(x, cy - 22, 44, 44, 22, '#ffffff18');
            cv.polyline([[x + 26, cy - 9], [x + 17, cy], [x + 26, cy + 9]], 2.8, '#ffffff');
            tx = x + 60;
            L.target(cv, x, y, Math.min(w, 60 + cv.textWidth(s, 28, { font: 'bold' }) + 20), h, back, 'back', 22);
        }
        L.words(cv, s, tx, cy + 10, 28, x + w - tx - (sw ? 100 : 0), th.text, { font: 'bold' });
        if (sw) {
            L.toggle(cv, th, x + w - 18, cy, sw.on, sw.key, sw.off);
            L.target(cv, x + w - 100, y, 100, h, sw.off ? null : sw.run, sw.key, 22);
        }
    };
    /* The big buttons side by side, the one shown lit; the light slides: list [[id, icon, words]]. */
    L.dock = (cv, th, x, y, w, h, list, picked, pick, key) => {
        const gap = 12, bw = (w - gap * (list.length - 1)) / list.length, C = L.colour(th);
        const i = Math.max(0, list.findIndex(([id]) => id === picked)), p = L.glide('dock-' + key, i), lx = x + p * (bw + gap);
        list.forEach((_, j) => L.panel(cv, x + j * (bw + gap), y, bw, h, 24));
        G.halo(cv, lx, y, bw, h, 24, C.S, 0.32, 20);
        cv.card(lx, y, bw, h, 24, [[0, C.hi], [1, C.lo]]);
        cv.strokeRoundRect(lx, y, bw, h, 24, 1, '#ffffff40');
        list.forEach(([id, ic, s], j) => {
            const bx = x + j * (bw + gap), on = Math.max(0, 1 - Math.abs(p - j)), c = on > 0.5 ? C.on : mix('#aeb6c3', '#ffffff', on);
            icon(cv, ic, bx + bw / 2, y + h * 0.36, Math.min(40, h * 0.38), c);
            L.words(cv, s, bx + bw / 2, y + h * 0.82, 18, bw - 16, c, { font: on > 0.5 ? 'bold' : 'label', align: 'center' }, 13);
            L.target(cv, bx, y, bw, h, () => pick(id), 'dock-' + id, 24);
        });
    };
    /* Two or more sides to a page, the shown one a white pill: list [[id, words]]. */
    L.sides = (cv, th, x, y, w, h, list, picked, pick, key) => {
        const bw = (w - 8) / list.length, p = L.glide('sides-' + key, Math.max(0, list.findIndex(([id]) => id === picked)));
        cv.roundRect(x, y, w, h, h / 2, '#ffffff12');
        cv.strokeRoundRect(x, y, w, h, h / 2, 1, '#ffffff18');
        cv.card(x + 4 + p * bw, y + 4, bw, h - 8, h / 2 - 4, [[0, '#ffffff'], [1, '#d9dde5']]);
        list.forEach(([id, s, run], j) => {
            const near = Math.abs(p - j) < 0.5;
            L.words(cv, s, x + 4 + (j + 0.5) * bw, y + h / 2 + 7, 19, bw - 16, near ? '#0b0d11' : th.dim, { font: near ? 'bold' : 'label', align: 'center' }, 12);
            L.target(cv, x + 4 + j * bw, y, bw, h, run || (() => pick(id)), key + '-' + id, h / 2);
        });
    };
    /* A tile to pick, its number (n) in the corner while picked; own: the caller makes its target. */
    L.tile = (cv, th, x, y, w, h, o, i) => L.come(cv, i || 0, (dy) => {
        const C = L.colour(th), Y = y + dy, on = L.glide('tile-' + o.key, o.on ? 1 : 0, 180);
        if (on > 0) L.at(cv, on * (o.off ? 0.45 : 1), () => G.halo(cv, x, Y, w, h, 20, C.S, 0.3, 12));
        cv.roundRect(x, Y, w, h, 20, th.bg);
        L.panel(cv, x, Y, w, h, 20);
        if (o.draw) L.at(cv, o.off ? 0.4 : 1, () => o.draw(x, Y));
        if (on > 0) {
            L.at(cv, on * (o.off ? 0.45 : 1), () => {
                cv.strokeRoundRect(x, Y, w, h, 20, 3, C.S);
                if (o.n) {
                    cv.circle(x + w - 20, Y + 20, 13, C.S);
                    if (o.n !== true) cv.text(String(o.n), x + w - 20, Y + 26, 16, C.on, { font: 'bold', align: 'center' });
                    else cv.polyline([[x + w - 26, Y + 20], [x + w - 21.5, Y + 25], [x + w - 14, Y + 15.5]], 2.6, C.on);
                }
            });
        }
        if (!o.own) L.target(cv, x, y, w, h, o.off ? null : o.run, o.key, 20);
    });
    /* A button: words, or a sign (glyph: minus, plus, up, down, left, right, centre); opts: { icon, red, busy, key,
     * note (a smaller line under the words), confirm
     * (a second press within 5 s does it) }. */
    const armed = new Map();
    let onArmed = null;
    L.onArmed = (fn) => { onArmed = fn; };
    L.button = (cv, th, x, y, w, h, s, run, o) => {
        o = o || {};
        const C = L.colour(th), r = Math.min(20, h / 2), key = o.key || s, t = now();
        const live = o.confirm && armed.has(key) && t - armed.get(key) < 5000, red = (o.red || live) && !o.busy;
        if (live) s = 'Confirm';
        if (!cv.own) return;
        if (red) {
            G.halo(cv, x, y, w, h, r, C.S, 0.28, 14);
            cv.card(x, y, w, h, r, [[0, C.hi], [1, C.lo]]);
            cv.strokeRoundRect(x, y, w, h, r, 1, '#ffffff40');
        } else {
            cv.card(x, y, w, h, r, o.busy ? [[0, '#ffffff10'], [1, '#ffffff08']] : [[0, '#ffffff24'], [1, '#ffffff12']]);
            cv.strokeRoundRect(x, y, w, h, r, 1, o.busy ? '#ffffff10' : '#ffffff24');
        }
        const c = o.busy ? withAlpha(th.dim, 0.55) : red ? C.on : '#ffffff', cy = y + h / 2;
        if (o.glyph) G.glyph(cv, o.glyph, x + w / 2, cy, h * 0.17, c);
        else {
            const size = Math.min(20, h * 0.36), opt = { font: 'bold' }, iw = o.icon && !live ? 34 : 0;
            let z = size;
            while (z > 13 && cv.textWidth(s, z, opt) > w - 28 - iw) z -= 0.5;
            const txt = L.fit(cv, s, z, w - 28 - iw, opt), tw = cv.textWidth(txt, z, opt), x0 = x + (w - tw - iw) / 2;
            if (iw) icon(cv, o.icon, x0 + 12, cy, 24, c);
            cv.text(txt, x0 + iw, cy + z * 0.36 - (o.note ? 9 : 0), z, c, opt);
            if (o.note) L.words(cv, o.note, x + w / 2, cy + 22, 14, w - 28, o.noteColor || th.dim, { align: 'center' }, 11);
        }
        L.target(cv, x, y, w, h, o.busy ? null : !o.confirm ? run : () => {
            if (armed.has(key) && now() - armed.get(key) < 5000) { armed.delete(key); if (onArmed) onArmed(); return run(); }
            armed.set(key, now());
            if (onArmed) { onArmed(); setTimeout(onArmed, 5050); }
            return null;
        }, key, r);
    };
    /* - value + : the three together end at xr; the width is returned. minus / plus: null while it can't. */
    L.stepper = (cv, th, xr, cy, value, minus, plus, key, vw) => {
        const b = 56, h = 48, V = vw || 86;
        L.button(cv, th, xr - 2 * b - V, cy - h / 2, b, h, '-', minus, { glyph: 'minus', busy: !minus, key: key + '-' });
        L.words(cv, value, xr - b - V / 2, cy + 7, 20, V - 8, minus || plus ? th.text : th.dim, { font: 'bold', align: 'center' }, 13);
        L.button(cv, th, xr - b, cy - h / 2, b, h, '+', plus, { glyph: 'plus', busy: !plus, key: key + '+' });
        return 2 * b + V;
    };
    return L;
};
module.exports.mix = mix;
