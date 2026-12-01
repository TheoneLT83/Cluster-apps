// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The fullscreen map (app/full_map.js) against the cluster renderer on the host with fake displays
 * (native/cluster-render test/host_service): over the Map view, the speed in place of BMW's on the left and the page
 * and the song's timeline in place of BMW's widget on the right; nothing over BMW's dials' scales, its turn signals
 * at the top or its bottom strip; nothing exclusive and no map hosted (BMW's map view shows it); a layer drawn again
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
['full_map.js', 'cluster_panel.js', 'fuel_use.js', 'cover_art.js', 'jpeg_decoder.js', 'now_playing.js'].forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.copyFileSync(path.join(REPO, 'native', 'cluster-render', 'js', 'cluster_render_client.js'), path.join(STAGE, 'cluster_render_client.js'));
const F = require(path.join(STAGE, 'full_map.js'));
const { ClusterRender } = require(path.join(STAGE, 'cluster_render_client.js'));
const { FuelUse, learnedK } = require(path.join(STAGE, 'fuel_use.js'));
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

function offline() {
    // the layout: the speed where BMW's sits, left of the middle; the page in the engine speed's dial on the right;
    // below BMW's turn signals (the top 120) and above its bottom strip (from 600)
    const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    ok(F.SPEED_RECT.x + F.SPEED_RECT.w < F.W / 2 && F.WIDGET_RECT.x > F.W / 2, 'the speed on the left, the page on the right');
    ok([F.SPEED_RECT, F.WIDGET_RECT].every((r) => r.y >= 120 && r.y + r.h <= 600), 'clear of the turn signals and the bottom strip');
    ok(inside(F.TIMELINE, F.WIDGET_RECT), 'the timeline on the card');

    // the fuel used now: counts a second times Live Data's litres a count; the 16-bit counter wraps
    const fu = new FuelUse({ signals: null, log: quiet, speed: () => 100 });
    fu.k = 0.002;
    let t = 0;
    [65000, 65200, 65400, 64, 264, 464].forEach((v) => { fu.feed(v, t); t += 250; });
    const now = fu.now(t - 250);
    ok(Math.abs(now.lph - 1.6) < 1e-9, 'across the wrap: 800 counts a second x 0.002 = 1.6 l/h');
    ok(Math.abs(now.per100 - 1.6) < 1e-9, 'at 100 km/h: l/h is l/100 km');
    eq(fu.now(t + 4000).lph, 0, 'no count for over 3 s: standing');
    fu.feed(30000, t + 10000);
    ok(fu.now(t + 10000).lph >= 0, 'a gap: no rate from the jump');
    // Live Data's figure, from the app folder beside this one
    const apps = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-apps-'));
    const ld = path.join(apps, 'oap_7'), me = path.join(apps, 'oap_3');
    fs.mkdirSync(path.join(ld, 'source', 'javascript', 'kit'), { recursive: true });
    fs.mkdirSync(path.join(ld, 'data'));
    fs.mkdirSync(me);
    fs.writeFileSync(path.join(ld, 'source', 'javascript', 'kit', 'app-spec.json'), JSON.stringify({ id: 'live_data' }));
    eq(learnedK(me), null, 'Live Data has not learned it: none');
    fs.writeFileSync(path.join(ld, 'data', 'signals.json'), JSON.stringify({ fuelK: 0.0021 }));
    eq(learnedK(me), 0.0021, 'Live Data\'s fuelK');
    fs.rmSync(apps, { recursive: true, force: true });

    // the album art: a PNG cut to its middle square and scaled to SIZE
    const pic = decode(png(400, 300, (x) => (x < 50 || x >= 350 ? [255, 0, 0] : [0, 0, 255])));
    eq([pic.w, pic.h, pic.rgba.length], [SIZE, SIZE, SIZE * SIZE * 4], 'SIZE x SIZE RGBA');
    eq([pic.rgba[0], pic.rgba[2], pic.rgba[3]], [0, 255, 255], 'the middle square: the sides cut off');
    eq(decode(Buffer.from('not a picture')), null, 'not a picture: none');
    // CarPlay names the art's file with the song
    eq(fromCarPlay([{ key: 'TITLE', value: 'Song' }, { key: 'COVER_FILE', value: '/var/carplay/art.jpg\0' }]), { title: 'Song', artist: '', cover: '/var/carplay/art.jpg' },
        'CarPlay\'s COVER_FILE: the art\'s file');

    // each page drawn without throwing, with values and without
    const { Canvas } = require(path.join(STAGE, 'kit', 'canvas'));
    const draws = [['media', { media: { title: 'A song with a very long title that does not fit', artist: 'Artist', art: pic } }], ['media', {}],
        ['tyres', { tyres: { bar: { FL: 2.4, FR: 2.5, RL: 2.1, RR: 2.6 }, target: { FL: 2.5, FR: 2.5, RL: 2.7, RR: 2.7 }, low: ['RL'] } }], ['tyres', {}],
        ['power', { power: { power: 180, powerMax: 250, powerPeak: 210, torque: 420, torqueMax: 500, torquePeak: 450, rpm: 4310 } }], ['power', {}],
        ['fuel', { fuel: { now: { lph: 9, per100: 7.5 }, learned: true, average: { value: 8.1, unit: 'l/100km' }, range: 420 } }], ['fuel', {}]];
    draws.forEach(([page, data]) => { const cv = new Canvas(F.WIDGET_RECT.w, F.WIDGET_RECT.h).clear([0, 0, 0, 0]); F.drawWidget(cv, page, F.WIDGETS, data); });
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

async function main() {
    offline();
    await coverLater();
    const bin = process.argv[2] || path.join(REPO, 'native', 'cluster-render', 'build', 'host', 'host_service');
    const sock = path.join(os.tmpdir(), `woc-full-${process.pid}.sock`);
    const svc = spawn(bin, [sock], { stdio: ['pipe', 'pipe', 'ignore'] });
    await new Promise((r) => svc.stdout.once('data', r));
    // Waze's map on its own target, as waze-on-cluster draws it: told where the host puts it
    const waze = new ClusterRender('waze_on_cluster', sock);
    let placed = null;
    waze.on('host', (target, ev) => { if (target === 'map') placed = ev; });
    waze.connect();
    waze.video({ target: 'map', vw: 1088, vh: 480 });
    const cr = new ClusterRender('robertn_waze_cluster', sock);
    const drawn = {};
    const pixels = cr.pixels.bind(cr);
    cr.pixels = (ref, rects, px) => { drawn[ref] = (drawn[ref] || 0) + 1; return pixels(ref, rects, px); };
    const made = {}, errors = [];
    const image = cr.image.bind(cr);
    cr.image = (o) => { const ref = image(o); made[ref] = o; return ref; };
    const layer = {};
    cr.on('layer', (ref, state) => { layer[ref] = state; });
    cr.on('error', (e) => errors.push(e));
    const fm = new F.FullMap({ log: quiet, cr });
    const base = { speed: 87.4, unit: 'km/h', page: 'tyres', pages: F.WIDGETS, widget: {}, widgetKey: 'a' };
    try {
        fm.update(base);
        const L = fm.layers;
        ok(await until(() => L.speed && layer[L.speed.ref] === 'shown' && L.widget && layer[L.widget.ref] === 'shown', 3000), 'its layers shown on the panel');
        eq(Object.keys(L).sort(), ['speed', 'widget'], 'the speed and the page alone: no timeline off the media page');
        ok(Object.keys(L).every((n) => made[L[n].ref].target === 'panel' && !made[L[n].ref].exclusive), 'on the panel, nothing of BMW\'s hidden');
        await sleep(300);
        eq(placed, null, 'the map not hosted: it stays in BMW\'s Map view');
        const once = Object.assign({}, drawn);
        fm.update(Object.assign({}, base));
        eq(drawn, once, 'nothing changed: nothing drawn again');
        // the page's values at most WIDGET_HZ a second, the last one drawn; another page at once
        await sleep(600);
        const w0 = drawn[L.widget.ref];
        ['x1', 'x2', 'x3', 'b'].forEach((k) => fm.update(Object.assign({}, base, { widgetKey: k })));
        ok(drawn[L.widget.ref] - w0 <= 1, 'four changes at once: drawn once now');
        ok(await until(() => fm.layers.widget.key === JSON.stringify(['tyres', F.WIDGETS, 'b']), 1000), 'then the last one, when its turn comes');
        eq(drawn[L.speed.ref], once[L.speed.ref], 'the page alone drawn again');
        const w1 = drawn[L.widget.ref];
        fm.update(Object.assign({}, base, { page: 'power', widgetKey: 'b' }));
        eq(drawn[L.widget.ref], w1 + 1, 'the BC button\'s next page: drawn at once');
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
        fm.update(Object.assign({}, media, { page: 'fuel' }));
        ok(!L.timeline, 'another page: the timeline dropped');
        fm.close();
        await sleep(300);
        eq(Object.keys(fm.layers), [], 'closed: every layer dropped');
    } finally {
        fm.close();
        waze.close();
        svc.kill();
        fs.rmSync(STAGE, { recursive: true, force: true });
    }
    console.log(`full map: ${checks} checks pass`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
