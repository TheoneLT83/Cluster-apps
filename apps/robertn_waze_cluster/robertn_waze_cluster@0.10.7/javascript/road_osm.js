// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// Roads from OpenStreetMap, for what neither the car nor BMW's map service gives an app: how many
// lanes a road has, the arrows painted in them, where side roads join, and where traffic lights
// and stop signs stand. Map data (c) OpenStreetMap contributors, Open Database Licence.
//
// The map is taken in squares of TILE degrees from the public Overpass server, one request a
// square, and kept on the head unit in a slim form: drivable roads only, with the few tags used
// here. Nothing in this file talks to anything or touches a file: it makes the question, reads
// the answer and knows what a road's tags mean.
const TILE = 0.05;      // degrees: a square of about 5.5 km by 4 km
const SCALE = 1e6;      // places are kept as whole millionths of a degree (11 cm)
// The roads a car drives on, in the order of their weight. No service roads, tracks or paths.
const ROADS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
    'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'];
// A node's tag value -> what it is. Level crossings (railway=level_crossing) by giuseppesalatino-boop's driving-assistant
// (mgu-apps, MIT): with barriers unless crossing:barrier=no. New kinds go at the end: a square keeps the place in this list.
const CONTROLS = { traffic_signals: 'light', stop: 'stop', give_way: 'yield', mini_roundabout: 'circle', level_crossing: 'rail', level_crossing_open: 'railopen' };
const CONTROL_KEYS = Object.keys(CONTROLS);
const HIGHWAY_KEYS = ['traffic_signals', 'stop', 'give_way', 'mini_roundabout'];
// The control a node's tags make it, by its name in CONTROLS, or ''.
function controlOf(t) {
    if (t.railway === 'level_crossing') return t['crossing:barrier'] === 'no' ? 'level_crossing_open' : 'level_crossing';
    return HIGHWAY_KEYS.indexOf(t.highway) >= 0 ? t.highway : '';
}

function index(v) { return Math.floor(v / TILE + 1e-9); }
// The square a place is in, by name: two whole numbers.
function keyOf(lat, lon) { return index(lat) + '_' + index(lon); }
function isKey(key) { return typeof key === 'string' && /^-?\d{1,4}_-?\d{1,4}$/.test(key); }
// Its south, west, north and east edge in degrees.
function boxOf(key) {
    const p = key.split('_').map(Number), r = v => Math.round(v * 1e4) / 1e4;
    return [r(p[0] * TILE), r(p[1] * TILE), r((p[0] + 1) * TILE), r((p[1] + 1) * TILE)];
}
// The squares round one, the nearest first: the square itself, then ring after ring, `count` in all.
function around(key, count) {
    const p = key.split('_').map(Number), out = [];
    for (let ring = 0; out.length < count && ring < 40; ring++) {
        const cells = [];
        for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) if (Math.max(Math.abs(a), Math.abs(b)) === ring) cells.push([a, b]);
        cells.sort((m, n) => (m[0] * m[0] + m[1] * m[1]) - (n[0] * n[0] + n[1] * n[1]));
        cells.forEach(c => { if (out.length < count) out.push((p[0] + c[0]) + '_' + (p[1] + c[1])); });
    }
    return out;
}
// The question for one square, in the Overpass server's own language: the roads with their tags and their
// line, and the traffic lights, stop signs, give-way signs and level crossings.
function query(key) { return queryBox(boxOf(key), 25); }
// The same question for any box [south, west, north, east], with the seconds the server may take over it.
function queryBox(box, seconds) {
    const b = box.join(',');
    return '[out:json][timeout:' + (seconds || 25) + '];(way["highway"~"^(' + ROADS.join('|') + ')$"](' + b + ');node["highway"~"^(' + HIGHWAY_KEYS.join('|') + ')$"](' + b + ');node["railway"="level_crossing"](' + b + '););out tags geom qt;';
}

