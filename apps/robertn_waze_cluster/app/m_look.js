// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * m_look - the fullscreen map as an M car's cluster has it (setting mLook, full_map.js setM), measured on the owner's
 * F97 (photos, 2026-12-26). In panel px:
 *
 *   speed      the number standing on BMW's M line, the unit small and grey after it on the same baseline; the line
 *              starts in a striped pointer by the dial (SPEED_RECT, LINE); the route's end on the line left of the
 *              number (DEST_RECT); the assistance's symbols under the line, on the left (ASSIST_RECT)
 *   setup      the M setup under the line, on the right: engine, chassis and steering in a row, each its symbol over its
 *              level as three short bars (SETUP_RECT)
 *   tyres      BMW's tyre widget, every car's: a cross with the car in its middle, each tyre's pressure over its temperature
 *   timeline   the song's bar red, slanted at both ends, the rest a thinner grey one
 *   map        its edge inside the M dials' numbers (HOST, SHAPE, BITES)
 *
 * The drawing functions take the canvas and `d`, full_map.js's own text helpers: { outlined, clean, COL }.
 */
const RED = '#e2101c', ORANGE = '#ff7a1a', GREY = '#a3a4a6', TRACK = '#a9a7a5';
/* full_map.js COL's blues, as an M car has them (the cold blue stays: the M dials have it too). */
const COL = { cyan: '#ff5a2c', soft: '#d3cdc8', tag: '#b9b2ad', divider: [190, 70, 50, 120], track: [70, 40, 38, 175], tile: [36, 20, 20, 235], rim: [170, 70, 58, 180] };
const GLOW = [214, 44, 30];

/* The map between the M dials: its rect, the corners' radii and the cut-outs (1 and 2 the speed limit signs, 3 the
 * speedometer's 30 and 0, 5 the rev dial's 0; an M car has no eDRIVE: no 4). */
const HOST = { x: 225, y: 116, w: 1472, h: 500 };
const SHAPE = { radius: 548, radius_y: 256, radius_right: 470, radius_right_y: 256, radius_bottom: 340, radius_bottom_y: 256 };
const BITES = [{ x: 495, y: 528, w: 94, h: 220, r: 40 }, { x: 495, y: 554, w: 176, h: 200, r: 20 }, { x: 150, y: 570, w: 345, h: 100, r: 10 }, null,
    { x: 1470, y: 538, w: 160, h: 100, r: 20 }, null];

/* The speed: its layer (the pointer and the line, the number, the unit), in it the number's right end and baseline, the
 * unit's start, the line. */
const SPEED_RECT = { x: 268, y: 327, w: 456, h: 126 }, NUM_RIGHT = 362, BASE = 100, UNIT_X = 377, UNIT_SIZE = 33;
const LINE = { y: 114, h: 3, from: 76, end: 446 };
const POINTER = { x: 6, h: 9, w: 70 };
/* The route's end: on the line, from the pointer to where a number of three digits starts. */
const DEST_RECT = { x: 280, y: 364, w: 190, h: 70 };
/* The assistance's symbols: the layer, their size, their middle's height in it. */
const ASSIST_RECT = { x: 288, y: 446, w: 250, h: 58 }, ASSIST_K = 1.3, ASSIST_Y = 29;
// wide enough for the shade to fade out under the M setup too (test_full_map.js)
const SHADE_RECT = { x: 200, y: 120, w: 720, h: 472 };
const SETUP_RECT = { x: 538, y: 446, w: 186, h: 58 };
const SETUP_STEP = 60, SETUP_K = 1; // from one to the next; the symbols' size
/* What is dark under the speed, the route's end (end) and the M setup (the panel's px): the number from its first digit (numX; 0, none)
 * to the unit's end, the line under it. */
