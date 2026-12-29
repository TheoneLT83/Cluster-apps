'use strict';
/**
 * Drive recorder - the car's cameras kept recording, a clip saved when asked; watch, lock, delete and copy clips to a
 * USB stick while parked. The recording and the clips are IterioDev's Drive Recorder player (the Store tool
 * iteriodev-drplay: mgu-driverec-rx keeps the cameras' last seconds, mgu-drplay lists, plays, locks, deletes and copies
 * the clips); recorder.js, player.js and meta.js are IterioDev's own modules, unchanged, used with their permission.
 *
 *   Record    recording or not, the seconds kept, the cameras (the views this car has), Save clip
 *   Clips     newest first; a clip opens it: the picture (the player's frame file, drawn by the GPU renderer), speed
 *             and time, play / pause, back / forward 10 s, its cameras, Lock, Delete, Copy to USB
 *   Settings  the clip length, Start with the car, the colour theme (every app's, kit/theme_share.js), the storage
 *             used, the status lines; IterioDev's credits
 *
 * Drawn in the look Cluster functions, Engine Config and Fault Scanner share (kit/look.js).
 *
 * Recording runs with the car (app.json autostart: background). The picture only while the car stands still.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const K = require('./kit/look');
const themes = require('./kit/themes');
const recorder = require('./recorder');
const { Player } = require('./player');
const meta = require('./meta');
const probe = require('./bookmark_probe');
const { quick } = require('./quick');

const W = 1600, H = 520;
const GO = K.GREEN, REC = '#e1001a';
const TABS = ['Record', 'Clips', 'Settings'];
const VIDEO_ID = 1, VIDEO_FILE = '/dev/shm/mgu-video-drplay';
// the player's usb-rw.sh makes the stick writable while this file is fresh (Copy to USB open or a copy running)
const USB_FLAG = '/dev/shm/oap-driverecorder-usb';
const CAM_NAMES = ['All', 'Front', 'Rear', 'Left', 'Right'];
const CAM_KEYS = ['all', 'front', 'rear', 'left', 'right'];
const CAMS = [[1, 2, 3, 4], [1, 2], [3, 4], [1], [2], [3], [4]];       // a clip's layout (player.js cams) -> its cameras
const PARKED_KMH = 1;
const ROWS = 6;
const ROW_H = 74, SWITCH_W = 66;
const CREDITS = 'Recording and playback: IterioDev\'s Drive Recorder player (github.com/IterioDev/car-apps), used with permission';

const pad = (n) => (n < 10 ? '0' : '') + n;
const clock = (s) => { s = Math.max(0, Math.floor(Number(s) || 0)); return Math.floor(s / 60) + ':' + pad(s % 60); };
const size = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.round((b || 0) / 1048576) + ' MB');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/* a clip id (YYYYMMDD_HHMMSS) -> "Today 13:42" | "Yesterday 18:05" | "28 Oct 09:15" */
function when(id) {
    const m = /^(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)/.exec(id || '');
    if (!m) return id || '';
    const d = new Date(+m[1], +m[2] - 1, +m[3]), now = new Date(), t = m[4] + ':' + m[5];
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - d) / 864e5);
    return days === 0 ? 'Today ' + t : days === 1 ? 'Yesterday ' + t : (+m[3]) + ' ' + MON[+m[2] - 1] + ' ' + t;
}

