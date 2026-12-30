// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The downloaded map in the running app: which squares the road ahead lies in, fetching them
// when the owner asks or allows it, and what the map says along that road (mapmatch.js).
//
// Where the car is comes from one of two things. The navigation's map may send its path ahead
// with the road's course (ahead.js): then that path is laid onto the downloaded map. Where it
// sends none (a parked car; a road it gives no course for), the car's own position is used
// (position.js): it says which squares to fetch, and, once the car's direction is known, the
// road ahead is worked out from the downloaded map itself (own).
//
// Nothing is fetched unless "Allow map downloads" is on in the settings. Then a press on the Map
// data page fetches the squares round the car once; and, with a second setting, the squares the
// road leads into are fetched while driving. The question to the server names a square of the
// map, never the car's place in it. No place is ever written to the log or shown on a page.
const osm = require('./road_osm.js');
const { Store, RESERVE, FULL, allowance } = require('./road_mapstore.js');
const net = require('./road_mapnet.js');
const mm = require('./road_mapmatch.js');
const lots = require('./road_lots.js');
// One press fetches the nearest squares that are not on the head unit yet: the car's own first, then outwards.
// Few at a time, because the public server can take half a minute for one; another press goes further out.
const AROUND = 12;            // squares fetched by one press
const REACH = 121;            // the squares a press chooses from: the car's own and five rings round it (about 55 km across)
const PATH_SQUARES = 6;       // squares one path may need
const FETCH_MS = 5000;        // how often the path is looked at for squares to fetch while driving
const REACH_MS = 60000;       // how often the server is tried while the Map data page is open
const CONFIRM_MS = 6000;      // a second press within this removes the map
// The road worked out from the map itself (own):
const OWN_REACH = 2600;       // metres round the car within which a square is taken in (and its roads laid out, 500 m more)
const LAID_REACH = 3500;      // metres round a path's start within which its squares' roads are laid out (it is matched for MOST, 2400)
const OWN_MS = 900;           // how often the car's place on that road is taken from a new position
const OWN_ASIDE = 25;         // metres the car may lie beside that road before the road is looked for again
const OWN_TURNED = 1.2;       // radians the car may point away from it
const OWN_SHORT = 1200;       // metres of it left ahead at which it is worked out again
const OWN_DRIVEN = 200;       // ... once the car has driven this far along it
const OWN_COAST_S = 2;        // seconds the place is carried on at the car's speed after the last position
const LEAN_K = 0.55;          // the part of OWN_REACH and LAID_REACH laid out while memory is short (squeeze)
// The map for a wide area (from 0.9.7, a setting): every square whose middle lies within WIDE_M of the car's, the
// nearest first, the squares of a block in one question (osm.BLOCK). It runs whenever nothing else is being fetched,
// for as long as the app runs and map downloads are allowed, and goes on where it stopped the next time: what is on
// the head unit is not fetched again. About 3400 squares in some 400 questions; the public server is shared, so it
// takes no more than WIDE_DAY_BYTES from it in a day, and after a refusal it waits WIDE_RETRY_MS.
const WIDE_M = 160934;                    // 100 miles
const WIDE_RETRY_MS = 600000;
const WIDE_DAY_BYTES = 300 * 1048576;      // as received, packed
const WIDE_MOVED = 2;                     // squares the car may have moved before the list is made afresh round it
const WIDE_BAD = 2;                       // times a square may fail for good before it is passed over for this run
// Car parks (from 0.9.8, a setting): the outline of each and the aisles in it, for the squares near the car only. A
// press fetches them for the car's own square and the ring round it, once their roads are here; with fetching while
// driving or the wide download switched on, the squares the car is in or beside are fetched as it goes. Never for
// the wide area: that would be a third as much again as its roads.
const LOT_AROUND = 9;         // squares one press fetches car parks for
const LOT_NEAR = 400;         // metres round the car within which a square's car parks are fetched by themselves
const LOT_WANT = 24;          // squares that may wait for their car parks
const LOT_BAD = 2;            // times a square's car parks may fail for good before they are let be for this run
const LOT_COAST_S = 2;        // seconds the car's place among them is carried on at its speed
// The room the map may take on the head unit, in MB: the owner's choice in the settings, and never more than what the
// head unit allows the app less a reserve (mapstore.js). What is furthest from the car goes first when it is short.
const ROOMS = [16, 32, 64, 80], ROOM = 64;
const TRIM_MS = 60000;        // how often the map is looked at for being over its room (after the setting was made smaller)
function apart(a, b) { const p = a.split('_').map(Number), q = b.split('_').map(Number); return Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])); }

