// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* in_use.js: the cameras' state is read while the car is in use, not once it is locked and left. node tools/test_in_use.js */
const assert = require('assert');
const { watchInUse } = require('../app/in_use.js');

let h = null;
const log = { info() {}, warn() {} };
const inUse = watchInUse({ watch: (iface, id, handlers) => { h = handlers; return Promise.resolve({}); } }, log);
const say = (s) => h.VehicleCondition({ statusConditionVehicle: s });
assert.strictEqual(inUse(), true, 'before the car has said anything');
[['FAHREN', true], ['PARKEN_BN_IO', false], [15, false], ['SIGNAL_UNBEFUELLT', false], ['WOHNEN', true], [3, false], [8, true], [2, false], [10, true]]
    .forEach(([s, want]) => { say(s); assert.strictEqual(inUse(), want, String(s)); });
const none = watchInUse({ watch: () => Promise.reject(new Error('not there')) }, log);
assert.strictEqual(none(), true, 'a car that does not send it');
console.log('in use: ok');
