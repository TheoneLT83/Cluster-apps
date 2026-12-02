// SPDX-License-Identifier: MIT
// Road Sight 0.9.3 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// Rounded vehicle models for the drive view, and the way they reach the screen.
//
// The flat-sided models of drive.js are made of a few four-cornered patches, each in one colour:
// that is why they look boxy. The head unit's own renderer (the app kit's mgu-renderd) can also
// draw triangles with a colour at each corner and blends between them. A body made of some hundred
// small triangles, each corner lit by the direction its surface faces, then reads as one smooth,
// rounded shape. That is what this module makes: a car as a skin stretched over cross-sections
// (rounded corners, a sloping bonnet, a cabin of glass that rises out of the body, wheel arches,
// wheels), and people and two-wheelers from rounded blobs.
//
// Everything here is this app's own: the shapes are generic, drawn from numbers below, and copy
// no maker's model.
//
// Where the triangles go:
// - a recording for the head unit's renderer: written as its triangle command (one colour per
//   corner; the renderer blends). Read from the renderer's source, not seen on a car.
// - a pixel canvas (the previews on a PC): filled here, blended the same way.
// - anything else (the tests' stand-in): one flat triangle each.
// Without the renderer the head unit draws a recording in JavaScript, one flat colour per
// triangle and slowly; drive.js therefore keeps its light models for that case.
const OP_TRIS = 10;                       // kit/renderd/src/proto.h: n, then (x, y, colour) for each corner
const MAT = { paint: 0, glass: 1, tyre: 2, tailL: 3, tailR: 4, headL: 5, headR: 6, cargo: 7, person: 8, dark: 9, rim: 10 };
const LIGHT = norm([-0.3, 0.34, 0.89]);   // towards the light: above, a little ahead and to the left

function norm(v) { const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function clamp(v, low, high) { return v < low ? low : v > high ? high : v; }
function ease(t) { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); }

