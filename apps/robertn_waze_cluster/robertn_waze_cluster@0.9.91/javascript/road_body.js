// SPDX-License-Identifier: MIT
// Road Sight 0.9.6 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// Vehicle bodies for the drive view, from 0.9.6.
//
// Up to 0.9.5 a vehicle was one skin pulled over cross-sections: every edge was rounded away, the wheel arches were
// dents, the lamps and the glass were whichever patches of that skin happened to lie there. It looked like clay.
// Here a vehicle is built the way a body is: a tub (the body side, running right round the nose and the tail, with
// the wheel arches cut out of it), a lid on it (bonnet, deck), a cabin standing on the lid with its pillars and
// its panes, wheels with tyres and rims standing in the arches, mirrors, and the lamps, the grille and the sills as
// panels of their own lying on those surfaces, with edges where a designer would put them.
//
// Each surface is a formula, and each part is cut from its surface as a grid of its own. Corners are shared inside
// a part and not between parts, so the shading runs smoothly over a panel and breaks at its border.
//
// The shapes are this app's own: proportions typed in below, copying no maker's model. Sizes are in the model's box
// (x -1 rear to 1 front, y -1 right to 1 left, z 0 ground to 1 roof), which the drawing stretches to the road
// user's measured length, width and height.
const MAT = { paint: 0, glass: 1, tyre: 2, tailL: 3, tailR: 4, headL: 5, headR: 6, cargo: 7, person: 8, dark: 9, rim: 10, trim: 11, bar: 12 };
// The parts of one body are drawn in this order, which is right from every side a road user is seen from (from
// outside, and from above the ground): what stands deeper in first.
const RANK = { well: 0, wheel: 1, tub: 2, lid: 3, cabin: 4, detail: 5 };

function clamp(v, low, high) { return v < low ? low : v > high ? high : v; }
function ease(t) { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); }
// A smooth line through points [[x, value], ...] with x rising: the value at any x.
function spline(pts) {
    const n = pts.length, m = [];
    for (let i = 0; i < n; i++) { const a = pts[Math.max(i - 1, 0)], c = pts[Math.min(i + 1, n - 1)]; m.push(c[0] === a[0] ? 0 : (c[1] - a[1]) / (c[0] - a[0])); }
    return x => {
        if (x <= pts[0][0]) return pts[0][1];
        if (x >= pts[n - 1][0]) return pts[n - 1][1];
        let i = 0;
        while (x > pts[i + 1][0]) i++;
        const h = pts[i + 1][0] - pts[i][0], u = (x - pts[i][0]) / h, u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * pts[i][1] + (u3 - 2 * u2 + u) * h * m[i] + (3 * u2 - 2 * u3) * pts[i + 1][1] + (u3 - u2) * h * m[i + 1];
    };
}

