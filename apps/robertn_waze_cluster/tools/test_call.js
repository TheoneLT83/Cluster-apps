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
    [false, true, true, true, false, true, true, false], 'a call from its start to its end');
assert.strictEqual(t.changes, 4);
t = make();
assert.deepStrictEqual(steps(t, ['ACTIVE', 'ACTIVE']), [false, false], 'a call from before: not counted');
assert.strictEqual(t.changes, 0);
assert.deepStrictEqual(steps(t, ['HELD', 'ACTIVE', 'DISCONNECTED']), [true, true, false], 'counted once it changes');
t = make();
assert.deepStrictEqual(steps(t, ['ACTIVE', 'DISCONNECTED', 'ACTIVE']), [false, false, true], 'the next call counts');
t = make();
assert.deepStrictEqual(steps(t, ['INCOMING', 'ACTIVE']), [true, true], 'ringing at the start counts');
t = make();
assert.deepStrictEqual(steps(t, ['?', 'ACTIVE', '?']), [false, false, false], 'an unknown value is passed over');
assert.deepStrictEqual(steps(t, ['INCOMING', '?']), [true, false], 'an unknown value gives the map back');
t = make();
steps(t, ['DISCONNECTED', 'INCOMING']);
t.c.watch(false);
assert.strictEqual(t.c.busy(), false);
t.c.watch(true);
assert.deepStrictEqual(steps(t, [2]), [false], 'watched anew: the first value again');
console.log('test_call: ok');
