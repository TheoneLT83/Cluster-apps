// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The HUD's gear text (app/main.js gearText): D1 ... D9, S1 ... S8 in sport, M1 ... M8 in manual, P / R / N, from
 * the gear, the selector stage and the programme (MDrive's, else the gearbox status's mode); an M car's
 * sequential S1 ... S8. Its gearbox stage (app/m_gear.js) and the bars drawn for it.
 * The ends of the power and torque dials (app/units.js scaleTop).
 *
 *   node tools/test_gear.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Units, scaleTop } = require('../app/units.js');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'main.js'), 'utf8');
const code = src.match(/const PROGRAMS[\s\S]*?\nfunction gearText[\s\S]*?\n}\n/)[0];
const G = { isNum: (v) => typeof v === 'number' && isFinite(v) };       // eslint-disable-line no-unused-vars
// eslint-disable-next-line no-new-func
const { gearText, PROGRAMS } = new Function('G', code + '; return { gearText, PROGRAMS };')(G);

const cases = [
    [{ stage: 'D', gear: 3 }, 'D3'], [{ stage: 'D', gear: 0 }, 'D'], [{ gear: 4 }, 'D4'],
    [{ stage: 'D', gear: 3, program: 'S' }, 'S3'], [{ stage: 'D', gear: 8, program: 'M' }, 'M8'],
    [{ stage: 'D', gear: 2, mode: 'S' }, 'S2'], [{ stage: 'D', gear: 2, mode: 'M' }, 'M2'], [{ stage: 'D', gear: 2, mode: 'D' }, 'D2'],
    [{ gear: 5, program: 'M' }, 'M5'], [{ stage: 'D', gear: 0, program: 'S' }, 'S'],
    [{ stage: 'P', gear: 0, program: 'S' }, 'P'], [{ stage: 'R', gear: -1 }, 'R'], [{ gear: -1 }, 'R'], [{ gear: 0 }, 'N'],
    [{ stage: 'D', gear: 3, program: 'M', mCar: true }, 'S3'], [{ stage: 'D', gear: 3, mCar: true }, 'D3'], [{ stage: 'D', gear: 2, mode: 'M', mCar: true }, 'S2'],
    [{ stage: 'P', gear: 0, program: 'M', mCar: true }, 'P'], [{}, null], [{ program: 'M' }, 'M']];
cases.forEach(([d, want]) => assert.strictEqual(gearText(d), want, JSON.stringify(d)));
assert.deepStrictEqual([PROGRAMS.S_MINUS_PROGRAMM, PROGRAMS.M_MINUS_PROGRAMM, PROGRAMS[1], PROGRAMS[2]], ['S', 'M', 'S', 'M']);

// Auto's readings among those chosen by hand (withAuto): the chosen keep their places, the last give theirs up
const withAuto = new Function(src.match(/function withAuto[\s\S]*?\n}\n/)[0] + '; return withAuto;')();     // eslint-disable-line no-new-func
const auto = [
    [[['oil', 'coolant'], ['speed', 'fuel', 'tyres', 'clock'], 4], ['speed', 'fuel', 'oil', 'coolant']],
    [[['oil', 'coolant'], ['oil', 'rpm'], 4], ['oil', 'rpm', 'coolant']],
    [[['rpm', 'boost'], ['fuel', 'tyres', 'clock', 'rpm'], 4], ['fuel', 'tyres', 'rpm', 'boost']],
    [[['temps'], ['speed', 'fuel', 'clock'], 3], ['speed', 'fuel', 'temps']],
    [[[], ['speed'], 4], ['speed']], [[['ev'], [], 3], ['ev']]];
auto.forEach(([a, want]) => assert.deepStrictEqual(withAuto(...a), want, JSON.stringify(a)));

