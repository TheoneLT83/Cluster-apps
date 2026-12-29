// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* BMW's M MODE (app/m_mode.js) and that every signal the app watches is declared in its app.json. */
const fs = require('fs');
const path = require('path');
const { MMode, modeOf, viewOf } = require('../app/m_mode.js');
const { MoreData } = require('../app/more_data.js');
let checks = 0;
const eq = (a, b, m) => { checks++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m + ': ' + JSON.stringify(a) + ' != ' + JSON.stringify(b)); };
const log = { info() {}, warn() {} };

eq(modeOf({ controlDisplayCID: 'MODE1_INFO', controlDisplayDrivingMode: 'FAHRMODUS_3_DEFAULT' }), 'road', 'leaving Track');
eq(modeOf({ controlDisplayCID: 2 }), 'sport', 'a number');
eq(modeOf({ controlDisplayCID: { name: 'MODE2_INFO', value: 2 } }), 'sport', 'a name and a value');
eq(modeOf({ controlDisplayCID: 'KEINE_TAFEL_ANZEIGEN', controlDisplayDrivingMode: 'FAHRMODUS_3_DEFAULT' }), 'track', 'Track');
eq(['MODE3_INFO', 'M1_AKTIV', 'M2_NICHT_AKTIV', 'KEINE_TAFEL_ANZEIGEN', 'SIGNAL_UNBEFUELLT'].map((c) => modeOf({ controlDisplayCID: c, controlDisplayDrivingMode: 'KEINE_AENDERUNG' })), [null, null, null, null, null], 'nothing of a mode');
eq(modeOf(null), null, 'no value');

const table = (on, age) => 'dcsm: since start: 20 fetch, 23 map; last slot table ' + age + ' s ago\nslot 0x203 status 2: 0x10004f8 class 0 map 1\n'
    + (on ? 'slot 0x220 status 2: 0x1000501 class 0 map 1\n' : 'slot 0x220 status 0: 0x0 class 0 map 0\n');
eq(viewOf(table(true, 3)), { shown: true, age: 3 }, 'the M view on screen');
eq(viewOf(table(false, 3)).shown, false, 'not on screen');
eq([viewOf(null), viewOf('slot 0x100 status 2: 0x0 class 0 map 0')], [null, null], 'no slot list');

let now = 1e6, text = table(false, 100), seen = [], reads = 0;
const m = new MMode({ log, now: () => now, read: (cb) => { reads++; cb(text); }, onChange: (v) => seen.push(v) });
const run = (s, wanted) => { for (let i = 0; i < s; i++) { now += 1000; m.tick(wanted !== false); } };
m.signal({ controlDisplayCID: 'MODE2_INFO' });
eq(m.active(), false, 'not wanted: nothing followed');
run(5); eq([m.mode(), seen], [null, []], 'Road at the start: nothing changes');
m.signal({ controlDisplayCID: 'MODE2_INFO' }); eq([m.active(), seen], [true, ['sport']], 'Sport at once');
run(10); eq(m.mode(), 'sport', 'a slot list from before the press does not undo it');
text = table(true, 1); run(6); eq(m.mode(), 'sport', 'the M view on screen');
m.signal({ controlDisplayCID: 'KEINE_TAFEL_ANZEIGEN', controlDisplayDrivingMode: 5 }); run(9); eq(m.mode(), 'track', 'Track stays Track');
m.signal({ controlDisplayCID: 1, controlDisplayDrivingMode: 5 }); eq([m.active(), m.mode()], [false, 'road'], 'Road at once');
text = table(false, 0); run(6);
text = table(true, 0); run(3); eq(m.mode(), 'sport', 'a missed press: the cluster\'s own list');
text = table(false, 0); reads = 0; while (!reads) run(1);
eq(m.active(), true, 'one look without it: kept'); run(3); eq(m.mode(), 'road', 'two: Road');
text = table(true, 0); run(3); eq(m.active(), true, 'Sport again');
run(1, false); eq(m.mode(), null, 'not wanted any more: forgotten');
reads = 0; run(5, false); eq(reads, 0, 'and not asked');
text = null; run(4); eq(m.active(), false, 'the renderer away');

