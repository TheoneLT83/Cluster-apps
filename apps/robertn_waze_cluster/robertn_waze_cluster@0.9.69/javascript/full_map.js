// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * full_map - the fullscreen map (setting clusterFull): the Waze map behind two dials over the whole cluster (target
 * `panel`, 1920 x 720), in place of BMW's own gauges and widgets, as image layers of the cluster renderer:
 *
 *   back       black over the whole cluster, exclusive: BMW's content hidden under it; the lowest layer, so the map is
 *              drawn just over it (PROTOCOL.md "Hosting from layers", Stacking)
 *   map        the map's own picture, hosted into `panel` (cluster_render_client host): its whole frame (1088 x 480)
 *              at MAP, 1.25 times its size, inside the dials' frame from top to bottom; nothing of it cut off
 *   feather    the map's sides fading into the black: tiny ramps the renderer stretches (bilinear) over each edge
 *   dials      the frame round the cluster (FRAME), each half with its dial: the speed's scale along its left side, the
 *              engine speed's along its right, drawn once; under each, its glow from zero up to the value (GLOW_STEP times smaller, stretched)
 *   speed      the car's real speed (the setting Real speed's source) in the left dial; the gear in the right one
 *   arrows     the turn signals at the top corners, blinking with them (shown and hidden, nothing drawn again)
 *   widget     in the right dial, one of the pages chosen (WIDGETS): the song with its album art and its timeline, the
 *              tyres against their targets, power and torque bars, the fuel used; the BC button moves to the next
 *   bottom     the range and the time under the left dial, the info bar (cluster_panel.js) under the right one
 *
 * BMW's warnings still show: during one the cluster takes the panel off screen (cluster-render README "Warnings").
 * Every layer is drawn again only when what it shows changed (each has a key); the speed and the glows at most
 * SPEED_HZ a second, the page's values WIDGET_HZ (another page at once), the song's timeline once a second.
 *
 *   const fm = new FullMap({ log });
 *   fm.update({ speed, unit, rpm, rpmMax, redline, gear, gearHot, turn: { left, right }, range, clock, bar: items | null,
 *               page, pages, widget: { ... }, widgetKey, song: { elapsed, total } | null });
 *   fm.close();
 */
const { ClusterRender } = require('./cluster_render_client.js');
const PANEL = require('./cluster_panel.js');
const { Canvas, withAlpha } = require('./kit/canvas');

const W = 1920, H = 720;
/* The frame round the cluster: an octagon, from the top left corner clockwise. */
const FRAME = [[300, 30], [1620, 30], [1880, 300], [1880, 500], [1730, 630], [190, 630], [40, 500], [40, 300]];
const MAP = { x: 280, y: 30, w: 1360, h: 600 };
const FEATHER = 170, TOP_FADE = 24, BOTTOM_FADE = 40;
/* The dials: their centre, the angle of zero (degrees, clockwise from the right, as the screen's y runs down), the
 * sweep and its way round (1 clockwise). The speed's marks: [value, place along the sweep 0-1]. */
const SPEED_MARKS = [[0, 0], [20, 0.1], [40, 0.2], [60, 0.3], [100, 0.47], [140, 0.63], [200, 0.82], [260, 1]];
const DIALS = {
    speed: { c: [430, 380], a0: 115, sweep: 190, dir: 1, rect: { x: 34, y: 24, w: 926, h: 612 } },
    rpm: { c: [1490, 380], a0: 65, sweep: 190, dir: -1, rect: { x: 960, y: 24, w: 926, h: 612 } },
};
const GLOW = 90, GLOW_STEP = 4;
const SPEED_RECT = { x: 300, y: 470, w: 330, h: 130 };
const GEAR_RECT = { x: 1290, y: 470, w: 330, h: 130 };
const INFO_RECT = { x: 200, y: 640, w: 520, h: 76 };
const ARROW_W = 76, ARROW_H = 58;
const ARROWS = { left: { x: 70, y: 60 }, right: { x: W - 70 - ARROW_W, y: 60 } };
const WIDGET_RECT = { x: 1240, y: 110, w: 400, h: 350 };
const TIMELINE = { x: WIDGET_RECT.x + 24, y: WIDGET_RECT.y + 270, w: WIDGET_RECT.w - 48, h: 44 };
const BAR_BOTTOM = 4;
const BLINK_MS = 330, SPEED_HZ = 8, WIDGET_HZ = 2;
const WHITE = '#f2f5f8', GREY = '#a9b1c2', DIM = '#6b7383', GREEN = '#25e05a', AMBER = '#ffb020', RED = '#ff4d4d',
    BLUE = '#2f86ff', PURPLE = '#b35cff', TRACK = '#262b34', CARD = [10, 12, 18, 205], CYAN = '#22a8ff';
