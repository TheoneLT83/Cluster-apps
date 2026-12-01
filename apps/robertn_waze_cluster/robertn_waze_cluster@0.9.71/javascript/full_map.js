// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * full_map - the fullscreen map (setting clusterFull) over the cluster's Map view: BMW's own dials, bottom strip, turn
 * signals and map stay; over them (target `panel`, 1920 x 720), image layers of the cluster renderer, each where
 * BMW's own sits in that view:
 *
 *   speed      the car's real speed (the info bar's KM/H) in place of BMW's number on the left, over the map
 *   widget     in place of BMW's widget on the right (inside the engine speed's dial), one of the pages chosen
 *              (WIDGETS): the song with its album art and its timeline, the tyres against their targets, power and
 *              torque bars, the fuel used; the BC button moves to the next
 *
 * Every layer is drawn again only when what it shows changed (each has a key); the speed at most SPEED_HZ a second,
 * the page's values WIDGET_HZ (another page at once), the song's timeline once a second. The info bar is the
 * cluster's own (cluster_panel.js), as without the fullscreen map.
 *
 *   const fm = new FullMap({ log });
 *   fm.update({ speed, unit, page, pages, widget: { ... }, widgetKey, song: { elapsed, total } | null });
 *   fm.close();
 */
const { ClusterRender } = require('./cluster_render_client.js');
const { Canvas, withAlpha } = require('./kit/canvas');

const W = 1920, H = 720;
/* BMW's speed number in Map view: the number's right end at NUM_RIGHT, its baseline at BASE, the unit after it. */
const SPEED_RECT = { x: 380, y: 326, w: 340, h: 104 }, NUM_RIGHT = 178, BASE = 86;
/* BMW's widget in Map view, inside the engine speed's dial. */
const WIDGET_RECT = { x: 1280, y: 140, w: 340, h: 346 };
const TIMELINE = { x: WIDGET_RECT.x + 24, y: WIDGET_RECT.y + 276, w: WIDGET_RECT.w - 48, h: 44 };
const SPEED_HZ = 8, WIDGET_HZ = 2;
const WHITE = '#f2f5f8', GREY = '#a9b1c2', DIM = '#6b7383', GREEN = '#25e05a', AMBER = '#ffb020', RED = '#ff4d4d',
    BLUE = '#2f86ff', PURPLE = '#b35cff', TRACK = '#262b34', CARD = [10, 12, 18, 255], BACK = [14, 17, 23, 255], CYAN = '#22a8ff';
/* The pages the BC button goes through, in this order (each on with its setting, main.js). */
const WIDGETS = ['media', 'tyres', 'power', 'fuel'];

const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* The speed on a dark tile over BMW's number: the number right-aligned to where BMW's ends, the unit after it. */
function drawSpeed(cv, s) {
    const txt = isNum(s.speed) ? String(Math.round(s.speed)) : '--', u = s.unit || 'km/h';
    cv.roundRect(0, 0, SPEED_RECT.w, SPEED_RECT.h, 18, BACK);
    cv.text(txt, NUM_RIGHT, BASE, 100, WHITE, { font: 'num', align: 'right', literal: true });
    cv.text(u, NUM_RIGHT + 14, BASE - 44, 30, WHITE, { font: 'label', literal: true });
}

/* Text cut with "..." to fit w. */
function fit(cv, s, size, w, font) {
    s = String(s || '');
    const o = { font, literal: true };
    if (cv.textWidth(s, size, o) <= w) return s;
    while (s.length > 1 && cv.textWidth(s + '…', size, o) > w) s = s.slice(0, -1);
    return s.replace(/\s+$/, '') + '…';
}

/* A music note, about r across, at cx, cy. */
function note(cv, cx, cy, r, c) {
    cv.circle(cx - r * 0.35, cy + r * 0.32, r * 0.2, c);
    cv.circle(cx + r * 0.3, cy + r * 0.22, r * 0.2, c);
    cv.fillRect(cx - r * 0.2, cy - r * 0.5, r * 0.07, r * 0.84, c);
    cv.fillRect(cx + r * 0.45, cy - r * 0.6, r * 0.07, r * 0.84, c);
    cv.quad([[cx - r * 0.2, cy - r * 0.5], [cx + r * 0.52, cy - r * 0.6], [cx + r * 0.52, cy - r * 0.42], [cx - r * 0.2, cy - r * 0.32]], c);
}

