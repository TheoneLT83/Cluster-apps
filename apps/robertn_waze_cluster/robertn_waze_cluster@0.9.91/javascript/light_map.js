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

// the position services Road Sight reads that hold their value (the navigation's, the receivers'), only their members
const USED = SOURCES.filter((s) => s.held);
const SPECS = SERVICES.filter((s) => USED.some((u) => u.service === s.name)).map((s) => {
    const members = (list) => list.filter((m) => USED.some((u) => u.service === s.name && (u.member === m || u.also === m)));
    return Object.assign({}, s, { fields: members(s.fields || []), events: members(s.events || []), methods: [] });
});

/* The lights in the squares round a place, as [east, north] metres from it. */
function lightsNear(store, lat, lon) {
    const out = [], k = Math.cos(lat * Math.PI / 180), own = osm.keyOf(lat, lon);
    if (!store.has(own)) return null;
    // the car's square, and those within reach of a light ahead (at most four)
    const dLat = (AHEAD + ASIDE) / NORTH, dLon = (AHEAD + ASIDE) / (EAST * k), keys = [];
    [-1, 1].forEach((a) => [-1, 1].forEach((b) => { const key = osm.keyOf(lat + a * dLat, lon + b * dLon); if (keys.indexOf(key) < 0) keys.push(key); }));
    keys.forEach((key) => {
        if (!store.has(key)) return;
        const tile = store.load(key);
        (tile ? tile.nodes : []).forEach((n) => { if (n.kind === 'light') out.push([(n.at[0] - lon) * EAST * k, (n.at[1] - lat) * NORTH]); });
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

module.exports = { LightMap, lightAhead, lightsNear, AHEAD, ASIDE, BEHIND, HOLD_MS };
