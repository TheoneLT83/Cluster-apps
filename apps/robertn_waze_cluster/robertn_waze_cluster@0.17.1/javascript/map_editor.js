'use strict';
/* The Map editor page (Developer options, Map editor page): the fullscreen map's edge and cut-outs moved on the head
 * unit's screen, live on the cluster: the edge by its settings (fullEdgeAll ... fullEdgeCornerRight, the step each),
 * the cut-outs 1 to BITES by setting fullBites (full_map.js cleanBites; unset, its defaults): chosen by number or by a
 * tap on the cluster drawn at EDIT_K of its size, moved there by a tap, nudged, sized, added and removed. Under the
 * cluster, the lines to send for new defaults (full_map.js edgeCode, bitesCode). Draw: a finger draws lines on the
 * cluster (setting fullSketch, made round as full_map.js roundLine), shown over the fullscreen map with Show on cluster
 * (setting fullSketchShow), each written to the log to send in. */
const G = require('./kit/gauges'), K = require('./kit/look');
const { t } = require('./i18n.js');
const { mapGeom, offBites, defaultBites, mapFade, cleanBites, roundLine, BITES } = require('./full_map.js');

/* The edge's rows: the setting, its words, its step (px). */
const EDGE_ROWS = [['fullEdgeAll', 'All', 4], ['fullEdgeLeft', 'Left', 4], ['fullEdgeRight', 'Right', 4], ['fullEdgeTop', 'Top', 4],
    ['fullEdgeBottom', 'Bottom', 4], ['fullEdgeCornerLeft', 'Corner left', 20], ['fullEdgeCornerRight', 'Corner right', 20]];
/* The map's edge moved (Developer options, Map edge; the Map editor page): full_map.js mapGeom's adj. */
const edgeOf = (settings) => ({ all: settings.get('fullEdgeAll'), l: settings.get('fullEdgeLeft'), r: settings.get('fullEdgeRight'), t: settings.get('fullEdgeTop'),
    b: settings.get('fullEdgeBottom'), cl: settings.get('fullEdgeCornerLeft'), cr: settings.get('fullEdgeCornerRight') });
/* The settings the map's shape follows: { cuts, edge, bites, m } (full_map.js mapGeom's); an M car's cut-outs have a
 * setting of their own (fullBitesM), as they lie elsewhere. */
const bitesKey = (settings) => (settings.get('mLook') === true ? 'fullBitesM' : 'fullBites');
const shapeOf = (settings) => ({ cuts: { limit: settings.get('fullSigns') !== false, edrive: settings.get('fullEdrive') !== false }, edge: edgeOf(settings),
    bites: settings.get(bitesKey(settings)), m: settings.get('mLook') === true });
const EDIT_K = 0.5, EDIT_X = 44, EDIT_Y = 96, EDIT_STEPS = [2, 10, 40];
/* Draw's place among the choices (after the cut-outs); a line's points at least DRAW_GAP panel px apart, at most
 * DRAW_POINTS of them, at most DRAW_LINES lines kept (the oldest go). */
const DRAW = BITES + 1, DRAW_GAP = 8, DRAW_POINTS = 300, DRAW_LINES = 30;
/* The lines drawn (setting fullSketch) made safe: a list of flat [x0, y0, ...] in panel px, two points at least. */
function sketchOf(v) {
    if (!Array.isArray(v)) return [];
    return v.filter((l) => Array.isArray(l) && l.length >= 4 && l.every((n) => typeof n === 'number' && isFinite(n)))
        .slice(-DRAW_LINES).map((l) => l.slice(0, 2 * DRAW_POINTS - (l.length % 2)));
}
/* What the fullscreen map shows of them: { sketch, sketchKey } (full_map.js FullMap.update), none unless Show on cluster. */
function sketchShown(settings) {
    const sketch = settings.get('fullSketchShow') === true ? sketchOf(settings.get('fullSketch')) : [];
    const last = sketch[sketch.length - 1];
    return { sketch, sketchKey: sketch.length + ':' + sketch.reduce((a, l) => a + l.length, 0) + ':' + (last ? last.slice(0, 4).join(',') : '') };
}

