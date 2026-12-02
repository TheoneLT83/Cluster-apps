'use strict';
/**
 * app/cpu_report.js: the CPU report measured (shortened here), written to the log: the processes by their share of a
 * core, the layers drawn, this app's functions by their own time.
 *
 *   node tools/test_cpu_report.js
 */
const assert = require('assert');
const path = require('path');
const { CpuReport, count, functions } = require(path.join(__dirname, '..', 'app', 'cpu_report.js'));

let checks = 0;
const ok = (c, msg) => { checks += 1; assert(c, msg); };
// a profile's functions by self time, the profiler's own entries apart
const f = functions({ nodes: [{ id: 1, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } }, { id: 2, callFrame: { functionName: 'drawPanel', url: '/x/cluster_panel.js', lineNumber: 9 } }],
    samples: [1, 2, 2], timeDeltas: [1000, 2000, 3000] });
ok(f.total === 6 && f.rows[0].key === 'drawPanel cluster_panel.js:10' && f.rows[0].ms === 5, 'self time by function: ' + JSON.stringify(f.rows));

const lines = [];
const r = new CpuReport({ ms: 1500, log: { info: (s) => lines.push(s), warn: (s) => lines.push('WARN ' + s) } });
count('full.widget', 1000);   // before the report: not counted
ok(!r.busy(), 'idle until started');
r.start();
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
    ok(/this app: busy [\d.]+% of its time/.test(text) && /% burn test_cpu_report\.js:/.test(text), 'this app\'s functions, the busiest named');
    console.log('cpu report: ' + checks + ' checks pass');
}, 2200);