class Maps {
    constructor(opts) {
        const o = opts || {};
        this.get = o.get || (() => undefined); this.log = o.log || { info() {}, warn() {} }; this.now = o.now || Date.now;
        this.allow = typeof o.allowance === 'number' ? o.allowance : allowance(o.deps);   // what the head unit allows the app, bytes
        this.store = o.store || new Store(o.dir, Object.assign({}, o.deps, { most: () => this.room() }));
        this.net = Object.assign({ version: o.version || '0' }, o.net);
        this.reach = o.reach || net.reach; this.uplink = o.uplink || (() => net.uplink(net.LEASE, o.deps));
        this.down = new net.Downloader(this.store, { allowed: () => this.allowed(), log: this.log, net: this.net, now: this.now, fetch: o.fetch, fetchBlock: o.fetchBlock });
        // the car parks have a download of their own, which puts them beside the squares' roads and takes turns with the roads' download
        this.park = new net.Downloader({ has: k => this.store.hasLots(k), save: (k, t) => this.store.saveLots(k, t) },
            { allowed: () => this.allowed() && this.parking(), log: this.log, net: this.net, now: this.now, fetch: o.fetchLots || net.fetchLots });
        this.parkWant = []; this.parkAt = 0; this.lotSaved = 0; this.lotLaid = null; this.lotWhy = ''; this.lotFix = null; this.trimAt = 0; this.wideFull = null;
        this.laid = null;      // the roads of the squares in use, laid out flat: { id, roads }
        this.found = null;     // the path laid onto them: { key, id, result }
        this.saved = 0; this.fetchAt = 0; this.reached = null; this.reachAt = 0; this.trying = false;
        this.written = null; this.removeAt = 0; this.note = '';
        this.ownLaid = null;   // the squares round the car, laid out flat: { id, roads }
        this.route = null;     // the road worked out from them: { key, line, s, at, sAt, from, on, end, found }
        this.ownWhy = ''; this.routes = 0; this.ownAt = 0; this.ownSaved = -1;
        this.level = 0;        // squeeze(): 0 the whole reach, 1 LEAN_K of it, 2 no layout of roads at all
        // the wide download: its list of squares, why it waits, what it has taken from the server today, and whether the owner stopped it
        this.wide = null; this.wideWhy = ''; this.wideNext = 0; this.wideFailed = false; this.wideHeld = false;
        this.wideDay = -1; this.wideBytes = 0; this.wideSeen = 0; this.wideCount = null;
        this.wideM = typeof o.wideMetres === 'number' && o.wideMetres > 0 ? o.wideMetres : WIDE_M;   // another reach only for the tests
    }
    // Less memory for the layouts of roads (the app's limit, road_page.js): 1 lays them out within LEAN_K of the reach,
    // 2 none (the road ahead and what the map says along it are then left out). The layouts held are let go, so the next
    // is made at the new size.
    squeeze(level) {
        if (level === this.level) return;
        this.level = level;
        this.laid = null; this.found = null; this.ownLaid = null; this.route = null; this.ownAt = 0;
    }
    get _k() { return this.level ? LEAN_K : 1; }
    allowed() { return this.get('mapOnline') === true; }
    parking() { return this.get('mapParking') !== false; }
    // The bytes the map may take: the owner's choice, and no more than the app's own limit leaves.
    room() {
        const mb = Number(this.get('mapRoom')), want = ROOMS.indexOf(mb) >= 0 ? mb : ROOM;
        return Math.max(0, Math.min(want * 1048576, this.allow - RESERVE));
    }
    // The path's places as [longitude, latitude], from the road ahead as ahead.read() gives it.
    _places(road) {
        if (!road || !road.line || !road.origin) return null;
        const o = road.origin, k = Math.cos(o[1] * Math.PI / 180);
        return road.line.pts.map(p => [o[0] + p[0] / (mm.EAST * k), o[1] + p[1] / mm.NORTH]);
    }
    // The squares the first kilometres of the road ahead lie in, in driving order. Without a road: the square the
    // car itself is in, by its own position (`pos`, from position.js).
    _squares(road, pos) {
        const places = this._places(road), keys = [];
        if (!places) return pos ? [osm.keyOf(pos.lat, pos.lon)] : keys;
        for (let i = 0; i < places.length && keys.length < PATH_SQUARES; i++) {
            if (road.line.at[i] > 3000) break;
            const key = osm.keyOf(places[i][1], places[i][0]);
            if (keys.indexOf(key) < 0) keys.push(key);
        }
        return keys;
    }
    // Once a second, from the app's background part: moves the download on, and, where the owner has allowed it,
    // fetches the squares the path leads into.
    tick(road, pos) {
        const now = this.now(), done = this.down.done, parked = this.park.done, here = this._squares(road, pos)[0];
        if (here) this.store.centre = here;   // what is furthest from the car goes first when the map's room is short
        // never two questions to the server at once: the roads' download and the car parks' take turns
        if (!this.park.busy) this.down.tick(now);
        if (!this.down.busy) this.park.tick(now);
        if (this.down.done !== done) this.saved++;
        if (this.park.done !== parked) this.lotSaved++;
        if (now - this.trimAt >= TRIM_MS) { this.trimAt = now; if (this.store.trim()) this.saved++; }
        if (this.allowed() && this.get('mapFetch') === true && now - this.fetchAt >= FETCH_MS) {
            this.fetchAt = now;
            if (this.down.pending() < 4) this.down.add(this._squares(road, pos).filter(k => !this.store.has(k)).slice(0, 4), false);
        }
        this._parks(pos, now);
        this._wide(road, pos, now);
    }
    // The car parks' download, one step: the squares that wait for theirs are asked for once their roads are here.
    _parks(pos, now) {
        if (!this.parking() || !this.allowed()) { this.parkWant = []; return; }
        if (now - this.parkAt < FETCH_MS) return;
        this.parkAt = now;
        // refused by the head unit (the map's room used up, or writing failed): not asked for again until "Get map" is pressed
        if (this.park.refused) { this.parkWant = []; return; }
        // by themselves only where fetching by itself is switched on: the squares the car is in or beside
        if (pos && (this.get('mapFetch') === true || this.get('mapWide') === true)) this._near(pos, LOT_NEAR).forEach(k => { if (this.parkWant.indexOf(k) < 0) this.parkWant.push(k); });
        const bad = this.park.bad || {};
        this.parkWant = this.parkWant.filter(k => !this.store.hasLots(k) && !(bad[k] >= LOT_BAD)).slice(-LOT_WANT);
        if (this.park.pending() < 2) this.park.add(this.parkWant.filter(k => this.store.has(k)).slice(0, 2), false);
    }
    // The car parks round the car, for the picture (lots.view): outlines and aisles in the car's own frame, and the
    // car park the car is in. Null where there is nothing to say, and lotWhy says why.
    //   pos    position.js's best(): { lon, lat, at, heading }, or null
    //   speed  the car's speed in metres a second, to carry its place on between two positions
    lot(pos, now, speed) {
        if (!this.parking()) { this.lotWhy = 'switched off in the settings'; return null; }
        if (!pos) { this.lotWhy = 'the car\'s position is not known'; return null; }
        const here = osm.keyOf(pos.lat, pos.lon);
        if (!this.store.hasLots(here)) { this.lotLaid = null; this.lotWhy = this.store.has(here) ? 'the car parks of the square the car is in are not on the head unit' : 'the square the car is in is not on the head unit'; return null; }
        const keys = this._near(pos, lots.REACH).filter(k => this.store.hasLots(k)), id = keys.join('|') + '#' + this.lotSaved + '#' + this.store.removed;
        if (!this.lotLaid || this.lotLaid.id !== id) this.lotLaid = { id: id, laid: lots.lay(keys.map(k => this.store.loadLots(k)), [pos.lon, pos.lat]) };
        const laid = this.lotLaid.laid, at = mm.flat([pos.lon, pos.lat], laid.origin, laid.k), known = typeof pos.heading === 'number';
        // between two positions the place is carried on at the car's speed, the way the car points
        if (!this.lotFix || this.lotFix.at !== pos.at) this.lotFix = { at: pos.at, seen: now };
        if (known && typeof speed === 'number' && speed > 0) {
            const d = speed * Math.max(0, Math.min((now - this.lotFix.seen) / 1000, LOT_COAST_S));
            at[0] += Math.cos(pos.heading) * d; at[1] += Math.sin(pos.heading) * d;
        }
        const v = lots.view(laid, at, known ? pos.heading : null);
        this.lotWhy = !v.on ? 'the car is in no car park of the map' : known ? '' : 'the direction the car points in is not known yet (it is, once the car moves)';
        return v;
    }
    // The wide download, one step: where it is switched on and nothing is being fetched, the nearest block with a
    // square that is missing is asked for. `wideWhy` says why it waits, for the Map data page.
    _wide(road, pos, now) {
        if (this.get('mapWide') !== true) { this.wide = null; this.wideCount = null; this.wideWhy = ''; this.wideHeld = false; return; }
        // what the downloads have taken from the server today
        const day = Math.floor(now / 86400000), all = this.down.all || 0;
        if (day !== this.wideDay) { this.wideDay = day; this.wideBytes = 0; }
        this.wideBytes += Math.max(0, all - this.wideSeen); this.wideSeen = all;
        if (!this.allowed()) { this.wideWhy = 'map downloads are switched off in the settings'; return; }
        const here = this._squares(road, pos)[0];
        if (here && (!this.wide || apart(this.wide.centre, here) > WIDE_MOVED)) { this.wide = { centre: here, keys: osm.within(here, this.wideM), at: 0 }; this.wideCount = null; }
        // the room for the map used up: what fits is here, the nearest squares. It is not asked for again until the
        // room is made larger, the car has moved on, or "Get map" is pressed.
        if (this.wide && this.down.refused && this.down.refused.indexOf(FULL) === 0) { this.wideFull = { room: this.room(), centre: this.wide.centre, text: this.down.refused }; this.down.refused = ''; }
        if (this.wideFull && this.wide && (this.wideFull.room !== this.room() || this.wideFull.centre !== this.wide.centre)) this.wideFull = null;
        const w = this.wide;
        if (!w) { this.wideWhy = 'where the car is, is not known yet'; return; }
        if (this.wideHeld) { this.wideWhy = 'stopped by you: "Get map" starts it again'; return; }
        if (this.down.pending() || this.park.pending()) { this.wideWhy = ''; return; }
        if (this.wideFull) { this.wideWhy = 'as much as fits is here, the nearest squares: ' + this.wideFull.text; return; }
        if (this.down.refused) { this.wideWhy = 'stopped: ' + this.down.refused; return; }
        if (this.down.state === 'failed' && !this.wideFailed) { this.wideFailed = true; this.wideNext = now + WIDE_RETRY_MS; }
        if (now < this.wideNext) { this.wideWhy = 'the server refused or was not reached: tried again in ' + Math.ceil((this.wideNext - now) / 60000) + ' min'; return; }
        this.wideFailed = false;
        if (this.wideBytes >= WIDE_DAY_BYTES) { this.wideWhy = 'enough taken from the shared server for one day: it goes on tomorrow'; return; }
        const bad = this.down.bad || {}, has = k => this.store.has(k) || bad[k] >= WIDE_BAD;
        while (w.at < w.keys.length && has(w.keys[w.at])) w.at++;
        if (w.at >= w.keys.length) { this.wideWhy = 'complete'; return; }
        const missing = osm.blockOf(w.keys[w.at]).filter(k => !has(k));
        this.down.addJobs([osm.boxOfKeys(missing).keys], false);
        this.wideWhy = '';
    }
    // How many squares of the wide download's list are on the head unit; counted again only when a square was written.
    _wideHave() {
        const w = this.wide;
        if (!w) return null;
        const id = w.centre + '#' + this.saved + '#' + this.store.count();
        if (!this.wideCount || this.wideCount.id !== id) this.wideCount = { id: id, n: w.keys.filter(k => this.store.has(k)).length };
        return this.wideCount.n;
    }
    // The squares within OWN_REACH metres of the car: its own, and those it is near an edge of.
    _near(pos, reach) {
        const far = reach || OWN_REACH * this._k, dLat = far / mm.NORTH, dLon = far / (mm.EAST * Math.cos(pos.lat * Math.PI / 180)), keys = [];
        [0, -1, 1].forEach(a => [0, -1, 1].forEach(b => {
            const key = osm.keyOf(pos.lat + a * dLat, pos.lon + b * dLon);
            if (keys.indexOf(key) < 0) keys.push(key);
        }));
        return keys;
    }
    // The road ahead worked out from the downloaded map itself, for where the navigation's map sends no course of
    // the road: from the car's own position and the direction it drives in (mapmatch.follow). Returned in the form
    // of ahead.read()'s road, as far as the picture and this module use it: { line, s, origin, key, own }.
    //   pos    position.js's best(): { lon, lat, at, heading }, or null
    //   speed  the car's speed in metres a second, to carry the place on between two positions; null where not known
    // Null where there is no such road, and ownWhy says why.
    own(pos, now, speed) {
        if (!pos) { this.route = null; this.ownAt = 0; this.ownWhy = 'the car\'s position is not known'; return null; }
        if (this.level >= 2) { this.route = null; this.ownWhy = 'the app is short of memory'; return null; }
        // asked for with every picture, worked on about once a second: between two looks the place is carried on at the car's speed
        if (this.ownAt && now - this.ownAt < OWN_MS && this.ownSaved === this.saved) return this.route ? this._ownRoad(now, speed) : null;
        this.ownAt = now; this.ownSaved = this.saved;
        if (!this.store.has(osm.keyOf(pos.lat, pos.lon))) { this.route = null; this.ownLaid = null; this.ownWhy = 'the square the car is in is not on the head unit'; return null; }
        const have = this._near(pos).filter(k => this.store.has(k)), id = have.map(k => this.store.version(k)).join('|');
        if (!this.ownLaid || this.ownLaid.id !== id) { this.ownLaid = { id: id, roads: new mm.Roads(have.map(k => this.store.load(k)), [pos.lon, pos.lat], (OWN_REACH + 500) * this._k) }; this.route = null; }
        const roads = this.ownLaid.roads, r = this.route;
        if (r && pos.at === r.at) return this._ownRoad(now, speed);
        const p = roads.lay([[pos.lon, pos.lat]])[0];
        // the car's place on the road worked out before, while the car is still on it
        if (r) {
            const on = mm.along(r.line, p, r.s - 40, r.s + 250);
            const turned = on && pos.heading !== null ? Math.abs(mm.wrap(mm.headingAt(r.line, on.s) - pos.heading)) : 0;
            const short = on && r.line.len - on.s < OWN_SHORT && on.s - r.from > OWN_DRIVEN && r.end === 'as far as is looked';
            if (on && on.aside <= OWN_ASIDE && turned <= OWN_TURNED && !short) { r.s = on.s; r.at = pos.at; r.sAt = now; this.ownWhy = ''; return this._ownRoad(now, speed); }
        }
        if (pos.heading === null) { this.route = null; this.ownWhy = 'the direction the car drives in is not known yet (it is, once the car moves)'; return null; }
        const f = mm.follow(roads, p, pos.heading, r ? r.on : null);
        if (!f) { this.route = null; this.ownWhy = 'the car is on no road of this map'; return null; }
        this.route = { key: 'own' + (++this.routes), line: f.line, s: f.s, at: pos.at, sAt: now, from: f.s, on: f.on, end: f.end, found: null };
        this.ownWhy = '';
        return this._ownRoad(now, speed);
    }
    _ownRoad(now, speed) {
        const r = this.route, coast = typeof speed === 'number' && speed > 0 ? speed * Math.max(0, Math.min((now - r.sAt) / 1000, OWN_COAST_S)) : 0;
        return { line: r.line, s: Math.min(r.line.len, r.s + coast), origin: this.ownLaid.roads.origin, key: r.key, own: true, end: r.end };
    }
    // What the map says along this road, for the picture: mapmatch.view()'s { row, things, lanes }.
    look(road) {
        // a road worked out from this map lies on it already, in the layout it was worked out in
        if (road && road.own) {
            const r = this.route;
            if (!r || r.key !== road.key || !this.ownLaid) { this.found = null; return mm.view(null); }
            if (!r.found) {
                r.found = mm.match(this.ownLaid.roads, r.line);
                // the road worked out stops where a roundabout begins: its sign there
                if (r.end === 'a roundabout') r.found.things.push({ s: r.line.len, kind: 'round' });
            }
            this.laid = null;
            this.found = { key: r.key, id: 'own', result: r.found, squares: 0, have: 0 };
            return mm.view(r.found, road.s === null || road.s === undefined ? null : road.s);
        }
        this.ownLaid = null; this.route = null;
        if (this.level >= 2) { this.laid = null; this.found = null; return mm.view(null); }
        const keys = this._squares(road);
        if (!keys.length) { this.found = null; return mm.view(null); }
        const have = keys.filter(k => this.store.has(k));
        if (!have.length) { this.found = null; return mm.view(null); }
        const id = have.map(k => this.store.version(k)).join('|');
        if (!this.laid || this.laid.id !== id) {
            this.laid = { id: id, roads: new mm.Roads(have.map(k => this.store.load(k)), road.origin, LAID_REACH * this._k) };
            this.found = null;
        }
        if (!this.found || this.found.key !== road.key || this.found.id !== id) {
            const places = this._places(road);
            this.found = { key: road.key, id: id, result: mm.match(this.laid.roads, mm.lineOf(this.laid.roads.lay(places))), squares: keys.length, have: have.length };
        }
        // the car's place on the road's own line, which is the measure the path was laid out in
        return mm.view(this.found.result, road.s === null || road.s === undefined ? null : road.s);
    }
    // The owner's press on the Map data page: fetches the squares round the car, or stops a download that runs.
    press(road, pos) {
        // "Stop" also holds the wide download, until "Get map" is pressed again
        if (this.down.pending() || this.park.pending()) { this.down.stop('stopped by you'); if (this.park.pending()) this.park.stop('stopped by you'); this.parkWant = []; this.note = ''; this.wideHeld = this.get('mapWide') === true; return; }
        if (!this.allowed()) { this.note = 'Map downloads are switched off. Turn on "Allow map downloads from OpenStreetMap" in the settings first.'; return; }
        const keys = this._squares(road, pos);
        // the car parks of the car's own square and the ring round it, each once its roads are here
        const parks = this.parking() && keys.length ? osm.around(keys[0], LOT_AROUND).filter(k => !this.store.hasLots(k)) : [];
        if (parks.length) { this.parkWant = parks; this.parkAt = 0; this.park.bad = {}; this.park.refused = ''; }
        // with the wide download switched on, the press starts it (again): it takes the nearest squares first by itself
        if (this.get('mapWide') === true && (keys.length || this.wide)) { this.wideHeld = false; this.wideNext = 0; this.wideFailed = false; this.wideFull = null; this.down.refused = ''; this.note = ''; return; }
        if (!keys.length) { this.note = 'Where the car is, is not known yet: no position service has sent a position, and the navigation no road ahead. Nothing can be fetched before that.'; return; }
        const missing = osm.around(keys[0], REACH).filter(k => !this.store.has(k)).slice(0, AROUND);
        const added = this.down.add(missing, true);
        this.note = added ? '' : parks.length ? 'The roads round here are on the head unit already. The car parks of the nearest squares are fetched now.' : 'Every square round here is on the head unit already.';
    }
    // The second button: a first press asks, a second within a few seconds removes every square.
    remove() {
        const now = this.now();
        if (this.down.pending()) this.down.stop('stopped');
        if (this.park.pending()) this.park.stop('stopped');
        this.parkWant = [];
        if (now - this.removeAt > CONFIRM_MS) { this.removeAt = now; this.note = 'Press again to remove the downloaded map from the head unit.'; return; }
        this.removeAt = 0;
        const gone = this.store.clear();
        this.saved++; this.lotSaved++; this.lotLaid = null; this.wideFull = null; this.laid = null; this.found = null; this.written = null; this.ownLaid = null; this.route = null; this.ownAt = 0;
        this.wide = null; this.wideCount = null; this.wideHeld = this.get('mapWide') === true;   // removing the map also holds the wide download
        this.note = gone + (gone === 1 ? ' square' : ' squares') + ' removed.';
    }
    // While the Map data page is open: whether the server can be reached, tried now and then. Only where allowed.
    watch() {
        const now = this.now();
        if (this.written === null) this.written = this.store.test();
        if (!this.allowed() || this.trying || (this.reachAt && now - this.reachAt < REACH_MS)) return;
        this.trying = true; this.reachAt = now;
        this.reach(this.net, (error, r) => {
            this.trying = false;
            this.reached = error ? { ok: false, note: String(error.message || error).slice(0, 70) } : { ok: r.status === 200, note: r.status === 200 ? '' : 'the server answered ' + r.status, ms: r.ms };
        });
    }
    // Everything the Map data page shows. No place, and no square's name: both say where the car is.
    status(road, pos) {
        const keys = this._squares(road, pos), f = this.found && this.found.result, things = {};
        if (f) f.things.forEach(t => { things[t.kind] = (things[t.kind] || 0) + 1; });
        const withLanes = f ? f.stretches.reduce((n, s) => n + (s.lanes.n ? s.to - s.from : 0), 0) : 0;
        return { allowed: this.allowed(), fetch: this.get('mapFetch') === true, draw: this.get('osmDraw') !== false || this.get('mapOnly') === true, first: this.get('mapFirst') !== false, only: this.get('mapOnly') === true, uplink: this.uplink(), reached: this.reached, trying: this.trying,
            squares: this.store.count(), bytes: this.store.size(), written: this.written, storeError: this.store.error,
            // the room: what the map may take, what the head unit allows the app, and how many squares went to make room
            room: this.room(), allow: this.allow, removed: this.store.removed,
            // the car parks: whether they are fetched at all, how many squares have theirs, and their download
            parks: { on: this.parking(), squares: this.store.lotCount(), bytes: this.store.lotSize(), waiting: this.parkWant.length, down: this.park.status(), why: this.lotWhy },
            down: this.down.status(), note: this.note,
            // the wide download (a setting): how many squares its list has, how many of them are here, why it waits, and what it took today
            wide: this.get('mapWide') === true ? { total: this.wide ? this.wide.keys.length : null, have: this._wideHave(), why: this.wideWhy, bytes: this.wideBytes } : null,
            path: { line: !!(road && road.line), own: !!(road && road.own), points: road && road.line ? road.line.pts.length : 0, placed: !!(road && road.s !== null && road.s !== undefined),
                ahead: road && road.line && road.s !== null && road.s !== undefined ? Math.max(0, Math.round(road.line.len - road.s)) : null, end: road && road.own ? road.end : '',
                why: road && road.line ? '' : this.ownWhy, need: keys.length, have: keys.filter(k => this.store.has(k)).length },
            match: f ? { matched: Math.round(f.matched), looked: Math.round(f.looked), lanes: Math.round(withLanes), arrows: f.stretches.filter(s => s.lanes.arrows).length, things: things } : null };
    }
    stop() { this.down.stop('the app is closing'); this.park.stop('the app is closing'); }
}
module.exports = { Maps, AROUND, REACH, CONFIRM_MS, WIDE_M, WIDE_RETRY_MS, WIDE_DAY_BYTES, ROOMS, ROOM, LOT_AROUND };