/* The pages the BC button goes through, in this order (each on with its setting, main.js). */
const WIDGETS = ['media', 'tyres', 'power', 'fuel'];

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

/* How far from c the ray at angle a (degrees) meets the frame. */
function reach(c, a) {
    const dx = Math.cos(a * RAD), dy = Math.sin(a * RAD);
    let best = Infinity;
    for (let i = 0; i < FRAME.length; i++) {
        const [x1, y1] = FRAME[i], [x2, y2] = FRAME[(i + 1) % FRAME.length], ex = x2 - x1, ey = y2 - y1;
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((x1 - c[0]) * ey - (y1 - c[1]) * ex) / den, u = ((x1 - c[0]) * dy - (y1 - c[1]) * dx) / den;
        if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
    }
    return best;
}
/* The place 0-1 along a dial's sweep of a value: the speed by its marks, the engine speed (thousands) straight to max. */
function along(dial, v, max) {
    if (!isNum(v)) return 0;
    if (dial === 'rpm') return clamp(v / max, 0, 1);
    for (let i = 1; i < SPEED_MARKS.length; i++) {
        const [v1, f1] = SPEED_MARKS[i], [v0, f0] = SPEED_MARKS[i - 1];
        if (v <= v1) return f0 + (f1 - f0) * clamp((v - v0) / (v1 - v0), 0, 1);
    }
    return 1;
}
const angleAt = (d, f) => d.a0 + d.dir * d.sweep * f;

/* A ramp of black from opaque to clear, n samples along: RGBA, premultiplied as the renderer takes it (black: only
 * alpha). axis: 'x' left to right, 'y' top to bottom. */
function ramp(n, across, alphaAt, axis) {
    const w = axis === 'x' ? n : across, h = axis === 'x' ? across : n, d = Buffer.alloc(w * h * 4);
    for (let i = 0; i < n; i++) {
        const a = Math.round(255 * alphaAt((i + 0.5) / n));
        for (let j = 0; j < across; j++) d[((axis === 'x' ? j * w + i : i * w + j) * 4) + 3] = a;
    }
    return { w, h, d };
}
/* The black under all (one colour, stretched) and the map's four edges' ramps, where each is stretched over. */
function feathers() {
    return {
        back: { rect: { x: 0, y: 0, w: W, h: H }, img: { w: 4, h: 4, d: Buffer.alloc(64).fill(Buffer.from([0, 0, 0, 255])) } },
        'fade-left': { rect: { x: MAP.x, y: MAP.y, w: FEATHER, h: MAP.h }, img: ramp(32, 4, (t) => 1 - smooth(t), 'x') },
        'fade-right': { rect: { x: MAP.x + MAP.w - FEATHER, y: MAP.y, w: FEATHER, h: MAP.h }, img: ramp(32, 4, (t) => smooth(t), 'x') },
        'fade-top': { rect: { x: MAP.x, y: MAP.y, w: MAP.w, h: TOP_FADE }, img: ramp(16, 4, (t) => 0.6 * (1 - smooth(t)), 'y') },
        'fade-bottom': { rect: { x: MAP.x, y: MAP.y + MAP.h - BOTTOM_FADE, w: MAP.w, h: BOTTOM_FADE }, img: ramp(16, 4, (t) => 0.8 * smooth(t), 'y') },
    };
}
let FEATHERS = null;