function darks(numX, setup, end) {
    const out = !numX ? [] : [{ x: numX - 20, y: SPEED_RECT.y + 24, w: SPEED_RECT.x + LINE.end - numX + 20, h: 84 }, { x: SPEED_RECT.x + 20, y: SPEED_RECT.y + 100, w: LINE.end - 20, h: 16 }];
    if (end) out.push({ x: DEST_RECT.x + 4, y: DEST_RECT.y + 14, w: DEST_RECT.w - 40, h: DEST_RECT.h - 18 });
    if (setup) out.push({ x: SETUP_RECT.x + 8, y: SETUP_RECT.y + 8, w: SETUP_RECT.w - 16, h: SETUP_RECT.h - 8 });
    return out;
}

/* A bar slanted '/' at both ends: x its foot's left, w its foot's width, its top `slant` px further right. */
function slanted(cv, x, y, w, h, slant, col) {
    for (let r = 0; r < h; r++) cv.fillRect(x + slant * (1 - (r + 0.5) / h), y + r, w, 1, col);
}

/* The line with its striped pointer. */
function speedLine(cv, d) {
    const L = LINE, P = POINTER, py = L.y - P.h + L.h, silver = [214, 212, 208, 255];
    const pointer = (g, c) => {
        [[0, 3], [8, 4], [17, 5]].forEach(([dx, w]) => cv.convex([[P.x + dx - g, py - g], [P.x + dx + w + g, py - g], [P.x + dx + w + 6 + g, py + P.h + g], [P.x + dx + 6 - g, py + P.h + g]], c));
        cv.convex([[P.x + 27 - g, py - g], [P.x + P.w - 9 + g, py - g], [P.x + P.w + g, py + P.h + g], [P.x + 33 - g, py + P.h + g]], c);
    };
    pointer(1, d.COL.outline);
    cv.fillRect(L.from + 3, L.y - 1, L.end - L.from - 2, L.h + 2, d.COL.outline);
    pointer(0, [250, 250, 250, 255]);
    cv.fillRect(L.from + 4, L.y, L.end - L.from - 4, L.h, silver);
}
/* The line and the unit; the number is text the renderer draws over them (full_map.js _speedText). */
function speedBase(cv, unit, d) {
    speedLine(cv, d);
    d.outlined(cv, unit || 'km/h', UNIT_X, BASE, UNIT_SIZE, GREY, { font: 'label' });
}

/* The route's end on the line: its arrival time over the time and the distance left. */
function dest(cv, v, d) {
    const rest = [v.left, v.dist].filter(Boolean).join(' · '), W = DEST_RECT.w - 8;
    if (v.arrival) d.outlined(cv, v.arrival, 4, rest ? 32 : 58, 28, d.COL.white, { font: 'bold' });
    if (rest) { const f = d.fitLine(cv, rest, W, [21, 19, 17, 15], 'bold'); d.outlined(cv, f.text, 4, 58, f.size, v.arrival ? d.COL.soft : d.COL.white, { font: 'bold' }); }
}

/* The M setup's symbols from their middle: a gauge, a damper, a steering wheel. */
function icon(cv, what, x, y, col) {
    const k = SETUP_K, X = (v) => x + v * k, Y = (v) => y + v * k, shape = (pts) => cv.convex(pts.map(([px, py]) => [X(px), Y(py)]), col);
    if (what === 'engine') {
        cv.arc(x, y, 12.5 * k, 15.5 * k, -140, 140, col, { round: true });
        cv.line(x, Y(1), X(6), Y(-6), 3.4 * k, col);
        cv.circle(x, Y(1), 3.4 * k, col);
    } else if (what === 'chassis') {
        cv.arc(X(-13), Y(-11), 1.2 * k, 4 * k, 0, 360, col);
        cv.arc(X(13), Y(11), 1.2 * k, 4 * k, 0, 360, col);
        cv.line(X(-11), Y(-9), X(11), Y(9), 3 * k, col);
        for (let i = -2; i <= 2; i++) cv.line(X(i * 4 + 4.5), Y(i * 3.3 - 6), X(i * 4 - 4.5), Y(i * 3.3 + 6), 2.2 * k, col);
    } else {
        cv.arc(x, y, 12 * k, 15 * k, 0, 360, col);
        shape([[-13, -3], [13, -3], [6, 4], [-6, 4]]);
        shape([[-3.5, 2], [3.5, 2], [2.5, 13], [-2.5, 13]]);
        cv.circle(x, y, 4.5 * k, col);
    }
}
/* s: { engine, chassis, steering }, each 1 to 3; one the car has not sent is left out. Each its symbol over its level: three
 * short bars, as many of them red. */
