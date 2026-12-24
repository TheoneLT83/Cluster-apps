'use strict';
/**
 * kit/runtime/mgu.js loop(): the frames of a software-drawn screen - the rate asked for in front, once a second under an
 * HMI popup, at once when in front again, the collector run only for frames drawn.
 *
 *   node tools/test_loop.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'kit', 'runtime', 'mgu.js'), 'utf8');
const body = /\n {8}(loop\(stateName, fps, fn\) \{[\s\S]*?\n {8}\}),\n/.exec(SRC)[1];
const COVERED_FPS = Number(/const COVERED_FPS = (\d+)/.exec(SRC)[1]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let checks = 0, front = true, gcs = 0;
const ok = (c, msg) => { checks += 1; assert(c, msg); };
const focus = [], log = { info() {}, error(what, e) { throw e || what; } };
const ui = { timing: { png: 0, push: 0 }, drawnImages: 0, hasFocus: () => front, onFocus: (fn) => focus.push(fn), onVisible() {}, isVisible: () => true };
const display = { active: () => false, onTick() {}, gpu: {} };
const setFront = (v) => { front = v; focus.forEach((fn) => fn('MAIN', v)); };
const make = Function('ui', 'display', 'log', 'COVERED_FPS', 'global', `return { ${body} };`);

(async () => {
    let n = 0, drawing = true;
    const loop = make(ui, display, log, COVERED_FPS, { gc: () => { gcs++; } }).loop('MAIN', 20, () => { n++; if (drawing) ui.drawnImages++; });
    await wait(600);
    ok(n >= 6 && n <= 14, 'in front: about the rate asked for, ' + n);
    ok(gcs >= 1 && gcs <= n / 3, 'collected every third frame drawn, ' + gcs);
    drawing = false; gcs = 0;
    await wait(300);
    ok(gcs === 0, 'nothing drawn: not collected');
    setFront(false);
    await wait(100);
    n = 0;
    await wait(1200);
    ok(n >= 1 && n <= 2, 'covered: once a second, ' + n);
    n = 0; setFront(true);
    await wait(30);
    ok(n >= 1, 'in front again: at once');
    loop.stop(); n = 0;
    await wait(120);
    ok(n === 0, 'stopped');
    console.log('loop: ' + checks + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
