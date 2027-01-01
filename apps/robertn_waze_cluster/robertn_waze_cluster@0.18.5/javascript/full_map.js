// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * full_map - the fullscreen map (setting clusterFull) over the cluster's Map view: BMW's own dials, turn signals,
 * bottom strip stay; over them (target `panel`, 1920 x 720) Waze's map between the dials (MAP_HOST) and image layers of
 * the cluster renderer, each where
 * BMW's own sits. The right-side pages, the corner readings and their places follow Cluster+ (chyiz/idrive7-cluster-plus,
 * GPL-3.0, measured on the car); the cluster hides its own right-side widget while anything is drawn outside the map.
 *
 *   speed      the car's real speed in `unit` ('km/h', 'mph'; null: none, with neither BMW's line over it nor its shade)
 *              in place of BMW's number on the left
 *   corner     the engine oil and coolant temperatures in the bottom left corner
 *   soc        a hybrid's battery charge in the bottom right corner
 *   logo       with Hide logo on the cluster, black round BMW's badge (top middle): the cover cluster-render holds over
 *              the badge is black, and this is black round it and the eDrive badge under it, under the map, so it shows
 *              only where the map's edge fades out
 *   mlogo      the model's logo over the map, top middle, under the driver camera's window (MLOGO_RECT)
 *   widget     in the engine speed's dial on the right, one of the pages chosen (WIDGETS), the BC button going to the
 *              next: Now Playing (the album art, the title, the artist; its timeline a layer of
 *              its own), Live consumption (the fuel used now and on average), Tyre pressure & alerts (the four tyres against their targets; while a tyre is low or the
 *              gearbox hot, that alert in their place until the BC button dismisses it), Trip & powertrain (fuel used
 *              now and on average, the engine oil and coolant, the gearbox oil, the fuel range, a hybrid's electric range), Power & torque (two bars filling up)
 *
 * With `m` (setting mLook) all of it is drawn as an M car's cluster has it (m_look.js), with the M setup over the speed
 * (`setup`: { engine, chassis, steering }).
 *
 * Every layer is drawn again only when what it shows changed (each has a key); the speed at most SPEED_HZ a second,
 * the page's values WIDGET_HZ (another page at once), the song's time once a second and its bar each BAR_S.
 *
 *   const fm = new FullMap({ log });
 *   fm.update({ speed, unit, oil, coolant, soc, hideLogo, mLogo, page, pages, alert, widget: { ... }, widgetKey, song });
 *   fm.close();
 */
const { ClusterRender } = require('./cluster_render_client.js');
const { Canvas } = require('./kit/canvas');
const { count } = require('./cpu_report.js');
const mLogo = require('./m_logo.js'), { isLogo } = mLogo;
const MLOOK = require('./m_look.js');
const { COLD_C } = require('./cluster_panel.js');

const W = 1920, H = 720;
/* The speed left in the map, as BMW's Map view has it: BMW's line (LINE: its row, height, the gap's start, its end)
 * from the dial's edge, under it the number's right end at NUM_RIGHT, its baseline at BASE, the unit after it. */
const SPEED_RECT = { x: 368, y: 336, w: 340, h: 112 }, NUM_RIGHT = 152, BASE = 100;
const LINE = { y: 9, h: 5, gap: 236, end: 322 };
/* The number's and the unit's sizes, the unit's place from the number's end and its baseline over it (BMW's Map view,
 * measured from the owner's photos of both, 2026-12-01). */
/* A soft black shade under the speed (a layer of its own under it, drawn once): its rect, and the shade in it. */
/* The shade under the page on the right (a layer of its own under it): it follows what the page draws, whatever page
 * it is - dark over the page's text, art and bars and FULL px round them, fading out over FADE px more (outlineShade).
 * Worked out on a grid of CELL px from the page's own pixels each time they change. */
// down to the gear's window (GEAR_WIN), not into it
const WIDGET_SHADE_RECT = { x: 1064, y: 8, w: 796, h: 648 };
// every shade at its darkest: 60% black
const SHADE_PEAK = 153;
const WIDGET_GLOW = { cell: 8, grow: 3, radius: 10, lo: 0.015, hi: 0.3, peak: SHADE_PEAK, alpha: 40 };
/* The shade under the speed, the widgets' way (outlineShade): round the number and its unit (SPEED_DARK, the panel's
 * px for three digits, a digit's width each; speedDark() for the number shown), smooth on every side, in a layer of its own drawn once. */
// the cruise control, the limiter and the steering wheel symbol, above the speed (assist_state.js)
const ASSIST_RECT = { x: 368, y: 262, w: 340, h: 64 };
const SPEED_SHADE_RECT = { x: 200, y: 208, w: 600, h: 384 };
// the route's arrival time, and the time and distance left, on the speed's line (dest_info.js); the assistance moved up
// over it (ASSIST_UP) while it shows
const DEST_RECT = { x: 368, y: 302, w: 340, h: 40 };
const ASSIST_UP = Object.assign({}, ASSIST_RECT, { y: DEST_RECT.y - ASSIST_RECT.h });
const SPEED_DARK = { x: 322, y: 366, w: 278, h: 68 };
/* SPEED_DARK for a number of n characters: from DARK_IN px before its first one to the unit's end. */
const DARK_IN = 27;
function speedDark(n) {
    const x = SPEED_RECT.x + NUM_RIGHT - n * digitW(new Canvas(1, 1)) - DARK_IN;
    return Object.assign({}, SPEED_DARK, { x, w: SPEED_DARK.x + SPEED_DARK.w - x });
}
const SPEED_GLOW = Object.assign({}, WIDGET_GLOW, { radius: 7, hi: 0.35 });
const NUM_SIZE = 93, UNIT_SIZE = 32, UNIT_DX = 17, UNIT_UP = 48;
/* The black round the badge's cover: LOGO_RECT, black inside LOGO_CORE (its px) and fading out over LOGO_FADE px
 * (the badge measured from the owner's photo of an M60i, 2026-12-02). */
// black from the cluster's top (the sensor) down over the eDrive badge under it, into the map's faded top edge;
// its sides come in LOGO_SLANT px from top to bottom, as the badge's do, clear of the dials' 260 and 80
const LOGO_RECT = { x: 700, y: 0, w: 520, h: 136 }, LOGO_CORE = { x: 16, y: 0, w: 488, h: 120, r: 24 }, LOGO_FADE = 16;
const LOGO_SLANT = 72;
/* The model's logo (m_logo.js) over the map: MLOGO_H px high in the middle of MLOGO_RECT, where the car's own logo sits
 * on clusters with the driver camera. */
const MLOGO_H = 28, MLOGO_RECT = { x: 800, y: 138, w: 320, h: 64 };
/* The smallest box holding every pixel that differs between RGBA images a and b (w x h), or null: the same. */
function changedBox(a, b, w, h) {
    const A = new Uint32Array(a.buffer, a.byteOffset, w * h), B = new Uint32Array(b.buffer, b.byteOffset, w * h);
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) {
        const row = y * w;
        let first = -1;
        for (let x = 0; x < w; x++) if (A[row + x] !== B[row + x]) { first = x; break; }
        if (first < 0) continue;
        let last = first;
        for (let x = w - 1; x > first; x--) if (A[row + x] !== B[row + x]) { last = x; break; }
        if (y < y0) y0 = y;
        y1 = y;
        if (first < x0) x0 = first;
        if (last > x1) x1 = last;
    }
    return y1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
/* The rows of box out of an RGBA image w wide, packed. */
function boxPixels(px, w, box) {
    const out = Buffer.allocUnsafe(box.w * box.h * 4);
    for (let y = 0; y < box.h; y++) px.copy(out, y * box.w * 4, ((box.y + y) * w + box.x) * 4, ((box.y + y) * w + box.x + box.w) * 4);
    return out;
}
/* Where no layer of ours may be: BMW's gear window (the D and its gear, bottom right; x 1380-1460, y 656-720 on the
 * owner's and others' clusters). A layer of any app over it, even a clear one, makes the cluster black out a box of
 * its own beside it (the "black box") and cuts the gear. Every layer's rect is checked (clearOf) before it is made:
 * one over it is not made, and logged once. */
const KEEP_OUT = [{ name: 'gear window', x: 1380, y: 656, w: 80, h: 64 }];
const GEAR_WIN = KEEP_OUT[0];
/* The keep-out zone rect r overlaps, or null. */
function keepOutOf(r) {
    return KEEP_OUT.find((k) => r.x < k.x + k.w && r.x + r.w > k.x && r.y < k.y + k.h && r.y + r.h > k.y) || null;
}
const CORNER_RECT = { x: 8, y: 643, w: 116, h: 66 };
const SOC_RECT = { x: 1816, y: 646, w: 98, h: 66 };
const WIDGET_RECT = { x: 1244, y: 88, w: 536, h: 520 };
/* Where the cluster draws its Check Control pop-ups on the panel (vucko-adv/apps' Zeiger, CCM_WINDOW): while it lists a
 * message (update's checkControl), a cut-out there lets the pop-up show through every layer, the map's bottom edge too. */
const CCM_WINDOW = { x: 697, y: 595, w: 525, h: 125 };
/* Power & torque: two bands along the rev dial's inner edge (the ">" of BMW's right dial, as Cluster+ draws its
 * efficiency meter): RIM, in the page, the corner where its upper edge (slope up) meets its lower one (slope down),
 * rounded over `round` px. Power on the outside (BANDS[0]), torque inside it, each `inset` px in from the edge and `w`
 * wide, a space between them; both from BAND.bottom (0) up to BAND.top (the top of the scale), their ends level. The empty bands are drawn
 * with the page; their fill and the drive's most a shader on the renderer (an effect layer each, bandFs), given only
 * the fraction at every car sample (no pixels sent). Each value right of its band at its fill's top, in POWER_VALUES (at
 * most POWER_HZ a second); torque's in the space between the bands. */
const RIM = { x: 342, y: 220, up: 0.84, down: 0.58, round: 40 };
const BAND = { top: 112, bottom: 340 }, POWER_HZ = 10;
const BANDS = [{ inset: 0, w: 28 }, { inset: 140, w: 28 }];
/* The edge's x at y in the page, and its slope (dx / dy). */
function rimX(y) {
    const u = RIM.x + RIM.up * (y - RIM.y), l = RIM.x - RIM.down * (y - RIM.y), d = u - l;
    return 0.5 * (u + l) - 0.5 * Math.sqrt(d * d + RIM.round * RIM.round);
}
function rimSlope(y) {
    const u = RIM.x + RIM.up * (y - RIM.y), l = RIM.x - RIM.down * (y - RIM.y), d = u - l;
    return 0.5 * (RIM.up - RIM.down) - 0.5 * d * (RIM.up + RIM.down) / Math.sqrt(d * d + RIM.round * RIM.round);
}
/* Band i's box in the page: { x, y, w, h }, a few px round it. */
function bandBox(i) {
    const b = BANDS[i];
    let lo = Infinity, hi = -Infinity;
    for (let y = BAND.top; y <= BAND.bottom; y++) { lo = Math.min(lo, rimX(y) - b.inset - b.w); hi = Math.max(hi, rimX(y) - b.inset); }
    const x = Math.floor(lo) - 6, y = BAND.top - 4;
    return { x, y, w: Math.ceil(hi) + 6 - x, h: BAND.bottom + 4 - y };
}
/* Where a point (px in the page) is on band i: t up it (0 its bottom, 1 its top), d in from its outer side (px, across
 * it), its width. */
function bandAt(i, x, y) {
    const b = BANDS[i], k = 1 / Math.sqrt(1 + Math.pow(rimSlope(y), 2));
    return { t: (BAND.bottom - y) / (BAND.bottom - BAND.top), d: (rimX(y) - b.inset - x) * k, w: b.w };
}
/* Band i's fill and the most this drive, on the renderer: u_fill and u_peak (0 to 1, the peak < 0: none); the same shape
 * as bandAt, smoothed over a pixel (high precision where the GPU has it: the page's px go past half-float steps); both in BMW's rev colours (red near the top), lighter to the outside,
 * a bright line on the fill's top. */
function bandFs(i) {
    const b = BANDS[i], box = bandBox(i), f = (v) => (Number.isInteger(v) ? v + '.0' : String(v)), H = BAND.bottom - BAND.top;
    const colour = M ? `vec3 c = mix(vec3(0.98, 0.62, 0.16), vec3(0.98, 0.42, 0.1), smoothstep(0.0, 0.4, t));
    c = mix(c, vec3(0.94, 0.2, 0.1), smoothstep(0.4, 0.75, t));
    c = mix(c, vec3(0.86, 0.05, 0.09), smoothstep(0.75, 1.0, t));` : `vec3 c = mix(vec3(0.23, 0.42, 0.88), vec3(0.36, 0.63, 1.0), smoothstep(0.0, 0.35, t));
    c = mix(c, vec3(0.55, 0.45, 0.95), smoothstep(0.35, 0.6, t));
    c = mix(c, vec3(0.78, 0.33, 0.8), smoothstep(0.6, 0.8, t));
    c = mix(c, vec3(0.88, 0.27, 0.45), smoothstep(0.8, 0.92, t));
    c = mix(c, vec3(0.94, 0.2, 0.22), smoothstep(0.92, 1.0, t));`;
    return `#version 100
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform float u_fill;
uniform float u_peak;
void main() {
    float x = ${f(box.x)} + v_uv.x * ${f(box.w)}, y = ${f(box.y)} + v_uv.y * ${f(box.h)};
    float u = ${f(RIM.x)} + ${f(RIM.up)} * (y - ${f(RIM.y)}), l = ${f(RIM.x)} - ${f(RIM.down)} * (y - ${f(RIM.y)}), dd = u - l;
    float q = sqrt(dd * dd + ${f(RIM.round * RIM.round)});
    float s = 0.5 * ${f(RIM.up - RIM.down)} - 0.5 * dd * ${f(RIM.up + RIM.down)} / q;
    float d = (0.5 * (u + l) - 0.5 * q - ${f(b.inset)} - x) / sqrt(1.0 + s * s);
    float t = (${f(BAND.bottom)} - y) / ${f(H)};
    float band = clamp(d - 1.5, 0.0, 1.0) * clamp(${f(b.w)} - 1.5 - d, 0.0, 1.0) * clamp(t * ${f(H)} - 0.5, 0.0, 1.0);
    float fill = band * clamp((u_fill - t) * ${f(H)} + 0.5, 0.0, 1.0);
    ${colour}
    c *= mix(1.18, 0.78, clamp(d / ${f(b.w)}, 0.0, 1.0));
    float cap = u_fill > 0.01 ? band * clamp(1.5 - abs((u_fill - t) * ${f(H)} - 1.0), 0.0, 1.0) : 0.0;
    c = mix(c, vec3(0.92, 0.96, 1.0), 0.6 * cap);
    float pk = u_peak < 0.0 ? 0.0 : clamp(1.6 - abs(t - u_peak) * ${f(H)}, 0.0, 1.0) * clamp(d + 4.5, 0.0, 1.0) * clamp(${f(b.w)} + 4.5 - d, 0.0, 1.0);
    vec4 o = vec4(c, max(fill, cap));
    gl_FragColor = mix(o, vec4(0.95, 0.96, 0.98, 1.0), pk);
}`;
}
const POWER_VALUES = (() => {
    let lo = Infinity, hi = -Infinity;
    for (let y = BAND.top; y <= BAND.bottom; y++) { lo = Math.min(lo, rimX(y) - BANDS[1].inset); hi = Math.max(hi, rimX(y)); }
    const x = WIDGET_RECT.x + Math.floor(lo) + 2, y = WIDGET_RECT.y + BAND.top - 16;
    return { x, y, w: WIDGET_RECT.x + Math.ceil(hi) + 84 - x, h: BAND.bottom - BAND.top + 32 };
})();
/* Now Playing's art and the middle of what is under it; the timeline under the artist, as its two layers: the time (drawn
 * again each second) over the bar (each BAR_S seconds, or paused or not). The title and the artist: the widest, their
 * baselines, their sizes from the largest; a title too long for the page in its own layer (TITLE_RECT). As large as BMW's own media
 * widget. */
const BAR_S = 2, TITLE_BASE = 36;
const MEDIA = { art: { x: 126, y: 128, side: 124 }, titleW: 304, title: 300, titles: [36, 33, 31, 29], artist: 334, artists: [28, 25, 22], bar: { dy: 348, w: 280 } };
const ART = MEDIA.art, MID = ART.x + ART.side / 2, TITLE_W = MEDIA.titleW;
const TITLE_RECT = { x: WIDGET_RECT.x + MID - TITLE_W / 2, y: WIDGET_RECT.y + MEDIA.title - TITLE_BASE, w: TITLE_W, h: 48 };
const TIMELINE = { x: WIDGET_RECT.x + MID - MEDIA.bar.w / 2, y: WIDGET_RECT.y + MEDIA.bar.dy, w: MEDIA.bar.w, h: 52 };
const TIME_NUM = { x: TIMELINE.x + TIMELINE.w - 160, y: TIMELINE.y, w: 160, h: 28 };
const TIME_BAR = { x: TIMELINE.x, y: TIMELINE.y + 28, w: TIMELINE.w, h: TIMELINE.h - 28 };
/* Waze over the cluster between BMW's dials, under these layers: from dial to dial and from under the dials' top
 * numbers (over BMW's logo) down to the bottom strip; Waze's middle rows, sized a multiple of 4 so it can go packed; its
 * edges faded into BMW's picture over MAP_FEATHER px, in the owner's outline (2026-12-01): an oval, rounded MAP_SHAPE at
 * the corners, less soft bites round BMW's speed limit signs (bottom left) and its eDRIVE (right) (cluster-render's
 * shaped host; an older one fades a plain rectangle). No layer near BMW's gear (by D): any there leaves a black box
 * over the right-side widget in D until the next D/S change (cluster-render 0.6.27, measured on the car). */
// over BMW's eDrive logo, the oval's corners clear of the dials' numbers (the left 100, the right 40), down to the speed limit sign
// (the owner's photos, 2026-12-01); the page's shade starts at SHADE_TOP, under the right dial's numbers
// the left edge clear of the left dial's numbers, the right one on the rev dial's inner rim under eDRIVE (2026-12-04); the
// source cropped as much, so the map keeps its scale. On the owner's blue line (grid photo, 2026-12-04 17:36): from the
// left dial's 60 to the rev dial's 0, from under the dials' top numbers down to the info bar; Waze's whole width, its
// middle rows cropped to the host's shape
// (the owner's line, 2026-12-04 18:05: the map's edge on it at the sides, so the dials' numbers stay clear; top y 104,
// bottom y 616; 1548 wide, not 1549, a multiple of 4 so it can go packed)
const MAP_HOST = { x: 189, y: 104, w: 1548, h: 512 }, MAP_SRC = { src_x: 0, src_y: 60, src_w: 1088, src_h: 360 };
/* Turn View's or Side view's camera (main.js, want.cam): in the map's place, its shape and size (Side view's copy is
 * the hosted video; Turn View draws into the host's rect, its slot file 'turnview'), the speed kept, the page gone
 * meanwhile; back as before when the camera goes. CAM_SRC: Side view's picture (1088x372 of it seen) cropped to the
 * map's shape. */
const CAM_SRC = { src_x: 38, src_y: 18, src_w: 1012, src_h: 336 };
const MAP_FEATHER = 40, SHADE_TOP = 140;
/* The cluster's map slot (target `map`, 1088 x 480) kept black under the hosted map, so BMW's own map stays parked
 * behind it instead of showing round Waze's faded edges (an effect layer: nothing uploaded). */
const COVER = { x: 0, y: 0, w: 1088, h: 480 };
const COVER_FS = `#version 100
precision mediump float;
void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }`;
// the top corners wide (clear of the dials' top numbers; the right one on the rev dial's inner rim), the bottom ones
// tight (more map by Power %); bites on the owner's red line (photo, 2026-12-04): stepped round BMW's speed limit
// signs (the speedometer's km/h, over the signs, two steps down to the info bar), round at the rev dial's eDRIVE;
// the map fades in from the bites over BITE_FEATHER px (cluster-render 0.9.4)
const BITE_FEATHER = 24;
// The map's edge on the owner's line (grid photos, 2026-12-04 18:05 and 18:15), faded inward, clear of the dials'
// numbers. The top left corner is a wide ellipse, close to the owner's straight line past the speedometer's 100 and 140
// (from x 233, y 268 to x 423, y 135; within about 14 px).
const MAP_SHAPE = { radius: 548, radius_y: 256, radius_right: 420, radius_right_y: 256, radius_bottom: 230, radius_bottom_y: 256,
    bite_feather: BITE_FEATHER, bite_radius: 40,
    // stepped round BMW's speed limit signs: the edge at y 528 over x 430-589 (the SET left of the upper one
    // too, over the speedometer's 0), at y 554 to x 671
    bite_x: 430, bite_y: 528, bite_w: 159, bite_h: 220,
    bite2_x: 495, bite2_y: 554, bite2_w: 176, bite2_h: 200, bite2_radius: 20,
    // the bottom left at y 582, clear of the speedometer's 20 and 0
    bite3_x: 150, bite3_y: 582, bite3_w: 345, bite3_h: 100, bite3_radius: 10,
    // the dent round the rev dial's eDRIVE and its 0
    bite4_x: 1660, bite4_y: 300, bite4_w: 200, bite4_h: 38, bite4_radius: 34,
    // round the bottom right, left of the rev dial's info (photo, 2026-12-09)
    bite5_x: 1411, bite5_y: 567, bite5_w: 160, bite5_h: 70, bite5_radius: 30 };
/* The map's edge moved in Developer options (settings fullEdgeLeft ... fullEdgeCornerRight): each edge px outward
 * (l, r, t, b, all of them by all), the top left and right corners' radius px larger (cl, cr); all 0, MAP_HOST and
 * MAP_SHAPE as they are. */
const EDGE_KEYS = ['l', 'r', 't', 'b', 'all', 'cl', 'cr'];
/* The cut-outs (bites) by number, 1 to BITES (cluster-render's six): { x, y, w, h, r } in panel px, r its corners'
 * radius; null, none. BITE_KEY: the shape's keys of cut-out n. */
const BITES = 6, BITE_KEY = (n) => (n === 1 ? 'bite_' : 'bite' + n + '_');
const DEFAULT_BITES = Array.from({ length: BITES }, (_, i) => {
    const p = BITE_KEY(i + 1), S = MAP_SHAPE;
    return S[p + 'w'] && S[p + 'h'] ? { x: S[p + 'x'], y: S[p + 'y'], w: S[p + 'w'], h: S[p + 'h'], r: S[p + 'radius'] || S.bite_radius } : null;
});
/* A saved list of cut-outs made safe: BITES entries, each null or whole numbers, its corner on the panel (w, h 8 to the
 * panel's size: one may reach past its edge, as cut-out 1 does). */
function cleanBites(list) {
    if (!Array.isArray(list)) return null;
    const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(typeof v === 'number' && isFinite(v) ? v : lo)));
    return Array.from({ length: BITES }, (_, i) => {
        const b = list[i];
        if (!b || typeof b !== 'object') return null;
        const x = n(b.x, 0, W - 8), y = n(b.y, 0, H - 8);
        return { x, y, w: n(b.w, 8, W), h: n(b.h, 8, H), r: n(b.r, 0, 200) };
    });
}
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
/* The map's place, source and shape: cuts { limit, edrive }, one false, no bites round BMW's speed limit signs or its
 * eDRIVE / READY (LIMIT_BITES, EDRIVE_BITES), the map over them (false: neither); adj, the edge moved (EDGE_KEYS). The source keeps the map's scale where Waze's picture
 * holds it, so the streets stay where they were; past the picture (the default already shows its whole width), the
 * picture fitted, its shape kept; bites, the cut-outs (cleanBites; left out, DEFAULT_BITES); m, between an M car's dials
 * (m_look.js HOST, SHAPE and its BITES). code and cuts: the edge and the
 * cut-outs in lines to send (edgeCode, bitesCode). */
