// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * road_page - the Road page: the road as the car's cameras and sensors see it (lanes, road users, signs, the traffic
 * light, parking sensors), drawn by Raslin777's Road Sight 0.9.8 (road_*.js, MIT): its 3D vehicle models, built one
 * or two steps simpler while a picture takes too long to make (road_drive.js pace), and distance marks in the car's lane. Read-only: it subscribes to the
 * driver-assistance and position services of road_services.js while the page is open, and to nothing once it closes.
 *
 * The downloaded map (road_maps.js, OpenStreetMap squares kept in the app's data folder): the lanes, their arrows, side
 * roads, traffic lights and stop signs along the road the car is on, worked out from the car's own position
 * (road_position.js) and that map; the map's lanes are the road drawn, the camera overriding them where it is sure.
 * Squares are fetched only while mapOnline() is true (the setting Allow map downloads for Road page), and only while
 * the page is open: the NEAREST squares round the car (its own first) that are not on the head unit yet, once its
 * position is known and again whenever it enters another square; while driving, those the road leads into; at most one
 * at a time, a pause between two. Squares on the head unit are kept, so a page opened again fetches only what is
 * missing. A line at the bottom
 * says how a download goes. With the page closed nothing runs.
 *
 *   const road = new RoadPage({ signals, log, lamps, dataDir, mapOnline, mapFetch });
 *   lamps() -> { code: 'red' | 'yellow' | 'green' }: the camera's colour codes as green_light.js takes them
 *   road.open()    road.close()    road.draw(cv, now)   the scene over the whole canvas
 */
const SERVICES = require('./road_services.js');
const { Collector } = require('./road_collector.js');
const scene = require('./road_scene.js');
const drive = require('./road_drive.js');
const { Steady } = require('./road_steady.js');
const { pace, pacing } = require('./road_drive.js');
const { Place, speedOf } = require('./road_ahead.js');
const { Maps } = require('./road_maps.js');
const { Position } = require('./road_position.js');
const osm = require('./road_osm.js');
const { wrongWay } = require('./light_map.js');
// the scale of the camera's distances, measured against the car's speed (Road Sight 0.9.7) and kept for the next drive
const { scaleFor, keepable } = require('./road_gauge.js');
const fs = require('fs');
const path = require('path');

const TICK_MS = 1000, NEAREST = 12, PACE_MS = 3000;
const WRONG_MS = 3000, WRONG_MPS = 5.5;   // wrong way on a motorway this long, faster than this (20 km/h), before the warning
/* The app is ended by the head unit at about 192 MB (app.json memoryKB). What the app really holds (the JS heap in use and
 * the buffers outside it) decides: from LEAN_MB the downloaded map's roads are laid out over a smaller area, from OFF_MB
 * not at all (road_maps.js squeeze), each step back once it is BACK_MB under it. Not the process's RSS: V8 keeps the pages
 * it freed, so the RSS never falls again and the map, once left out, never came back (2026-12-04: the fullscreen map and
 * HUD hold the app at about 95 MB RSS, and the Road page took it to 131 MB within a minute). */
const LEAN_MB = 80, OFF_MB = 100, BACK_MB = 12;
const MB = 1024 * 1024;

class RoadPage {
    constructor(o) {
        this.signals = o.signals;
        this.log = o.log;
        this.lamps = o.lamps || (() => ({ 1: 'red', 2: 'red', 3: 'green' }));   // the camera's traffic-light colour codes: green_light.js lamps()
        this.dataDir = o.dataDir || null;
        this.store = o.store || null;   // the map squares on the head unit (road_mapstore.js), shared with the green light's map check
        this.mapOnline = o.mapOnline || (() => false);
        this.busy = o.busy || (() => false);   // the fullscreen map is on: the page can be slow (a line at its foot)
        this.used = o.used || (() => { const u = process.memoryUsage(); return u.heapUsed + u.external; });
        this.collector = null;
        this.trail = null;
        this.steady = null;
        this.maps = null;
        this.mapFailed = false;
        // the camera's distance scale the app became sure of on an earlier drive (dataDir/road_gauge.json), or null
        this.gapSaved = null;
        try { const k = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'road_gauge.json'), 'utf8')).k; if (typeof k === 'number' && isFinite(k)) this.gapSaved = k; } catch (e) { /* none yet */ }
        this.wrongSince = 0;       // the car on a motorway against its direction since (0: not)
        this.detail = pacing();
        this.spent = { ms: 0, n: 0, since: 0 };
    }

    get isOpen() { return !!this.collector; }

    /* what the map's own failure would stop: the road is then left out, and the log says why once */
    _careful(what, fallback) {
        try { return what(); } catch (e) {
            if (!this.mapFailed) { this.mapFailed = true; this.log.warn('road: map data: ' + (e && e.message || e)); }
            return fallback;
        }
    }

    open() {
        if (this.collector) return;
        const trail = this.trail = scene.lightTrail(), place = this.place = new Place();
        this.steady = new Steady();
        const where = this.where = new Position({ offered: (name) => (this.collector ? this.collector.offered(name) : null) });
        const c = this.collector = new Collector(this.signals, SERVICES, this.log, {
            logFirst: () => true,
            onValue: (service, member, value, now) => {
                if (member === 'RecognitionTrafficLightCamera') trail.note(scene.readLight(value), now);
                else if (member === 'cyclicSceneUpdate') place.move(speedOf(value), now);
                else if (where.reads(service, member)) where.note(service, member, value, now);
            },
        });
        const get = (k) => (k === 'mapOnline' || k === 'mapFetch' ? this.mapOnline() === true : undefined);
        this.maps = new Maps({ dir: this.dataDir, store: this.store || undefined, get, log: this.log });
        this.around = '';   // the square the car was in when its nearest were last asked for
        this.ticking = setInterval(() => {
            const now = Date.now(), road = this._road(now), pos = this._spot(now);
            if (pos && this.mapOnline() === true) this._careful(() => this._nearest(osm.keyOf(pos.lat, pos.lon)), null);
            const wrong = !!pos && typeof pos.speed === 'number' && pos.speed > WRONG_MPS && this._careful(() => wrongWay(this.maps.ownLaid ? this.maps.ownLaid.roads : this.maps.laid ? this.maps.laid.roads : null, pos.lat, pos.lon, pos.heading), false);
            this.wrongSince = wrong ? (this.wrongSince || now) : 0;
            this._careful(() => this.maps.tick(road, pos), null);
            this._memory();
        }, TICK_MS);
        c.start().then(() => {
            const snap = c.snapshot();
            this.log.info('road: ' + snap.filter((s) => /subscribed/.test(s.state)).length + ' of ' + snap.length + ' services subscribed');
        }, (e) => this.log.warn('road: ' + (e && e.message || e)));
    }

    close() {
        if (!this.collector) return;
        clearInterval(this.ticking);
        this.collector.stop();
        this._careful(() => this.maps.stop(), null);
        this.collector = this.maps = this.where = null;
    }

    /* The app's memory against its limit: the downloaded map's layouts smaller, or none, while it is short. */
    _memory() {
        const mb = this.used() / MB, was = this.maps.level;
        let level = was;
        if (mb >= OFF_MB) level = 2;
        else if (mb >= LEAN_MB && level < 1) level = 1;
        else if (level === 2 && mb < OFF_MB - BACK_MB) level = 1;
        if (level === 1 && mb < LEAN_MB - BACK_MB) level = 0;
        if (level === was) return;
        this.maps.squeeze(level);
        const u = process.memoryUsage(), m = (n) => Math.round(n / MB);
        this.log.info('road: ' + Math.round(mb) + ' MB in use (heap ' + m(u.heapUsed) + ' of ' + m(u.heapTotal) + ', outside the heap ' + m(u.external) + ', RSS ' + m(u.rss) +
            '): the downloaded map ' + ['in full', 'over a smaller area', 'left out'][level]);
    }

    /* the NEAREST squares round the car's square that are not on the head unit, asked for once each time it enters one */
    _nearest(key) {
        if (key === this.around) return;
        this.around = key;
        const missing = osm.around(key, NEAREST).filter((k) => !this.maps.store.has(k));
        if (missing.length) this.maps.down.add(missing, !this.maps.down.pending());
    }

    _spot(now) { return this._careful(() => this.where.best(now), null); }

    /* the road ahead from the downloaded map and the car's own position (the speed from BMW's scene, else the position's) */
    _road(now) {
        const pos = this._spot(now);
        return this._careful(() => this.maps.own(pos, now, this._speed(now, pos)), null);
    }

    /* the car's speed in metres a second: BMW's scene's, else the position's; null where not known */
    _speed(now, pos) {
        const p = this.place;
        return p.speed !== null && now - p.speedAt <= 3000 ? Math.max(0, p.speed) / p.scale : pos ? pos.speed : null;
    }

    /* The drive view (the memory between frames, road_steady.js) once it holds a picture, else the plain scene; the
     * downloaded map's lanes, side roads and signs where it has the road (Road Sight's view.js). */
    draw(cv, now) {
        if (!this.collector) return;
        scene.setLamps(this.lamps());
        // the camera's distances at the scale the app measured (road_gauge.js), from this drive or an earlier one
        const picture = scene.build(this.collector.snapshot(), { gap: scaleFor('auto', this.steady.gauge.value(), this.gapSaved) });
        picture.trail = this.trail ? this.trail.list() : [];
        picture.asked = null; picture.frame = '';
        const ahead = this._road(now), osm = ahead ? this._careful(() => this.maps.look(ahead), null) : null;
        picture.road = ahead; picture.ahead = ahead;
        // the navigation's lane row where route guidance shows one, else the downloaded map's lanes for this road
        const navRow = picture.nav ? picture.nav.row : null, use = navRow || (osm && osm.row ? osm.row : null);
        picture.osm = osm; picture.osmDraw = true;
        if (picture.nav || use) picture.nav = Object.assign({}, picture.nav, { row: use });
        picture.laid = osm && osm.road ? osm.road : null;
        // the car park the car is in, from the downloaded map (Road Sight 0.9.8): in the car's frame, no place in it
        const pos = this._spot(now);
        picture.lot = this._careful(() => this.maps.lot(pos, now, this._speed(now, pos)), null); picture.lotWhy = this.maps.lotWhy || '';
        const memory = this.steady, seen = memory.update(picture, now);
        picture.mapped = seen ? seen.mapped : null; picture.twins = seen ? seen.twins : ''; picture.kept = seen ? seen.kept : '';
        picture.laidOut = seen ? seen.laid : null;
        picture.rowShown = true;
        picture.guided = seen ? seen.guided : null;
        const t0 = Date.now();
        if (seen) drive.drawDrive(cv, picture, Object.assign(seen, { whole: (n, v, s) => memory.whole(n, v, s), things: osm ? osm.things : [], marks: true, less: this.detail.less }), now, true);
        else scene.drawScene(cv, picture, now);
        this._pace(Date.now() - t0, now);
        if (this.wrongSince && now - this.wrongSince >= WRONG_MS) this._wrongWay(cv);
        const line = this._mapLine();
        if (line) cv.text(line, 24, cv.h - 14, 21, [195, 204, 216, 235], { literal: true });
        if (this.busy()) cv.text('Fullscreen map on: this page can be slow', cv.w - 24, cv.h - 14, 21, [195, 204, 216, 235], { literal: true, align: 'right' });
    }

    /* the time a picture takes, over PACE_MS: the models simpler while it is long, finer again once it is short */
    _pace(ms, now) {
        const t = this.spent;
        if (!t.since) t.since = now;
        t.ms += ms; t.n += 1;
        if (now - t.since < PACE_MS) return;
        const before = this.detail.less;
        pace(this.detail, t.ms / t.n, now);
        // a distance scale the app has become sure of is kept for the next drive
        const keep = keepable(this.steady.gauge.value(), this.gapSaved);
        if (keep !== null && this.dataDir) {
            this.gapSaved = keep;
            try { fs.writeFileSync(path.join(this.dataDir, 'road_gauge.json'), JSON.stringify({ k: keep })); } catch (e) { this.log.warn('road: distance scale not kept: ' + (e && e.code || e)); }
            this.log.info("road: the camera's distances measured at " + keep + ' times the metres, kept');
        }
        if (this.detail.less !== before) this.log.info('road: ' + Math.round(t.ms / t.n) + ' ms a picture: models ' + this.detail.less + ' steps simpler');
        t.ms = 0; t.n = 0; t.since = now;
    }

    /* Wrong way on a motorway (light_map.js wrongWay): the no-entry sign and the words, over the top of the picture. */
    _wrongWay(cv) {
        const cx = cv.w / 2, cy = 70;
        cv.fillRect(cx - 230, cy - 46, 460, 92, [70, 6, 10, 235]); cv.fillRect(cx - 230, cy + 43, 460, 4, [255, 58, 62, 255]);
        cv.circle(cx - 168, cy, 34, [255, 255, 255, 255]); cv.circle(cx - 168, cy, 31, [210, 20, 20, 255]);
        cv.fillRect(cx - 190, cy - 7, 44, 14, [255, 255, 255, 255]);
        cv.text('Wrong way', cx + 30, cy + 13, 38, [255, 255, 255, 255], { align: 'center', font: 'bold' });
    }

    /* the bottom line while the map downloads, or why it can't */
    _mapLine() {
        if (this.mapOnline() !== true || !this.maps) return '';
        if (this.maps.level === 2) return 'Map: left out while the app is short of memory';
        const d = this._careful(() => this.maps.down.status(), null);
        if (!d) return '';
        if (d.state === 'working' || d.state === 'waiting') return 'Map: downloading ' + (d.done + 1) + ' of ' + d.total;
        if (d.state === 'failed' || (d.failed && d.note)) return 'Map: ' + d.note;
        return '';
    }

    /* the downloaded map's state, for the log and a future Map data page */
    mapStatus() { return this.maps ? this._careful(() => this.maps.status(null, this._spot(Date.now())), null) : null; }
}

module.exports = { RoadPage };