/* ---------- building ---------- */
// p: corners, t: triangles, m: what each triangle is made of, q: the layer each is in, ao: how much light reaches
// each corner (1 in the open, less low down and inside), layers: [{ group, rank, floats }], groups: [{ base }].
function raw() { return { p: [], t: [], m: [], q: [], ao: [], layers: [], groups: [{ base: false }], group: 0, names: {}, lamps: { tail: [], head: [] } }; }
// The layer called `name` of the group being built. `floats`: the name of a layer of that group which this one is
// drawn straight before or straight after, whichever of the two is nearer to the viewpoint (a mirror and the cabin).
function layerOf(b, name, rank, floats) {
    const key = b.group + ':' + name;
    // `rims`: its outline is softened (not that of what stands in the dark under the body); `open`: so is its border (a panel)
    if (b.names[key] === undefined) {
        b.names[key] = b.layers.length;
        b.layers.push({ group: b.group, rank: rank, floats: floats === undefined ? -1 : b.names[b.group + ':' + floats], rims: rank >= RANK.tub, open: rank === RANK.detail });
    }
    return b.names[key];
}
// A grid of corners cut from a surface: `at(i, j)` is corner j of row i, `mat(i, j)` what the cell between rows i,
// i + 1 and corners j, j + 1 is made of (null: no cell). The faces look away from `ref`. `wrap`: the last row joins
// the first. `shade(i, j, corner)`: how much light reaches a corner.
function grid(b, ni, nj, at, mat, layer, opt) {
    const o = opt || {}, first = b.p.length / 3, ref = o.ref || [0, 0, 0.4], p = b.p;
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) { const v = at(i, j); p.push(v[0], v[1], v[2]); b.ao.push(o.shade ? o.shade(i, j, v) : 1); }
    const id = (i, j) => first + (i % ni) * nj + j, rows = o.wrap ? ni : ni - 1;
    let flip = false, most = 0;
    for (let i = 0; i < rows; i++) for (let j = 0; j + 1 < nj; j++) {
        const a = id(i, j) * 3, c = id(i, j + 1) * 3, d = id(i + 1, j) * 3;
        const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2], vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, size = nx * nx + ny * ny + nz * nz;
        if (size > most) { most = size; flip = nx * (p[a] - ref[0]) + ny * (p[a + 1] - ref[1]) + nz * (p[a + 2] - ref[2]) < 0; }
    }
    const tri = (i, j, k, made) => { b.t.push(i, j, k); b.m.push(made); b.q.push(layer); };
    for (let i = 0; i < rows; i++) for (let j = 0; j + 1 < nj; j++) {
        const made = mat(i, j);
        if (made === null || made === undefined) continue;
        const a = id(i, j), a1 = id(i, j + 1), c = id(i + 1, j), c1 = id(i + 1, j + 1);
        if (flip) { tri(a, c, a1, made); tri(a1, c, c1, made); } else { tri(a, a1, c, made); tri(a1, c1, c, made); }
    }
}
function ball(b, cx, cy, cz, rx, ry, rz, made, layer, rings, spokes) {
    grid(b, spokes, rings + 1, (i, j) => {
        const lat = Math.PI * j / rings, lon = 2 * Math.PI * i / spokes;
        return [cx + rx * Math.sin(lat) * Math.cos(lon), cy + ry * Math.sin(lat) * Math.sin(lon), cz + rz * Math.cos(lat)];
    }, () => made, layer, { wrap: true, ref: [cx, cy, cz] });
}