/* The cut-outs, by their place in the list, that go with the settings fullSigns (the speed limit signs) and fullEdrive off. */
const LIMIT_BITES = [0, 1], EDRIVE_BITES = [3];
const cutsOf = (c) => (c && typeof c === 'object' ? { limit: c.limit !== false, edrive: c.edrive !== false } : { limit: c !== false, edrive: c !== false });
/* The cut-outs in the list that cuts leaves out. */
const offBites = (cuts) => { const c = cutsOf(cuts); return (c.limit ? [] : LIMIT_BITES).concat(c.edrive ? [] : EDRIVE_BITES); };
const defaultBites = (m) => (m ? MLOOK.BITES : DEFAULT_BITES);
function mapGeom(cutouts, adj, bites, m) {
    const a = {}, off = offBites(cutouts);
    EDGE_KEYS.forEach((k) => { a[k] = Math.round(num(adj && adj[k]) / 2) * 2; });
    const shape = Object.assign({}, MAP_SHAPE, m ? MLOOK.SHAPE : null), list = cleanBites(bites) || defaultBites(m);
    for (let n = 1; n <= BITES; n++) ['x', 'y', 'w', 'h', 'radius'].forEach((k) => delete shape[BITE_KEY(n) + k]);
    list.forEach((b, i) => {
        if (!b || off.indexOf(i) >= 0) return;
        const p = BITE_KEY(i + 1);
        Object.assign(shape, { [p + 'x']: b.x, [p + 'y']: b.y, [p + 'w']: b.w, [p + 'h']: b.h });
        // cut-out 1's corners: bite_radius, the others' default; the others their own where it differs
        if (!i) shape.bite_radius = Math.max(1, b.r);
        else if (Math.max(1, b.r) !== shape.bite_radius) shape[p + 'radius'] = Math.max(1, b.r);
    });
    const R = MAP_HOST, S = MAP_SRC, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const B = m ? MLOOK.HOST : R;
    let x0 = clamp(B.x - a.l - a.all, 0, W - 64), x1 = clamp(B.x + B.w + a.r + a.all, x0 + 64, W);
    let y0 = clamp(B.y - a.t - a.all, 0, H - 64), y1 = clamp(B.y + B.h + a.b + a.all, y0 + 64, H);
    // a multiple of 4 each way (packed), shrunk from the right and the bottom
    x1 = x0 + ((x1 - x0) & ~3); y1 = y0 + ((y1 - y0) & ~3);
    const host = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const k = R.w / S.src_w, even = (v) => Math.round(v / 2) * 2;
    let src = { src_x: even(S.src_x + (x0 - R.x) / k), src_y: even(S.src_y + (y0 - R.y) / k), src_w: even(host.w / k), src_h: even(host.h / k) };
    if (src.src_x < 0 || src.src_y < 0 || src.src_x + src.src_w > 1088 || src.src_y + src.src_h > 480) {
        const f = Math.max(k, host.w / 1088, host.h / 480), sw = Math.min(1088, even(host.w / f)), sh = Math.min(480, even(host.h / f));
        src = { src_x: even((1088 - sw) / 2), src_y: clamp(even(240 - sh / 2), 0, 480 - sh), src_w: sw, src_h: sh };
    }
    shape.radius = Math.max(20, shape.radius + a.cl);
    shape.radius_right = Math.max(20, shape.radius_right + a.cr);
    const code = edgeCode(host, shape), cuts = bitesCode(list);
    return { key: (m ? 'M ' : '') + 'off' + off.join() + ' ' + code + ' ' + cuts, host, src, shape, code, cuts, cutouts: list };
}
/* The cut-outs as one line: each number with x,y,w,h,r; a removed one left out. */
function bitesCode(list) {
    return 'CUT ' + list.map((b, i) => (b ? `${i + 1}:${b.x},${b.y},${b.w},${b.h},${b.r}` : null)).filter(Boolean).join(' ');
}
/* The edge as one line: the host's rect and the top corners' radii. */
function edgeCode(host, shape) {
    return `EDGE x${host.x} y${host.y} w${host.w} h${host.h} r${shape.radius} rr${shape.radius_right}`;
}
// the geometry mapFade and the grid follow: FullMap's, set when its setting changes
let geom = mapGeom(true, null);
/* How much of the map shows at panel pixel (x, y), 0 to 1: cluster-render's shape_fade (kit/yuv_atlas.cpp) for
 * MAP_HOST and MAP_SHAPE, so a shade over the map stops where the map does and leaves BMW's dials clear. */
const smooth = (e, v) => { const t = clamp(v / e, 0, 1); return t * t * (3 - 2 * t); };
function roundBox(px, py, cx, cy, hx, hy, rx, ry) {
    rx = Math.max(rx, 0.5); ry = Math.max(ry, 0.5);
    const qx = Math.abs(px - cx) - hx + rx, qy = Math.abs(py - cy) - hy + ry;
    if (qx > 0 && qy > 0) { const kx = qx / rx, ky = qy / ry, l = Math.hypot(kx, ky); return (l - 1) * l / Math.hypot(kx / rx, ky / ry); }
    return Math.max(qx - rx, qy - ry);
}
const bitesOf = (S) => [1, 2, 3, 4, 5, 6].map((n) => (n === 1 ? 'bite_' : 'bite' + n + '_')).filter((p) => S[p + 'w'] && S[p + 'h'])
    .map((p) => ({ x: S[p + 'x'], y: S[p + 'y'], w: S[p + 'w'], h: S[p + 'h'], r: S[p + 'radius'] || S.bite_radius }));
