// SPDX-License-Identifier: MIT
// Road Sight 0.9.6 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The vehicle models of the drive view in three dimensions, and the way they reach the screen.
//
// The flat-sided models of drive.js are made of a few four-cornered patches, each in one colour:
// that is why they look boxy. The head unit's own renderer (the app kit's mgu-renderd) can also
// draw triangles with a colour at each corner and blends between them. It has no depth and no
// light of its own: it is a painter. So everything that makes a picture three-dimensional is done
// here, in the app: a model is turned and put into perspective corner by corner, each corner is
// lit by the way its surface faces and by what it mirrors, the triangles turned away are left out,
// the rest are painted from the back to the front, and every outline gets a see-through rim one
// pixel wide, which is what the renderer does not do for triangles: soften their edges.
//
// The bodies themselves are built in body.js (from 0.9.6); people and two-wheelers are made of
// rounded blobs here. Everything is this app's own and copies no maker's model.
//
// Where the triangles go:
// - a recording for the head unit's renderer: written as its triangle command (one colour per
//   corner; the renderer blends). Read from the renderer's source, not seen on a car.
// - a pixel canvas (the previews on a PC): filled here, blended the same way.
// - anything else (the tests' stand-in): one flat triangle each.
// Without the renderer the head unit draws a recording in JavaScript, one flat colour per
// triangle and slowly; drive.js therefore keeps its light models for that case.
const body = require('./road_body.js');
const OP_TRIS = 10;                       // kit/renderd/src/proto.h: n, then (x, y, colour) for each corner
const MAT = body.MAT;
const LIGHT = norm([-0.42, 0.3, 0.86]);   // towards the light: above, a little behind and to the left

