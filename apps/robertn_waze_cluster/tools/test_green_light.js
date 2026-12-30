'use strict';
/**
 * app/green_light.js: "GO" for a green after a red while the car stands, from BMW's traffic-light display or the
 * camera's lights (the same light), not while moving, not for a green without a red, not twice within QUIET_MS;
 * app/hud_overlay.js puts it on the HUD and the cluster as alerts. The camera's light ahead among several by their
 * place, none where the downloaded map has no light ahead (app/light_map.js), and the camera's codes learned at a light
 * the car moved off from. Node 8+.
 *
 *   node tools/test_green_light.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const HERE = path.join(__dirname, '..');
const REPO = path.join(HERE, '..', '..');
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'woc-green-'));
fs.cpSync(path.join(REPO, 'kit', 'runtime'), path.join(STAGE, 'kit'), { recursive: true });
['green_light.js', 'hud_overlay.js', 'blink_clock.js', 'cpu_report.js', 'cluster_panel.js', 'm_gear.js', 'light_map.js'].concat(fs.readdirSync(path.join(HERE, 'app')).filter((f) => /^road_.*\.js$/.test(f)))
    .forEach((f) => fs.copyFileSync(path.join(HERE, 'app', f), path.join(STAGE, f)));
fs.copyFileSync(path.join(REPO, 'native', 'cluster-render', 'js', 'cluster_render_client.js'), path.join(STAGE, 'cluster_render_client.js'));
const { GreenLight, foresightColour, QUIET_MS, LOOK_MS, GO_MS, RED_KEEP_MS, CAM_CONFIRM_MS, CAM_KEEP_MS, CAM_MIX_MS } = require(path.join(STAGE, 'green_light.js'));
const { HudOverlay } = require(path.join(STAGE, 'hud_overlay.js'));
const { LightMap, lightAhead, lightsNear, wrongWay } = require(path.join(STAGE, 'light_map.js'));
const osm = require(path.join(STAGE, 'road_osm.js'));
const { Roads } = require(path.join(STAGE, 'road_mapmatch.js'));

let checks = 0;
const eq = (got, want, msg) => { checks += 1; assert.deepStrictEqual(got, want, msg); };
const log = { info() {}, warn() {}, error() {} };

eq([foresightColour('AMPEL_ROT'), foresightColour(13), foresightColour('AMPEL_GELB'), foresightColour('AMPEL_GRUEN_PULSIEREND'),
    foresightColour('STOPPSCHILD'), foresightColour({ value: 15 }), foresightColour('12')],
    ['red', 'redyellow', 'yellow', 'green', null, 'green', 'red'], 'BMW\'s traffic-light events, as numbers, names, text or { value }');

(async () => {
    let t = 0, kmh = 0, foresight = null, camera = null;
    const gongs = [];
    const signals = {
        watch: async (i, inst, h) => { foresight = h.displayForesight; return {}; },
        proxy: async () => ({}),
        on: async (p, name, fn) => { camera = fn; },
        call: async (p, m, v) => { gongs.push([m, v.identifier, v.duration, v.type]); },
    };
    const g = new GreenLight({ signals, log, speed: () => kmh, now: () => t, codes: () => 'a' });
    // a light the camera reports steadily (every 100 ms) for CAM_CONFIRM_MS
    const steady = (v) => { for (let i = 0; i * 100 <= CAM_CONFIRM_MS; i++) { if (i) t += 100; camera(v); } };
    const shown = [];
    const name = (s) => (s ? s.colour + (s.go ? ' GO' : '') : 'none');
    g.on('show', (s) => shown.push(name(s)));
    await g.start();
    clearInterval(g.timer);            // ticked by hand
    eq(g.found(), null, 'just started: still looking for the camera');
    t += LOOK_MS + 1;
    eq(g.found(), false, 'nothing answered: no traffic-light camera');
    t -= LOOK_MS + 1;
    camera({ trafficLightID: 61, trafficLightColor: 13 });
    eq(shown, [], 'just started, not yet driven: the camera\'s light left out');
    kmh = 0; foresight({ dispForesightEvent: 'AMPEL_GRUEN' });
    eq([shown, gongs], [['green'], []], 'a green without a red, slow: green, no GO');
    kmh = 30; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'over 10 km/h: gone');
    foresight({ dispForesightEvent: 'AMPEL_ROT' });
    eq(shown[shown.length - 1], 'none', 'a red seen at 30 km/h: nothing yet');
    kmh = 9; t += 500; g.tick();
    eq(shown[shown.length - 1], 'red', 'slowing to 9 km/h toward it: red');
    kmh = 0; t += 20000; foresight({ dispForesightEvent: 'AMPEL_ROT_GELB' });
    eq(shown[shown.length - 1], 'redyellow', 'red and yellow');
    foresight({ dispForesightEvent: 'AMPEL_GRUEN' });
    eq([shown.slice(-1), gongs], [['green GO'], [['requestGong', 208, 'SINGLE', 'SAMPLE_GONG']]], 'green after red: GO and the gong');
    t += GO_MS + 1; kmh = 6; g.tick();
    eq(shown[shown.length - 1], 'green', 'rolling off at 6 km/h after the GO: green');
    kmh = 12; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'past 10 km/h: gone');
    t += 10001; g.tick(); kmh = 5; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'slow again after driving on: the passed light forgotten');
    t += QUIET_MS + 1; kmh = 0;
    camera({ trafficLightID: 4, trafficLightColor: { value: 1 } });
    eq(shown[shown.length - 1], 'none', 'the camera\'s red reported once: not yet');
    steady({ trafficLightID: 4, trafficLightColor: { value: 1 } }); camera({ trafficLightID: 4, trafficLightColor: 15 });
    eq(g.found(), true, 'the camera\'s lights came: found');
    eq(shown[shown.length - 1], 'red', 'the camera\'s red (as { value }), code 15 (no light) left out');
    steady({ trafficLightID: 5, trafficLightColor: 3 });
    eq(shown[shown.length - 1], 'green GO', 'the camera\'s green (renumbered): GO');
    t += GO_MS + 1; g.tick();
    steady({ trafficLightID: 8, trafficLightColor: 1 }); t += 1000; steady({ trafficLightID: 8, trafficLightColor: 3 });
    eq(shown.slice(-2), ['red', 'green'], 'within the quiet time: green without a second GO');
    t += QUIET_MS + 1; steady({ trafficLightID: 9, trafficLightColor: 6 });
    eq(shown[shown.length - 1], 'red', 'another code than green or none (a car\'s own red): red');
    t += 1000; steady({ trafficLightID: 9, trafficLightColor: 3 });
    eq(shown[shown.length - 1], 'green GO', 'its green after it: GO');
    t += GO_MS + 1; g.tick();
    t += CAM_KEEP_MS + 1; g.tick();
    eq(shown[shown.length - 1], 'none', 'the camera\'s light no longer reported: gone after CAM_KEEP_MS');
    steady({ trafficLightID: 12, trafficLightColor: 0 });
    eq(shown[shown.length - 1], 'none', 'code 0 (seen on a car with no light ahead): no light');
    steady({ trafficLightID: 10, trafficLightColor: 2 });
    eq(shown[shown.length - 1], 'red', 'code 2 (a car that reports red as 2): red, not yellow - the camera codes are not trusted for red vs yellow');
    // a green light with another light object (another lane, a turn arrow) interleaved: the green stays, no flicker
    t += QUIET_MS + 1; steady({ trafficLightID: 30, trafficLightColor: 3 });
    eq(shown[shown.length - 1], 'green GO', 'the light ahead is green');
    t += 500; camera({ trafficLightID: 31, trafficLightColor: 2 }); t += 500; g.tick();
    eq(shown[shown.length - 1], 'green GO', 'a non-green object 0.5 s after the green is another light: the green stays, no flicker to red');
    t += CAM_MIX_MS + 1; steady({ trafficLightID: 31, trafficLightColor: 2 });
    eq(shown[shown.length - 1], 'red', 'a non-green that outlasts the green (the light turned): red');
    kmh = 40; t += 100; steady({ trafficLightID: 11, trafficLightColor: 1 }); kmh = 0; t += 100; g.tick();
    eq(shown[shown.length - 1], 'red', 'a light the camera saw at 40 km/h (far ahead) does not count');
    kmh = null; t += 500; g.tick();
    eq(shown[shown.length - 1], 'none', 'no speed known: nothing');
    kmh = 0; t += RED_KEEP_MS + 1; g.tick();
    eq(shown[shown.length - 1], 'none', 'a light seen long ago: gone');
    g.stop();

    // several lights in view, each with its place: the one in front of the car, a plain light before an arrow
    {
        let t2 = 0, kmh2 = 0, cam2 = null, mapSays = null;
        const sig2 = { watch: async () => ({}), proxy: async () => ({}), on: async (p, n, fn) => { cam2 = fn; }, call: async () => {} };
        const kept = [];
        const g2 = new GreenLight({ signals: sig2, log, speed: () => kmh2, now: () => t2, codes: () => 'auto',
            map: { ahead: () => mapSays }, learned: { get: () => null, set: (v) => kept.push(v) } });
        const seen2 = [];
        g2.on('show', (s) => seen2.push(name(s)));
        await g2.start(); clearInterval(g2.timer);
        kmh2 = 20; g2.tick(); kmh2 = 0;
        const frame = (objs) => { objs.forEach((o) => cam2(o)); };
        const lights = (ahead, other, arrow) => [
            { trafficLightID: 1, trafficLightColor: ahead, trafficLightPositionX: 25, trafficLightPositionY: -1.5, trafficLightArrow: 0 },
            { trafficLightID: 2, trafficLightColor: other, trafficLightPositionX: 24, trafficLightPositionY: 4, trafficLightArrow: 0 },
            { trafficLightID: 3, trafficLightColor: arrow, trafficLightPositionX: 25, trafficLightPositionY: -0.5, trafficLightArrow: 2 },
            { trafficLightID: 4, trafficLightColor: 3, trafficLightPositionX: 40, trafficLightPositionY: 30, trafficLightArrow: 0 }];
        for (let i = 0; i < 6; i++) { t2 += 100; frame(lights(1, 3, 3)); }
        eq(seen2[seen2.length - 1], 'red', 'the light in front red, the next lane\'s green, a green arrow, the cross street\'s green: red');
        eq(g2.ahead(t2).code, 1, 'the light ahead: the plain one nearest the car\'s line');
        mapSays = false; g2.cam = null; g2.last = null; g2.tick();
        for (let i = 0; i < 6; i++) { t2 += 100; frame(lights(1, 1, 1)); }
        eq(seen2[seen2.length - 1], 'none', 'the downloaded map has no light ahead: the camera\'s light left out');
        mapSays = null;
        for (let i = 0; i < 6; i++) { t2 += 100; frame(lights(1, 1, 1)); }
        eq(seen2[seen2.length - 1], 'red', 'no word from the map: counted');
        g2.stop();

        // learning a car's codes (red 0, green 2): twice standing at the red, then off at its green
        let t3 = 0, kmh3 = 0, cam3 = null;
        const sig3 = { watch: async () => ({}), proxy: async () => ({}), on: async (p, n, fn) => { cam3 = fn; }, call: async () => {} };
        const keep = [];
        const g3 = new GreenLight({ signals: sig3, log, speed: () => kmh3, now: () => t3, learned: { get: () => null, set: (v) => keep.push(v) } });
        await g3.start(); clearInterval(g3.timer);
        kmh3 = 20; g3.tick();
        const one = (code) => cam3({ trafficLightID: 7, trafficLightColor: code, trafficLightPositionX: 15, trafficLightPositionY: -1 });
        const stop = () => {
            kmh3 = 0; g3.tick();
            for (let i = 0; i < 80; i++) { t3 += 100; one(0); }       // 8 s red
            for (let i = 0; i < 15; i++) { t3 += 100; one(1); }       // 1.5 s red and yellow
            for (let i = 0; i < 20; i++) { t3 += 100; one(2); }       // green
            kmh3 = 8; g3.tick(); t3 += 100; one(2); kmh3 = 30; t3 += 20000; g3.tick();
        };
        eq([0, 1, 2, 3, 6, 15].map((c) => g3.colourOf(c)), [null, 'red', null, null, 'red', null],
            'before learning: only a code red in both sets (2 and 3 each a set\'s green: neither shown)');
        stop();
        eq(keep.length, 0, 'once: not taken yet');
        stop();
        eq(g3.codesLearned(), { green: 2, red: [0], yellow: [1] }, 'twice: green 2, red 0, red and yellow 1');
        eq(keep[keep.length - 1], g3.codesLearned(), 'kept for the next start');
        eq([g3.colourOf(0), g3.colourOf(1), g3.colourOf(2), g3.colourOf(15)], ['red', 'redyellow', 'green', null], 'the learned codes in use');
        const g4 = new GreenLight({ signals: sig3, log, speed: () => 0, now: () => 0, learned: { get: () => keep[keep.length - 1], set() {} } });
        eq(g4.colourOf(2), 'green', 'the next start: learned already');
        const g5 = new GreenLight({ signals: sig3, log, speed: () => 0, now: () => 0, codes: () => 'a', learned: { get: () => keep[keep.length - 1], set() {} } });
        eq([g5.colourOf(2), g5.colourOf(3)], ['red', 'green'], 'a set picked by hand wins');
        g3.stop();

        // the map: a light ahead within 150 m in front, 18 m beside the line; one behind or to the side does not count
        const E = Math.PI / 2 * 0;  // heading east
        eq([lightAhead([[100, 5]], E), lightAhead([[-40, 0]], E), lightAhead([[60, 40]], E), lightAhead([[-10, 2]], E), lightAhead([[0, 120]], Math.PI / 2)],
            [true, false, false, true, true], 'lights ahead, behind, beside, just passed, ahead to the north');
        const lat = 45.07, lon = 7.68, key = osm.keyOf(lat, lon);
        const node = (dLat, dLon) => ({ kind: 'light', facing: 0, at: [lon + dLon, lat + dLat] });
        const store = { has: (k) => k === key, load: () => ({ nodes: [node(0.0009, 0), { kind: 'stop', at: [lon, lat] }] }) };
        const near = lightsNear(store, lat, lon);
        eq(near.length === 1 && Math.round(near[0][1]) === 99 && Math.abs(near[0][0]) < 1, true, 'the square\'s light, 99 m north');
        eq(lightsNear({ has: () => false }, lat, lon), null, 'no square on the head unit: nothing known');
        let posNow = { lat, lon, at: 0, heading: Math.PI / 2 };
        const lm = new LightMap({ log, store, where: { best: () => posNow }, now: () => 0 });
        eq(lm.ahead(0), true, 'driving north toward it: a light ahead');
        posNow = { lat, lon, at: 10000, heading: -Math.PI / 2 };
        eq(lm.ahead(10000), false, 'driving south: none ahead');
        posNow = { lat, lon, at: 20000, heading: null };
        eq(lm.ahead(20000), null, 'no direction: nothing known');

        // wrong way: a one-way motorway carriageway eastward through the car, the other carriageway 30 m north going west
        const mway = (id, dLat, from, to, cls, one) => ({ id, cls, one, pts: [[lon + from, lat + dLat], [lon + to, lat + dLat]] });
        const laid = (ways) => new Roads([{ ways, nodes: [] }], [lon, lat]);
        const sw = laid([mway(1, 0, -0.003, 0.003, 'motorway', 1), mway(2, 0.00027, 0.003, -0.003, 'motorway', 1)]);
        eq([wrongWay(sw, lat, lon, 0), wrongWay(sw, lat, lon, Math.PI), wrongWay(sw, lat + 0.00027, lon, Math.PI), wrongWay(sw, lat + 0.00027, lon, 0)],
            [false, true, false, true], 'with the traffic: fine; against it on either carriageway: wrong way');
        eq(wrongWay(sw, lat + 0.000135, lon, Math.PI), false, 'between the carriageways (15 m from each): not sure, no warning');
        eq(wrongWay(laid([mway(1, 0, -0.003, 0.003, 'primary', 1)]), lat, lon, Math.PI), false, 'a one-way town street: not warned');
        eq(wrongWay(laid([mway(1, 0, -0.003, 0.003, 'motorway', 1), mway(3, 0.00002, -0.003, 0.003, 'service', 0)]), lat, lon, Math.PI), false, 'a two-way road beside it: not warned');
        eq([wrongWay(sw, lat, lon, null), wrongWay(null, lat, lon, Math.PI)], [false, false], 'no direction, no roads laid out: no warning');
    }

    // the overlay: alert layers on the HUD and in the cluster's middle
    const made = [], dropped = [];
    const client = { on() {}, connect() {}, close() {}, set() {}, pixels() {}, image: (o) => { made.push(o); return made.length; }, drop: (r) => dropped.push(r) };
    const hud = new HudOverlay({ log, client });
    hud.go({ colour: 'red', go: false }, true, true);
    eq(made.map((o) => [o.target, o.klass]), [['map', 'alert'], ['hud', 'alert']], 'the light on the cluster and the HUD, as alerts');
    hud.go(null, true, true);
    eq(dropped.length, 2, 'gone after');
    hud.go({ colour: 'green', go: true }, false, true);
    eq(made[made.length - 1].target, 'map', 'without the HUD: the cluster only');
    hud.close();
    console.log('green light: ' + checks + ' checks pass');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
