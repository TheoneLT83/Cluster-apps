'use strict';
/* The camera request over the car's sleep (app/recorder.js camCheck): shown, the car sleeps, asked again with a new
 * cookie; the car's own parking view waited out; a request released meanwhile not asked again. */
const assert = require('assert');
const net = require('net');
let now = 1e12, timers = [], n = 0;
const realNow = Date.now;
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { id: ++n, at: now + (ms || 0), fn, unref() { return t; }, ref() { return t; } }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
global.setInterval = () => ({ unref() {} });
net.connect = () => { const e = new (require('events').EventEmitter)(); e.setEncoding = () => {}; e.destroy = () => {}; e.write = () => {}; return e; };
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); for (let i = 0; i < 60; i++) await Promise.resolve(); };
async function run(ms) {
    const end = now + ms;
    for (;;) {
        await settle();
        const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!t) break;
        timers = timers.filter((x) => x !== t);
        now = Math.max(now, t.at);
        t.fn();
    }
    now = end;
    await settle();
}
const S = (a, m, p) => ({ application: a, mode: m, perspective: p });
const DR = S('DR_ACTIVE', 'MODE_MOSAIK', 7), OFF = S('OFF', 'FIXED_CAMERA', 0), EMPTY = S('SIGNAL_UNFILLED', 'SIGNAL_UNFILLED', 255);
const car = { state: OFF, up: true, cookies: 0, asks: [], detached: [], direct: [], takes: true };
const val = (f) => ({ getValue: () => (car.up ? Promise.resolve(f()) : Promise.reject(new Error('Service unavailable'))) });
const icam = { currentState: val(() => car.state), clientAttach: () => Promise.resolve({ cookie: ++car.cookies }),
    clientDetach: (a) => { car.detached.push(a.cookie); return Promise.resolve(); },
    changeState: (a) => { car.asks.push(a.cookie); if (car.takes && a.cookie === car.cookies) car.state = DR; return Promise.resolve(); } };
const xv = { CurrentState: val(() => car.state), DegradationDriveRecorder: val(() => 0), changePerspective: (a) => {
    const s = a.xView3DState; car.direct.push(`${s.application}/${s.mode}`); if (s.application === 'OFF') car.state = OFF; return Promise.resolve(); } };
let tried = 0;
const builders = { buildAndInitTypedProxy: (name) => {
    if (/ICAM2Proxy/.test(name)) return Promise.resolve(icam);
    if (/XView3D/.test(name)) return Promise.resolve(xv);
    if (/SvsRecorderData/.test(name)) tried++;
    return Promise.reject(new Error('waitUntilAvailable(x) timed out'));
} };
(async () => {
    const { create, VIEWS } = require('../app/recorder.js');
    const settings = { length: 1, autoCam: true, view: 7, views: VIEWS.map((v) => v.req), viewsChecked: VIEWS.map((v) => v.req).join(' ') + ' c2' };
    const rec = create({ someipBuilders: builders, log: process.env.LOG ? console.log : () => {}, settings, saveSettings: () => {} });
    rec.start();
    await run(20000);
    assert.ok(rec.status().camOk, 'shown at start');
    assert.deepStrictEqual(car.asks, [1]);
    // a restart after a plain start (only ICAM2Proxy has asked): given back, the unit still in DR mode asked itself
    rec.setRestart(true);
    await run(20000);
    assert.deepStrictEqual(car.detached, [1]);
    assert.deepStrictEqual(car.direct, ['OFF/BIRDSEYE_VIEW'], 'restart after a plain start: the unit itself asked once');
    rec.setRestart(false);
    await run(20000);
    assert.ok(rec.status().camOk, 'on again after a plain start');
    car.asks = [2]; car.detached = []; car.direct = [];
    // the car's own parking view: waited out, nothing asked
    car.state = S('TOPREARVIEW', 'AUTOMATIC_CAMERA', 0);
    await run(60000);
    assert.deepStrictEqual(car.asks, [2], 'parking view: not asked');
    car.state = DR;
    await run(20000);
    assert.ok(rec.status().camOk);
    // the car sleeps (the service gone), wakes with the camera unit off: a new cookie, asked again
    car.up = false; car.state = EMPTY;
    await run(90000);
    assert.deepStrictEqual(car.asks, [2], 'asleep: not asked');
    car.up = true; car.state = OFF;
    await run(40000);
    assert.deepStrictEqual(car.detached, [2], 'the old cookie given back');
    assert.deepStrictEqual(car.asks, [2, 3], 'asked again with a new cookie');
    assert.ok(rec.status().camOk, 'recording again');
    // wakes with a unit that answers nothing until a client attaches: attached once
    car.up = false; await run(40000);
    car.up = true; car.state = EMPTY;
    await run(80000);
    assert.deepStrictEqual(car.asks, [2, 3, 4], 'attached once when it stays empty');
    assert.ok(rec.status().camOk);
    // left standing, the unit empty and taking nothing: one ask, not one after another
    car.takes = false; car.up = false; await run(40000);
    car.up = true; car.state = EMPTY; await run(600000);
    assert.strictEqual(car.asks.length, 4, 'one ask a sleep');
    assert.strictEqual(rec.status().camMsg, 'Waiting for the car\'s cameras');
    // the head unit restarts: the cameras given back; a unit still in DR mode is asked itself, and nothing asks for them again
    car.takes = true; car.state = OFF;
    await run(60000);
    assert.ok(rec.status().camOk, 'recording before the restart');
    let asks = car.asks.length, given = car.detached.length;
    car.direct = [];
    rec.setRestart(true);
    await run(3000);
    assert.strictEqual(car.detached.length, given + 1, 'restart: the cookie given back');
    assert.deepStrictEqual(car.direct, ['OFF/FIXED_CAMERA'], 'restart: the unit itself asked once, the OFF state it showed before');
    await rec.setView(7);
    await run(60000);
    assert.strictEqual(car.asks.length, asks, 'restart: not asked again');
    assert.strictEqual(car.state, OFF);
    // called off: recording again
    rec.setRestart(false);
    await run(20000);
    assert.strictEqual(car.asks.length, asks + 1, 'on again: asked');
    assert.ok(rec.status().camOk, 'on again: recording');
    // a parking view at the restart is the car's own: left alone
    car.state = S('TOPREARVIEW', 'AUTOMATIC_CAMERA', 0); car.direct = [];
    rec.setRestart(true);
    await run(20000);
    assert.deepStrictEqual(car.direct, [], 'restart: the car\'s own view left');
    car.state = OFF;
    rec.setRestart(false);
    await run(20000);
    asks = car.asks.length;
    // released: nothing asked any more
    await rec.release();
    car.takes = true; car.state = OFF;
    await run(120000);
    assert.strictEqual(car.asks.length, asks, 'released: not asked');
    // a service this car never offers: looked for ever less often
    assert.ok(tried < 12, 'svsData tried ' + tried + ' times in ' + Math.round((now - 1e12) / 60000) + ' min');
    Date.now = realNow;
    console.log('recorder: ok');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