// what the car lists as messages, and that each signal watched is one the app declares
const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app', 'app.json'), 'utf8')).signals, got = {};
const more = new MoreData({ log, signals: { watch: (i, n, h) => { got[i] = Object.assign(got[i] || {}, h); return Promise.resolve({}); } } }).start();
Object.keys(got).forEach((i) => Object.keys(got[i]).forEach((f) => { eq(!!(spec[i] && spec[i][f]), true, i + '.' + f + ' declared in app.json'); }));
const cc = (...n) => got['de.bmw.infotainment.KombiIF'].statusMenuCCMessage({ numberCheckControlMessage1: n[0] || 0, numberCheckControlMessage2: n[1] || 65534, numberCheckControlMessage3: 65535 });
let changes = 0; more.on('change', () => changes++);
// a clock and a timer of the test's own
const realTimeout = global.setTimeout, realClear = global.clearTimeout, realNow = Date.now;
let T = 1e6, due = null;
Date.now = () => T; global.setTimeout = (f, ms) => { due = { f, at: T + ms }; return due; }; global.clearTimeout = (d) => { if (d && d === due) due = null; };
const pass = (ms) => { T += ms; if (due && due.at <= T) { const d = due; due = null; d.f(); } };
cc(); eq([more.checkControl(), changes], [false, 0], 'no message');
cc(77); eq([more.checkControl(), changes], [true, 1], 'a message');
cc(77, 80); eq([more.checkControl(), changes], [true, 1], 'another');
pass(2000); cc(); eq([more.checkControl(), changes], [true, 1], 'off the list after two seconds: its pop-up still shows');
pass(9900); eq(more.checkControl(), true, 'nearly 12 s'); pass(200); eq([more.checkControl(), changes], [false, 2], 'gone');
cc(40); pass(20000); cc(); eq(more.checkControl(), true, 'a long one, just ended'); pass(3000); eq(more.checkControl(), false, 'gone soon after');
cc(40); pass(1000); cc(); pass(5000); cc(78); pass(11000); eq(more.checkControl(), true, 'a new one stops the end of the one before');
cc(); pass(3000); eq(more.checkControl(), false, 'and ends itself');
cc(275); eq(more.checkControl(), true, 'one that stays listed'); pass(12000); eq(more.checkControl(), false, 'its pop-up gone after a while');
cc(); pass(20000); eq(more.checkControl(), false, 'its end shows nothing again');
cc(275, 77); eq(more.checkControl(), true, 'with a new one');
Date.now = realNow; global.setTimeout = realTimeout; global.clearTimeout = realClear;

// the info bar on the fullscreen map: over BMW's message while there is one
// (the modules as the package has them, kit/ beside them)
const APP = path.join(__dirname, '..', 'robertn_waze_cluster@' + JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app', 'app.json'), 'utf8')).version, 'javascript');
const PANEL = require(path.join(APP, 'cluster_panel.js')), { HudOverlay, PANEL_BAR } = require(path.join(APP, 'hud_overlay.js')), { CCM_WINDOW } = require(path.join(APP, 'full_map.js'));
[false, true].forEach((mCar) => {
    PANEL.setM(mCar);
    const at = {}, cr = { on() {}, connect() {}, image: (o) => { Object.assign(at, o); return 1; }, set: (r, o) => Object.assign(at, o), pixels: () => true, drop() {}, close() {} };
    const hud = new HudOverlay({ client: cr }), items = [{ kind: 'value', label: 'OIL', text: '90' }];
    hud.panel(items, true, false, false); eq(at.y + at.h, PANEL_BAR.bottom, 'the bar\'s place');
    hud.panel(items, true, false, true); eq(at.y + at.h <= CCM_WINDOW.y, true, 'clear of the message');
    hud.panel(items, true, false, false); eq(at.y + at.h, PANEL_BAR.bottom, 'back');
    hud.close();
});
console.log('m mode: ' + checks + ' checks pass');
process.exit(0);
