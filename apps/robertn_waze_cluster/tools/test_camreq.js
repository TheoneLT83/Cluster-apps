'use strict';
/* app/turnview_camreq.js: the front camera asked at once when the widget starts showing it, not after a wait. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../app/turnview_camreq.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camreq-'));
const file = path.join(dir, 'showing');
let t = 0;
const timers = [];
const setTimer = (fn, ms) => { timers.push({ at: t + ms, fn }); };
const run = (ms) => {
    const end = t + ms;
    for (;;) {
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > end) break;
        const x = timers.shift(); t = x.at; x.fn();
    }
    t = end;
};
let view = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: 1 };
const proxy = { CurrentState: { getValue: () => view } };
const cam = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/XView3D/.test(n) ? Promise.resolve(proxy) : Promise.reject(new Error('no'))) },
    showingFile: file, cookieFile: path.join(dir, 'cookie'), now: () => t, setTimer });
(async () => {
    fs.writeFileSync(file, 'front\n');
    const mtime = fs.statSync(file).mtime.getTime();
    t = mtime;
    cam.start();
    await new Promise((r) => setImmediate(r));
    let at = null;
    cam.on('change', (s) => { if (s.state === 'on' && at === null) at = t - mtime; });
    for (let i = 0; i < 20 && at === null; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(at !== null && at <= 1000, 'on within 1 s (' + at + ' ms)');
    console.log('ok   the camera\'s front view seen within 1 s of the widget showing it (' + at + ' ms)');
    // Side view: the left camera asked (view 3) at once, and on once the ECU shows it
    const asked = [];
    let sv = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: 1 };
    const icam = { currentState: { getValue: () => sv }, changeState: (a) => { asked.push(a.desiredState.perspective); sv = Object.assign({}, sv, { perspective: a.desiredState.perspective }); return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 7 }), clientDetach: () => Promise.resolve() };
    const cam2 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: path.join(dir, 'cookie'), now: () => t, setTimer });
    fs.utimesSync(file, new Date(t), new Date(t));
    cam2.start();
    cam2.side('left');
    let st2 = null;
    cam2.on('change', (s) => { st2 = s; });
    for (let i = 0; i < 120 && !(st2 && st2.state === 'on'); i++) { run(100); await new Promise((r) => setImmediate(r)); fs.utimesSync(file, new Date(t), new Date(t)); }
    assert(asked[0] === 3 && st2 && st2.state === 'on' && /left camera on/.test(st2.text), 'the left camera asked and on: ' + JSON.stringify([asked, st2]));
    console.log('ok   side view: the left camera alone asked (view 3) and on');
    // Drive recorder's all cameras (view 7) already on: another app's view, never asked over (camcluster draws no front from 7)
    const asked3 = [];
    const dr = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: 7 };
    const icam3 = { currentState: { getValue: () => dr }, changeState: (a) => { asked3.push(a.desiredState.perspective); return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 8 }), clientDetach: () => Promise.resolve() };
    const cam3 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam3) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: path.join(dir, 'cookie'), now: () => t, setTimer });
    fs.utimesSync(file, new Date(t), new Date(t));
    cam3.start();
    let st3 = null;
    cam3.on('change', (s) => { st3 = s; });
    for (let i = 0; i < 200; i++) { run(100); await new Promise((r) => setImmediate(r)); fs.utimesSync(file, new Date(t), new Date(t)); }
    assert(asked3.length === 0 && st3 && st3.state === 'refused' && /another app/.test(st3.text), 'view 7 left alone, nothing asked: ' + JSON.stringify([asked3, st3]));
    console.log('ok   Drive recorder\'s all cameras (view 7) on: never asked over (another app has the cameras, 1.7.3)');
    // Side view without camcluster (no showing file): the right camera asked all the same
    fs.rmSync(file, { force: true });
    const asked4 = [];
    let s4 = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: 7 };
    const icam4 = { currentState: { getValue: () => s4 }, changeState: (a) => { asked4.push(a.desiredState.perspective); s4 = Object.assign({}, s4, { perspective: a.desiredState.perspective }); return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 9 }), clientDetach: () => Promise.resolve() };
    const cam4 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam4) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: path.join(dir, 'cookie'), now: () => t, setTimer });
    cam4.start();
    cam4.side('right');
    let st4 = null;
    cam4.on('change', (s) => { st4 = s; });
    for (let i = 0; i < 120 && !(st4 && st4.state === 'on'); i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(asked4[0] === 4 && st4 && /right camera on/.test(st4.text), 'the right camera asked without camcluster: ' + JSON.stringify([asked4, st4]));
    console.log('ok   side view without camcluster: the right camera asked (view 4) and on');
    assert(cam4.sideOn(), 'sideOn while the right camera shows');
    console.log('ok   sideOn() while the side asked for is the ECU\'s view');
    // a claim a stopped copy left is given back; a side never given: the claim made anew once
    fs.writeFileSync(path.join(dir, 'cookie5'), '41');
    const detached = [], asked5 = [];
    let attaches = 0;
    const s5 = { application: 'DR_STANDBY', mode: 'MODE_MOSAIK', perspective: 7 };
    const icam5 = { currentState: { getValue: () => s5 }, changeState: (a) => { asked5.push(a.desiredState.perspective); return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 50 + ++attaches }), clientDetach: (a) => { detached.push(a.cookie); return Promise.resolve(); } };
    const cam5 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam5) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: path.join(dir, 'cookie5'), now: () => t, setTimer });
    cam5.start();
    cam5.side('left');
    for (let i = 0; i < 100; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(detached[0] === 41, 'the stale claim given back: ' + JSON.stringify(detached));
    assert(attaches === 2 && detached.indexOf(51) >= 0 && asked5.length >= 6 && !cam5.sideOn(), 'claimed anew after 3 tries: ' + JSON.stringify([attaches, detached, asked5]));
    assert(fs.readFileSync(path.join(dir, 'cookie5'), 'utf8') === '52', 'the new claim kept for the next start');
    console.log('ok   a stopped copy\'s claim given back; the left camera never given: the camera claimed anew, the new claim kept');
    // reverse (a parking view) while Side view wants the right camera: nothing asked, our claim given back; asked
    // once the parking view ends
    const asked6 = [], detached6 = [];
    let s6 = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: 1 };
    const icam6 = { currentState: { getValue: () => s6 }, changeState: (a) => { asked6.push(a.desiredState.perspective); s6 = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: a.desiredState.perspective }; return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 60 }), clientDetach: (a) => { detached6.push(a.cookie); return Promise.resolve(); } };
    const cam6 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam6) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: null, now: () => t, setTimer });
    cam6.start();
    cam6.side('right');
    for (let i = 0; i < 30; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(cam6.sideOn() && asked6.length === 1, 'the right camera on: ' + JSON.stringify(asked6));
    s6 = { application: 'TOPREARVIEW', mode: 'AUTOMATIC_CAMERA', perspective: 0 };
    for (let i = 0; i < 100; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(asked6.length === 1 && detached6[0] === 60 && cam6.status().state === 'refused' && !cam6.status().attached,
        'nothing asked in reverse, the claim given back: ' + JSON.stringify([asked6, detached6, cam6.status()]));
    console.log('ok   reverse (a parking view): Side view asks nothing and gives the camera back');
    s6 = { application: 'DR_STANDBY', mode: 'MODE_MOSAIK', perspective: 7 };
    for (let i = 0; i < 30; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(asked6.length === 2 && asked6[1] === 4 && cam6.sideOn(), 'asked again after reverse: ' + JSON.stringify(asked6));
    console.log('ok   the parking view over: the right camera asked again');
    // the ECU not ready (SIGNAL_UNFILLED, its camera service gone): 3 tries, then no claims made anew; asked again
    // once it is ready
    const asked7 = [];
    let attaches7 = 0, s7 = { application: 'SIGNAL_UNFILLED', mode: 'SIGNAL_UNFILLED', perspective: 255 };
    const icam7 = { currentState: { getValue: () => s7 }, changeState: (a) => { asked7.push(a.desiredState.perspective); if (s7.perspective !== 255) s7 = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: a.desiredState.perspective }; return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 70 + ++attaches7 }), clientDetach: () => Promise.resolve() };
    const cam7 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam7) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: null, now: () => t, setTimer });
    cam7.start();
    cam7.side('left');
    for (let i = 0; i < 600; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(asked7.length === 3 && attaches7 === 1 && /not ready/.test(cam7.status().text), 'not ready: 3 tries, one claim: ' + JSON.stringify([asked7, attaches7, cam7.status()]));
    console.log('ok   the cameras not ready: 3 tries in a minute and no claim made anew');
    s7 = { application: 'DR_STANDBY', mode: 'MODE_MOSAIK', perspective: 7 };
    for (let i = 0; i < 20; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(asked7.length === 4 && asked7[3] === 3 && cam7.sideOn(), 'asked once ready: ' + JSON.stringify(asked7));
    console.log('ok   the cameras ready again: the left camera asked');
    // IterioDev 1.7.3: ICAM2Proxy takes none of our asks and XView3D is OFF: XView3D changePerspective asked
    // (DR_ACTIVE / 1 first); once its CurrentState is that, on via XView3D, the path remembered, and XView3D put back
    // to OFF when the period ends
    fs.writeFileSync(file, 'front\n');
    const asked8 = [], xv8 = [];
    let x8 = { application: 'OFF', mode: 'MODE_MOSAIK', perspective: 0 };
    const icam8 = { currentState: { getValue: () => ({ application: 'OFF', mode: 'MODE_MOSAIK', perspective: 0 }) },
        changeState: (a) => { asked8.push(a.desiredState.perspective); return Promise.resolve(); },
        clientAttach: () => Promise.resolve({ cookie: 80 }), clientDetach: () => Promise.resolve() };
    const xvp8 = { CurrentState: { getValue: () => x8 }, changePerspective: (a) => { xv8.push(a.xView3DState); x8 = Object.assign({}, a.xView3DState); return Promise.resolve(); } };
    const memo8 = path.join(dir, 'camreq.json');
    const cam8 = create({ someipBuilders: { buildAndInitTypedProxy: (n) => (/ICAM2Proxy/.test(n) ? Promise.resolve(icam8) : /XView3D/.test(n) ? Promise.resolve(xvp8) : Promise.reject(new Error('no'))) },
        showingFile: file, cookieFile: null, memoFile: memo8, now: () => t, setTimer });
    cam8.start();
    for (let i = 0; i < 600; i++) { run(100); await new Promise((r) => setImmediate(r)); fs.utimesSync(file, new Date(t), new Date(t)); if (cam8.status().state === 'on') break; }
    assert(asked8.join() === '1,1,1,5,2' && xv8.length >= 1 && xv8[0].application === 'DR_ACTIVE' && xv8[0].perspective === 1
        && /via XView3D/.test(cam8.status().text), 'XView3D path: ' + JSON.stringify([asked8, xv8, cam8.status()]));
    assert(JSON.parse(fs.readFileSync(memo8, 'utf8')).path === 'xv', 'XView3D path remembered');
    console.log('ok   ICAM2Proxy gives no front view, XView3D OFF: changePerspective DR_ACTIVE / 1, on via XView3D, remembered');
    fs.rmSync(file, { force: true });
    for (let i = 0; i < 400; i++) { run(100); await new Promise((r) => setImmediate(r)); }
    assert(x8.application === 'OFF' && cam8.status().state === 'idle', 'put back: ' + JSON.stringify([x8, cam8.status()]));
    console.log('ok   the period over: XView3D put back to OFF');
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('camreq: 12 checks pass');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
