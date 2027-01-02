// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* in_use.js: the cameras' state is read while the car is in use, not once it is locked and left; a restart of the head unit
 * is told from it going to sleep. node tools/test_in_use.js */
const assert = require('assert');
const { watchInUse, watchRestart } = require('../app/in_use.js');

let h = null;
const log = { info() {}, warn() {} };
const inUse = watchInUse({ watch: (iface, id, handlers) => { h = handlers; return Promise.resolve({}); } }, log);
const say = (s) => h.VehicleCondition({ statusConditionVehicle: s });
assert.strictEqual(inUse(), true, 'before the car has said anything');
[['FAHREN', true], ['PARKEN_BN_IO', false], [15, false], ['SIGNAL_UNBEFUELLT', false], ['WOHNEN', true], [3, false], [8, true], [2, false], [10, true]]
    .forEach(([s, want]) => { say(s); assert.strictEqual(inUse(), want, String(s)); });
const none = watchInUse({ watch: () => Promise.reject(new Error('not there')) }, log);
assert.strictEqual(none(), true, 'a car that does not send it');
const told = [];
watchRestart({ watch: (iface, id, handlers) => { assert.strictEqual(id, 'Front'); h = handlers; return Promise.resolve({}); } }, log, (on) => told.push(on));
['FULL_ON_USER_ON', 'SHUTDOWN_MODE_USER_OFF', 'WELCOME_SCREEN', 'RESET_MODE_USER_OFF', 15, 'SHUTDOWN_MODE_USER_OFF', 255, undefined].forEach((v) => h.powerStateDetailed(v));
assert.deepStrictEqual(told, [true], 'only the restart');
h.powerStateDetailed(99);
assert.deepStrictEqual(told, [true, false], 'on after all');
watchRestart({ watch: () => Promise.reject(new Error('not there')) }, log, () => assert.fail());
console.log('in use: ok');