/* ---------- a body ---------- */
const BULGE = [[0, 0.93], [0.22, 0.985], [0.5, 1], [0.8, 0.992], [1, 0.975]], NONE = [[0, 0], [1, 0]];
// One body from its proportions `S` (see SEDAN below for what each means). `level`: 0 for one far off, 1, or 2 for
// one that is large in the picture.
function shell(b, S, level) {
    const n = S.n, e = S.end, wide = spline(S.wide), belt = spline(S.belt), bulge = spline(S.bulge || BULGE), crown = spline(S.crown), floor = spline(S.floor);
    const skin = S.paint === undefined ? MAT.paint : S.paint, roll = S.roll === undefined ? 0.025 : S.roll, top = bulge(1);
    // half the width seen from above: the plan is a rectangle whose ends are rounded off over the length `end`
    // (the very end is a point in the middle: a rounding error there would grow under the root and put it off-centre)
    const wp = X => { const u = Math.min(1, Math.max(0, (Math.abs(X) - (1 - e)) / e)); return u > 1 - 1e-9 ? 0 : wide(X) * Math.pow(Math.max(0, 1 - Math.pow(u, n)), 1 / n); };
    const arches = (S.wheels || []).map(x => ({ x: x, ax: S.arch[0], top: S.arch[1] }));
    // the body's lower edge: the sill, and over each wheel the arch
    const low = X => { let z = floor(X); arches.forEach(a => { const d = (X - a.x) / a.ax; if (Math.abs(d) < 1) z = Math.max(z, a.top * Math.sqrt(1 - d * d)); }); return z; };
    // the body side at X, on the left (side 1) or the right (-1), `t` of the way up from its lower edge to the shoulder
    // the ends are no walls: a tail is longest at the height of its bumper and leans in above and below it, and so is a nose
    const pullR = spline(S.rear || NONE), pullF = spline(S.front || NONE);
    const reach = (X, up) => { const u = (Math.abs(X) - (1 - e)) / e; return u <= 0 ? X : X < 0 ? X + pullR(up) * u * u : X - pullF(up) * u * u; };
    const tub = (X, side, t) => { const zs = belt(X), zl = low(X), z = zl + (zs - zl) * t, f = floor(X), up = (z - f) / Math.max(0.05, zs - f); return [reach(X, up), side * wp(X) * bulge(up), z]; };
    // ... and round an end (dir 1 the nose, -1 the tail): phi 0 where the side begins to turn, pi / 2 in the middle of the end
    const endX = (dir, phi) => dir * ((1 - e) + e * Math.pow(Math.sin(phi), 2 / n));
    const end = (dir, side, phi, t) => tub(endX(dir, phi), side, t);
    // the lid: `s` 1 at the left shoulder, 0 in the middle, -1 at the right shoulder. It rolls down into the body side.
    const lidZ = (X, s) => {
        const a = Math.abs(s);
        return belt(X) + roll * (a <= 0.86 ? 1 : Math.sqrt(Math.max(0, 1 - Math.pow((a - 0.86) / 0.14, 2)))) + crown(X) * (a >= 0.86 ? 0 : 0.5 * (1 + Math.cos(Math.PI * a / 0.86)));
    };

    // where the body is cut across: close together round the ends and over the wheels
    // (`mid`: a short body needs fewer cuts; `plain`: a box with flat sides needs hardly any)
    const box = !!S.plain, K = box ? 2 : [3, 4, 6][level], M = box ? 1 : (S.mid || [5, 8, 13])[level], A = [2, 3, 5][level], inner = [];
    for (let k = 1; k < M; k++) inner.push([-(1 - e) + 2 * (1 - e) * k / M, 0]);
    arches.forEach(a => { for (let k = 0; k <= A; k++) inner.push([a.x - a.ax * Math.cos(Math.PI * k / A), 1]); });
    (S.cuts || []).forEach(x => inner.push([x, 1]));
    inner.sort((p, q) => p[0] - q[0]);
    const mid = [];
    inner.forEach(s => {
        if (Math.abs(s[0]) >= 1 - e - 0.004) return;
        const last = mid[mid.length - 1];
        if (last && s[0] - last[0] < 0.014) { if (s[1] > last[1]) mid[mid.length - 1] = s; return; }
        mid.push(s);
    });
    const st = [];
    for (let k = K; k >= 0; k--) st.push(endX(-1, Math.PI / 2 * k / K));
    mid.forEach(s => st.push(s[0]));
    for (let k = 0; k <= K; k++) st.push(endX(1, Math.PI / 2 * k / K));
    const N = st.length;

    /* wheels, each in front of a dark wall that closes its arch */
    const wheels = layerOf(b, 'wheel', RANK.wheel), wells = layerOf(b, 'well', RANK.well);
    arches.forEach(a => [1, -1].forEach(side => {
        const rx = S.wheel[0], rz = S.wheel[1], hy = S.wheel[2], yo = side * (S.track + hy), yi = side * (S.track - hy), seg = [6, 9, 15][level];
        const cut = st.filter(x => x >= a.x - a.ax - 0.001 && x <= a.x + a.ax + 0.001);
        grid(b, cut.length, 2, (i, j) => [cut[i], yi, j ? 0.05 : low(cut[i])], () => MAT.dark, wells, { ref: [a.x, 0, rz], shade: () => 0.3 });
        // from the inside outwards: [how far out from the hub, how far across, what the band from here on is made of]:
        // tread, shoulder, side wall, the rim's lip, its five spokes with the gaps between them, the hub
        const T = MAT.tyre, R = MAT.rim, prof = level === 2 ? [[1, yi, T], [1, yo - side * hy * 0.35, T], [0.9, yo, T], [0.66, yo, R], [0.6, yo - side * hy * 0.2, -1], [0.2, yo - side * hy * 0.12, R], [0, yo - side * hy * 0.12, R]]
            : level ? [[1, yi, T], [1, yo - side * hy * 0.3, T], [0.88, yo, T], [0.62, yo, R], [0, yo - side * hy * 0.1, R]] : [[1, yi, T], [1, yo, T], [0.62, yo, R], [0, yo, R]];
        grid(b, seg, prof.length, (i, j) => { const w = 2 * Math.PI * i / seg; return [a.x + rx * prof[j][0] * Math.cos(w), prof[j][1], rz + rz * prof[j][0] * Math.sin(w)]; },
            (i, j) => (prof[j][2] < 0 ? (i % 3 ? MAT.trim : R) : prof[j][2]), wheels, { wrap: true, ref: [a.x, yi, rz], shade: (i, j) => (prof[j][2] === T ? 0.5 : 0.85) });
    }));

    /* the tub: up the left side from the tail to the nose, and back down the right side */
    const cols = st.map(X => [X, 1]);
    for (let i = N - 2; i >= 1; i--) cols.push([st[i], -1]);
    const up = box ? [0, 0.5, 1] : [[0, 0.3, 0.62, 0.86, 1], [0, 0.2, 0.45, 0.7, 0.9, 1], [0, 0.12, 0.28, 0.46, 0.64, 0.8, 0.92, 1]][level];
    grid(b, cols.length, up.length, (i, j) => tub(cols[i][0], cols[i][1], up[j]), () => skin, layerOf(b, 'tub', RANK.tub), { wrap: true, shade: (i, j, v) => 0.45 + 0.55 * ease(v[2] / 0.32) });

    /* the lid, left out under the cabin */
    const half = box ? [1, 0.93] : [[1, 0.93, 0.5], [1, 0.96, 0.86, 0.45], [1, 0.985, 0.95, 0.88, 0.7, 0.36]][level], across = half.concat([0]).concat(half.slice().reverse().map(v => -v));
    const cab = S.cabin || null;
    if (S.lid !== null) grid(b, N, across.length, (i, j) => [reach(st[i], 1), across[j] * wp(st[i]) * top, lidZ(st[i], across[j])],
        (i, j) => (cab && st[i] > cab.x0 + 0.07 && st[i + 1] < cab.x1 - 0.07 && Math.abs(across[j]) <= 0.61 && Math.abs(across[j + 1]) <= 0.61 ? null : S.lid === undefined ? skin : S.lid), layerOf(b, 'lid', RANK.lid));

    /* the cabin: from its left foot up the side, over the roof, down to its right foot */
    if (cab) {
        // Seen from above, an end of the cabin is rounded off where it stands on the lid (a windscreen rising from a
        // bonnet). Where it is the body's own end (`flush`: [tail, nose]; a van's tail, both ends of a bus) the cabin
        // follows the body right round, and the pane of that end is a side window that goes round with it.
        const roof = spline(cab.roof), flush = cab.flush || [false, false], roofOf = cab.top === undefined ? skin : cab.top;
        const off = d => Math.pow(Math.max(0, 1 - Math.pow(clamp(1 - d / cab.end, 0, 1), 4)), 0.25);
        const round = X => (flush[0] ? 1 : off(X - cab.x0)) * (flush[1] ? 1 : off(cab.x1 - X));
        const sideV = [[0, 0.5, 1], [0, 0.16, 0.84, 1], [0, 0.16, 0.5, 0.84, 1]][level], roofW = [[0.3, 1], [0.12, 0.3, 1], [0.1, 0.3, 0.65, 1]][level];
        const rows = sideV.map(v => [1, 0, v]).concat(roofW.map(w => [1, 1, w])).concat(roofW.slice(0, -1).reverse().map(w => [-1, 1, w])).concat(sideV.slice().reverse().map(v => [-1, 0, v]));
        const point = (X, r) => {
            const k = round(X), yb = wp(X) * top * cab.inset * k, zl = lidZ(X, cab.inset * k) - 0.004, zr = Math.max(zl, roof(X)), h = zr - zl, x = reach(X, 1);
            const zrail = zl + cab.rail * h, yrail = Math.max(yb * 0.55, yb - cab.lean * cab.rail * h);
            // (the side's slight barrel shape ends where the plan runs to a point, or the two sides would part there)
            if (!r[1]) return [x, r[0] * (yb + (yrail - yb) * r[2] + 0.012 * Math.sin(Math.PI * r[2]) * Math.min(1, h * 8) * Math.min(1, yb * 10)), zl + (zrail - zl) * r[2]];
            return [x, r[0] * yrail * (1 - r[2]), zrail + (zr - zrail) * (1 - Math.pow(1 - r[2], 2.2))];
        };
        const seg = [1, 2, 4][level], sun = cab.sun || null, marks = [cab.x0, cab.rt, cab.bp, cab.wt, cab.x1].concat(sun ? [sun[0], sun[1]] : []).sort((p, q) => p - q);
        const keys = marks.filter((x, i, all) => x >= cab.x0 && x <= cab.x1 && (i === 0 || x > all[i - 1] + 0.02)), cx = [];
        if (keys[keys.length - 1] < cab.x1 - 1e-6) keys[keys.length - 1] = cab.x1;
        for (let k = 0; k + 1 < keys.length; k++) for (let q = 0; q < seg; q++) cx.push(keys[k] + (keys[k + 1] - keys[k]) * q / seg);
        if (!flush[0]) cx.push(cab.x0 + cab.end * 0.35);
        if (!flush[1]) cx.push(cab.x1 - cab.end * 0.35);
        if (level === 2 && cab.pillar !== false) cx.push(cab.bp - 0.014, cab.bp + 0.014);
        // a flush end goes round with the body, on the body's own cuts
        st.forEach(x => { if (Math.abs(x) > 1 - e - 1e-6 && x > cab.x0 + 1e-6 && x < cab.x1 - 1e-6 && flush[x < 0 ? 0 : 1]) cx.push(x); });
        cx.sort((p, q) => p - q);
        const cs = cx.filter((x, i) => i === 0 || x - cx[i - 1] > 0.0004);
        cs.push(cab.x1);
        grid(b, cs.length, rows.length, (i, j) => point(cs[i], rows[j]), (i, j) => {
            const X = (cs[i] + cs[i + 1]) / 2, r = rows[j], r2 = rows[j + 1];
            if (r[1] !== r2[1]) return skin;                    // the rail
            if (r[1]) {
                // over the roof: the windscreen, the roof (with a pane of its own, if it has one), the rear window
                if (X > cab.wt) return flush[1] ? roofOf : MAT.glass;
                if (X < cab.rt) return flush[0] ? roofOf : MAT.glass;
                return sun && X > sun[0] && X < sun[1] && Math.min(r[2], r2[2]) >= sun[2] - 1e-6 ? MAT.glass : roofOf;
            }
            // up the side: the door's top edge, the windows between the pillars, the frame
            const v = (r[2] + r2[2]) / 2;
            const pane = (level === 0 || (v > 0.16 && v < 0.84)) && ((X > cab.cp && X < cab.ap) || (flush[1] && X > cab.wt) || (flush[0] && X < cab.rt));
            return !pane ? skin : level === 2 && cab.pillar !== false && Math.abs(X - cab.bp) < 0.014 ? MAT.trim : MAT.glass;
        }, layerOf(b, 'cabin', RANK.cabin));
        // mirrors: before or after the cabin, whichever is nearer
        if (S.mirror && level) [1, -1].forEach(side => ball(b, S.mirror[0], side * (wp(S.mirror[0]) * top + 0.005), belt(S.mirror[0]) + S.mirror[1], 0.04, 0.085, 0.036, skin,
            layerOf(b, 'mirror' + side, RANK.cabin, 'cabin'), level + 2, level * 2 + 4));
    }

    /* panels lying on the tub: lamps, the grille and the intakes, the sills */
    const det = layerOf(b, 'detail', RANK.detail), na = [3, 6, 11][level], nb = level ? 3 : 2;
    const lamp = (L, dir, side, made) => grid(b, na, nb, (i, j) => {
        const a = i / (na - 1), t0 = L.t[0] + (L.taper || 0) * a;
        return end(dir, side, L.phi[0] + (L.phi[1] - L.phi[0]) * a, t0 + (L.t[1] - t0) * j / (nb - 1));
    }, () => made, det);
    // a panel across an end, from one sideways position to another
    const facing = (dir, y, t) => { const c = Math.min(1, Math.abs(y) / wide(dir)); return end(dir, y < 0 ? -1 : 1, Math.acos(Math.pow(c, n / 2)), t); };
    const panel = (P, dir, made) => { const nx = level ? 9 : 3; grid(b, nx, 2, (i, j) => facing(dir, P.y[0] + (P.y[1] - P.y[0]) * i / (nx - 1), P.t[j]), () => made, det); };
    if (S.diffuser && level) panel(S.diffuser, -1, MAT.trim);
    if (S.intake && level) panel(S.intake, 1, MAT.trim);
    if (S.grille) panel(S.grille, 1, MAT.trim);
    if (S.tail) { lamp(S.tail, -1, 1, MAT.tailL); lamp(S.tail, -1, -1, MAT.tailR); }
    // the band between the tail lamps begins where they end
    if (S.bar && S.tail) { const reachY = end(-1, 1, S.tail.phi[1], 0.9)[1]; panel({ y: [-reachY, reachY], t: S.bar.t }, -1, MAT.bar); }
    if (S.head) { lamp(S.head, 1, 1, MAT.headL); lamp(S.head, 1, -1, MAT.headR); }
    if (S.sill && level) [1, -1].forEach(side => { const ns = 7; grid(b, ns, 2, (i, j) => tub(S.sill[0] + (S.sill[1] - S.sill[0]) * i / (ns - 1), side, j ? S.sill[2] : 0), () => MAT.trim, det); });
    // where its lamps are, for the light they throw: the middle of each
    const middle = (L, dir, side) => end(dir, side, (L.phi[0] * 0.4 + L.phi[1] * 0.6), (L.t[0] + (L.taper || 0) * 0.6 + L.t[1]) / 2);
    if (S.tail) b.lamps.tail.push(middle(S.tail, -1, 1), middle(S.tail, -1, -1));
    if (S.head) b.lamps.head.push(middle(S.head, 1, 1), middle(S.head, 1, -1));
}
// Moves what was built from corner `from` on into a part of the model's length, and makes it lower.
function fit(b, from, lamps, x0, x1, zk) {
    for (let i = from * 3; i < b.p.length; i += 3) { b.p[i] = x0 + (b.p[i] + 1) / 2 * (x1 - x0); b.p[i + 2] *= zk; }
    ['tail', 'head'].forEach(k => b.lamps[k].slice(lamps[k]).forEach(v => { v[0] = x0 + (v[0] + 1) / 2 * (x1 - x0); v[2] *= zk; }));
}