function norm(v) { const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function clamp(v, low, high) { return v < low ? low : v > high ? high : v; }

/* ---------- people and two-wheelers: rounded blobs ---------- */
// A mesh under construction: corners (x, y, z in the model's own box: x -1 rear to 1 front,
// y -1 right to 1 left, z 0 ground to 1 top), triangles, and what each triangle is made of.
// `part` says which part is being built; parts are drawn in their order.
function builder() { return { p: [], t: [], m: [], q: [], part: 0 }; }
function corner(b, x, y, z) { b.p.push(x, y, z); return b.p.length / 3 - 1; }
function tri(b, i, j, k, mat) { b.t.push(i, j, k); b.m.push(mat); b.q.push(b.part); }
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
// A wheel: a short cylinder lying across, with a lighter disc in its outer face.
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
// What body.js hands over, from a mesh of blobs: each part is a layer of its own.
function plain(b) {
    const layers = [];
    for (let i = 0; i <= b.part; i++) layers.push({ group: 0, rank: i, floats: -1, rims: true, open: false });
    return { p: b.p, t: b.t, m: b.m, q: b.q, ao: [], layers: layers, groups: [{ base: false }], lamps: { tail: [], head: [] } };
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
    return finish(plain(b));
}
function person() {
    const b = builder();
    blob(b, 0, 0.3, 0.25, 0.3, 0.24, 0.25, MAT.dark, 6, 8); blob(b, 0, -0.3, 0.25, 0.3, 0.24, 0.25, MAT.dark, 6, 8);   // the legs
    blob(b, 0, 0, 0.66, 0.46, 0.72, 0.2, MAT.person, 7, 10);    // the body
    blob(b, 0, 0, 0.93, 0.36, 0.36, 0.07, MAT.person, 6, 8);    // the head
    return finish(plain(b));
}

/* ---------- a finished model ---------- */
// Typed arrays; for each corner the direction its surface faces (the average over the triangles that meet there:
// that makes the shading smooth inside a panel, and a panel's border an edge); the middle of each layer and of each
// group of layers, for the order they are painted in; and every edge with the triangles on its two sides, for the
// outline.
function finish(b) {
    const n = b.p.length / 3, p = new Float32Array(b.p), t = new Uint16Array(b.t), m = new Uint8Array(b.m), q = new Uint8Array(b.q), nm = new Float32Array(n * 3);
    const ao = new Float32Array(n), tris = t.length / 3;
    for (let i = 0; i < n; i++) ao[i] = b.ao[i] === undefined ? 1 : b.ao[i];
    for (let k = 0; k < t.length; k += 3) {
        const a = t[k] * 3, c = t[k + 1] * 3, d = t[k + 2] * 3;
        const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2], vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        [a, c, d].forEach(i => { nm[i] += x; nm[i + 1] += y; nm[i + 2] += z; });
    }
    const L = b.layers.length, G = b.groups.length, mid = new Float32Array(L * 3), gmid = new Float32Array(G * 3), seen = new Float32Array(L), gseen = new Float32Array(G);
    for (let k = 0; k < tris; k++) for (let e = 0; e < 3; e++) {
        const i = t[k * 3 + e] * 3, l = q[k], g = b.layers[l].group;
        mid[l * 3] += p[i]; mid[l * 3 + 1] += p[i + 1]; mid[l * 3 + 2] += p[i + 2]; seen[l]++;
        gmid[g * 3] += p[i]; gmid[g * 3 + 1] += p[i + 1]; gmid[g * 3 + 2] += p[i + 2]; gseen[g]++;
    }
    for (let l = 0; l < L; l++) for (let e = 0; e < 3; e++) mid[l * 3 + e] /= seen[l] || 1;
    for (let g = 0; g < G; g++) for (let e = 0; e < 3; e++) gmid[g * 3 + e] /= gseen[g] || 1;
    // edges: corners at the same place count as one, so that two panels that meet share their edge
    const place = {}, same = new Int32Array(n);
    let places = 0;
    for (let i = 0; i < n; i++) {
        const key = Math.round(p[i * 3] * 4000) + ',' + Math.round(p[i * 3 + 1] * 4000) + ',' + Math.round(p[i * 3 + 2] * 4000);
        if (place[key] === undefined) place[key] = places++;
        same[i] = place[key];
    }
    const found = {}, all = [], list = [];
    for (let k = 0; k < tris; k++) for (let e = 0; e < 3; e++) {
        const a = same[t[k * 3 + e]], c = same[t[k * 3 + (e + 1) % 3]];
        if (a === c) continue;
        const key = a < c ? a * places + c : c * places + a, at = found[key];
        if (at === undefined) { found[key] = all.length; all.push(k, e, -1, 0); } else if (all[at + 2] < 0) { all[at + 2] = k; all[at + 3] = e; }
    }
    // kept: an edge between two triangles of a layer whose outline is softened, and the border of a panel
    for (let at = 0; at < all.length; at += 4) {
        const one = b.layers[q[all[at]]], two = all[at + 2] < 0 ? null : b.layers[q[all[at + 2]]];
        if (two ? one.rims || two.rims : one.open) list.push(all[at], all[at + 1], all[at + 2], all[at + 3]);
    }
    return { n: n, p: p, nm: nm, ao: ao, t: t, m: m, q: q, layers: b.layers, groups: b.groups, mid: mid, gmid: gmid, parts: G, tris: tris,
        edges: new Int32Array(list), lamps: b.lamps, coarse: false };
}
const made = {};
// The model of a kind of road user. `fine`: 0 for one that is small in the picture, 1, or 2 for one that is large;
// false counts as 1 and true as 2.
function modelOf(kind, fine) {
    const blobs = kind === 'pedestrian' || kind === 'bike' || kind === 'cyclist', level = blobs ? 0 : fine === true ? 2 : fine === false || fine === undefined ? 1 : clamp(fine | 0, 0, 2);
    const key = kind + level;
    if (!made[key]) {
        made[key] = kind === 'pedestrian' ? person() : kind === 'bike' ? twoWheeler(false) : kind === 'cyclist' ? twoWheeler(true)
            : finish(kind === 'truck' ? body.truck(level) : kind === 'bus' ? body.bus(level) : kind === 'van' ? body.van(level) : body.car(level));
        made[key].coarse = !blobs && level === 0;         // small in the picture: only its outline is softened, not its panes and lamps
    }
    return made[key];
}
// Where a kind of vehicle has its lamps, in its own box: { tail: [left, right], head: [left, right] }, each [x, y, z].
function lampsOf(kind) { return modelOf(kind, 0).lamps; }

