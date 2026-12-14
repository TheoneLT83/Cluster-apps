// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * light_map - whether the downloaded map (the Road page's squares, OpenStreetMap) has a traffic light ahead of the car,
 * for green_light.js: a camera light counts only where the map has one.
 *
 * The car's place from the head unit's position services as Road Sight reads them (road_position.js, MIT; the
 * navigation's own position first), the lights from the squares on the head unit (road_mapstore.js), the way
 * giuseppesalatino-boop's driving-assistant finds a sign ahead (mgu-apps, MIT): within AHEAD metres in front of the
 * car, at most ASIDE metres beside its line. A light just passed still counts for BEHIND metres (a car that stopped
 * over the line). The place is never logged or shown.
 *
 *   const m = new LightMap({ signals, log, dataDir });   m.start();
 *   m.ahead(now) -> true (a mapped light ahead), false (the car's square is on the head unit and has none ahead),
 *                   null (no position, no direction, or the square is not downloaded: nothing known)
 *
 *   wrongWay(roads, lat, lon, heading) -> true: the car on a motorway's carriageway against its direction (within
 *   WRONG_NEAR m of it, heading within WRONG_ANGLE of the other way) with no road its own way within WRONG_MARGIN m more
 *   (the other carriageway beside it, the position off by a few metres): driving-assistant's wrong-way warning.
 */
const SERVICES = require('./road_services.js');
const { Collector } = require('./road_collector.js');
const { Position, SOURCES } = require('./road_position.js');
const { Store } = require('./road_mapstore.js');
const osm = require('./road_osm.js');

const AHEAD = 150, ASIDE = 18, BEHIND = 15;   // metres
const NORTH = 110540, EAST = 111320;          // metres to a degree of latitude, and of longitude at the equator
const STALE_MS = 5000;                        // a position older than this is not where the car is
const HOLD_MS = 4000;                         // the answer is worked out this often at most
const WRONG_NEAR = 8, WRONG_MARGIN = 6, WRONG_ANGLE = Math.PI / 6;

// the position services Road Sight reads that hold their value (the navigation's, the receivers'), only their members
const USED = SOURCES.filter((s) => s.held);
const SPECS = SERVICES.filter((s) => USED.some((u) => u.service === s.name)).map((s) => {
    const members = (list) => list.filter((m) => USED.some((u) => u.service === s.name && (u.member === m || u.also === m)));
    return Object.assign({}, s, { fields: members(s.fields || []), events: members(s.events || []), methods: [] });
});

// a square's lights ([longitude, latitude]) by its version, so the squares need not be held open
const LIGHTS = new Map(), LIGHTS_KEPT = 16;
function lightsOf(store, key) {
    const v = store.version ? store.version(key) : key;
    if (LIGHTS.has(v)) return LIGHTS.get(v);
    const tile = store.read ? store.read(key) : store.load(key), list = (tile ? tile.nodes : []).filter((n) => n.kind === 'light').map((n) => n.at);
    LIGHTS.set(v, list);
    if (LIGHTS.size > LIGHTS_KEPT) LIGHTS.delete(LIGHTS.keys().next().value);
    return list;
}
/* The lights in the squares round a place, as [east, north] metres from it. */
function lightsNear(store, lat, lon) {
    const out = [], k = Math.cos(lat * Math.PI / 180), own = osm.keyOf(lat, lon);
    if (!store.has(own)) return null;
    // the car's square, and those within reach of a light ahead (at most four)
    const dLat = (AHEAD + ASIDE) / NORTH, dLon = (AHEAD + ASIDE) / (EAST * k), keys = [];
    [-1, 1].forEach((a) => [-1, 1].forEach((b) => { const key = osm.keyOf(lat + a * dLat, lon + b * dLon); if (keys.indexOf(key) < 0) keys.push(key); }));
    keys.forEach((key) => {
        if (!store.has(key)) return;
        lightsOf(store, key).forEach((at) => out.push([(at[0] - lon) * EAST * k, (at[1] - lat) * NORTH]));
    });
    return out;
}

/* A light ahead among `lights` for a car at the origin heading `heading` (radians, east 0, counted to the left). */
function lightAhead(lights, heading) {
    const c = Math.cos(heading), s = Math.sin(heading);
    return lights.some(([x, y]) => {
        const along = x * c + y * s, aside = Math.abs(-x * s + y * c);
        return along <= AHEAD && along >= -BEHIND && aside <= ASIDE;
    });
}

/* The car on a motorway against its direction (see the top of this file), on `roads`, a layout of the squares round
 * the car (road_mapmatch.js Roads, the Road page's); heading: radians, east 0, counted to the left. */
function wrongWay(roads, lat, lon, heading) {
    if (!roads || typeof heading !== 'number') return false;
    const p = roads.lay([[lon, lat]])[0], turn = (a) => Math.abs(Math.atan2(Math.sin(a - heading), Math.cos(a - heading)));
    let wrong = Infinity, right = Infinity;
    roads.round(p).forEach(([at, i]) => {
        const w = roads.ways[at].way, a = roads.ways[at].xy[i], b = roads.ways[at].xy[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
        if (len2 < 0.01) return;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)), d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
        if (d > WRONG_NEAR + WRONG_MARGIN + 10) return;
        const along = Math.atan2(dy, dx), fwd = turn(along) <= WRONG_ANGLE, back = turn(along + Math.PI) <= WRONG_ANGLE;
        if ((w.one >= 0 && fwd) || (w.one <= 0 && back)) right = Math.min(right, d);
        if (w.cls === 'motorway' && ((w.one === 1 && back) || (w.one === -1 && fwd))) wrong = Math.min(wrong, d);
    });
    return wrong <= WRONG_NEAR && right > wrong + WRONG_MARGIN;
}

class LightMap {
    constructor(o) {
        this.signals = o.signals; this.log = o.log; this.now = o.now || Date.now;
        this.store = o.store || new Store(o.dataDir || null);
        this.where = o.where || new Position({ offered: (name) => (this.collector ? this.collector.offered(name) : null) });
        this.collector = null;
        this.last = { at: -Infinity, answer: null };
        this.failed = false;
    }

    start() {
        if (this.collector || !this.signals) return;
        const where = this.where;
        this.collector = new Collector(this.signals, SPECS, this.log, {
            logFirst: () => false,
            onValue: (service, member, value, now) => { if (where.reads(service, member)) where.note(service, member, value, now); },
        });
        this.collector.start().catch((e) => this.log.warn('light map: ' + (e && e.message || e)));
    }

    ahead(now) {
        const t = now === undefined ? this.now() : now;
        if (t - this.last.at < HOLD_MS) return this.last.answer;
        let answer = null;
        try {
            const pos = this.where.best(t);
            if (pos && t - pos.at <= STALE_MS && typeof pos.heading === 'number') {
                const lights = lightsNear(this.store, pos.lat, pos.lon);
                answer = lights ? lightAhead(lights, pos.heading) : null;
            }
        } catch (e) {
            if (!this.failed) { this.failed = true; this.log.warn('light map: ' + (e && e.message || e)); }
            answer = null;
        }
        this.last = { at: t, answer };
        return answer;
    }

    stop() { if (this.collector) this.collector.stop(); this.collector = null; }
}

module.exports = { LightMap, lightAhead, lightsNear, wrongWay, AHEAD, ASIDE, BEHIND, HOLD_MS };
