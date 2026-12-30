// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The road ahead as the navigation's map has it.
//
// The head unit's map service (see mapask.js) answers, link by link, what the map holds for the
// road the car is expected to take. A link is one stretch of road between two junctions. This
// module
//   - keeps the answers (Book),
//   - keeps track of where on that road the car is (Place), and
//   - puts the two together (read) as plain values: whether traffic runs one way or both on this
//     stretch and whether a divider keeps it apart, the stretches ahead, and the road's line in
//     metres.
//
// What an app can ask for is nine things, and a lane count is not one of them. That is read off
// the map program itself (mapdataservice, firmware 21-07): it puts the number an app sends through
// a table of nine entries and takes every other number as "invalid". The test car agreed on
// 2026-11-30: asked for the numbers 1 to 35 it sent 1 2 3 4 5 6 7 9 for a stretch, and nothing for
// the numbers versions 0.6.0 to 0.7.0 asked about (12 to 31, taken from the program's own, longer
// list). So the lanes are drawn from what the car itself sees (steady.js); the map gives the kind
// of road and its line.
//
// Seen on the car: the path arrives (52 links, 3.2 km), every question is answered, the lengths
// fit centimetres, and the distance counted from the car's speed comes to 0.93 of the map's
// lengths. Not seen yet: any value of an answer. How each value is written is therefore still
// assumed, and the Map page shows all of them as sent.
// - Lengths are whole numbers without a unit. The unit is read off the shape points where there
//   are any (a link's length against the length of its line), else off the path's total, which
//   the service keeps at 3 km or more.
// - The place on the path is counted from the moment the path's first link changes, at the speed
//   BMW's scene reports. The navigation's "offset" of the current link is not that place: on the
//   test car it stood at 163.894 while the car was 75 m into a stretch of 164 m. It is shown as
//   sent and used only if it is a share (0 to 1), which it was not.
// No position leaves this module: the line is in metres from its own first point, and what it
// hands on for the Map page holds neither coordinates nor link numbers. (The app's page for the
// map service itself lists every value as sent, as for any service; nothing of it is logged.)
const { oneLine } = require('./road_flatten.js');

const ATTRIBUTE = { 1: 'StreetType', 2: 'FunctionalRoadClass', 3: 'TravelDirection', 4: 'AverageSpeedMap', 5: 'AverageSpeedWithTraffic',
    6: 'SpeedLimit', 7: 'ShapePoints', 8: 'DangerousCurve', 9: 'TrafficLight' };
const ID = { street: 1, frc: 2, travel: 3, speedMap: 4, speedTraffic: 5, limit: 6, shape: 7, curve: 8, light: 9 };
const STREET = { 1: 'RAIL', 2: 'TRAFFIC_CALMED_ZONE_BOTH_DIRECTIONS', 3: 'TRAFFIC_CALMED_ZONE_ONEWAY', 4: 'RESIDENTAL_AREA_BOTH_DIRECTIONS',
    5: 'RESIDENTAL_AREA_ONEWAY', 6: 'URBAN_BOTH_DIRECTIONS', 7: 'URBAN_ONEWAY', 8: 'URBAN_WITH_DIVIDING', 9: 'CITY_MOTORWAY',
    10: 'CITY_MOTORWAY_WITH_DIVIDING', 11: 'HIGHWAY', 12: 'HIGHWAY_WITH_DIVIDING', 13: 'FEDERAL_HIGHWAY', 14: 'FEDERAL_HIGHWAY_WITH_DIVIDING',
    15: 'FEDERAL_HIGHWAY_ENTRY', 16: 'FEDERAL_HIGHWAY_EXIT', 17: 'FEDERAL_HIGHWAY_ENTRY_AND_EXIT', 18: 'MOTORWAY', 19: 'MOTORWAY_ENTRY',
    20: 'MOTORWAY_EXIT', 21: 'MOTORWAY_ENTRY_AND_EXIT', 22: 'FERRY', 23: 'RACE_COURSE' };