/* ---------- building ---------- */
// A mesh under construction: corners (x, y, z in the model's own box: x -1 rear to 1 front,
// y -1 right to 1 left, z 0 ground to 1 top), triangles, and what each triangle is made of.
// A model can be several parts (a lorry's cab and its box): `part` says which one is being built.
function builder() { return { p: [], t: [], m: [], q: [], part: 0 }; }
function corner(b, x, y, z) { b.p.push(x, y, z); return b.p.length / 3 - 1; }
function tri(b, i, j, k, mat) { b.t.push(i, j, k); b.m.push(mat); b.q.push(b.part); }
// A skin over cross-sections. `at(i, j)` gives corner j of section i as [x, y, z]; `matOf(i, j)` what the
// patch between sections i, i+1 and corners j, j+1 is made of. Sections run from the rear to the front,
// corners from the left sill over the top to the right sill.
function skin(b, sections, around, at, matOf) {
    const first = b.p.length / 3;
    for (let i = 0; i < sections; i++) for (let j = 0; j < around; j++) { const q = at(i, j); corner(b, q[0], q[1], q[2]); }
    for (let i = 0; i + 1 < sections; i++) for (let j = 0; j + 1 < around; j++) {
        const a = first + i * around + j, c = a + around, mat = matOf(i, j);
        tri(b, a, a + 1, c, mat); tri(b, a + 1, c + 1, c, mat);
    }
    return first;
}
// Closes an end of a skin: a band inwards from its last section (where the lamps sit), then the
// rest joined to one point in the middle.
function cap(b, first, around, section, x, front, matOf) {
    let y = 0, z = 0;
    const edge = j => first + section * around + j;
    for (let j = 0; j < around; j++) { y += b.p[edge(j) * 3 + 1]; z += b.p[edge(j) * 3 + 2]; }
    y /= around; z /= around;
    const inner = b.p.length / 3;
    for (let j = 0; j < around; j++) corner(b, x, y + (b.p[edge(j) * 3 + 1] - y) * 0.6, b.p[edge(j) * 3 + 2]);   // inwards only, so the band is level
    const mid = corner(b, x, y, z);
    const face = (i, k, l, mat) => (front ? tri(b, i, k, l, mat) : tri(b, k, i, l, mat));
    for (let j = 0; j + 1 < around; j++) {
        face(edge(j), edge(j + 1), inner + j, matOf(j)); face(edge(j + 1), inner + j + 1, inner + j, matOf(j));
        face(inner + j, inner + j + 1, mid, MAT.paint);
    }
    // the lower edge, from one sill across to the other
    const last = around - 1;
    face(edge(last), edge(0), inner + last, MAT.paint); face(edge(0), inner, inner + last, MAT.paint); face(inner + last, inner, mid, MAT.paint);
}
// A rounded blob: centre, radii, material.
function blob(b, cx, cy, cz, rx, ry, rz, mat, rings, spokes) {
    const R = rings || 6, S = spokes || 8, first = b.p.length / 3;
    for (let i = 0; i <= R; i++) for (let j = 0; j < S; j++) {
        const lat = Math.PI * i / R, lon = 2 * Math.PI * j / S;
        corner(b, cx + rx * Math.sin(lat) * Math.cos(lon), cy + ry * Math.sin(lat) * Math.sin(lon), cz + rz * Math.cos(lat));
    }
    for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) {
        const a = first + i * S + j, n = first + i * S + (j + 1) % S;
        tri(b, a, a + S, n, mat); tri(b, n, a + S, n + S, mat);
    }
}
// A wheel: a short cylinder lying across the car, with a lighter disc in its outer face.
function wheel(b, cx, cy, cz, rx, rz, half, side) {
    const S = 10, outer = cy + side * half, inner = cy - side * half, ring = [], back = [], hub = [];
    for (let j = 0; j < S; j++) {
        const a = 2 * Math.PI * j / S, x = Math.cos(a), z = Math.sin(a);
        ring.push(corner(b, cx + rx * x, outer, cz + rz * z)); back.push(corner(b, cx + rx * x, inner, cz + rz * z));
        hub.push(corner(b, cx + rx * 0.62 * x, outer + side * 0.004, cz + rz * 0.62 * z));
    }
    const mid = corner(b, cx, outer + side * 0.006, cz);
    for (let j = 0; j < S; j++) {
        const n = (j + 1) % S, flip = side > 0;
        const face = (i, k, l, mat) => (flip ? tri(b, i, l, k, mat) : tri(b, i, k, l, mat));
        face(ring[j], back[j], ring[n], MAT.tyre); face(ring[n], back[j], back[n], MAT.tyre);     // the tread
        face(ring[n], hub[n], ring[j], MAT.tyre); face(ring[j], hub[n], hub[j], MAT.tyre);         // the tyre's side
        face(hub[n], mid, hub[j], MAT.rim);
    }
}
// Finishes a mesh: typed arrays, and for each corner the direction its surface faces (the average
// over the triangles that meet there), which is what makes the shading smooth.
function finish(b) {
    const n = b.p.length / 3, p = new Float32Array(b.p), t = new Uint16Array(b.t), m = new Uint8Array(b.m), nm = new Float32Array(n * 3);
    for (let k = 0; k < t.length; k += 3) {
        const a = t[k] * 3, c = t[k + 1] * 3, d = t[k + 2] * 3;
        const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2], vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        [a, c, d].forEach(i => { nm[i] += x; nm[i + 1] += y; nm[i + 2] += z; });
    }
    // the middle of each part: whole parts are drawn far to near, and the triangles of a part likewise
    const parts = b.part + 1, mid = new Float32Array(parts * 3), seen = new Float32Array(parts);
    for (let k = 0; k < m.length; k++) for (let e = 0; e < 3; e++) {
        const i = t[k * 3 + e] * 3, q = b.q[k];
        mid[q * 3] += p[i]; mid[q * 3 + 1] += p[i + 1]; mid[q * 3 + 2] += p[i + 2]; seen[q]++;
    }
    for (let q = 0; q < parts; q++) for (let e = 0; e < 3; e++) mid[q * 3 + e] /= seen[q] || 1;
    return { n: n, p: p, nm: nm, t: t, m: m, q: new Uint8Array(b.q), mid: mid, parts: parts, tris: t.length / 3 };
}