/* ---------- many squares at once (from 0.9.7) ---------- */
// A map for a wide area is thousands of squares. One question a square would be thousands of questions to a server
// that is shared; so the squares of a block are asked for in one, and the answer is shared out here.
const BLOCK = 3;        // squares along one side of a block: 9 squares in one question, about 17 km by 13 km
// The block a square lies in: every square of it, row by row. Blocks lie on a fixed grid, so two cars ask for the same ones.
function blockOf(key) {
    const p = key.split('_').map(Number), a0 = Math.floor(p[0] / BLOCK) * BLOCK, b0 = Math.floor(p[1] / BLOCK) * BLOCK, out = [];
    for (let a = 0; a < BLOCK; a++) for (let b = 0; b < BLOCK; b++) out.push((a0 + a) + '_' + (b0 + b));
    return out;
}
// The box round some squares, and every square in it: [south, west, north, east] and the squares' names.
function boxOfKeys(keys) {
    const p = keys.map(k => k.split('_').map(Number)), r = v => Math.round(v * 1e4) / 1e4;
    const a0 = Math.min.apply(null, p.map(q => q[0])), a1 = Math.max.apply(null, p.map(q => q[0])), b0 = Math.min.apply(null, p.map(q => q[1])), b1 = Math.max.apply(null, p.map(q => q[1]));
    const all = [];
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) all.push(a + '_' + b);
    return { box: [r(a0 * TILE), r(b0 * TILE), r((a1 + 1) * TILE), r((b1 + 1) * TILE)], keys: all };
}
// The squares whose middle lies within `metres` of the middle of square `key`, the nearest first.
function within(key, metres) {
    const p = key.split('_').map(Number), lat0 = (p[0] + 0.5) * TILE, north = 111320, east = 111320 * Math.cos(lat0 * Math.PI / 180);
    const da = Math.ceil(metres / (north * TILE)) + 1, db = Math.ceil(metres / (Math.max(east, 1000) * TILE)) + 1, out = [];
    for (let a = -da; a <= da; a++) for (let b = -db; b <= db; b++) {
        const y = a * TILE * north, x = b * TILE * east, d = Math.sqrt(x * x + y * y);
        if (d <= metres && Math.abs(p[0] + a) < 1800) out.push([d, (p[0] + a) + '_' + (p[1] + b)]);
    }
    return out.sort((m, n) => m[0] - n[0]).map(o => o[1]);
}
// The squares a road's line touches. A piece that crosses a square without a point in it is followed in steps of a
// quarter of a square.
function squaresOf(geometry, into) {
    let before = null;
    geometry.forEach(g => {
        if (!g || typeof g.lat !== 'number' || typeof g.lon !== 'number') return;
        into[keyOf(g.lat, g.lon)] = true;
        if (before) {
            const steps = Math.ceil(Math.max(Math.abs(g.lat - before.lat), Math.abs(g.lon - before.lon)) / (TILE / 4));
            for (let i = 1; i < steps && steps < 400; i++) into[keyOf(before.lat + (g.lat - before.lat) * i / steps, before.lon + (g.lon - before.lon) * i / steps)] = true;
        }
        before = g;
    });
    return into;
}
// The server's answer for a box, shared out to its squares: { name of the square: what of the answer lies in it }.
// A road is put into every square it touches, whole, as the server does for a single square. Throws on anything
// that is not a map answer.
function shareOut(reply, keys) {
    if (!reply || typeof reply !== 'object' || !Array.isArray(reply.elements)) throw new Error('not a map answer');
    const parts = {};
    keys.forEach(k => { parts[k] = []; });
    reply.elements.forEach(e => {
        if (!e || typeof e !== 'object') return;
        if (e.type === 'way' && Array.isArray(e.geometry)) Object.keys(squaresOf(e.geometry, {})).forEach(k => { if (parts[k]) parts[k].push(e); });
        else if (e.type === 'node' && typeof e.lat === 'number' && typeof e.lon === 'number') { const k = keyOf(e.lat, e.lon); if (parts[k]) parts[k].push(e); }
    });
    return parts;
}
// The answer for a box made slim: { name of the square: slim square }, one for every square of `keys`, an empty one
// where no road lies.
function slimBlock(reply, keys, day) {
    const parts = shareOut(reply, keys), out = {};
    keys.forEach(k => { out[k] = slim({ elements: parts[k] }, k, day); });
    return out;
}
// The same, a square at a time, for the head unit: an answer for nine squares is ten million letters, and working
// through all of it in one go would hold the picture up. The answer is shared out when the first square is taken,
// and each square is made slim when it is: `take(name)` gives the slim square once, then null.
function blockTiles(reply, keys, day) {
    if (!reply || typeof reply !== 'object' || !Array.isArray(reply.elements)) throw new Error('not a map answer');
    let parts = null;
    return { keys: keys, take(key) {
        if (!parts) parts = shareOut(reply, keys);
        const mine = parts[key];
        if (!mine) return null;
        delete parts[key];
        return slim({ elements: mine }, key, day);
    } };
}

