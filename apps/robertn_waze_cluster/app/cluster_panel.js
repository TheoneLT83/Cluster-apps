// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * cluster_panel - the info bar in the middle of the cluster, a little low: up to four live values in a dark
 * see-through pill, drawn as an image layer of the cluster renderer (target `map`, 1088 x 480, over the Waze map).
 *
 *   items: [{ kind: 'power', kw, limits }, { kind: 'value', label: 'OIL', text: '92°', cold: true },
 *           { kind: 'tyres', bar: { FL, FR, RL, RR }, low: ['RL'] }, ...]
 *   or a low tyre's warning alone: [{ kind: 'tyrewarn', label: 'Low tyre pressure', wheels: [['RL', 2.4], ...] }]
 *   panelSize(items) -> { w, h }        drawPanel(cv, x, y, items)       panelRect(items) -> where on the target
 *
 * Each item a cell, thin dividers between them: a value large and thin over its label in small capitals, a unit (%,
 * kW) smaller beside the value. The power: its kW (amber from AMBER_KW, green while recuperating) over a dashed bar
 * from zero (a quarter along: using lights the dashes to the right, blue then purple, up to the battery's limit
 * (it.limits.out, else MAX_OUT); recuperating to the left in green up to its limit (it.limits.in, else MAX_IN)). A value
 * shown cold (oil or coolant under COLD_C) is blue, a warning one (warn) red. The tyres: four pressures in bar as the
 * car has them (front over rear), a low one red. A low tyre's warning: one line, "Low tyre pressure: RL: 2.4 BAR",
 * each low wheel's pressure in red.
 */
const { Canvas, withAlpha } = require('./kit/canvas');

const TARGET = { w: 1088, h: 480 };
const H = 96, PAD = 12, POWER_W = 200, VALUE_W = 92, TYRES_W = 124;
const PILL = [10, 12, 18, 190], EDGE = [255, 255, 255, 30], DIVIDER = [255, 255, 255, 34];
const WHITE = '#f2f5f8', YELLOW = '#ffd21f', LABEL = '#8d96a8';
const RED = '#ff4d4d', BLUE = '#2f86ff', PURPLE = '#b35cff', GREEN = '#2fd27a', AMBER = '#ffb020', COLD = '#5ab8ff', TRACK = '#22262e';
const AMBER_KW = 60, MAX_OUT_DEFAULT = 100, MAX_IN_DEFAULT = 60;
const COLD_C = 70;
/* The values thin (Inter Light), their labels small letter-spaced capitals (Inter SemiBold): fonts/woc-panel*.json. */
const NUM_FONT = { font: 'woc-panel', literal: true }, UNIT_FONT = NUM_FONT, CAPS_FONT = { font: 'woc-panel-caps', spacing: 1.5, literal: true };
const VALUE_SIZE = 36, UNIT_K = 0.5, LABEL_SIZE = 12;
/* Where it sits: centred, its bottom this far over the map's bottom edge. */
const BOTTOM_GAP = 16;          // clear of the cluster's dimmed edge under the map, low (the owner's photo, 2026-12-01)

const isNum = (v) => typeof v === 'number' && isFinite(v);

/* A low tyre's warning as coloured parts of one line: "<label>: RL: 2.4 BAR, RR: 2.3 BAR" (the label yellow, the wheels white, the pressures red). */
function warnParts(it, yellow, white, red) {
    const out = [[it.label + ': ', yellow]];
    (it.wheels || []).forEach(([w, bar], i) => { out.push([(i ? ', ' : '') + w + ': ', white], [(isNum(bar) ? bar.toFixed(1) : '--') + ' BAR', red]); });
    return out;
}
const partsWidth = (cv, parts, size) => parts.reduce((a, p) => a + cv.textWidth(p[0], size, { font: 'bold' }), 0);
/* the parts on one line from x, baseline y */
function drawParts(cv, parts, x, y, size) {
    parts.forEach(([s, c]) => { cv.text(s, x, y, size, c, { font: 'bold' }); x += cv.textWidth(s, size, { font: 'bold' }); });
}
const WARN_SIZE = 30;
let measure = null;
const warnW = (it) => partsWidth(measure || (measure = new Canvas(1, 1)), warnParts(it, YELLOW, WHITE, RED), WARN_SIZE) + 40;

function panelSize(items) {
    const w = items.reduce((a, it) => a + (it.kind === 'power' ? POWER_W : it.kind === 'tyres' ? TYRES_W : it.kind === 'tyrewarn' ? warnW(it) : VALUE_W), 0);
    return { w: w + 24, h: H - 2 * PAD };
}

function panelRect(items) {
    const s = panelSize(items);
    return { x: Math.round((TARGET.w - s.w) / 2), y: TARGET.h - s.h - BOTTOM_GAP, w: s.w, h: s.h };
}

/* The power's bar, from zero a quarter along: SEGS dashes, those from zero to the power lit, out to the right (blue,
 * purple past half the limit), in to the left (green), each up to the battery's limit (lim: { out, in } kW, else
 * MAX_OUT / MAX_IN); a white tick at zero. */