/* g: mapGeom()'s; the current one when left out */
function mapFade(px, py, g) {
    g = g || geom;
    const S = g.shape, R = g.host, MAP_BITES = g.bites || (g.bites = bitesOf(S)), hx = R.w / 2, hy = R.h / 2, cx = R.x + hx, cy = R.y + hy;
    let rx = S.radius, ry = S.radius_y || S.radius;
    if (S.radius_bottom && py > cy) { rx = S.radius_bottom; ry = S.radius_bottom_y || S.radius_bottom; }
    else if (S.radius_right && px > cx) { rx = S.radius_right; ry = S.radius_right_y || S.radius_right; }
    let a = smooth(MAP_FEATHER, -roundBox(px, py, cx, cy, hx, hy, Math.min(rx, hx), Math.min(ry, hy)));
    if (a <= 0 || !MAP_BITES.length) return a;
    let d = Infinity;
    for (const b of MAP_BITES) {
        const bx = b.w / 2, by = b.h / 2;
        d = Math.min(d, roundBox(px, py, b.x + bx, b.y + by, bx, by, Math.min(b.r, bx), Math.min(b.r, by)));
    }
    return a * smooth(S.bite_feather || MAP_FEATHER, d);
}
/* mapFade over a layer's rect, worked out once per shape (0 to 255 a pixel; a shade drawn again reads it): on a grid of
 * FADE_STEP px, blended between its points (the fade is 24 px wide at least), exact in the cells the map starts in, so a new shape costs the car's CPU a
 * fraction of a second, not seconds with the app's screen hidden. The last FADE_KEEP masks kept: a setting turned back
 * finds its masks. */
const FADE_MASKS = new Map(), FADE_STEP = 4, FADE_KEEP = 12;
function fadeMask(R) {
    const k = geom.key + ':' + R.x + ',' + R.y + ',' + R.w + ',' + R.h;
    let m = FADE_MASKS.get(k);
    if (m) return m;
    const S = FADE_STEP, gw = Math.ceil(R.w / S) + 1, gh = Math.ceil(R.h / S) + 1, gv = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) gv[j * gw + i] = mapFade(R.x + i * S + 0.5, R.y + j * S + 0.5);
    m = new Uint8Array(R.w * R.h);
    for (let y = 0; y < R.h; y++) {
        const j = Math.floor(y / S), ty = (y - j * S) / S, r0 = j * gw, r1 = r0 + gw;
        for (let x = 0; x < R.w; x++) {
            const i = Math.floor(x / S), tx = (x - i * S) / S, a = gv[r0 + i], b = gv[r0 + i + 1], c = gv[r1 + i], d = gv[r1 + i + 1];
            // a cell the map's edge starts in: worked out exactly, so nothing shows where the map is not
            const v = !(a && b && c && d) && (a || b || c || d) ? mapFade(R.x + x + 0.5, R.y + y + 0.5)
                : (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
            m[y * R.w + x] = Math.round(255 * v);
        }
    }
    if (FADE_MASKS.size >= FADE_KEEP) FADE_MASKS.delete(FADE_MASKS.keys().next().value);
    FADE_MASKS.set(k, m);
    return m;
}
/* waze-on-cluster's settings that send a hosted map with less upload (its README, "Experimental"): asked of its patchd
 * (it owns features.conf) when the fullscreen map turns on, main.js. */
const MAP_FEATURES = { always_packed: 1, hosted_vpp_scale: 1 };
const SPEED_HZ = 8, WIDGET_HZ = 2;
const COL = {
    white: '#f2f5fa', cyan: '#38c7ff', icy: '#5bc8ff', soft: '#9ec5eb', tag: '#7fb8f0', grey: '#b4bcc6', amber: '#ffb347',
    red: '#ef4444', outline: [2, 6, 12, 150], divider: [80, 125, 175, 120], track: [36, 56, 78, 175], tile: [16, 28, 46, 235],
    rim: [68, 112, 160, 180], purple: '#b35cff',
};
/* The M look on or off (setting mLook): COL's accents and what is drawn M's way below follow it. */
const COL_OWN = Object.assign({}, COL);
let M = false;
function setM(on) { M = !!on; Object.assign(COL, COL_OWN, M ? MLOOK.COL : null); }
const glowRgb = () => (M ? MLOOK.GLOW : [56, 178, 246]);
/* The pages the BC button goes through, in this order (each on with its setting, main.js). */
const WIDGETS = ['media', 'fuel', 'tyres', 'trip', 'power'];
/* Colder than COLD_C: blue (not warmed up). Engine oil hotter than OIL_HOT, gearbox oil than GEARBOX_HOT: amber; coolant
 * than COOLANT_HOT: red. */
const OIL_HOT = 118, COOLANT_HOT = 108, GEARBOX_HOT = 105;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const deg = (v) => (isNum(v) ? Math.round(v) + '°C' : '--°C');

/* The cluster's own lettering, near enough (fonts/woc-bmw*.json: Barlow): Bold for the speed and numbers, SemiBold for
 * titles and units, Medium for other words; a character none of them has (Greek, Cyrillic, CJK) takes the kit's font
 * of its script for the whole line (kit/runtime/fonts.js). */
const BMW_FONT = { bold: 'woc-bmw', num: 'woc-bmw-num', label: 'woc-bmw-text' };
function face(s, o) {
    const f = BMW_FONT[(o && o.font) || 'label'];
    return f ? Object.assign({}, o, { font: f }) : o;
}
/* Text with a soft dark outline: eight copies round it, a circle's (r px, 1.5 from 26 px up), each partly see-through, so
 * the outline fades out at its edge. */
function outlined(cv, s, x, y, size, col, o) {
    const opt = face(s, Object.assign({ literal: true }, o || {})), r = size >= 26 ? 1.5 : 1, d = r * Math.SQRT1_2;
    [[-r, 0], [r, 0], [0, -r], [0, r], [-d, -d], [d, -d], [-d, d], [d, d]].forEach(([dx, dy]) => cv.text(s, x + dx, y + dy, size, COL.outline, opt));
    cv.text(s, x, y, size, col, opt);
}
/* Text with a soft shadow (over the map). */
function clean(cv, s, x, y, size, col, o) {
    const opt = face(s, Object.assign({ literal: true }, o || {}));
    cv.text(s, x + 1, y + 2, size, [2, 5, 10, 185], opt);
    cv.text(s, x, y, size, col, opt);
}
/* A line under a header, fading out to both ends. */
function rule(cv, x, y, w) {
    const c = COL.divider;
    for (let i = 0; i < w; i++) cv.fillRect(x + i, y, 1, 2, [c[0], c[1], c[2], Math.round(c[3] * Math.min(1, Math.sin(Math.PI * (i + 0.5) / w) * 1.6))]);
}
/* The first of sizes the text fits w at, else the smallest cut with '...'. */
function fitLine(cv, s, w, sizes, font) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    const width = (t, size) => cv.textWidth(t, size, face(t, { font, literal: true }));
    for (const size of sizes) if (width(s, size) <= w) return { text: s, size };
    const size = sizes[sizes.length - 1], cps = Array.from(s);
    while (cps.length > 3 && width(cps.join('').trim() + '...', size) > w) cps.pop();
    return { text: cps.join('').trim() + '...', size, long: true };
}
/* What m_look.js draws with. */
const mTools = { outlined, fitLine, shade, COL };
/* A soft round glow of rgb, strongest in the middle. */
function glowAt(cv, cx, cy, r, rgb, peak) {
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(cv.h - 1, Math.ceil(cy + r)); y++) {
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(cv.w - 1, Math.ceil(cx + r)); x++) {
            const d2 = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (r * r);
            if (d2 >= 1) continue;
            // over what is drawn (the page's shade)
            cv._blend(x, y, [rgb[0], rgb[1], rgb[2], 255], peak * (1 - d2) * (1 - d2) / 255);
        }
    }
}
/* A soft black shade under a page, so it reads over any map: darkest (SHADE.peak) in its middle, fading out from
 * SHADE.soft of the way to its edge, a rounded box (power 4) that ends inside the page's layer and the map. */
const SHADE = { cx: 198, cy: 268, rx: 196, ry: 236, soft: 0.45, peak: SHADE_PEAK };
function shade(cv, sh) {
    // clipTop: faded in over 48 px from that row (the map's top), none above it
    // pow: the shape's power, 4 (default) near a rounded box, 2 an ellipse
    const { cx, cy, rx, ry, soft, peak, clipTop } = sh || SHADE, p = (sh && sh.pow) || 4;
    for (let y = Math.max(0, cy - ry); y < Math.min(cv.h, cy + ry); y++) {
        for (let x = Math.max(0, cx - rx); x < Math.min(cv.w, cx + rx); x++) {
            const u = Math.abs(x - cx) / rx, v = Math.abs(y - cy) / ry, d = Math.pow(Math.pow(u, p) + Math.pow(v, p), 1 / p);
            if (d >= 1) continue;
            const t = clamp((d - soft) / (1 - soft), 0, 1), o = (y * cv.w + x) * 4;
            cv.d[o] = cv.d[o + 1] = cv.d[o + 2] = 0;
            const top = clipTop === undefined ? 1 : clamp((y - clipTop) / 48, 0, 1);
            cv.d[o + 3] = Math.round(peak * (1 - t * t * (3 - 2 * t)) * top);
        }
    }
}
/* The cells of a WIDGET_GLOW grid over WIDGET_SHADE_RECT that hold something drawn: the page's canvas (at WIDGET_RECT)
 * and other rects drawn over it (the timeline, the power values). */
function glowCells(cv, rects) {
    const G = WIDGET_GLOW, R = WIDGET_SHADE_RECT, gw = Math.ceil(R.w / G.cell), gh = Math.ceil(R.h / G.cell);
    const cells = new Uint8Array(gw * gh), ox = WIDGET_RECT.x - R.x, oy = WIDGET_RECT.y - R.y;
    for (let y = 0; y < cv.h; y += 2) {
        const cy = Math.floor((y + oy) / G.cell);
        if (cy < 0 || cy >= gh) continue;
        for (let x = 0; x < cv.w; x += 2) {
            if (cv.d[(y * cv.w + x) * 4 + 3] < G.alpha) continue;
            const cx = Math.floor((x + ox) / G.cell);
            if (cx >= 0 && cx < gw) cells[cy * gw + cx] = 1;
        }
    }
    (rects || []).forEach((r) => {
        for (let y = Math.max(0, Math.floor((r.y - R.y) / G.cell)); y <= Math.min(gh - 1, Math.floor((r.y + r.h - R.y) / G.cell)); y++) {
            for (let x = Math.max(0, Math.floor((r.x - R.x) / G.cell)); x <= Math.min(gw - 1, Math.floor((r.x + r.w - R.x) / G.cell)); x++) cells[y * gw + x] = 1;
        }
    });
    // grown by GROW cells, so thin text and the edges of what is drawn sit well inside the dark
    const grown = new Uint8Array(cells.length), n = WIDGET_GLOW.grow;
    for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
            if (!cells[y * gw + x]) continue;
            for (let yy = Math.max(0, y - n); yy <= Math.min(gh - 1, y + n); yy++) {
                for (let xx = Math.max(0, x - n); xx <= Math.min(gw - 1, x + n); xx++) grown[yy * gw + xx] = 1;
            }
        }
    }
    return { gw, gh, cells: grown };
}
/* The cells of a WIDGET_GLOW grid over rect R that the rects cover (the panel's px). */
function rectCells(R, rects) {
    const c = WIDGET_GLOW.cell, gw = Math.ceil(R.w / c), gh = Math.ceil(R.h / c), cells = new Uint8Array(gw * gh);
    rects.forEach((r) => {
        for (let y = Math.max(0, Math.floor((r.y - R.y) / c)); y <= Math.min(gh - 1, Math.floor((r.y + r.h - R.y) / c)); y++) {
            for (let x = Math.max(0, Math.floor((r.x - R.x) / c)); x <= Math.min(gw - 1, Math.floor((r.x + r.w - R.x) / c)); x++) cells[y * gw + x] = 1;
        }
    });
    return { gw, gh, cells };
}
/* A key that changes with the cells (an FNV hash of them) */
function cellsKey(g) {
    let h = 2166136261;
    for (let i = 0; i < g.cells.length; i++) h = Math.imul(h ^ g.cells[i], 16777619);
    return (h >>> 0).toString(36);
}
/* The shade round what the cells hold: the cells blurred wide (three box passes each way, RADIUS cells: near a gaussian),
 * so the dark follows the page's shape with soft round edges and fills the gaps between its parts; that coverage,
 * spread smooth between cell centres, made dark from LO up to full at HI; faded in from clipTop (the map's top) over 48 px;
 * place (the layer's rect on the panel): none where the map is not (mapFade), so BMW's dials stay clear. */
function outlineShade(cv, g, clipTop, glow, place) {
    const G = glow || WIDGET_GLOW, { gw, gh, cells } = g;
    let a = Float32Array.from(cells), b = new Float32Array(gw * gh);
    const pass = (src, dst, n, step, count, r) => {     // a box blur along one axis: n lines of count cells
        for (let l = 0; l < n; l++) {
            const base = step === 1 ? l * gw : l;
            let sum = 0;
            for (let k = -r; k <= r; k++) sum += src[base + clamp(k, 0, count - 1) * step];
            for (let k = 0; k < count; k++) {
                dst[base + k * step] = sum / (2 * r + 1);
                sum += src[base + clamp(k + r + 1, 0, count - 1) * step] - src[base + clamp(k - r, 0, count - 1) * step];
            }
        }
    };
    for (let i = 0; i < 3; i++) {
        pass(a, b, gh, 1, gw, G.radius); [a, b] = [b, a];
        pass(a, b, gw, gw, gh, G.radius); [a, b] = [b, a];
    }
    const at = (x, y) => a[clamp(y, 0, gh - 1) * gw + clamp(x, 0, gw - 1)], mask = place ? fadeMask(place) : null;
    for (let y = 0; y < cv.h; y++) {
        const top = clipTop === undefined ? 1 : clamp((y - clipTop) / 48, 0, 1);
        if (top <= 0) continue;
        const fy = (y + 0.5) / G.cell - 0.5, y0 = Math.floor(fy), ty = fy - y0;
        for (let x = 0; x < cv.w; x++) {
            const fx = (x + 0.5) / G.cell - 0.5, x0 = Math.floor(fx), tx = fx - x0;
            const v = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
            if (v <= G.lo) continue;
            const m = mask ? mask[y * cv.w + x] / 255 : 1;
            if (m <= 0) continue;
            const t = clamp((v - G.lo) / (G.hi - G.lo), 0, 1), o = (y * cv.w + x) * 4;
            cv.d[o] = cv.d[o + 1] = cv.d[o + 2] = 0;
            cv.d[o + 3] = Math.round(G.peak * t * t * (3 - 2 * t) * top * m);
        }
    }
}
/* BMW's line over its speed, as in its own Map view: from the dial's edge (its end slanted) out past the unit, broken by
 * a slanted gap near its right end; a thin dark edge round it over the map. */
