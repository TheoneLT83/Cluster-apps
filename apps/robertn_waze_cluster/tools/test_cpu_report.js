'use strict';
/**
 * app/cpu_report.js: the CPU report measured (shortened here), written to the log: the processes by their share of a
 * core and their busiest threads, the layers drawn, this app's own time and its timers' lag; a second start while one
 * runs does nothing.
 *
 *   node tools/test_cpu_report.js
 */
const assert = require('assert');
const path = require('path');
const { CpuReport, count } = require(path.join(__dirname, '..', 'app', 'cpu_report.js'));

let checks = 0;
const ok = (c, msg) => { checks += 1; assert(c, msg); };
const lines = [];
const r = new CpuReport({ ms: 1500, log: { info: (s) => lines.push(s), warn: (s) => lines.push('WARN ' + s) } });
count('full.widget', 1000);   // before the report: not counted
ok(!r.busy(), 'idle until started');
r.start();
r.start();   // a second tap
ok(r.busy() && /Measuring/.test(r.statusText()), 'measuring');
const until = Date.now() + 1200;
const burn = () => { let x = 0; for (let i = 0; i < 2e6; i++) x += Math.sqrt(i); return x; };
const spin = setInterval(() => { if (Date.now() < until) { burn(); count('hud.panel', 4096); } }, 20);
setTimeout(() => {
    clearInterval(spin);
    ok(!r.busy() && /Save logs/.test(r.statusText()), 'done: ' + r.statusText());
    const text = lines.join('\n');
    ok(/cpu report: over \d+ s; .* load; % of one core:/.test(text), 'the processes\' header');
    ok(/cpu report:   [\d.]+% node/.test(text), 'this process among them');
    ok(/layers drawn \(a second\): hud\.panel [\d.]+x \d+ KB/.test(text) && !/full\.widget/.test(text), 'the layers drawn while measuring only');
    ok(/this app: [1-9]\d*% of one core \(user \d+%, system \d+%\); its timers late \d+ ms on average, [1-9]\d* ms at most/.test(text), 'this app\'s own time and lag: ' + text.split('\n').pop());
    ok(lines.filter((l) => /measuring for/.test(l)).length === 1, 'one report for two taps');
    console.log('cpu report: ' + checks + ' checks pass');
}, 3000);
