// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * hud_overlay - the turn signals and the gear on the HUD, as image layers of the cluster renderer
 * (cluster_render_client.js, target `hud`, 800 x 480), over BMW's own HUD content and the map:
 *
 *   left arrow           left of BMW's speed-limit sign, at the HUD's left edge (LEFT_ARROW), blinking with the car's lamps
 *                        (blink_clock.js) while that turn signal is on
 *   real speed           left of BMW's own speed reading, in its row (SPEED_RECT, where the HUD has room for its
 *                        digits): the car's own speed, for a car whose mileage blocker stops BMW's
 *   gear                 under BMW's km/h (GEAR_RECT), as small as it: P, R, N, D or D1 ... D9
 *   data                 level with the turn signals, from after BMW's km/h (DATA_X) to the right arrow: up
 *                        to three readings chosen, in their order: the electric range with the eDrive power, battery
 *                        charge, oil and coolant, boost, power and torque, engine speed (sliders carry their value in
 *                        the knob)
 *   right arrow          at the HUD's right edge (RIGHT_END), level with the left one
 *
 * The HUD shows black as nothing: each layer is drawn on transparent pixels and only what is lit shows.
 * A layer stays visible once made and an arrow that is off is sent as blank pixels, so the HUD's slot is not
 * asked for and given back on every blink. Nothing is made while the overlay has nothing to show.
 *
 *   const hud = new HudOverlay({ log, clock });
 *   hud.update({ turn: { left, right }, gear: 'D3', map: { x, y, w, h }, arrowSize: 'medium', showTurn: true, showGear: true,
 *                data: [{ kind: 'slider', value, min, max, text }, { kind: 'value', label: 'OIL', text: '92°' }, ...], speed: 87 });
 *   hud.go(light, onHud, onCluster)   the traffic light green_light.js shows ({ colour, go }) at the top of the map's place
 *                    on the HUD and in the middle of the cluster (target `map`, 1088 x 480), as alerts over the rest, until
 *                    go(null)
 *   hud.panel(items, onPanel, alone)  the cluster's info bar (cluster_panel.js) in the middle of the cluster, low (target `map`;
 *                    onPanel: target `panel` at PANEL_BAR, for the fullscreen map); null: none
 *   hud.dim(f)       the HUD's layers at f of their brightness (night: less), 1 by day
 *   hud.state()      -> 'off' | 'waiting' | 'shown' | 'disabled' | 'unavailable' (the HUD target, as the renderer says)
 *   hud.close();
 */
const { ClusterRender } = require('./cluster_render_client.js');
const PANEL = require('./cluster_panel.js');
const { barsWidth, drawBars } = require('./m_gear.js');
const { Canvas, withAlpha } = require('./kit/canvas');
const { count } = require('./cpu_report.js');
const { BlinkClock } = require('./blink_clock.js');

const HUD_W = 800, HUD_H = 480;
/* The arrow, one size, its tail short: the space it leaves goes to the data */
const ARROW = { medium: [34, 26] };
const ROW_H = 46;
/* The edges of what the HUD's glass shows in that row (from a photo of a G21's, its corner marks): the left arrow
 * left of BMW's speed-limit sign, the right arrow's end. */
const LEFT_ARROW_X = 120, RIGHT_END = 676;
/* Where the data starts: a little after BMW's km/h (a photo of a G21's HUD: it ends at x 345). */
const DATA_X = 358;
/* The gear under BMW's km/h, down to the glass's bottom edge. */
const GEAR_RECT = { x: 304, y: 352, w: 56, h: 26 };
const GEAR_W = GEAR_RECT.w, GEAR_H = GEAR_RECT.h;
/* The real speed, left of BMW's own speed and right of its speed-limit sign (the same photo), right-aligned. */
const SPEED_RECT = { x: 200, y: 328, w: 70, h: 52 }, SPEED_SIZE = 40;
/* An M car's: BMW's own digits are wider, so further left, close to the sign (a photo of an X3 M's HUD: the sign ends at
 * x 207); 100 and over smaller to fit. */