/* A dial's side of the frame, its marks and numbers, in its rect: drawn once. rpm: o.max and o.redline (thousands). */
function drawDial(cv, name, o) {
    const d = DIALS[name], r = d.rect, ox = -r.x, oy = -r.y;
    const pts = FRAME.concat([FRAME[0]]).map(([x, y]) => [x + ox, y + oy]);
    cv.polyline(pts, 9, withAlpha('#9fb4d8', 0.12));
    cv.polyline(pts, 3, '#e6ebf2');
    const cx = d.c[0] + ox, cy = d.c[1] + oy;
    const mark = (f, len, width, col, label) => {
        const a = angleAt(d, f), rr = reach(d.c, a), cs = Math.cos(a * RAD), sn = Math.sin(a * RAD);
        cv.line(cx + cs * (rr - 4), cy + sn * (rr - 4), cx + cs * (rr - 4 - len), cy + sn * (rr - 4 - len), width, col);
        if (label !== undefined) cv.text(String(label), cx + cs * (rr - 54), cy + sn * (rr - 54) + 12, 34, WHITE, { font: 'bold', align: 'center', literal: true });
    };
    if (name === 'speed') {
        for (let v = 0; v <= 260; v += 10) {
            const m = SPEED_MARKS.some(([x]) => x === v);
            mark(along('speed', v), m ? 24 : 12, m ? 3 : 2, m ? WHITE : GREY, m ? v : undefined);
        }
        return;
    }
    const max = o.max || 8, red = isNum(o.redline) ? o.redline : max;
    for (let i = 0; i <= Math.round(max * 2); i++) {
        const v = i / 2, whole = i % 2 === 0;
        mark(v / max, whole ? 24 : 12, whole ? 3 : 2, v >= red ? RED : whole ? WHITE : GREY, whole && v > 0 ? v : undefined);
    }
}

/* A dial's glow from zero up to place f, along the inside of its frame: in GLOW_STEP-times-smaller pixels (the
 * renderer stretches it), from a table of each pixel's place along the sweep, strength and colour, made once. */
const GLOW_TABLE = {};
function glowTable(name) {
    if (GLOW_TABLE[name]) return GLOW_TABLE[name];
    const d = DIALS[name], r = d.rect, w = Math.ceil(r.w / GLOW_STEP), h = Math.ceil(r.h / GLOW_STEP);
    const f = new Float32Array(w * h).fill(-1), a = new Float32Array(w * h), g = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const px = r.x + (x + 0.5) * GLOW_STEP - d.c[0], py = r.y + (y + 0.5) * GLOW_STEP - d.c[1];
            const ang = Math.atan2(py, px) / RAD;
            let t = ((ang - d.a0) * d.dir) % 360;
            if (t < 0) t += 360;
            if (t > d.sweep) continue;
            const dep = reach(d.c, ang) - Math.hypot(px, py);
            if (dep < 0 || dep > GLOW) continue;
            const k = 1 - dep / GLOW, i = y * w + x;
            // red at the frame, orange further in
            f[i] = t / d.sweep; a[i] = 0.8 * k * k; g[i] = 40 + 110 * (1 - k);
        }
    }
    return (GLOW_TABLE[name] = { w, h, f, a, g });
}
/* The glow's pixels, premultiplied; hot: all red (the engine speed at its redline). */
function glow(name, upTo, hot) {
    const t = glowTable(name), out = Buffer.alloc(t.w * t.h * 4);
    for (let i = 0; i < t.f.length; i++) {
        const f = t.f[i];
        if (f < 0 || f > upTo) continue;
        const al = t.a[i] * (upTo - f < 0.012 ? 1 : 0.78), o = i * 4;
        out[o] = 255 * al; out[o + 1] = (hot ? 40 : t.g[i]) * al; out[o + 2] = 30 * al; out[o + 3] = 255 * al;
    }
    return { w: t.w, h: t.h, d: out };
}

/* Text cut with "..." to fit w. */
function fit(cv, s, size, w, font) {
    s = String(s || '');
    const o = { font, literal: true };
    if (cv.textWidth(s, size, o) <= w) return s;
    while (s.length > 1 && cv.textWidth(s + '…', size, o) > w) s = s.slice(0, -1);
    return s.replace(/\s+$/, '') + '…';
}