const SETUP = ['engine', 'chassis', 'steering'];
function setup(cv, s, d) {
    SETUP.filter((k) => s[k]).forEach((k, i) => {
        const x = 33 + i * SETUP_STEP, y = 23;
        icon(cv, k, x + 1, y + 1, [2, 6, 12, 120]);
        icon(cv, k, x, y, [235, 236, 238, 255]);
        for (let j = 0; j < 3; j++) {
            slanted(cv, x - 25 + j * 16, y + 21, 17, 10, 5, d.COL.outline);
            slanted(cv, x - 24 + j * 16, y + 22, 13, 8, 4, j < s[k] ? RED : TRACK);
        }
    });
}
/* MDrive.controlDisplayMSystems as the setup: { engine, chassis, steering } 1 to 3, null while it has none. */
const LEVEL = { KOMFORT: 1, SPORT: 2, SPORT_PLUS: 3 };
function setupOf(v) {
    if (!v || typeof v !== 'object') return null;
    const level = (x) => {
        const raw = x && typeof x === 'object' ? (x.name !== undefined ? x.name : x.value) : x;
        return LEVEL[raw] || (raw === 1 || raw === 2 || raw === 3 ? raw : null);
    };
    const s = { engine: level(v.controlDisplayEngineMode), chassis: level(v.controlDisplayElectronicDamperControlMode), steering: level(v.controlDisplayEPASMode) };
    return s.engine || s.chassis || s.steering ? s : null;
}

/* The M button MDrive.controlDisplayMSystems says is on: 'M1', 'M2', '' for neither, null while it says nothing of them. */
const BUTTONS = { M1_AKTIV: 'M1', 5: 'M1', M1_NICHT_AKTIV: '', 6: '', M2_AKTIV: 'M2', 7: 'M2', M2_NICHT_AKTIV: '', 8: '' };
function buttonOf(v) {
    const x = v && typeof v === 'object' ? v.controlDisplayCID : null, b = BUTTONS[x && typeof x === 'object' ? (x.name !== undefined ? x.name : x.value) : x];
    return b === undefined ? null : b;
}

/* The M buttons' card as BMW's cluster has its own question: the button, a bold title, a silver line that ends in slanted
 * dashes (here the M's colours), what it says under it, all over a soft shade. c { button: 'M1' or 'M2', title, setup },
 * that it is on, with its setup; or { title, text }, BMW's question whether to turn it on. CARD_MAP its place on the
 * map's own target, clear of BMW's question on the right, CARD_PANEL over the fullscreen map. */
