// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * full_map - the fullscreen map (setting clusterFull): the Waze map over the whole cluster (target `panel`, 1920 x 720),
 * in place of BMW's own gauges and widgets, as image layers of the cluster renderer:
 *
 *   back       black over the whole cluster, exclusive: BMW's gauges and widgets hidden under it; the lowest layer, so
 *              the map is drawn just over it (PROTOCOL.md "Hosting from layers", Stacking)
 *   map        the map's own picture, hosted into `panel` (cluster_render_client host): the whole frame (1088 x 480)
 *              at MAP, 1.5 times its size, the full height of the cluster; nothing of it cut off
 *   feather    the map's sides fading into black over FEATHER px, and a little at its top and bottom: tiny ramps the
 *              renderer stretches (bilinear) over each edge, sent once
 *   speed      the car's real speed (the setting Real speed's source) on the left, big, its unit and the gear under it
 *   arrows     the turn signals at the top corners, blinking with them (shown and hidden, nothing drawn again)
 *   widget     on the right, one of the pages chosen (WIDGETS): the song with its album art, the tyres against their
 *              targets, power and torque bars, the fuel used; the steering wheel's BC button moves to the next
 *   bar        the info bar (cluster_panel.js) under the speed, when it is on (Waze's own bar is at the bottom middle)
 *
 * BMW's warnings still show: during one the cluster takes the panel off screen (cluster-render README "Warnings").
 * Every layer is drawn again only when what it shows changed (each has a key); the speed at most SPEED_HZ a second, the
 * page's values WIDGET_HZ (another page at once).
 *
 *   const fm = new FullMap({ log });
 *   fm.update({ speed, unit, gear, turn: { left, right }, bar: items | null, page, pages, widget: { ... } });
 *   fm.close();
 */
const { ClusterRender } = require('./cluster_render_client.js');
const PANEL = require('./cluster_panel.js');
const { Canvas, withAlpha } = require('./kit/canvas');

const W = 1920, H = 720;
const MAP = { x: 144, y: 0, w: 1632, h: 720 };
const FEATHER = 420, TOP_FADE = 56, BOTTOM_FADE = 140;
const SPEED_RECT = { x: 40, y: 228, w: 420, h: 280 };
const ARROW_W = 76, ARROW_H = 58;
const ARROWS = { left: { x: 64, y: 72 }, right: { x: W - 64 - ARROW_W, y: 72 } };
const WIDGET_RECT = { x: 1436, y: 150, w: 440, h: 440 };
const BAR_BOTTOM = 26;
const BLINK_MS = 330, SPEED_HZ = 3, WIDGET_HZ = 2;
const WHITE = '#f2f5f8', GREY = '#a9b1c2', DIM = '#6b7383', GREEN = '#25e05a', AMBER = '#ffb020', RED = '#ff4d4d',
    BLUE = '#2f86ff', PURPLE = '#b35cff', TRACK = '#262b34', CARD = [10, 12, 18, 200];
/* The pages the BC button goes through, in this order (each on with its setting, main.js). */
const WIDGETS = ['media', 'tyres', 'power', 'fuel'];

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/* A ramp of black from opaque (where the map isn't, then fading) to clear, n samples along: RGBA, premultiplied as the
 * renderer takes it (black: only alpha). along: 'x' left to right, 'y' top to bottom. */
function ramp(n, across, alphaAt, along) {
    const w = along === 'x' ? n : across, h = along === 'x' ? across : n, d = Buffer.alloc(w * h * 4);
    for (let i = 0; i < n; i++) {
        const a = Math.round(255 * alphaAt((i + 0.5) / n));
        for (let j = 0; j < across; j++) d[((along === 'x' ? j * w + i : i * w + j) * 4) + 3] = a;
    }
    return { w, h, d };
}
/* The four edges' ramps and where each is stretched over, and the black under all (one pixel, stretched). */
function feathers() {
    const solid = MAP.x / FEATHER;     // the part left of the map: black
    const side = (t) => (t < solid ? 1 : 1 - smooth((t - solid) / (1 - solid)));
    return {
        back: { rect: { x: 0, y: 0, w: W, h: H }, img: { w: 4, h: 4, d: Buffer.alloc(64).fill(Buffer.from([0, 0, 0, 255])) } },
        'fade-left': { rect: { x: 0, y: 0, w: FEATHER, h: H }, img: ramp(64, 4, side, 'x') },
        'fade-right': { rect: { x: W - FEATHER, y: 0, w: FEATHER, h: H }, img: ramp(64, 4, (t) => side(1 - t), 'x') },
        'fade-top': { rect: { x: 0, y: 0, w: W, h: TOP_FADE }, img: ramp(32, 4, (t) => 0.7 * (1 - smooth(t)), 'y') },
        'fade-bottom': { rect: { x: 0, y: H - BOTTOM_FADE, w: W, h: BOTTOM_FADE }, img: ramp(32, 4, (t) => 0.85 * smooth(t), 'y') },
    };
}

/* Text cut with "..." to fit w. */
function fit(cv, s, size, w, font) {
    s = String(s || '');
    const o = { font, literal: true };
    if (cv.textWidth(s, size, o) <= w) return s;
    while (s.length > 1 && cv.textWidth(s + '…', size, o) > w) s = s.slice(0, -1);
    return s.replace(/\s+$/, '') + '…';
}

/* The speed, big, its unit and the gear under it, centred in SPEED_RECT. */
function drawSpeed(cv, s) {
    const cx = SPEED_RECT.w / 2, txt = isNum(s.speed) ? String(Math.round(s.speed)) : '--';
    cv.text(txt, cx, 168, 150, WHITE, { font: 'num', align: 'center', literal: true });
    cv.text(s.unit || 'km/h', cx, 214, 32, GREY, { font: 'label', align: 'center', literal: true });
    if (s.gear) {
        const g = String(s.gear), gw = Math.max(64, cv.textWidth(g, 44, { font: 'bold', literal: true }) + 32);
        cv.roundRect(cx - gw / 2, 230, gw, 48, 12, withAlpha('#1a1f28', 0.85));
        cv.text(g, cx, 268, 44, s.gearHot ? RED : WHITE, { font: 'bold', align: 'center', literal: true });
    }
}

/* A music note, about r across, at cx, cy. */
function note(cv, cx, cy, r, c) {
    cv.circle(cx - r * 0.35, cy + r * 0.32, r * 0.2, c);
    cv.circle(cx + r * 0.3, cy + r * 0.22, r * 0.2, c);
    cv.fillRect(cx - r * 0.2, cy - r * 0.5, r * 0.07, r * 0.84, c);
    cv.fillRect(cx + r * 0.45, cy - r * 0.6, r * 0.07, r * 0.84, c);
    cv.quad([[cx - r * 0.2, cy - r * 0.5], [cx + r * 0.52, cy - r * 0.6], [cx + r * 0.52, cy - r * 0.42], [cx - r * 0.2, cy - r * 0.32]], c);
}

/* The song: its album art (or a note on a tile), the title and the artist under it. */
function drawMedia(cv, w, m) {
    const art = 176, ax = (w - art) / 2, ay = 18;
    cv.roundRect(ax - 4, ay - 4, art + 8, art + 8, 16, withAlpha('#000000', 0.45));
    if (m && m.art) cv.drawImage(m.art.rgba, m.art.w, m.art.h, ax, ay, art, art);
    else { cv.roundRect(ax, ay, art, art, 12, '#1c2230'); note(cv, w / 2, ay + art / 2, 90, '#5d6a86'); }
    if (!m || !m.title) { cv.text('Nothing playing', w / 2, ay + art + 62, 32, GREY, { font: 'bold', align: 'center', literal: true }); return; }
    cv.text(fit(cv, m.title, 36, w - 16, 'bold'), w / 2, ay + art + 64, 36, WHITE, { font: 'bold', align: 'center', literal: true });
    if (m.artist) cv.text(fit(cv, m.artist, 28, w - 16, 'label'), w / 2, ay + art + 104, 28, GREY, { font: 'label', align: 'center', literal: true });
}

/* A tyre: its pressure, and where it stands against its target: a track ±SPAN bar about the target's tick, a dot at
 * the pressure, green within OK of it, amber further under, red when the car calls it low. */
const SPAN = 0.4, OK = 0.15;
function drawTyre(cv, x, y, align, p, target, low, unit) {
    const o = (s) => ({ font: s, align, literal: true });
    const c = !isNum(p) ? GREY : low ? RED : isNum(target) && p < target - OK ? AMBER : WHITE;
    cv.text(isNum(p) ? unit.fmt(p) : '--', x, y, 44, c, o('bold'));
    const tw = 118, tx = align === 'right' ? x - tw : x;
    cv.roundRect(tx, y + 16, tw, 8, 4, TRACK);
    if (isNum(target)) {
        cv.fillRect(tx + tw / 2 - 1, y + 10, 2, 20, GREY);
        if (isNum(p)) {
            const d = clamp((p - target) / SPAN, -1, 1);
            cv.circle(tx + tw / 2 + d * (tw / 2 - 6), y + 20, 7, low ? RED : Math.abs(p - target) <= OK ? GREEN : AMBER);
        }
        cv.text('target ' + unit.fmt(target), x, y + 52, 22, DIM, o('label'));
    }
}

/* The four tyres round a car seen from above, each against its target. t: { bar: {FL..RR}, target: {FL..RR}, low: [..], unit } */
function drawTyres(cv, w, t) {
    const unit = t.unit || { fmt: (v) => v.toFixed(1), name: 'bar' };
    cv.text('Tyre pressures, ' + unit.name, w / 2, 34, 26, GREY, { font: 'label', align: 'center', literal: true });
    const cx = w / 2, cy = 222, bw = 84, bh = 196;
    cv.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, 34, '#2a3140');
    cv.roundRect(cx - bw / 2 + 12, cy - 40, bw - 24, 70, 12, '#151a24');
    [['FL', -1, -1], ['FR', 1, -1], ['RL', -1, 1], ['RR', 1, 1]].forEach(([k, sx, sy]) => {
        const low = (t.low || []).indexOf(k) >= 0, b = t.bar || {}, tg = t.target || {};
        cv.roundRect(cx + sx * (bw / 2 + 2) - 7, cy + sy * 62 - 22, 14, 44, 5, low ? RED : '#55607a');
        drawTyre(cv, sx < 0 ? 12 : w - 12, cy + sy * 92 - (sy < 0 ? 8 : -12), sx < 0 ? 'left' : 'right', b[k], tg[k], low, unit);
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
    drawBar(cv, 16, 86, w - 32, 'Power', p.power, p.powerUnit || 'kW', p.powerMax, p.powerPeak, [BLUE, PURPLE]);
    drawBar(cv, 16, 228, w - 32, 'Torque', p.torque, p.torqueUnit || 'Nm', p.torqueMax, p.torquePeak, [BLUE, PURPLE]);
    if (isNum(p.rpm)) cv.text(Math.round(p.rpm / 50) * 50 + ' rpm', w / 2, 360, 28, GREY, { font: 'label', align: 'center', literal: true });
}

/* The fuel used now: l/100 km while moving (l/h standing), a bar to FUEL_MAX as BMW's own, the average under it. */
const FUEL_MAX = 20;
function drawFuel(cv, w, f) {
    const now = f.now, moving = now && isNum(now.per100);
    const v = !now ? '--' : moving ? now.per100.toFixed(1) : now.lph.toFixed(1);
    cv.text('Fuel now', w / 2, 40, 26, GREY, { font: 'label', align: 'center', literal: true });
    cv.text(v, w / 2, 150, 96, WHITE, { font: 'num', align: 'center', literal: true });
    cv.text(!now ? (f.learned ? 'l/100 km' : 'Open Live Data once to learn it') : moving ? 'l/100 km' : 'l/h', w / 2, 192, 28, GREY,
        { font: 'label', align: 'center', literal: true });
    const bx = 24, bw = w - 48, by = 222, bh = 18;
    cv.roundRect(bx, by, bw, bh, bh / 2, TRACK);
    if (moving) {
        const fr = clamp(now.per100 / FUEL_MAX, 0, 1);
        cv.roundRect(bx, by, Math.max(bh, bw * fr), bh, bh / 2, fr > 0.6 ? AMBER : BLUE);
    }
    const avg = f.average;
    if (avg && avg.unit === 'l/100km' && isNum(avg.value)) cv.fillRect(bx + clamp(avg.value / FUEL_MAX, 0, 1) * (bw - 3), by - 6, 3, bh + 12, WHITE);
    cv.text('Average', 24, 290, 26, GREY, { font: 'label', literal: true });
    cv.text(avg ? avg.value.toFixed(1) + ' ' + avg.unit : '--', w - 24, 290, 30, WHITE, { font: 'bold', align: 'right', literal: true });
    cv.text('Range', 24, 340, 26, GREY, { font: 'label', literal: true });
    cv.text(isNum(f.range) ? Math.round(f.range) + ' km' : '--', w - 24, 340, 30, WHITE, { font: 'bold', align: 'right', literal: true });
}

/* The widget on its card, the page's dots under it (which of the pages chosen it is). */
function drawWidget(cv, page, pages, data) {
    const w = WIDGET_RECT.w, h = WIDGET_RECT.h;
    cv.roundRect(0, 0, w, h, 26, CARD);
    const d = data || {};
    if (page === 'media') drawMedia(cv, w, d.media);
    else if (page === 'tyres') drawTyres(cv, w, d.tyres || {});
    else if (page === 'power') drawPower(cv, w, d.power || {});
    else if (page === 'fuel') drawFuel(cv, w, d.fuel || {});
    if (pages && pages.length > 1) {
        const gap = 18, x0 = w / 2 - (pages.length - 1) * gap / 2;
        pages.forEach((p, i) => cv.circle(x0 + i * gap, h - 18, p === page ? 5 : 4, p === page ? WHITE : '#4a5262'));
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

let FEATHERS = null;
/* The info bar under the speed (centred under it while it fits), clear of Waze's own bar at the map's bottom middle. */
const barRect = (items) => {
    const s = PANEL.panelSize(items);
    return { x: SPEED_RECT.x + Math.max(0, Math.round((SPEED_RECT.w - s.w) / 2)), y: H - s.h - BAR_BOTTOM, w: Math.ceil(s.w), h: s.h };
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

    /* A layer of `name` at rect, its pixels from draw(cv) when key changed; img: an image of another size, stretched. */
    _layer(name, rect, key, draw, img) {
        let l = this.layers[name];
        const iw = img ? img.w : rect.w, ih = img ? img.h : rect.h;
        if (l && (l.iw !== iw || l.ih !== ih || l.x !== rect.x || l.y !== rect.y)) { this.cr.drop(l.ref); l = null; }
        if (!l) {
            const ref = this.cr.image(Object.assign({ target: 'panel', klass: 'overlay', z: name === 'back' ? 0 : name.indexOf('fade') === 0 ? 1 : 10,
                x: rect.x, y: rect.y, w: rect.w, h: rect.h, iw, ih, fps: name === 'speed' ? 10 : 25, sampling: img ? 'bilinear' : 'nearest' },
            name === 'back' ? { exclusive: 1 } : {}));
            l = this.layers[name] = { ref, iw, ih, x: rect.x, y: rect.y, key: null };
        }
        if (l.key === key) return l;
        l.key = key;
        if (img) { this.cr.pixels(l.ref, null, img.d); return l; }
        const cv = new Canvas(rect.w, rect.h).clear([0, 0, 0, 0]);
        draw(cv);
        this.cr.pixels(l.ref, null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length));
        return l;
    }

    /* A layer drawn at most hz a second: the last asked for when its turn comes; at once while it has none yet or its
     * part `now` of the key (the page) changed. */
    _paced(name, hz, rect, key, now, draw) {
        const l = this.layers[name];
        if (l && l.key === key) return;
        const due = (this.at[name] || 0) + 1000 / hz - Date.now();
        if (!l || l.now !== now || due <= 0) {
            clearTimeout(this.wait[name]); delete this.wait[name];
            this.at[name] = Date.now();
            this._layer(name, rect, key, draw).now = now;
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
        Object.keys(f).forEach((n) => this._layer(n, f[n].rect, 'ramp', null, f[n].img));
        this._paced('speed', SPEED_HZ, SPEED_RECT, JSON.stringify([isNum(w.speed) ? Math.round(w.speed) : null, w.unit, w.gear, w.gearHot]), '',
            (cv) => drawSpeed(cv, w));
        this._arrows();
        if (w.page) this._paced('widget', WIDGET_HZ, WIDGET_RECT, JSON.stringify([w.page, w.pages, w.widgetKey]), JSON.stringify([w.page, w.pages]),
            (cv) => drawWidget(cv, w.page, w.pages, w.widget));
        else this._drop('widget');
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

module.exports = { FullMap, WIDGETS, MAP, W, H, SPEED_RECT, WIDGET_RECT, ARROWS, ARROW_W, ARROW_H, FEATHER, feathers, barRect, drawSpeed,
    drawWidget, drawArrow, drawMedia, drawTyres, drawPower, drawFuel };