/* The speed in the left dial: its number, the unit after it. */
function drawSpeed(cv, s) {
    const txt = isNum(s.speed) ? String(Math.round(s.speed)) : '--', u = s.unit || 'km/h';
    const uw = cv.textWidth(u, 32, { font: 'label', literal: true }), nw = cv.textWidth(txt, 96, { font: 'num', literal: true });
    const x = (SPEED_RECT.w - nw - uw - 12) / 2;
    cv.text(txt, x, 100, 96, WHITE, { font: 'num', literal: true });
    cv.text(u, x + nw + 12, 100, 32, GREY, { font: 'label', literal: true });
}
/* The gear in the right dial, red with the engine speed's stage, the scale's unit over it. */
function drawGear(cv, g) {
    cv.text('1/min x1000', GEAR_RECT.w / 2, 26, 22, GREY, { font: 'label', align: 'center', literal: true });
    if (g.gear) cv.text(String(g.gear), GEAR_RECT.w / 2, 104, 64, g.gearHot ? RED : WHITE, { font: 'bold', align: 'center', literal: true });
}
/* The range and the time under the left dial. */
function drawInfo(cv, i) {
    let x = 0;
    if (isNum(i.range)) {
        const r = String(Math.round(i.range));
        cv.text(r, x, 54, 42, WHITE, { font: 'bold', literal: true });
        x += cv.textWidth(r, 42, { font: 'bold', literal: true }) + 8;
        cv.text('km', x, 54, 28, GREY, { font: 'label', literal: true });
        x += 90;
    }
    if (i.clock) cv.text(String(i.clock), x, 54, 42, WHITE, { font: 'bold', literal: true });
}

/* A music note, about r across, at cx, cy. */
function note(cv, cx, cy, r, c) {
    cv.circle(cx - r * 0.35, cy + r * 0.32, r * 0.2, c);
    cv.circle(cx + r * 0.3, cy + r * 0.22, r * 0.2, c);
    cv.fillRect(cx - r * 0.2, cy - r * 0.5, r * 0.07, r * 0.84, c);
    cv.fillRect(cx + r * 0.45, cy - r * 0.6, r * 0.07, r * 0.84, c);
    cv.quad([[cx - r * 0.2, cy - r * 0.5], [cx + r * 0.52, cy - r * 0.6], [cx + r * 0.52, cy - r * 0.42], [cx - r * 0.2, cy - r * 0.32]], c);
}

/* The song: its album art (or a note on a tile), the title and the artist next to it; its timeline is a layer of its
 * own under them (drawTimeline). */
const ART = 150;
function drawMedia(cv, w, m) {
    const ax = 24, ay = 70, tx = ax + ART + 20, tw = w - tx - 20;
    cv.roundRect(ax - 3, ay - 3, ART + 6, ART + 6, 12, withAlpha('#000000', 0.45));
    if (m && m.art) cv.drawImage(m.art.rgba, m.art.w, m.art.h, ax, ay, ART, ART);
    else { cv.roundRect(ax, ay, ART, ART, 10, '#1c2230'); note(cv, ax + ART / 2, ay + ART / 2, 76, '#5d6a86'); }
    if (!m || !m.title) { cv.text('Nothing playing', tx, ay + 86, 28, GREY, { font: 'bold', literal: true }); return; }
    cv.text(fit(cv, m.title, 32, tw, 'bold'), tx, ay + 60, 32, WHITE, { font: 'bold', literal: true });
    if (m.artist) cv.text(fit(cv, m.artist, 26, tw, 'label'), tx, ay + 100, 26, GREY, { font: 'label', literal: true });
}
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
/* The song's timeline: a bar filled to where it is, the time played under its left end, the song's length under its right. */
function drawTimeline(cv, t) {
    const w = TIMELINE.w, f = t.total > 0 ? clamp(t.elapsed / t.total, 0, 1) : 0;
    cv.roundRect(0, 4, w, 6, 3, withAlpha('#ffffff', 0.22));
    if (f > 0) cv.roundRect(0, 4, Math.max(6, w * f), 6, 3, CYAN);
    cv.text(mmss(t.elapsed), 0, 38, 22, GREY, { font: 'label', literal: true });
    cv.text(mmss(t.total), w, 38, 22, GREY, { font: 'label', align: 'right', literal: true });
}