/* opts: { settings, changed (the page drawn again), look (look.js), log }; ed.sel 0
 * the edge, 1 to BITES that cut-out, DRAW drawing; ed.step the cut-outs' step (px); ed.line the line being drawn. */
function MapEditor(opts) {
    const { settings, changed, look: L, log } = opts;
    const small = (cv, th, s, x, y, w, color) => L.words(cv, s, x, y, 23, w, color, null, 15);
    const ed = { sel: 0, step: 10, line: null };
    const bitesNow = () => cleanBites(settings.get(bitesKey(settings))) || defaultBites(settings.get('mLook') === true).map((b) => b && Object.assign({}, b));
    const setBites = (list) => { settings.set(bitesKey(settings), list); };
    const edgeStep = (key, d) => {
        const s = settings.item(key), steps = (s && s.steps) || [0], v = typeof settings.get(key) === 'number' ? settings.get(key) : 0;
        settings.set(key, Math.max(steps[0], Math.min(steps[steps.length - 1], v + d)));
    };
    const biteEdit = (fn) => { const list = bitesNow(), b = list[ed.sel - 1]; if (!b) return; fn(b); setBites(cleanBites(list)); };
    // the map's cells for a shape, kept until it changes: runs of 16 px cells of one shade, [x, y, w, colour]
    let cells = { key: null, list: [] };
    function cellsOf(g) {
        if (cells.key === g.key) return cells.list;
        const list = [];
        for (let py = 0; py < 720; py += 16) for (let px = 0; px < 1920; px += 16) {
            const a = Math.round(mapFade(px + 8, py + 8, g) * 8) / 8, last = list[list.length - 1];
            if (!a) continue;
            const c = G.withAlpha('#2a7dff', 0.15 + 0.55 * a);
            if (last && last[1] === py && last[0] + last[2] === px && last[3] === c) last[2] += 16;
            else list.push([px, py, 16, c]);
        }
        cells = { key: g.key, list };
        return list;
    }
    function draw(cv, th) {
        const S = th.sel || th.accent, now = shapeOf(settings), g = mapGeom(now.cuts, now.edge, now.bites, now.m), hidden = offBites(now.cuts), k = EDIT_K;
        L.enter('map-editor');
        L.title(cv, th, 30, 40, 800, 52, t('Map editor'));
        // the cluster: the map where it shows (16 px cells), the dials' grid every 120 px, the map's rect, the cut-outs
        const X = (px) => EDIT_X + px * k, Y = (py) => EDIT_Y + py * k;
        cv.fillRect(X(0), Y(0), 1920 * k, 720 * k, '#000000');
        cellsOf(g).forEach((c) => cv.fillRect(X(c[0]), Y(c[1]), c[2] * k, 16 * k, c[3]));
        for (let px = 120; px < 1920; px += 120) cv.fillRect(X(px), Y(0), 1, 720 * k, '#ffffff22');
        for (let py = 120; py < 720; py += 120) cv.fillRect(X(0), Y(py), 1920 * k, 1, '#ffffff22');
        cv.strokeRoundRect(X(g.host.x), Y(g.host.y), g.host.w * k, g.host.h * k, 2, ed.sel === 0 ? 3 : 1, ed.sel === 0 ? S : '#60ffff');
        g.cutouts.forEach((b, i) => {
            if (!b) return;
            // drawn as far as the cluster's bottom; those switched off (fullSigns, fullEdrive) faint
            const on = ed.sel === i + 1, bh = Math.min(b.h, 720 - b.y), off = hidden.indexOf(i) >= 0;
            if (on) cv.fillRect(X(b.x), Y(b.y), b.w * k, bh * k, G.withAlpha(S, 0.3));
            cv.strokeRoundRect(X(b.x), Y(b.y), b.w * k, bh * k, 2, on ? 3 : 1, on ? S : G.withAlpha('#ff8a00', off ? 0.4 : 1));
            cv.text(String(i + 1), X(b.x) + 6, Y(b.y) + 20, 18, on ? th.text : '#ff8a00', { font: 'label' });
        });
        // the lines drawn (dim while not shown on the cluster), the one being drawn
        const shown = settings.get('fullSketchShow') === true;
        sketchOf(settings.get('fullSketch')).concat(ed.line && ed.line.length >= 4 ? [ed.line] : []).forEach((l) => {
            const p = roundLine(l).map(([x, y]) => [X(x), Y(y)]);
            cv.polyline(p, 4, shown || l === ed.line ? '#ffe600' : '#ffe60099');
        });
        small(cv, th, g.code, 48, 484, 960, '#60ffff');
        small(cv, th, g.cuts, 48, 508, 960, '#ff8a00');

        L.title(cv, th, 1054, 40, 510, 52, ed.sel === DRAW ? t('Draw') : ed.sel ? t('Cut-out') + ' ' + ed.sel : t('Map edge'));
        // Draw by the editor's title, on or off; the edge and the cut-outs chosen beside it
        L.button(cv, th, 856, 42, 148, 46, t('Draw'), () => { ed.sel = ed.sel === DRAW ? 0 : DRAW; changed(); }, { red: ed.sel === DRAW, key: 'ed-draw' });
        L.sides(cv, th, 1068, 96, 484, 44, [t('Edge')].concat(Array.from({ length: BITES }, (_, i) => String(i + 1))).map((label, i) => [i, label]),
            ed.sel === DRAW ? null : ed.sel, (i) => { ed.sel = i; changed(); }, 'ed-sel', 23);
        const row = (label, value, y, minus, plus, key) => {
            small(cv, th, label, 1068, y + 28, 180, th.text);
            small(cv, th, value, 1256, y + 28, 110, K.SOFT);
            L.button(cv, th, 1376, y, 82, 39, '-', minus, { key: key + '-', glyph: 'minus' });
            L.button(cv, th, 1470, y, 82, 39, '+', plus, { key: key + '+', glyph: 'plus' });
        };
        const reset = () => L.button(cv, th, 1400, 460, 152, 40, t('Reset all'), () => {
            EDGE_ROWS.forEach(([key]) => settings.set(key, 0));
            settings.set(bitesKey(settings), null);
        }, { key: 'ed-reset', confirm: true });
        if (ed.sel === DRAW) {
            const lines = sketchOf(settings.get('fullSketch'));
            small(cv, th, t('Draw on the cluster with a finger'), 1068, 186, 484, K.SOFT);
            small(cv, th, t('Lines') + ': ' + lines.length, 1068, 222, 300, th.text);
            L.button(cv, th, 1068, 250, 484, 48, shown ? t('Shown on cluster') : t('Show on cluster'),
                () => settings.set('fullSketchShow', !shown), { red: shown, key: 'ed-show' });
            L.button(cv, th, 1068, 312, 236, 44, t('Undo'), () => settings.set('fullSketch', lines.slice(0, -1)), { key: 'ed-undo', busy: !lines.length });
            L.button(cv, th, 1316, 312, 236, 44, t('Clear'), () => settings.set('fullSketch', []), { key: 'ed-clear', confirm: true, busy: !lines.length });
            return;
        }
        if (!ed.sel) {
            EDGE_ROWS.forEach(([key, label, step], i) => {
                const v = typeof settings.get(key) === 'number' ? settings.get(key) : 0;
                row(t(label), (v > 0 ? '+' : '') + v + ' px', 152 + i * 43, () => edgeStep(key, -step), () => edgeStep(key, step), 'ed-' + key);
            });
            reset();
            return;
        }
        const b = bitesNow()[ed.sel - 1];
        if (!b) {
            small(cv, th, t('Not used'), 1068, 186, 300, K.SOFT);
            L.button(cv, th, 1068, 206, 160, 44, t('Add'), () => {
                const list = bitesNow(), own = defaultBites(settings.get('mLook') === true)[ed.sel - 1];
                list[ed.sel - 1] = own ? Object.assign({}, own) : { x: 900, y: 520, w: 120, h: 60, r: 10 };
                setBites(list);
            }, { red: true, key: 'ed-add' });
            reset();
            return;
        }
        const st = ed.step;
        [['left', -st, 0], ['up', 0, -st], ['down', 0, st], ['right', st, 0]].forEach(([dir, dx, dy], i) =>
            L.button(cv, th, 1068 + i * 122, 152, 112, 40, ({ left: '<', up: '^', down: 'v', right: '>' })[dir],
                () => biteEdit((c) => { c.x += dx; c.y += dy; }), { glyph: dir, key: 'ed-' + dir }));
        [['X', 'x'], ['Y', 'y'], [t('Width'), 'w'], [t('Height'), 'h'], [t('Corner'), 'r']].forEach(([label, f], i) =>
            row(label, b[f] + ' px', 202 + i * 43, () => biteEdit((c) => { c[f] -= st; }), () => biteEdit((c) => { c[f] += st; }), 'ed-' + f));
        L.sides(cv, th, 1068, 418, 300, 38, EDIT_STEPS.map((v) => [v, v + ' px']), st, (v) => { ed.step = v; changed(); }, 'ed-step', 21);
        L.button(cv, th, 1068, 460, 152, 40, t('Remove'), () => {
            const list = bitesNow();
            list[ed.sel - 1] = null;
            setBites(list);
        }, { key: 'ed-remove', confirm: true });
        reset();
    }
    /* A tap on the Map editor's cluster: on a cut-out, that one chosen; elsewhere, the chosen cut-out's middle moved there. */
    function tap(x, y) {
        if (ed.sel === DRAW) return;
        const px = Math.round((x - EDIT_X) / EDIT_K), py = Math.round((y - EDIT_Y) / EDIT_K);
        if (px < 0 || py < 0 || px >= 1920 || py >= 720) return;
        const list = bitesNow(), hit = list.findIndex((b) => b && px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h);
        if (hit >= 0 && hit !== ed.sel - 1) { ed.sel = hit + 1; changed(); return; }
        if (hit < 0 && ed.sel) biteEdit((c) => { c.x = px - Math.round(c.w / 2); c.y = py - Math.round(c.h / 2); });
    }
    /* A finger on the page (phase 1 down, 2 moved, 3 up; app drawing px) while Draw is chosen: a line drawn on the
     * cluster, saved and logged when the finger goes up. True when the move is the editor's (no tap, no scroll then). */
    function drag(phase, x, y) {
        const px = Math.round((x - EDIT_X) / EDIT_K), py = Math.round((y - EDIT_Y) / EDIT_K);
        const on = px >= 0 && py >= 0 && px < 1920 && py < 720;
        if (phase === 1) {
            if (ed.sel !== DRAW || !on) return false;
            ed.line = [px, py];
            return true;
        }
        if (!ed.line) return false;
        const l = ed.line, dx = px - l[l.length - 2], dy = py - l[l.length - 1];
        if (on && l.length < 2 * DRAW_POINTS && (phase === 3 || dx * dx + dy * dy >= DRAW_GAP * DRAW_GAP) && (dx || dy)) {
            l.push(px, py);
            changed();
        }
        if (phase === 3) {
            ed.line = null;
            if (l.length >= 4) {
                const lines = sketchOf(settings.get('fullSketch')).concat([l]).slice(-DRAW_LINES);
                settings.set('fullSketch', lines);
                const pts = [];
                for (let i = 0; i < l.length; i += 2) pts.push(l[i] + ',' + l[i + 1]);
                if (log) log.info('map editor: line ' + lines.length + ': ' + pts.join(' '));
            } else changed();
        }
        return true;
    }
    return { draw, tap, drag, ed };
}

module.exports = { shapeOf, MapEditor, edgeOf, sketchOf, sketchShown, EDGE_ROWS, EDIT_K, EDIT_X, EDIT_Y, DRAW };