const M_SPEED_RECT = { x: 208, y: 328, w: 51, h: 52 }, M_WIDE_SIZE = 34;
const speedRect = () => (PANEL.isM() ? M_SPEED_RECT : SPEED_RECT);
const WIDE_SQUEEZE = 0.9;   // 100 and over: this share of the width they would have
const MAX_KW = 60;
/* The real speed in a speedRect() canvas, right-aligned at SPEED_SIZE: where the font's digits are wider than the rect
 * (the car's own font from 100 km/h), drawn full size and squeezed across to fit, its height kept, so it stays clear of
 * the speed-limit sign on its left. 100 and over are squeezed to WIDE_SQUEEZE of that width; up to 99 as they are. */
function drawSpeed(cv, speed) {
    const txt = String(speed), opt = { font: 'bold', align: 'right' }, R = speedRect(), room = R.w - 4, x = R.w - 2, y = R.h - 8;
    const size = PANEL.isM() && txt.length >= 3 ? M_WIDE_SIZE : SPEED_SIZE;
    const tw = Math.ceil(cv.textWidth(txt, size, opt));
    const fit = txt.length >= 3 ? Math.round(Math.min(tw, room) * (PANEL.isM() ? 1 : WIDE_SQUEEZE)) : room;
    if (tw <= fit) { cv.text(txt, x, y, size, WHITE, opt); return; }
    const W = tw + 4, H = cv.h, wide = new Canvas(W, H).clear([0, 0, 0, 0]);
    wide.text(txt, W - 2, y, size, WHITE, opt);
    // each target column the average of the wide columns it covers (premultiplied, so the edges stay clean)
    const k = W / fit, x0 = x - fit;
    for (let px = 0; px < fit; px++) {
        const a = px * k, b = a + k;
        for (let py = 0; py < H; py++) {
            let r = 0, g = 0, bl = 0, al = 0;
            for (let sx = Math.floor(a); sx < Math.ceil(b) && sx < W; sx++) {
                const wgt = Math.min(b, sx + 1) - Math.max(a, sx), o = (py * W + sx) * 4, aa = wide.d[o + 3] * wgt;
                r += wide.d[o] * aa; g += wide.d[o + 1] * aa; bl += wide.d[o + 2] * aa; al += aa;
            }
            if (al <= 0) continue;
            const o = (py * cv.w + x0 + px) * 4;
            cv.d[o] = r / al; cv.d[o + 1] = g / al; cv.d[o + 2] = bl / al; cv.d[o + 3] = Math.min(255, al / k);
        }
    }
}
/* The info bar with the fullscreen map: on the panel target (1920 x 720), its middle and its bottom where it sits on the
 * map target in the Map view (from photos of the car's cluster, 2026-12-01). */
// at the fullscreen map's bottom, clear above BMW's bottom strip and its notices (the owner's photo, 2026-12-04)
// with an M car's look lower, just over BMW's white lines (the owner's photo of an F97, 2026-12-26)
const PANEL_BAR = { mid: 962, get bottom() { return PANEL.isM() ? 606 : 590; }, over: 590 };
const GREEN = '#25e05a', WHITE = '#f2f5f8', AMBER = '#ffb020', DIM = '#8d98a3', HOT = '#ff1f3d';

/* The map's place on the HUD as waze-on-cluster puts it (map_feed.cpp quad): its width as a share of the HUD's
 * (0: the fitted box, about 57 %), the frame's shape kept (1088 x 480), centred, then moved by the offset and held
 * inside the HUD. */
function mapRect(widthPct, offset) {
    const pct = Math.min(85, widthPct || 57);
    let w = Math.round(HUD_W * pct / 100), h = Math.round(w * 480 / 1088);
    if (h > HUD_H) { h = HUD_H; w = Math.round(h * 1088 / 480); }
    const o = offset || [0, 0];
    const x = Math.max(0, Math.min(HUD_W - w, Math.round((HUD_W - w) / 2) + o[0]));
    const y = Math.max(0, Math.min(HUD_H - h, Math.round((HUD_H - h) / 2) + o[1]));
    return { x, y, w, h };
}

/* What the turn signals, the gear and the data are placed by: a map of the Standard size centred where the map is
 * (held inside the HUD), so the map's size moves none of them; moving the map moves them with it. */
function anchorRect(map) {
    const s = mapRect(0, [0, 0]), cx = map.x + map.w / 2, cy = map.y + map.h / 2;
    return { x: Math.max(0, Math.min(HUD_W - s.w, Math.round(cx - s.w / 2))), y: Math.max(0, Math.min(HUD_H - s.h, Math.round(cy - s.h / 2))),
        w: s.w, h: s.h };
}

