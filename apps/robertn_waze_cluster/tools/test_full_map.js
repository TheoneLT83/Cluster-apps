// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The fullscreen map (app/full_map.js) against the cluster renderer on the host with fake displays
 * (native/cluster-render test/host_service): over the Map view, the speed in place of BMW's on the left, the page
 * and the song's timeline in place of BMW's widget on the right, the gear by BMW's D, the oil and coolant bottom left,
 * a hybrid's charge bottom right; a low tyre's alert over the page; nothing over BMW's turn signals; nothing exclusive; Waze hosted between the dials, windows cut over BMW's dial rings; a layer drawn again
 * only when what it shows changed; the speed at most SPEED_HZ a second, the page's values WIDGET_HZ (another page at
 * once); everything dropped on close. Also the fuel used now from the
 * injection counter (app/fuel_use.js), the album art's decoding (app/cover_art.js) and CarPlay's art file
 * (app/now_playing.js).
 *
 *   make -C native/cluster-render build/host/host_service
 *   node apps/robertn_waze_cluster/tools/test_full_map.js native/cluster-render/build/host/host_service
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

const HERE = path.join(__dirname, '..');
const REPO = path.join(HERE, '..', '..');
// the app's modules as the package has them: javascript/ with kit/ beside them
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-full-'));
fs.cpSync(path.join(REPO, 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
['full_map.js', 'm_look.js', 'm_logo.js', 'cpu_report.js', 'cluster_panel.js', 'm_gear.js', 'fuel_use.js', 'cover_art.js', 'jpeg_decoder.js', 'now_playing.js'].forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.copyFileSync(path.join(REPO, 'native', 'cluster-render', 'js', 'cluster_render_client.js'), path.join(STAGE, 'cluster_render_client.js'));
const F = require(path.join(STAGE, 'full_map.js'));
const ML = require(path.join(STAGE, 'm_look.js'));
const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
const logos = require(path.join(STAGE, 'm_logo.js'));
const { ClusterRender } = require(path.join(STAGE, 'cluster_render_client.js'));
const { FuelUse, LITRES } = require(path.join(STAGE, 'fuel_use.js'));
const { decode, SIZE, CoverArt } = require(path.join(STAGE, 'cover_art.js'));
const { fromCarPlay } = require(path.join(STAGE, 'now_playing.js'));

let checks = 0;
const ok = (cond, msg) => { checks++; assert(cond, msg); };
const eq = (a, b, msg) => { checks++; assert.deepStrictEqual(a, b, msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms) {
    for (let t = 0; t < ms; t += 20) { if (cond()) return true; await sleep(20); }
    return cond();
}
const quiet = { info() {}, warn() {}, error() {} };

/* A PNG of w x h, RGB, each pixel from px(x, y) -> [r, g, b]. */
function png(w, h, px) {
    const raw = Buffer.alloc(h * (w * 3 + 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = px(x, y), o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
    const chunk = (kind, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(kind, 'ascii'), data, Buffer.alloc(4)]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* Power & torque's fills glide to their values. */
async function glide() {
    const rects = new Map(), sent = [];
    const cr = { on() {}, connect() {}, cutout() {}, host() {}, unhost() {}, asset: () => ({}), bind() {}, animate() {}, drop(r) { rects.delete(r); }, close() {}, pixels: (r, b) => !b,
        effect: (o) => { const r = {}; rects.set(r, o); return r; }, image: (o) => { const r = {}; rects.set(r, o); return r; }, uniform: (r, k, v) => { if (k === 'u_fill') sent.push([r, v[0]]); } };
    const fm = new F.FullMap({ log: quiet, cr });
    const want = (page, power) => fm.update({ speed: 87, unit: 'km/h', page, widgetKey: page + power, widget: { power: { power, powerMax: 400, torque: 0, torqueMax: 600 } } });
    want('power', 0);
    sent.length = 0;
    want('power', 200);
    eq(sent, [], 'a new value: not at once');
    await until(() => !fm.gliding, 2000);
    const v = sent.map((x) => x[1]);
    ok(v.length > 3 && v.every((x, i) => !i || x > v[i - 1]) && v[v.length - 1] === 0.5, 'it glides there: ' + v.join(' '));
    want('power', 300);
    fm.close();
    ok(!fm.gliding, 'closed: no more steps');
}

/* When the panel's layers are shown: at once where nothing can be loaded unseen; else once loaded, or REVEAL_MS on. */
async function reveal() {
    const run = (props) => {
        const on = {}, seen = [], made = [];
        const cr = Object.assign({ on(n, f) { on[n] = f; }, connect() {}, cutout() {}, host() {}, unhost() {}, asset: () => ({}), bind() {}, animate() {}, drop() {}, close() {}, pixels: (r, b) => !b,
            uniform() {}, effect: (o) => { made.push(o); return o; }, image: (o) => { made.push(o); return o; }, set: (r, o) => seen.push([r.target, o.visible]) }, props);
        const fm = new F.FullMap({ log: quiet, cr });
        fm.update({ speed: 50, unit: 'km/h' });
        ok(made.filter((o) => o.target === 'panel').every((o) => o.visible === false && o.preload === true) && made.some((o) => o.target === 'map' && o.visible === undefined), 'the panel\'s layers made hidden, the cover not');
        on.ready();
        return { fm, on, seen, made };
    };
    const old = run({}), id8 = run({ preload: true, backend: 'id8' }), lit = run({ preload: true }), stuck = run({ preload: true });
    ok(old.fm.shown && id8.fm.shown && old.seen.length && old.seen.every(([t, v]) => t === 'panel' && v), 'a renderer without preload, iDrive 8: shown at once');
    ok(!lit.fm.shown && !lit.seen.length, 'else not yet');
    lit.on.target('panel', 'lingering', '', '');
    ok(lit.fm.shown, 'the panel on screen already: at once');
    const n = lit.made.length;
    lit.fm.update({ speed: 50, unit: 'km/h', soc: 50 });
    ok(lit.made.length === n + 1 && lit.made[n].visible === undefined, 'a layer made later: visible');
    stuck.on.target('panel', 'waiting', 'foreign', '');
    await sleep(F.REVEAL_MS + 100);
    ok(stuck.fm.shown, 'never loaded: shown anyway');
    const gone = run({ preload: true });
    gone.on.target('panel', 'loaded', '', '');
    gone.fm.close();
    await sleep(F.READY_MS + 100);
    ok(!gone.seen.length, 'turned off while it loads: nothing shown');
    [old, id8, lit, stuck].forEach((x) => x.fm.close());
}

/* Asked for and not on the cluster: said, taken off and sent again by itself; not while BMW or another app has its place. */
async function retry() {
    const kept = F.RETRY_MS.slice();
    F.RETRY_MS.fill(60);
    const run = () => {
        const on = {}, calls = [], logs = [], problems = [], live = new Set();
        const made = (o) => { const r = { o }; live.add(r); return r; };
        const cr = { ready: false, preload: true, on(n, f) { on[n] = f; }, connect() { calls.push('connect'); }, close() { calls.push('close'); this.ready = false; }, cutout() {}, host: () => calls.push('host'), unhost() {},
            asset: made, font: made, text: made, effect: made, image: made, set() {}, setText() {}, bind() {}, animate() {}, uniform() {}, drop(r) { live.delete(r); }, pixels: (r, b) => !b };
        const log = { info: (m) => logs.push(m), warn: (m) => logs.push(m) };
        const fm = new F.FullMap({ log, cr, onProblem: () => problems.push(fm.problem()) });
        const up = () => { cr.ready = true; cr.texts = true; on.ready(); };
        fm.update({ speed: 50, unit: 'km/h' });
        up();
        return { fm, on, calls, logs, problems, live, up, cr };
    };
    const a = run(), n = a.live.size;
    a.on.target('panel', 'waiting', '', 'refused: busy');
    eq([a.fm.problem(), a.calls.splice(0)], [null, ['connect', 'host']], 'not there yet: nothing said');
    ok(await until(() => a.calls.length, 1000), 'too long: sent again');
    eq([a.calls.splice(0), a.fm.problem(), a.fm.shown], [['close', 'connect', 'host'], { why: 'The cluster did not show it (refused: busy)', wait: false, tries: 1 }, false], 'closed, connected, hosted; the reason for the page');
    a.up();
    eq(a.live.size, n, 'the same layers and fonts, none left over');
    eq(a.fm.problem().tries, 1, 'connected: not there yet, still said');
    a.on.target('panel', 'loading', '', '');
    a.on.target('panel', 'shown', 'us', '');
    a.on.hosting('map', { state: 'live' });
    eq([a.fm.problem(), a.problems.length, a.logs[a.logs.length - 1]], [null, 2, 'fullscreen map: on the cluster after try 1'], 'there: said once, the page clear');
    await sleep(150);
    eq(a.calls, [], 'and left alone');
    // the renderer forgets a host it refused: without a new try the map would stay small
    a.on.refused('host', 0, 'no room');
    ok(await until(() => a.calls.length, 1000) && a.fm.problem().why === 'The map did not go fullscreen (no room)' && a.fm.problem().tries === 2, 'the map refused: sent again, the tries counted on');
    a.fm.close();
    a.calls.length = 0;
    await sleep(150);
    eq([a.calls, a.fm.problem()], [[], null], 'turned off: no more tries');
    for (const [what, act] of [['BMW\'s own question', (x) => x.on.target('panel', 'waiting', '', 'slot locked')], ['BMW\'s pop-up', (x) => x.on.target('panel', 'waiting', 'stock', 'a stock pop-up shows in its place')],
        ['another app', (x) => x.on.target('panel', 'waiting', 'foreign', 'slot in use')], ['the cluster away', (x) => x.on.target('panel', 'unavailable', '', 'display service not available')],
        ['the renderer away', (x) => { x.cr.ready = false; x.on.disconnected(); }]]) {
        const x = run();
        act(x);
        x.calls.length = 0;
        await sleep(200);
        ok(!x.calls.includes('connect') && x.fm.problem() && x.fm.problem().wait && x.logs.filter((m) => /not on the cluster/.test(m)).length === 1, what + ': said once, nothing sent again');
        x.fm.close();
    }
    const q = run();
    q.cr.quarantine = 'x'; q.cr.ready = false; q.on.disconnected();
    q.calls.length = 0;
    await sleep(150);
    eq(q.calls, [], 'kept off by the renderer\'s loss guard: no try');
    q.fm.close();
    kept.forEach((v, i) => { F.RETRY_MS[i] = v; });
}

/* The cluster takes the panel for its own question (an M car's M1 or M2): nothing of ours moves, nothing sent. */
async function question() {
    const calls = [], on = {};
    const cr = { ready: true, on(n, f) { on[n] = f; }, connect() {}, cutout() {}, host: (t) => calls.push('host ' + t), unhost: (t) => calls.push('unhost ' + t), asset: () => ({}), bind() {}, animate() {}, close() {},
        drop: () => calls.push('drop'), pixels: (r, b) => !b, effect: (o) => { calls.push('layer ' + o.target); return {}; }, image: (o) => { calls.push('layer ' + o.target); return {}; }, uniform() {} };
    const fm = new F.FullMap({ log: quiet, cr });
    fm.update({ speed: 50, unit: 'km/h', m: true });
    calls.length = 0;
    on.target('panel', 'waiting', '', 'slot locked');
    await sleep(500);
    eq(calls, [], 'the cluster its own meanwhile: the map not moved between the dials, no card');
    fm.close();
    F.setM(false);
}

function offline() {
    // the layout: the speed where BMW's sits, left of the middle; the page in the engine speed's dial on the right;
    // below BMW's turn signals (the top 80); the corners in theirs; all on the panel
    const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const rects = [F.SPEED_RECT, F.WIDGET_RECT, F.TIMELINE, F.CORNER_RECT, F.SOC_RECT];
    ok(F.SPEED_RECT.x + F.SPEED_RECT.w < F.W / 2 && F.WIDGET_RECT.x > F.W / 2, 'the speed on the left, the page on the right');
    ok([F.SPEED_RECT, F.WIDGET_RECT].every((r) => r.y >= 80), 'clear of the turn signals');
    ok(rects.every((r) => inside(r, { x: 0, y: 0, w: F.W, h: F.H })), 'all on the panel');
    ok(F.CORNER_RECT.x < 200 && F.SOC_RECT.x > F.W - 200 && F.SOC_RECT.y > 600, 'oil bottom left, the charge bottom right');
    ok(F.drawGear === undefined && F.GEAR_RECT === undefined, 'no gear layer: one by BMW\'s D leaves a black box in D');
    ok(inside(F.TIMELINE, F.WIDGET_RECT), 'the timeline on the page');
    {
        // the Check Control window: a cut-out over BMW's pop-up while the cluster lists a message, gone after
        const cuts = [], cr = { on() {}, connect() {}, cutout: (t, r) => cuts.push([t, r]) };
        const m = new F.FullMap({ cr }); m._draw = () => {};
        m.update({}); m.update({ checkControl: true }); m.update({ checkControl: true }); m.update({ checkControl: false });
        eq(cuts, [['panel', F.CCM_WINDOW], ['panel', null]], 'check control: opened once, closed once');
        ok(inside(F.CCM_WINDOW, { x: 0, y: 0, w: F.W, h: F.H }) && !overlap(F.CCM_WINDOW, F.SPEED_RECT) && !overlap(F.CCM_WINDOW, F.WIDGET_RECT), 'check control: bottom middle, clear of the speed and the page');
    }
    eq(F.WIDGETS, ['media', 'fuel', 'tyres', 'trip', 'power'], 'the BC button\'s order');
    {
        // the ranges in miles with the speed in mph (miles), else in km
        const key = (trip, id) => JSON.parse(F.widgetParts('trip', { trip }).parts.find((q) => q.id === id).key)[1];
        eq([key({ range: 160.9344 }, 'range'), key({ range: 160.9344, miles: true }, 'range'), key({ miles: true }, 'range'),
            key({ hybrid: true, evRange: 48.28, miles: true }, 'evRange'), key({ kind: 'bev', evRange: 48.28, miles: true }, 'evRange')],
        ['161 km', '100 mi', '-- mi', '30 mi', '30 mi'], 'the trip page\'s ranges: km, or miles with mph');
    }
    {
        // the trip and tyre pages: a value that changes draws its part again over the base, and the page is as drawn whole
        const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
        const m = new F.FullMap({ cr: { on() {} } });
        const cvs = [new Canvas(F.WIDGET_RECT.w, F.WIDGET_RECT.h), new Canvas(F.WIDGET_RECT.w, F.WIDGET_RECT.h)];
        let turn = 0, seed = 7;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
        const pick = (a) => a[Math.floor(rnd() * a.length)];
        const maybe = (v) => (rnd() < 0.15 ? null : v);
        const bar = { unit: { fmt: (v) => v.toFixed(1), name: 'bar' } };
        const live = () => pick([null, { value: null, unit: 'l/100km', lph: rnd() * 3 }, { value: 0, unit: 'l/100km', lph: 0, coast: true }, { value: rnd() * 99, unit: 'l/100km', lph: 9 }]);
        const pages = [
            () => ({ page: 'trip', widget: { trip: { kind: pick(['ice', 'phev']), hybrid: rnd() < 0.5, oil: maybe(20 + rnd() * 120), coolant: maybe(20 + rnd() * 110),
                gearbox: maybe(20 + rnd() * 120), range: maybe(rnd() * 1200), evRange: maybe(rnd() * 90), fuel: { now: live(), average: { value: rnd() * 99, unit: 'l/100km' } } } } }),
            () => ({ page: 'fuel', widget: { fuel: { now: live(), average: maybe(1) && { value: rnd() * 99, unit: 'l/100km' } } } }),
            () => ({ page: 'trip', widget: { trip: { kind: 'bev', evRange: maybe(rnd() * 600), soc: maybe(rnd() * 100) } } }),
            () => {
                const k = ['FL', 'FR', 'RL', 'RR'], v = (lo, hi) => k.reduce((o, c) => { if (rnd() > 0.1) o[c] = lo + rnd() * (hi - lo); return o; }, {});
                return { page: 'tyres', widget: { tyres: Object.assign({ bar: rnd() < 0.15 ? {} : v(1.6, 3.4), target: v(2.2, 2.9), temp: rnd() < 0.5 ? v(-10, 90) : {},
                    low: k.filter(() => rnd() < 0.15) }, bar) } };
            }
        ];
        let same = 0, parts = 0, page = pages[0];
        for (let n = 0; n < 320; n++) {
            if (n % 40 === 0) page = pages[(n / 40) % pages.length];
            const w = page();
            if (rnd() < 0.6 && m.wlast) {
                // one value changes
                const t = w.widget.trip || w.widget.tyres || w.widget.fuel;
                if (t) Object.keys(t).forEach((key) => { if (rnd() < 0.7 && key !== 'unit') delete t[key]; });
            }
            const cv = cvs[turn = 1 - turn].clear([0, 0, 0, 0]);
            const before = m.wlast && m.wlast.key;
            m._widget(cv, w);
            if (before && before === m.wlast.key) parts++;
            const whole = new Canvas(cv.w, cv.h).clear([0, 0, 0, 0]);
            F.drawWidget(whole, w.page, w.widget, null);
            if (Buffer.compare(Buffer.from(whole.d), Buffer.from(cv.d)) === 0) same++;
        }
        eq(same, 320, 'drawn in parts, every page as drawn whole');
        ok(parts > 100, `most draws only the parts that changed (${parts})`);
        [pages[0](), pages[1](), pages[2](), pages[3]()].forEach((w) => {
            const rs = F.widgetParts(w.page, w.widget).parts.map((q) => q.rect);
            ok(rs.every((r) => inside(r, { x: 0, y: 0, w: F.WIDGET_RECT.w, h: F.WIDGET_RECT.h })), w.page + ': the parts on the page');
            ok(rs.every((a, i) => rs.every((b, j) => i === j || !overlap(a, b))), w.page + ': no part over another');
        });
    }

    {
        // cold: oil and coolant blue under 70 °C, gearbox oil under 50 °C, then white
        const col = (id, v) => JSON.parse(F.widgetParts('trip', { trip: { [id]: v } }).parts.find((q) => q.id === id).key)[2];
        const blue = col('oil', 20), white = col('oil', 90);
        ok(blue !== white, 'cold oil: another colour');
        eq([col('oil', 69), col('oil', 70), col('coolant', 69), col('coolant', 70), col('gearbox', 49), col('gearbox', 50)], [blue, white, blue, white, blue, white], 'blue until 70, 70 and 50 °C');
        // the readings stand beside each other whole: the widest left of the widest right
        const { Canvas } = require(path.join(STAGE, 'kit', 'canvas')), cv = new Canvas(F.WIDGET_RECT.w, F.WIDGET_RECT.h);
        const p = F.widgetParts('trip', { trip: { range: 1999, fuel: { now: { value: 88.8, unit: 'l/100km' }, average: { value: 88.8, unit: 'l/100km' } } } }).parts;
        p.forEach((q) => {
            // drawn alone: nothing of it out of its rectangle, so nothing is cut
            q.draw(cv.clear([0, 0, 0, 0]));
            let out = 0;
            for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) {
                if (cv.d[(y * cv.w + x) * 4 + 3] > 40 && !(x >= q.rect.x && x < q.rect.x + q.rect.w && y >= q.rect.y && y < q.rect.y + q.rect.h)) out++;
            }
            eq(out, 0, q.id + ': whole, nothing cut');
        });
    }

    // the album art: a PNG cut to its middle square and scaled to SIZE
    const pic = decode(png(400, 300, (x) => (x < 50 || x >= 350 ? [255, 0, 0] : [0, 0, 255])));
    eq([pic.w, pic.h, pic.rgba.length], [SIZE, SIZE, SIZE * SIZE * 4], 'SIZE x SIZE RGBA');
    eq([pic.rgba[0], pic.rgba[2], pic.rgba[3]], [0, 255, 255], 'the middle square: the sides cut off');
    eq(decode(Buffer.from('not a picture')), null, 'not a picture: none');
    // CarPlay names the art's file with the song
    eq(fromCarPlay([{ key: 'TITLE', value: 'Song' }, { key: 'COVER_FILE', value: '/var/carplay/art.jpg\0' }]), { title: 'Song', artist: '', cover: '/var/carplay/art.jpg', carplay: true },
        'CarPlay\'s COVER_FILE: the art\'s file');

    // each page drawn without throwing, with values and without
    const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
    const draws = [['fuel', {}], ['fuel', { fuel: { now: { lph: 9, value: 45, unit: 'l/100km' }, average: { value: 8.1, unit: 'l/100km' } } }], ['media', { media: { title: 'A song with a very long title that does not fit', artist: 'Artist', art: pic } }], ['media', {}],
        ['tyres', { tyres: { bar: { FL: 2.4, FR: 2.5, RL: 2.1, RR: 2.6 }, target: { FL: 2.5, FR: 2.5, RL: 2.7, RR: 2.7 }, low: ['RL'] } }], ['tyres', {}],
        ['power', { power: { power: 180, powerMax: 250, powerPeak: 210, torque: 420, torqueMax: 500, torquePeak: 450, rpm: 4310 } }], ['power', {}],
        ['trip', { trip: { fuel: { now: { lph: 9, value: 7.5, unit: 'l/100km' }, average: { value: 8.1, unit: 'l/100km' } }, range: 420, gearbox: 84, drive: '1:12', hybrid: true, evRange: 31 } }],
        ['trip', {}]];
    const blank = () => new Canvas(F.WIDGET_RECT.w, F.WIDGET_RECT.h).clear([0, 0, 0, 0]);
    const lit = (cv) => { let n = 0; for (let i = 3; i < cv.d.length; i += 4) if (cv.d[i]) n++; return n; };
    draws.forEach(([page, data]) => { const cv = blank(); F.drawWidget(cv, page, data, null); ok(lit(cv) > 500, page + ' drawn'); });
    const tyres = draws[2][1];
    [{ kind: 'tyres', severity: 'red', title: 'Low tyre pressure RL', detail: 'Stop and check the tyres' },
        { kind: 'gearbox', severity: 'red', title: 'Gearbox hot', hero: '124°C', advice: 'Gearbox oil' }].forEach((a) => {
        const cv = blank();
        F.drawWidget(cv, 'media', tyres, a);
        // the banner red
        const o = (112 * cv.w + 60) * 4;
        ok(cv.d[o + 3] > 200 && cv.d[o] > cv.d[o + 2], a.kind + ' alert: its red banner over the page');
    });
    // the power bars fill from the bottom up
    const pw = blank();
    F.drawWidget(pw, 'power', { power: { power: 100, powerMax: 200, torque: 0, torqueMax: 500 } }, null);
    const at = (x, y) => pw.d[(y * pw.w + x) * 4 + 2];
    // the bars' fill is a layer of its own (FullMap._bar): the page draws only their empty tracks
    const px = (x, y) => pw.d[(y * pw.w + Math.round(x)) * 4 + 3];
    ok(px(F.rimX(220) - 15, 220) > 0 && px(F.rimX(220) - 154, 220) > 0 && px(F.rimX(220) - 80, 220) === 0 && px(F.rimX(220) + 6, 220) === 0,
        'power: its two bands along the dial\'s edge, a gap between them');
    ok(px(F.rimX(220) - 15, 220) > 0 && F.rimX(220) > F.rimX(F.BAND.top) + 40 && F.rimX(220) > F.rimX(F.BAND.bottom) + 30, 'the bands bent round the dial\'s corner');
    eq(F.BANDS.map((b, i) => Math.round(F.bandAt(i, F.rimX(220) - b.inset - b.w / 2, 220).d)), [14, 14], 'bandAt: across each band');
    eq([F.bandAt(0, 0, F.BAND.bottom).t, F.bandAt(0, 0, F.BAND.top).t], [0, 1], 'bandAt: up each band');
    const pv = F.POWER_VALUES, bx = F.WIDGET_RECT.x;
    ok(pv.x <= bx + F.rimX(F.BAND.top) - F.BANDS[1].inset + 4 && pv.x + pv.w <= 1920, 'the values\' layer holds both values');
    F.BANDS.forEach((b, i) => {
        const box = F.bandBox(i);
        // a value (up to 4 digits, size 28) right of its band, clear of the band to its right
        const right = i ? F.rimX(220) - F.BANDS[i - 1].inset - F.BANDS[i - 1].w * 1.3 : Infinity;
        ok(F.rimX(220) - b.inset + 18 + 4 * 16 < right, 'band ' + i + '\'s value clear of the next band');
        ok(bx + box.x + box.w < 1660, 'band ' + i + ' clear of the dial\'s eDRIVE');
        ok(/uniform float u_fill;/.test(F.bandFs(i)) && !/NaN|undefined/.test(F.bandFs(i)), 'band ' + i + '\'s shader');
    });
    [[{ oil: 96, coolant: 90 }, F.CORNER_RECT, F.drawCorner], [64, F.SOC_RECT, F.drawSoc]].forEach(([v, r, fn]) => {
        const cv = new Canvas(r.w, r.h).clear([0, 0, 0, 0]); fn(cv, v); ok(lit(cv) > 40, fn.name + ' drawn');
    });
    [{ speed: 87.4 }, { speed: null }, { speed: 251 }].forEach((v) => F.drawSpeed(new Canvas(F.SPEED_RECT.w, F.SPEED_RECT.h).clear([0, 0, 0, 0]), v));
    [{ elapsed: 0, total: 200 }, { elapsed: 144, total: 210 }, { elapsed: 900, total: 200 }].forEach((t) => F.drawTimeline(new Canvas(F.TIMELINE.w, F.TIMELINE.h).clear([0, 0, 0, 0]), t));
}

/* The art's file named before CarPlay writes it: read once it is there; a file that never comes: null, the reason logged. */
async function coverLater() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-cover-')), file = path.join(dir, 'cover_1.png'), warned = [];
    const art = new CoverArt({ log: { warn: (m) => warned.push(m) } });
    let got;
    art.load(file, (p) => { got = p; }, 'song a');
    setTimeout(() => fs.writeFileSync(file, png(40, 20, () => [200, 10, 10])), 500);
    ok(await until(() => got !== undefined, 4000) && got && got.w === SIZE, 'the art written after its name: read when it is there');
    got = undefined;
    art.load(path.join(dir, 'never.jpg'), (p) => { got = p; }, 'song b');
    ok(await until(() => got !== undefined, 8000) && got === null, 'a file that never comes: no picture');
    ok(warned.length === 1 && /ENOENT/.test(warned[0]), 'and one line of why: ' + warned[0]);
    fs.rmSync(dir, { recursive: true, force: true });
}

/* The fuel used now and on this drive; the 16-bit counter wraps. */
async function fuelUse() {
    const file = path.join(STAGE, 'trip.json');
    let kmh = 100, t = 0, raw = 65000;
    const watched = [], signals = { watch: (i, n, h) => { const w = { i, h, on: true }; watched.push(w); return Promise.resolve({ shutdown: () => { w.on = false; } }); } };
    const make = () => new FuelUse({ signals, log: quiet, speed: () => kmh, file });
    const fu = make(), up = () => watched.filter((w) => w.on).map((w) => w.i.split('.').pop());
    // secs seconds at lph litres an hour
    const go = (secs, lph) => { for (let i = 0; i < secs * 4; i++) { t += 250; raw += lph / 3600 / 4 / LITRES; fu.feed(Math.floor(raw) % 65536, t); if (i % 4 === 3) fu.tick(t); } };
    const near = (a, b, msg) => ok(Math.abs(a - b) <= b * 0.02, `${msg} (${a})`);
    fu.need({ page: true }); eq(up(), ['CDS2', 'KombiIF'], 'a page that shows it: the counter and the board computer watched');
    eq([fu.now(1), fu.average(true), fu.average(false)], [null, null, null], 'nothing sent yet: none');
    fu.need({ trip: true }); await sleep(0); eq(up(), ['CDS2'], 'the drive counted: the counter alone');
    go(30, 8);
    near(fu.now(t).lph, 8, 'l/h, across the wrap'); near(fu.now(t).value, 8, 'at 100 km/h: l/h is l/100 km');
    eq(fu.average(true), null, 'under 1 km: no average');
    go(90, 8); near(fu.average(true).value, 8, 'this drive\'s average');
    go(120, 16); near(fu.average(true).value, 12, 'the drive over both halves');
    const drove = fu.average(true).value;
    kmh = 0; go(600, 1.4);
    ok(Math.abs(fu.average(true).value - drove) < 0.05, 'ten minutes standing with the engine on: the average stays');
    kmh = 4; go(60, 2);
    ok(Math.abs(fu.average(true).value - drove) < 0.05, 'under 5 km/h: the average stays');
    kmh = 0; go(60, 1.4);
    eq(fu.now(t).value, null, 'standing: no distance'); near(fu.now(t).lph, 1.4, 'standing: l/h');
    kmh = 60; go(5, 0);
    ok(fu.now(t).coast && fu.now(t).value === 0, 'rolling with no fuel used');
    go(10, 8);
    near(fu.now(t + 700).lph, 8, 'a value a little late: the same');
    ok(fu.now(t + 1100).lph < 8 && fu.now(t + 1600).coast && fu.now(t + 1600).value === 0, 'the pedal let go, the counter quiet: down, and none after a second and a half');
    t += 3200; go(2, 8); near(fu.now(t).lph, 8, 'the pedal pressed again: the rate now, the quiet time not in it');
    // a busy head unit: the values of 700 ms at once
    let lo = 99, hi = 0;
    for (let i = 0; i < 20; i++) {
        for (let j = 0; j < 7; j++) { raw += 8 / 36000 / LITRES; fu.feed(Math.floor(raw) % 65536, t + 700 + j); }
        for (let j = 0; j < 7; j++) { const v = fu.now(t + 710 + j * 100).lph; if (i > 3) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
        t += 700;
    }
    ok(lo > 7.5 && hi < 8.5, `values several at once: steady (${lo} to ${hi})`);
    const used = fu.trip.l;
    fu.feed(65535, t += 100); fu.feed((Math.floor(raw) + 40000) % 65536, t += 100); raw += 8 * 200 / 3600000 / LITRES; fu.feed(Math.floor(raw) % 65536, t += 10);
    ok(fu.now(t).lph < 10 && fu.trip.l - used < 0.001, 'a value that is no reading: left out, of the drive too');
    go(3, 8);
    const before = fu.average(true).value, two = make();
    two.need({ trip: true }); ok(Math.abs(two.average(true).value - before) < 0.3, 'an app restart goes on with the drive');
    two.need({});
    fu.board({ consumptionAverage1BC1: 655, statusUnitOfMeasurementConsumptionBC: { name: 'VERBRAUCH_IN_L_S_100KM' } });
    eq(fu.average(false), { value: 65.5, unit: 'l/100km' }, 'the board computer\'s');
    fu.board({ consumptionAverage1BC1: 300, statusUnitOfMeasurementConsumptionBC: 2 });
    near(fu.average(true).value, 282.481 / before, 'in the car\'s unit: mpg');
    kmh = 0; t += 5 * 60000; fu.tick(t); ok(fu.average(true), 'a stop of 5 minutes: the same drive');
    t += 6 * 60000; fu.tick(t); eq(fu.average(true), null, 'over 10 minutes off: a new drive');
    fu.need({}); await sleep(0); eq(up(), [], 'not wanted: nothing watched');
    fu.need({ trip: true }); fu.tick(t); eq(fu.average(true), null, 'an old drive is not taken up again');
    // the words and the bar
    eq([F.fuelText(null), F.fuelText({ value: null, unit: 'l/100km', lph: 1.42 }), F.fuelText({ value: 7.96, unit: 'l/100km', lph: 8 })], ['-- l/100km', '1.4 l/h', '8.0 l/100km'], 'the words');
    eq([F.fuelLit(null), F.fuelLit({ value: null, unit: 'l/100km', lph: 1.4 }), F.fuelLit({ value: 15, unit: 'l/100km', lph: 9 }), F.fuelLit({ value: 0, unit: 'l/100km', lph: 0, coast: true })], [0, 1, 0.5, 0], 'the bar');
}

async function main() {
    await glide();
    await reveal();
    await retry();
    await question();
    offline();
    await coverLater();
    await fuelUse();
    const bin = process.argv[2] || path.join(REPO, 'native', 'cluster-render', 'build', 'host', 'host_service');
    const sock = path.join(os.tmpdir(), `woc-full-${process.pid}.sock`);
    const svc = spawn(bin, [sock], { stdio: ['pipe', 'pipe', 'ignore'] });
    await new Promise((r, no) => { svc.stdout.once('data', r); svc.once('error', no); svc.once('exit', (c) => no(new Error(bin + ' did not start: exit ' + c))); });
    // Waze's map on its own target, as waze-on-cluster draws it: told where the host puts it
    const waze = new ClusterRender('waze_on_cluster', sock);
    let placed = null;
    waze.on('host', (target, ev) => { if (target === 'map') placed = ev; });
    waze.connect();
    waze.video({ target: 'map', vw: 1088, vh: 480 });
    const cr = new ClusterRender('robertn_waze_cluster', sock);
    // the speed as a picture first (a service without text layers); its text layers at the end
    let noText = true;
    Object.defineProperty(cr, 'texts', { get() { return noText ? false : this._texts; }, set(v) { this._texts = v; }, configurable: true });
    const drawn = {};
    const pixels = cr.pixels.bind(cr);
    cr.pixels = (ref, rects, px) => { drawn[ref] = (drawn[ref] || 0) + 1; return pixels(ref, rects, px); };
    const made = {}, errors = [];
    const image = cr.image.bind(cr);
    cr.image = (o) => { const ref = image(o); made[ref] = o; return ref; };
    const layer = {};
    cr.on('layer', (ref, state) => { layer[ref] = state; });
    // the panel's states with their time, and the map's place on it
    const panel = [];
    let hostedAt = 0, reveals = 0;
    cr.on('target', (name, state) => { if (name === 'panel') panel.push([state, Date.now()]); });
    waze.on('host', (target, ev) => { if (target === 'map' && ev.into === 'panel') hostedAt = Date.now(); });
    cr.on('refused', (op, ref, reason) => errors.push(op + ': ' + reason));
    const fm = new F.FullMap({ log: quiet, cr, onShown: () => { reveals++; } });
    const base = { speed: 87.4, unit: 'km/h', page: 'tyres', pages: F.WIDGETS, widget: {}, widgetKey: 'a' };
    try {
        fm.update(base);
        const L = fm.layers;
        // turned on: the panel's scene loaded and drawn into unseen (BMW's widgets stay on), then shown whole
        ok(await until(() => panel.some((p) => p[0] === 'loaded'), 2000), 'the panel loaded first');
        ok(!fm.shown && !reveals && !hostedAt && layer[L.speed.ref] === 'hidden' && layer[L.widget.ref] === 'hidden', 'nothing on the panel yet, the map in its small place');
        ok(await until(() => L.speed && layer[L.speed.ref] === 'shown' && L.widget && layer[L.widget.ref] === 'shown', 3000), 'its layers shown on the panel');
        eq(Object.keys(L).sort(), ['cover', 'speed', 'speedshade', 'widget', 'wshade'], 'the speed and the page with their shades alone: no timeline off the media page');
        ok(await until(() => layer[L.cover.ref] === 'shown', 3000), 'the map slot covered black: BMW\'s map kept behind it');
        ok(Object.keys(L).filter((n) => n !== 'cover').every((n) => made[L[n].ref].target === 'panel' && !made[L[n].ref].exclusive), 'on the panel, nothing of BMW\'s hidden');
        await sleep(300);
        ok(await until(() => placed && placed.into === 'panel', 2000), 'Waze hosted on the panel between the dials');
        const when = (state) => (panel.find((p) => p[0] === state) || [])[1];
        eq([panel.map((p) => p[0]).filter((x) => x === 'loading' || x === 'loaded' || x === 'shown'), fm.shown, reveals], [['loading', 'loaded', 'shown'], true, 1], 'loaded, then shown, once');
        ok(when('shown') - when('loaded') >= F.READY_MS && hostedAt - when('shown') < 300, `shown whole: the map on it ${hostedAt - when('shown')} ms after`);
        eq([placed.x, placed.y, placed.w, placed.h], [F.MAP_HOST.x, F.MAP_HOST.y, F.MAP_HOST.w, F.MAP_HOST.h], 'at MAP_HOST');
        const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        ok(F.MAP_HOST.y <= 104 && F.MAP_HOST.x + F.MAP_HOST.w <= F.W - 160, 'from under the dials\' top numbers (the owner\'s line: top y 104), dial to dial');
        ok(!overlap(F.MAP_HOST, F.CORNER_RECT) && !overlap(F.MAP_HOST, F.SOC_RECT) && F.MAP_HOST.y + F.MAP_HOST.h <= 640, 'clear of the corners, down to BMW\'s bottom strip');
        ok([F.MAP_HOST.w, F.MAP_HOST.h, F.MAP_SRC.src_w, F.MAP_SRC.src_h].every((v) => v % 4 === 0), 'sizes a multiple of 4: it can go packed');
        ok(Math.abs(F.MAP_HOST.w / F.MAP_HOST.h - F.MAP_SRC.src_w / F.MAP_SRC.src_h) < 0.05, 'Waze not stretched');
        const once = Object.assign({}, drawn);
        fm.update(Object.assign({}, base));
        eq(drawn, once, 'nothing changed: nothing drawn again');
        // the page's values at most WIDGET_HZ a second, the last one drawn; another page at once
        await sleep(600);
        const w0 = drawn[L.widget.ref];
        ['x1', 'x2', 'x3', 'b'].forEach((k) => fm.update(Object.assign({}, base, { widgetKey: k })));
        ok(drawn[L.widget.ref] - w0 <= 1, 'four changes at once: drawn once now');
        ok(await until(() => fm.layers.widget.key === JSON.stringify(['tyres', 'b', null]), 1000), 'then the last one, when its turn comes');
        eq(drawn[L.speed.ref], once[L.speed.ref], 'the page alone drawn again');
        const w1 = L.widget.ref, wn = drawn[w1];
        fm.update(Object.assign({}, base, { page: 'power', widgetKey: 'b' }));
        ok(L.widget.ref === w1 && drawn[w1] === wn + 1, 'the BC button\'s next page: drawn at once, in the same layer');
        fm.update(Object.assign({}, base, { widgetKey: 'b' }));
        const sp = drawn[L.speed.ref];
        for (let i = 0; i < 20; i++) { fm.update(Object.assign({}, base, { speed: 90 + i, widgetKey: 'b' })); await sleep(10); }
        await sleep(400);
        ok(drawn[L.speed.ref] - sp <= 3 && drawn[L.speed.ref] > sp, 'the speed at most SPEED_HZ a second, the last one drawn (' + (drawn[L.speed.ref] - sp) + ' in 0.6 s)');
        // the song's timeline on the media page: drawn again each whole second, not in between
        const media = Object.assign({}, base, { page: 'media', widgetKey: 'b', song: { elapsed: 10.2, total: 200 } });
        fm.update(media);
        ok(L.timeline, 'the media page with a song: its timeline');
        const tl = drawn[L.timeline.ref];
        fm.update(Object.assign({}, media, { song: { elapsed: 10.8, total: 200 } }));
        eq(drawn[L.timeline.ref], tl, 'within the second: not drawn again');
        fm.update(Object.assign({}, media, { song: { elapsed: 11.1, total: 200 } }));
        eq(drawn[L.timeline.ref], tl + 1, 'the next second: drawn again');
        const bar = drawn[L.tbar.ref];
        fm.update(Object.assign({}, media, { song: { elapsed: 11.9, total: 200 } }));
        eq(drawn[L.tbar.ref], bar, 'the bar: not drawn again each second');
        fm.update(Object.assign({}, media, { song: { elapsed: 12.1, total: 200 } }));
        eq(drawn[L.tbar.ref], bar + 1, 'the bar: drawn again each BAR_S');
        fm.update(Object.assign({}, media, { page: 'trip' }));
        ok(!L.timeline && !L.tbar, 'another page: the timeline dropped');
        // the corners: a hybrid's charge; gone with it; a gear asked for draws nothing
        fm.update(Object.assign({}, media, { page: 'trip', gear: '4', oil: 95, coolant: 90, soc: 55 }));
        eq(Object.keys(L).sort(), ['corner', 'cover', 'soc', 'speed', 'speedshade', 'widget', 'wshade'], 'the corner and the charge shown, no gear');
        fm.update(Object.assign({}, media, { page: 'trip', gear: null, oil: 95, coolant: 90, soc: null }));
        eq(Object.keys(L).sort(), ['corner', 'cover', 'speed', 'speedshade', 'widget', 'wshade'], 'no battery: the charge dropped');
        // the speed Off: neither its number with BMW's line nor its shade; Mph: drawn again in its unit
        fm.update(Object.assign({}, media, { page: 'trip', oil: 95, coolant: 90, speed: null, unit: null }));
        // the shade's layer stays, drawn clear: the renderer hosts the map only while a layer of ours is over the host's rect
        eq(Object.keys(L).sort(), ['corner', 'cover', 'speedshade', 'widget', 'wshade'], 'speed off: the number and its line gone');
        eq(L.speedshade.key, 'clear', 'speed off: its shade drawn clear, its layer kept for the map');
        fm.update(Object.assign({}, media, { page: 'trip', oil: 95, coolant: 90, speed: 54.3, unit: 'mph' }));
        ok(L.speed && L.speedshade && /mph/.test(L.speed.key), 'mph: the speed again, in mph');
        // the route's end on the speed's line, the assistance moved up over it: with the speed, not without it
        const dest = { arrival: '14:32', left: '23 min', dist: '12 km' }, assist = { cruise: true, active: true, speed: 90 };
        fm.update(Object.assign({}, media, { page: 'trip', dest, assist }));
        ok(L.dest && made[L.dest.ref].y === F.DEST_RECT.y && L.assistup && !L.assist && made[L.assistup.ref].y === F.ASSIST_UP.y, 'a route: its end on the speed\'s line, the assistance over it');
        ok(F.DEST_RECT.y + F.DEST_RECT.h <= F.SPEED_RECT.y + F.LINE.y && !overlap(F.DEST_RECT, F.ASSIST_UP) && [F.WIDGET_RECT, F.CORNER_RECT, F.SOC_RECT, F.LOGO_RECT].every((r) => !overlap(F.DEST_RECT, r) && !overlap(F.ASSIST_UP, r)), 'over the line, clear of the rest');
        fm.update(Object.assign({}, media, { page: 'trip', dest: null, assist }));
        ok(!L.dest && L.assist && !L.assistup, 'no route: nothing, the assistance back in its place');
        fm.update(Object.assign({}, media, { page: 'trip', dest, speed: null, unit: null }));
        ok(!L.dest, 'speed off: the route\'s end gone with it');
        fm.update(Object.assign({}, media, { page: 'trip' }));
        // Hide logo on the cluster: black round the badge's cover, top middle, clear of the speed, the page and the corners
        fm.update(Object.assign({}, media, { page: 'trip', oil: 95, coolant: 90, hideLogo: true }));
        ok(L.logo && made[L.logo.ref].target === 'panel' && made[L.logo.ref].under_host === true, 'hidden logo: the black round its cover, under the map');
        ok([F.SPEED_RECT, F.WIDGET_RECT, F.CORNER_RECT, F.SOC_RECT].every((r) => !overlap(F.LOGO_RECT, r)) && F.LOGO_RECT.x + F.LOGO_RECT.w / 2 === F.W / 2,
            'the logo\'s black in the top middle, clear of the rest');
        const lc = new (require(path.join(STAGE, 'kit', 'canvas')).Canvas)(F.LOGO_RECT.w, F.LOGO_RECT.h);
        F.drawLogoCover(lc);
        const px = (x, y) => lc.d[(y * lc.w + x) * 4 + 3];
        ok(px(F.LOGO_RECT.w / 2, 10) === 255 && px(0, 10) === 0 && px(F.LOGO_RECT.w / 2, F.LOGO_RECT.h - 1) <= 2, 'black in its core, gone at its edges (the last row at most 2 of 255)');
        // the dials' 260 and 80 beside its lower corners (rows 50 on, 30 px in), the badge's dots (x 64 to 456, rows to 70)
        let clear = true, badge = true;
        for (let y = 50; y < F.LOGO_RECT.h; y++) for (let x = 0; x < 30; x++) clear = clear && px(x, y) === 0 && px(F.LOGO_RECT.w - 1 - x, y) === 0;
        for (let y = 0; y <= 70; y++) for (let x = 64; x <= 456; x++) badge = badge && px(x, y) === 255;
        ok(clear && badge, 'black over the badge, its sides in lower down, clear of the dials\' 260 and 80');
        fm.update(Object.assign({}, media, { page: 'trip', oil: 95, coolant: 90 }));
        ok(!L.logo, 'the logo shown: its black dropped');
        // the logo (m_logo.js): over the map, top middle, drawn once; gone while a camera shows
        const at = Object.assign({}, media, { page: 'trip', oil: 95, coolant: 90, mLogo: 'm5cs' });
        fm.update(at);
        const ml = L.mlogo;
        ok(ml && made[ml.ref].target === 'panel' && !made[ml.ref].under_host && drawn[ml.ref] === 1, 'the logo: over the map');
        ok([F.SPEED_RECT, F.WIDGET_RECT, F.DEST_RECT, F.ASSIST_UP].every((r) => !overlap(F.MLOGO_RECT, r)) && F.MLOGO_RECT.x + F.MLOGO_RECT.w / 2 === F.W / 2 &&
            F.mapFade(F.W / 2, F.MLOGO_RECT.y + F.MLOGO_RECT.h / 2) === 1, 'in the middle, on the map, clear of the rest');
        fm.update(Object.assign({}, at, { oil: 96 }));
        ok(L.mlogo === ml && drawn[ml.ref] === 1, 'its picture sent once');
        const mc = new (require(path.join(STAGE, 'kit', 'canvas')).Canvas)(F.MLOGO_RECT.w, F.MLOGO_RECT.h);
        logos.draw(mc, 'm', F.MLOGO_H);
        const mp = (x, y) => Array.from(mc.d.slice((y * mc.w + x) * 4, (y * mc.w + x) * 4 + 4));
        let ink = 0;
        for (let x = 0; x < mc.w; x++) if (mp(x, 32)[3] === 255) ink++;
        ok(ink > 20 && mp(0, 0)[3] === 0, 'M in the middle of its picture, nothing at the corner');
        eq(logos.LOGOS.map(([id]) => id).filter((id) => id !== 'off' && !(logos.picture(id, F.MLOGO_H).w <= F.MLOGO_RECT.w - 18)), [], 'every logo fits its place');
        const ids = logos.LOGOS.map(([id]) => id);
        eq(ids.length, new Set(ids).size, 'each logo once');
        eq('m m2 m2cs m3 m3cs m4 m4cs m4csl m5 m5cs m6 m8 x3m x4m x5m x6m m135i m235i m240i m340i m340d m440i m440d m550i m550d m760i m850i m40i m40d m50i m50d'
            .split(' ').filter((id) => !logos.isLogo(id)), [], 'one chosen in an earlier version is still there');
        fm.update(Object.assign({}, at, { mLogo: 'x3m' }));
        ok(L.mlogo && drawn[L.mlogo.ref] === 2 || L.mlogo.ref !== ml.ref, 'another logo: drawn again');
        fm.update(Object.assign({}, at, { mLogo: 'nonsense' }));
        ok(!L.mlogo, 'one it does not know: none');
        fm.update(at);
        fm.update(Object.assign({}, at, { cam: true }));
        ok(!L.mlogo, 'a camera in the map\'s place: no logo');
        fm.update(at);
        ok(L.mlogo, 'and back after it');
        fm.update(Object.assign({}, media, { page: 'trip', oil: 95, coolant: 90 }));
        ok(!L.mlogo, 'switched off: gone');
        // a long title moves in a layer of its own; a short one is the page's
        const song = (title) => Object.assign({}, media, { widgetKey: 't' + title, widget: { media: { title, artist: 'Artist' } } });
        fm.update(song('A song with a very long title that does not fit its place at all'));
        ok(L.title && fm.titleRef !== null, 'a long title: its own layer');
        const titled = L.title;
        fm.update(Object.assign(song('A song with a very long title that does not fit its place at all'), { song: { elapsed: 31, total: 200 } }));
        ok(L.title === titled, 'made once');
        fm.update(Object.assign(song('A song with a very long title that does not fit its place at all'), { cam: true }));
        ok(!L.title, 'a camera: gone');
        fm.update(song('A song with a very long title that does not fit its place at all'));
        ok(L.title, 'back after it');
        fm.update(song('Short'));
        ok(await until(() => !L.title && fm.titleRef === null, 2000), 'a short title: no layer, its picture dropped, as the page is drawn again');
        const keys = F.titleKeys(300);
        ok(keys[0][1] === 0 && keys[2][1] === 300 && keys[4][1] === 0 && keys.every((k, i) => !i || k[0] > keys[i - 1][0]), 'to its end and back');
        // an alert: over the page at once, the page back when it is dismissed
        const w2 = drawn[L.widget.ref];
        fm.update(Object.assign({}, media, { page: 'trip', alert: { kind: 'tyres', severity: 'amber', title: 'Low tyre pressure' } }));
        eq(drawn[L.widget.ref], w2 + 1, 'an alert: drawn at once');
        fm.update(Object.assign({}, media, { page: 'trip' }));
        eq([L.widget.key.indexOf('["trip"'), drawn[L.widget.ref]], [0, w2 + 2], 'dismissed: the page back at once');
        fm.close();
        await sleep(300);
        eq(Object.keys(fm.layers), [], 'closed: every layer dropped');
        // a service with text layers: the speed as its base picture and two text layers (outline, fill), no speed picture
        noText = false;
        fm.update(base);
        await until(() => cr.ready, 3000);
        if (cr.texts) {
            const T = fm.layers;
            ok(await until(() => { fm.update(base); return T.speednum && layer[T.speednum.ref] === 'shown' && T.speedout && T.speedbase; }, 3000), 'text speed: its layers shown');
            ok(!T.speed && T.speednum.key === '87', 'text speed: no speed picture, the number as text (' + (T.speednum && T.speednum.key) + ')');
            fm.update(Object.assign({}, base, { speed: 92.2 }));
            eq(T.speednum.key, '92', 'text speed: a new speed is a new text');
            fm.speed(93.2);
            eq([T.speednum.key, T.speedout.key], ['93', '93'], 'text speed: the number alone');
            fm.close();
            await sleep(300);
            eq(Object.keys(fm.layers), [], 'text speed: closed, every layer dropped');
        } else {
            console.log('text speed: this service has no text layers; not checked');
        }
        eq(errors, [], 'nothing refused');
        eq([fm.problem(), fm.tries], [null, 0], 'and no try needed');
    } finally {
        fm.close();
        waze.close();
        svc.kill();
        fs.rmSync(STAGE, { recursive: true, force: true });
    }
    // waze-on-cluster's upload settings asked of its patchd (it owns features.conf)
    eq(F.MAP_FEATURES, { always_packed: 1, hosted_vpp_scale: 1 }, 'both upload settings asked for');
    // the speed's digits: one advance each, so a digit keeps its place whatever the others are
    const adv = F.speedFonts().fill.glyphs.split(' ').map((g) => g.split(',').pop());
    eq(new Set(adv).size, 1, 'every speed character as wide as the widest digit');
    eq([1, 2, 3].map((n) => F.speedDark(n).x + F.speedDark(n).w), [600, 600, 600], 'the speed\'s shade: to the unit\'s end whatever the number');
    eq(F.speedDark(1).x - F.speedDark(2).x, F.speedDark(2).x - F.speedDark(3).x, 'a digit\'s width more for each digit');
    eq(F.speedFonts().fill.w % 4, 0, 'the speed font a multiple of 4 pixels wide, its rows 4-byte aligned for the GPU');
    // the shades stop where the map does: nothing over BMW's dials
    eq(F.mapFade(F.MAP_HOST.x + F.MAP_HOST.w / 2, F.MAP_HOST.y + F.MAP_HOST.h / 2), 1, 'the map\'s middle: shown');
    eq(F.mapFade(1840, 300), 0, 'the rev dial (right of the map): none');
    eq(F.mapFade(1700, 316), 0, 'in the eDRIVE bite: none');
    eq([F.mapFade(1490, 600), F.mapFade(1350, 600) > 0], [0, true], 'in cut-out 5 (bottom right): none; left of it: the map');
    eq(F.mapFade(300, 150), 0, 'the speedometer\'s top corner: none');
    {
        // the cut-outs of setting fullSigns: on by default, off the map over BMW's signs and eDRIVE
        const near = F.mapGeom(), open = F.mapGeom(false);
        eq([near.host, near.shape], [F.MAP_HOST, F.MAP_SHAPE], 'the map\'s place and shape by default');
        eq([F.mapFade(560, 570, near), F.mapFade(560, 570, open)], [0, 1], 'the cut-out off: the map over BMW\'s speed limit signs');
        ok(F.mapFade(1700, 316, near) === 0 && F.mapFade(1700, 316, open) > 0.5, 'and over its eDRIVE');
        eq(F.mapFade(1490, 600, open), 0, 'cut-out 5 stays');
        const limit = F.mapGeom({ limit: true, edrive: false }), edrive = F.mapGeom({ limit: false, edrive: true });
        eq([F.mapFade(560, 570, limit), F.mapFade(1700, 316, limit) > 0.5], [0, true], 'eDRIVE\'s cut-out off alone: the speed limit\'s stays');
        eq([F.mapFade(560, 570, edrive), F.mapFade(1700, 316, edrive)], [1, 0], 'the speed limit\'s off alone: eDRIVE\'s stays');
        eq(new Set([near, open, limit, edrive].map((g) => g.key)).size, 4, 'each hosted again');
    }
    {
        // an M car's look: the map clear of the M dials' numbers (their middles on the owner's F97), the source at the same scale
        const g = F.mapGeom(true, null, null, true), k = F.MAP_HOST.w / F.MAP_SRC.src_w;
        [[1500, 560], [560, 570], [440, 590]].forEach(([x, y]) => eq(F.mapFade(x, y, g), 0, 'M: clear of ' + x + ',' + y));
        eq([g.host.w % 4, g.host.h % 4, F.mapFade(960, 366, g)], [0, 0, 1], 'M: packed, the map in the middle');
        eq(Math.abs(g.src.src_w * k - g.host.w) <= 4 && Math.abs(g.src.src_h * k - g.host.h) <= 4, true, 'M: the map\'s scale kept');
        [ML.SPEED_RECT, ML.DEST_RECT, ML.ASSIST_RECT, ML.SETUP_RECT, ML.SHADE_RECT].forEach((r) => eq(F.keepOutOf(r), null, 'M: no layer over the gear'));
        eq(ML.DEST_RECT.x + ML.DEST_RECT.w < ML.SPEED_RECT.x + ML.NUM_RIGHT - 3 * 46, true, 'M: the route\'s end left of three digits');
        const lineY = ML.SPEED_RECT.y + ML.LINE.y, foot = (r) => r.y + r.h;
        eq([foot(ML.ASSIST_RECT) <= lineY, ML.SETUP_RECT.y > lineY, ML.ASSIST_RECT.x + ML.ASSIST_RECT.w < ML.SPEED_RECT.x + ML.NUM_RIGHT - 3 * 46, foot(ML.ASSIST_UP) <= ML.DEST_RECT.y + 8], [true, true, true, true],
            'M: over the line the assistance, left of three digits and over the route\'s end; under it the M setup');
        // the SET left of the upper speed limit sign
        [[null, F.mapGeom(true, null)], ['M', g]].forEach(([m, q]) => eq([F.mapFade(473, 558, q), F.mapFade(473, 500, q)], [0, 1], (m || 'not M') + ': clear of SET, the map over it'));
        // the shades fade out inside their layers: no edge seen in the map
        [[false, F.SPEED_SHADE_RECT, [F.speedDark(3)]], [true, ML.SHADE_RECT, ML.darks(ML.SPEED_RECT.x + 200, true, true)]].forEach(([m, R, rects]) => {
            const cv = new Canvas(R.w, R.h).clear([0, 0, 0, 0]);
            F.outlineShade(cv, F.rectCells(R, rects), undefined, F.SPEED_GLOW, null);
            let most = 0;
            for (let y = 0; y < R.h; y++) most = Math.max(most, cv.d[(y * R.w + R.w - 1) * 4 + 3]);
            ok(most <= 2, (m ? 'M: ' : '') + 'the speed\'s shade ends inside its layer on the right: ' + most);
        });
        const M = (e, c, s) => ({ controlDisplayEngineMode: e, controlDisplayElectronicDamperControlMode: c, controlDisplayEPASMode: s });
        eq(ML.setupOf(M('SPORT_PLUS', 'SPORT', 'KOMFORT')), { engine: 3, chassis: 2, steering: 1 }, 'the M setup by name');
        eq(ML.setupOf(M({ name: 'KOMFORT', value: 1 }, 3, 'SIGNAL_UNGUELTIG')), { engine: 1, chassis: 3, steering: null }, 'wrapped, by number, not sent');
        eq([ML.setupOf(M(0, 4, 7)), ML.setupOf(null)], [null, null], 'none sent');
        // the assistance (at its widest) and the M setup drawn clear of their layers' edges
        F.setM(true);
        [{ cruise: 'ACC', active: true, speed: 130, distance: 4, distanceColour: 'green', wheel: 'green' }, { limiter: 'active', active: true, speed: 130, wheel: 'warning' }].forEach((a) => {
            const cv = new Canvas(ML.ASSIST_RECT.w, ML.ASSIST_RECT.h).clear([0, 0, 0, 0]);
            F.drawAssist(cv, a);
            let edge = 0;
            for (let y = 0; y < cv.h; y++) for (const x of [0, cv.w - 1]) edge += cv.d[(y * cv.w + x) * 4 + 3];
            for (let x = 0; x < cv.w; x++) for (const y of [0, cv.h - 1]) edge += cv.d[(y * cv.w + x) * 4 + 3];
            eq(edge, 0, 'M: the assistance whole in its layer');
        });
        F.setM(false);
        // the tyres drawn in parts are the page drawn whole, each part inside its rect
        const t = { bar: { FL: 2.4, FR: 2.4, RL: 2.1, RR: 2.4 }, target: { RL: 2.8 }, temp: { FL: 14, FR: 11, RL: 13, RR: 11 }, low: ['RL'] };
        F.setM(true);
        const wp = F.widgetParts('tyres', { tyres: t });
        wp.parts.forEach((q) => {
            const cv = new Canvas(F.WIDGET_RECT.w, F.WIDGET_RECT.h).clear([0, 0, 0, 0]);
            q.draw(cv);
            let out = 0;
            for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) if (cv.d[(y * cv.w + x) * 4 + 3] && (x < q.rect.x || y < q.rect.y || x >= q.rect.x + q.rect.w || y >= q.rect.y + q.rect.h)) out += 1;
            eq(out, 0, 'tyres: ' + q.id + ' inside its rect');
        });
        eq(F.titlePicture('Song').w, F.TITLE_W, 'the title as wide as its page');
        F.setM(false);
    }
    {
        // the map's edge moved (Developer options, Map edge): the default with nothing moved, and its code
        const d = F.mapGeom(true, {});
        eq([d.host, d.src], [F.MAP_HOST, F.MAP_SRC], 'nothing moved: the default place and source');
        eq(d.code, 'EDGE x189 y104 w1548 h512 r548 rr420', 'the default edge\'s code');
        // the left edge 20 px out, the top 8 in: Waze's picture's whole width already shown, so fitted, its shape kept
        const m = F.mapGeom(true, { l: 20, t: -8 }), k = m.host.w / m.src.src_w;
        eq([m.host.x, m.host.y, m.host.w % 4, m.host.h % 4], [169, 112, 0, 0], 'the left edge out, the top in; packed sizes');
        eq(Math.abs(m.src.src_w * k - m.host.w) <= 4 && Math.abs(m.src.src_h * k - m.host.h) <= 4, true, 'the map\'s shape kept');
        eq(m.src.src_x >= 0 && m.src.src_x + m.src.src_w <= 1088 && m.src.src_y >= 0 && m.src.src_y + m.src.src_h <= 480, true, 'inside Waze\'s picture');
        eq([F.mapFade(180, 360, d), F.mapFade(180, 360, m) > 0], [0, true], 'the map where the left edge moved out');
        // all 40 out: past Waze's picture, the picture fitted
        const big = F.mapGeom(true, { all: 40, cl: -100, cr: 60 });
        eq(big.src.src_x >= 0 && big.src.src_x + big.src.src_w <= 1088 && big.src.src_y >= 0 && big.src.src_y + big.src.src_h <= 480, true, 'all out: inside Waze\'s picture');
        eq([big.shape.radius, big.shape.radius_right], [448, 480], 'the corners\' radii');
        eq(big.code, `EDGE x149 y64 w1628 h592 r448 rr480`, 'the moved edge\'s code');
        eq(m.key !== d.key, true, 'a moved edge: hosted again');
    }
    {
        // the cut-outs (the Map editor page, setting fullBites): the defaults as saved, one moved, one removed
        const d = F.mapGeom(true, null), same = F.mapGeom(true, null, F.DEFAULT_BITES.map((b) => b && Object.assign({}, b)));
        eq([same.key, same.shape], [d.key, F.MAP_SHAPE], 'the default cut-outs saved: the same shape');
        eq(d.cuts, 'CUT 1:430,528,159,220,40 2:495,554,176,200,20 3:150,582,345,100,10 4:1660,300,200,38,34 5:1411,567,160,70,30', 'the default cut-outs\' code');
        const list = F.cleanBites(F.DEFAULT_BITES);
        list[3] = null;
        list[5] = { x: 900, y: 300, w: 100, h: 60, r: 0 };
        const g = F.mapGeom(true, null, list);
        eq([F.mapFade(1700, 316, g) > 0, F.mapFade(950, 330, g)], [true, 0], 'cut-out 4 removed: the map there; cut-out 6: none');
        eq([g.shape.bite4_w, g.shape.bite6_x, g.shape.bite6_radius], [undefined, 900, 1], 'the renderer\'s keys');
        eq(F.mapGeom(false, null, list).shape.bite_w, undefined, 'the speed limit cut-out off: no cut-out 1 still');
        eq(F.cleanBites([{ x: -5, y: 9000, w: 'a', h: 3 }, 7]), [{ x: 0, y: 712, w: 8, h: 8, r: 0 }, null, null, null, null, null], 'a bad saved list made safe');
        eq(F.cleanBites('x'), null, 'not a list: the defaults');
    }
    {
        const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
        const R = F.WIDGET_SHADE_RECT, cv = new Canvas(R.w, R.h), g = { gw: Math.ceil(R.w / 8), gh: Math.ceil(R.h / 8) };
        g.cells = new Uint8Array(g.gw * g.gh).fill(1);
        F.outlineShade(cv, g, undefined, undefined, R);
        const t0 = Date.now();
        F.outlineShade(cv, g, undefined, undefined, R);
        const ms = Date.now() - t0, plain = Date.now();
        F.outlineShade(new Canvas(R.w, R.h), g);
        console.log('widget shade drawn again in ' + ms + ' ms (' + (Date.now() - plain) + ' ms without the map\'s outline)');
        let out = 0;
        for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) if (F.mapFade(R.x + x + 0.5, R.y + y + 0.5) === 0 && cv.d[(y * R.w + x) * 4 + 3]) out++;
        eq(out, 0, 'the widget shade: nothing where the map is not');
    }
    console.log(`full map: ${checks} checks pass`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