/* ---------- the shapes ---------- */
// A car body: `s` holds its proportions (all in the model's box). The same skin makes a saloon, an
// estate-like van and a bus, by where the cabin starts and ends and how upright it is.
function body(b, s, sections, x0, x1) {
    const J = 21, half = (J - 1) / 2;
    const xs = [];
    for (let i = 0; i < sections; i++) xs.push(Math.sin((i / (sections - 1) - 0.5) * Math.PI));   // closer together towards the ends
    const shape = X => {
        const u = Math.max(0, (Math.abs(X) - (1 - s.round)) / s.round), bend = 1 - Math.sqrt(Math.max(0, 1 - u * u));
        const W = 1 - s.taper * bend;                                         // half-width: the corners are rounded off
        let deck = s.belt + (X > s.screen ? -s.bonnet * ease((X - s.screen) / (1 - s.screen)) : 0) + (X < s.tail ? s.boot * ease((s.tail - X) / 0.3) : 0);
        deck *= 1 - s.drop * bend;                                            // and the ends are rounded down
        const up = X < s.roof0 ? ease((X - s.rear) / (s.roof0 - s.rear)) : X > s.roof1 ? ease((s.screen - X) / (s.screen - s.roof1)) : 1;
        let sill = s.clear;                                                   // the lower edge rises over each wheel
        s.wheels.forEach(w => { const d = (X - w) / s.arch; if (Math.abs(d) < 1) sill = Math.max(sill, s.clear + s.archUp * Math.sqrt(1 - d * d)); });
        return { W: W, deck: deck, up: clamp(up, 0, 1), sill: sill };
    };
    const at = (i, j) => {
        const X = xs[i], f = shape(X), side = j <= half ? 1 : -1, k = j <= half ? j : J - 1 - j;   // k: 0 sill .. 10 middle of the top
        const x = x0 + (x1 - x0) * (X + 1) / 2;
        let y, z;
        if (k === 0) { y = f.W * 0.95; z = f.sill; }
        else if (k === 1) { y = f.W; z = f.sill + 0.62 * (f.deck - 0.075 - f.sill); }
        else if (k === 2) { y = f.W; z = f.deck - 0.075; }
        else if (k === 3) { y = f.W - 0.03; z = f.deck - 0.02; }
        else {
            const t = (k - 4) / 6, flat = [(f.W - 0.11) * (1 - t), f.deck + 0.012 * (1 - (1 - t) * (1 - t))];
            const base = f.W - s.inset, top = f.W - s.lean, tall = 1 - f.deck;
            const cabin = [[base, 0], [base - 0.22 * (base - top), 0.3], [base - 0.6 * (base - top), 0.66], [top, 0.93], [top * 0.7, 0.985], [top * 0.36, 0.998], [0, 1]][k - 4];
            const wide = Math.min(1, f.up * 1.7);
            y = flat[0] + (cabin[0] - flat[0]) * wide; z = flat[1] + (f.deck + cabin[1] * tall - flat[1]) * f.up;
        }
        return [x, side * y, z];
    };
    const matOf = (i, j) => {
        const X = (xs[i] + xs[i + 1]) / 2, up = shape(X).up, left = j <= half - 1, k = Math.min(left ? j : J - 2 - j, 9);
        // the lamps reach round the corners onto the sides
        if (k === 1 && s.lamps !== false && X < -0.93) return left ? MAT.tailL : MAT.tailR;
        if (k === 1 && s.lamps !== false && X > 0.94) return left ? MAT.headL : MAT.headR;
        if (k < 4) return MAT.paint;
        if (up > 0.06 && up < 0.95) return X > 0 || s.rearGlass !== false ? MAT.glass : MAT.paint;   // the windscreen and the rear window, right across
        if (up >= 0.96 && k <= 6 && X > s.glassFrom && X < s.glassTo) return MAT.glass;   // the side windows
        return MAT.paint;
    };
    const first = skin(b, sections, J, at, matOf);
    const lamp = (left, right) => j => { const k = j <= half - 1 ? j : J - 2 - j; return k === 1 && s.lamps !== false ? (j <= half - 1 ? left : right) : MAT.paint; };
    cap(b, first, J, 0, x0, false, lamp(MAT.tailL, MAT.tailR));
    cap(b, first, J, sections - 1, x1, true, lamp(MAT.headL, MAT.headR));
}
const SALOON = { round: 0.2, taper: 0.2, drop: 0.2, belt: 0.6, bonnet: 0.1, boot: 0.03, screen: 0.36, tail: -0.55, rear: -0.72, roof0: -0.3, roof1: 0.02,
    inset: 0.08, lean: 0.31, clear: 0.14, arch: 0.2, archUp: 0.3, wheels: [-0.6, 0.62], glassFrom: -1, glassTo: 1 };