/* The row under the map's Standard-size box (anchorRect); inside its bottom edge when the HUD has no room under it. */
function rowRect(map) {
    const a = anchorRect(map), below = a.y + a.h;
    return { x: a.x, y: below + ROW_H <= HUD_H ? below : Math.max(0, a.y + a.h - ROW_H - 4), w: a.w, h: ROW_H };
}

/* Where an arrow of aw x ah goes, both in BMW's speed row: the left one at the HUD's left edge (beside its
 * speed-limit sign), the right one at the HUD's right edge. */
function arrowRect(map, side, aw, ah) {
    const k = Math.min(1, (ROW_H - 8) / ah);
    const w = Math.round(aw * k), h = Math.round(ah * k);
    const y = SPEED_RECT.y + Math.round((SPEED_RECT.h - h) / 2);
    return { x: side === 'right' ? RIGHT_END - w : LEFT_ARROW_X, y, w, h };
}

/* The gear, under BMW's km/h. */
function gearRect() {
    return Object.assign({}, GEAR_RECT);
}

/* The smallest box holding every pixel that differs between two RGBA images of w x h: null when none does. */
function changedBox(a, b, w, h) {
    const A = new Uint32Array(a.buffer, a.byteOffset, w * h), B = new Uint32Array(b.buffer, b.byteOffset, w * h);
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) {
        const row = y * w;
        let first = -1, last = -1;
        for (let x = 0; x < w; x++) if (A[row + x] !== B[row + x]) { first = x; break; }
        if (first < 0) continue;
        for (let x = w - 1; x >= first; x--) if (A[row + x] !== B[row + x]) { last = x; break; }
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

/* The data, from after BMW's km/h to the right arrow, level with the turn signals; null when there is no room. */
function dataRect(map, arrowSize) {
    const [aw, ah] = ARROW[arrowSize] || ARROW.medium, r = arrowRect(map, 'right', aw, ah);
    const x = DATA_X, w = r.x - 6 - x;
    return w >= 40 ? { x, y: SPEED_RECT.y + Math.round((SPEED_RECT.h - ROW_H) / 2), w, h: ROW_H } : null;
}

/* The data items across x, y (the row's top) to x + w, k the scale, filling it, in their order, their text as large
 * as fits (20 to 28 px): the sliders share the width the values leave (each at least 40 px); values alone are spread, the first at the left edge, the last
 * ending at the right one, a single one in the middle. What does not fit is left out from the end. An item:
 * { kind: 'slider', value, min, max, text, green, color } a track from min to max (a mark at 0 when it is inside) and
 * a knob at the value with text in it, green when green is set, the track lit in color from zero; or
 * { kind: 'value', label, text } a small label over its value; stage (0 to 3): an M gearbox's three bars after it. */
function drawData(cv, x, y, w, items, k) {
    k = k || 1;
    // the largest text all of them fit at (one reading alone: big), else the smallest with what does not fit left out
    const SIZES = [[28, 14], [26, 14], [24, 13], [22, 12], [20, 12]];
    const GAP = 6 * k, MIN_TW = 40 * k;
    const fit = (size) => {
        const width = (it) => (it.kind === 'slider' ? 0 : Math.max(cv.textWidth(it.text, size[0] * k, { font: 'bold' }) + stageW(it, size[0] * k), cv.textWidth(it.label, size[1] * k, { font: 'bold' })));
        const all = (items || []).map((it) => ({ it, w: width(it) }));
        const need = () => all.reduce((a, v) => a + (v.it.kind === 'slider' ? MIN_TW : v.w), 0) + GAP * Math.max(0, all.length - 1);
        return { all, need };
    };
    // a warning or a song (centre): centred in the row, a text too long for it cut with '…'
    if (items && items.length && items.every((it) => it.centre)) return drawCentred(cv, x, y, w, items, k, SIZES, GAP);
    let size = SIZES.find((sz) => fit(sz).need() <= w) || SIZES[SIZES.length - 1];
    const { all, need } = fit(size);
    while (all.length && need() > w) all.pop();
    if (!all.length) return;
    const sliders = all.filter((v) => v.it.kind === 'slider').length;
    const sum = all.reduce((a, v) => a + v.w, 0);
    if (sliders) {
        const tw = (w - sum - GAP * (all.length - 1)) / sliders;
        let at = x;
        all.forEach((v) => {
            if (v.it.kind === 'slider') { drawSlider(cv, at, y + ROW_H * k / 2, tw, v.it, k); at += tw + GAP; } else { drawValue(cv, at, y, v.it, k, size); at += v.w + GAP; }
        });
        return;
    }
    // one value alone: in the middle of the row, its label centred over it
    if (all.length === 1) return drawValue(cv, x + w / 2, y, all[0].it, k, size, 'center');
    const free = (w - sum) / (all.length - 1);
    let at = x;
    all.forEach((v) => { drawValue(cv, at, y, v.it, k, size); at += v.w + free; });
}

function drawCentred(cv, x, y, w, items, k, SIZES, GAP) {
    if (items[0].wheels) return drawTyreWarn(cv, x, y, w, items[0], k);
    const size = SIZES.find((sz) => items.reduce((a, it) => a + width(cv, it, sz, k), 0) + GAP * (items.length - 1) <= w) || SIZES[SIZES.length - 1];
    const each = (w - GAP * (items.length - 1)) / items.length;
    const cut = items.map((it) => Object.assign({}, it, { text: cutTo(cv, it.text, size[0] * k, each), label: cutTo(cv, it.label, size[1] * k, each) }));
    const ws = cut.map((it) => width(cv, it, size, k)), total = ws.reduce((a, v) => a + v, 0) + GAP * (cut.length - 1);
    let at = x + Math.max(0, (w - total) / 2);
    cut.forEach((it, i) => {
        // each line centred over the other
        const cx = at + ws[i] / 2;
        cv.text(it.label || '', cx, y + size[1] * k, size[1] * k, DIM, { font: 'bold', align: 'center' });
        cv.text(it.text || '', cx, y + (ROW_H - 6) * k, size[0] * k, it.warn ? '#ff4d4d' : WHITE, { font: 'bold', align: 'center' });
        at += ws[i] + GAP;
    });
}

/* A low tyre's warning (cluster_panel.js warnParts), centred: on one line as large as fits (28 to 20 px); too long for
 * that (several wheels), its label over the wheels' pressures (BAR once at the end when all of them would not fit). */
function drawTyreWarn(cv, x, y, w, it, k) {
    const parts = PANEL.warnParts(it, PANEL.YELLOW, WHITE, HOT);
    const size = [28, 26, 24, 22, 20].map((s) => s * k).find((s) => PANEL.partsWidth(cv, parts, s) <= w);
    if (size) return PANEL.drawParts(cv, parts, x + (w - PANEL.partsWidth(cv, parts, size)) / 2, y + ROW_H * k / 2 + size * 0.36, size);
    let rest = parts.slice(1);
    rest[0] = [rest[0][0].replace(/^, /, ''), rest[0][1]];
    const fits = (r) => [22, 20, 18, 16].map((s) => s * k).find((s) => PANEL.partsWidth(cv, r, s) <= w);
    let s2 = fits(rest);
    // still too wide (three or four wheels): BAR once, after the last pressure, and never past the right arrow
    if (!s2) {
        rest = rest.map((p, i) => [i < rest.length - 1 ? p[0].replace(/ BAR$/, '') : p[0], p[1]]);
        s2 = fits(rest);
        for (let s = 16 * k; !s2 && s >= 10 * k; s -= k) if (PANEL.partsWidth(cv, rest, s) <= w) s2 = s;
        s2 = s2 || 10 * k;
    }
    cv.text(it.label, x + w / 2, y + 14 * k, 14 * k, PANEL.YELLOW, { font: 'bold', align: 'center' });
    PANEL.drawParts(cv, rest, x + Math.max(0, (w - PANEL.partsWidth(cv, rest, s2)) / 2), y + (ROW_H - 6) * k, s2);
}

const width = (cv, it, size, k) => Math.max(cv.textWidth(it.text || '', size[0] * k, { font: 'bold' }), cv.textWidth(it.label || '', size[1] * k, { font: 'bold' }));

/* s cut with '…' to fit w at size px. */
function cutTo(cv, s, size, w) {
    s = String(s || '');
    if (cv.textWidth(s, size, { font: 'bold' }) <= w) return s;
    while (s.length > 1 && cv.textWidth(s + '…', size, { font: 'bold' }) > w) s = s.slice(0, -1);
    return s.replace(/\s+$/, '') + '…';
}

/* the room an M gearbox's bars take after a value of size px: BAR_GAP and the bars, as tall as its capitals */
const CAP = 0.73, BAR_GAP = 0.24;
const stageW = (it, size) => (it.stage === undefined ? 0 : size * BAR_GAP + barsWidth(size * CAP));

function drawValue(cv, at, y, it, k, size, align) {
    cv.text(it.label, at, y + size[1] * k, size[1] * k, DIM, { font: 'bold', align });
    if (it.stage !== undefined) {
        const px = size[0] * k, tw = cv.textWidth(it.text, px, { font: 'bold' }), base = y + (ROW_H - 6) * k;
        const x = align === 'center' ? at - (tw + stageW(it, px)) / 2 : at;
        cv.text(it.text, x, base, px, WHITE, { font: 'bold' });
        drawBars(cv, x + tw + px * BAR_GAP, base, px * CAP, it.stage);
        return;
    }
    cv.text(it.text, at, y + (ROW_H - 6) * k, size[0] * k, it.warn ? '#ff4d4d' : it.cold ? '#5ab8ff' : WHITE, { font: 'bold', align });
}

function drawSlider(cv, x, cy, tw, slider, k) {
    const v = typeof slider.value === 'number' ? slider.value : null;
    const span = slider.max - slider.min, at0 = (val) => x + (Math.max(slider.min, Math.min(slider.max, val)) - slider.min) / span * tw;
    cv.fillRect(x, cy - 2 * k, tw, 4 * k, DIM);
    // a coloured slider (the battery's power): the track lit from zero to the value in its colour
    if (slider.color && v !== null) {
        const a = at0(Math.max(slider.min, Math.min(0, slider.max))), b = at0(v);
        cv.fillRect(Math.min(a, b), cy - 2 * k, Math.abs(b - a), 4 * k, slider.color);
    }
    if (slider.min < 0 && slider.max > 0) cv.fillRect(at0(0) - 1 * k, cy - 8 * k, 2 * k, 16 * k, DIM);
    const text = v === null ? '-' : String(slider.text);
    const kw = Math.max(36 * k, cv.textWidth(text, 19 * k, { font: 'bold' }) + 14 * k);
    const kx = Math.max(x, Math.min(x + tw - kw, (v === null ? at0(Math.max(slider.min, Math.min(0, slider.max))) : at0(v)) - kw / 2));
    cv.roundRect(kx, cy - 12 * k, kw, 24 * k, 12 * k, slider.color || (slider.green ? GREEN : WHITE));
    cv.text(text, kx + kw / 2, cy + 7 * k, 19 * k, '#000000', { font: 'bold', align: 'center' });
}

/* An arrow pointing left (dir -1) or right (dir 1), filling w x h. */
function drawArrow(cv, w, h, dir, color) {
    const head = Math.round(w * 0.62), shaft = Math.round(h * 0.42);
    const tip = dir < 0 ? 4 : w - 4, base = dir < 0 ? head : w - head, tail = dir < 0 ? w - 6 : 6;
    cv.quad([[tip, h / 2], [base, 4], [base, h - 4], [tip, h / 2]], color);
    const x0 = Math.min(base, tail), x1 = Math.max(base, tail);
    cv.fillRect(x0 - (dir < 0 ? 1 : 0), (h - shaft) / 2, x1 - x0 + 1, shaft, color);
}

/* A traffic light on w x h (taller than wide): the lamps s.colour names lit with a glow ('red', 'redyellow', 'yellow',
 * 'green'; the others faint), and with s.go "GO" in green under it, in the GO_H more below h. */
const LAMPS = [['#ff3b30', '#4a1414'], ['#ffb020', '#4a3e10'], [GREEN, '#123d1f']];
const LIT = { red: [0], redyellow: [0, 1], yellow: [1], green: [2] };
function drawLight(cv, w, h, s) {
    const st = s || { colour: 'green', go: false };
    const r = Math.min(w * 0.36, h * 0.13), cx = w / 2, gap = (h - 6 * r) / 4;
    cv.roundRect(cx - r * 1.45, 0, r * 2.9, h, r * 0.9, '#1a1d22');
    cv.strokeRoundRect(cx - r * 1.45, 1, r * 2.9, h - 2, r * 0.9, 2, '#5c636b');
    const y = (i) => gap + r + i * (2 * r + gap), lit = LIT[st.colour] || [];
    LAMPS.forEach(([on, off], i) => {
        if (lit.indexOf(i) < 0) return cv.circle(cx, y(i), r, off);
        cv.circle(cx, y(i), r * 1.12, withAlpha(on, 0.35));
        return cv.circle(cx, y(i), r, on);
    });
    if (st.go && cv.text) cv.text('GO', cx, h + GO_H(w) * 0.86, GO_H(w), GREEN, { font: 'bold', align: 'center' });
}
const GO_H = (w) => Math.round(w * 0.6);
const LIGHT_HUD = { w: 44, h: 112 };
const LIGHT_CLUSTER = { x: 516, y: 24, w: 56, h: 150 };     // small, at the top of the cluster's middle
/* A light's layer: wide enough for "GO", tall enough for it under the light. */
const lightRect = (l) => ({ w: Math.round(l.w * 1.5), h: l.h + GO_H(l.w) + 4 });

/* The gear on cv from x, y (0, 0: its layer), k the scale, alpha its brightness (a preview's faint one). */
function drawGear(cv, gear, o) {
    const p = o || {}, k = p.k || 1, x = p.x || 0, y = p.y || 0;
    const col = (c) => (p.alpha === undefined ? c : withAlpha(c, p.alpha));
    const g = String(gear || ''), size = 24 * k, gap = 3 * k;
    // as small as BMW's km/h over it, the letters spread wider; R in amber
    let at = x + 1 * k;
    for (const ch of g) {
        cv.text(ch, at, y + Math.round((GEAR_H * k + 0.7 * size) / 2), size, col(g.charAt(0) === 'R' ? AMBER : WHITE), { font: 'gear' });
        at += cv.textWidth(ch, size, { font: 'gear' }) + gap;
    }
}

class HudOverlay {
    constructor(opts) {
        const o = opts || {};
        this.log = o.log || { info() {}, warn() {} };
        this.cr = o.client || new ClusterRender('robertn_waze_cluster');
        this.layers = {};          // name -> { ref, w, h, key }
        this.want = null;
        this.target = { state: 'off', disabled: 0 };
        this.clock = o.clock || new BlinkClock({ log: this.log });
        this.cr.on('target', (name, state, holder, reason, guideDisabled, disabled) => {
            if (name !== 'hud') return;
            this.target = { state, reason, disabled };
        });
        this.cr.on('ready', () => { Object.keys(this.layers).forEach((n) => { this.layers[n].key = null; this.layers[n].px = null; }); this._draw(); });
        this.cr.on('refused', (op, ref, reason) => this.log.warn('hud overlay: ' + op + ' refused: ' + reason));
        this.connected = false;
        this.goWant = { hud: false, cluster: false };
        this.panelItems = null;
        this.opacity = 1;
        this.timer = null;
    }

    _turning() { return !!this.want && !!this.want.showTurn && !!(this.want.turn.left || this.want.turn.right); }

    /* Drawn again each time the clock's blink changes; no timer while no arrow blinks. */
    _blink() {
        clearTimeout(this.timer);
        this.timer = this._turning() ? setTimeout(() => { this._draw(); this._blink(); }, this.clock.next()) : null;
    }

    /* What the HUD should show now (see the top of this file). */
    update(w) {
        this.want = Object.assign({ turn: {}, map: mapRect(0) }, w);
        if (this._turning() !== !!this.timer) this._blink();
        const any = (this.want.showTurn && (this.want.turn.left || this.want.turn.right)) || (this.want.showGear && this.want.gear) ||
            (this.want.data && this.want.data.length) || typeof this.want.speed === 'number';
        if (any && !this.connected) { this.connected = true; this.cr.connect(); }
        this._draw();
    }

    /* onPanel: the fullscreen map's Waze is on the panel then, and the map target, with no content layer left, is released
     * (BMW's own map shows there, and no layer of ours on it). alone: no Waze map on the cluster; the bar takes the map
     * slot from BMW's map (contend) and gives it back when it goes. popup: BMW's cluster shows a message at the bottom;
     * the bar on the panel sits over it (PANEL_BAR.over). */
    panel(items, onPanel, alone, popup) {
        this.panelPopup = !!popup;
        this.panelItems = items && items.length ? items : null;
        this.panelOnPanel = !!onPanel;
        this.panelAlone = !onPanel && !!alone;
        if (this.panelItems && !this.connected) { this.connected = true; this.cr.connect(); }
        this._draw();
    }

    dim(f) {
        if (f === this.opacity) return;
        this.opacity = f;
        Object.keys(this.layers).forEach((n) => { if (this.layers[n].target === 'hud') this.cr.set(this.layers[n].ref, { opacity: f }); });
    }

    /* The traffic light (green_light.js's shown: null or { colour, go }) on the HUD and / or the cluster. */
    go(light, onHud, onCluster) {
        this.goWant = { hud: !!(light && onHud), cluster: !!(light && onCluster), light: light || null };
        if ((this.goWant.hud || this.goWant.cluster) && !this.connected) { this.connected = true; this.cr.connect(); }
        this._draw();
    }

    state() {
        if (!this.connected) return 'off';
        if (this.target.disabled) return 'disabled';
        return this.target.state === 'shown' ? 'shown' : this.target.state === 'unavailable' ? 'unavailable' : 'waiting';
    }

    _layer(name, rect, draw, key, where) {
        let l = this.layers[name];
        if (l && (l.w !== rect.w || l.h !== rect.h || (where && (where.target !== l.target || !!where.contend !== l.contend)))) { this.cr.drop(l.ref); delete this.layers[name]; l = null; }
        if (!l) {
            const at = where || { target: 'hud', klass: 'overlay', z: 10 };
            const ref = this.cr.image({ target: at.target, klass: at.klass, z: at.z, x: rect.x, y: rect.y, w: rect.w, h: rect.h,
                iw: rect.w, ih: rect.h, fps: 25, opacity: at.target === 'hud' ? this.opacity : 1, contend: at.contend ? 1 : 0 });
            l = this.layers[name] = { ref, w: rect.w, h: rect.h, x: rect.x, y: rect.y, key: null, target: at.target, contend: !!at.contend };
        } else if (l.x !== rect.x || l.y !== rect.y) {
            this.cr.set(l.ref, { x: rect.x, y: rect.y });
            l.x = rect.x; l.y = rect.y;
        }
        if (l.key === key) return;
        l.key = key;
        // two canvases taken in turn: the one drawn now, and the last one to tell what changed (the renderer's client
        // copies what it is given)
        const cvs = l.cvs || (l.cvs = [new Canvas(rect.w, rect.h), new Canvas(rect.w, rect.h)]);
        l.turn = l.turn ? 0 : 1;
        const cv = cvs[l.turn].clear([0, 0, 0, 0]);
        draw(cv);
        const px = Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length), box = l.px ? changedBox(l.px, px, rect.w, rect.h) : 'all';
        l.px = px;
        if (!box) return;
        // only the box that changed (a moving knob, a digit) goes to the renderer, unless it is most of the layer
        const whole = box === 'all' || box.w * box.h * 2 > rect.w * rect.h || !this.cr.pixels(l.ref, [box], boxPixels(px, rect.w, box));
        if (whole) this.cr.pixels(l.ref, null, px);
        count('hud.' + name, whole ? px.length : box.w * box.h * 4);
    }

    _drop(name) {
        if (this.layers[name]) { this.cr.drop(this.layers[name].ref); delete this.layers[name]; }
    }

    _draw() {
        if (!this.connected) return;
        if (this.panelItems) {
            const pr = PANEL.panelRect(this.panelItems), on = this.panelOnPanel;
            const rect = on ? { x: Math.round(PANEL_BAR.mid - pr.w / 2), y: (this.panelPopup ? Math.min(PANEL_BAR.over, PANEL_BAR.bottom) : PANEL_BAR.bottom) - pr.h, w: pr.w, h: pr.h } : pr;
            this._layer('panel', rect, (cv) => PANEL.drawPanel(cv, 0, 0, this.panelItems), (PANEL.isM() ? 'M' : '') + JSON.stringify(this.panelItems),
                { target: on ? 'panel' : 'map', klass: 'overlay', z: 12, contend: this.panelAlone });
        } else this._drop('panel');
        const g = this.goWant, key = g.light ? g.light.colour + (g.light.go ? '-go' : '') : '';
        // the light alone centred in its layer, "GO" under it
        const light = (l) => (cv) => drawLight({ roundRect: (x, ...o) => cv.roundRect(x + (lightRect(l).w - l.w) / 2, ...o),
            strokeRoundRect: (x, ...o) => cv.strokeRoundRect(x + (lightRect(l).w - l.w) / 2, ...o),
            circle: (x, ...o) => cv.circle(x + (lightRect(l).w - l.w) / 2, ...o),
            text: (s, x, ...o) => cv.text(s, x + (lightRect(l).w - l.w) / 2, ...o) }, l.w, l.h, g.light);
        if (g.cluster) {
            const lr = lightRect(LIGHT_CLUSTER);
            this._layer('go-cluster', { x: Math.round(LIGHT_CLUSTER.x + (LIGHT_CLUSTER.w - lr.w) / 2), y: LIGHT_CLUSTER.y, w: lr.w, h: lr.h },
                light(LIGHT_CLUSTER), key, { target: 'map', klass: 'alert', z: 20 });
        } else this._drop('go-cluster');
        const w = this.want;
        if (g.hud) {
            const a = anchorRect((w && w.map) || mapRect(0)), lr = lightRect(LIGHT_HUD);
            const rect = { x: Math.round(a.x + (a.w - lr.w) / 2), y: a.y + 4, w: lr.w, h: lr.h };
            this._layer('go-hud', rect, light(LIGHT_HUD), key, { target: 'hud', klass: 'alert', z: 20 });
        } else this._drop('go-hud');
        if (!w) return;
        const blink = this.clock.lit();
        const [aw, ah] = ARROW[w.arrowSize] || ARROW.medium;
        ['left', 'right'].forEach((side) => {
            const name = 'arrow-' + side;
            if (!w.showTurn) { this._drop(name); return; }
            const lit = !!w.turn[side] && blink;
            // made the first time its side is on; kept (blank) after, so a blink asks the HUD for nothing new
            if (!w.turn[side] && !this.layers[name]) return;
            const rect = arrowRect(w.map, side, aw, ah);
            this._layer(name, rect, (cv) => { if (lit) drawArrow(cv, rect.w, rect.h, side === 'left' ? -1 : 1, GREEN); }, (lit ? 'on' : 'off') + rect.w);
        });
        if (w.showGear && w.gear) {
            this._layer('gear', gearRect(w.map, w.arrowSize), (cv) => drawGear(cv, w.gear), 'g' + w.gear);
        } else {
            this._drop('gear');
        }
        if (typeof w.speed === 'number') {
            this._layer('speed', speedRect(), (cv) => drawSpeed(cv, w.speed), (PANEL.isM() ? 'M' : 's') + w.speed);
        } else {
            this._drop('speed');
        }
        const dr = w.data && w.data.length ? dataRect(w.map, w.arrowSize) : null;
        if (dr) {
            this._layer('data', dr, (cv) => drawData(cv, 0, 0, dr.w, w.data), JSON.stringify(w.data));
        } else {
            this._drop('data');
        }
    }

    close() {
        clearTimeout(this.timer);
        Object.keys(this.layers).forEach((n) => this._drop(n));
        if (this.connected) this.cr.close();
        this.connected = false;
    }
}

module.exports = { PANEL_BAR, WIDE_SQUEEZE, HudOverlay, drawLight, lightRect, GO_H, LIGHT_HUD, LIGHT_CLUSTER, mapRect, anchorRect, rowRect, gearRect, arrowRect, dataRect, drawArrow, drawGear, drawData, HUD_W, HUD_H, ARROW, GEAR_W, GEAR_H,
    GEAR_RECT, LEFT_ARROW_X, RIGHT_END, DATA_X, ROW_H, SPEED_RECT, M_SPEED_RECT, speedRect, SPEED_SIZE, drawSpeed, MAX_KW, GREEN, WHITE, AMBER, DIM };
