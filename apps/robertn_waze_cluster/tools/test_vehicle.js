// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* vehicle_kind.js: petrol/diesel, plug-in hybrid and electric told apart, saved, and what fits each; full_map.js: no
 * layer over BMW's gear window. */
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { VehicleKind, modeEvidence, fits } = require('../app/vehicle_kind.js');

const log = { info() {}, warn() {} };
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vk-'));

ok(modeEvidence(17) === 'electric' && modeEvidence(4) === 'ice' && modeEvidence(0) === null && modeEvidence('PHEV_HYBRID') === 'electric', 'modes');

// a plug-in hybrid: its own driving mode and the engine
{ const d = dir(), v = new VehicleKind({ log, dataDir: d });
  ok(v.kind() === null, 'not known at first');
  v.mode(17); v.see({ rpm: 1500, speed: 30 });
  ok(v.kind() === 'phev', 'hybrid mode and the engine: phev');
  ok(new VehicleKind({ log, dataDir: d }).kind() === 'phev', 'saved'); }

// petrol: a petrol mode and the engine, at once
{ const v = new VehicleKind({ log, dataDir: dir() });
  v.mode(4); v.see({ rpm: 800, oil: 80 });
  ok(v.kind() === 'ice', 'comfort mode and the engine: ice');
  v.see({ hvSoc: 50 });
  ok(v.kind() === 'phev', 'battery data later: phev'); }

// petrol with no mode sent: after ICE_MS of driving
{ let t = 0; const v = new VehicleKind({ log, dataDir: dir(), now: () => t });
  for (; t < 130000; t += 2000) v.see({ rpm: 2000, speed: 50 });
  ok(v.kind() === 'ice', 'engine, two minutes driven: ice'); }

// electric: battery data and no engine for BEV_MS of driving
{ let t = 0; const v = new VehicleKind({ log, dataDir: dir(), now: () => t });
  for (; t < 100000; t += 2000) v.see({ rpm: 0, speed: 50, hvSoc: 80 });
  ok(v.kind() === null, 'not yet');
  for (; t < 200000; t += 2000) v.see({ rpm: 0, speed: 50, hvSoc: 80 });
  ok(v.kind() === 'bev', 'three minutes on battery, no engine: bev');
  v.see({ rpm: 1200 });
  ok(v.kind() === 'phev', 'then the engine: phev'); }

ok(!fits('soc', 'ice', true) && fits('oil', 'ice') && !fits('oil', 'bev') && fits('soc', 'bev', true) && fits('oil', null), 'fits');

// the gear window: no layer rect over it
// full_map.js as the package has it: javascript/ with kit/ and the renderer's client beside it
const HERE = path.join(__dirname, '..'), REPO = path.join(HERE, '..', '..'), STAGE = dir();
fs.cpSync(path.join(REPO, 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
['full_map.js', 'm_look.js', 'm_logo.js', 'cpu_report.js', 'cluster_panel.js', 'm_gear.js'].forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.copyFileSync(path.join(REPO, 'native', 'cluster-render', 'js', 'cluster_render_client.js'), path.join(STAGE, 'cluster_render_client.js'));
const F = require(path.join(STAGE, 'full_map.js'));
const rects = { CORNER_RECT: F.CORNER_RECT, SOC_RECT: F.SOC_RECT, WIDGET_RECT: F.WIDGET_RECT, WIDGET_SHADE_RECT: F.WIDGET_SHADE_RECT,
    SPEED_RECT: F.SPEED_RECT, SPEED_SHADE_RECT: F.SPEED_SHADE_RECT, ASSIST_RECT: F.ASSIST_RECT, LOGO_RECT: F.LOGO_RECT, TIMELINE: F.TIMELINE,
    POWER_VALUES: F.POWER_VALUES, GRID_RECT: F.GRID_RECT, MAP_HOST: F.MAP_HOST };
Object.keys(rects).forEach((k) => ok(!F.keepOutOf(rects[k]), k + ' clear of the gear window'));
ok(F.keepOutOf({ x: 1400, y: 700, w: 10, h: 10 }) === F.GEAR_WIN, 'a rect in it is caught');
// a layer sends only the box that changed
{ const w = 10, h = 8, a = Buffer.alloc(w * h * 4), b = Buffer.from(a);
  ok(F.changedBox(a, b, w, h) === null, 'the same: nothing');
  b[(2 * w + 3) * 4] = 9; b[(5 * w + 6) * 4 + 3] = 9;
  const box = F.changedBox(a, b, w, h);
  ok(box.x === 3 && box.y === 2 && box.w === 4 && box.h === 4, 'the box round both pixels');
  const p = F.boxPixels(b, w, box);
  ok(p.length === 4 * 4 * 4 && p[0] === 9 && p[((3 * 4) + 3) * 4 + 3] === 9, 'its pixels packed'); }
console.log('test_vehicle: ' + n + ' checks passed');