const VAN = { round: 0.13, taper: 0.14, drop: 0.1, belt: 0.48, bonnet: 0.12, boot: 0, screen: 0.66, tail: -2, rear: -0.985, roof0: -0.93, roof1: 0.4,
    inset: 0.03, lean: 0.14, clear: 0.11, arch: 0.15, archUp: 0.2, wheels: [-0.6, 0.66], glassFrom: 0.06, glassTo: 1, rearGlass: false };
const BUS = { round: 0.06, taper: 0.1, drop: 0.05, belt: 0.36, bonnet: 0, boot: 0, screen: 0.985, tail: -2, rear: -0.985, roof0: -0.95, roof1: 0.94,
    inset: 0.02, lean: 0.06, clear: 0.1, arch: 0.07, archUp: 0.12, wheels: [-0.62, 0.7], glassFrom: -0.93, glassTo: 0.93 };
function wheels(b, s, rx, rz, half, x0, x1) {
    s.wheels.forEach(w => [1, -1].forEach(side => wheel(b, x0 + (x1 - x0) * (w + 1) / 2, side * (1 - half - 0.03), rz, rx, rz, half, side)));
}
function car(detail) { const b = builder(); wheels(b, SALOON, 0.145, 0.225, 0.12, -1, 1); body(b, SALOON, detail, -1, 1); return finish(b); }
function van(detail) { const b = builder(); wheels(b, VAN, 0.125, 0.15, 0.11, -1, 1); body(b, VAN, detail, -1, 1); return finish(b); }
function bus(detail) { const b = builder(); wheels(b, BUS, 0.045, 0.16, 0.1, -1, 1); body(b, BUS, detail, -1, 1); return finish(b); }
// A lorry: a cab like a short van at the front, a rounded box behind it, a dark frame and wheels below.
function truck(detail) {
    const b = builder(), cab = 0.42;
    const plain = { round: 0.03, taper: 0.03, drop: 0.02, belt: 0.99, bonnet: 0, boot: 0, screen: 2, tail: -2, rear: -3, roof0: -3, roof1: 3, inset: 0, lean: 0, clear: 0.27,
        arch: 0.01, archUp: 0, wheels: [], glassFrom: 2, glassTo: 2, lamps: false };
    const frame = Object.assign({}, plain, { belt: 0.3, clear: 0.12, lamps: true });
    [[-0.72, 1], [-0.52, 1], [0.72, 1]].forEach(w => [1, -1].forEach(side => wheel(b, w[0], side * 0.84, 0.13, 0.055, 0.13, 0.13, side)));
    const before = b.m.length;
    body(b, frame, 6, -0.98, 0.7);
    b.part = 1;
    for (let i = before; i < b.m.length; i++) if (b.m[i] === MAT.paint) b.m[i] = MAT.dark;
    const box = b.m.length;
    body(b, plain, 8, -1, 1 - cab - 0.04);
    for (let i = box; i < b.m.length; i++) if (b.m[i] === MAT.paint) b.m[i] = MAT.cargo;
    const front = Object.assign({}, VAN, { belt: 0.4, clear: 0.13, rear: -0.97, roof0: -0.9, roof1: 0.3, screen: 0.9, bonnet: 0.02, wheels: [], glassFrom: -0.2, lean: 0.1, lamps: false, rearGlass: false });
    const start = b.p.length;
    b.part = 2;
    body(b, front, Math.max(8, detail >> 1), 1 - cab, 1);
    for (let i = start + 2; i < b.p.length; i += 3) b.p[i] *= 0.86;   // the cab is lower than the box
    return finish(b);
}
// A motorbike or a bicycle with its rider: `slim` for the bicycle.
function twoWheeler(slim) {
    const b = builder(), w = slim ? 0.1 : 0.22;
    [-0.7, 0.7].forEach(x => [1, -1].forEach(side => wheel(b, x, 0, slim ? 0.2 : 0.21, slim ? 0.3 : 0.29, slim ? 0.2 : 0.21, slim ? 0.06 : 0.16, side)));
    blob(b, 0, 0, slim ? 0.3 : 0.36, slim ? 0.6 : 0.72, w, slim ? 0.05 : 0.13, MAT.dark, 5, 8);
    b.part = 1;
    blob(b, -0.12, 0, 0.6, 0.2, 0.52, 0.2, MAT.person, 6, 8);     // the rider, leaning forward
    blob(b, 0.02, 0, 0.74, 0.16, 0.42, 0.13, MAT.person, 5, 8);
    blob(b, 0.1, 0, 0.92, 0.11, 0.3, 0.08, MAT.person, 5, 8);     // the head
    return finish(b);
}
function person() {
    const b = builder();
    blob(b, 0, 0.3, 0.25, 0.3, 0.24, 0.25, MAT.dark, 6, 8); blob(b, 0, -0.3, 0.25, 0.3, 0.24, 0.25, MAT.dark, 6, 8);   // the legs
    blob(b, 0, 0, 0.66, 0.46, 0.72, 0.2, MAT.person, 7, 10);    // the body
    blob(b, 0, 0, 0.93, 0.36, 0.36, 0.07, MAT.person, 6, 8);    // the head
    return finish(b);
}
const made = {};
// The model of a kind of road user; `fine` for one that is large in the picture.
function modelOf(kind, fine) {
    const key = kind + (fine ? '+' : '');
    if (!made[key]) made[key] = kind === 'pedestrian' ? person() : kind === 'bike' ? twoWheeler(false) : kind === 'cyclist' ? twoWheeler(true)
        : kind === 'truck' ? truck(fine ? 18 : 12) : kind === 'bus' ? bus(fine ? 22 : 12) : kind === 'van' ? van(fine ? 24 : 14) : car(fine ? 30 : 16);
    return made[key];
}

