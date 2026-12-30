// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The HUD overlay (app/hud_overlay.js) against the cluster renderer on the host with fake displays
 * (native/cluster-render test/host_service): nothing asked of the renderer while there is nothing to show; the
 * gear under the map at its right side (inside its bottom edge without room under it), following the map's size
 * and place; the turn arrows over the map's top
 * corners (above it where the HUD has room, else inside its top edge), never past its sides, blinking (lit and
 * blank pixels in turn) while their side is on, blank and no longer sent once it is off; arrows and gear dropped when their setting is off; the arrows' three sizes; the map's
 * place as waze-on-cluster puts it. The turn signals from the car's Light.StatusFunctionsIndicators (app/turn_signals.js) too.
 *
 *   make -C native/cluster-render build/host/host_service
 *   node apps/robertn_waze_cluster/tools/test_hud.js native/cluster-render/build/host/host_service
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HERE = path.join(__dirname, '..');
const REPO = path.join(HERE, '..', '..');
// the app's modules as the package has them: javascript/ with kit/ beside them
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-hud-'));
fs.cpSync(path.join(REPO, 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
['hud_overlay.js', 'cpu_report.js', 'turn_signals.js', 'blink_clock.js', 'cluster_panel.js', 'm_gear.js'].forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.copyFileSync(path.join(REPO, 'native', 'cluster-render', 'js', 'cluster_render_client.js'), path.join(STAGE, 'cluster_render_client.js'));
const { HudOverlay, mapRect, anchorRect, rowRect, gearRect, arrowRect, dataRect, ARROW, GEAR_W, GEAR_H, ROW_H, SPEED_RECT, GEAR_RECT, LEFT_ARROW_X, RIGHT_END, DATA_X } = require(path.join(STAGE, 'hud_overlay.js'));
const { ClusterRender } = require(path.join(STAGE, 'cluster_render_client.js'));
const { sideOf, TurnSignals } = require(path.join(STAGE, 'turn_signals.js'));
const { BlinkClock } = require(path.join(STAGE, 'blink_clock.js'));

let checks = 0;
const ok = (cond, msg) => { checks++; assert(cond, msg); };
const eq = (a, b, msg) => { checks++; assert.deepStrictEqual(a, b, msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms) {
    for (let t = 0; t < ms; t += 20) { if (cond()) return true; await sleep(20); }
    return cond();
}

// a low tyre's warning in the data row: one line when it fits (each word drawn once), else its label over the pressures
function tyreWarn() {
    const H = require(path.join(STAGE, 'hud_overlay.js')), { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
    const d = dataRect(mapRect(0, [0, 0]), 'medium');
    const drawn = (wheels) => {
        const cv = new Canvas(800, 480), said = [];
        const t0 = cv.text.bind(cv); cv.text = (s, x, y, size, c, o) => { said.push([s, Math.round(y), c, x + cv.textWidth(s, size, o)]); return t0(s, x, y, size, c, o); };
        H.drawData(cv, d.x, d.y, d.w, [{ kind: 'value', warn: true, centre: true, key: 'tyres', label: 'Low tyre pressure', wheels, text: '' }], 1);
        return said;
    };
    const one = drawn([['RL', 2.4]]);
    eq(one.map((x) => x[0]).join(''), 'Low tyre pressure: RL: 2.4 BAR', 'one wheel: the whole message');
    ok(new Set(one.map((x) => x[1])).size === 1, 'on one line');
    ok(one[2][2] !== one[0][2], 'the pressure in another colour (red)');
    const two = drawn([['RL', 2.1], ['RR', 2.2]]);
    ok(two[0][0] === 'Low tyre pressure' && two.slice(1).map((x) => x[0]).join('') === 'RL: 2.1 BAR, RR: 2.2 BAR' && two[1][1] > two[0][1], 'two wheels: the label over the pressures');
    const four = drawn([['RL', 2.1], ['RR', 2.2], ['FL', 2.0], ['FR', 2.1]]);
    eq(four.slice(1).map((x) => x[0]).join(''), 'RL: 2.1, RR: 2.2, FL: 2.0, FR: 2.1 BAR', 'four wheels: BAR once at the end');
    ok(Math.max(...four.map((x) => x[3])) <= d.x + d.w, 'four wheels: clear of the right arrow');
}
tyreWarn();

async function main() {
    const bin = process.argv[2] || path.join(REPO, 'native', 'cluster-render', 'build', 'host', 'host_service');
    // the map's place, as map_feed.cpp quad() puts it: 60 % wide, the frame's shape kept, centred, moved, held inside
    eq(mapRect(60, [0, 0]), { x: 160, y: 134, w: 480, h: 212 }, '60 %: 480 x 212, centred');
    eq(mapRect(60, [0, -40]), { x: 160, y: 94, w: 480, h: 212 }, 'moved up 40 px');
    eq(mapRect(85, [400, 400]), { x: 120, y: 180, w: 680, h: 300 }, 'held inside the HUD');
    eq(mapRect(0, [0, 0]).w, 456, 'Standard: about 57 %');
    const [aw, ah] = ARROW.medium;
    // the row (turn signals, gear, data) is placed by a Standard-size box at the map's centre: the map's size moves
    // none of it, moving the map moves it
    const std = mapRect(0, [0, 0]), m = mapRect(60, [0, 0]);
    eq(anchorRect(m), std, 'a 60 % map: the row by the Standard box');
    eq(rowRect(m), { x: std.x, y: std.y + std.h, w: std.w, h: ROW_H }, 'the row right under the Standard box');
    [30, 45, 70, 85].forEach((pct) => {
        const mm = mapRect(pct, [0, 0]);
        eq([rowRect(mm), arrowRect(mm, 'left', aw, ah), arrowRect(mm, 'right', aw, ah), gearRect(mm, 'medium'), dataRect(mm, 'medium')],
            [rowRect(m), arrowRect(m, 'left', aw, ah), arrowRect(m, 'right', aw, ah), gearRect(m, 'medium'), dataRect(m, 'medium')],
            pct + ' %: the turn signals, gear and data where they are at 60 %');
    });
    const moved = mapRect(60, [20, -30]);
    eq(rowRect(moved).y - rowRect(m).y, -30, 'the map moved up: the row with it');
    eq(arrowRect(moved, 'left', aw, ah), { x: LEFT_ARROW_X, y: SPEED_RECT.y + (SPEED_RECT.h - ah) / 2, w: aw, h: ah },
        'the left arrow at the HUD\'s left edge, in BMW\'s speed row, wherever the map is');
    eq(arrowRect(m, 'right', aw, ah), { x: RIGHT_END - aw, y: arrowRect(m, 'left', aw, ah).y, w: aw, h: ah },
        'the right one at the HUD\'s right edge, level with the left one');
    const g = gearRect(), l = arrowRect(m, 'left', aw, ah), d = dataRect(m, 'medium'), r = arrowRect(m, 'right', aw, ah);
    ok(g.x === GEAR_RECT.x && g.y === GEAR_RECT.y && g.w === GEAR_W && g.h === GEAR_H && g.y + g.h <= 380, 'the gear under BMW\'s km/h');
    ok(l.x + l.w < SPEED_RECT.x, 'the left arrow left of the real speed');
    ok(d && d.x === DATA_X && d.x + d.w < r.x && d.w >= 270 && d.y + d.h / 2 === l.y + l.h / 2, 'the data from after BMW\'s km/h to the right arrow, level with the turn signals');
    const low = mapRect(60, [0, 400]), a = anchorRect(low);
    eq(rowRect(low).y, a.y + a.h - ROW_H - 4, 'no room under the box at the HUD\'s bottom: inside its bottom edge');

    const sock = path.join(os.tmpdir(), `woc-hud-${process.pid}.sock`);
    const svc = spawn(bin, [sock], { stdio: ['pipe', 'pipe', 'ignore'] });
    await new Promise((r, no) => { svc.stdout.once('data', r); svc.once('error', no); svc.once('exit', (c) => no(new Error(bin + ' did not start: exit ' + c))); });
    const cr = new ClusterRender('robertn_waze_cluster', sock);
    const sent = [];
    const pixels = cr.pixels.bind(cr);
    cr.pixels = (ref, rects, px) => { sent.push({ ref, lit: px.some((v, i) => i % 4 === 3 && v > 0) }); return pixels(ref, rects, px); };
    const layer = {};
    cr.on('layer', (ref, state) => { layer[ref] = state; });
    const clock = new BlinkClock();
    const hud = new HudOverlay({ client: cr, clock });
    const base = { turn: {}, gear: null, map: m, showTurn: true, showGear: true };
    try {
        hud.update(base);
        await sleep(200);
        eq(hud.state(), 'off', 'nothing to show: the renderer is not asked for anything');

        hud.update(Object.assign({}, base, { gear: 'D3' }));
        ok(await until(() => hud.layers.gear && layer[hud.layers.gear.ref] === 'shown', 2000), 'the gear: shown on the HUD');
        eq([hud.layers.gear.x, hud.layers.gear.y], [gearRect(m, 'medium').x, gearRect(m, 'medium').y], 'under BMW\'s km/h');
        eq(Object.keys(hud.layers), ['gear'], 'no arrows while no turn signal is on');
        const up = mapRect(60, [0, -40]);
        hud.update(Object.assign({}, base, { gear: 'D3', map: up }));
        eq([hud.layers.gear.x, hud.layers.gear.y], [gearRect(up, 'medium').x, gearRect(up, 'medium').y], 'where it is, wherever the map is');
        const n = sent.length;
        hud.update(Object.assign({}, base, { gear: 'D3', map: up }));
        eq(sent.length, n, 'the same gear: nothing sent again');

        clock.start();
        hud.update(Object.assign({}, base, { gear: 'D3', turn: { left: true } }));
        const left = hud.layers['arrow-left'];
        ok(sent.filter((s) => s.ref === (left && left.ref)).map((s) => s.lit)[0] === true, 'a turn signal coming on: its first flash lit');
        const la = arrowRect(m, 'left', aw, ah);
        ok(left && left.x === la.x && left.y === la.y && left.w === aw, 'the left arrow in the row under the map');
        ok(!hud.layers['arrow-right'], 'the right one is not made');
        ok(await until(() => layer[left.ref] === 'shown', 2000), 'shown');
        await sleep(1300);
        const blinks = sent.filter((s) => s.ref === left.ref).map((s) => s.lit);
        ok(blinks.length >= 3 && blinks.some((l) => l) && blinks.some((l) => !l), `it blinks: lit and blank in turn (${blinks})`);
        hud.update(Object.assign({}, base, { gear: 'D3', turn: { right: true } }));
        const right = hud.layers['arrow-right'];
        const ra = arrowRect(m, 'right', aw, ah);
        ok(right && right.x === ra.x && right.w === ra.w, 'the right arrow at the map\'s right edge');
        hud.update(Object.assign({}, base, { gear: 'D3' }));
        await sleep(100);
        const after = sent.length;
        await sleep(900);
        eq(sent.slice(after).length, 0, 'both off: blank, and nothing sent while they stay off');

        hud.update(Object.assign({}, base, { gear: 'D3', data: [{ kind: 'slider', value: -12, min: -60, max: 60, text: '12', green: true }, { kind: 'value', label: 'OIL', text: '92°' }] }));
        const dl = hud.layers.data, dr = dataRect(m, 'medium');
        ok(dl && dl.x === dr.x && dl.y === dr.y && await until(() => layer[dl.ref] === 'shown', 2000), 'the data: shown between the gear and the right arrow');
        const nd = sent.length;
        hud.update(Object.assign({}, base, { gear: 'D3', data: [{ kind: 'slider', value: -12, min: -60, max: 60, text: '12', green: true }, { kind: 'value', label: 'OIL', text: '92°' }] }));
        eq(sent.length, nd, 'the same data: nothing sent again');

        hud.update(Object.assign({}, base, { gear: 'D3', speed: 87 }));
        const sl = hud.layers.speed;
        ok(sl && sl.x === SPEED_RECT.x && sl.y === SPEED_RECT.y && await until(() => layer[sl.ref] === 'shown', 2000), 'the real speed: left of BMW\'s speed');

        // the cluster's info bar: over Waze's map on the cluster; alone (the map on the HUD only) it takes BMW's map's slot
        const made = [], image = cr.image.bind(cr);
        cr.image = (o) => { made.push(o); return image(o); };
        const items = [{ kind: 'value', label: 'OIL', text: '90°' }];
        hud.panel(items, false, false);
        eq([made[made.length - 1].target, made[made.length - 1].contend], ['map', 0], 'the bar over Waze\'s map: on map, waits for the slot');
        hud.panel(items, false, true);
        eq([made[made.length - 1].target, made[made.length - 1].contend], ['map', 1], 'the bar alone: takes the map slot from BMW\'s map');
        ok(await until(() => layer[hud.layers.panel.ref] === 'shown', 2000), 'the bar alone: shown');
        hud.panel(items, true, true);
        eq([made[made.length - 1].target, made[made.length - 1].contend], ['panel', 0], 'with the fullscreen map: on the panel');
        hud.panel(null, false, true);
        ok(!hud.layers.panel, 'the bar off: dropped, BMW\'s map back');

        hud.update(Object.assign({}, base, { gear: 'D3', showTurn: false, showGear: false }));
        eq(Object.keys(hud.layers), [], 'their settings off, no data: the arrows, the gear and the data are dropped');
    } finally {
        hud.close();
        svc.kill();
        fs.rmSync(STAGE, { recursive: true, force: true });
    }

    // the car's turn signals: Light.StatusFunctionsIndicators.activeFunctionIndicateDirection, as a G-series car sent them
    const v = (a) => ({ controlIndicateDirection: 'BLINKEN_AUS', activeFunctionIndicateDirection: a });
    eq(['DAUERBLINKEN_LINKS', 'TIPPBLINKEN_LINKS', 'DAUERBLINKEN_RECHTS', 'TIPPBLINKEN_RECHTS', 'WARNBLINKEN_MANUELL', 'CRASH_BLINKEN',
        'BLINKEN_AUS', 'ALARM_BLINKEN'].map((a) => sideOf(v(a))), ['left', 'left', 'right', 'right', 'both', 'both', null, null],
        'latched and tap blinks to their side, hazard to both, anything else to none');
    const ts = new TurnSignals({});
    let changes = 0;
    ts.on('change', () => changes++);
    ts.onValue(v('TIPPBLINKEN_LINKS'));
    ts.onValue(v('DAUERBLINKEN_LINKS'));
    eq([ts.state(), changes], [{ left: true, right: false, test: null }, 1], 'a tap then latched left: the left arrow, one change');
    ts.onValue(v('WARNBLINKEN_MANUELL'));
    eq(ts.state(), { left: true, right: true, test: null }, 'hazard: both arrows');
    ts.onValue(v('BLINKEN_AUS'));
    eq(ts.state(), { left: false, right: false, test: null }, 'off: none');
    ts.test('left');
    eq(ts.state(), { left: true, right: false, test: 'left' }, 'Test left: the left arrow on');
    ts.test(null);
    // eDrive's numbers, from the file it shares
    fs.copyFileSync(path.join(HERE, 'app', 'hv_data.js'), path.join(os.tmpdir(), `hv_data-${process.pid}.js`));
    const { HvData } = require(path.join(os.tmpdir(), `hv_data-${process.pid}.js`));
    const shared = path.join(os.tmpdir(), `mgu-edrive-${process.pid}.json`);
    const hv = new HvData({ file: shared, appRoot: '/nonexistent/oap_1' });
    hv.start();
    eq([hv.installed(), hv.power(), hv.range()], [false, null, null], 'eDrive not installed, not running: nothing');
    fs.writeFileSync(shared, JSON.stringify({ t: Date.now(), kw: -12.5, soc: 40, rangeKm: 22 }));
    await sleep(1200);
    eq([hv.installed(), hv.power(), hv.range()], [true, -12.5, 22], 'eDrive\'s file: installed, its power and its range');
    fs.writeFileSync(shared, JSON.stringify({ t: Date.now() - 60000, kw: 30, soc: 40, rangeKm: 21 }));
    await sleep(1200);
    eq([hv.power(), hv.range()], [null, 21], 'a minute old: no power, the range still');
    hv.stop();
    fs.unlinkSync(shared);
    console.log(`hud: ${checks} checks pass`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