/* ---------- car parks (from 0.9.8) ---------- */
// The map also has car parks: the outline of each, and the aisles driven in it. They are a layer of their own, asked
// for and kept apart from the roads, and only for the squares near the car: for a wide area they would be half as
// much again as the roads. Single spaces, driveways and parking along a street are not asked for.
const PARKS = ['', 'surface', 'multi-storey', 'underground', 'rooftop', 'carports', 'garage_boxes', 'sheds'];   // '': the map does not say
const ROADSIDE = { street_side: 1, lane: 1, on_kerb: 1, half_on_kerb: 1, shoulder: 1, on_street: 1 };           // along a street: no car park
const ACCESS = ['', 'yes', 'customers', 'private', 'permit', 'permissive', 'no', 'residents', 'employees', 'destination', 'delivery'];
const PSCALE = 1e5;     // their places are kept as whole hundred-thousandths of a degree (about a metre): a sketch, in less room
const LOT_MOST = 400;   // corners one outline may have; a longer one is not kept
function lotQuery(key) {
    const b = boxOf(key).join(',');
    return '[out:json][timeout:25];(way["amenity"="parking"](' + b + ');relation["amenity"="parking"](' + b + ');way["highway"="service"]["service"="parking_aisle"](' + b + '););out tags geom qt;';
}
// A line of the answer as it is kept: the first place whole, every further one as its step from the one before. An
// outline (`closed`) must come back to where it began, and is kept without that last place. Null where it is no line.
function packed(geometry, closed) {
    if (!Array.isArray(geometry)) return null;
    const flat = [];
    geometry.forEach(g => {
        if (!g || typeof g.lat !== 'number' || typeof g.lon !== 'number' || Math.abs(g.lat) > 90 || Math.abs(g.lon) > 180) return;
        const a = Math.round(g.lat * PSCALE), b = Math.round(g.lon * PSCALE), n = flat.length;
        if (!n || flat[n - 2] !== a || flat[n - 1] !== b) flat.push(a, b);
    });
    if (closed) {
        const n = flat.length;
        if (n < 8 || flat[0] !== flat[n - 2] || flat[1] !== flat[n - 1]) return null;
        flat.length = n - 2;
    }
    if (flat.length < (closed ? 6 : 4) || flat.length > LOT_MOST * 2) return null;
    const p = [flat[0], flat[1]];
    for (let i = 2; i < flat.length; i += 2) p.push(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
    return p;
}
// The server's answer to lotQuery(), made slim: what is kept on the head unit. Throws on anything that is not such
// an answer. A car park mapped as several outlines (a relation) is kept as each outer outline that is whole.
function lotSlim(reply, key, day) {
    if (!reply || typeof reply !== 'object' || !Array.isArray(reply.elements)) throw new Error('not a map answer');
    const lots = [], aisles = [];
    reply.elements.forEach(e => {
        if (!e || typeof e !== 'object' || !e.tags || typeof e.tags !== 'object') return;
        const t = e.tags;
        if (t.amenity === 'parking') {
            if (ROADSIDE[t.parking]) return;
            const rings = e.type === 'way' ? [e.geometry] : e.type === 'relation' && Array.isArray(e.members) ? e.members.filter(m => m && m.type === 'way' && m.role !== 'inner').map(m => m.geometry) : [];
            rings.forEach(g => {
                const p = packed(g, true);
                if (!p) return;
                const lot = { p: p }, kind = PARKS.indexOf(t.parking), access = ACCESS.indexOf(t.access), spaces = whole(t.capacity, 1, 99) || (typeof t.capacity === 'string' && /^\d{3,5}$/.test(t.capacity) ? Number(t.capacity) : 0);
                if (kind > 0) lot.k = kind;
                if (access > 0) lot.a = access;
                if (spaces) lot.c = spaces;
                if (t.fee === 'yes' || t.fee === 'no') lot.f = t.fee === 'yes' ? 1 : 2;
                lots.push(lot);
            });
        } else if (e.type === 'way' && t.highway === 'service' && t.service === 'parking_aisle') {
            const p = packed(e.geometry, false);
            if (!p) return;
            const aisle = { p: p }, one = onewayOf(t);
            if (one) aisle.o = one;
            aisles.push(aisle);
        }
    });
    return { v: 1, key: key, day: day, lots: lots, aisles: aisles };
}
// A slim square of car parks as the app uses it: every outline and aisle as [longitude, latitude] in degrees.
// Null for anything that is not one.
function lotOpen(tile) {
    if (!tile || tile.v !== 1 || !Array.isArray(tile.lots) || !Array.isArray(tile.aisles)) return null;
    const line = p => {
        if (!Array.isArray(p) || p.length < 4 || p.length % 2) return null;
        const pts = [];
        let lat = 0, lon = 0;
        for (let i = 0; i < p.length; i += 2) {
            lat = i ? lat + p[i] : p[0]; lon = i ? lon + p[i + 1] : p[1];
            pts.push([lon / PSCALE, lat / PSCALE]);
        }
        return pts;
    };
    const lots = [], aisles = [];
    tile.lots.forEach(l => { const pts = l && line(l.p); if (pts && pts.length >= 3) lots.push({ kind: PARKS[l.k] || '', access: ACCESS[l.a] || '', spaces: l.c || 0, fee: l.f === 1 ? 'yes' : l.f === 2 ? 'no' : '', pts: pts }); });
    tile.aisles.forEach(a => { const pts = a && line(a.p); if (pts) aisles.push({ one: a.o || 0, pts: pts }); });
    return { key: tile.key, day: tile.day, lots: lots, aisles: aisles };
}

function whole(v, low, high) { const n = typeof v === 'string' && /^\d{1,2}$/.test(v.trim()) ? Number(v) : typeof v === 'number' ? v : NaN; return n >= low && n <= high && Math.round(n) === n ? n : 0; }
// 1: only along the way as it is mapped; -1: only against it; 0: both ways.
function onewayOf(t) {
    const v = String(t.oneway === undefined ? '' : t.oneway);
    if (v === 'yes' || v === 'true' || v === '1') return 1;
    if (v === '-1' || v === 'reverse') return -1;
    if (v === 'no' || v === 'false' || v === '0') return 0;
    return t.highway === 'motorway' || t.junction === 'roundabout' || t.junction === 'circular' ? 1 : 0;
}
// Which direction of travel a sign stands for: 1 along its road as mapped, -1 against, 0 not said.
function facing(t) {
    const v = String(t.direction || t['traffic_signals:direction'] || '');
    return v === 'forward' ? 1 : v === 'backward' ? -1 : 0;
}
// The arrows of a road's lanes as mapped, kept only in the form the map documents: lanes parted by "|", arrows by ";".
function turnText(v) { return typeof v === 'string' && v.length <= 160 && /^[a-z_;|]+$/.test(v) ? v : ''; }
// The Overpass server's answer for one square, made slim: what is kept on the head unit. Throws on anything
// that is not such an answer.
function slim(reply, key, day) {
    if (!reply || typeof reply !== 'object' || !Array.isArray(reply.elements)) throw new Error('not a map answer');
    const ways = [], nodes = [];
    reply.elements.forEach(e => {
        if (!e || typeof e !== 'object' || !e.tags || typeof e.tags !== 'object') return;
        const t = e.tags;
        if (e.type === 'way' && Array.isArray(e.geometry)) {
            const cls = ROADS.indexOf(t.highway);
            if (cls < 0 || t.area === 'yes') return;
            const flat = [];
            e.geometry.forEach(g => { if (g && typeof g.lat === 'number' && typeof g.lon === 'number' && Math.abs(g.lat) <= 90 && Math.abs(g.lon) <= 180) flat.push(Math.round(g.lat * SCALE), Math.round(g.lon * SCALE)); });
            if (flat.length < 4) return;
            // the first place whole, every further one as its step from the one before
            const p = [flat[0], flat[1]];
            for (let i = 2; i < flat.length; i += 2) p.push(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
            const w = { i: typeof e.id === 'number' ? e.id : 0, c: cls, p: p }, one = onewayOf(t);
            if (one) w.o = one;
            if (t.junction === 'roundabout' || t.junction === 'circular') w.r = 1;
            const l = whole(t.lanes, 1, 12), f = whole(t['lanes:forward'], 1, 12), b = whole(t['lanes:backward'], 1, 12), both = whole(t['lanes:both_ways'], 1, 2);
            if (l) w.l = l;
            if (f) w.f = f;
            if (b) w.b = b;
            if (both) w.m = both;
            const turn = turnText(t['turn:lanes']), tf = turnText(t['turn:lanes:forward']), tb = turnText(t['turn:lanes:backward']);
            if (turn) w.t = turn;
            if (tf) w.tf = tf;
            if (tb) w.tb = tb;
            const layer = typeof t.layer === 'string' && /^-?\d$/.test(t.layer) ? Number(t.layer) : t.bridge && t.bridge !== 'no' ? 1 : t.tunnel && t.tunnel !== 'no' ? -1 : 0;
            if (layer) w.y = layer;
            ways.push(w);
        } else if (e.type === 'node' && controlOf(t) && typeof e.lat === 'number' && typeof e.lon === 'number') {
            nodes.push([CONTROL_KEYS.indexOf(controlOf(t)), facing(t), Math.round(e.lat * SCALE), Math.round(e.lon * SCALE)]);
        }
    });
    return { v: 1, key: key, day: day, ways: ways, nodes: nodes };
}
// A slim square as the rest of the app uses it: every road with its line as [longitude, latitude] in degrees.
// Returns null for anything that is not a slim square of this form.
function open(tile) {
    if (!tile || tile.v !== 1 || !Array.isArray(tile.ways) || !Array.isArray(tile.nodes)) return null;
    const ways = [];
    tile.ways.forEach(w => {
        if (!w || !Array.isArray(w.p) || w.p.length < 4 || w.p.length % 2) return;
        const pts = [];
        let lat = 0, lon = 0;
        for (let i = 0; i < w.p.length; i += 2) {
            lat = i ? lat + w.p[i] : w.p[0]; lon = i ? lon + w.p[i + 1] : w.p[1];
            pts.push([lon / SCALE, lat / SCALE]);
        }
        ways.push({ id: w.i, cls: ROADS[w.c] || 'residential', rank: w.c, one: w.o || 0, round: w.r === 1, lanes: w.l || 0, f: w.f || 0, b: w.b || 0, middle: w.m || 0,
            turn: w.t || '', tf: w.tf || '', tb: w.tb || '', layer: w.y || 0, pts: pts });
    });
    const nodes = tile.nodes.filter(n => Array.isArray(n) && n.length >= 4 && CONTROL_KEYS[n[0]]).map(n => ({ kind: CONTROLS[CONTROL_KEYS[n[0]]], facing: n[1] || 0, at: [n[3] / SCALE, n[2] / SCALE] }));
    return { key: tile.key, day: tile.day, ways: ways, nodes: nodes };
}

// The arrows painted in the lanes, from the left: one list of directions for each lane, in the names the lane row
// of the navigation uses. "none" and an empty place are a lane without an arrow.
const ARROW = { through: 'STRAIGHT_ON', left: 'LEFT', slight_left: 'SLIGHT_LEFT', sharp_left: 'HARD_LEFT', right: 'RIGHT', slight_right: 'SLIGHT_RIGHT',
    sharp_right: 'HARD_RIGHT', reverse: 'UTURN_LEFT' };
function arrowsOf(text) {
    if (!text) return null;
    return text.split('|').map(lane => lane.split(';').map(a => ARROW[a]).filter((a, i, all) => a && all.indexOf(a) === i));
}
// The lanes a road has in the direction driven. `forward`: driven along the way as it is mapped.
//   n        how many, or null where the map does not say
//   arrows   the arrows of each lane from the left, or null
//   how      '' where the map says it for this direction; else what was assumed
function lanesFor(way, forward) {
    const along = way.one === 1 ? forward : way.one === -1 ? !forward : null;   // on a one-way road: driven the right way?
    if (along === false) return { n: null, arrows: null, how: 'against a one-way road' };
    let n = null, how = '', arrows;
    if (along) { n = way.lanes || (forward ? way.f : way.b) || null; arrows = arrowsOf(way.turn || (forward ? way.tf : way.tb)); }
    else {
        n = (forward ? way.f : way.b) || null;
        arrows = arrowsOf(forward ? way.tf : way.tb);
        if (!n && way.lanes) {
            // only the total is mapped: the lanes that are for both directions come off, the rest is shared out evenly;
            // an odd rest is taken as having one lane in the middle for turning
            const rest = way.lanes - way.middle;
            n = rest <= 1 ? 1 : rest % 2 ? (rest - 1) / 2 : rest / 2;
            how = rest % 2 && rest > 1 ? 'half of ' + rest + ', taking one as a middle lane' : 'half of ' + way.lanes;
        }
    }
    if (arrows && !n) n = arrows.length;
    if (arrows && arrows.length !== n) arrows = null;        // arrows that do not fit the count are not used
    if (arrows && !arrows.some(a => a.length)) arrows = null;
    return { n: n, arrows: arrows, how: how };
}
// The whole road as the picture lays it out where the map is drawn first (from 0.9.3): the lanes the car's way, the
// lanes against, and the lanes between the two that serve both (a middle lane for turning).
//   n        lanes the car's way: the map's count, or the usual for the kind of road where it gives none
//   against  lanes the other way; 0 on a one-way road
//   middle   lanes between the two directions
//   guess    true where `n` is only the usual: the map gives no count. One lane each way, two on a motorway.
//   oneway   the road is driven one way only
// Null against a one-way road: that road is not the car's.
function layoutFor(way, forward) {
    const along = way.one === 1 ? forward : way.one === -1 ? !forward : null, mine = lanesFor(way, forward);
    if (along === false) return null;
    if (along) return { n: mine.n || (way.cls === 'motorway' ? 2 : 1), against: 0, middle: 0, guess: !mine.n, how: mine.how, oneway: true };
    const said = forward ? way.f : way.b, other = forward ? way.b : way.f;
    let middle = way.middle || 0, against = 1;
    if (other) against = other;
    else if (way.lanes && said) against = Math.max(0, way.lanes - middle - said);
    else if (way.lanes) {
        // only the total is mapped: shared out as lanesFor() does, an odd rest leaving one lane in the middle
        const rest = way.lanes - middle;
        against = rest <= 1 ? 0 : Math.floor(rest / 2);
        if (rest > 1 && rest % 2) middle++;
    }
    return { n: mine.n || 1, against: against, middle: Math.min(middle, 2), guess: !mine.n, how: mine.how, oneway: false };
}
module.exports = { TILE, ROADS, CONTROLS, BLOCK, PARKS, keyOf, isKey, boxOf, around, query, queryBox, blockOf, boxOfKeys, within, shareOut, slimBlock, blockTiles, slim, open, lanesFor, layoutFor, arrowsOf, onewayOf,
    lotQuery, lotSlim, lotOpen };