/* With or without the screen (the car's start): the recorder and the player tool. */
async function background(bg) {
    const { log, dataDir } = bg;
    const say = (...a) => log.info(a.map((x) => (typeof x === 'string' ? x : String(x && x.message || x))).join(' '));
    // the recorder's settings, in its own file (as IterioDev's app keeps them: driverec.json)
    const file = path.join(dataDir, 'driverec.json');
    let settings = { length: 1, buffer: true, autoCam: true };
    try { settings = Object.assign(settings, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { /* defaults */ }
    const saveSettings = () => { try { fs.writeFileSync(file, JSON.stringify(settings)); } catch (e) { say('settings not saved:', e); } };
    let someipBuilders = null;
    try { someipBuilders = require('oap-sdk').someipBuilders; } catch (e) { say('no SOME/IP builders:', e); }
    const rec = recorder.create({ someipBuilders, log: say, settings, saveSettings });
    // the cameras given back before the app exits (else BMW's own camera views can find the unit still in DR mode)
    mgu.onShutdown(() => rec.release());
    const player = new Player({ log: say });
    const speed = { kmh: null };
    player.on('up', () => { rec.tool = { up: true, full: player.full }; });
    player.on('down', () => { rec.tool = { up: false, full: false }; });
    player.on('clips', () => { rec.tool = { up: true, full: player.full }; });
    player.on('done', (d) => say('player: ' + d.cmd + ' ' + d.clip + ' ' + (d.ok ? 'ok' : 'failed') + ' ' + d.text));
    if (someipBuilders) {
        rec.start();
        // the cameras' state: what the recorder holds is counted from when they show the view asked for
        const watch = (iface, fields) => someipBuilders.buildAndInitTypedProxy(iface, '1', 10000)
            .then((p) => fields.forEach((f) => {
                if (p[f] && typeof p[f].subscribe === 'function') p[f].subscribe((v) => rec.camEvent(v, f === 'CurrentState' ? 'xv' : 'icam'));
            }))
            .catch((e) => { say('camera state ' + iface.split('.').pop() + ':', e); setTimeout(() => watch(iface, fields), 30000); });
        watch('de.bmw.dass.XView3D', ['CurrentState']);
        watch('de.bmw.infotainment.video.cameraproxy.ICAM2Proxy', ['currentState']);
    }
    player.connect();
    bg.signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
        statusCarSpeed2: (v) => { const k = v && v.speedVehicleCentreOfGravity; speed.kmh = typeof k === 'number' && k !== 65535 ? k / 64 : null; },
    }, log, { pollMs: 1000 }).catch((e) => say('speed:', e));
    return { rec, player, settings, saveSettings, speed };
}

/* Why the player tool is not up, as its start script says (the tool's start-state; none: not installed or not started),
 * read at most every 2 s: [head, line] for the Record page, or null. */