/* ---------- drawing ---------- */
// The colours a model is painted in: [red, green, blue] 0..255 for each material.
// `unlit`: a road user drawn from memory (0.9.5) has no lamps, since nobody knows what they show.
function paints(paint, glass, o, blink, unlit) {
    const tail = o.brake ? [255, 52, 40] : [132, 28, 24], amber = [255, 171, 31], headlamp = [255, 244, 214];
    const flash = side => blink && (o.flash === side || o.flash === 'both');
    const dull = unlit ? [paint[0] * 0.62, paint[1] * 0.62, paint[2] * 0.62] : null;
    // the band of light between the tail lamps is lit on a vehicle that has one (`o.band`), and paint on any other
    const all = [paint, glass, [15, 16, 19], dull || (flash('left') ? amber : tail), dull || (flash('right') ? amber : tail), dull || (flash('left') ? amber : headlamp),
        dull || (flash('right') ? amber : headlamp), unlit ? paint : [172, 179, 189], unlit ? paint : [205, 211, 219], [26, 29, 35], [150, 156, 166],
        unlit ? [paint[0] * 0.4, paint[1] * 0.4, paint[2] * 0.4] : [17, 19, 23], o.band && !unlit ? [255, 84, 70] : paint];
    all.glow = o.band && !unlit ? BAND : GLOW;
    return all;
}
const GLOW = [0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0], BAND = [0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1];     // lamps shine by themselves
// From 0.9.6 a surface is lit the way a painted body is. It takes light from above (a little warm) and from all round
// (cool, less of it low down and inside an arch). And it mirrors: seen straight on a little, seen flat nearly
// everything, as paint and glass do. What it mirrors is the scene's own surroundings: a band of light low over the
// horizon, brightest where the road leads, a dark sky above it and the dark road below. That is what draws a light
// line along a car's shoulder, lets a roof and a bonnet shine towards their far edge, and keeps the flanks dark.
//                paint glass tyre  lamps........  cargo person dark  rim   trim  bar
const FACE = [0.1, 0.13, 0, 0, 0, 0, 0, 0.02, 0.01, 0.02, 0.3, 0.03, 0];       // how much it mirrors seen straight on
const FLAT = [0.9, 0.62, 0.06, 0, 0, 0, 0, 0.2, 0.06, 0.1, 0.5, 0.25, 0];      // ... and how much more seen flat
const SHINE = [0.6, 0.7, 0.03, 0, 0, 0, 0, 0.1, 0.04, 0.05, 0.7, 0.12, 0];    // the glint of the light itself
const SKY = [182, 208, 250];              // the colour of what is mirrored
const STRIDE = 8, RIM = 1.15;             // numbers kept for each corner; the width of the see-through rim in pixels
let buf = { xy: new Float32Array(0), col: new Uint32Array(0), key: new Float64Array(0), face: new Uint8Array(0), order: new Int32Array(0), spare: new Int32Array(0) }, work = new Float32Array(0);
// a corner's colour, worked out once a model for the first material asked of it (most corners have one)
let toned = { mat: new Int8Array(0), col: new Uint32Array(0) };
function room(tris, edges, corners) {
    const most = tris + edges * 2;
    if (buf.col.length < most * 3) {
        buf = { xy: new Float32Array(most * 6), col: new Uint32Array(most * 3), key: new Float64Array(tris + edges), face: new Uint8Array(tris),
            order: new Int32Array(tris + edges), spare: new Int32Array(tris + edges) };
    }
    if (work.length < corners * STRIDE) work = new Float32Array(corners * STRIDE);
    if (toned.mat.length < corners) toned = { mat: new Int8Array(corners), col: new Uint32Array(corners) };
    toned.mat.fill(-1, 0, corners);
}
// The first n of `a` in the order of their keys, the earlier first among equal ones (a merge sort, with `b` as much
// room again): returns the array that holds them, a or b.
function sortBy(a, b, n, key) {
    const RUN = 12;
    for (let lo = 0; lo < n; lo += RUN) {
        const hi = Math.min(n, lo + RUN);
        for (let i = lo + 1; i < hi; i++) {
            const v = a[i], k = key[v];
            let j = i - 1;
            while (j >= lo && key[a[j]] > k) { a[j + 1] = a[j]; j--; }
            a[j + 1] = v;
        }
    }
    for (let width = RUN; width < n; width *= 2) {
        for (let lo = 0; lo < n; lo += 2 * width) {
            const mid = Math.min(n, lo + width), hi = Math.min(n, lo + 2 * width);
            let i = lo, j = mid, o = lo;
            while (i < mid && j < hi) b[o++] = key[a[j]] < key[a[i]] ? a[j++] : a[i++];
            while (i < mid) b[o++] = a[i++];
            while (j < hi) b[o++] = a[j++];
        }
        const t = a; a = b; b = t;
    }
    return a;
}
// Draws one model: `o` is where it stands and how big it is ({ x, y, yaw, len, wid, hgt }), `project`
// turns metres into pixels, `eye` is the viewpoint in metres, `fade` [red, green, blue, amount] what
// distance and fading in do to every colour, `solid` (0..1, 1 when left out) how much of what is behind it the model
// covers: less than 1 for a road user drawn from memory. Returns how many triangles were drawn.
function drawModel(cv, mesh, o, project, eye, colours, fade, solid) {
    const n = mesh.n, p = mesh.p, nm = mesh.nm, t = mesh.t, ao = mesh.ao, cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), hl = o.len / 2, hw = o.wid / 2, hh = o.hgt;
    const edges = mesh.edges, E = edges.length / 4, T = mesh.tris;
    room(T, E, n);
    const w = work;
    for (let i = 0; i < n; i++) {
        const lx = p[i * 3] * hl, ly = p[i * 3 + 1] * hw, lz = p[i * 3 + 2] * hh, X = o.x + lx * cos - ly * sin, Y = o.y + lx * sin + ly * cos;
        const at = project(X, Y, lz);
        if (!at) return 0;                                  // a corner behind the viewpoint: the model is left out whole
        // the way the surface faces, in the model's real proportions, turned with the model
        let ax = nm[i * 3] / hl, ay = nm[i * 3 + 1] / hw, az = nm[i * 3 + 2] / hh;
        const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
        ax /= al; ay /= al; az /= al;
        const wx = ax * cos - ay * sin, wy = ax * sin + ay * cos;
        // towards the viewpoint, from this corner
        let vx = eye[0] - X, vy = eye[1] - Y, vz = eye[2] - lz;
        const vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
        vx /= vl; vy /= vl; vz /= vl;
        const nv = wx * vx + wy * vy + az * vz, seen = nv < 0 ? 0 : nv > 1 ? 1 : nv;
        // what it mirrors lies where the line from the viewpoint goes on after it is turned over at the surface
        const mx = 2 * nv * wx - vx, mz = 2 * nv * az - vz;
        const there = (mz >= 0 ? 0.07 + 0.98 * Math.exp(-mz * mz / 0.075) : 0.04 + 1.01 * Math.exp(mz / 0.06)) * (0.74 + 0.26 * mx);
        let hx = vx + LIGHT[0], hy = vy + LIGHT[1], hz = vz + LIGHT[2];
        const hl2 = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
        hx /= hl2; hy /= hl2; hz /= hl2;
        const lit = Math.max(0, wx * LIGHT[0] + wy * LIGHT[1] + az * LIGHT[2]), glint = Math.max(0, wx * hx + wy * hy + az * hz), open = ao[i], flat = 1 - seen;
        const b = i * STRIDE;
        w[b] = at[0]; w[b + 1] = at[1]; w[b + 2] = at[2];
        w[b + 3] = (0.22 + 0.14 * az) * open;                 // the light from all round
        w[b + 4] = 0.72 * lit * open;                        // the light from above
        // its glint: sharp (to the 90th), with a wide soft one round it (to the 10th), by multiplying
        const g2 = glint * glint, g8 = g2 * g2 * g2 * g2, g10 = g8 * g2, g80 = g10 * g10 * g10 * g10 * g10 * g10 * g10 * g10;
        w[b + 5] = (g80 * g10 + 0.04 * g10) * open;
        w[b + 6] = there * (0.35 + 0.65 * open);             // what is mirrored
        w[b + 7] = flat * flat * flat * flat * flat;         // how flat the surface is seen: the flatter, the more it mirrors
    }
    // the order of painting: a model's groups from the far one to the near one (those marked `base` first, they are
    // under the others), in each group the layers by their rank, in each layer the triangles from far to near
    const groups = mesh.groups, layers = mesh.layers, G = groups.length, L = layers.length, gpos = [], lpos = [], ldepth = [];
    const depthOf = (arr, i) => { const lx = arr[i * 3] * hl, ly = arr[i * 3 + 1] * hw, at = project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, arr[i * 3 + 2] * hh); return at ? at[2] : 0; };
    const far = [];
    for (let g = 0; g < G; g++) far.push(groups[g].base ? 1e9 : depthOf(mesh.gmid, g));
    for (let g = 0; g < G; g++) { let before = 0; for (let h = 0; h < G; h++) if (far[h] > far[g] || (far[h] === far[g] && h < g)) before++; gpos.push(before); }
    for (let l = 0; l < L; l++) ldepth.push(depthOf(mesh.mid, l));
    for (let l = 0; l < L; l++) {
        const f = layers[l].floats;
        lpos.push(gpos[layers[l].group] * 64 + (f >= 0 ? layers[f].rank * 2 + (ldepth[l] > ldepth[f] ? 0 : 2) : layers[l].rank * 2 + 1));
    }
    const xy = buf.xy, col = buf.col, key = buf.key, face = buf.face, q = mesh.q, m = mesh.m;
    let order = buf.order, items = 0;
    for (let k = 0; k < T; k++) {
        const a = t[k * 3] * STRIDE, c = t[k * 3 + 1] * STRIDE, d = t[k * 3 + 2] * STRIDE;
        const area = (w[c] - w[a]) * (w[d + 1] - w[a + 1]) - (w[d] - w[a]) * (w[c + 1] - w[a + 1]);
        face[k] = area < -0.01 ? 1 : 0;                     // turned towards the viewpoint (on screen, y runs down)
        if (!face[k]) continue;
        key[k] = lpos[q[k]] * 1e6 - (w[a + 2] + w[c + 2] + w[d + 2]) / 3;
        order[items++] = k;
    }
    // the outline: an edge with a triangle towards the viewpoint on one side and none, or one turned away, or one made
    // of something else on the other.
    for (let e = 0; e < E; e++) {
        const ka = edges[e * 4], kb = edges[e * 4 + 2], fa = face[ka], fb = kb >= 0 ? face[kb] : 0;
        if (!fa && !fb) continue;
        if (fa && fb && (m[ka] === m[kb] || mesh.coarse)) continue;
        // straight after the triangles it lies between, so that whatever is nearer still covers it
        key[T + e] = Math.max(fa ? key[ka] : -Infinity, fb ? key[kb] : -Infinity) + 1e-5;
        order[items++] = T + e;
    }
    order = sortBy(order, buf.spare, items, key);
    const fr = fade[0], fg = fade[1], fb = fade[2], fk = fade[3], keep = 1 - fk;
    const cover = solid === undefined ? 255 : clamp(Math.round(solid * 255), 0, 255);
    const glows = colours.glow || GLOW;
    const tm = toned.mat, tc = toned.col;
    const tone = (v, mat) => {
        const i = v / STRIDE;
        if (tm[i] === mat) return tc[i];
        const c = shade(v, mat);
        if (tm[i] < 0) { tm[i] = mat; tc[i] = c; }
        return c;
    };
    const shade = (v, mat) => {
        const base = colours[mat];
        let r = base[0], g = base[1], bl = base[2];
        if (!glows[mat]) {
            const round = w[v + 3], above = w[v + 4], mirror = Math.min(1, FACE[mat] + FLAT[mat] * w[v + 7]), own = 1 - 0.75 * mirror, back = w[v + 6] * mirror, add = SHINE[mat] * w[v + 5] * 255;
            r = r * (round * 0.9 + above * 1.03) * own + SKY[0] * back + add;
            g = g * (round * 0.97 + above) * own + SKY[1] * back + add;
            bl = bl * (round * 1.1 + above * 0.94) * own + SKY[2] * back + add;
        }
        r = clamp(r * keep + fr * fk, 0, 255); g = clamp(g * keep + fg * fk, 0, 255); bl = clamp(bl * keep + fb * fk, 0, 255);
        return ((r << 24) | (g << 16) | (bl << 8)) >>> 0;
    };
    let count = 0;
    const put = (x, y, c) => { xy[count * 2] = x; xy[count * 2 + 1] = y; col[count] = c; count++; };
    for (let s = 0; s < items; s++) {
        const item = order[s];
        if (item < T) {
            const mat = m[item];
            for (let e = 0; e < 3; e++) { const v = t[item * 3 + e] * STRIDE; put(w[v], w[v + 1], (tone(v, mat) | cover) >>> 0); }
            continue;
        }
        const e = item - T, own = face[edges[e * 4]] ? 0 : 2, k = edges[e * 4 + own], at = edges[e * 4 + own + 1], mat = m[k];
        const a = t[k * 3 + at] * STRIDE, c = t[k * 3 + (at + 1) % 3] * STRIDE, d = t[k * 3 + (at + 2) % 3] * STRIDE;
        // outwards: across the edge, away from the triangle's third corner
        let ox = w[c + 1] - w[a + 1], oy = w[a] - w[c];
        const ol = Math.sqrt(ox * ox + oy * oy);
        if (ol < 0.5) continue;
        const out = (ox * (w[d] - w[a]) + oy * (w[d + 1] - w[a + 1]) > 0 ? -RIM : RIM) / ol;
        ox *= out; oy *= out;
        const ca = tone(a, mat), cc = tone(c, mat);
        put(w[a], w[a + 1], (ca | cover) >>> 0); put(w[c], w[c + 1], (cc | cover) >>> 0); put(w[c] + ox, w[c + 1] + oy, cc);
        put(w[a], w[a + 1], (ca | cover) >>> 0); put(w[c] + ox, w[c + 1] + oy, cc); put(w[a] + ox, w[a + 1] + oy, ca);
    }
    count /= 3;
    triangles(cv, count, xy, col);
    return count;
}
/* ---------- light and shade without a shape (0.9.5) ---------- */
// The renderer blends the colours of a triangle's corners, and a corner may be see-through. Rings of such triangles
// round a middle make a patch that has no edge at all: a shadow, a lamp's glow, light on the road.
function pack(rgb, a) {
    return ((clamp(Math.round(rgb[0]), 0, 255) << 24) | (clamp(Math.round(rgb[1]), 0, 255) << 16) | (clamp(Math.round(rgb[2]), 0, 255) << 8) | clamp(Math.round(a * 255), 0, 255)) >>> 0;
}
// `at(angle, k)` is the point at that angle, `k` of the way out from the middle (null: not in the picture, and nothing
// is drawn); `levels` are [k, colour] from the middle (k 0) outwards, the colours blending from one ring to the next.
function rings(cv, at, levels, spokes) {
    const n = spokes || 16, pts = [];
    for (let l = 0; l < levels.length; l++) {
        const row = [];
        for (let j = 0; j < n; j++) { const q = at(2 * Math.PI * j / n, levels[l][0]); if (!q || !isFinite(q[0]) || !isFinite(q[1])) return 0; row.push(q); }
        pts.push(row);
    }
    const xy = new Float32Array(n * 2 * (levels.length - 1) * 6), col = new Uint32Array(n * 2 * (levels.length - 1) * 3);
    let c = 0;
    const put = (a, ca, b, cb, d, cd) => {
        xy[c * 6] = a[0]; xy[c * 6 + 1] = a[1]; xy[c * 6 + 2] = b[0]; xy[c * 6 + 3] = b[1]; xy[c * 6 + 4] = d[0]; xy[c * 6 + 5] = d[1];
        col[c * 3] = ca; col[c * 3 + 1] = cb; col[c * 3 + 2] = cd; c++;
    };
    for (let l = 0; l + 1 < levels.length; l++) for (let j = 0; j < n; j++) {
        const k = (j + 1) % n, inner = levels[l][1], outer = levels[l + 1][1];
        put(pts[l][j], inner, pts[l + 1][j], outer, pts[l + 1][k], outer);
        if (levels[l][0] > 0) put(pts[l][j], inner, pts[l + 1][k], outer, pts[l][k], inner);
    }
    triangles(cv, c, xy, col);
    return c;
}
// A soft round light in the picture, in pixels: strongest in the middle, nothing at its rim.
function spot(cv, cx, cy, rx, ry, rgb, a) {
    return rings(cv, (p, k) => [cx + rx * k * Math.cos(p), cy + ry * k * Math.sin(p)], [[0, pack(rgb, a)], [0.38, pack(rgb, a * 0.4)], [1, pack(rgb, 0)]], 14);
}
// A patch lying on the road where `o` stands, turned with it: `hl` and `hw` its half length and half width in metres,
// `ahead` how far its middle lies in front of o's middle.
function onRoad(cv, o, project, hl, hw, levels, ahead, spokes) {
    const cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), off = ahead || 0;
    return rings(cv, (p, k) => {
        const lx = off + hl * k * Math.cos(p), ly = hw * k * Math.sin(p);
        return project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, 0.006);
    }, levels, spokes || 16);
}
// The shade under a vehicle: a wide soft one, and a darker one close under it, which is what makes it stand on the road.
const BLACK = [0, 0, 0];
function shadow(cv, o, project, strength) {
    onRoad(cv, o, project, o.len / 2 + 0.8, o.wid / 2 + 0.6, [[0, pack(BLACK, strength * 0.7)], [0.5, pack(BLACK, strength * 0.62)], [1, pack(BLACK, 0)]], 0, 14);
    onRoad(cv, o, project, o.len / 2 + 0.12, o.wid / 2 + 0.1, [[0, pack(BLACK, strength * 0.75)], [0.72, pack(BLACK, strength * 0.7)], [1, pack(BLACK, 0)]], 0, 14);
}
// A ring of light on the road round a vehicle: faint inside, bright at the ring, nothing beyond it.
function halo(cv, o, project, rgb, a, longer) {
    return onRoad(cv, o, project, o.len * 0.75 + 0.3 + (longer || 0), o.wid * 0.9 + 0.3,
        [[0, pack(rgb, a * 0.16)], [0.68, pack(rgb, a * 0.2)], [0.9, pack(rgb, a)], [1, pack(rgb, 0)]], 0, 24);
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
module.exports = { modelOf, lampsOf, drawModel, shadow, triangles, paints, pack, rings, spot, onRoad, halo, MAT, OP_TRIS, person, twoWheeler };