const CARD = { w: 440, h: 176 };
const CARD_MAP = { x: 324, y: 150, w: CARD.w, h: CARD.h }, CARD_PANEL = { x: 740, y: 206, w: CARD.w, h: CARD.h };
const CARD_SHADE = { cx: CARD.w / 2, cy: CARD.h / 2, rx: CARD.w / 2, ry: CARD.h / 2, soft: 0.5, peak: 215 }, WHITE = '#f4f5f7';
/* The steering wheel's M button from its middle: a ring open at the top right for its number (n; none: closed), the M. */
function mButton(cv, x, y, n, col, grow) {
    const g = grow || 0;
    cv.arc(x, y, 25 - g, 28 + g, n ? 62 : 0, n ? 372 : 360, col, n ? { round: true } : undefined);
    const X = (v) => x + v, w = 5.5, T = y - 10 - g, B = y + 10 + g;
    [[-15, -15], [15 - w, 15 - w]].forEach(([l]) => cv.convex([[X(l - g), T], [X(l + w + g), T], [X(l + w + g), B], [X(l - g), B]], col));
    cv.convex([[X(-15 - g), T], [X(-8.5 + g), T], [X(3 + g), B - 3], [X(-3 - g), B - 3]], col);
    cv.convex([[X(8.5 - g), T], [X(15 + g), T], [X(3 + g), B - 3], [X(-3 - g), B - 3]], col);
    if (n) cv.text(n, x + 17, y - 13, 25, col, { font: 'bold', literal: true });
}
function card(cv, c, d) {
    const x0 = 52, x1 = CARD.w - 46, line = c.text || c.setup ? 84 : 104, n = c.button ? c.button.slice(1) : null;
    d.shade(cv, CARD_SHADE);
    mButton(cv, x0 + 30, line - 38, n, WHITE);
    const f = d.fitLine(cv, c.title, x1 - x0 - 84, [38, 32, 26], 'bold');
    cv.text(f.text, x0 + 78, line - 24, f.size, WHITE, { font: 'bold' });
    // the line, fading in from the left, its dashes
    const end = x1 - 62;
    for (let x = x0; x < end; x++) cv.fillRect(x, line, 1, 2, [222, 220, 216, Math.round(255 * Math.min(1, (x - x0 + 6) / 40))]);
    ['#5fb2e6', '#2a55b8', RED].forEach((col, i) => slanted(cv, end + 4 + i * 18, line - 3, 14, 7, 6, col));
    if (c.text) { const q = d.fitLine(cv, c.text, x1 - x0 - 8, [26, 23, 20], 'label'); cv.text(q.text, x0 + 4, line + 38, q.size, '#dcdad6', { font: 'label' }); }
    if (c.setup) {
        const s = new cv.constructor(SETUP_RECT.w, SETUP_RECT.h).clear([0, 0, 0, 0]);
        setup(s, c.setup, d);
        cv.blit(s, Math.round((x0 + x1 - 62 - s.w) / 2 + 20), line + 10);
    }
}

/* The song's bar in a box w wide and h high, from x, y: played red (paused: col), then the thinner rest on the same foot. */
function timeBar(cv, x, y, w, h, fill, col) {
    const slant = Math.round(h * 0.55), thin = Math.round(h * 0.42), thinSlant = Math.round(slant * thin / h), room = w - slant;
    const f = Math.max(0, Math.min(room, fill));
    if (f < room - 6) slanted(cv, x + f + 4, y + h - thin, room - f - 4 + slant - thinSlant, thin, thinSlant, TRACK);
    if (f > 0) slanted(cv, x, y, f, h, slant, col);
}

/* BMW's tyre widget at its own size. MID: the cross's middle in the page; each tyre's column and its two baselines from
 * it. */
