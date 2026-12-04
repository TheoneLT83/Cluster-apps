// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* call_state.js: the call's state read, watched only when asked, told only when busy changes. */
const assert = require('assert');
const { CallState, callOf } = require('../app/call_state.js');

const log = { info() {}, warn() {} };
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
const IFACE = 'de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator';

(async () => {
    ok(callOf(0) === 0 && callOf('ACTIVE') === 2 && callOf({ aggregatedCallState: 'INCOMING' }) === 1 && callOf(7) === null, 'call states');
    const subs = [];
    const signals = { watch(iface, inst, fields) { const s = { iface, fields, down: false, shutdown() { this.down = true; } }; subs.push(s); return Promise.resolve(s); } };
    const send = (v) => subs.filter((s) => !s.down).forEach((s) => s.fields.aggregatedCallState(v));
    const c = new CallState({ signals, log });
    let told = 0;
    c.onChange(() => told++);
    ok(subs.length === 0, 'nothing watched before the map');
    c.watch(true); c.watch(true);
    ok(subs.length === 1, 'watched once');
    send('DISCONNECTED');
    ok(!c.busy() && told === 0, 'no call: not told');
    send('INCOMING');
    ok(c.busy() && told === 1, 'ringing: busy');
    send('ACTIVE');
    ok(c.busy() && told === 1, 'answered: still busy, not told again');
    send(0);
    ok(!c.busy() && told === 2, 'hung up');
    c.watch(false);
    await new Promise((r) => setTimeout(r, 0));
    ok(subs[0].down && !c.busy(), 'off: shut down');
    console.log('test_call: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