function speedLine(cv) {
    const y = LINE.y, h = LINE.h, edge = COL.outline, col = [236, 229, 221, 255];
    const rows = (c, grow) => {
        for (let r = -grow; r < h + grow; r++) {
            const k = clamp(r, 0, h - 1);
            cv.fillRect(h - 1 - k - grow, y + r, LINE.gap + k - (h - 1 - k) + 2 * grow, 1, c);
            cv.fillRect(LINE.gap + 8 + k - grow, y + r, LINE.end - (LINE.gap + 8 + k) + 2 * grow, 1, c);
        }
    };
    rows(edge, 1);
    rows(col, 0);
}
/* The speed's line and unit alone, drawn once a unit: the number over them is text the renderer draws (speedFonts). */
function drawSpeedBase(cv, s) {
    if (M) { MLOOK.speedBase(cv, s.unit, mTools); return; }
    speedLine(cv);
    outlined(cv, s.unit || 'km/h', NUM_RIGHT + UNIT_DX, BASE - UNIT_UP, UNIT_SIZE, COL.white, { font: 'bold' });
}
/* The speed's number as text layers of the renderer (cluster-render PROTOCOL.md "Text"): its digits sent once as two
 * fonts, the fill and its dark outline (outlined()'s), then a change of the number is a message of a few bytes the GPU
 * draws, in place of a new SPEED_RECT picture (150 KB) up to SPEED_HZ a second. Each glyph a cell as high as SPEED_RECT,
 * its ink SPEED_PAD in; drawn SPEED_PAD further left (left -2 pads), so the line ends at NUM_RIGHT as drawSpeed()'s and
 * the outline is not cut at the layer's right edge (its rect SPEED_PAD wider). Every character is as wide as the widest
 * digit (DIGIT_W), its ink centred, so a digit stays in its place whatever the others are. */
const SPEED_CHARS = '0123456789-', SPEED_PAD = 4;
/* The widest digit's advance at NUM_SIZE: the width of every character of the speed. */
let digitWidth = null;
function digitW(cv) {
    if (digitWidth) return digitWidth;
    const opt = face('0', { font: 'num', literal: true });
    return (digitWidth = Math.ceil(Math.max(...Array.from('0123456789').map((ch) => cv.textWidth(ch, NUM_SIZE, opt)))));
}
const SPEED_OUTLINE = [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]];
function speedFonts() {
    const opt = face('0', { font: 'num', literal: true }), H = SPEED_RECT.h, probe = new Canvas(1, 1), dw = digitW(probe);
    const cells = Array.from(SPEED_CHARS).map((ch) => ({ ch, ink: probe.textWidth(ch, NUM_SIZE, opt), adv: dw, w: dw + 2 * SPEED_PAD }));
    // a row a multiple of 4 bytes: the GPU reads a one-byte texture's rows 4-byte aligned, else each row slides a pixel
    const W = Math.ceil(cells.reduce((n, c) => n + c.w, 0) / 4) * 4, cv = new Canvas(W, H).clear([0, 0, 0, 0]);
    let x = 0;
    cells.forEach((c) => { c.x = x; cv.text(c.ch, x + SPEED_PAD + (dw - c.ink) / 2, BASE, NUM_SIZE, [255, 255, 255, 255], opt); x += c.w; });
    const fill = Buffer.alloc(W * H), outline = Buffer.alloc(W * H);
    for (let i = 0; i < W * H; i++) fill[i] = cv.d[i * 4 + 3];
    cells.forEach((c) => {
        for (let y = 0; y < H; y++) for (let px = c.x; px < c.x + c.w; px++) {
            let m = 0;
            SPEED_OUTLINE.forEach(([dx, dy]) => {
                const sx = px - dx, sy = y - dy;
                if (sx >= c.x && sx < c.x + c.w && sy >= 0 && sy < H) m = Math.max(m, fill[sy * W + sx]);
            });
            outline[y * W + px] = m;
        }
    });
    const glyphs = cells.map((c) => c.ch.codePointAt(0) + ':' + [c.x, 0, c.w, H, -2 * SPEED_PAD, 0, Math.round(c.adv)].join(',')).join(' ');
    const font = (pixels) => ({ target: 'panel', w: W, h: H, pixels, line: H, glyphs });
    return { fill: font(fill), outline: font(outline) };
}
/* The speed under BMW's line: the number right-aligned at NUM_RIGHT, the unit after it. */
function drawSpeed(cv, s) {
    const txt = isNum(s.speed) ? String(Math.round(s.speed)) : '--', dw = digitW(cv);
    if (M) {
        MLOOK.speedBase(cv, s.unit, mTools);
        Array.from(txt).forEach((ch, i) => outlined(cv, ch, MLOOK.NUM_RIGHT - (txt.length - i - 0.5) * dw, MLOOK.BASE, NUM_SIZE, COL.white, { font: 'num', align: 'center' }));
        return;
    }
    speedLine(cv);
    // bold, as BMW's own number; each character centred in a digit's width from NUM_RIGHT leftwards (speedFonts')
    Array.from(txt).forEach((ch, i) => outlined(cv, ch, NUM_RIGHT - (txt.length - i - 0.5) * dw, BASE, NUM_SIZE, COL.white, { font: 'num', align: 'center' }));
    outlined(cv, s.unit || 'km/h', NUM_RIGHT + UNIT_DX, BASE - UNIT_UP, UNIT_SIZE, COL.white, { font: 'bold' });
}
/* The assistance's symbols as BMW's cluster draws them above the speed (photos of the owner's cluster, 2026-12-04):
 * green while it acts, grey on standby or while the accelerator overrides it, red for a warning. */
const ASSIST_COL = { green: [118, 214, 38, 255], grey: [150, 156, 162, 255], red: [239, 68, 68, 255], slot: [96, 104, 112, 120] };
/* BMW's cruise control symbol: a speedometer's arc with its needle (cx, cy its centre, k its size). */
function drawGauge(cv, cx, cy, col, k) {
    cv.arc(cx, cy, 12.4 * k, 15.6 * k, -125, 125, col, { round: true });
    cv.convex([[cx + 9.6 * k, cy - 9.6 * k], [cx + 1.9 * k, cy + 1.9 * k], [cx - 1.9 * k, cy + 1.9 * k], [cx - 1.9 * k, cy - 1.9 * k]], col);
    cv.circle(cx, cy, 3.1 * k, col);
}
/* BMW's steering wheel: the rim, the spokes left, right and down, and the hub; filled in green while it steers. */
function drawWheel(cv, cx, cy, col, active, k) {
    if (active) cv.circle(cx, cy, 16 * k, [col[0], col[1], col[2], 50]);
    cv.arc(cx, cy, 14.4 * k, 17.8 * k, 0, 360, col);
    cv.convex([[cx - 15 * k, cy - 3 * k], [cx + 15 * k, cy - 3 * k], [cx + 5 * k, cy + 3.6 * k], [cx - 5 * k, cy + 3.6 * k]], col);
    cv.convex([[cx - 3.6 * k, cy + 2 * k], [cx + 3.6 * k, cy + 2 * k], [cx + 2.6 * k, cy + 15.5 * k], [cx - 2.6 * k, cy + 15.5 * k]], col);
    cv.circle(cx, cy, 5.2 * k, col);
}
/* The distance kept to the car in front (1-4): four bars narrowing into the distance, the nearest at the bottom and the
 * widest, the ones not set faint. x, y: their bottom left; w the bottom one's width. */
function drawDistance(cv, x, y, w, h, n, col) {
    const step = h / 4, t = step * 0.62, half = (d) => w / 2 * (1 - 0.6 * d / h), mid = x + w / 2;
    for (let i = 0; i < 4; i++) {
        const lo = i * step, hi = lo + t, bar = (g, c) => cv.convex([[mid - half(lo) - g, y - lo + g], [mid + half(lo) + g, y - lo + g], [mid + half(hi) + g, y - hi - g], [mid - half(hi) - g, y - hi - g]], c);
        bar(1, COL.outline);
        bar(0, i < n ? col : ASSIST_COL.slot);
    }
}
/* What BMW shows of the assistance (assist_state.js state()), where BMW shows it: the cruise control's speedometer, or the
 * limiter's with LIM; its set speed; the distance bars; the steering wheel. */
function drawAssist(cv, a) {
    const k = assistK(cv, a), w = (M ? MLOOK.ASSIST_RECT : ASSIST_RECT).w, cy = M ? MLOOK.ASSIST_Y : 36, size = Math.round(25 * k);
    let x = 3;
    const words = (s, col) => { outlined(cv, s, x, cy + 9 * k, size, col, { font: 'bold' }); x += cv.textWidth(s, size, face(s, { font: 'bold', literal: true })) + 9 * k; };
    if (a.cruise || a.limiter) {
        const lim = !a.cruise, on = lim ? a.limiter === 'active' : a.active, col = on ? ASSIST_COL.green : ASSIST_COL.grey;
        drawGauge(cv, x + 16 * k, cy + 2 * k, col, k);
        x += 38 * k;
        if (lim) words('LIM', col);
        if (isNum(a.speed)) words(String(a.speed), col);
    }
    if (a.distance) {
        const col = a.distanceColour === 'green' ? ASSIST_COL.green : a.distanceColour === 'red' ? ASSIST_COL.red : ASSIST_COL.grey;
        drawDistance(cv, x + 2, cy + 17 * k, 44 * k, 38 * k, Math.min(4, a.distance), col);
        x += 55 * k;
    }
    if (a.wheel) {
        const col = a.wheel === 'green' ? ASSIST_COL.green : a.wheel === 'warning' ? ASSIST_COL.red : ASSIST_COL.grey;
        drawWheel(cv, Math.min(x + 19 * k, w - 19 * k), cy, col, a.wheel === 'green', k);
    }
}
/* The symbols' size: BMW's; an M car's larger, less where the set speed is beside them. */
function assistK(cv, a) {
    if (!M) return 1;
    const word = (s) => cv.textWidth(s, 25, face(s, { font: 'bold', literal: true })) + 9, rest = a.cruise || a.limiter;
    const w = (rest ? 38 + (a.cruise ? 0 : word('LIM')) + (isNum(a.speed) ? word(String(a.speed)) : 0) : 0) + (a.distance ? 55 : 0) + (a.wheel ? 38 : 0);
    return Math.min(MLOOK.ASSIST_K, (MLOOK.ASSIST_RECT.w - 6) / w);
}
/* The route's end (dest_info.js now()) in a line from the speed's left: its arrival time, then the time and the distance left. */
function drawDest(cv, d) {
    if (M) { MLOOK.dest(cv, d, mTools); return; }
    const rest = [d.left, d.dist].filter(Boolean).join(' · '), o = { font: 'bold' };
    let x = 8;
    if (d.arrival) {
        outlined(cv, d.arrival, x, 30, 26, COL.white, o);
        x += cv.textWidth(d.arrival, 26, face(d.arrival, Object.assign({ literal: true }, o))) + 14;
    }
    if (rest) outlined(cv, rest, x, 30, 22, d.arrival ? COL.soft : COL.white, o);
}
/* The developer grid (setting fullGrid): a pixel grid over the whole panel, to mark the map's outline:
 * a line every 40 px, a brighter one and its number every 120 px, the host's rect in cyan, each bite in orange with its number. */
// drawn at half size and shown twice as large: the renderer's 16 MB of pixel memory holds no full-panel image beside the rest
// down to the gear's window (GEAR_WIN): the bottom row has nothing of the map's outline
const GRID_RECT = { x: 0, y: 0, w: 1920, h: 648, iw: 960, ih: 324 };
function drawGrid(cv) {
    // in panel pixels, drawn at half size
    const H = 0.5, rect = (x, y, w, h, c) => cv.fillRect(Math.round(x * H), Math.round(y * H), Math.max(1, Math.round(w * H)), Math.max(1, Math.round(h * H)), c);
    for (let x = 0; x < 1920; x += 40) rect(x, 0, x % 120 ? 2 : 4, 720, x % 120 ? [255, 255, 255, 50] : [255, 255, 0, 90]);
    for (let y = 0; y < 720; y += 40) rect(0, y, 1920, y % 120 ? 2 : 4, y % 120 ? [255, 255, 255, 50] : [255, 255, 0, 90]);
    for (let x = 120; x < 1920; x += 120) for (let y = 120; y < 720; y += 240) outlined(cv, String(x), (x + 4) * H, (y + 26) * H, 11, '#ffff60', { font: 'bold' });
    for (let y = 120; y < 720; y += 120) for (let x = 0; x < 1920; x += 480) outlined(cv, 'y' + y, (x + 4) * H, (y - 6) * H, 11, '#60ffff', { font: 'bold' });
    const box = (r, c) => { rect(r.x, r.y, r.w, 4, c); rect(r.x, r.y + r.h - 4, r.w, 4, c); rect(r.x, r.y, 4, r.h, c); rect(r.x + r.w - 4, r.y, 4, r.h, c); };
    box(geom.host, [0, 230, 255, 230]);
    for (let n = 1; n <= 6; n++) {
        const p = n === 1 ? 'bite_' : 'bite' + n + '_', S = geom.shape;
        if (!S[p + 'w']) continue;
        const r = { x: S[p + 'x'], y: S[p + 'y'], w: S[p + 'w'], h: S[p + 'h'] };
        box(r, [255, 120, 0, 240]);
        outlined(cv, String(n), (r.x + 8) * H, (r.y + 30) * H, 13, '#ff8a00', { font: 'bold' });
    }
    // the edge's and the cut-outs' codes (Developer options' Map edge, the Map editor page), to send
    outlined(cv, geom.code, 960 * H, 290 * H, 15, '#60ffff', { font: 'bold', align: 'center' });
    outlined(cv, geom.cuts, 960 * H, 330 * H, 13, '#ff8a00', { font: 'bold', align: 'center' });
}
/* A line drawn on the Map editor page made round: corner cutting (Chaikin's) twice; flat [x0, y0, x1, y1, ...] in panel
 * px in, [[x, y], ...] out, its ends kept. */
function roundLine(flat) {
    let p = [];
    for (let i = 0; i + 1 < flat.length; i += 2) p.push([flat[i], flat[i + 1]]);
    for (let n = 0; n < 2 && p.length > 2; n++) {
        const q = [p[0]];
        for (let i = 0; i + 1 < p.length; i++) {
            const a = p[i], b = p[i + 1];
            q.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
        }
        q.push(p[p.length - 1]);
        p = q;
    }
    return p;
}
/* The lines drawn on the Map editor page (setting fullSketch) over the cluster, as the grid: in panel pixels, drawn at
 * half size, yellow edged in black. */