const MID = { x: 186, y: 270 }, CORNERS = { FL: [-1, -1], FR: [1, -1], RL: [-1, 1], RR: [1, 1] };
const TYRE_X = 54;
function tyreRect(k, my) {
    const [sx, sy] = CORNERS[k];
    return { x: sx < 0 ? MID.x - 112 : MID.x + 14, y: sy < 0 ? my - 78 : my + 6, w: 98, h: 72 };
}
/* The car from above: body, glass, lamps. */
function car(cv, x, y) {
    const body = [172, 174, 178, 255], dark = [44, 47, 52, 255], k = 0.64, X = (v) => x + v * k, Y = (v) => y + v * k;
    cv.roundRect(X(-17), Y(-39), 34 * k, 78 * k, 13 * k, [60, 63, 68, 255]);
    cv.roundRect(X(-15.5), Y(-37.5), 31 * k, 75 * k, 12 * k, body);
    cv.convex([[X(-11), Y(-15)], [X(11), Y(-15)], [X(9), Y(-5)], [X(-9), Y(-5)]], dark);
    cv.roundRect(X(-9), Y(-3), 18 * k, 19 * k, 3 * k, [146, 148, 152, 255]);
    cv.convex([[X(-9), Y(18)], [X(9), Y(18)], [X(11), Y(25)], [X(-11), Y(25)]], dark);
}
/* What does not change with the values: the cross, the car, with head its header. */
function tyreBase(cv, t, my, head, d) {
    const line = [150, 150, 152, 255], unit = (t.unit && t.unit.name) || 'bar', x = MID.x;
    if (head) {
        cv.arc(x - 36, my - 119, 12, 15.5, 0, 360, GREY);
        for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5 - Math.PI / 2; cv.line(x - 36, my - 119, x - 36 + 10 * Math.cos(a), my - 119 + 10 * Math.sin(a), 2.6, GREY); }
        d.outlined(cv, unit, x - 14, my - 110, 28, GREY, { font: 'label' });
        d.outlined(cv, '°C', x - 14, my - 84, 24, GREY, { font: 'label' });
    }
    cv.fillRect(x - 1, my - 70, 2, 36, line); cv.fillRect(x - 1, my + 34, 2, 36, line);
    cv.fillRect(x - 78, my - 1, 54, 2, line); cv.fillRect(x + 24, my - 1, 54, 2, line);
    car(cv, x, my);
}
/* A tyre's colour while it is low (hot: the alert is red). */
const isLow = (t, k) => (t.low || []).indexOf(k) >= 0, lowCol = (hot, d) => (hot ? d.COL.red : d.COL.amber);
/* Where a tyre's wheel is in the page. */
const wheelRect = (k, my) => ({ x: MID.x + CORNERS[k][0] * 9 - 5, y: my + CORNERS[k][1] * 14 - 8, w: 10, h: 16 });
/* A tyre's wheel on the car: green, or as its values while it is low; grey with no pressure yet. */
function wheel(cv, t, k, my, hot, d) {
    const p = (t.bar || {})[k], r = wheelRect(k, my);
    cv.roundRect(r.x + 0.5, r.y + 0.5, 9, 15, 2.5, [0, 0, 0, 255]);
    cv.roundRect(r.x + 1.5, r.y + 1.5, 7, 13, 2, isLow(t, k) ? lowCol(hot, d) : typeof p === 'number' ? '#3ddc3a' : [120, 122, 126, 255]);
}
/* One tyre's values: its pressure over its temperature; a low one's target in place of its temperature. */
function tyre(cv, t, k, my, hot, d) {
    const [sx, sy] = CORNERS[k], p = (t.bar || {})[k], tc = (t.temp || {})[k], tg = (t.target || {})[k], low = isLow(t, k);
    const unit = t.unit || { fmt: (v) => v.toFixed(1) }, num = (v) => typeof v === 'number' && isFinite(v);
    const col = low ? lowCol(hot, d) : d.COL.white, x = MID.x + sx * TYRE_X, top = sy < 0 ? my - 43 : my + 35;
    d.outlined(cv, num(p) ? unit.fmt(p) : '--', x, top, 33, col, { font: 'num', align: 'center' });
    if (low && num(tg)) d.outlined(cv, 'target ' + unit.fmt(tg), x + sx * 5, top + 27, 17, d.COL.soft, { font: 'label', align: 'center' });
    else d.outlined(cv, num(tc) ? Math.round(tc) + '°' : '--', x, top + 31, 27, num(tc) ? '#dcdcde' : GREY, { font: 'label', align: 'center' });
}

module.exports = { buttonOf, card, CARD, CARD_MAP, CARD_PANEL, RED, ORANGE, GREY, TRACK, COL, GLOW, HOST, SHAPE, BITES, SPEED_RECT, NUM_RIGHT, BASE, LINE, DEST_RECT, ASSIST_RECT, ASSIST_K, ASSIST_Y, SHADE_RECT, SETUP_RECT,
    darks, slanted, speedBase, dest, setup, setupOf, timeBar, MID, CORNERS, tyreRect, wheelRect, tyreBase, tyre, wheel };