/* ---------- proportions ---------- */
// A saloon: a long bonnet, the cabin set back, a short deck.
const SEDAN = { n: 4.5, end: 0.2,                                        // how square the plan's corners are, and how long its rounded ends
    wide: [[-1, 0.9], [-0.6, 0.985], [0, 1], [0.5, 0.99], [1, 0.9]],     // half the width along the length
    // the shoulder: the height of the body side's upper edge, from the tail over the deck and the doors down the bonnet
    belt: [[-1, 0.61], [-0.97, 0.652], [-0.9, 0.668], [-0.7, 0.678], [-0.3, 0.668], [0, 0.656], [0.3, 0.642], [0.6, 0.6], [0.85, 0.548], [0.95, 0.515], [1, 0.49]],
    crown: [[-1, 0.004], [-0.75, 0.012], [0.3, 0.012], [0.6, 0.03], [0.9, 0.022], [1, 0.006]],   // how much higher the lid is in the middle
    floor: [[-1, 0.2], [-0.8, 0.15], [-0.4, 0.115], [0.4, 0.115], [0.85, 0.125], [1, 0.16]],     // the lower edge
    rear: [[0, 0.07], [0.3, 0.01], [0.48, 0], [0.7, 0.012], [1, 0.05]],                          // how far the tail leans in, from its lower edge up to the shoulder
    front: [[0, 0.06], [0.28, 0.005], [0.45, 0], [0.7, 0.02], [1, 0.075]],                       // ... and the nose
    wheels: [-0.6, 0.6], arch: [0.172, 0.525], wheel: [0.143, 0.24, 0.14], track: 0.79,          // axles; arch half length and height; wheel radius along and up, half its width
    cabin: { x0: -0.76, x1: 0.33, end: 0.09, inset: 0.9, lean: 0.5, rail: 0.82,                  // from, to; rounding; how far in from the shoulder; how the side leans in; where the roof begins
        rt: -0.44, bp: -0.1, wt: 0.04, cp: -0.58, ap: 0.25,                                      // rear window's top, middle pillar, windscreen's top, side glass from, to
        sun: [-0.37, -0.03, 0.3],                                                                // a pane in the roof: from, to, how far in from the rail
        roof: [[-0.76, 0.6], [-0.7, 0.735], [-0.6, 0.845], [-0.5, 0.925], [-0.44, 0.96], [-0.3, 0.99], [-0.12, 1], [0.04, 0.985], [0.12, 0.925], [0.22, 0.81], [0.3, 0.71], [0.33, 0.6]] },
    tail: { phi: [0.1, 1.44], t: [0.76, 0.94], taper: 0.08 }, bar: { t: [0.87, 0.905] },
    head: { phi: [0.2, 1.3], t: [0.8, 0.95], taper: 0.05 },
    grille: { y: [-0.34, 0.34], t: [0.44, 0.76] }, intake: { y: [-0.6, 0.6], t: [0.05, 0.28] }, diffuser: { y: [-0.62, 0.62], t: [0, 0.2] },
    sill: [-0.42, 0.42, 0.1], mirror: [0.24, 0.04], cuts: [-0.76, 0.33] };