function drawSketch(cv, lines) {
    const H = 0.5;
    (lines || []).forEach((l) => {
        const p = roundLine(l).map(([x, y]) => [x * H, y * H]);
        cv.polyline(p, 5, [0, 0, 0, 200]);
        cv.polyline(p, 3, [255, 230, 0, 255]);
    });
}
/* Black inside LOGO_CORE, its sides in by LOGO_SLANT px at its bottom, fading out round it over LOGO_FADE px. */
function drawLogoCover(cv) {
    const c = LOGO_CORE, d = cv.d;
    for (let y = 0; y < cv.h; y++) {
        const inset = LOGO_SLANT * Math.min(1, Math.max(0, (y + 0.5 - c.y) / c.h));
        for (let x = 0; x < cv.w; x++) {
            // distance from the core's rounded shape (0 inside)
            const qx = Math.max(Math.abs(x + 0.5 - (c.x + c.w / 2)) - (c.w / 2 - inset - c.r), 0);
            const qy = Math.max(Math.abs(y + 0.5 - (c.y + c.h / 2)) - (c.h / 2 - c.r), 0);
            const dist = Math.max(0, Math.hypot(qx, qy) - c.r), a = Math.max(0, 1 - dist / LOGO_FADE);
            const i = (y * cv.w + x) * 4;
            d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = Math.round(255 * a * a * (3 - 2 * a));
        }
    }
}
/* The engine oil over the coolant, bottom left. */
function drawCorner(cv, c) {
    const oilCol = !isNum(c.oil) ? COL.grey : c.oil < COLD_C.oil ? COL.icy : c.oil >= OIL_HOT ? COL.amber : COL.white;
    outlined(cv, 'OIL ' + deg(c.oil), 3, 24, 22, oilCol, { font: 'bold' });
    outlined(cv, 'CL ' + deg(c.coolant), 3, 53, 22, isNum(c.coolant) && c.coolant >= COOLANT_HOT ? COL.red : COL.soft, { font: 'bold' });
}
/* A hybrid's battery charge in the bottom right corner, right-aligned to the edge. */
function drawSoc(cv, soc) {
    const p = clamp(Math.round(soc), 0, 100);
    outlined(cv, 'SOC', 94, 22, 15, COL.tag, { font: 'bold', align: 'right' });
    outlined(cv, p + '%', 94, 56, 30, p <= 10 ? COL.red : p <= 20 ? COL.amber : COL.white, { font: 'num', align: 'right' });
}

/* A music note on a tile, for a song with no art. */
function noteTile(cv) {
    cv.roundRect(ART.x, ART.y, ART.side, ART.side, 4, COL.tile);
    cv.strokeRoundRect(ART.x, ART.y, ART.side, ART.side, 4, 2, COL.rim);
    // the note's ink (62 x 74) centred in the tile
    const x = MID - 31, y = ART.y + Math.round((ART.side - 74) / 2);
    const col = M ? COL.cyan : COL.icy;
    cv.roundRect(x, y + 52, 26, 22, 11, col);
    cv.roundRect(x + 36, y + 44, 26, 22, 11, col);
    cv.fillRect(x + 21, y + 6, 5, 56, col);
    cv.fillRect(x + 57, y, 5, 54, col);
    cv.fillRect(x + 21, y, 41, 8, col);
}

/* The song's title (the artist where it has none) as large as fits; long: cut at the smallest size. */
const titleFont = () => (M ? 'label' : 'bold'), titleLine = (cv, m) => fitLine(cv, m.title || m.artist, TITLE_W, MEDIA.titles, titleFont());
/* A title too long for the page, moved to its end and back by the cluster's own renderer: its words drawn once into a
 * picture as wide as they are (up to TITLE_MAX), which the layer in TITLE_RECT shows a part of, u_from its left edge. The
 * move is an animation the renderer plays, so nothing is sent while it runs. */
const TITLE_MAX = 2048, TITLE_SIZE = MEDIA.titles[2], TITLE_PAD = 8, TITLE_PX_S = 45, TITLE_WAIT_MS = 2500;
const titleFs = (w) => `#version 100
precision highp float;
uniform sampler2D u_title;
uniform float u_from;
varying vec2 v_uv;
void main() {
    float x = v_uv.x * ${TITLE_W}.0, from = u_from;
    vec4 c = texture2D(u_title, vec2((x + from) / ${w}.0, v_uv.y));
    float edge = min(from > 0.5 ? clamp(x / 20.0, 0.0, 1.0) : 1.0, from < ${w - TITLE_W}.0 - 0.5 ? clamp((${TITLE_W}.0 - x) / 20.0, 0.0, 1.0) : 1.0);
    gl_FragColor = vec4(c.rgb, c.a * edge);
}`;
/* The title's keys: still at its start, to its end, still there, and back. */
function titleKeys(far) {
    const t = Math.round(far / TITLE_PX_S * 1000), W = TITLE_WAIT_MS;
    return [[0, 0], [W, 0], [W + t, far], [2 * W + t, far], [2 * W + 2 * t, 0]];
}
/* The long title's picture. */
function titlePicture(text) {
    const size = TITLE_SIZE, width = (s) => new Canvas(1, 1).textWidth(s, size, face(s, { font: titleFont(), literal: true }));
    const t = fitLine(new Canvas(1, 1), text, TITLE_MAX - 2 * TITLE_PAD, [size], titleFont()).text;
    const cv = new Canvas(Math.min(TITLE_MAX, Math.max(TITLE_W, Math.ceil(width(t)) + 2 * TITLE_PAD)), TITLE_RECT.h).clear([0, 0, 0, 0]);
    clean(cv, t, TITLE_PAD, TITLE_BASE, size, COL.white, { font: titleFont() });
    return cv;
}

/* Now Playing: the art alone (no backdrop of it), the title and the artist under it (the timeline: drawTimeline). */
function drawMedia(cv, m) {
    const playing = !!(m && (m.title || m.artist));
    if (playing && m.art) {
        cv.drawImage(m.art.rgba, m.art.w, m.art.h, ART.x, ART.y, ART.side, ART.side);
        cv.strokeRoundRect(ART.x, ART.y, ART.side, ART.side, 4, 1, [255, 255, 255, 52]);
    } else {
        glowAt(cv, MID, ART.y + ART.side / 2, Math.round(ART.side * 0.784), glowRgb(), playing ? 38 : 24);
        noteTile(cv);
    }
    if (!playing) {
        clean(cv, 'No media playing', MID, MEDIA.title + 20, 25, '#cbd2dc', { font: 'bold', align: 'center' });
        clean(cv, 'Press BC for the next widget', MID, MEDIA.title + 50, 18, COL.grey, { font: 'label', align: 'center' });
        return;
    }
    const t = titleLine(cv, m);
    // one too long is left to its own layer, which moves it (FullMap _title)
    if (!m.titleMoves || !t.long) clean(cv, t.text, MID, MEDIA.title, t.size, COL.white, { font: titleFont(), align: 'center' });
    if (m.title && m.artist) { const a = fitLine(cv, m.artist, TITLE_W - 4, MEDIA.artists, 'label'); clean(cv, a.text, MID, MEDIA.artist, a.size, '#dde3ec', { font: 'label', align: 'center' }); }
}
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
/* The song's timeline, as BMW's own media widget's: the time played small over its right end; a blue bar to where the
 * song is, its right end slanted ('/'); then, TIME_GAP px after it and slanted with it,
 * a thin light line a little over the bar's foot. */
const TIME_BLUE = [64, 170, 255, 255], TIME_TRACK = [206, 212, 220, 215], TIME_GAP = 4;
function drawTimeline(cv, t) {
    drawTimeNum(cv, t, TIMELINE.w - TIME_NUM.w, 0);
    drawTimeBar(cv, t, 0, TIME_BAR.y - TIMELINE.y);
}
/* The time played, its right end at the timeline's (x, y: where TIME_NUM's corner is in cv). */
function drawTimeNum(cv, t, x = 0, y = 0) {
    clean(cv, (t.paused ? 'PAUSED  ' : '') + mmss(Math.max(0, t.elapsed)), x + TIME_NUM.w, y + 22, 20, t.paused ? COL.amber : '#e4eaf2', { font: 'bold', align: 'right' });
}
/* The bar (x, y: where TIME_BAR's corner is in cv). */
function drawTimeBar(cv, t, x = 0, y0 = 0) {
    const w = TIMELINE.w, f = t.total > 0 ? clamp(t.elapsed / t.total, 0, 1) : 0, fill = Math.round(w * f), y = y0 + 4, h = 12;
    if (M) { MLOOK.timeBar(cv, x, y, w, 14, fill, t.paused ? [255, 179, 71, 255] : MLOOK.RED); return; }
    // the bar's rows each a pixel shorter than the one over it: the slanted end, at least h wide; the line's rows
    // (from LINE_ROW) each TIME_GAP px after the bar's end in that row, so its start is slanted with it
    const LINE_ROW = h - 5, end = Math.max(h, fill), col = t.paused ? [255, 179, 71, 255] : TIME_BLUE;
    // none once the song is at its end (only a sliver past the slant would be left)
    for (let r = LINE_ROW; fill < w && r < LINE_ROW + 3; r++) {
        const from = end - r + TIME_GAP;
        if (from < w) cv.fillRect(x + from, y + r, w - from, 1, TIME_TRACK);
    }
    for (let r = 0; r < h; r++) cv.fillRect(x, y + r, end - r, 1, col);
}

/* The four tyres round a car seen from above, as BMW's own tyre widget (m_look.js, every car's), the cross's middle at my. */
function tyreBlock(cv, t, my, hot) {
    MLOOK.tyreBase(cv, t, my, false, mTools);
    Object.keys(MLOOK.CORNERS).forEach((k) => { MLOOK.wheel(cv, t, k, my, hot, mTools); MLOOK.tyre(cv, t, k, my, hot, mTools); });
}
/* Tyre pressure & alerts: the four tyres; with an alert (a low tyre, the gearbox hot) its banner, the detail and the
 * BC button to dismiss it. */
function drawTyres(cv, t, alert) {
    const mx = MLOOK.MID.x;
    if (!alert) {
        const w = widgetParts('tyres', { tyres: t });
        w.base(cv);
        w.parts.forEach((q) => q.draw(cv));
        return;
    }
    const red = alert.severity === 'red', col = red ? COL.red : COL.amber;
    glowAt(cv, mx, 242, 176, red ? [239, 68, 68] : [255, 179, 71], 44);
    cv.roundRect(mx - 150, 92, 300, 40, 8, red ? [88, 16, 22, 232] : [78, 48, 10, 232]);
    cv.strokeRoundRect(mx - 150, 92, 300, 40, 8, 2, red ? [239, 68, 68, 245] : [255, 179, 71, 245]);
    const b = fitLine(cv, '!  ' + String(alert.title).toUpperCase(), 280, [20, 18, 16], 'bold');
    outlined(cv, b.text, mx, 120, b.size, red ? '#ffd6d6' : '#fff0c7', { font: 'bold', align: 'center' });
    if (alert.kind === 'tyres') tyreBlock(cv, t, 246, red);
    else {
        outlined(cv, alert.hero || '--', mx, 236, 72, col, { font: 'num', align: 'center' });
        outlined(cv, alert.advice || '', mx, 300, 20, COL.soft, { font: 'label', align: 'center' });
    }
    if (alert.detail) { const d = fitLine(cv, alert.detail, 336, [21, 19, 17], 'bold'); outlined(cv, d.text, mx, 366, d.size, col, { font: 'bold', align: 'center' }); }
    outlined(cv, 'Press BC to dismiss', mx, 398, 17, COL.grey, { font: 'label', align: 'center' });
}

/* Trip & powertrain: two narrow columns of readings, three rows down, under a header (Cluster+'s Trip & Powertrain; three
 * columns ran the average into the range, 2026-12-04). */
function drawParts(cv, page, data) {
    const w = widgetParts(page, data);
    w.base(cv);
    w.parts.forEach((q) => q.draw(cv));
}
/* A reading of Trip & powertrain: its name over its value, the unit after a space smaller. */
function tripCell(cv, label, text, x, y, align, col) {
    const c = col || COL.white, num = { font: 'num', align }, small = { font: 'label', align }, [v, unit] = text.split(' ');
    const wide = (s, size, o) => cv.textWidth(s, size, face(s, Object.assign({ literal: true }, o)));
    outlined(cv, label, x, y, 15, COL.tag, { font: 'bold', align });
    if (!unit) { outlined(cv, v, x, y + 30, 28, c, num); return; }
    outlined(cv, v, align === 'right' ? x - wide(unit, 18, small) - 5 : x, y + 30, 28, c, num);
    outlined(cv, unit, align === 'right' ? x : x + wide(v, 28, num) + 5, y + 30, 18, c, small);
}
/* An average or the fuel used now as words. Now, standing: litres an hour. */
const fuelText = (v) => (v && isNum(v.value) ? v.value.toFixed(1) + ' ' + v.unit : v && isNum(v.lph) ? v.lph.toFixed(1) + ' l/h' : '-- ' + ((v && v.unit) || 'l/100km'));

/* Live consumption, as BMW's own consumption widget: the fuel used now, a bar of it from 0 to FUEL_TOP in four parts,
 * left of 0 a blue part lit while the car rolls with no fuel used, BMW's battery under it; this trip's average below.
 * FUEL: the bar's places in the page (its left end, 0, its right end, its top). */