// Auto's eDrive situation (onBattery): engine stopped and electric range left; an empty battery keeps the chosen readings
const onBattery = new Function('G', src.match(/function onBattery[\s\S]*?\n}\n/)[0] + '; return onBattery;')(G);   // eslint-disable-line no-new-func
const hvOf = (installed, km) => ({ installed: () => installed, range: () => km });
const battery = [
    [hvOf(true, 12), 0, true], [hvOf(true, 12), undefined, true], [hvOf(true, null), 0, true],
    [hvOf(true, 0), 0, false], [hvOf(true, 0.6), 0, false], [hvOf(true, 12), 800, false], [hvOf(false, 12), 0, false]];
battery.forEach(([hv, rpm, want]) => assert.strictEqual(onBattery(hv, rpm), want, JSON.stringify([hv.installed(), hv.range(), rpm])));
// the gearbox stage: from the setup put on, not from what M1 or M2 has saved; the cluster's own gearbox data first; kept
const os = require('os');
const { Drivelogic, barsWidth, drawBars } = require('../app/m_gear.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-gear-')), on = 'M_MINUS_DRIVE_EIN', off = 'M_MINUS_DRIVE_AUS';
const g = new Drivelogic({ dataDir: dir }), sent = (statusMDrive2, statusMDrive2StageGearbox) => { g.drive({ statusMDrive2, statusMDrive2StageGearbox }); return g.stage; };
assert.deepStrictEqual([g.stage, sent(off, 'STUFE_3'), sent(on, 'KEINE_AENDERUNG'), sent(on, 'STUFE_1'), sent(off, 'STUFE_3'), sent(on, 'STUFE_3'), sent(off, 'KEINE_AENDERUNG'), sent(on, 'SIGNAL_UNGUELTIG'), sent(on, 2)],
    [null, null, null, 1, 1, 3, 3, 3, 2]);
g.gearbox({ displayProgramGearbox: 'M_MINUS_PROGRAMM' });
assert.strictEqual(sent(on, 'STUFE_1'), 1, 'gearbox data without a stage: the setup counts');
g.gearbox({ displayProgramGearbox: 'M_MINUS_PROGRAMM', displayStageGearbox: 'STUFE_2' });
assert.deepStrictEqual([g.stage, sent(on, 'STUFE_3')], [2, 2], 'the gearbox\'s own stage first');
const shownAs = (displayDriveLogicGearbox) => { g.gearbox({ displayProgramGearbox: 'DUNKELSCHALTUNG', displayDriveLogicGearbox }); return g.stage; };
assert.deepStrictEqual(['_1', '_3', 'SIGNAL_UNGUELTIG', '_2'].map(shownAs), [1, 3, 3, 2], 'the stage as the cluster gets it');
const bars = [];
drawBars({ quad: (pts, c) => bars.push([pts, c]) }, 10, 40, 20, 2);
assert.deepStrictEqual([bars.length, bars[0][1] === bars[1][1], bars[1][1] === bars[2][1]], [3, true, false], 'two of three lit');
assert(Math.max(...bars.map((b) => Math.max(...b[0].map((q) => q[0])))) <= 10 + barsWidth(20) + 1e-9, 'within their width');
// the power and torque dials' ends: each car's own, a higher peak, a car that sent none
[[215, 0, 1, 215], [450, 420, 1, 450], [850, 700, 1, 850], [300, 0, 1.35962, 410], [450, 470, 1, 500], [0, 0, 1, 250], [0, 310, 1, 350]]
    .forEach(([car, most, f, want]) => assert.strictEqual(scaleTop(car, most, 250, f), want, `dial end: car ${car}, most ${most}`));
// 100 % of the sport display: M Vitals' number, on Auto (0, or its old default) the car's own, none without M Vitals
[[0, 450, 450], [215, 450, 450], [215, 0, 215], [600, 450, 600], [0, 0, null], [undefined, 450, null]].forEach(([set, car, want]) => {
    const u = new Units({}); u._other = () => ({ maxPower: set });
    assert.strictEqual(u.maxPower(car), want, `Max power ${set}, car ${car}`);
});
setTimeout(() => {
    assert.strictEqual(new Drivelogic({ dataDir: dir }).stage, 2, 'kept for the next start');
    fs.rmSync(dir, { recursive: true, force: true });
}, 200);

console.log(`gear: ${cases.length + 6 + auto.length + battery.length} checks pass`);