// A van: a short bonnet and one tall box behind it, windows at the front doors only.
const VAN = { n: 6, end: 0.13, wide: [[-1, 0.96], [0, 1], [0.6, 0.99], [1, 0.9]],
    belt: [[-1, 0.53], [0.45, 0.53], [0.7, 0.5], [0.9, 0.44], [1, 0.4]], crown: [[-1, 0.004], [0.45, 0.006], [0.7, 0.02], [1, 0.006]],
    floor: [[-1, 0.14], [-0.9, 0.11], [0.9, 0.11], [1, 0.14]], rear: [[0, 0.03], [0.3, 0], [1, 0]], front: [[0, 0.05], [0.3, 0.005], [0.5, 0], [1, 0.07]],
    wheels: [-0.6, 0.64], arch: [0.14, 0.345], wheel: [0.125, 0.155, 0.12], track: 0.8,
    cabin: { x0: -1, x1: 0.66, end: 0.07, inset: 1, lean: 0.2, rail: 0.86, flush: [true, false], rt: -0.99, bp: 0.02, wt: 0.36, cp: 0.05, ap: 0.56,
        roof: [[-1, 1], [-0.3, 1], [0.3, 0.99], [0.38, 0.955], [0.52, 0.78], [0.62, 0.6], [0.66, 0.4]] },
    tail: { phi: [0.3, 1], t: [0.42, 0.97] }, head: { phi: [0.25, 1.25], t: [0.7, 0.92], taper: 0.05 },
    grille: { y: [-0.4, 0.4], t: [0.38, 0.64] }, intake: { y: [-0.6, 0.6], t: [0.05, 0.24] }, diffuser: { y: [-0.7, 0.7], t: [0, 0.16] },
    sill: [-0.44, 0.48, 0.1], mirror: [0.5, 0.07], cuts: [0.66] };