const FUEL = { x: 70, zero: 122, end: 318, y: 256, h: 10, thin: 5, slant: 4 }, FUEL_TOP = { 'l/100km': 30, mpg: 60, 'km/l': 20 };
/* How far the bar is lit (0 to 1). Standing with the engine on: all of it in l/100 km, none in distance per fuel. */
function fuelLit(now) {
    if (!now || now.coast) return 0;
    if (!isNum(now.value)) return now.unit === 'l/100km' && now.lph >= 0.1 ? 1 : 0;
    return clamp(now.value / (FUEL_TOP[now.unit] || 30), 0, 1);
}
function drawFuelBar(cv, now) {
    const B = FUEL, len = B.end - B.zero, lit = B.zero + Math.round(fuelLit(now) * len), coast = !!(now && now.coast);
    const part = (x0, x1, h, col) => cv.convex([[x0, B.y], [x1, B.y], [x1 + B.slant * h / B.h, B.y + h], [x0 + B.slant * h / B.h, B.y + h]], col);
    const both = (x0, x1, h, col) => { cv.convex([[x0 - 1, B.y - 1], [x1 + 1, B.y - 1], [x1 + 2 + B.slant, B.y + h + 1], [x0 - 1, B.y + h + 1]], COL.outline); part(x0, x1, h, col); };
    both(B.x, B.zero - 3, coast ? B.h : B.thin, coast ? '#2a7de1' : '#b9babd');
    for (let i = 0; i < 4; i++) {
        const x0 = B.zero + len * i / 4, x1 = B.zero + len * (i + 1) / 4 - 3, to = Math.min(x1, lit);
        both(x0, x1, B.thin, '#b9babd');
        if (to > x0) part(x0, to, B.h, '#ffffff');
    }
    // past the scale's end: a pointed end
    if (lit >= B.end) cv.convex([[B.end - 3, B.y], [B.end + 4, B.y], [B.end + 11, B.y + B.h / 2], [B.end + 5, B.y + B.h], [B.end - 3 + B.slant, B.y + B.h]], '#ffffff');
}
/* What does not change with the values: the marks under the bar, their numbers, the battery. */
function drawFuelBase(cv, unit) {
    const B = FUEL, top = FUEL_TOP[unit] || 30, y = B.y + B.h + 3, ice = '#8fd6ea';
    [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
        const x = B.zero + (B.end - B.zero) * f;
        cv.convex([[x, y], [x + 2.4, y], [x + 5.4, y + 7], [x + 3, y + 7]], '#d6d7da');
        if (f * 2 % 1 === 0) outlined(cv, String(top * f), x + 3, y + 28, 21, '#e4e5e8', { font: 'label', align: 'center' });
    });
    const x = B.x + 4, by = y + 9;
    cv.strokeRoundRect(x, by + 4, 34, 21, 3, 2.4, ice);
    cv.fillRect(x + 5, by, 7, 4, ice); cv.fillRect(x + 22, by, 7, 4, ice);
    cv.fillRect(x + 6, by + 13, 8, 2, ice); cv.fillRect(x + 20, by + 13, 8, 2, ice); cv.fillRect(x + 23, by + 10, 2, 8, ice);
}

/* The fuel, trip and tyre pages as a base drawn once a layout and parts, each with its key and its rect (apart from the
 * others'), so that a value that changes draws its part again over the base and nothing else (FullMap._widget).
 * Drawn whole, base then every part, they are the page. null for the other pages and an alert. */
function widgetParts(page, data) {
    const d = data || {};
    if (page === 'trip') {
        const p = d.trip || {}, f = p.fuel || {}, mx = 194, lx = 82, rx = 306;
        // a range in miles with the speed in mph, else in km
        const dist = (km) => (isNum(km) ? Math.round(p.miles ? km / 1.609344 : km) : '--') + (p.miles ? ' mi' : ' km');
        const cell = (id, label, text, x, y, align, col) => ({ id, key: JSON.stringify([label, text, col || null]),
            rect: { x: align === 'left' ? 0 : mx, y: y - 18, w: align === 'left' ? mx : WIDGET_RECT.w - mx, h: 61 },
            draw: (cv) => tripCell(cv, label, text, x, y, align, col) });
        // a temperature: blue while cold, hotCol from hot
        const temp = (v, cold, hot, hotCol) => (!isNum(v) ? COL.white : v < cold ? COL.icy : v >= hot ? hotCol : COL.white), short = (v) => fuelText(v).replace('100km', '100');
        const parts = p.kind === 'bev' ? [
            // an electric car (vehicle_kind.js): no engine, gearbox oil or fuel; its range and charge
            cell('evRange', 'EV RANGE', dist(p.evRange), lx, 164, 'left', COL.cyan),
            cell('soc', 'CHARGE', isNum(p.soc) ? Math.round(p.soc) + '%' : '--%', rx, 164, 'right')
        ] : [
            // oil and coolant; the gearbox and the average; the range and the fuel used now; a hybrid's electric range
            cell('oil', 'OIL', deg(p.oil), lx, 164, 'left', temp(p.oil, COLD_C.oil, OIL_HOT, COL.amber)),
            cell('coolant', 'COOLANT', deg(p.coolant), rx, 164, 'right', temp(p.coolant, COLD_C.coolant, COOLANT_HOT, COL.red)),
            cell('gearbox', 'GEARBOX', deg(p.gearbox), lx, 226, 'left', temp(p.gearbox, COLD_C.gearbox, GEARBOX_HOT, COL.amber)),
            cell('average', 'AVERAGE', short(f.average), rx, 226, 'right'),
            cell('range', 'RANGE', dist(p.range), lx, 288, 'left'),
            cell('now', 'LIVE', short(f.now), rx, 288, 'right')
        ].concat(p.hybrid ? [cell('evRange', 'EV RANGE', dist(p.evRange), lx, 350, 'left', COL.cyan)] : []);
        return { key: 'trip/' + p.kind + '/' + !!p.hybrid, parts, base: (cv) => {
            outlined(cv, 'TRIP & POWERTRAIN', mx, 122, 17, COL.grey, { font: 'bold', align: 'center' });
            rule(cv, lx, 134, rx - lx);
        } };
    }
    if (page === 'fuel') {
        const f = d.fuel || {}, now = f.now || null, unit = (now && now.unit) || (f.average && f.average.unit) || 'l/100km', text = fuelText(now || { unit }), W = WIDGET_RECT.w;
        const parts = [
            { id: 'now', key: text, rect: { x: 0, y: 176, w: W, h: 60 }, draw: (cv) => {
                const [v, u] = text.split(' '), o = { font: 'num' };
                outlined(cv, v, FUEL.x, 222, 42, COL.white, o);
                outlined(cv, u, FUEL.x + cv.textWidth(v, 42, face(v, { font: 'num', literal: true })) + 9, 222, 28, '#d6d7da', { font: 'label' });
            } },
            { id: 'bar', key: Math.round(fuelLit(now) * (FUEL.end - FUEL.zero)) + '/' + !!(now && now.coast), rect: { x: 0, y: FUEL.y - 2, w: W, h: FUEL.h + 4 }, draw: (cv) => drawFuelBar(cv, now) },
            { id: 'average', key: fuelText(f.average), rect: { x: 0, y: 322, w: W, h: 61 }, draw: (cv) => tripCell(cv, 'AVERAGE', fuelText(f.average || { unit }), FUEL.x, 340, 'left') }
        ];
        return { key: 'fuel/' + unit, parts, base: (cv) => drawFuelBase(cv, unit) };
    }
    if (page === 'tyres') {
        const t = d.tyres || {}, none = !Object.keys(t.bar || {}).length, keys = Object.keys(MLOOK.CORNERS), { x: mx, y: my } = MLOOK.MID;
        const key = (k) => JSON.stringify([(t.bar || {})[k], (t.target || {})[k], (t.low || []).indexOf(k) >= 0, (t.temp || {})[k], t.unit ? t.unit.name : null]);
        const parts = keys.map((k) => ({ id: k, rect: MLOOK.tyreRect(k, my), key: key(k), draw: (cv) => MLOOK.tyre(cv, t, k, my, false, mTools) }))
            .concat(keys.map((k) => ({ id: k + 'wheel', rect: MLOOK.wheelRect(k, my), draw: (cv) => MLOOK.wheel(cv, t, k, my, false, mTools),
                key: isNum((t.bar || {})[k]) + '/' + ((t.low || []).indexOf(k) >= 0) })));
        parts.push({ id: 'note', key: String(none), rect: { x: 0, y: 372, w: WIDGET_RECT.w, h: 36 },
            draw: (cv) => { if (none) outlined(cv, 'Updates once rolling', mx, 396, 17, COL.grey, { font: 'label', align: 'center' }); } });
        return { key: 'tyres/' + M + '/' + (t.unit ? t.unit.name : ''), parts, base: (cv) => { glowAt(cv, mx, my, 110, glowRgb(), 24); MLOOK.tyreBase(cv, t, my, true, mTools); } };
    }
    return null;
}
/* Copies rect r of src into dst (the same size). */
function copyRect(dst, src, r) {
    const W = src.w, x0 = Math.max(0, r.x), x1 = Math.min(W, r.x + r.w), y0 = Math.max(0, r.y), y1 = Math.min(src.h, r.y + r.h);
    for (let y = y0; y < y1; y++) dst.d.set(src.d.subarray((y * W + x0) * 4, (y * W + x1) * 4), (y * W + x0) * 4);
}

/* Power & torque: the two empty bands (their fill and the drive's most on the renderer: FullMap._band), a light rim
 * on the outside, dark inside, level ends; ticks at each quarter on the outside; each scale's top over its band's top
 * end, its name and unit under it; the values beside them (drawPowerValues). */
function drawPower(cv, p) {
    powerBars(p).forEach((bar, i) => {
        const box = bandBox(i);
        for (let y = box.y; y < box.y + box.h; y++) {
            for (let x = box.x; x < box.x + box.w; x++) {
                const q = bandAt(i, x + 0.5, y + 0.5), along = q.t * (BAND.bottom - BAND.top), rest = (1 - q.t) * (BAND.bottom - BAND.top);
                const inside = clamp(q.d + 0.5, 0, 1) * clamp(q.w - q.d + 0.5, 0, 1) * clamp(along + 0.5, 0, 1) * clamp(rest + 0.5, 0, 1);
                if (inside <= 0) continue;
                const k = clamp(q.d / q.w, 0, 1);
                const outer = clamp(2 - q.d, 0, 1), inner = clamp(1 - (q.w - q.d), 0, 1), end = Math.max(clamp(1.5 - along, 0, 1), clamp(1.5 - rest, 0, 1));
                const tick = q.d < 9 && [0.25, 0.5, 0.75].some((f) => Math.abs(q.t - f) * (BAND.bottom - BAND.top) < 1) ? 1 : 0;
                const c = outer || end || tick ? (M ? [236, 228, 224] : [214, 226, 242]).concat(Math.round(240 * inside))
                    : inner ? (M ? [140, 104, 98] : [96, 116, 142]).concat(Math.round(160 * inside))
                        : M ? [Math.round(38 + 22 * (1 - k)), Math.round(22 + 12 * (1 - k)), Math.round(22 + 10 * (1 - k)), Math.round(205 * inside)]
                        : [Math.round(20 + 14 * (1 - k)), Math.round(28 + 18 * (1 - k)), Math.round(42 + 22 * (1 - k)), Math.round(205 * inside)];
                cv.fillRect(x, y, 1, 1, c);
            }
        }
        // the top of its scale over its top end; its name and unit under its bottom end
        const b = BANDS[i], topX = rimX(BAND.top) - b.inset - b.w / 2, botX = rimX(BAND.bottom) - b.inset - b.w / 2;
        if (bar.max > 0) outlined(cv, String(Math.round(bar.max)), topX, BAND.top - 8, 16, COL.soft, { font: 'bold', align: 'center' });
        outlined(cv, bar.label, botX, BAND.bottom + 24, 16, bar.col, { font: 'bold', align: 'center' });
        outlined(cv, bar.unit, botX, BAND.bottom + 42, 14, COL.grey, { font: 'bold', align: 'center' });
    });
}
/* Each band of Power & torque: value, unit, top of its scale, the most this drive. */
function powerBars(p) {
    return [{ label: 'POWER', v: p.power, unit: p.powerUnit || 'kW', max: p.powerMax, peak: p.powerPeak, col: COL.cyan },
        { label: 'TORQUE', v: p.torque, unit: p.torqueUnit || 'Nm', max: p.torqueMax, peak: p.torquePeak, col: COL.cyan }];
}
/* Each value right of its band at its fill's top (as Cluster+'s average beside its meter), a short white bar out of the band at it
 * (a layer of its own, POWER_VALUES, drawn more often than the page). */
function drawPowerValues(cv, p) {
    const ox = POWER_VALUES.x - WIDGET_RECT.x, oy = POWER_VALUES.y - WIDGET_RECT.y, H = BAND.bottom - BAND.top;
    powerBars(p).forEach((bar, i) => {
        const f = isNum(bar.v) && bar.max > 0 ? clamp(bar.v / bar.max, 0, 1) : 0, y = BAND.bottom - f * H;
        const x = rimX(y) - BANDS[i].inset - ox + 4, ty = clamp(y + 10, BAND.top + 14, BAND.bottom + 6) - oy;
        cv.fillRect(x - 2, y - oy - 2, 12, 4, COL.outline);
        cv.fillRect(x - 2, y - oy - 1, 11, 2, COL.white);
        outlined(cv, isNum(bar.v) ? String(Math.round(bar.v)) : '--', x + 14, ty, 28, COL.white, { font: 'num', align: 'left' });
    });
}

/* The page's data with every number at its widest (shadeShape): the shade under the page follows its layout, not its
 * values, so a value that changes redraws only its digits (the layer's changed box) and leaves the shade as it is.
 * null for a page whose shade follows what it shows (Now Playing, Power & torque, an alert). */
function shadeShape(page, data, alert) {
    const d = data || {}, wide = (v, w) => (v === undefined || v === null ? v : w);
    const each = (o, w) => (o ? Object.keys(o).reduce((m, k) => { m[k] = wide(o[k], w); return m; }, {}) : o);
    const wideFuel = (f) => { const v = { value: 88.8, unit: ((f.now || f.average) && (f.now || f.average).unit) || 'l/100km' }; return { now: v, average: v }; };
    if (alert) return null;
    if (page === 'trip') {
        const p = d.trip || {}, f = p.fuel || {};
        return { trip: { kind: p.kind, hybrid: p.hybrid, oil: 130, coolant: 130, gearbox: 130, range: 8888, evRange: 888, soc: 100,
            fuel: wideFuel(f) } };
    }
    if (page === 'fuel') return { fuel: wideFuel(d.fuel || {}) };
    if (page === 'tyres') {
        const t = d.tyres || {};
        return { tyres: { unit: t.unit, low: t.low, bar: each(t.bar, 88.8), target: each(t.target, 88.8), temp: each(t.temp, 188) } };
    }
    return null;
}

/* The page on the right. */
function drawWidget(cv, page, data, alert) {
    const d = data || {};
    if (alert) drawTyres(cv, d.tyres || {}, alert);
    else if (page === 'media') drawMedia(cv, d.media);
    else if (page === 'tyres') drawTyres(cv, d.tyres || {}, null);
    else if (page === 'trip' || page === 'fuel') drawParts(cv, page, d);
    else if (page === 'power') drawPower(cv, d.power || {});
}

/* Power & torque's fills: a step every GLIDE_MS toward the value, most of the way in GLIDE_TAU. */
const GLIDE_MS = 40, GLIDE_TAU = 80;
/* How many shades FullMap keeps drawn (_shade): the speed's for one to three digits, the widgets' */
const SHADES = 7;
/* Turned on: the panel's layers are made hidden with `preload`, so the display loads the panel's scene and their pixels
 * go to it while BMW's widgets and the small map stay on; READY_MS after the scene is loaded (about 5 MB at the
 * renderer's upload budget) they are shown together. REVEAL_MS after the renderer answers they are shown anyway. */
