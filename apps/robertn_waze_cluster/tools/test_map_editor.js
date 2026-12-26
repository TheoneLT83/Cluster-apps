// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The Map editor page (app/map_editor.js) offline: the edge's settings stepped within their range, a cut-out chosen by
 * a tap on it and moved by a tap beside it, nudged, removed and added back, everything reset; drawn without error.
 *
 *   node apps/robertn_waze_cluster/tools/test_map_editor.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HERE = path.join(__dirname, '..');
const REPO = path.join(HERE, '..', '..');
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-editor-'));
fs.cpSync(path.join(REPO, 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
['full_map.js', 'm_look.js', 'm_logo.js', 'map_editor.js', 'cpu_report.js', 'cluster_panel.js', 'fuel_use.js', 'cover_art.js', 'jpeg_decoder.js', 'now_playing.js']
    .forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.copyFileSync(path.join(REPO, 'native', 'cluster-render', 'js', 'cluster_render_client.js'), path.join(STAGE, 'cluster_render_client.js'));
['i18n.js', 'locales.js'].forEach((f) => fs.copyFileSync(path.join(HERE, 'src', f), path.join(STAGE, f)));
const F = require(path.join(STAGE, 'full_map.js'));
const { MapEditor, sketchShown, sketchOf, EDIT_K, EDIT_X, EDIT_Y, DRAW } = require(path.join(STAGE, 'map_editor.js'));
const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
const themes = require(path.join(STAGE, 'kit', 'themes'));
// a panel's box: the GPU renderer's (kit/gauges.js keeps it as a recorded layer, not drawn on a plain canvas)
require(path.join(STAGE, 'kit', 'gauges')).panel = (cv, t, x, y) => y + 52;

let checks = 0;
const eq = (a, b, msg) => { checks++; assert.deepStrictEqual(a, b, msg); };

const schema = JSON.parse(fs.readFileSync(path.join(HERE, 'app', 'app.json'), 'utf8')).settings;
const vals = {};
schema.forEach((s) => { vals[s.key] = s.default; });
let changes = 0;
const settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; changes++; }, item: (k) => schema.find((s) => s.key === k) };
const small = () => {};
const logged = [];
const ed = MapEditor({ settings, changed: () => { changes++; }, small, log: { info: (m) => logged.push(m) } });
// a press of target key on the page as drawn now
const press = (key) => {
    const cv = new Canvas(1600, 520), targets = [];
    cv.own = true;
    cv.target = (x, y, w, h, run, k) => targets.push({ k, run });
    ed.draw(cv, themes.theme());
    const tg = targets.find((x) => x.k === key);
    assert(tg, 'a target ' + key + ' among ' + targets.map((x) => x.k).join(' '));
    tg.run();
};
// a tap at panel px (x, y) on the page's cluster
const tapAt = (x, y) => ed.tap(EDIT_X + x * EDIT_K, EDIT_Y + y * EDIT_K);

// the edge: stepped, at most its setting's last step
press('ed-fullEdgeLeft+');
eq(vals.fullEdgeLeft, 4, 'the left edge 4 px out');
for (let i = 0; i < 40; i++) press('ed-fullEdgeLeft+');
eq(vals.fullEdgeLeft, 80, 'the left edge at most its last step');
press('ed-fullEdgeCornerRight-');
eq(vals.fullEdgeCornerRight, -20, 'the right corner 20 px flatter');

// a cut-out: chosen by a tap on it, moved by a tap beside it (its middle there)
tapAt(1700, 310);
eq(ed.ed.sel, 4, 'a tap on cut-out 4 chooses it');
eq(vals.fullBites, undefined, 'choosing saves nothing');
tapAt(1000, 400);
eq(vals.fullBites[3], { x: 900, y: 381, w: 200, h: 38, r: 34 }, 'a tap beside it: its middle there');
eq(vals.fullBites[0], F.DEFAULT_BITES[0], 'the others as they were');
ed.ed.step = 10;
press('ed-right');
press('ed-w+');
eq([vals.fullBites[3].x, vals.fullBites[3].w], [910, 210], 'nudged right, wider');
press('ed-remove');
press('ed-remove');
eq(vals.fullBites[3], null, 'removed (confirmed)');
press('ed-add');
eq(vals.fullBites[3], F.DEFAULT_BITES[3], 'added back where it was by default');
ed.ed.sel = 6;
press('ed-add');
eq(vals.fullBites[5], { x: 900, y: 520, w: 120, h: 60, r: 10 }, 'a new one in the middle');
press('ed-reset');
press('ed-reset');
eq([vals.fullBites, vals.fullEdgeLeft, vals.fullEdgeCornerRight], [null, 0, 0], 'everything reset');
eq(F.mapGeom(true, null, vals.fullBites).cuts, F.mapGeom(true, null).cuts, 'reset: the default cut-outs');

// Draw: a finger's line on the cluster, saved and logged when it goes up; not while another choice is on
const dragAt = (phase, x, y) => ed.drag(phase, EDIT_X + x * EDIT_K, EDIT_Y + y * EDIT_K);
ed.ed.sel = 0;
eq(dragAt(1, 400, 300), false, 'no line while the edge is chosen');
ed.ed.sel = DRAW;
eq(dragAt(1, 400, 300), true, 'Draw: the finger is the editor\'s');
dragAt(2, 402, 300);
[[420, 310], [460, 340], [500, 400]].forEach(([x, y]) => dragAt(2, x, y));
dragAt(3, 520, 430);
eq(vals.fullSketch, [[400, 300, 420, 310, 460, 340, 500, 400, 520, 430]], 'the line saved, points at least 8 px apart');
eq(logged[logged.length - 1], 'map editor: line 1: 400,300 420,310 460,340 500,400 520,430', 'and logged');
eq(dragAt(1, 3000, 300), false, 'off the cluster: not the editor\'s');
dragAt(1, 600, 200); dragAt(3, 601, 200);
eq(vals.fullSketch.length, 2, 'a short line too');
ed.tap(EDIT_X + 1700 * EDIT_K, EDIT_Y + 310 * EDIT_K);
eq(ed.ed.sel, DRAW, 'a tap while drawing chooses no cut-out');
eq(sketchShown(settings).sketch, [], 'not on the cluster until shown');
press('ed-show');
eq(sketchShown(settings).sketch, vals.fullSketch, 'Show on cluster');
press('ed-undo');
eq(vals.fullSketch.length, 1, 'Undo: the last line gone');
eq(sketchOf([[1, 2], [1, 2, 3, 4], 'x', [1, 2, NaN, 4]]), [[1, 2, 3, 4]], 'bad saved lines left out');
// made round, its ends kept; drawn over the cluster
const round = F.roundLine([0, 0, 100, 0, 100, 100]);
eq([round[0], round[round.length - 1], round.length > 3], [[0, 0], [100, 100], true], 'a line made round, its ends kept');
const cv = new Canvas(F.GRID_RECT.iw, F.GRID_RECT.ih);
F.drawSketch(cv, [[400, 300, 600, 300]]);
eq(cv.d[(150 * cv.w + 250) * 4 + 3] > 0, true, 'drawn at half size over the cluster');

console.log('map editor: ' + checks + ' checks passed');