// A bus: one box with a band of windows right round.
const BUS = { n: 8, end: 0.07, wide: [[-1, 0.97], [0, 1], [1, 0.97]], belt: [[-1, 0.42], [1, 0.42]], crown: [[-1, 0.004], [1, 0.004]], floor: [[-1, 0.11], [1, 0.11]],
    rear: [[0, 0.012], [0.3, 0], [1, 0]], front: [[0, 0.02], [0.3, 0], [1, 0]],
    wheels: [-0.6, 0.66], arch: [0.105, 0.355], wheel: [0.09, 0.16, 0.1], track: 0.82,
    cabin: { x0: -1, x1: 1, end: 0.04, inset: 1, lean: 0.06, rail: 0.9, flush: [true, true], rt: -0.9945, bp: 0, wt: 0.9945, cp: -0.9, ap: 0.9, pillar: false,
        roof: [[-1, 1], [1, 1]] },
    tail: { phi: [0.3, 1.05], t: [0.5, 0.95] }, head: { phi: [0.3, 1.2], t: [0.38, 0.62] }, grille: { y: [-0.4, 0.4], t: [0.12, 0.3] }, sill: [-0.46, 0.52, 0.1] };
// A lorry is three bodies: a frame on its wheels, a box on the frame, a cab in front of the box.
const FLAT = [[0, 1], [1, 1]];
const FRAME = { n: 10, end: 0.04, wide: [[-1, 0.97], [1, 0.97]], belt: [[-1, 0.3], [1, 0.3]], crown: [[-1, 0], [1, 0]], floor: [[-1, 0.13], [1, 0.13]], bulge: FLAT, roll: 0.004, plain: true, lid: null,
    wheels: [-0.7, -0.46, 0.76], arch: [0.108, 0.285], wheel: [0.095, 0.13, 0.13], track: 0.8, paint: MAT.dark, tail: { phi: [0.03, 0.9], t: [0.4, 0.95] } };