const SEGS = 10, SEG_GAP = 4;
function drawBar(cv, x, y, w, h, kw, lim) {
    const MAX_OUT = (lim && lim.out) || MAX_OUT_DEFAULT, MAX_IN = (lim && lim.in) || MAX_IN_DEFAULT;
    const segW = (w - SEG_GAP * (SEGS - 1)) / SEGS, zeroSeg = Math.round(SEGS / 4);
    const out = isNum(kw) && kw > 0 ? Math.max(1, Math.round(Math.min(1, kw / MAX_OUT) * (SEGS - zeroSeg))) : 0;
    const back = isNum(kw) && kw < 0 ? Math.max(1, Math.round(Math.min(1, -kw / MAX_IN) * zeroSeg)) : 0;
    for (let i = 0; i < SEGS; i++) {
        const sx = x + i * (segW + SEG_GAP);
        const k = i - zeroSeg;
        const c = k >= 0 && k < out ? ((k + 1) / (SEGS - zeroSeg) > 0.5 ? PURPLE : BLUE) : k < 0 && -k <= back ? GREEN : TRACK;
        cv.roundRect(sx, y, segW, h, h / 2, c);
    }
    const zero = Math.round(x + zeroSeg * (segW + SEG_GAP) - SEG_GAP / 2);
    cv.fillRect(zero - 1, y - 4, 2, h + 8, WHITE);
}

/* A value and its unit (a trailing % or kW) smaller and dimmer, centred on cx, baseline y, shrunk to fit w. */
function drawValue(cv, cx, y, w, num, unit, col) {
    let size = VALUE_SIZE;
    const width = (sz) => cv.textWidth(num, sz, NUM_FONT) + (unit ? 2 + cv.textWidth(unit, sz * UNIT_K, UNIT_FONT) : 0);
    while (size > 22 && width(size) > w) size -= 2;
    let x = cx - width(size) / 2;
    x += cv.text(num, x, y, size, col, NUM_FONT);
    if (unit) cv.text(unit, x + 2, y, size * UNIT_K, LABEL, UNIT_FONT);
}
/* the small label under a value, letter-spaced, shrunk to fit w */
function drawLabel(cv, cx, y, w, label) {
    let size = LABEL_SIZE;
    while (size > 9 && cv.textWidth(label, size, CAPS_FONT) > w) size -= 1;
    cv.text(label, cx, y, size, LABEL, Object.assign({ align: 'center' }, CAPS_FONT));
}
const splitUnit = (text) => { const m = /^(.*?)%$/.exec(text); return m ? [m[1], '%'] : [text, '']; };

function drawPanel(cv, x, y, items) {
    const s = panelSize(items);
    cv.roundRect(x, y, s.w, s.h, s.h / 2, PILL);
    cv.strokeRoundRect(x, y, s.w, s.h, s.h / 2, 1, EDGE);
    let cx = x + 12;
    const mid = y + s.h / 2, valueY = y + 40, labelY = y + 59;
    items.forEach((it, i) => {
        if (i) cv.fillRect(cx, y + 14, 1, s.h - 28, DIVIDER);
        if (it.kind === 'power') {
            const kw = it.kw, has = isNum(kw);
            const text = has ? (Math.abs(kw) < 10 ? kw.toFixed(1) : String(Math.round(kw))) : '--';
            const col = !has ? LABEL : kw < 0 ? GREEN : kw >= AMBER_KW ? AMBER : WHITE;
            drawValue(cv, cx + POWER_W / 2, valueY, POWER_W - 24, text, 'kW', col);
            drawBar(cv, cx + 24, labelY - 7, POWER_W - 48, 6, kw, it.limits);
            cx += POWER_W;
        } else if (it.kind === 'tyres') {
            const b = it.bar || {}, low = it.low || [];
            [['FL', 0, 0], ['FR', 1, 0], ['RL', 0, 1], ['RR', 1, 1]].forEach(([w, c, r]) => {
                const v = b[w], has = isNum(v);
                cv.text(has ? v.toFixed(1) : '--', cx + 32 + c * 60, mid - 6 + r * 30, 26, !has ? LABEL : low.indexOf(w) >= 0 ? RED : WHITE, Object.assign({ align: 'center' }, NUM_FONT));
            });
            cx += TYRES_W;
        } else if (it.kind === 'tyrewarn') {
            drawParts(cv, warnParts(it, YELLOW, WHITE, RED), cx + 20, mid + WARN_SIZE * 0.36, WARN_SIZE);
            cx += warnW(it);
        } else {
            const [num, unit] = splitUnit(it.text);
            drawValue(cv, cx + VALUE_W / 2, valueY, VALUE_W - 10, num, unit, it.warn ? RED : it.cold ? COLD : it.text === '--' ? LABEL : WHITE);
            drawLabel(cv, cx + VALUE_W / 2, labelY, VALUE_W - 8, it.label);
            cx += VALUE_W;
        }
    });
    return s;
}

module.exports = { RED, WHITE, YELLOW, warnParts, partsWidth, drawParts, drawPanel, panelSize, panelRect, drawBar, TARGET, COLD_C, AMBER_KW, MAX_OUT: MAX_OUT_DEFAULT, MAX_IN: MAX_IN_DEFAULT, BLUE, GREEN, AMBER, PURPLE, withAlpha };
