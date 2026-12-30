'use strict';
/**
 * app/cluster_panel.js: the info bar's size and place (middle of the cluster's map, low) and its drawing with each
 * item; app/hv_data.js: eDrive's charge, the power eased, and WANTED written while the power or charge is shown.
 *
 *   node tools/test_panel.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const HERE = path.join(__dirname, '..');
const REPO = path.join(HERE, '..', '..');
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-panel-'));
fs.cpSync(path.join(REPO, 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
['cluster_panel.js', 'm_gear.js', 'hv_data.js'].forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.readdirSync(path.join(HERE, 'fonts')).forEach((f) => fs.copyFileSync(path.join(HERE, 'fonts', f), path.join(STAGE, 'kit', 'fonts', f)));
const P = require(path.join(STAGE, 'cluster_panel.js'));
const { HvData } = require(path.join(STAGE, 'hv_data.js'));
const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));

let checks = 0;
const ok = (c, msg) => { checks += 1; assert(c, msg); };
const eq = (a, b, msg) => { checks += 1; assert.deepStrictEqual(a, b, msg); };
const items = [{ kind: 'power', kw: 18.4 }, { kind: 'value', label: 'SOC', text: '64%' }, { kind: 'value', label: 'OIL', text: '38°', cold: true }];
const r = P.panelRect(items);
ok(Math.abs(r.x + r.w / 2 - 544) <= 1 && r.y + r.h < 480 && r.y > 240, 'centred, in the lower half of the map');
const lit = (cv) => { let n = 0; for (let i = 3; i < cv.d.length; i += 4) if (cv.d[i]) n++; return n; };
[18.4, -13, 74, null].forEach((kw) => {
    const its = [{ kind: 'power', kw }].concat(items.slice(1)), s = P.panelSize(its), cv = new Canvas(s.w, s.h).clear([0, 0, 0, 0]);
    P.drawPanel(cv, 0, 0, its);
    ok(lit(cv) > s.w * s.h * 0.5, 'drawn with ' + kw + ' kW');
});
ok(P.panelSize([{ kind: 'value', label: 'OIL', text: '90°' }]).w < P.panelSize(items).w, 'narrower with fewer items');
// the Display page's preview: every item drawn smaller through scaled(), which has every call drawPanel makes
{
    const all = [{ kind: 'power', kw: 18 }, { kind: 'gauge', text: '4200', unit: 'rpm', frac: 0.5, amberFrom: 0.6, redFrom: 0.75 },
        { kind: 'value', label: 'OIL', text: '48°', cold: true, warming: true }, { kind: 'value', label: 'COOLANT', text: '120°', hot: true, pulse: true },
        { kind: 'tyres', bar: { FL: 2.4, FR: 2.4, RL: 2.1, RR: 2.4 }, low: ['RL'] }];
    const s = P.panelSize(all), cv = new Canvas(Math.ceil(s.w * 0.6) + 20, Math.ceil(s.h * 0.6) + 20).clear([0, 0, 0, 0]);
    P.drawPanel(P.scaled(cv, 10, 10, 0.6), 0, 0, all);
    ok(lit(cv) > s.w * s.h * 0.36 * 0.5, 'the preview drawn, smaller');
    P.drawPanel(P.scaled(cv, 10, 10, 0.6), 0, 0, [{ kind: 'tyrewarn', label: 'Low tyre pressure', wheels: [['RL', 2.1]] }]);
    // on the head unit the app's screen is the GPU renderer's recording (kit/record.js), which has every call too
    const { Recorder } = require(path.join(STAGE, 'kit', 'record'));
    const rec = new Recorder(400, 200);
    P.drawPanel(P.scaled(rec, 10, 10, 0.6), 0, 0, all);
    ok(rec.n > 0, 'the preview recorded for the GPU renderer, the warming arrow too');
}
// a gauge (engine speed, boost) as wide as the power's cell, its dashes lit to frac, red past redFrom
{
    const g = { kind: 'gauge', text: '6600', unit: 'rpm', frac: 0.85, amberFrom: 0.6, redFrom: 0.75 };
    eq(P.panelSize([g]).w, P.GAUGE_W + 24, 'a gauge\'s cell');
    const px = (it) => { const s = P.panelSize([it]), cv = new Canvas(s.w, s.h).clear([0, 0, 0, 0]); P.drawPanel(cv, 0, 0, [it]); return cv; };
    const red = (cv) => { let n = 0; for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i] > 200 && cv.d[i + 1] < 110 && cv.d[i + 3] > 200) n++; return n; };
    ok(red(px(g)) > 200 && red(px(Object.assign({}, g, { text: '3000', frac: 0.4 }))) === 0, 'red in the red zone only');
    // too hot: red, its cell lit red while it pulses; warming: an arrow beside the value
    const oil = { kind: 'value', label: 'OIL', text: '132°', hot: true };
    ok(red(px(Object.assign({ pulse: true }, oil))) > red(px(oil)) && red(px(oil)) > 100, 'hot: red, more while it pulses');
    const cold = { kind: 'value', label: 'OIL', text: '48°', cold: true };
    const blue = (cv) => { let n = 0; for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i + 2] > 200 && cv.d[i] < 150) n++; return n; };
    ok(blue(px(Object.assign({ warming: true }, cold))) > blue(px(cold)) + 20, 'warming: an arrow up');
}

const file = path.join(STAGE, 'edrive.json');
fs.writeFileSync(file, JSON.stringify({ t: Date.now(), kw: 20, soc: 64.5, rangeKm: 30 }));
const hv = new HvData({ file });
// a low tyre's warning: one line, each low wheel's pressure in red, the bar as wide as the line
{
    const it = { kind: 'tyrewarn', label: 'Low tyre pressure', wheels: [['RL', 2.4]] };
    eq(P.warnParts(it, 'Y', 'W', 'R'), [['Low tyre pressure: ', 'Y'], ['RL: ', 'W'], ['2.4 BAR', 'R']], 'the message: Low tyre pressure: RL: 2.4 BAR, the label yellow, the wheel white, the pressure red');
    const two = P.warnParts({ label: 'Low tyre pressure', wheels: [['RL', 2.1], ['RR', null]] }, 'Y', 'W', 'R').map((x) => x[0]).join('');
    eq(two, 'Low tyre pressure: RL: 2.1 BAR, RR: -- BAR', 'two wheels, one not read');
    const c = new Canvas(10, 10), w = P.panelSize([it]).w;
    ok(w > P.partsWidth(c, P.warnParts(it, 'Y', 'W', 'R'), 30) && w < P.TARGET.w, 'the bar fits the line: ' + w);
    const cv = new Canvas(P.TARGET.w, P.TARGET.h), r = P.panelRect([it]);
    P.drawPanel(cv, r.x, r.y, [it]);
}
hv.start();
ok(hv.soc() === 64.5 && hv.power() === 20, 'charge and power from eDrive');
ok(hv.powerShown() === 20, 'the first shown power is the reading');
fs.writeFileSync(file, JSON.stringify({ t: Date.now(), kw: 40, soc: 64.5 }));
setTimeout(() => {
    const a = hv.powerShown();
    ok(a > 20 && a <= 40, 'eased toward a new reading: ' + a);
    hv.want({ power: true, soc: false });
    setTimeout(() => {
        const w = JSON.parse(fs.readFileSync('/tmp/mgu-edrive-wanted.json', 'utf8'));
        ok(w.power === true && w.soc === false && Date.now() - w.t < 2000, 'WANTED says the power is shown');
        // eDrive 2.9: the battery's limits; a new file is seen at once (the folder watched), not at the next look
        fs.writeFileSync(file + '.tmp', JSON.stringify({ t: Date.now(), kw: 55, soc: 64, limitOut: 110, limitIn: 45 }));
        fs.renameSync(file + '.tmp', file);
        const seenAt = Date.now();
        hv.once('change', () => {
            ok(Date.now() - seenAt < 60 && hv.power() === 55, 'a new file seen at once (' + (Date.now() - seenAt) + ' ms)');
            ok(hv.limits().out === 110 && hv.limits().in === 45, 'the battery\'s limits from eDrive');

            hv.stop();
            console.log('panel: ' + checks + ' checks pass');
            process.exit(0);
        });
    }, 300);
}, 150);