/* ---------- drawing ---------- */
// The colours a model is painted in: [red, green, blue] 0..255 for each material, and how shiny it is.
function paints(paint, glass, o, blink) {
    const tail = o.brake ? [255, 52, 40] : [118, 26, 22], amber = [255, 171, 31], headlamp = [255, 244, 214];
    const flash = side => blink && (o.flash === side || o.flash === 'both');
    return [paint, glass, [16, 18, 22], flash('left') ? amber : tail, flash('right') ? amber : tail, flash('left') ? amber : headlamp, flash('right') ? amber : headlamp,
        [172, 179, 189], [205, 211, 219], [28, 31, 37], [92, 99, 110]];
}
const GLOW = [0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0];           // lamps shine by themselves
const SHINE = [0.22, 0.8, 0.04, 0, 0, 0, 0, 0.1, 0.05, 0.05, 0.3];
let buf = { xy: new Float32Array(0), col: new Uint32Array(0), key: new Float32Array(0), order: [] }, work = new Float32Array(0);
function room(tris, corners) {
    if (buf.xy.length < tris * 6) { buf = { xy: new Float32Array(tris * 6), col: new Uint32Array(tris * 3), key: new Float32Array(tris), order: [] }; }
    if (work.length < corners * 7) work = new Float32Array(corners * 7);
}
// Draws one model: `o` is where it stands and how big it is ({ x, y, yaw, len, wid, hgt }), `project`
// turns metres into pixels, `eye` is the viewpoint in metres, `fade` [red, green, blue, amount] what
// distance and fading in do to every colour. Returns how many triangles were drawn.
function drawModel(cv, mesh, o, project, eye, colours, fade) {
    const n = mesh.n, p = mesh.p, nm = mesh.nm, t = mesh.t, cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), hl = o.len / 2, hw = o.wid / 2, hh = o.hgt;
    room(mesh.tris, n);
    const w = work;
    // towards the viewpoint, from the model's middle: for the glint on glass and paint
    let vx = eye[0] - o.x, vy = eye[1] - o.y, vz = eye[2] - hh / 2;
    const vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
    vx /= vl; vy /= vl; vz /= vl;
    let hx = vx + LIGHT[0], hy = vy + LIGHT[1], hz = vz + LIGHT[2];
    const hl2 = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    hx /= hl2; hy /= hl2; hz /= hl2;
    for (let i = 0; i < n; i++) {
        const lx = p[i * 3] * hl, ly = p[i * 3 + 1] * hw, lz = p[i * 3 + 2] * hh;
        const q = project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, lz);
        if (!q) return 0;                                   // a corner behind the viewpoint: the model is left out whole
        // the way the surface faces, in the model's real proportions, turned with the model
        let ax = nm[i * 3] / hl, ay = nm[i * 3 + 1] / hw, az = nm[i * 3 + 2] / hh;
        const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
        ax /= al; ay /= al; az /= al;
        const wx = ax * cos - ay * sin, wy = ax * sin + ay * cos;
        const lit = Math.max(0, wx * LIGHT[0] + wy * LIGHT[1] + az * LIGHT[2]), glint = Math.max(0, wx * hx + wy * hy + az * hz);
        const b = i * 7;
        w[b] = q[0]; w[b + 1] = q[1]; w[b + 2] = q[2];
        w[b + 3] = (0.34 + 0.56 * lit + 0.1 * (0.5 + 0.5 * az)) * (0.72 + 0.28 * ease(lz / 0.55));   // light, darker towards the ground
        w[b + 4] = Math.pow(glint, 28);
        w[b + 5] = 0.5 + 0.5 * az;                           // how much sky the surface faces
    }
    // how far each part's middle is
    const partAt = [];
    for (let q = 0; q < mesh.parts; q++) {
        const lx = mesh.mid[q * 3] * hl, ly = mesh.mid[q * 3 + 1] * hw, at = project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, mesh.mid[q * 3 + 2] * hh);
        partAt.push(at ? at[2] : 0);
    }
    // the triangles turned towards the viewpoint: far parts first, and in each part the far triangles first
    const xy = buf.xy, col = buf.col, key = buf.key, order = buf.order;
    let count = 0;
    order.length = 0;
    for (let k = 0; k < mesh.tris; k++) {
        const a = t[k * 3] * 7, c = t[k * 3 + 1] * 7, d = t[k * 3 + 2] * 7;
        const area = (w[c] - w[a]) * (w[d + 1] - w[a + 1]) - (w[d] - w[a]) * (w[c + 1] - w[a + 1]);
        if (area >= -0.01) continue;                        // turned away from the viewpoint (on screen, y runs down)
        key[k] = partAt[mesh.q[k]] * 1000 + (w[a + 2] + w[c + 2] + w[d + 2]) / 3;
        order.push(k); count++;
    }
    order.sort((i, j) => key[j] - key[i]);
    const fr = fade[0], fg = fade[1], fb = fade[2], fk = fade[3], keep = 1 - fk;
    for (let s = 0; s < count; s++) {
        const k = order[s], mat = mesh.m[k], base = colours[mat], glow = GLOW[mat], shine = SHINE[mat], glass = mat === MAT.glass;
        for (let e = 0; e < 3; e++) {
            const v = t[k * 3 + e] * 7, light = glow ? 1 : w[v + 3], add = (glow ? 0 : shine * w[v + 4] * 255) + (glass ? 34 * w[v + 5] : 0);
            const r = clamp((base[0] * light + add) * keep + fr * fk, 0, 255), g = clamp((base[1] * light + add) * keep + fg * fk, 0, 255), bl = clamp((base[2] * light + add) * keep + fb * fk, 0, 255);
            xy[(s * 3 + e) * 2] = w[v]; xy[(s * 3 + e) * 2 + 1] = w[v + 1];
            col[s * 3 + e] = ((r << 24) | (g << 16) | (bl << 8) | 255) >>> 0;
        }
    }
    triangles(cv, count, xy, col);
    return count;
}
// A soft dark patch on the road under a vehicle: dark in the middle, nothing at its rim.
function shadow(cv, o, project, strength) {
    const S = 14, cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), hl = o.len / 2 + 0.55, hw = o.wid / 2 + 0.45, xy = new Float32Array(S * 6), col = new Uint32Array(S * 3);
    const mid = project(o.x, o.y, 0.006), dark = clamp(Math.round(strength * 255), 0, 255) >>> 0;
    if (!mid) return;
    const rim = j => { const a = 2 * Math.PI * j / S, lx = hl * Math.cos(a), ly = hw * Math.sin(a); return project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, 0.006); };
    for (let j = 0; j < S; j++) {
        const a = rim(j), b = rim(j + 1);
        if (!a || !b) return;
        xy.set([mid[0], mid[1], a[0], a[1], b[0], b[1]], j * 6);
        col[j * 3] = dark; col[j * 3 + 1] = 0; col[j * 3 + 2] = 0;
    }
    triangles(cv, S, xy, col);
}