/* A tyre: its pressure, and where it stands against its target: a track ±SPAN bar about the target's tick, a dot at
 * the pressure, green within OK of it, amber further under, red when the car calls it low. */
const SPAN = 0.4, OK = 0.15;
function drawTyre(cv, x, y, align, p, target, low, unit) {
    const o = (s) => ({ font: s, align, literal: true });
    const c = !isNum(p) ? GREY : low ? RED : isNum(target) && p < target - OK ? AMBER : WHITE;
    cv.text(isNum(p) ? unit.fmt(p) : '--', x, y, 40, c, o('bold'));
    const tw = 112, tx = align === 'right' ? x - tw : x;
    cv.roundRect(tx, y + 14, tw, 8, 4, TRACK);
    if (isNum(target)) {
        cv.fillRect(tx + tw / 2 - 1, y + 8, 2, 20, GREY);
        if (isNum(p)) {
            const d = clamp((p - target) / SPAN, -1, 1);
            cv.circle(tx + tw / 2 + d * (tw / 2 - 6), y + 18, 7, low ? RED : Math.abs(p - target) <= OK ? GREEN : AMBER);
        }
        cv.text('target ' + unit.fmt(target), x, y + 46, 20, DIM, o('label'));
    }
}

/* The four tyres round a car seen from above, each against its target. t: { bar: {FL..RR}, target: {FL..RR}, low: [..], unit } */
function drawTyres(cv, w, t) {
    const unit = t.unit || { fmt: (v) => v.toFixed(1), name: 'bar' };
    cv.text('Tyre pressures, ' + unit.name, w / 2, 32, 24, GREY, { font: 'label', align: 'center', literal: true });
    const cx = w / 2, cy = 182, bw = 74, bh = 170;
    cv.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, 30, '#2a3140');
    cv.roundRect(cx - bw / 2 + 10, cy - 34, bw - 20, 60, 10, '#151a24');
    [['FL', -1, -1], ['FR', 1, -1], ['RL', -1, 1], ['RR', 1, 1]].forEach(([k, sx, sy]) => {
        const low = (t.low || []).indexOf(k) >= 0, b = t.bar || {}, tg = t.target || {};
        cv.roundRect(cx + sx * (bw / 2 + 2) - 6, cy + sy * 54 - 19, 12, 38, 5, low ? RED : '#55607a');
        drawTyre(cv, sx < 0 ? 16 : w - 16, cy + sy * 74 - (sy < 0 ? 12 : -16), sx < 0 ? 'left' : 'right', b[k], tg[k], low, unit);
    });
}

/* A labelled bar: its value on the right, a fill from zero up to max, the highest this drive marked. */
function drawBar(cv, x, y, w, label, value, unit, max, peak, colours) {
    cv.text(label, x, y, 26, GREY, { font: 'label', literal: true });
    cv.text(isNum(value) ? String(Math.round(value)) : '--', x + w - cv.textWidth(' ' + unit, 26, { font: 'label', literal: true }), y + 4, 48, WHITE,
        { font: 'bold', align: 'right', literal: true });
    cv.text(' ' + unit, x + w, y + 4, 26, GREY, { font: 'label', align: 'right', literal: true });
    const by = y + 26, bh = 22;
    cv.roundRect(x, by, w, bh, bh / 2, TRACK);
    if (isNum(value) && value > 0) {
        const f = clamp(value / max, 0, 1), len = Math.max(bh, w * f);
        cv.roundRect(x, by, len, bh, bh / 2, f > 0.7 ? colours[1] : colours[0]);
    }
    if (isNum(peak) && peak > 0) cv.fillRect(x + clamp(peak / max, 0, 1) * (w - 3), by - 5, 3, bh + 10, WHITE);
}

/* Power and torque now, each against the most this car made (learned, at least the floor). */
function drawPower(cv, w, p) {
    drawBar(cv, 24, 72, w - 48, 'Power', p.power, p.powerUnit || 'kW', p.powerMax, p.powerPeak, [BLUE, PURPLE]);
    drawBar(cv, 24, 182, w - 48, 'Torque', p.torque, p.torqueUnit || 'Nm', p.torqueMax, p.torquePeak, [BLUE, PURPLE]);
    if (isNum(p.rpm)) cv.text(Math.round(p.rpm / 50) * 50 + ' rpm', w / 2, 290, 26, GREY, { font: 'label', align: 'center', literal: true });
}