const READY_MS = 900, REVEAL_MS = 3000;
/* The fullscreen map asked for but not there (_why): after RETRY_MS (then the next, the last again and again) taken off
 * the renderer whole and sent again. Working STEADY_MS, the tries count from the start. */
const RETRY_MS = [20000, 30000, 60000, 120000, 300000], STEADY_MS = 60000;
const speedWord = (v) => (isNum(v) ? String(Math.round(v)) : '--');
/* the shades kept (_shade), also while the fullscreen map is off: turned on again, it is drawn sooner */
const shades = new Map();
class FullMap {
    constructor(o) {
        this.log = o.log;
        this.cr = o.cr || new ClusterRender(o.app || 'robertn_waze_cluster_full');
        this.layers = {};
        this.want = null;
        this.connected = false;
        this.at = {};
        this.wait = {};
        this.long = '';
        // shown: the panel's layers are on screen, or asked to be (_reveal); onShown() is called then
        this.shown = false;
        this.onShown = o.onShown;
        // what keeps it from the cluster: problem() for the page, onProblem() when that changes
        this.onProblem = o.onProblem;
        this.panel = null;      // the renderer's last word on the panel { state, holder, reason }
        this.hosting = null;    // and on the map on it { state, reason, by }
        this.bad = null;        // { why, wait, since, told }: not there now
        this.tries = 0;
        this.goodAt = 0;
        // after a reconnect the client sends every layer again itself
        this.cr.on('ready', () => {
            this.panel = this.hosting = null;
            // a renderer or a cluster (iDrive 8) that loads nothing unseen: shown at once
            if (!this.cr.preload || this.cr.backend === 'id8') this._reveal();
            else if (!this.shown) this._revealIn('late', REVEAL_MS);
            this._draw();
            this._check();
        });
        this.cr.on('disconnected', () => { this.panel = this.hosting = null; this._check(); });
        this.cr.on('hosting', (target, ev) => { if (target === 'map') { this.hosting = ev; this._check(); } });
        this.cr.on('refused', (op, ref, reason) => {
            this.log.warn('fullscreen map: ' + op + ' refused: ' + reason);
            if (op === 'host') { this.hosting = { state: 'refused', reason }; this._check(); }
        });
        this.cr.on('target', (name, state, holder, reason) => {
            if (name !== 'panel') return;
            this.panel = { state, holder, reason: reason || '' };
            // the panel is on screen (another app's, or ours turned off a moment ago): nothing of BMW's is left to keep
            if (state === 'shown' || state === 'lingering') this._reveal();
            else if (state === 'loaded') this._revealIn('loaded', READY_MS);
            this._check();
        });
    }

    /* Why the fullscreen map is not on the cluster: { why, wait }, wait: it comes back by itself (the renderer's own
     * retry, or something of BMW's in its place), so nothing is sent again; null: it is there; undefined: not known. */
    _why() {
        const p = this.panel, h = this.hosting;
        if (!this.connected || this.cr.quarantine) return undefined;
        if (!this.cr.ready) return { why: 'The cluster renderer does not answer', wait: true };
        if (!p) return undefined;
        if (p.state !== 'shown' && p.state !== 'lingering') {
            if (/locked|pop-up/.test(p.reason) || p.holder === 'stock') return { why: 'BMW shows its own screen on the cluster', wait: true };
            if (p.state === 'unavailable') return { why: 'The cluster does not answer', wait: true };
            if (p.holder === 'foreign') return { why: 'Another app has the cluster screen', wait: true };
            return { why: 'The cluster did not show it (' + (p.reason || p.state) + ')', wait: false };
        }
        if (!h || h.state === 'live') return null;
        return h.by ? { why: 'Another app has the map (' + h.by + ')', wait: true } : { why: 'The map did not go fullscreen (' + (h.reason || h.state) + ')', wait: false };
    }

    /* What the renderer said last, looked at: a problem starts or ends. */
    _check() {
        const w = this._why(), was = this.bad;
        if (w === null) {
            clearTimeout(this.wait.retry); delete this.wait.retry;
            this.bad = null;
            if (!this.goodAt) this.goodAt = Date.now();
            if (was && was.told) {
                this.log.info('fullscreen map: on the cluster' + (this.tries ? ' after try ' + this.tries : ''));
                if (this.onProblem) this.onProblem();
            }
            return;
        }
        if (w && !was) {
            if (this.goodAt && Date.now() - this.goodAt >= STEADY_MS) this.tries = 0;
            this.goodAt = 0;
            this.bad = Object.assign({ told: false }, w);
        }
        if (this.bad && !this.wait.retry) this.wait.retry = setTimeout(() => { delete this.wait.retry; this._overdue(); }, RETRY_MS[Math.min(this.tries, RETRY_MS.length - 1)]);
    }

    /* Not there for a RETRY_MS: said, and sent again where that can help. */
    _overdue() {
        const w = this._why(), b = this.bad;
        if (w && b) {
            const news = !b.told || !w.wait || w.why !== b.why;
            Object.assign(b, w, { told: true });
            if (!w.wait) this.tries++;
            if (news) this.log.warn('fullscreen map: not on the cluster: ' + w.why + (w.wait ? '' : ', try ' + this.tries));
            if (!w.wait) this._again();
            if (news && this.onProblem) this.onProblem();
        }
        this._check();
    }

    /* Every layer and the connection made anew, as turned off and on. */
    _again() {
        const w = this.want, bad = this.bad;
        this.close();
        this.bad = bad;
        this.update(w);
        // the info bar back in its small place until it shows
        if (this.onShown) this.onShown();
    }

    /* For the page: { why, wait, tries } once it is not there for a while; null. */
    problem() { return this.bad && this.bad.told ? { why: this.bad.why, wait: !!this.bad.wait, tries: this.tries } : null; }

    _revealIn(name, ms) {
        if (!this.shown && !this.wait['reveal-' + name]) this.wait['reveal-' + name] = setTimeout(() => this._reveal(), ms);
    }

    /* The panel's layers made hidden (_panel), shown together. */
    _reveal() {
        ['reveal-late', 'reveal-loaded'].forEach((n) => { clearTimeout(this.wait[n]); delete this.wait[n]; });
        if (this.shown) return;
        this.shown = true;
        Object.keys(this.layers).filter((n) => n !== 'cover').forEach((n) => this.cr.set(this.layers[n].ref, { visible: true }));
        if (this.onShown) this.onShown();
    }

    /* A panel layer's options: hidden, its scene loaded, until _reveal. */
    _panel(o) {
        return Object.assign({ target: 'panel', klass: 'overlay' }, this.shown ? {} : { visible: false, preload: true }, o);
    }

    update(w) {
        this.want = w;
        // the map's bites (setting fullSigns) and its edge (Developer options): hosted again, every layer drawn again
        // (their shades follow the map's shape)
        // the M look: every layer made again (their places and colours differ), the page's kept drawings dropped
        if (!!w.m !== M || !!w.m !== !!this.m) {
            setM(w.m);
            this._title('');
            Object.keys(this.layers).filter((n) => n !== 'cover').forEach((n) => this._drop(n));
            this.wlast = this.glow = null;
        }
        this.m = !!w.m;
        // worked out again only when what it follows changed (asked several times a second)
        const gi = JSON.stringify([w.cuts, w.edge, w.bites, !!w.m]);
        if (this.geomIn !== gi) { this.geomIn = gi; this.geomOf = mapGeom(w.cuts, w.edge, w.bites, w.m); }
        const g = this.geomOf;
        if (!this.geom || this.geom.key !== g.key) {
            if (this.geom) {
                Object.keys(this.layers).forEach((n) => { this.layers[n].key = null; });
                this.hosted = null;
                if (this.log) this.log.info('fullscreen map: ' + (w.m ? 'M car, ' : '') + 'cut-outs without ' + (offBites(w.cuts).map((i) => i + 1).join() || 'none') + ', ' + g.code + ', ' + g.cuts);
            }
            this.geom = geom = g;
        }
        if (!this.connected) { this.connected = true; this.cr.connect(); }
        if (!!w.checkControl !== !!this.cc) {
            this.cc = !!w.checkControl;
            this.cr.cutout('panel', this.cc ? CCM_WINDOW : null);
            if (this.log) this.log.info('fullscreen map: check control window ' + (this.cc ? 'open' : 'closed'));
        }
        this._draw();
    }