/* The song as BMW's own widget: the album art (or a note on a tile) at the top, centred, the title and the artist
 * under it; its timeline is a layer of its own under them (drawTimeline). */
const ART = 150;
function drawMedia(cv, w, m) {
    const ax = (w - ART) / 2, ay = 18, tw = w - 40;
    cv.roundRect(ax - 3, ay - 3, ART + 6, ART + 6, 12, withAlpha('#000000', 0.45));
    if (m && m.art) cv.drawImage(m.art.rgba, m.art.w, m.art.h, ax, ay, ART, ART);
    else { cv.roundRect(ax, ay, ART, ART, 10, '#1c2230'); note(cv, ax + ART / 2, ay + ART / 2, 76, '#5d6a86'); }
    if (!m || !m.title) { cv.text('Nothing playing', w / 2, ay + ART + 50, 28, GREY, { font: 'bold', align: 'center', literal: true }); return; }
    cv.text(fit(cv, m.title, 32, tw, 'bold'), w / 2, ay + ART + 46, 32, WHITE, { font: 'bold', align: 'center', literal: true });
    if (m.artist) cv.text(fit(cv, m.artist, 26, tw, 'label'), w / 2, ay + ART + 82, 26, GREY, { font: 'label', align: 'center', literal: true });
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
        if (l && l.key === key && l.x === rect.x && l.y === rect.y && l.w === rect.w) return l;
        if (l && (l.x !== rect.x || l.y !== rect.y || l.w !== rect.w || l.h !== rect.h)) { this.cr.drop(l.ref); l = null; }
        if (!l) {
            const ref = this.cr.image({ target: 'panel', klass: 'overlay', z: z === undefined ? 10 : z,
                x: rect.x, y: rect.y, w: rect.w, h: rect.h, iw: rect.w, ih: rect.h, fps: 25, sampling: 'nearest' });
            l = this.layers[name] = { ref, x: rect.x, y: rect.y, w: rect.w, h: rect.h, key: null };
        }
        if (l.key === key) return l;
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

    _drop(name) { if (this.layers[name]) { this.cr.drop(this.layers[name].ref); delete this.layers[name]; } }

    _draw() {
        const w = this.want;
        if (!w || !this.connected) return;
        this._paced('speed', SPEED_HZ, SPEED_RECT, JSON.stringify([isNum(w.speed) ? Math.round(w.speed) : null, w.unit]), '', (cv) => drawSpeed(cv, w));
        if (w.page) this._paced('widget', WIDGET_HZ, WIDGET_RECT, JSON.stringify([w.page, w.pages, w.widgetKey]), JSON.stringify([w.page, w.pages]),
            (cv) => drawWidget(cv, w.page, w.pages, w.widget));
        else this._drop('widget');
        // the song's timeline over the media page, drawn again each second it moves
        const song = w.page === 'media' && w.song && w.song.total > 0 ? w.song : null;
        if (song) this._layer('timeline', TIMELINE, Math.floor(song.elapsed) + '/' + Math.round(song.total), (cv) => drawTimeline(cv, song), 11);
        else this._drop('timeline');
    }

    close() {
        Object.keys(this.wait).forEach((n) => clearTimeout(this.wait[n]));
        this.wait = {};
        if (this.connected) { Object.keys(this.layers).forEach((n) => this._drop(n)); this.cr.close(); }
        this.layers = {};
        this.connected = false;
        this.want = null;
    }
}

module.exports = { FullMap, WIDGETS, W, H, SPEED_RECT, WIDGET_RECT, TIMELINE, drawSpeed, drawWidget, drawTimeline, drawMedia, drawTyres,
    drawPower, drawFuel };