const START_STATE = '/run/iteriodev-drplay/start-state';
let whyAt = 0, why = null;
function playerWhy() {
    if (Date.now() - whyAt > 2000) {
        whyAt = Date.now();
        try { why = fs.readFileSync(START_STATE, 'utf8').trim() || null; } catch (e) { why = null; }
    }
    if (!why) return null;
    if (/^no clip folder/.test(why)) return ['Player waiting', 'No clip folder from the car yet: restart the head unit once'];
    if (/^the player ended/.test(why)) {
        const said = why.replace(/^the player ended \(exit \d+\):\s*/, '').replace(/^(mgu-drplay:|\[drplay\])\s*/, '');
        return ['Player restarting', (said && said !== why ? said.slice(0, 60) + ' - ' : '') + 'starts again in 30 s'];
    }
    if (/^no Drive recorder/.test(why)) return ['Player starting', 'It starts in a few seconds'];
    return ['Player waiting', why];
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, log } = ctx;
        const { rec, player, settings, speed } = ctx.background || await background(ctx);
        // what this unit says about storing Save clip on a 1-8 button (bookmark_probe.js), a few seconds after the page
        // is first shown
        probe.events(log, 'app', ctx.app); probe.events(log, 'hmi', ui.rhmi); probe.events(log, 'page', ui.comp('MAIN'));
        let looked = false;
        ui.onVisible((name, on) => {
            if (!on || looked) return;
            looked = true;
            setTimeout(() => probe.look(log, { roots: ['/usr/lib/oap-mainapp', path.resolve(__dirname, '..', '..')] }).catch((e) => log.warn('1-8 look: ' + e)), 5000);
        });
        let page = 0, open = null, copying = false, top = 0, metaOf = { id: null, m: null };
        const parked = () => typeof speed.kmh === 'number' && speed.kmh < PARKED_KMH;
        const clipOf = (id) => player.clips.find((c) => c.id === id) || null;
        const gpu = () => (ctx.display && ctx.display.gpu && ctx.display.gpu.native ? ctx.display.gpu : null);
        const go = (fn) => () => { fn(); return render(); };

        /* ---- the parts of a page ---- */
        // the target the controller is on: its row is the blade
        let on = null;
        // Save clip can be stored on a 1-8 button from here (quick.js)
        const store = quick({ app: ctx.app, log, save: () => { rec.save(); render(); } });
        if (ctx.onFocusTarget) ctx.onFocusTarget((key) => { if (key === 'save') store.offer(); if (key !== on) { on = key; render(); } });
        /* o: main (lit), busy, key, confirm (a second press within 5 s does it) */
        const armed = {};
        const button = (cv, x, y, w, h, label, run, o) => {
            if (!cv.own) return;                // elsewhere the HMI's bar has the button
            const live = o.confirm && Date.now() - (armed[o.key] || 0) < 5000;
            const act = !o.confirm ? run : () => { armed[o.key] = live ? 0 : Date.now(); return live ? run() : render(); };
            K.button(cv, G, x, y, w, h, live ? 'Confirm' : label, act, o.key, { main: o.main || live, busy: o.busy });
            // it can't be pressed now: the controller stays on it
            if (o.busy && o.key === on) cv.target(x, y, w, h, () => null, o.key, 0, 'line');
        };
        /* Words side by side, the chosen one over a line of light: list [[words, run, chosen, key]]. */
        const sides = (cv, x, y, w, h, list, busy) => {
            const bw = w / list.length;
            K.ramp(cv, x, y + h - 1, w, 1, K.R.pale, 0.4);
            list.forEach(([s, run, sel, key], i) => {
                const bx = x + i * bw;
                if (sel) { K.ramp(cv, bx + 6, y, bw - 12, h, K.R.red, busy ? 0.1 : 0.28); K.ramp(cv, bx + 6, y + h - 3, bw - 12, 3, K.R.redLine, busy ? 0.4 : 0.95); }
                K.text(cv, s, bx + bw / 2, y + h / 2 + 9, 25, busy ? K.white(0.4) : sel ? K.WHITE : K.SOFT, { align: 'center', bold: sel, max: bw - 14 });
                if (cv.own && (!busy || key === on)) cv.target(bx, y, bw, h, busy ? () => null : go(run), key, 0, 'line');
            });
        };
        const toggle = (cv, xr, cy, lit) => {
            const x = xr - SWITCH_W;
            cv.roundRect(x, cy - 4, SWITCH_W, 8, 4, K.white(0.16));
            if (lit) { K.glow(cv, x + SWITCH_W / 2, cy, 46, K.C.glow, 0.34); cv.roundRect(x, cy - 4, SWITCH_W - 13, 8, 4, K.C.accent); }
            cv.circle(lit ? xr - 13 : x + 13, cy, 14, lit ? K.WHITE : '#a3abb7');
        };
        /* A line that fills, f 0..1. */
        const fill = (cv, x, y, w, f, colour) => {
            cv.roundRect(x, y, w, 6, 3, K.white(0.14));
            if (f > 0) { cv.roundRect(x, y, Math.max(6, w * f), 6, 3, colour); K.glow(cv, x + w * f, y + 3, 26, colour, 0.5); }
        };
        const head = (cv, s, x, y, max) => K.text(cv, s, x, y, 34, K.WHITE, { bold: true, max });

        /* ---- Record ---- */
        function drawRecord(cv, t) {
            const s = rec.status(), going = s.vb === 'RECORDING', tool = player.up;
            const wait = !tool && playerWhy();
            const top = wait ? [wait[0], K.ORANGE] : !tool ? ['Player not running', K.RED] : s.vb === null ? ['Starting', K.DIM] : going ? ['Recording', K.WHITE] : ['Not recording', K.ORANGE];
            if (going && tool) { K.glow(cv, 52, 86, 40, REC, 0.7); cv.circle(52, 86, 12, REC); }
            K.text(cv, top[0], going && tool ? 84 : 38, 100, 42, top[1], { bold: true, max: 820 });
            const held = Math.round(s.filled || 0);
            K.text(cv, tool ? 'The last ' + held + ' s kept' : wait ? wait[1] : 'Install "Drive Recorder player" from the Store', 38, 144, 27, K.SOFT, { max: 880 });
            // the views this car has, the one recorded the blade
            const views = s.views || [], h = Math.min(264, views.length * 66), at = views.findIndex((v) => v.req === s.view);
            if (views.length) {
                K.rows(cv, views.map((v) => ({ k: 'view-' + v.req, a: v.label, run: cv.own && (!s.checking || on === 'view-' + v.req) ? (s.checking ? () => null : go(() => rec.setView(v.req))) : null })),
                    24, 166, 880, h, { pos: Math.max(0, at), show: at < 0 ? 0 : s.checking ? 0.4 : 1, untold: s.checking });
            }
            const y = 166 + h + 38;
            if (s.checking) K.text(cv, 'Checking which cameras this car records…', 38, y, 24, K.SOFT, { max: 880 });
            else if (s.camMsg && !s.camOk) {
                // a request under way in plain words (its cookie and the camera unit's words: Diagnostics)
                const m = String(s.camMsg);
                K.text(cv, /^cookie /.test(m) ? 'Waiting for the car\'s cameras' : m, 38, y, 24, K.ORANGE, { max: 880 });
            }
            K.text(cv, player.clips.length + ' clips · ' + size(player.total) + ' of 4 GB' + (player.full ? ' · full (locked clips)' : ''), 38, 502, 24, player.full ? K.ORANGE : K.DIM, { max: 880 });

            // Save clip: the seconds before and after, and what became of the last one
            const can = tool && going && (s.filled || 0) >= s.minBefore && s.lastState !== 'saving';
            const x = 990, w = 540;
            if (cv.own) {
                K.glow(cv, x + w / 2, 214, 260, K.C.glow, can ? 0.16 : 0);
                K.ramp(cv, x, 130, w, 168, can ? K.R.red : K.R.pale, can ? 0.42 : 0.07);
                K.ramp(cv, x, 295, w, 3, can ? K.R.redLine : K.R.pale, can ? 1 : 0.3);
                K.text(cv, 'Save clip', x + w / 2, 232, 54, can ? K.WHITE : K.DIM, { align: 'center', bold: true, max: w - 30 });
                if (can || on === 'save') cv.target(x, 130, w, 168, can ? go(() => rec.save()) : () => null, 'save', 0, 'line');
            }
            K.text(cv, s.before + ' s before · ' + s.after + ' s after', x + w / 2, 346, 28, K.SOFT, { align: 'center', max: w });
            const last = { saved: 'go', failed: 'warn', saving: 'busy' }[s.lastState];
            if (last) K.says(cv, x + 10, 412, Date.now() / 1000, s.lastClip.charAt(0).toUpperCase() + s.lastClip.slice(1), last, w - 10);
        }

        /* ---- Clips: the list, or a clip opened ---- */
        function drawClips(cv, t) {
            if (open && clipOf(open)) return drawViewer(cv, t, clipOf(open));
            open = null;
            const clips = player.clips;
            if (!player.up) { K.text(cv, 'The Drive Recorder player is not running. Install it from the Store.', 38, 110, 28, K.SOFT, { max: 1500 }); return; }
            if (!clips.length) { K.text(cv, 'No clips yet: Save clip on the Record tab.', 38, 110, 28, K.SOFT, { max: 1500 }); return; }
            top = Math.max(0, Math.min(top, clips.length - ROWS));
            clips.slice(top, top + ROWS).forEach((c, i) => {
                const y = 50 + i * ROW_H, key = 'clip-' + c.id, lit = on === key, base = y + 48, soft = lit ? K.white(0.88) : K.SOFT;
                if (lit) K.blade(cv, 24, y + 2, 1340, ROW_H - 6, 1, 0); else K.hair(cv, 38, y + ROW_H - 1, 1310, 0.17);
                if (cv.own && !c.pending) cv.target(24, y, 1340, ROW_H, go(() => { open = c.id; player.play(c.id, 0); }), key, 0, 'own');
                K.text(cv, when(c.id), 48, base, 32, c.pending ? K.DIM : K.WHITE, { bold: true, max: 350 });
                K.text(cv, clock(c.secs), 420, base, 28, soft, { lit: true });
                K.text(cv, c.pending ? 'saving…' : (CAMS[c.cams] || CAMS[0]).length === 4 ? 'all cameras' : (CAMS[c.cams] || []).map((n) => CAM_NAMES[n].toLowerCase()).join(' + '), 540, base, 26, soft, { max: 380 });
                K.text(cv, size(c.bytes), 1130, base, 26, soft, { align: 'right', lit: true });
                if (c.locked) K.text(cv, 'Locked', 1340, base, 25, K.ORANGE, { bold: true, align: 'right', max: 180 });
            });
            if (top > 0) button(cv, 1396, 54, 164, 70, 'Newer', go(() => { top = Math.max(0, top - ROWS); }), { key: 'up' });
            if (top + ROWS < clips.length) button(cv, 1396, 420, 164, 70, 'Older', go(() => { top += ROWS; }), { key: 'down' });
            K.text(cv, (top + 1) + '-' + Math.min(clips.length, top + ROWS) + ' of ' + clips.length, 1478, 284, 25, K.SOFT, { align: 'center', max: 164 });
        }

        function drawViewer(cv, t, c) {
            const st = player.state, mine = st.clip === c.id, playing = mine && st.state === 'playing';
            const pos = mine ? st.pos : 0, dur = mine && st.dur ? st.dur : c.secs;
            // the picture (left), or why there is none
            const vx = 24, vy = 46, vw = 1000, vh = 400;
            cv.fillRect(vx, vy, vw, vh, '#000000');
            const show = parked() && mine && ['playing', 'paused', 'ended'].indexOf(st.state) >= 0 && gpu() && cv.video;
            if (show) cv.video(VIDEO_ID, vx, vy, vw, vh, 0);
            else K.text(cv, !parked() ? 'Plays only while the car stands still' : !gpu() ? 'The picture needs the GPU renderer' : st.state === 'loading' ? 'Loading…' : '',
                vx + vw / 2, vy + vh / 2 + 9, 28, K.SOFT, { align: 'center', max: vw - 60 });
            // speed and time at the position (the clip's metadata)
            if (metaOf.id !== c.id) { metaOf = { id: c.id, m: null }; recorder.REC_DIRS.forEach((d) => ['', '/locked'].forEach((sub) => { const f = d + sub + '/' + c.id + '_Metadata.json'; if (!metaOf.m && fs.existsSync(f)) metaOf.m = meta.load(f); })); }
            const at = metaOf.m ? meta.at(metaOf.m, c.secs, pos) : null;
            K.text(cv, when(c.id) + (at ? '   ' + at.time + '   ' + Math.round(at.kmh) + ' km/h' : ''), 28, 498, 27, K.WHITE, { bold: true, lit: true, max: 560 });
            // the time line
            const f = dur ? Math.max(0, Math.min(1, pos / dur)) : 0;
            fill(cv, vx, 456, vw, f, K.C.accent);
            K.text(cv, clock(pos) + ' / ' + clock(dur), vx + vw - 4, 498, 25, K.SOFT, { align: 'right', lit: true });

            // the controls (right)
            const L = 1060, R = 1564, gap = 14, w3 = (R - L - 2 * gap) / 3, w2 = (R - L - gap) / 2;
            const b = (x, y, w, label, fn, o) => button(cv, x, y, w, 56, label, go(fn), o);
            b(L, 48, w3, '-10 s', () => player.seek(Math.max(0, pos - 10)), { key: 'back' });
            b(L + w3 + gap, 48, w3, playing ? 'Pause' : 'Play', () => (playing ? player.pause() : mine && st.state !== 'ended' ? player.resume() : player.play(c.id, 0)), { main: true, key: 'play' });
            b(L + 2 * (w3 + gap), 48, w3, '+10 s', () => player.seek(pos + 10), { key: 'fwd' });
            const cams = CAMS[c.cams] || CAMS[0];
            if (cams.length > 1) sides(cv, L, 122, R - L, 54, [0].concat(cams).map((n) => [CAM_NAMES[n], () => player.cam(n), mine && st.cam === n, 'cam-' + n]));
            if (!copying) {
                b(L, 200, w2, c.locked ? 'Unlock' : 'Lock', () => player.lock(c.id, !c.locked), { main: c.locked, key: 'lock' });
                b(L + w2 + gap, 200, w2, 'Delete', () => { player.remove(c.id); player.stop(); open = null; }, { key: 'del', confirm: true });
                b(L, 274, R - L, 'Copy to USB', () => { copying = true; player.askUsb(); }, { key: 'copy' });
            } else {
                const stick = player.stick, there = stick && stick.label;
                K.text(cv, there ? 'USB: ' + stick.label + ' · ' + size(stick.free) + ' free' : 'Put a USB stick in…', L + 4, 216, 25, there ? K.WHITE : K.SOFT, { lit: !!there, max: R - L });
                ['all'].concat(cams.map((n) => CAM_KEYS[n])).forEach((k, i) => b(L + (i % 3) * (w3 + gap), 232 + Math.floor(i / 3) * 68, w3,
                    k === 'all' ? 'As recorded' : CAM_NAMES[CAM_KEYS.indexOf(k)] + ' MP4', () => player.copy(c.id, k), { key: 'cp-' + k, busy: !there || !!copyNow }));
                b(L, 372, w3, 'Done', () => { copying = false; }, { key: 'cp-done' });
                if (copyNow) {
                    K.text(cv, 'Copying ' + (copyNow.pct || 0) + ' %' + (copyNow.text ? ' · ' + copyNow.text : ''), L + w3 + gap + 8, 396, 24, K.WHITE, { max: R - L - w3 - gap - 8 });
                    fill(cv, L + w3 + gap + 8, 412, R - L - w3 - gap - 8, Math.min(1, (copyNow.pct || 0) / 100), K.C.accent);
                }
            }
            if (lastDone && Date.now() - lastDone.at < 6000) K.says(cv, L, 482, 0, (lastDone.ok ? 'Done: ' : 'Failed: ') + lastDone.cmd + (lastDone.text ? ' (' + lastDone.text + ')' : ''), lastDone.ok ? 'go' : 'warn', R - L - w3 - gap);
            b(R - w3, 444, w3, 'Back', () => { player.stop(); open = null; copying = false; }, { key: 'close' });
        }
        let copyNow = null, lastDone = null;
        player.on('copy', (c) => { copyNow = c.pct >= 100 ? null : c; });
        player.on('done', (d) => { lastDone = Object.assign({ at: Date.now() }, d); if (d.cmd === 'copy') copyNow = null; });

        /* ---- Settings ---- */
        function drawSettings(cv, t) {
            const s = rec.status(), x = 24, w = 800;
            K.text(cv, 'Clip length', x + 14, 74, 29, K.WHITE, { bold: true, max: 330 });
            K.text(cv, 'seconds before + after the tap', x + w - 10, 74, 22, K.DIM, { align: 'right', max: 430 });
            sides(cv, x, 86, w, 54, recorder.LENGTHS.map(([b, a], i) => [b + ' + ' + a + ' s', () => rec.setLength(i), settings.length === i, 'len-' + i]));
            // a tap anywhere on the row
            const auto = on === 'auto', y = 158;
            if (auto) K.blade(cv, x, y, w, 72, 1, 0); else K.hair(cv, x + 14, y + 75, w - 20, 0.17);
            K.text(cv, 'Start with the car', x + 14, y + 33, 29, K.WHITE, { bold: true, max: 640 });
            K.text(cv, 'the cameras record from the car\'s start', x + 14, y + 61, 22, auto ? K.white(0.85) : K.DIM, { max: 640 });
            toggle(cv, x + w - 18, y + 36, s.autoCam);
            if (cv.own) cv.target(x, y, w, 72, go(() => {
                settings.autoCam = !s.autoCam; if (ctx.background && ctx.background.saveSettings) ctx.background.saveSettings();
                if (settings.autoCam) rec.setView(settings.view);
            }), 'auto', 0, 'own');
            K.text(cv, 'Storage', x + 14, 278, 29, K.WHITE, { bold: true, max: 300 });
            K.text(cv, size(player.total) + ' of 4 GB', x + w - 10, 278, 25, player.full ? K.ORANGE : K.SOFT, { align: 'right', max: 400 });
            fill(cv, x + 14, 294, w - 24, Math.min(1, (player.total || 0) / 4294967296), player.full ? K.ORANGE : K.C.accent);
            K.text(cv, 'the oldest unlocked clips are replaced', x + 14, 328, 22, K.DIM, { max: w - 24 });
            // the colour theme every app has (kit/theme_share.js)
            const now = ctx.settings.get('theme') || 'm_tricolour';
            K.text(cv, 'Colour theme', x + 14, 382, 29, K.WHITE, { bold: true, max: w });
            sides(cv, x, 394, w, 54, themes.ids().map((id) => [themes.THEMES[id].name, () => ctx.settings.set('theme', id), now === id, 'theme-' + id]));

            const rx = 880, rw = 690;
            head(cv, 'Status', rx + 14, 76, rw);
            K.text(cv, 'Player: ' + (player.up ? 'running ' + (player.version || '') : 'not running'), rx + 14, 118, 24, player.up ? K.SOFT : K.RED, { max: rw - 20 });
            (s.lines || []).slice(0, 7).forEach((l, i) => { K.hair(cv, rx + 14, 132 + i * 46, rw - 30, 0.14); K.text(cv, String(l), rx + 14, 163 + i * 46, 21, K.DIM, { lit: true, max: rw - 20 }); });
            K.text(cv, CREDITS, 800, 500, 20, K.DIM, { align: 'center', lit: true, max: 1540 });
        }

        let usbAt = 0;
        async function render() {
            const t = ctx.theme(), cv = ctx.canvas(W, H);
            // without the renderer the plain colour: the room's picture would be scaled by the CPU for each frame
            if (cv.own) K.stage(cv, t); else { K.use(t.id); cv.clear(t.bg); }
            [drawRecord, drawClips, drawSettings][page](cv, t);
            G.frame(cv, t, TABS, page, [rec.status().vb === 'RECORDING' && { text: 'REC', color: REC }]);
            return ui.image('MAIN_GFX', cv);
        }
        // the frame file named to the renderer while a clip is open; the USB stick asked for and kept writable while copying
        setInterval(() => {
            try {
                const g = gpu();
                if (g) { if (open && parked()) g.video(VIDEO_ID, VIDEO_FILE); else g.dropVideo(VIDEO_ID); }
                if (open && !parked() && player.state.state === 'playing') player.pause();
                rec.active = true;
                if ((copying || copyNow) && Date.now() - usbAt >= 3000) {
                    usbAt = Date.now();
                    try { fs.writeFileSync(USB_FLAG, usbAt + '\n'); } catch (e) { /* another uid's file */ }
                    if (!(player.stick && player.stick.label)) player.askUsb();
                }
            } catch (e) { log.warn('tick: ' + e); }
        }, 500);
        ctx.onTab((i) => { page = i; if (i !== 1 && open) { player.stop(); open = null; copying = false; } return render(); });
        ctx.loop('MAIN', 4, render);
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
