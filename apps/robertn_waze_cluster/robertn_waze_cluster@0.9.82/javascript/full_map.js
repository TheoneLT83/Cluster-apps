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
 *   gear       the gear engaged, next to BMW's D
 *   corner     the engine oil and coolant temperatures in the bottom left corner
 *   soc        a hybrid's battery charge in the bottom right corner
 *   widget     in the engine speed's dial on the right, one of the pages chosen (WIDGETS), the BC button going to the
 *              next: Now Playing (the album art over a backdrop of it, the title, the artist; its timeline a layer of
 *              its own), Tyre pressure & alerts (the four tyres against their targets; while a tyre is low or the
 *              gearbox hot, that alert in their place until the BC button dismisses it), Trip & powertrain (fuel used
 *              now and on average, the ranges, the gearbox oil, the drive time), Power & torque (two bars filling up)
 *
 * Every layer is drawn again only when what it shows changed (each has a key); the speed at most SPEED_HZ a second,
 * the page's values WIDGET_HZ (another page at once), the song's timeline once a second.
 *
 *   const fm = new FullMap({ log });
 *   fm.update({ speed, unit, gear, oil, coolant, soc, page, pages, alert, widget: { ... }, widgetKey, song });
 *   fm.close();
 */
const fs = require('fs'), path = require('path');
const { ClusterRender } = require('./cluster_render_client.js');
const { Canvas } = require('./kit/canvas');

const W = 1920, H = 720;
/* BMW's speed number: the number's right end at NUM_RIGHT, its baseline at BASE, the unit after it. */
const SPEED_RECT = { x: 380, y: 330, w: 340, h: 112 }, NUM_RIGHT = 180, BASE = 100;
const GEAR_RECT = { x: 1436, y: 650, w: 26, h: 56 };
const CORNER_RECT = { x: 8, y: 643, w: 116, h: 66 };
const SOC_RECT = { x: 1816, y: 646, w: 98, h: 66 };
const WIDGET_RECT = { x: 1244, y: 88, w: 536, h: 520 };
/* Now Playing's art and the middle of what is under it; the timeline under the artist. */
const ART = { x: 132, y: 98, side: 176 }, MID = ART.x + ART.side / 2;
const TIMELINE = { x: WIDGET_RECT.x + MID - 180, y: WIDGET_RECT.y + 406, w: 360, h: 52 };
/* Waze over the cluster between BMW's dials, under these layers: a lens from dial to dial (its middle rows, sized
 * a multiple of 4 so it can go packed), its edges faded into BMW's picture over MAP_FEATHER px. */
const MAP_HOST = { x: 240, y: 88, w: 1512, h: 476 }, MAP_SRC = { src_x: 0, src_y: 68, src_w: 1088, src_h: 344 };
const MAP_FEATHER = 96;
/* waze-on-cluster's settings that send a hosted map with less upload (its README, "Experimental"): written into
 * its features.conf when missing, never over a line the owner set; read at its next start. */
const FEATURES = '/var/opt/waze-on-cluster/features.conf', MAP_FEATURES = ['always_packed', 'hosted_vpp_scale'];
function mapFeatures(log, file) {
    file = file || FEATURES;
    try {
        let had = '';
        try { had = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        const missing = MAP_FEATURES.filter((k) => !new RegExp('^\\s*' + k + '\\s*=', 'm').test(had));
        if (!missing.length) return false;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, had + (had && !/\n$/.test(had) ? '\n' : '') + missing.map((k) => k + ' = 1\n').join(''));
        if (log) log.info('fullscreen map: ' + missing.join(', ') + ' on in waze-on-cluster (from its next start)');
        return true;
    } catch (e) { if (log) log.warn('fullscreen map: features.conf: ' + e.message); return false; }
}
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
/* Text with a soft shadow (over the art's backdrop). */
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
            const a = Math.round(peak * (1 - d2) * (1 - d2)), o = (y * cv.w + x) * 4;
            if (a <= cv.d[o + 3]) continue;
            cv.d[o] = rgb[0]; cv.d[o + 1] = rgb[1]; cv.d[o + 2] = rgb[2]; cv.d[o + 3] = a;
        }
    }
}
/* A bar BMW's way: its right end slanted ('/'). */
function slantBar(cv, x0, y, w, h, fill, col) {
    if (fill <= 0) return;
    for (let row = 0; row < h; row++) cv.fillRect(x0, y + row, Math.max(1, Math.min(w, fill) - row), 1, col);
}