const BOX = { n: 14, end: 0.03, wide: [[-1, 1], [1, 1]], belt: [[-1, 0.975], [1, 0.975]], crown: [[-1, 0], [1, 0]], floor: [[-1, 0.27], [1, 0.27]], bulge: FLAT, roll: 0.02, paint: MAT.cargo, plain: true };
const CAB = { n: 6, end: 0.22, wide: [[-1, 0.97], [0.4, 0.97], [1, 0.9]], belt: [[-1, 0.45], [0.5, 0.45], [1, 0.4]], crown: [[-1, 0.004], [1, 0.004]], floor: [[-1, 0.16], [1, 0.16]], mid: [2, 3, 5],
    front: [[0, 0.06], [0.4, 0], [1, 0.04]],
    cabin: { x0: -0.97, x1: 0.93, end: 0.08, inset: 0.97, lean: 0.14, rail: 0.88, rt: -3, bp: -0.35, wt: 0.42, cp: -0.3, ap: 0.8, pillar: false,
        roof: [[-0.97, 0.3], [-0.92, 0.96], [0, 1], [0.42, 0.97], [0.75, 0.66], [0.93, 0.3]] },
    head: { phi: [0.3, 1.2], t: [0.25, 0.5] }, grille: { y: [-0.45, 0.45], t: [0.3, 0.8] }, mirror: [0.45, 0.2] };

function car(level) { const b = raw(); shell(b, SEDAN, level); return b; }
function van(level) { const b = raw(); shell(b, VAN, level); return b; }
function bus(level) { const b = raw(); shell(b, BUS, level); return b; }
function truck(level) {
    const b = raw(), part = (S, x0, x1, zk) => { const from = b.p.length / 3, lamps = { tail: b.lamps.tail.length, head: b.lamps.head.length }; shell(b, S, level); fit(b, from, lamps, x0, x1, zk); };
    b.groups[0].base = true;                      // the frame and the wheels are under the rest, from wherever it is seen
    part(FRAME, -0.985, 0.72, 1);
    b.groups.push({ base: false }); b.group = 1;
    part(BOX, -1, 0.54, 1);
    b.groups.push({ base: false }); b.group = 2;
    part(CAB, 0.57, 1, 0.86);
    return b;
}
module.exports = { MAT, RANK, car, van, bus, truck, raw, grid, ball, layerOf, spline, SEDAN, VAN, BUS };