/* ---------- to the screen ---------- */
function hex(c) { const s = (c >>> 0).toString(16); return '#' + '00000000'.slice(s.length) + s; }
// `count` triangles: corner positions in xy (two numbers each), corner colours in col (0xRRGGBBAA).
function triangles(cv, count, xy, col) {
    if (!count) return;
    if (typeof cv.triangles === 'function') { cv.triangles(count, xy, col); return; }
    if (typeof cv._grow === 'function' && cv.u && cv.f && typeof cv.n === 'number') {   // a recording for the head unit's renderer
        cv._grow(2 + count * 9);
        const u = cv.u, f = cv.f;
        let i = cv.n;
        u[i++] = OP_TRIS; u[i++] = count;
        for (let v = 0; v < count * 3; v++) { f[i++] = xy[v * 2]; f[i++] = xy[v * 2 + 1]; u[i++] = col[v]; }
        cv.n = i;
        return;
    }
    if (cv.d && cv.w && cv.h && cv.d.length === cv.w * cv.h * 4) { fill(cv, count, xy, col); return; }   // a pixel canvas
    for (let k = 0; k < count; k++) {                          // anything else: one flat colour for each triangle
        const a = [xy[k * 6], xy[k * 6 + 1]], b = [xy[k * 6 + 2], xy[k * 6 + 3]], c = [xy[k * 6 + 4], xy[k * 6 + 5]];
        const one = col[k * 3], two = col[k * 3 + 1], three = col[k * 3 + 2];
        const mean = s => Math.round((((one >>> s) & 255) + ((two >>> s) & 255) + ((three >>> s) & 255)) / 3);
        cv.quad([a, b, c, c], hex(((mean(24) << 24) | (mean(16) << 16) | (mean(8) << 8) | mean(0)) >>> 0));
    }
}
// Fills triangles into a pixel canvas, blending the three corner colours across each one, as a
// graphics chip does. Pixels are taken at their centres; edges are not softened.
function fill(cv, count, xy, col) {
    const W = cv.w, H = cv.h, d = cv.d;
    for (let k = 0; k < count; k++) {
        const x0 = xy[k * 6], y0 = xy[k * 6 + 1], x1 = xy[k * 6 + 2], y1 = xy[k * 6 + 3], x2 = xy[k * 6 + 4], y2 = xy[k * 6 + 5];
        const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        if (!isFinite(area) || Math.abs(area) < 1e-6) continue;
        const left = Math.max(0, Math.floor(Math.min(x0, x1, x2))), right = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
        const top = Math.max(0, Math.floor(Math.min(y0, y1, y2))), bottom = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
        const c0 = col[k * 3], c1 = col[k * 3 + 1], c2 = col[k * 3 + 2];
        for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
            const px = x + 0.5, py = y + 0.5;
            const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area, w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area, w2 = 1 - w0 - w1;
            if (w0 < 0 || w1 < 0 || w2 < 0) continue;
            const part = s => ((c0 >>> s) & 255) * w0 + ((c1 >>> s) & 255) * w1 + ((c2 >>> s) & 255) * w2;
            const a = part(0) / 255, at = (y * W + x) * 4;
            d[at] = part(24) * a + d[at] * (1 - a); d[at + 1] = part(16) * a + d[at + 1] * (1 - a); d[at + 2] = part(8) * a + d[at + 2] * (1 - a);
            d[at + 3] = Math.max(d[at + 3], Math.round(a * 255));
        }
    }
}
module.exports = { modelOf, drawModel, shadow, triangles, paints, MAT, OP_TRIS, car, van, bus, truck, person, twoWheeler };
