// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* call_state.js: which phone calls take the cluster from the fullscreen map. */
const assert = require('assert');
const { CallState, callOf } = require('../app/call_state');

function make() {
    const t = { changes: 0, logs: [] };
    const signals = { watch: (i, n, h) => { t.got = h.aggregatedCallState; return Promise.resolve({ shutdown() {} }); } };
    t.c = new CallState({ signals, log: { info: (m) => t.logs.push(m), warn: (m) => t.logs.push(m) } });
    t.c.onChange(() => t.changes++);
    t.c.watch(true);
    return t;
}
const steps = (t, list) => list.map((v) => { t.got(v); return t.c.busy(); });

assert.strictEqual(callOf({ aggregatedCallState: 'ACTIVE' }), 2);
let t = make();
assert.deepStrictEqual(steps(t, ['DISCONNECTED', 'INCOMING', 'ACTIVE', 'HELD', 'DISCONNECTED', 'DIALING', 'ACTIVE', 'DISCONNECTED']),
    [false, true, false, false, false, true, false, false], 'only while it rings or dials');
assert.strictEqual(t.changes, 4);
t = make();
assert.deepStrictEqual(steps(t, ['ACTIVE', 'ACTIVE']), [false, false], 'a call the car still reports');
assert.strictEqual(t.changes, 0);
assert.deepStrictEqual(steps(t, ['INCOMING', 'ACTIVE']), [true, false], 'the next call, its end never reported');
assert.deepStrictEqual(steps(t, [{ aggregatedCallState: 3 }, '?']), [true, false], 'an unknown value gives the map back');
t.got('INCOMING');
t.c.watch(false);
assert.strictEqual(t.c.busy(), false);
console.log('test_call: ok');