/* The fuel used now: l/100 km while moving (l/h standing), a bar to FUEL_MAX as BMW's own, the average under it. */
const FUEL_MAX = 20;
function drawFuel(cv, w, f) {
    const now = f.now, moving = now && isNum(now.per100);
    const v = !now ? '--' : moving ? now.per100.toFixed(1) : now.lph.toFixed(1);
    cv.text('Fuel now', w / 2, 34, 24, GREY, { font: 'label', align: 'center', literal: true });
    cv.text(v, w / 2, 120, 90, WHITE, { font: 'num', align: 'center', literal: true });
    cv.text(!now ? (f.learned ? 'l/100 km' : 'Open Live Data once to learn it') : moving ? 'l/100 km' : 'l/h', w / 2, 156, 24, GREY,
        { font: 'label', align: 'center', literal: true });
    const bx = 28, bw = w - 56, by = 178, bh = 16;
    cv.roundRect(bx, by, bw, bh, bh / 2, TRACK);
    if (moving) {
        const fr = clamp(now.per100 / FUEL_MAX, 0, 1);
        cv.roundRect(bx, by, Math.max(bh, bw * fr), bh, bh / 2, fr > 0.6 ? AMBER : BLUE);
    }
    const avg = f.average;
    if (avg && avg.unit === 'l/100km' && isNum(avg.value)) cv.fillRect(bx + clamp(avg.value / FUEL_MAX, 0, 1) * (bw - 3), by - 6, 3, bh + 12, WHITE);
    cv.text('Average', 28, 246, 24, GREY, { font: 'label', literal: true });
    cv.text(avg ? avg.value.toFixed(1) + ' ' + avg.unit : '--', w - 28, 246, 28, WHITE, { font: 'bold', align: 'right', literal: true });
    cv.text('Range', 28, 290, 24, GREY, { font: 'label', literal: true });
    cv.text(isNum(f.range) ? Math.round(f.range) + ' km' : '--', w - 28, 290, 28, WHITE, { font: 'bold', align: 'right', literal: true });
}

/* The widget on its card, the page's dots under it (which of the pages chosen it is). */
function drawWidget(cv, page, pages, data) {
    const w = WIDGET_RECT.w, h = WIDGET_RECT.h;
    cv.roundRect(0, 0, w, h, 24, CARD);
    const d = data || {};
    if (page === 'media') drawMedia(cv, w, d.media);
    else if (page === 'tyres') drawTyres(cv, w, d.tyres || {});
    else if (page === 'power') drawPower(cv, w, d.power || {});
    else if (page === 'fuel') drawFuel(cv, w, d.fuel || {});
    if (pages && pages.length > 1) {
        const gap = 18, x0 = w / 2 - (pages.length - 1) * gap / 2;
        pages.forEach((p, i) => cv.circle(x0 + i * gap, h - 16, p === page ? 5 : 4, p === page ? WHITE : '#4a5262'));
    }
}

/* The turn signal's arrow (hud_overlay.js drawArrow's shape) on ARROW_W x ARROW_H. */
function drawArrow(cv, dir) {
    const w = ARROW_W, h = ARROW_H, head = Math.round(w * 0.62), shaft = Math.round(h * 0.42);
    const tip = dir < 0 ? 4 : w - 4, base = dir < 0 ? head : w - head, tail = dir < 0 ? w - 6 : 6;
    cv.quad([[tip, h / 2], [base, 4], [base, h - 4], [tip, h / 2]], GREEN);
    const x0 = Math.min(base, tail), x1 = Math.max(base, tail);
    cv.fillRect(x0 - (dir < 0 ? 1 : 0), (h - shaft) / 2, x1 - x0 + 1, shaft, GREEN);
}

/* The info bar under the right dial, its right end at the frame's bottom right corner. */
const barRect = (items) => {
    const s = PANEL.panelSize(items), w = Math.ceil(s.w);
    return { x: FRAME[4][0] - w, y: H - s.h - BAR_BOTTOM, w, h: s.h };
};