    /* The song's title moving in its own layer (titleFs); '' : none. */
    _title(text) {
        const had = this.layers.title;
        if (had && had.key === text) return;
        if (had) { this._drop('title'); this.cr.drop(this.titleRef); this.titleRef = null; }
        if (!text || !this._clearOf('title', TITLE_RECT)) return;
        const cv = titlePicture(text), px = Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length);
        this.titleRef = this.cr.asset({ target: 'panel', format: 'rgba8', w: cv.w, h: cv.h, sampling: 'bilinear' });
        this.cr.pixels(this.titleRef, null, px);
        const ref = this.cr.effect(this._panel(Object.assign({ z: 11, fs: titleFs(cv.w) }, TITLE_RECT)));
        this.cr.bind(ref, 'u_title', this.titleRef);
        this.cr.uniform(ref, 'u_from', [0]);
        if (cv.w > TITLE_W) this.cr.animate(ref, { property: 'uniform', name: 'u_from', keys: titleKeys(cv.w - TITLE_W), loop: true });
        this.layers.title = { ref, key: text };
        count('full.title', px.length);
    }

    /* A layer of `name` at rect (z), its pixels from draw(cv) when key changed; under: under the hosted map
     * (cluster-render's under_host). */
    _layer(name, rect, key, draw, z, under) {
        let l = this.layers[name];
        if (l && l.key === key) return l;
        if (!l) {
            if (!this._clearOf(name, rect)) return { key, now: null };
            const ref = this.cr.image(this._panel({ z: z === undefined ? 10 : z,
                x: rect.x, y: rect.y, w: rect.w, h: rect.h, iw: rect.iw || rect.w, ih: rect.ih || rect.h, fps: 25, sampling: 'nearest',
                under_host: !!under }));
            l = this.layers[name] = { ref, key: null };
        }
        l.key = key;
        // two canvases taken in turn: the one drawn now, and the last one to tell what changed (the renderer's client
        // copies what it is given)
        const iw = rect.iw || rect.w, ih = rect.ih || rect.h;
        if (!l.cvs || l.cvs[0].w !== iw || l.cvs[0].h !== ih) { l.cvs = [new Canvas(iw, ih), new Canvas(iw, ih)]; l.px = null; }
        l.turn = l.turn ? 0 : 1;
        const cv = l.cvs[l.turn].clear([0, 0, 0, 0]);
        draw(cv);
        const px = Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length), box = l.px ? changedBox(l.px, px, iw, ih) : 'all';
        l.px = px;
        if (!box) return l;
        // only the box that changed (a digit, the song's time) goes to the renderer, unless it is most of the layer
        const whole = box === 'all' || box.w * box.h * 2 > iw * ih || !this.cr.pixels(l.ref, [box], boxPixels(px, iw, box));
        if (whole) this.cr.pixels(l.ref, null, px);
        count('full.' + name, whole ? px.length : box.w * box.h * 4);
        return l;
    }

    /* A shade (outlineShade, the costliest drawing here) worked out once: the last SHADES of them kept, for the speed
     * going over 10 or 100 and back, and the widgets turned through. */
    _shade(cv, key, draw) {
        const k = (this.geom ? this.geom.key : '') + '/' + key, kept = shades;
        let a = kept.get(k);
        // black all over: how dark each pixel is says it all
        if (a) { for (let i = 0; i < a.length; i++) cv.d[i * 4 + 3] = a[i]; } else {
            draw();
            a = new Uint8Array(cv.w * cv.h);
            for (let i = 0; i < a.length; i++) a[i] = cv.d[i * 4 + 3];
        }
        kept.delete(k);
        kept.set(k, a);
        if (kept.size > SHADES) kept.delete(kept.keys().next().value);
    }

    /* A layer drawn at most hz a second: the last asked for when its turn comes; at once while it has none yet or its
     * part `now` of the key (the page) changed. */
    /* Whether rect keeps out of the keep-out zones (KEEP_OUT); a layer over one is logged once and not made. */
    _clearOf(name, rect) {
        const k = keepOutOf(rect);
        if (!k) return true;
        this.refused = this.refused || {};
        if (!this.refused[name]) { this.refused[name] = true; this.log.warn(`fullscreen map: ${name} not shown: it would be over BMW's ${k.name} (black box)`); }
        return false;
    }

    _paced(name, hz, rect, key, now, draw, z) {
        const l = this.layers[name];
        if (l && l.key === key) return;
        const due = (this.at[name] || 0) + 1000 / hz - Date.now();
        if (!l || l.now !== now || due <= 0) {
            clearTimeout(this.wait[name]); delete this.wait[name];
            this.at[name] = Date.now();
            this._layer(name, rect, key, draw, z).now = now;
        } else if (!this.wait[name]) this.wait[name] = setTimeout(() => { delete this.wait[name]; this._draw(); }, due);
    }

    /* A band's fill and the drive's most: an effect layer over its empty band (bandFs), its uniforms sent when they
     * change (the fill in steps of a pixel up the band). The fill glides to each new value (_glide). */
    _band(name, i, b) {
        const len = BAND.bottom - BAND.top, step = (v) => Math.round(v * len) / len;
        const f = isNum(b.v) && b.v > 0 && b.max > 0 ? step(clamp(b.v / b.max, 0, 1)) : 0;
        const peak = isNum(b.peak) && b.peak > 0 && b.max > 0 ? step(clamp(b.peak / b.max, 0, 1)) : -1;
        let l = this.layers[name];
        if (!l) {
            const box = bandBox(i);
            const ref = this.cr.effect(this._panel({ z: 11, x: WIDGET_RECT.x + box.x, y: WIDGET_RECT.y + box.y, w: box.w, h: box.h, fs: bandFs(i) }));
            l = this.layers[name] = { ref, key: null, u: {} };
        }
        this._uniform(name, 'u_peak', peak);
        l.to = f;
        if (l.now === undefined) { l.now = f; this._uniform(name, 'u_fill', f); } else if (l.now !== f && !this.gliding) {
            this.glideAt = Date.now();
            this.gliding = setInterval(() => this._glide(), GLIDE_MS);
        }
    }
    _uniform(name, k, v) {
        const l = this.layers[name];
        if (l.u[k] !== v) { l.u[k] = v; this.cr.uniform(l.ref, k, [v]); count('full.' + name, 0); }
    }
    /* The bands' fills a step nearer their values: every GLIDE_MS while one is on its way, a number a band sent, nothing drawn. */
    _glide() {
        const now = Date.now(), k = 1 - Math.exp(-(now - this.glideAt) / GLIDE_TAU), len = BAND.bottom - BAND.top;
        this.glideAt = now;
        const left = ['pbar0', 'pbar1'].filter((n) => {
            const l = this.layers[n];
            if (!l || l.now === l.to) return false;
            l.now += (l.to - l.now) * k;
            if (Math.abs(l.to - l.now) * len < 1) l.now = l.to;
            this._uniform(n, 'u_fill', Math.round(l.now * len) / len);
            return l.now !== l.to;
        });
        if (!left.length) this._glideEnd();
    }
    _glideEnd() { clearInterval(this.gliding); this.gliding = null; }

    /* The speed as text the renderer draws (speedFonts): its line and unit a picture drawn once a unit, the number two text
     * layers over it, the outline under the fill; each change of the number a message of a few bytes. */
    _speedText(w) {
        this._drop('speed');
        const at = M ? { x: MLOOK.SPEED_RECT.x + MLOOK.NUM_RIGHT - NUM_RIGHT, y: MLOOK.SPEED_RECT.y + MLOOK.BASE - BASE } : SPEED_RECT;
        this._layer('speedbase', M ? MLOOK.SPEED_RECT : SPEED_RECT, String(w.unit), (cv) => drawSpeedBase(cv, w), 10);
        if (!this.speedFont) {
            const f = speedFonts();
            this.speedFont = { outline: this.cr.font(f.outline), fill: this.cr.font(f.fill) };
            count('full.speedfont', 2 * f.fill.pixels.length);
        }
        const txt = speedWord(w.speed);
        const rect = { x: at.x, y: at.y, w: NUM_RIGHT + SPEED_PAD, h: SPEED_RECT.h, max: 4, align: 'right' };
        [['speedout', this.speedFont.outline, COL.outline.map((v) => v / 255), 11], ['speednum', this.speedFont.fill, [0.949, 0.961, 0.98, 1], 12]].forEach(([name, font, color, z]) => {
            if (!this.layers[name] && this._clearOf(name, rect)) this.layers[name] = { ref: this.cr.text(this._panel(Object.assign({ font, color, z, text: txt }, rect))), key: txt };
        });
        this.speed(w.speed);
    }

    /* The number alone, between updates: a message of a few bytes, and only when it changed. */
    speed(v) {
        const txt = speedWord(v);
        ['speedout', 'speednum'].forEach((name) => {
            const l = this.layers[name];
            if (!l || l.key === txt || !this.cr.ready) return;
            l.key = txt;
            this.cr.setText(l.ref, txt);
            count('full.' + name, txt.length);
        });
    }

    /* The page into cv. The trip and tyre pages (widgetParts) with the layout of the last draw: that draw's pixels, and
     * over the base again only the parts whose value changed; else the whole page, and its base kept for next time. */
    _widget(cv, w) {
        const wp = !w.alert && widgetParts(w.page, w.widget), last = this.wlast;
        this.wlast = null;
        if (!wp) { drawWidget(cv, w.page, w.widget, w.alert); return; }
        const keys = wp.parts.map((q) => q.id + '=' + q.key);
        if (last && last.key === wp.key && last.cv !== cv && last.cv.w === cv.w && last.cv.h === cv.h && last.ids === wp.parts.map((q) => q.id).join()) {
            cv.d.set(last.cv.d);
            wp.parts.forEach((q, i) => {
                if (last.keys[i] === keys[i]) return;
                copyRect(cv, last.base, q.rect);
                q.draw(cv);
            });
            count('full.widgetparts', 1);
            this.wlast = Object.assign(last, { cv, keys });
            return;
        }
        const base = last && last.key === wp.key && last.base.w === cv.w && last.base.h === cv.h ? last.base : new Canvas(cv.w, cv.h).clear([0, 0, 0, 0]);
        if (base !== (last && last.base)) wp.base(base);
        cv.d.set(base.d);
        wp.parts.forEach((q) => q.draw(cv));
        this.wlast = { key: wp.key, ids: wp.parts.map((q) => q.id).join(), base, cv, keys };
    }

    _dropSpeedText() { ['speednum', 'speedout', 'speedbase'].forEach((n) => this._drop(n)); }

    _drop(name) { if (this.layers[name]) { this.cr.drop(this.layers[name].ref); delete this.layers[name]; } }

    _draw() {
        const w = this.want;
        if (!w || !this.connected) return;
        const cam = !!w.cam, setup = M && !cam && w.setup ? w.setup : null;
        if (this.hosted !== (cam ? 'cam' : 'map')) {
            this.hosted = cam ? 'cam' : 'map';
            this.cr.host('panel', Object.assign({ target: 'map', feather: MAP_FEATHER }, this.geom.host, cam ? CAM_SRC : this.geom.src, this.geom.shape));
        }
        if (!this.layers.cover) {
            const ref = this.cr.effect(Object.assign({ target: 'map', klass: 'ambient', z: -1000, contend: 1, fs: COVER_FS }, COVER));
            this.layers.cover = { ref, key: null, u: {} };
        }
        const dest = !cam && w.unit !== null && w.dest && (w.dest.arrival || w.dest.left || w.dest.dist) ? w.dest : null;
        // speed off: no number, no line over it and no shade under it. The shade's layer stays, drawn clear: the renderer
        // hosts the map only while a layer of this client is drawn over the host's rect (cluster-render compositor.cpp
        // host_eligibility), and without it the fullscreen map ends
        // as wide as the number: drawn again when its count of characters changes
        const n = w.unit === null ? 0 : isNum(w.speed) ? String(Math.round(w.speed)).length : 2, SR = M ? MLOOK.SHADE_RECT : SPEED_SHADE_RECT;
        const dark = () => (M ? MLOOK.darks(n && MLOOK.SPEED_RECT.x + MLOOK.NUM_RIGHT - n * digitW(new Canvas(1, 1)), setup, dest) : [speedDark(n)]);
        this._layer('speedshade', SR, n || setup ? 'shade' + n + (setup ? 'setup' : '') + (M && dest ? 'dest' : '') : 'clear', (cv) => {
            if (n || setup) this._shade(cv, 'speed' + [n, !!setup, !!(M && dest)].join(), () => outlineShade(cv, rectCells(SR, dark()), undefined, SPEED_GLOW, SR));
        }, 9);
        if (setup) this._layer('setup', MLOOK.SETUP_RECT, JSON.stringify(setup), (cv) => MLOOK.setup(cv, setup, mTools), 11);
        else this._drop('setup');
        if (!n) { this._drop('speed'); this._dropSpeedText(); } else {
            if (this.cr.ready && this.cr.texts) this._speedText(w);
            else { this._dropSpeedText(); this._paced('speed', SPEED_HZ, M ? MLOOK.SPEED_RECT : SPEED_RECT, JSON.stringify([isNum(w.speed) ? Math.round(w.speed) : null, w.unit]), '', (cv) => drawSpeed(cv, w)); }
        }
        if (w.grid) this._layer('grid', GRID_RECT, 'grid', drawGrid, 60);
        else this._drop('grid');
        // the lines drawn on the Map editor page, shown (its Show on cluster)
        if (w.sketch && w.sketch.length) this._layer('sketch', GRID_RECT, w.sketchKey, (cv) => drawSketch(cv, w.sketch), 61);
        else this._drop('sketch');
        if (dest) this._layer('dest', M ? MLOOK.DEST_RECT : DEST_RECT, JSON.stringify(dest), (cv) => drawDest(cv, dest), 11);
        else this._drop('dest');
        const a = w.assist, up = !!dest, an = up ? 'assistup' : 'assist';
        this._drop(up ? 'assist' : 'assistup');
        if (a && (a.cruise || a.limiter || a.wheel)) this._layer(an, (M ? MLOOK : { ASSIST_UP, ASSIST_RECT })[up ? 'ASSIST_UP' : 'ASSIST_RECT'], JSON.stringify(a), (cv) => drawAssist(cv, a), 11);
        else this._drop(an);
        // under the map (cluster-render's under_host): black where the map fades out, never over it
        if (w.hideLogo) this._layer('logo', LOGO_RECT, '1', drawLogoCover, 8, true);
        else this._drop('logo');
        if (isLogo(w.mLogo) && !cam) this._layer('mlogo', MLOGO_RECT, w.mLogo, (cv) => mLogo.draw(cv, w.mLogo, MLOGO_H), 11);
        else this._drop('mlogo');
        const r = (v) => (isNum(v) ? Math.round(v) : null);
        if (isNum(w.oil) || isNum(w.coolant)) this._layer('corner', CORNER_RECT, JSON.stringify([r(w.oil), r(w.coolant)]), (cv) => drawCorner(cv, w));
        else this._drop('corner');
        if (isNum(w.soc)) this._layer('soc', SOC_RECT, String(Math.round(w.soc)), (cv) => drawSoc(cv, w.soc));
        else this._drop('soc');
        if (cam) { this._title(''); ['wshade', 'widget', 'pvals', 'pbar0', 'pbar1', 'timeline', 'tbar'].forEach((n) => this._drop(n)); this.drawn = null; return; }
        // No widget ('none'): the map alone
        const page = w.alert ? 'alert' : w.page === 'none' ? null : w.page;
        // the page, then its shade from what it drew (the power values and the song's timeline counted in)
        if (page) this._paced('widget', WIDGET_HZ, WIDGET_RECT, JSON.stringify([page, w.widgetKey, w.alert]), page,
            (cv) => {
                // a song's title too long for the page moves in a layer of its own, changed with the page
                const m = page === 'media' && w.widget && w.widget.media, long = !!m && !!(m.title || m.artist) && titleLine(cv, m).long;
                this.long = long ? String(m.title || m.artist).replace(/\s+/g, ' ').trim() : '';
                this._widget(cv, long ? Object.assign({}, w, { widget: { media: Object.assign({ titleMoves: true }, m) } }) : w);
                this.drawn = cv;
            });
        else { this._drop('widget'); this.drawn = null; }
        this._title(page === 'media' ? this.long : '');
        if (page && this.drawn) {
            const extra = (page === 'power' && w.widget && w.widget.power ? [POWER_VALUES] : [])
                .concat(page === 'media' && w.song && w.song.total > 0 ? [TIMELINE] : []).concat(this.layers.title ? [TITLE_RECT] : []);
            // the page's pixels read again only when it was drawn again or what is counted in changed
            const gk = extra.map((r) => r.x + ',' + r.y).join(';');
            // the fuel, trip and tyre pages: the shade from their layout drawn with the widest values, worked out once a layout
            const shape = shadeShape(page, w.widget, w.alert), sk = shape && page + JSON.stringify(shape);
            if (sk ? !this.glow || this.glow.sk !== sk || this.glow.gk !== gk : !this.glow || this.glow.cv !== this.drawn || this.glow.gk !== gk) {
                let from = this.drawn;
                if (sk) {
                    from = this.shapeCv = this.shapeCv && this.shapeCv.w === this.drawn.w && this.shapeCv.h === this.drawn.h ? this.shapeCv : new Canvas(this.drawn.w, this.drawn.h);
                    from.clear([0, 0, 0, 0]);
                    drawWidget(from, page, shape, null);
                }
                const g = glowCells(from, extra);
                this.glow = { cv: this.drawn, sk, gk, g, key: cellsKey(g) };
            }
            const g = this.glow.g;
            this._layer('wshade', WIDGET_SHADE_RECT, this.glow.key, (cv) => this._shade(cv, 'w' + this.glow.key, () => outlineShade(cv, g, SHADE_TOP - WIDGET_SHADE_RECT.y, undefined, WIDGET_SHADE_RECT)), 9);
        } else this._drop('wshade');
        // Power & torque's bars and values, between the page's draws
        const pw = page === 'power' && w.widget && w.widget.power;
        if (pw) {
            this._paced('pvals', POWER_HZ, POWER_VALUES, JSON.stringify(powerBars(pw).map((b) => [isNum(b.v) ? Math.round(b.v) : null, b.unit])), '',
                (cv) => drawPowerValues(cv, pw), 11);
            powerBars(pw).forEach((b, i) => this._band('pbar' + i, i, b));
        } else ['pvals', 'pbar0', 'pbar1'].forEach((n) => this._drop(n));
        // the song's timeline under Now Playing: its time drawn again each second it moves, its bar each BAR_S
        const song = page === 'media' && w.song && w.song.total > 0 ? w.song : null;
        if (song) {
            const p = song.paused ? 'p' : '';
            this._layer('timeline', TIME_NUM, Math.floor(song.elapsed) + p, (cv) => drawTimeNum(cv, song), 11);
            this._layer('tbar', TIME_BAR, Math.floor(song.elapsed / BAR_S) + '/' + Math.round(song.total) + p, (cv) => drawTimeBar(cv, song), 11);
        } else ['timeline', 'tbar'].forEach((n) => this._drop(n));
    }

    close() {
        Object.keys(this.wait).forEach((n) => clearTimeout(this.wait[n]));
        this.wait = {};
        this._glideEnd();
        if (this.connected) {
            if (this.hosted) this.cr.unhost('map');
            this._title('');
            Object.keys(this.layers).forEach((n) => this._drop(n));
            if (this.speedFont) [this.speedFont.outline, this.speedFont.fill].forEach((f) => this.cr.drop(f));
            this.cr.close();
        }
        this.hosted = false;
        this.layers = {};
        this.speedFont = this.titleRef = null;
        this.long = '';
        this.connected = this.shown = false;
        this.want = this.panel = this.hosting = this.bad = null;
    }
}

module.exports = { rectCells, SPEED_GLOW, READY_MS, REVEAL_MS, RETRY_MS, TITLE_RECT, TITLE_W, titleKeys, titlePicture, shadeShape, widgetParts, copyRect, CCM_WINDOW, speedDark, changedBox, boxPixels, KEEP_OUT, GEAR_WIN, keepOutOf, GRID_RECT, WIDGET_SHADE_RECT, SPEED_SHADE_RECT, FullMap, glowCells, cellsKey, outlineShade, mapFade, WIDGETS, W, H, MAP_HOST, MAP_SRC, MAP_FEATHER, MAP_SHAPE, mapGeom, LIMIT_BITES, EDRIVE_BITES, offBites, defaultBites, setM, edgeCode, bitesCode, roundLine, drawSketch, cleanBites, DEFAULT_BITES, BITES, MAP_FEATURES, LINE, BAND, BANDS, bandAt, bandBox, bandFs, rimX, drawPowerValues, powerBars, drawAssist, drawDest, DEST_RECT, ASSIST_UP, speedFonts, drawSpeedBase, ASSIST_RECT, POWER_VALUES, SPEED_RECT, CORNER_RECT, SOC_RECT, LOGO_RECT, LOGO_CORE, LOGO_SLANT, WIDGET_RECT, TIMELINE, drawSpeed,
    drawCorner, drawLogoCover, MLOGO_RECT, MLOGO_H, drawSoc, drawWidget, shade, drawTimeline, drawMedia, drawTyres, drawPower, fuelText, fuelLit };
