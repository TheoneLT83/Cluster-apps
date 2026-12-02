// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * full_map - the fullscreen map (setting clusterFull) over the cluster's Map view: BMW's own dials, turn signals,
 * bottom strip stay; over them (target `panel`, 1920 x 720) Waze's map between the dials (MAP_HOST) and image layers of
 * the cluster renderer, each where
 * BMW's own sits. The right-side pages, the corner readings and their places follow Cluster+ (chyiz/idrive7-cluster-plus,
 * GPL-3.0, measured on the car); the cluster hides its own right-side widget while anything is drawn outside the map.
 *
 *   speed      the car's real speed (the info bar's KM/H) on a tile in place of BMW's number on the left
 *   corner     the engine oil and coolant temperatures in the bottom left corner
 *   soc        a hybrid's battery charge in the bottom right corner
 *   logo       with Hide logo on the cluster, black round BMW's badge (top middle): the cover cluster-render holds over
 *              the badge is black, and this makes the map round it black too, so the cover shows as part of the edge
 *   widget     in the engine speed's dial on the right, one of the pages chosen (WIDGETS), the BC button going to the
 *              next: Now Playing (the album art, the title, the artist; its timeline a layer of
 *              its own), Tyre pressure & alerts (the four tyres against their targets; while a tyre is low or the
 *              gearbox hot, that alert in their place until the BC button dismisses it), Trip & powertrain (fuel used
 *              on average, the engine oil and coolant, the gearbox oil, the fuel range, a hybrid's electric range), Power & torque (two bars filling up)
 *
 * Every layer is drawn again only when what it shows changed (each has a key); the speed at most SPEED_HZ a second,
 * the page's values WIDGET_HZ (another page at once), the song's timeline once a second.
 *
 *   const fm = new FullMap({ log });
 *   fm.update({ speed, unit, oil, coolant, soc, hideLogo, page, pages, alert, widget: { ... }, widgetKey, song });
 *   fm.close();
 */
const { ClusterRender } = require('./cluster_render_client.js');
const { Canvas } = require('./kit/canvas');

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
const WIDGET_SHADE_RECT = { x: 1124, y: 40, w: 656, h: 640 };
const WIDGET_GLOW = { cell: 8, grow: 3, radius: 8, lo: 0.015, hi: 0.3, peak: 180, alpha: 40 };
/* The shade under the speed, the widgets' way (outlineShade): round the number and its unit (SPEED_DARK, the panel's
 * px: the widest number, 0-299), smooth on every side, in a layer of its own drawn once. */
const SPEED_SHADE_RECT = { x: 232, y: 232, w: 520, h: 336 };
const SPEED_DARK = { x: 392, y: 366, w: 200, h: 68 };
const SPEED_GLOW = Object.assign({}, WIDGET_GLOW, { radius: 5, hi: 0.35 });
const NUM_SIZE = 93, UNIT_SIZE = 32, UNIT_DX = 17, UNIT_UP = 48;
/* The black round the badge's cover: LOGO_RECT, black inside LOGO_CORE (its px) and fading out over LOGO_FADE px
 * (the badge measured from the owner's photo of an M60i, 2026-12-02). */
const LOGO_RECT = { x: 740, y: 0, w: 440, h: 132 }, LOGO_CORE = { x: 28, y: 0, w: 384, h: 100, r: 24 }, LOGO_FADE = 28;
const CORNER_RECT = { x: 8, y: 643, w: 116, h: 66 };
const SOC_RECT = { x: 1816, y: 646, w: 98, h: 66 };
const WIDGET_RECT = { x: 1244, y: 88, w: 536, h: 520 };
/* Power & torque: its bars' middle, top, bottom (in the page) and width; each bar's fill a layer of one colour moved and
 * sized at every car sample (no pixels sent), the values under them POWER_VALUES (at most POWER_HZ a second), the rest
 * with the page. */
const POWER = { mx: 194, top: 160, bottom: 384, bw: 64 }, POWER_HZ = 10;
const POWER_VALUES = { x: WIDGET_RECT.x + 40, y: WIDGET_RECT.y + POWER.bottom + 4, w: 312, h: 68 };
/* Now Playing's art and the middle of what is under it; the timeline under the artist. */
const ART = { x: 132, y: 98, side: 176 }, MID = ART.x + ART.side / 2;
const TIMELINE = { x: WIDGET_RECT.x + MID - 180, y: WIDGET_RECT.y + 362, w: 360, h: 52 };
/* Waze over the cluster between BMW's dials, under these layers: from dial to dial and from under the dials' top
 * numbers (over BMW's logo) down to the bottom strip; Waze's middle rows, sized a multiple of 4 so it can go packed; its
 * edges faded into BMW's picture over MAP_FEATHER px, in the owner's outline (2026-12-01): an oval, rounded MAP_SHAPE at
 * the corners, less a soft bite over BMW's speed limit sign, bottom left (cluster-render's shaped host; an older one
 * fades a plain rectangle). No layer near BMW's gear (by D): any there leaves a black box
 * over the right-side widget in D until the next D/S change (cluster-render 0.6.27, measured on the car). */
// over BMW's eDrive logo, the oval's corners clear of the dials' numbers (the left 100, the right 40), down to the speed limit sign
// (the owner's photos, 2026-12-01); the page's shade starts at SHADE_TOP, under the right dial's numbers
// the left edge clear of the left dial's numbers; the source cropped as much, so the map keeps its scale
const MAP_HOST = { x: 184, y: 68, w: 1512, h: 556 }, MAP_SRC = { src_x: 18, src_y: 46, src_w: 1052, src_h: 388 };
/* Turn View's or Side view's camera (main.js, want.cam): in the map's place, its shape and size (Side view's copy is
 * the hosted video; Turn View draws into the host's rect, its slot file 'turnview'), the speed kept, the page gone
 * meanwhile; back as before when the camera goes. CAM_SRC: Side view's picture (1088x372 of it seen) cropped to the
 * map's shape. */
const CAM_SRC = { src_x: 38, src_y: 0, src_w: 1012, src_h: 372 };
const MAP_FEATHER = 64, SHADE_TOP = 140;
// the top corners wide (clear of the dials' top numbers), the bottom ones tight (more map by Power %), the bite round the 50 sign
const MAP_SHAPE = { radius: 700, radius_y: 278, radius_bottom: 280, radius_bottom_y: 250, bite_x: 510, bite_y: 590, bite_w: 62, bite_h: 80,
    bite_radius: 31 };
/* waze-on-cluster's settings that send a hosted map with less upload (its README, "Experimental"): asked of its patchd
 * (it owns features.conf) when the fullscreen map turns on, main.js. */
const MAP_FEATURES = { always_packed: 1, hosted_vpp_scale: 1 };
const SPEED_HZ = 8, WIDGET_HZ = 2;
const COL = {
    white: '#f2f5fa', cyan: '#38c7ff', icy: '#5bc8ff', soft: '#9ec5eb', tag: '#7fb8f0', grey: '#b4bcc6', amber: '#ffb347',
    red: '#ef4444', outline: [2, 6, 12, 242], divider: [80, 125, 175, 105], track: [36, 56, 78, 175], tile: [16, 28, 46, 235],
    rim: [68, 112, 160, 180], purple: '#b35cff',
};
/* The pages the BC button goes through, in this order (each on with its setting, main.js). */
const WIDGETS = ['media', 'tyres', 'trip', 'power'];
/* Engine oil colder than this: blue (not warmed up); hotter than OIL_HOT: amber. Coolant hotter than COOLANT_HOT: red. */
const OIL_COLD = 70, OIL_HOT = 118, COOLANT_HOT = 108, GEARBOX_HOT = 105;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const deg = (v) => (isNum(v) ? Math.round(v) + '°C' : '--°C');

/* Text with a thin dark outline, readable over the map and the art. */
function outlined(cv, s, x, y, size, col, o) {
    const opt = Object.assign({ literal: true }, o || {}), r = size >= 26 ? 2 : 1;
    [[-r, 0], [r, 0], [0, -r], [0, r], [-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([dx, dy]) => cv.text(s, x + dx, y + dy, size, COL.outline, opt));
    cv.text(s, x, y, size, col, opt);
}
/* Text with a soft shadow (over the map). */
function clean(cv, s, x, y, size, col, o) {
    const opt = Object.assign({ literal: true }, o || {});
    cv.text(s, x + 1, y + 2, size, [2, 5, 10, 185], opt);
    cv.text(s, x, y, size, col, opt);
}
/* The first of sizes the text fits w at, else the smallest cut with '...'. */
function fitLine(cv, s, w, sizes, font) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    for (const size of sizes) if (cv.textWidth(s, size, { font, literal: true }) <= w) return { text: s, size };
    const size = sizes[sizes.length - 1], cps = Array.from(s);
    while (cps.length > 3 && cv.textWidth(cps.join('').trim() + '...', size, { font, literal: true }) > w) cps.pop();
    return { text: cps.join('').trim() + '...', size };
}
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
const SHADE = { cx: 198, cy: 268, rx: 196, ry: 236, soft: 0.45, peak: 150 };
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
 * spread smooth between cell centres, made dark from LO up to full at HI; faded in from clipTop (the map's top) over 48 px. */
function outlineShade(cv, g, clipTop, glow) {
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
    const at = (x, y) => a[clamp(y, 0, gh - 1) * gw + clamp(x, 0, gw - 1)];
    for (let y = 0; y < cv.h; y++) {
        const top = clipTop === undefined ? 1 : clamp((y - clipTop) / 48, 0, 1);
        if (top <= 0) continue;
        const fy = (y + 0.5) / G.cell - 0.5, y0 = Math.floor(fy), ty = fy - y0;
        for (let x = 0; x < cv.w; x++) {
            const fx = (x + 0.5) / G.cell - 0.5, x0 = Math.floor(fx), tx = fx - x0;
            const v = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
            if (v <= G.lo) continue;
            const t = clamp((v - G.lo) / (G.hi - G.lo), 0, 1), o = (y * cv.w + x) * 4;
            cv.d[o] = cv.d[o + 1] = cv.d[o + 2] = 0;
            cv.d[o + 3] = Math.round(G.peak * t * t * (3 - 2 * t) * top);
        }
    }
}
/* A bar BMW's way: its right end slanted ('/'). */
function slantBar(cv, x0, y, w, h, fill, col) {
    if (fill <= 0) return;
    for (let row = 0; row < h; row++) cv.fillRect(x0, y + row, Math.max(1, Math.min(w, fill) - row), 1, col);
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
/* The speed under BMW's line: the number right-aligned at NUM_RIGHT, the unit after it. */
function drawSpeed(cv, s) {
    speedLine(cv);
    const txt = isNum(s.speed) ? String(Math.round(s.speed)) : '--';
    // bold, as BMW's own number
    outlined(cv, txt, NUM_RIGHT, BASE, NUM_SIZE, COL.white, { font: 'bold', align: 'right' });
    outlined(cv, s.unit || 'km/h', NUM_RIGHT + UNIT_DX, BASE - UNIT_UP, UNIT_SIZE, COL.white, { font: 'bold' });
}
/* Black inside LOGO_CORE, fading out round it over LOGO_FADE px. */
function drawLogoCover(cv) {
    const c = LOGO_CORE, d = cv.d;
    for (let y = 0; y < cv.h; y++) {
        for (let x = 0; x < cv.w; x++) {
            // distance from the core's rounded rect (0 inside)
            const qx = Math.max(Math.abs(x + 0.5 - (c.x + c.w / 2)) - (c.w / 2 - c.r), 0);
            const qy = Math.max(Math.abs(y + 0.5 - (c.y + c.h / 2)) - (c.h / 2 - c.r), 0);
            const dist = Math.max(0, Math.hypot(qx, qy) - c.r), a = Math.max(0, 1 - dist / LOGO_FADE);
            const i = (y * cv.w + x) * 4;
            d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = Math.round(255 * a * a * (3 - 2 * a));
        }
    }
}
/* The engine oil over the coolant, bottom left. */
function drawCorner(cv, c) {
    const oilCol = !isNum(c.oil) ? COL.grey : c.oil < OIL_COLD ? COL.icy : c.oil >= OIL_HOT ? COL.amber : COL.white;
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
    cv.roundRect(MID - 29, ART.y + 98, 26, 22, 11, COL.icy);
    cv.roundRect(MID + 7, ART.y + 90, 26, 22, 11, COL.icy);
    cv.fillRect(MID - 8, ART.y + 52, 5, 56, COL.icy);
    cv.fillRect(MID + 28, ART.y + 46, 5, 54, COL.icy);
    cv.fillRect(MID - 8, ART.y + 46, 41, 8, COL.icy);
}

/* Now Playing: the art alone (no backdrop of it), the title and the artist under it (the timeline: drawTimeline). */
function drawMedia(cv, m) {
    const playing = !!(m && (m.title || m.artist));
    if (playing && m.art) {
        cv.drawImage(m.art.rgba, m.art.w, m.art.h, ART.x, ART.y, ART.side, ART.side);
        cv.strokeRoundRect(ART.x, ART.y, ART.side, ART.side, 4, 1, [255, 255, 255, 52]);
    } else {
        glowAt(cv, MID, ART.y + ART.side / 2, 138, [56, 178, 246], playing ? 38 : 24);
        noteTile(cv);
    }
    if (!playing) {
        clean(cv, 'No media playing', MID, 338, 30, '#cbd2dc', { font: 'bold', align: 'center' });
        clean(cv, 'Press BC for the next page', MID, 376, 21, COL.grey, { font: 'label', align: 'center' });
        return;
    }
    const t = fitLine(cv, m.title || m.artist, 392, [42, 38, 35, 32], 'bold');
    clean(cv, t.text, MID, 318, t.size, COL.white, { font: 'bold', align: 'center' });
    if (m.title && m.artist) { const a = fitLine(cv, m.artist, 388, [31, 28, 25], 'label'); clean(cv, a.text, MID, 352, a.size, '#dde3ec', { font: 'label', align: 'center' }); }
}
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
/* The song's timeline: the time left over a slanted bar filled to where the song is. */
function drawTimeline(cv, t) {
    const w = TIMELINE.w, f = t.total > 0 ? clamp(t.elapsed / t.total, 0, 1) : 0;
    clean(cv, (t.paused ? 'PAUSED  ' : '') + '-' + mmss(Math.max(0, t.total - t.elapsed)), w, 20, 22, t.paused ? COL.amber : '#e4eaf2', { font: 'label', align: 'right' });
    slantBar(cv, 0, 34, w, 12, w, COL.track);
    slantBar(cv, 0, 34, w, 12, Math.max(14, Math.round(w * f)), t.paused ? [255, 179, 71, 255] : [69, 214, 255, 255]);
}

/* The four tyres round a car seen from above, each its pressure and its target (or none); the alert's tyres amber. */
function tyreBlock(cv, t, carY, frontY, rearY, hot) {
    const mx = 198, lx = 42, rx = 354, cw = 58, ch = 148, cx = mx - cw / 2, unit = t.unit || { fmt: (v) => v.toFixed(1), name: 'bar' };
    cv.roundRect(cx, carY, cw, ch, 18, [16, 28, 46, 225]);
    cv.strokeRoundRect(cx, carY, cw, ch, 18, 2, [92, 142, 198, 205]);
    cv.roundRect(cx + 9, carY + 36, cw - 18, 72, 9, [9, 16, 28, 225]);
    cv.strokeRoundRect(cx + 9, carY + 36, cw - 18, 72, 9, 1.5, [76, 122, 174, 160]);
    [['FL', cx - 13, carY + 14, lx, frontY, 'left'], ['FR', cx + cw + 2, carY + 14, rx, frontY, 'right'],
        ['RL', cx - 13, carY + 102, lx, rearY, 'left'], ['RR', cx + cw + 2, carY + 102, rx, rearY, 'right']].forEach(([k, wx, wy, tx, ty, align]) => {
        const p = (t.bar || {})[k], tg = (t.target || {})[k], low = (t.low || []).indexOf(k) >= 0;
        const sev = low ? (hot ? 'red' : 'amber') : !isNum(p) ? 'none' : 'ok';
        const wCol = sev === 'red' ? [239, 68, 68, 255] : sev === 'amber' ? [255, 179, 71, 255] : sev === 'ok' ? [56, 199, 255, 240] : [86, 104, 128, 185];
        if (low) cv.roundRect(wx - 3, wy - 3, 17, 34, 5, sev === 'red' ? [239, 68, 68, 95] : [255, 179, 71, 95]);
        cv.roundRect(wx, wy, 11, 28, 3, wCol);
        const pCol = sev === 'red' ? COL.red : sev === 'amber' ? COL.amber : COL.white;
        outlined(cv, k, tx, ty, 14, low ? pCol : COL.tag, { font: 'bold', align });
        outlined(cv, isNum(p) ? unit.fmt(p) + ' ' + unit.name : '-- ' + unit.name, tx, ty + 31, 30, pCol, { font: 'num', align });
        outlined(cv, isNum(tg) ? 'target ' + unit.fmt(tg) : '', tx, ty + 56, 20, COL.soft, { font: 'bold', align });
    });
}
/* Tyre pressure & alerts: the four tyres; with an alert (a low tyre, the gearbox hot) its banner, the detail and the
 * BC button to dismiss it. */
function drawTyres(cv, t, alert) {
    const mx = 198;
    if (!alert) {
        glowAt(cv, mx, 244, 156, [56, 178, 246], 24);
        outlined(cv, 'TYRE PRESSURE', mx, 114, 18, COL.grey, { font: 'bold', align: 'center' });
        cv.fillRect(56, 128, 284, 2, COL.divider);
        tyreBlock(cv, t, 166, 168, 276, false);
        if (!Object.keys(t.bar || {}).length) outlined(cv, 'Updates once rolling', mx, 396, 17, COL.grey, { font: 'label', align: 'center' });
        return;
    }
    const red = alert.severity === 'red', col = red ? COL.red : COL.amber;
    glowAt(cv, mx, 242, 176, red ? [239, 68, 68] : [255, 179, 71], 44);
    cv.roundRect(48, 92, 300, 40, 8, red ? [88, 16, 22, 232] : [78, 48, 10, 232]);
    cv.strokeRoundRect(48, 92, 300, 40, 8, 2, red ? [239, 68, 68, 245] : [255, 179, 71, 245]);
    const b = fitLine(cv, '!  ' + String(alert.title).toUpperCase(), 280, [20, 18, 16], 'bold');
    outlined(cv, b.text, mx, 120, b.size, red ? '#ffd6d6' : '#fff0c7', { font: 'bold', align: 'center' });
    if (alert.kind === 'tyres') tyreBlock(cv, t, 154, 156, 260, red);
    else {
        outlined(cv, alert.hero || '--', mx, 236, 72, col, { font: 'num', align: 'center' });
        outlined(cv, alert.advice || '', mx, 300, 20, COL.soft, { font: 'label', align: 'center' });
    }
    if (alert.detail) { const d = fitLine(cv, alert.detail, 336, [21, 19, 17], 'bold'); outlined(cv, d.text, mx, 366, d.size, col, { font: 'bold', align: 'center' }); }
    outlined(cv, 'Press BC to dismiss', mx, 398, 17, COL.grey, { font: 'label', align: 'center' });
}

/* Trip & powertrain: two columns of readings under a header (Cluster+'s Trip & Powertrain). */
function drawTrip(cv, p) {
    const mx = 194, lx = 48, rx = 340, f = p.fuel || {};
    outlined(cv, 'TRIP & POWERTRAIN', mx, 122, 17, COL.grey, { font: 'bold', align: 'center' });
    cv.fillRect(lx, 134, rx - lx, 2, COL.divider);
    const cell = (label, text, x, y, align, col) => {
        outlined(cv, label, x, y, 15, COL.tag, { font: 'bold', align });
        outlined(cv, text, x, y + 30, 28, col || COL.white, { font: 'num', align });
    };
    // the temperatures over the fuel: oil, coolant, gearbox; the average, the range, a hybrid's electric range
    cell('OIL', deg(p.oil), lx, 164, 'left', !isNum(p.oil) ? COL.white : p.oil < OIL_COLD ? COL.icy : p.oil >= OIL_HOT ? COL.amber : COL.white);
    cell('COOLANT', deg(p.coolant), mx, 164, 'center', isNum(p.coolant) && p.coolant >= COOLANT_HOT ? COL.red : COL.white);
    cell('GEARBOX', deg(p.gearbox), rx, 164, 'right', isNum(p.gearbox) && p.gearbox >= GEARBOX_HOT ? COL.amber : COL.white);
    cell('AVERAGE', f.average && isNum(f.average.value) ? f.average.value.toFixed(1) + ' ' + f.average.unit.replace('100km', '100') : '--', lx, 226, 'left');
    cell('RANGE', isNum(p.range) ? Math.round(p.range) + ' km' : '-- km', p.hybrid ? mx : rx, 226, p.hybrid ? 'center' : 'right');
    if (p.hybrid) cell('EV RANGE', isNum(p.evRange) ? Math.round(p.evRange) + ' km' : '-- km', rx, 226, 'right', COL.cyan);
}

/* Power & torque: two bars filling from the bottom up to the value, the most this drive marked, the value under each. */
function drawPower(cv, p) {
    const { mx, top, bottom, bw } = POWER;
    outlined(cv, 'POWER & TORQUE', mx, 122, 17, COL.grey, { font: 'bold', align: 'center' });
    cv.fillRect(48, 134, 292, 2, COL.divider);
    powerBars(p).forEach((b) => {
        const x = b.cx - bw / 2, h = bottom - top;
        cv.roundRect(x, top, bw, h, 8, COL.track);
        if (isNum(b.peak) && b.peak > 0 && b.max > 0) cv.fillRect(x - 6, bottom - Math.round(h * clamp(b.peak / b.max, 0, 1)) - 1, bw + 12, 3, COL.white);
    });
}
/* Each bar of Power & torque: its middle, value, unit, top of its scale, the most this drive, its colour. */
function powerBars(p) {
    return [{ cx: POWER.mx - 80, label: 'POWER', v: p.power, unit: p.powerUnit || 'kW', max: p.powerMax, peak: p.powerPeak, col: [69, 214, 255, 255] },
        { cx: POWER.mx + 80, label: 'TORQUE', v: p.torque, unit: p.torqueUnit || 'Nm', max: p.torqueMax, peak: p.torquePeak, col: [179, 92, 255, 255] }];
}
/* The value under each bar and its name (a layer of its own, POWER_VALUES, drawn more often than the page). */
function drawPowerValues(cv, p) {
    const ox = POWER_VALUES.x - WIDGET_RECT.x, oy = POWER_VALUES.y - WIDGET_RECT.y;
    powerBars(p).forEach((b) => {
        outlined(cv, isNum(b.v) ? String(Math.round(b.v)) : '--', b.cx - ox, POWER.bottom + 40 - oy, 32, COL.white, { font: 'num', align: 'center' });
        outlined(cv, b.label + ' ' + b.unit, b.cx - ox, POWER.bottom + 64 - oy, 15, COL.tag, { font: 'bold', align: 'center' });
    });
}

/* The page on the right. */
function drawWidget(cv, page, data, alert) {
    const d = data || {};
    if (alert) drawTyres(cv, d.tyres || {}, alert);
    else if (page === 'media') drawMedia(cv, d.media);
    else if (page === 'tyres') drawTyres(cv, d.tyres || {}, null);
    else if (page === 'trip') drawTrip(cv, d.trip || {});
    else if (page === 'power') drawPower(cv, d.power || {});
}

class FullMap {
    constructor(o) {
        this.log = o.log;
        this.cr = o.cr || new ClusterRender(o.app || 'robertn_waze_cluster_full');
        this.layers = {};
        this.want = null;
        this.connected = false;
        this.at = {};
        this.wait = {};
        // after a reconnect the client sends every layer again itself
        this.cr.on('ready', () => this._draw());
    }

    update(w) {
        this.want = w;
        if (!this.connected) { this.connected = true; this.cr.connect(); }
        this._draw();
    }

    /* A layer of `name` at rect (z), its pixels from draw(cv) when key changed. */
    _layer(name, rect, key, draw, z) {
        let l = this.layers[name];
        if (l && l.key === key) return l;
        if (!l) {
            const ref = this.cr.image({ target: 'panel', klass: 'overlay', z: z === undefined ? 10 : z,
                x: rect.x, y: rect.y, w: rect.w, h: rect.h, iw: rect.w, ih: rect.h, fps: 25, sampling: 'nearest' });
            l = this.layers[name] = { ref, key: null };
        }
        l.key = key;
        const cv = new Canvas(rect.w, rect.h).clear([0, 0, 0, 0]);
        draw(cv);
        this.cr.pixels(l.ref, null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length));
        return l;
    }

    /* A layer drawn at most hz a second: the last asked for when its turn comes; at once while it has none yet or its
     * part `now` of the key (the page) changed. */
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

    /* A bar's fill: a layer of one colour, its top and height set (only its colour drawn), hidden at 0. */
    _bar(name, b) {
        const { top, bottom, bw } = POWER, full = bottom - top, f = isNum(b.v) && b.v > 0 && b.max > 0 ? clamp(b.v / b.max, 0, 1) : 0;
        const fh = f > 0 ? Math.max(8, Math.round(full * f)) : 0, col = f > 0.85 ? [239, 68, 68, 255] : b.col;
        let l = this.layers[name];
        const x = WIDGET_RECT.x + b.cx - bw / 2, y = WIDGET_RECT.y + bottom - Math.max(fh, 8), h = Math.max(fh, 8);
        if (!l) {
            const ref = this.cr.image({ target: 'panel', klass: 'overlay', z: 11, x, y, w: bw, h, iw: 4, ih: 4, fps: 25, sampling: 'nearest', visible: fh > 0 });
            l = this.layers[name] = { ref, key: null, y, h, shown: fh > 0 };
        }
        const key = col.join(',');
        if (l.key !== key) {
            l.key = key;
            const px = Buffer.alloc(4 * 4 * 4);
            for (let i = 0; i < 16; i++) { px[i * 4] = col[0]; px[i * 4 + 1] = col[1]; px[i * 4 + 2] = col[2]; px[i * 4 + 3] = col[3]; }
            this.cr.pixels(l.ref, null, px);
        }
        if (l.y !== y || l.h !== h || l.shown !== (fh > 0)) {
            l.y = y; l.h = h; l.shown = fh > 0;
            this.cr.set(l.ref, { y, h, visible: fh > 0 });
        }
    }

    _drop(name) { if (this.layers[name]) { this.cr.drop(this.layers[name].ref); delete this.layers[name]; } }

    _draw() {
        const w = this.want;
        if (!w || !this.connected) return;
        const cam = !!w.cam;
        if (this.hosted !== (cam ? 'cam' : 'map')) {
            this.hosted = cam ? 'cam' : 'map';
            this.cr.host('panel', Object.assign({ target: 'map', feather: MAP_FEATHER }, MAP_HOST, cam ? CAM_SRC : MAP_SRC, MAP_SHAPE));
        }
        this._layer('speedshade', SPEED_SHADE_RECT, 'shade', (cv) => outlineShade(cv, rectCells(SPEED_SHADE_RECT, [SPEED_DARK]), undefined, SPEED_GLOW), 9);
        this._paced('speed', SPEED_HZ, SPEED_RECT, JSON.stringify([isNum(w.speed) ? Math.round(w.speed) : null, w.unit]), '', (cv) => drawSpeed(cv, w));
        if (w.hideLogo) this._layer('logo', LOGO_RECT, '1', drawLogoCover, 8);
        else this._drop('logo');
        const r = (v) => (isNum(v) ? Math.round(v) : null);
        if (isNum(w.oil) || isNum(w.coolant)) this._layer('corner', CORNER_RECT, JSON.stringify([r(w.oil), r(w.coolant)]), (cv) => drawCorner(cv, w));
        else this._drop('corner');
        if (isNum(w.soc)) this._layer('soc', SOC_RECT, String(Math.round(w.soc)), (cv) => drawSoc(cv, w.soc));
        else this._drop('soc');
        if (cam) { ['wshade', 'widget', 'pvals', 'pbar0', 'pbar1', 'timeline'].forEach((n) => this._drop(n)); this.drawn = null; return; }
        // No widget ('none'): the map alone
        const page = w.alert ? 'alert' : w.page === 'none' ? null : w.page;
        // the page, then its shade from what it drew (the power values and the song's timeline counted in)
        if (page) this._paced('widget', WIDGET_HZ, WIDGET_RECT, JSON.stringify([page, w.widgetKey, w.alert]), page,
            (cv) => { drawWidget(cv, w.page, w.widget, w.alert); this.drawn = cv; });
        else { this._drop('widget'); this.drawn = null; }
        if (page && this.drawn) {
            const extra = (page === 'power' && w.widget && w.widget.power ? [POWER_VALUES] : [])
                .concat(page === 'media' && w.song && w.song.total > 0 ? [TIMELINE] : []);
            // the page's pixels read again only when it was drawn again or what is counted in changed
            const gk = extra.map((r) => r.x + ',' + r.y).join(';');
            if (!this.glow || this.glow.cv !== this.drawn || this.glow.gk !== gk) {
                const g = glowCells(this.drawn, extra);
                this.glow = { cv: this.drawn, gk, g, key: cellsKey(g) };
            }
            const g = this.glow.g;
            this._layer('wshade', WIDGET_SHADE_RECT, this.glow.key, (cv) => outlineShade(cv, g, SHADE_TOP - WIDGET_SHADE_RECT.y), 9);
        } else this._drop('wshade');
        // Power & torque's bars and values, between the page's draws
        const pw = page === 'power' && w.widget && w.widget.power;
        if (pw) {
            this._paced('pvals', POWER_HZ, POWER_VALUES, JSON.stringify(powerBars(pw).map((b) => [isNum(b.v) ? Math.round(b.v) : null, b.unit])), '',
                (cv) => drawPowerValues(cv, pw), 11);
            powerBars(pw).forEach((b, i) => this._bar('pbar' + i, b));
        } else ['pvals', 'pbar0', 'pbar1'].forEach((n) => this._drop(n));
        // the song's timeline under Now Playing, drawn again each second it moves
        const song = page === 'media' && w.song && w.song.total > 0 ? w.song : null;
        if (song) this._layer('timeline', TIMELINE, Math.floor(song.elapsed) + '/' + Math.round(song.total) + (song.paused ? 'p' : ''), (cv) => drawTimeline(cv, song), 11);
        else this._drop('timeline');
    }

    close() {
        Object.keys(this.wait).forEach((n) => clearTimeout(this.wait[n]));
        this.wait = {};
        if (this.connected) {
            if (this.hosted) this.cr.unhost('map');
            Object.keys(this.layers).forEach((n) => this._drop(n));
            this.cr.close();
        }
        this.hosted = false;
        this.layers = {};
        this.connected = false;
        this.want = null;
    }
}

module.exports = { FullMap, glowCells, cellsKey, outlineShade, WIDGETS, W, H, MAP_HOST, MAP_SRC, MAP_FEATHER, MAP_SHAPE, MAP_FEATURES, LINE, POWER, POWER_VALUES, SPEED_RECT, CORNER_RECT, SOC_RECT, LOGO_RECT, LOGO_CORE, WIDGET_RECT, TIMELINE, drawSpeed,
    drawCorner, drawLogoCover, drawSoc, drawWidget, shade, drawTimeline, drawMedia, drawTyres, drawTrip, drawPower };