class FullMap {
    constructor(o) {
        this.log = o.log;
        this.cr = o.cr || new ClusterRender(o.app || 'robertn_waze_cluster_full');
        this.layers = {};
        this.want = null;
        this.connected = false;
        this.blinkOn = true;
        this.timer = null;
        this.at = {};
        this.wait = {};
        this.hosting = null;
        // after a reconnect the client sends every layer and the host again itself
        this.cr.on('ready', () => this._draw());
        this.cr.on('hosting', (target, ev) => {
            const s = ev && ev.state + (ev.reason ? ' (' + ev.reason + ')' : '');
            if (target === 'map' && s !== this.hosting) { this.hosting = s; this.log.info('fullscreen map: the map ' + s); }
        });
    }

    _host() { this.cr.host('panel', { target: 'map', x: MAP.x, y: MAP.y, w: MAP.w, h: MAP.h }); }

    update(w) {
        const was = this.want;
        this.want = w;
        if (!this.connected) {
            this.connected = true;
            this._host();
            this.cr.connect();
        }
        const on = (s) => !!(s && (s.left || s.right)), turned = on(w.turn) && !(was && on(was.turn));
        if (turned) this._blink();
        if (!on(w.turn) && this.timer) { clearInterval(this.timer); this.timer = null; }
        this._draw();
    }

    _blink() {
        clearInterval(this.timer);
        this.blinkOn = true;
        this.timer = setInterval(() => { this.blinkOn = !this.blinkOn; this._arrows(); }, BLINK_MS);
    }