/* The speed on a dark tile over BMW's number: the number right-aligned to where BMW's ends, the unit after it. */
function drawSpeed(cv, s) {
    const txt = isNum(s.speed) ? String(Math.round(s.speed)) : '--';
    outlined(cv, txt, NUM_RIGHT, BASE, 100, COL.white, { font: 'num', align: 'right' });
    outlined(cv, s.unit || 'km/h', NUM_RIGHT + 14, BASE - 46, 30, COL.white, { font: 'label' });
}
/* The gear engaged, next to BMW's D. */
function drawGear(cv, g) { if (g) outlined(cv, String(g), 1, 46, 38, COL.white, { font: 'bold' }); }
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

/* The album art blurred over the whole page, darker and fading out to its edges (BMW's own backdrop's way). */
function backdrop(cv, art) {
    const n = 22, s = art.w, small = new Float32Array(n * n * 3), step = s / n;
    for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
            let r = 0, g = 0, b = 0, k = 0;
            for (let sy = Math.floor(y * step); sy < Math.floor((y + 1) * step); sy++) {
                for (let sx = Math.floor(x * step); sx < Math.floor((x + 1) * step); sx++) { const o = (sy * s + sx) * 4; r += art.rgba[o]; g += art.rgba[o + 1]; b += art.rgba[o + 2]; k++; }
            }
            const o = (y * n + x) * 3;
            small[o] = r / k; small[o + 1] = g / k; small[o + 2] = b / k;
        }
    }
    const side = Math.max(cv.w, cv.h), ox = (cv.w - side) / 2, oy = (cv.h - side) / 2;
    for (let y = 0; y < cv.h; y++) {
        for (let x = 0; x < cv.w; x++) {
            const fx = clamp(((x - ox) / side) * n - 0.5, 0, n - 1.001), fy = clamp(((y - oy) / side) * n - 0.5, 0, n - 1.001);
            const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, o = (y * cv.w + x) * 4;
            const ex = (x - cv.w / 2) / (cv.w / 2), ey = (y - cv.h / 2) / (cv.h / 2), r = Math.sqrt(ex * ex + ey * ey);
            const a = 0.92 * (1 - clamp((r - 0.62) / 0.38, 0, 1) ** 2);
            if (a <= 0) continue;
            for (let c = 0; c < 3; c++) {
                const p = (i, j) => small[(j * n + i) * 3 + c];
                const v = (p(x0, y0) * (1 - tx) + p(x0 + 1, y0) * tx) * (1 - ty) + (p(x0, y0 + 1) * (1 - tx) + p(x0 + 1, y0 + 1) * tx) * ty;
                cv.d[o + c] = v * 0.5;
            }
            cv.d[o + 3] = Math.round(255 * a);
        }
    }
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

/* Now Playing: the art over its backdrop, the title and the artist under it (the timeline: drawTimeline). */
function drawMedia(cv, m) {
    const playing = !!(m && (m.title || m.artist));
    if (playing && m.art) {
        backdrop(cv, m.art);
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
    clean(cv, t.text, MID, 338, t.size, COL.white, { font: 'bold', align: 'center' });
    if (m.title && m.artist) { const a = fitLine(cv, m.artist, 388, [31, 28, 25], 'label'); clean(cv, a.text, MID, 382, a.size, '#dde3ec', { font: 'label', align: 'center' }); }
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
        outlined(cv, text, x, y + 34, 28, col || COL.white, { font: 'num', align });
    };
    const now = f.now, moving = now && isNum(now.per100);
    cell('FUEL NOW', !now ? (f.learned ? '--' : 'Open Live Data') : moving ? now.per100.toFixed(1) + ' l/100' : now.lph.toFixed(1) + ' l/h', lx, 168, 'left');
    cell('FUEL RANGE', isNum(p.range) ? Math.round(p.range) + ' km' : '-- km', rx, 168, 'right');
    cell('AVERAGE', f.average && isNum(f.average.value) ? f.average.value.toFixed(1) + ' ' + f.average.unit.replace('100km', '100') : '--', lx, 254, 'left');
    cell('GEARBOX', deg(p.gearbox), rx, 254, 'right', isNum(p.gearbox) && p.gearbox >= GEARBOX_HOT ? COL.amber : COL.white);
    cell('DRIVE TIME', p.drive || '--', lx, 340, 'left');
    if (p.hybrid) cell('EV RANGE', isNum(p.evRange) ? Math.round(p.evRange) + ' km' : '-- km', rx, 340, 'right', COL.cyan);
}