const TRAVEL = { 1: 'NO_DIRECTION', 2: 'POSITIVE_DIRECTION', 3: 'NEGATIVE_DIRECTION', 4: 'BOTH_DIRECTIONS' };
const NO_ONCOMING = /ONEWAY|WITH_DIVIDING|ENTRY|EXIT|^MOTORWAY/;   // no traffic the other way on this carriageway
const DIVIDED = /WITH_DIVIDING|^MOTORWAY$/;                        // ... because a divider keeps it apart
const UNIT_NAME = { 1: 'm', 10: 'dm', 100: 'cm', 1000: 'mm' };
const KEEP_MS = 10 * 60000, MOST_LINKS = 80, LAID = 40;
const JOIN = 80;            // metres two links' lines may be apart and still count as joined
const OVERRUN = 40;         // metres the count may run past a link's end before the place is taken as lost
const SPEED_MS = 3000;      // without a speed for this long the place is not counted on

function list(v) { return Array.isArray(v) ? v : []; }
function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
function clamp(v, low, high) { return v < low ? low : v > high ? high : v; }
function named(v, table) { return typeof v === 'number' ? table[v] || '' : typeof v === 'string' ? v : ''; }
// The object that holds a member, wherever the binding wrapped it.
function holding(v, key, depth) {
    if (!v || typeof v !== 'object' || (depth || 0) > 3) return null;
    if (!Array.isArray(v) && v[key] !== undefined) return v;
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length && i < 8; i++) { const found = holding(v[keys[i]], key, (depth || 0) + 1); if (found) return found; }
    return null;
}
// The path as the service sends it: the links the car is expected to take, the current one first.
function pathOf(value) {
    const v = holding(value, 'mainPathLinks');
    return v ? list(v.mainPathLinks).filter(l => l && typeof l === 'object' && l.linkDescriptor) : [];
}
// A link's name inside this app: the map's numbers for it. Never shown.
function idOf(descriptor) {
    const d = descriptor && typeof descriptor === 'object' ? descriptor : {}, t = d.tileDescriptor || {};
    return [t.productId, t.tileId, t.updateRegionId, d.linkId].join('/');
}
function keyOf(link) { return idOf(link.linkDescriptor) + '|' + (link.isPositiveDirection === true ? 1 : 0); }