    /* A layer of `name` at rect (z), its pixels from draw(cv) when key changed; img(): an image of another size,
     * stretched over rect. */
    _layer(name, rect, key, draw, img, z) {
        let l = this.layers[name];
        if (l && l.key === key && l.x === rect.x && l.y === rect.y && l.w === rect.w) return l;
        const pic = img ? img() : null, iw = pic ? pic.w : rect.w, ih = pic ? pic.h : rect.h;
        if (l && (l.iw !== iw || l.ih !== ih || l.x !== rect.x || l.y !== rect.y || l.w !== rect.w || l.h !== rect.h)) { this.cr.drop(l.ref); l = null; }
        if (!l) {
            const ref = this.cr.image(Object.assign({ target: 'panel', klass: 'overlay', z: z === undefined ? 10 : z,
                x: rect.x, y: rect.y, w: rect.w, h: rect.h, iw, ih, fps: 25, sampling: pic ? 'bilinear' : 'nearest' },
            name === 'back' ? { exclusive: 1 } : {}));
            l = this.layers[name] = { ref, iw, ih, x: rect.x, y: rect.y, w: rect.w, h: rect.h, key: null };
        }
        if (l.key === key) return l;
        l.key = key;
        if (pic) { this.cr.pixels(l.ref, null, pic.d); return l; }
        const cv = new Canvas(rect.w, rect.h).clear([0, 0, 0, 0]);
        draw(cv);
        this.cr.pixels(l.ref, null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length));
        return l;
    }

    /* A layer drawn at most hz a second: the last asked for when its turn comes; at once while it has none yet or its
     * part `now` of the key (the page) changed. */
    _paced(name, hz, rect, key, now, draw, img, z) {
        const l = this.layers[name];
        if (l && l.key === key) return;
        const due = (this.at[name] || 0) + 1000 / hz - Date.now();
        if (!l || l.now !== now || due <= 0) {
            clearTimeout(this.wait[name]); delete this.wait[name];
            this.at[name] = Date.now();
            this._layer(name, rect, key, draw, img, z).now = now;
        } else if (!this.wait[name]) this.wait[name] = setTimeout(() => { delete this.wait[name]; this._draw(); }, due);
    }

    _drop(name) { if (this.layers[name]) { this.cr.drop(this.layers[name].ref); delete this.layers[name]; } }

    _arrows() {
        const w = this.want;
        if (!w) return;
        ['left', 'right'].forEach((side) => {
            const name = 'arrow-' + side, lit = !!(w.turn && w.turn[side]) && this.blinkOn;
            if (!lit && !this.layers[name]) return;
            const l = this._layer(name, { x: ARROWS[side].x, y: ARROWS[side].y, w: ARROW_W, h: ARROW_H }, 'arrow', (cv) => drawArrow(cv, side === 'left' ? -1 : 1));
            if (l.lit !== lit) { l.lit = lit; this.cr.set(l.ref, { opacity: lit ? 1 : 0 }); }
        });
    }

    _draw() {
        const w = this.want;
        if (!w || !this.connected) return;
        const f = FEATHERS || (FEATHERS = feathers());
        Object.keys(f).forEach((n) => this._layer(n, f[n].rect, 'ramp', null, () => f[n].img, n === 'back' ? 0 : 1));
        // the dials' scales, drawn once (again when the engine's scale changes); their glows up to the values
        const max = isNum(w.rpmMax) && w.rpmMax > 0 ? w.rpmMax / 1000 : 8, red = isNum(w.redline) ? w.redline / 1000 : max;
        this._layer('dial-speed', DIALS.speed.rect, 'scale', (cv) => drawDial(cv, 'speed', {}), null, 3);
        this._layer('dial-rpm', DIALS.rpm.rect, max + '/' + red, (cv) => drawDial(cv, 'rpm', { max, redline: red }), null, 3);
        const k = isNum(w.rpm) ? w.rpm / 1000 : 0, hot = k >= red - 0.3;
        const fs = Math.round(along('speed', w.speed) * 400) / 400, fr = Math.round(along('rpm', k, max) * 400) / 400;
        this._paced('glow-speed', SPEED_HZ, DIALS.speed.rect, String(fs), '', null, () => glow('speed', fs, false), 2);
        this._paced('glow-rpm', SPEED_HZ, DIALS.rpm.rect, fr + (hot ? 'h' : ''), '', null, () => glow('rpm', fr, hot), 2);
        this._paced('speed', SPEED_HZ, SPEED_RECT, JSON.stringify([isNum(w.speed) ? Math.round(w.speed) : null, w.unit]), '', (cv) => drawSpeed(cv, w));
        this._layer('gear', GEAR_RECT, JSON.stringify([w.gear || '', !!w.gearHot]), (cv) => drawGear(cv, w));
        this._layer('info', INFO_RECT, JSON.stringify([isNum(w.range) ? Math.round(w.range) : null, w.clock || '']), (cv) => drawInfo(cv, w));
        this._arrows();
        if (w.page) this._paced('widget', WIDGET_HZ, WIDGET_RECT, JSON.stringify([w.page, w.pages, w.widgetKey]), JSON.stringify([w.page, w.pages]),
            (cv) => drawWidget(cv, w.page, w.pages, w.widget));
        else this._drop('widget');
        // the song's timeline over the media page, drawn again each second it moves
        const song = w.page === 'media' && w.song && w.song.total > 0 ? w.song : null;
        if (song) this._layer('timeline', TIMELINE, Math.floor(song.elapsed) + '/' + Math.round(song.total), (cv) => drawTimeline(cv, song), null, 11);
        else this._drop('timeline');
        if (w.bar && w.bar.length) this._layer('bar', barRect(w.bar), JSON.stringify(w.bar), (cv) => PANEL.drawPanel(cv, 0, 0, w.bar));
        else this._drop('bar');
    }

    close() {
        clearInterval(this.timer); this.timer = null;
        Object.keys(this.wait).forEach((n) => clearTimeout(this.wait[n]));
        this.wait = {};
        if (this.connected) { Object.keys(this.layers).forEach((n) => this._drop(n)); this.cr.unhost('map'); this.cr.close(); }
        this.layers = {};
        this.connected = false;
        this.want = null;
        this.hosting = null;
    }
}

module.exports = { FullMap, WIDGETS, MAP, W, H, FRAME, DIALS, SPEED_RECT, GEAR_RECT, INFO_RECT, WIDGET_RECT, TIMELINE, ARROWS, ARROW_W,
    ARROW_H, FEATHER, feathers, barRect, reach, along, glow, drawDial, drawSpeed, drawGear, drawInfo, drawWidget, drawTimeline, drawArrow,
    drawMedia, drawTyres, drawPower, drawFuel };