/* Power & torque: two bars filling from the bottom up to the value, the most this drive marked, the value under each. */
function drawPower(cv, p) {
    const mx = 194, top = 160, bottom = 384, bw = 64;
    outlined(cv, 'POWER & TORQUE', mx, 122, 17, COL.grey, { font: 'bold', align: 'center' });
    cv.fillRect(48, 134, 292, 2, COL.divider);
    [[mx - 80, 'POWER', p.power, p.powerUnit || 'kW', p.powerMax, p.powerPeak, [69, 214, 255, 255]],
        [mx + 80, 'TORQUE', p.torque, p.torqueUnit || 'Nm', p.torqueMax, p.torquePeak, [179, 92, 255, 255]]].forEach(([cx, label, v, unit, max, peak, col]) => {
        const x = cx - bw / 2, h = bottom - top;
        cv.roundRect(x, top, bw, h, 8, COL.track);
        if (isNum(v) && v > 0 && max > 0) {
            const fh = Math.max(8, Math.round(h * clamp(v / max, 0, 1)));
            cv.roundRect(x, bottom - fh, bw, fh, 8, v / max > 0.85 ? [239, 68, 68, 255] : col);
        }
        if (isNum(peak) && peak > 0 && max > 0) cv.fillRect(x - 6, bottom - Math.round(h * clamp(peak / max, 0, 1)) - 1, bw + 12, 3, COL.white);
        outlined(cv, isNum(v) ? String(Math.round(v)) : '--', cx, bottom + 40, 32, COL.white, { font: 'num', align: 'center' });
        outlined(cv, label + ' ' + unit, cx, bottom + 64, 15, COL.tag, { font: 'bold', align: 'center' });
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
        if (o.features !== null) mapFeatures(this.log, o.features);
        this.cr = o.cr || new ClusterRender(o.app || 'robertn_waze_cluster_full');
        this.layers = {};
        this.want = null;
        this.connected = false;
        this.at = {};
        this.wait = {};
        // after a reconnect the client sends every layer again itself
        this.cr.on('ready', () => this._draw());
        // the gear layer's states, for a gear that does not stay
        this.cr.on('layer', (ref, state) => { if (this.layers.gear && this.layers.gear.ref === ref && this.log) this.log.info('fullscreen map: gear layer ' + state); });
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

    _drop(name) { if (this.layers[name]) { this.cr.drop(this.layers[name].ref); delete this.layers[name]; } }

    _draw() {
        const w = this.want;
        if (!w || !this.connected) return;
        if (!this.hosted) {
            this.hosted = true;
            this.cr.host('panel', Object.assign({ target: 'map', feather: MAP_FEATHER }, MAP_HOST, MAP_SRC));
        }
        this._paced('speed', SPEED_HZ, SPEED_RECT, JSON.stringify([isNum(w.speed) ? Math.round(w.speed) : null, w.unit]), '', (cv) => drawSpeed(cv, w));
        if (w.gear) this._layer('gear', GEAR_RECT, String(w.gear), (cv) => drawGear(cv, w.gear));
        else this._drop('gear');
        const r = (v) => (isNum(v) ? Math.round(v) : null);
        if (isNum(w.oil) || isNum(w.coolant)) this._layer('corner', CORNER_RECT, JSON.stringify([r(w.oil), r(w.coolant)]), (cv) => drawCorner(cv, w));
        else this._drop('corner');
        if (isNum(w.soc)) this._layer('soc', SOC_RECT, String(Math.round(w.soc)), (cv) => drawSoc(cv, w.soc));
        else this._drop('soc');
        const page = w.alert ? 'alert' : w.page;
        if (page) this._paced('widget', WIDGET_HZ, WIDGET_RECT, JSON.stringify([page, w.widgetKey, w.alert]), page,
            (cv) => drawWidget(cv, w.page, w.widget, w.alert));
        else this._drop('widget');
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

module.exports = { FullMap, WIDGETS, W, H, MAP_HOST, MAP_SRC, MAP_FEATHER, mapFeatures, SPEED_RECT, GEAR_RECT, CORNER_RECT, SOC_RECT, WIDGET_RECT, TIMELINE, drawSpeed, drawGear,
    drawCorner, drawSoc, drawWidget, drawTimeline, drawMedia, drawTyres, drawTrip, drawPower };