/* ---------- one answer ---------- */
function markOf(v) { const t = typeof v === 'number' ? ['', 'POSITIVE', 'NEGATIVE', 'BOTH'][v] || '' : String(v || ''); return /POSITIVE/.test(t) ? 'positive' : /NEGATIVE/.test(t) ? 'negative' : /BOTH/.test(t) ? 'both' : ''; }
function scopeOf(v) { const t = typeof v === 'number' ? ['', 'LINK', 'POINT', 'RANGE'][v] || '' : String(v || ''); return /RANGE/.test(t) ? 'range' : /POINT/.test(t) ? 'point' : /LINK/.test(t) ? 'link' : ''; }
// The map of attribute number to values may arrive as an object, a Map, or a list of pairs.
function pairs(map) {
    if (!map || typeof map !== 'object') return [];
    if (!Array.isArray(map) && typeof map.forEach === 'function' && typeof map.get === 'function') { const out = []; map.forEach((v, k) => out.push([k, v])); return out; }
    if (Array.isArray(map)) return map.map(e => (Array.isArray(e) ? [e[0], e[1]] : e && typeof e === 'object' ? [e.key !== undefined ? e.key : e.first, e.value !== undefined ? e.value : e.second] : [undefined, undefined]));
    return Object.keys(map).map(k => [k, map[k]]);
}
// One link's part of an answer as { number: [{ mark, scope, start, end, value }] }.
function attributes(entry) {
    const out = {};
    pairs(entry && entry.attributeMap).forEach(p => {
        const id = Number(p[0]);
        if (p[0] === undefined || p[0] === null || !isFinite(id)) return;
        const values = Array.isArray(p[1]) ? p[1] : p[1] && typeof p[1] === 'object' ? [p[1]] : [];
        out[id] = values.filter(a => a && typeof a === 'object').map(a => ({ mark: markOf(a.direction), scope: scopeOf(a.scope),
            start: num(a.range && a.range.start), end: num(a.range && a.range.end), value: a.value }));
    });
    return out;
}
// A value is one of several kinds; the binding names the kind that is filled in.
function member(value, name) { return value && typeof value === 'object' && !Array.isArray(value) && value[name] !== undefined && value[name] !== null ? value[name] : undefined; }
function travelOf(value) {
    const t = named(value && typeof value === 'object' ? member(value, 'travelDirectionValue') : value, TRAVEL);
    return /BOTH/.test(t) ? 'both' : /POSITIVE/.test(t) ? 'positive' : /NEGATIVE/.test(t) ? 'negative' : /NO_DIRECTION/.test(t) ? 'none' : '';
}
function streetOf(value) {
    const s = named(value && typeof value === 'object' ? member(value, 'adasStreetTypeValue') : value, STREET);
    return /^[A-Z_]+$/.test(s) ? s : '';
}
// A plain number, whichever of the number kinds carries it. Null for none, and for zero in every kind.
function numberOf(value) {
    if (typeof value === 'number') return isFinite(value) ? value : null;
    const found = ['intValue', 'floatValue', 'doubleValue'].map(k => member(value, k)).filter(v => typeof v === 'number' && isFinite(v) && v !== 0);
    return found.length ? found[0] : null;
}
// Shape points as [longitude, latitude], without the ones marked not valid or out of the world.
function pointsOf(value) {
    const c = Array.isArray(value) ? value : member(value, 'coordinateListValue');
    return list(c).filter(q => q && typeof q === 'object' && q.coordinatesValid !== false && num(q.latitude) !== null && num(q.longitude) !== null &&
        Math.abs(q.latitude) <= 90 && Math.abs(q.longitude) <= 180).map(q => [q.longitude, q.latitude]);
}
// A value in a few words, for the Map page. Coordinates are only counted.
function plain(value) {
    if (value === null || value === undefined) return '--';
    if (typeof value !== 'object') return String(value);
    const c = Array.isArray(value) ? value : member(value, 'coordinateListValue');
    if (Array.isArray(c) && (Array.isArray(value) || c.length)) return c.length + ' points';
    const shown = {};
    Object.keys(value).forEach(k => { const v = value[k]; if (!(v === null || v === undefined || v === 0 || v === false || v === '' || (Array.isArray(v) && !v.length))) shown[k.replace(/Value$/, '')] = v; });
    return Object.keys(shown).length ? oneLine(shown, 70).replace(/["{}]/g, '') : '0';
}

/* ---------- the answers kept ---------- */
// Per link what the map answered, for the direction it was asked in.
class Book {
    constructor() { this.links = {}; this.version = 0; this.numbers = []; }
    _entry(id) { return this.links[id] || (this.links[id] = { pos: null, neg: null, tried: { pos: 0, neg: 0 }, used: 0 }); }
    get(id) { return this.links[id] || null; }
    has(id, positive) { const e = this.links[id]; return !!(e && e[positive ? 'pos' : 'neg']); }
    tried(id, positive) { const e = this.links[id]; return e ? e.tried[positive ? 'pos' : 'neg'] : 0; }
    put(id, positive, attrs, now) {
        const e = this._entry(id), old = e[positive ? 'pos' : 'neg'];
        // a later answer with fewer numbers must not wipe what an earlier, fuller one brought
        e[positive ? 'pos' : 'neg'] = { attrs: old ? Object.assign({}, old.attrs, attrs) : attrs, at: now };
        e.used = now; this.version++;
        // every number the map has ever sent, for the Map page
        Object.keys(attrs).map(Number).forEach(n => { if (this.numbers.indexOf(n) < 0) { this.numbers.push(n); this.numbers.sort((a, b) => a - b); } });
    }
    miss(id, positive, now) { this._entry(id).tried[positive ? 'pos' : 'neg'] = now; }
    // What is neither on the path nor recent is forgotten.
    keep(ids, now) {
        const on = {};
        ids.forEach(id => { on[id] = true; if (this.links[id]) this.links[id].used = now; });
        let names = Object.keys(this.links).filter(id => { if (!on[id] && now - this.links[id].used > KEEP_MS) { delete this.links[id]; return false; } return true; });
        if (names.length > MOST_LINKS) names.filter(id => !on[id]).sort((a, b) => this.links[a].used - this.links[b].used).slice(0, names.length - MOST_LINKS).forEach(id => { delete this.links[id]; });
    }
    size() { return Object.keys(this.links).length; }
    answered() { return Object.keys(this.links).filter(id => this.links[id].pos || this.links[id].neg).length; }
}

// A stretch in words. `h`: the `here` of read(), or one of its stretches.
function roadText(h) {
    if (!h || !h.known) return 'not asked yet';
    if (h.oneway) return 'one way' + (h.divided ? ', with a divider' : '');
    return h.travel === 'both' ? 'traffic both ways' : h.travel === 'none' ? 'no traffic direction' : 'direction of travel not sent';
}

/* ---------- the road's line ---------- */
const NORTH = 110540, EAST = 111320;   // metres to a degree of latitude, and of longitude at the equator
function local(points, origin) { const k = Math.cos(origin[1] * Math.PI / 180); return points.map(p => [(p[0] - origin[0]) * EAST * k, (p[1] - origin[1]) * NORTH]); }
function hop(a, b) { const dx = a[0] - b[0], dy = a[1] - b[1]; return Math.sqrt(dx * dx + dy * dy); }
function lengthOf(pts) { let d = 0; for (let i = 1; i < pts.length; i++) d += hop(pts[i - 1], pts[i]); return d; }
// The links' lines put end to end in driving order. Each link's points are turned round where
// that joins it to its neighbour, so nothing depends on the order the map stores them in. The
// line ends at the first link without points or without a join. Returns the points, the distance
// along the line at each point and at each link's start.
function lineOf(links) {
    const parts = [];
    for (let i = 0; i < links.length; i++) {
        const pts = links[i].pts;
        if (!pts || pts.length < 2) break;
        let use = pts;
        if (i === 0) {
            const next = links[1] && links[1].pts && links[1].pts.length >= 2 ? links[1].pts : null;
            const near = q => Math.min(hop(q, next[0]), hop(q, next[next.length - 1]));
            if (next ? near(pts[0]) < near(pts[pts.length - 1]) : !links[0].positive) use = pts.slice().reverse();
        } else {
            const end = parts[i - 1][parts[i - 1].length - 1];
            if (hop(pts[pts.length - 1], end) < hop(pts[0], end)) use = pts.slice().reverse();
            if (hop(use[0], end) > JOIN) break;
        }
        parts.push(use);
    }
    if (!parts.length) return null;
    const pts = [], at = [], starts = [];
    parts.forEach(part => {
        starts.push(at.length ? at[at.length - 1] : 0);
        part.forEach(p => {
            if (pts.length && hop(pts[pts.length - 1], p) < 0.05) return;
            at.push(pts.length ? at[at.length - 1] + hop(pts[pts.length - 1], p) : 0); pts.push(p);
        });
    });
    return pts.length >= 2 ? { pts: pts, at: at, starts: starts, len: at[at.length - 1], links: parts.length } : null;
}
// The point of the line at a distance along it.
function pointAt(line, s) {
    const at = line.at, pts = line.pts, d = clamp(s, 0, line.len);
    let lo = 0, hi = at.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= d) lo = mid; else hi = mid; }
    const span = at[hi] - at[lo], f = span > 0 ? (d - at[lo]) / span : 0;
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
}
// The direction the line runs in at a distance along it, in radians, turning left counted up.
// Taken over a stretch of the line, which rounds off the corners between the map's sparse points.
function headingAt(line, s, window) {
    const w = window || 10, a = pointAt(line, s - w), b = pointAt(line, s + w);
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

/* ---------- where the car is on the path ---------- */
// The car's own speed from a message of BMW's scene, as sent. Metres a second: on the test car the
// distance counted from it came to 0.93 of the map's lengths.
function speedOf(value) { const s = holding(value, 'egoVehicle'); return s && s.egoVehicle && typeof s.egoVehicle === 'object' ? num(s.egoVehicle.absoluteVelocityX) : null; }
class Place {
    constructor() {
        this.key = ''; this.raw = null; this.unit = 100; this.entered = false;
        this.counted = 0; this.speed = null; this.speedAt = 0;
        this.link = null; this.share = null;
        this.ratios = []; this.scale = 1;
    }
    // Every message with the car's speed: the distance driven is added up.
    move(speed, now) {
        if (speed === null || speed === undefined) return;
        if (this.speed !== null && now > this.speedAt) this.counted += Math.max(0, this.speed) * Math.min((now - this.speedAt) / 1000, 1);
        this.speed = speed; this.speedAt = now;
    }
    // Every path the map service sends. When its first link is a new one, the car has just entered that link.
    path(links) {
        const first = links[0], key = first ? keyOf(first) : '';
        if (!first) return;
        if (key === this.key) { this.raw = num(first.length); return; }
        // a link driven from its start to its end tells how the distance counted compares with the map's length
        if (this.entered && this.raw !== null && this.raw / this.unit > 30) {
            const r = this.counted / (this.raw / this.unit);
            if (r > 0.1 && r < 10) { this.ratios.push(r); if (this.ratios.length > 5) this.ratios.shift(); }
            const sorted = this.ratios.slice().sort((a, b) => a - b), mid = sorted[sorted.length >> 1];
            // far off: the speed is in km/h after all. A little off (0.93 on the test car): the count is set right by that much
            this.scale = mid > 2.9 && mid < 4.4 ? 3.6 : this.ratios.length >= 3 && mid > 0.8 && mid < 1.25 ? mid : 1;
        }
        this.entered = this.key !== '';
        this.key = key; this.raw = num(first.length); this.counted = 0; this.share = null;
        this._rebase();
    }
    // The navigation's own word on the link the car is on.
    current(value) {
        const v = holding(value, 'offset');
        if (!v) return;
        this.link = { id: idOf(v.link), share: num(v.offset), valid: v.valid !== false && v.valid !== 0 };
        this._rebase();
    }
    // Until a link change has been seen, the navigation's offset says where on the link the car is, if it is a share of the link.
    _rebase() {
        const l = this.link;
        if (this.entered || !l || !l.valid || l.share === null || l.share < 0 || l.share > 1 || l.id !== this.key.split('|')[0]) return;
        if (this.share !== l.share) { this.share = l.share; this.counted = 0; }
    }
    // How far into the path's first link the car is, in metres; null when that is not known.
    where(now, key) {
        const len = this.raw !== null ? this.raw / this.unit : null, out = { into: null, how: 'not known yet', len: len, offset: this.link ? this.link.share : null, ratio: null };
        if (this.ratios.length) { const sorted = this.ratios.slice().sort((a, b) => a - b); out.ratio = sorted[sorted.length >> 1]; }
        if (!key || key !== this.key) return out;
        let base;
        if (this.entered) { base = 0; out.how = 'counted since this stretch began'; }
        else if (this.share !== null && len !== null) { base = (/\|1$/.test(key) ? this.share : 1 - this.share) * len; out.how = 'from the navigation\'s offset, taken as a share of the stretch'; }
        else { out.how = 'not known until the next stretch begins'; return out; }
        if (this.speed === null || now - this.speedAt > SPEED_MS) { out.how = 'not known: the car\'s speed is missing'; return out; }
        const into = base + (this.counted + Math.max(0, this.speed) * clamp((now - this.speedAt) / 1000, 0, 1)) / this.scale;
        if (len !== null && into > len + OVERRUN) { out.how = 'lost: counted further than the stretch is long'; return out; }
        out.into = len !== null ? Math.min(into, len) : into;
        return out;
    }
}

/* ---------- the two together ---------- */
// What the answers say about each link of the path, and the path's line. Worked out once for
// each path and each new answer.
function layout(book, path, stamp) {
    const key = book.version + '|' + (stamp !== undefined && stamp !== null ? stamp : path.map(l => keyOf(l) + ':' + l.length).join(','));
    if (book.laid && book.laid.key === key) return book.laid;
    let origin = null;
    const links = path.slice(0, LAID).map(l => {
        const positive = l.isPositiveDirection === true, id = idOf(l.linkDescriptor), entry = book.get(id);
        const mine = entry && entry[positive ? 'pos' : 'neg'], other = entry && entry[positive ? 'neg' : 'pos'];
        const all = number => { const a = mine && mine.attrs[number], b = other && other.attrs[number]; return a && a.length ? a : b && b.length ? b : []; };
        const any = number => { const a = all(number); return a.length ? a[0].value : undefined; };
        const street = streetOf(any(ID.street)), travel = travelOf(any(ID.travel));
        const oneway = travel === 'positive' || travel === 'negative' || NO_ONCOMING.test(street);
        let pts = null;
        const coords = pointsOf(any(ID.shape));
        if (coords.length >= 2) {
            if (!origin) origin = coords[0];
            pts = local(coords, origin);
            if (pts.some((p, i) => i > 0 && hop(pts[i - 1], p) > 3000)) pts = null;
        }
        return { id: id, positive: positive, raw: num(l.length), known: !!(mine || other), oneway: oneway, divided: DIVIDED.test(street), street: street, travel: travel,
            limit: numberOf(any(ID.limit)), lights: all(ID.light).length, curve: all(ID.curve).length > 0, pts: pts };
    });
    // the unit of the lengths: a link's length against the length of its own line, else the path's total
    const ratios = links.filter(l => l.pts && l.raw !== null && l.raw > 0 && lengthOf(l.pts) > 5).map(l => l.raw / lengthOf(l.pts)).sort((a, b) => a - b);
    const sum = path.reduce((n, l) => n + (num(l.length) || 0), 0);
    let unit;
    if (ratios.length) { const r = ratios[ratios.length >> 1]; unit = [1, 10, 100, 1000].reduce((best, u) => (Math.abs(Math.log(r / u)) < Math.abs(Math.log(r / best)) ? u : best), 1); }
    else unit = sum >= 1.5e6 ? 1000 : sum >= 1.5e5 ? 100 : sum >= 1.5e4 ? 10 : 1;
    // everything that was sent about the current link, for the Map page
    const entry = links.length ? book.get(links[0].id) : null, rows = [];
    if (entry) Object.keys(ATTRIBUTE).map(Number).forEach(n => rows.push([n + ' ' + ATTRIBUTE[n], sent(entry, links[0].positive, n)]));
    book.laid = { key: key, links: links, unit: unit, byShape: ratios.length > 0, total: sum / unit, line: lineOf(links), sent: rows, origin: origin };
    return book.laid;
}
function same(a, b) { return a.known && b.known && a.oneway === b.oneway && a.divided === b.divided && a.street === b.street; }
// One row of the Map page: what was sent under a number for the current link.
function sent(entry, positive, number) {
    const answer = entry && (entry[positive ? 'pos' : 'neg'] || entry[positive ? 'neg' : 'pos']), values = list(answer && answer.attrs[number]);
    if (!values.length) return 'nothing';
    return values.slice(0, 3).map(a => plain(a.value) + ' (' + (a.mark ? 'marked ' + a.mark : 'no mark') +
        (a.scope === 'range' ? ', part ' + a.start + ' to ' + a.end : a.scope === 'point' ? ', point ' + a.start : '') + ')').join(', ') + (values.length > 3 ? ' and ' + (values.length - 3) + ' more' : '');
}
// Everything known about the road ahead at this moment.
//   state      'no path' | 'not asked yet' | 'answered'
//   here       this stretch: { oneway, divided, street, travel, limit, known, to } - `to`: metres this holds on for
//   stretches  the stretches ahead for the Map page
//   line, s    the road's line in metres and where the car is on it (null when not known)
//   origin     the place the line's metres count from, [longitude, latitude]; key: a name that changes when the line does.
//              For laying the downloaded map onto the line (maps.js). Never shown and never logged: it says where the car is.
function read(book, place, path, now, more) {
    const extra = more || {};
    const out = { state: 'no path', links: path.length, total: null, unit: '', byShape: false, place: null, here: null, stretches: [], line: null, s: null, origin: null, key: '',
        sent: [], numbers: book.numbers, asked: extra.asked || null, offered: extra.offered === undefined ? null : extra.offered };
    if (!path.length) return out;
    const laid = layout(book, path, extra.stamp), L = laid.links, len = i => (L[i].raw !== null ? L[i].raw / laid.unit : null);
    out.total = laid.total; out.unit = UNIT_NAME[laid.unit]; out.byShape = laid.byShape;
    out.state = L.some(l => l.known) ? 'answered' : 'not asked yet';
    if (place) place.unit = laid.unit;
    const at = place ? place.where(now, keyOf(path[0])) : { into: null, how: 'not known yet', len: len(0), offset: null, ratio: null };
    out.place = at;
    const cur = L[0], len0 = len(0);
    // how long this kind of road holds on: to the first link ahead that differs or is not known
    let to = null;
    if (at.into !== null && len0 !== null) {
        to = Math.max(0, len0 - at.into);
        for (let i = 1; i < L.length && same(L[i], cur) && len(i) !== null; i++) to += len(i);
    }
    out.here = { oneway: cur.oneway, divided: cur.divided, street: cur.street, travel: cur.travel, limit: cur.limit, known: cur.known, to: to };
    // the stretches ahead, links of the same kind taken together
    let from = at.into !== null && len0 !== null ? -at.into : null;
    const alike = (a, b) => (a.known ? same(a, b) && a.limit === b.limit : !b.known);
    L.forEach((l, i) => {
        const n = len(i), last = out.stretches[out.stretches.length - 1];
        if (last && alike(L[i - 1], l)) { last.len = last.len === null || n === null ? null : last.len + n; last.lights += l.lights; last.curve = last.curve || l.curve; last.shape = last.shape && !!l.pts; }
        else out.stretches.push({ from: i === 0 ? 0 : from === null ? null : Math.max(0, from), len: i === 0 && at.into !== null && n !== null ? Math.max(0, n - at.into) : n,
            oneway: l.oneway, divided: l.divided, travel: l.travel, street: l.street, limit: l.limit, lights: l.lights, curve: l.curve, known: l.known, shape: !!l.pts });
        if (from !== null) from = n === null ? null : from + n;
    });
    // the line, and the car's place on it (the line's own measure, which may differ a little from the map's lengths)
    if (laid.line) {
        out.line = laid.line; out.origin = laid.origin; out.key = laid.key;
        if (at.into !== null) {
            const first = laid.line.starts.length > 1 ? laid.line.starts[1] : laid.line.len;
            out.s = len0 !== null && len0 > 0 ? clamp(at.into * first / len0, 0, first) : Math.min(at.into, first);
        }
    }
    out.sent = laid.sent;
    return out;
}
module.exports = { Book, Place, read, roadText, attributes, pathOf, idOf, keyOf, lineOf, pointAt, headingAt, speedOf, numberOf, travelOf, streetOf, pointsOf, plain, local,
    ATTRIBUTE, ID, STREET, NO_ONCOMING };
