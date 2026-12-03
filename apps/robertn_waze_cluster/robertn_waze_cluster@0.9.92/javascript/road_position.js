// SPDX-License-Identifier: MIT
// Road Sight 0.9.6 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The car's own position, read from the head unit's position services.
//
// Up to 0.9.1 the app knew where the car is from one thing only: the path ahead that the
// navigation's map sends (ahead.js). A parked car has no such path, and neither has a car whose
// map service sends no shape of the road, so the downloaded map could be neither fetched nor
// used there. The head unit has services that say where the car is, directly. This module reads
// them. Each is subscribed read-only, like every other service of the app (collector.js): no
// setter, no method and no getter of any of them is ever called.
//
// The sources, in the order they are used. The first that holds a usable position is the car's
// position; the others stand by, and each is compared with it:
//   1. the navigation's own position, on the road it has matched the car to
//   2. the satellite fix as the navigation passes it on
//   3. the head unit's own satellite receiver
//   4. the position as it runs on the car's network
//   5. the position feed for the driver assistance: its reckoned position, then its satellite fix
//   6. the satellite unit's own message
//
// How each writes a position was read in the head unit's own software (packages of 21-11, on the
// build PC; nothing was read from a car), and is in FORMATS below with where it was read. For 1
// to 4 the form is established there. For 5 and 6 the head unit holds no program that writes or
// reads them, so their form is not established: such a source is used only after a stated
// reading of it has agreed with a source of known form, five times running, on the car itself.
//
// The same care for the direction a source sends. Where the software shows which way round it
// counts, it is used at once. Where it does not, it is held against the direction the car moves
// in, and used once that has shown which way round it counts.
//
// The position stays in this module and in maps.js. It is never logged, never shown on a page,
// and never sent anywhere: what the pages get is which source is in use and how old its last
// position is (status), and the app's pages for these services show counts only.
const NORTH = 110540, EAST = 111320;   // metres to a degree of latitude, and of longitude at the equator
const EVENT_MS = 5000;        // a cyclic message older than this is no longer where the car is
const STALE_MS = 5000;        // a held value this much older than another source's, and this far from it, is taken as stuck:
const STUCK = 150;            // metres
const FAR = 500;              // metres two sources may lie apart and still be the same car
const PAIR_MS = 3000;         // two positions are compared only if they arrived within this of each other
const MOVE = 8;               // metres the car must move before its direction is read off its movement,
const MOVE_MS = 10000;        // and within this time: a satellite fix wanders a few metres while the car stands
const COURSE_MS = 4000;       // a direction from movement this fresh is the car moving now
const TURN = 0.8;             // radians a sent direction may differ from the movement's and still agree
const DOUBT = 3;              // disagreements in a row after which a source is set aside
const NEAR = 50;              // metres within which a reading of unknown form agrees with a source of known form
const CONFIRM = 5;            // such agreements in a row after which that reading is taken as the source's form
const SURE = 5, TRUST = 3;    // which way round a sent direction counts: evidence from -SURE to SURE, used from TRUST

function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
// The object that holds a member, wherever the binding wrapped it. Lists are not looked into: a
// location carries lists of other places (its entrances, its area on the map).
function holding(v, key, depth) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || (depth || 0) > 6) return null;
    if (v[key] !== undefined) return v;
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length && i < 24; i++) { const inside = holding(v[keys[i]], key, (depth || 0) + 1); if (inside) return inside; }
    return null;
}
// A whole number may arrive as a number, a string of digits, or (64 bits) a BigInt-like object.
function whole(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'string' && /^-?\d{1,20}$/.test(v)) return Number(v);
    if (v && typeof v === 'object' && typeof v.toString === 'function' && /^-?\d{1,20}$/.test(String(v))) return Number(String(v));
    return null;
}
// A compass direction (degrees, north 0, turning right counted up) as this app's angle: radians, east 0, turning left counted up.
function fromCompass(degrees) { return wrap((90 - degrees) * Math.PI / 180); }
// Degrees brought into 0 up to 360, or null.
function round360(v) { const h = num(v); return h === null ? null : ((h % 360) + 360) % 360; }
// A position as [longitude, latitude] in degrees, or a word on why it is none.
function place(lon, lat) {
    if (lon === null || lat === null) return 'no numbers in it';
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return 'out of the world';
    if (Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6) return 'empty (zero, zero)';
    return [lon, lat];
}
const found = (at, compass, speed, more) => (typeof at === 'string' ? at : Object.assign({ at: at, compass: compass === undefined ? null : compass, speed: speed === undefined ? null : speed }, more));

/* ---------- how each service writes a position ---------- */
// Every reader returns { at: [lon, lat], compass, speed } or a word on why the message holds no position.
// compass: degrees as sent, 0 up to 360; speed: metres a second; either may be null.
//   proved    the form was read in the head unit's software
//   compass   true: which way round the sent direction counts was read there too (north 0, turning right counted
//             up, after the reader's own conversion); 'check': it was not, and the car's movement has to show it
//   side      for a source whose direction and speed come in a member of their own
//   readings  for a source whose form is not established: the readings tried, each used only once confirmed
const FORMATS = {};

// 1 and 2: the navigation's Positioning service (0xFB0C), offered by the navigation's own program.
// Read in that program (NavController, 21-11): the builder of currentLocation (0x1c78d40) checks its own position
// against -90..90 and -180..180 (0x2d438f0), then sets coordinatesValid and copies the two numbers unchanged
// (0x1c79267); without a valid position the flag stays false and both stay 0. So: degrees, as 64-bit floating-point
// numbers. Its heading is brought into 0 up to 360 and not scaled (0x1c791c4). BMW's own app code on the head unit
// (the SDK inside its preinstalled trigger service app) reads the same members, flat, the same way.
// Not read there: which way round the heading counts. Everything read fits north 0 and turning right; the
// positioning core that makes it was not opened. Hence 'check'.
function coordinate(c) {
    if (!c) return 'no coordinate in it';
    if (c.coordinatesValid === false || c.coordinatesValid === 0) return 'marked not valid';
    return place(num(c.longitude), num(c.latitude));
}
FORMATS.nav = { proved: true, compass: 'check', read(value) {
    const at = coordinate(holding(value, 'latitude'));
    const top = holding(value, 'status') || {}, status = typeof top.status === 'number' ? top.status : String(top.status || '');
    // OFF_MAP (4): the navigation has no map under the car, and its position is then the receiver's own
    return found(at, round360((holding(value, 'heading') || {}).heading), null, { offMap: status === 4 || status === 'OFF_MAP' });
} };
// rawPositionData: the same coordinate (0x1c789f0), with the kind of fix: NO_FIX 0, FIX_1D 1, FIX_2D 2, FIX_3D 3 (0x1c78960).
FORMATS.fix = { proved: true, compass: 'check', read(value) {
    const top = holding(value, 'fixType');
    if (!top) return 'no fix in it';
    const fix = typeof top.fixType === 'number' ? top.fixType : ['NO_FIX', 'FIX_1D', 'FIX_2D', 'FIX_3D'].indexOf(String(top.fixType));
    if (!(fix >= 2)) return 'no satellite fix';
    return found(coordinate(top.position), round360(top.heading));
} };

// 3 and 4: the position as BMW's networks carry it, in two services of one layout: PositioningCAN (0xB527) from the
// head unit's own satellite receiver, and GPSData (0xB535) from the car's network.
// Read in three places that agree. BMW's CarPlay program reads GPSData (21-11, 0x121ae0 and 0x121bb0): a value
// outside 1823483648..2471483648 (latitude) or 1499483648..2795483648 (longitude) is no position, and otherwise
// degrees = (value - 2147483648) / 3600000: thousandths of an arc second, counted from 2^31. BMW's own app code
// has the same sum and the same limits. And the receiver's program writes PositioningCAN with the reverse of it
// (libnavsens_mgu, 0xabca0), and 0xFFFFFFFF where it has no fix.
// The direction is one byte in steps of 360/256 degrees that counts turning LEFT: CarPlay, which needs a compass
// direction, takes 360 - value * 1.40625 (0x121c80), and the receiver's program writes it the matching way round
// (0xabce0); 255 is "none". The speed is (value - 32768) / 100 metres a second, 65535 "none" (0x121f20).
// The catalog's default for a position nobody has set is 2147483647 twice: taken as "not set".
const MAS = 3600000, HALF = 2147483648;
function unsigned(v) { const n = whole(v); return n !== null && n < 0 ? n + 4294967296 : n; }
function networkPlace(lonRaw, latRaw) {
    const lon = unsigned(lonRaw), lat = unsigned(latRaw);
    if (lon === null || lat === null) return 'no numbers in it';
    if (lon === 2147483647 && lat === 2147483647) return 'not set';
    if (lat < 1823483648 || lat > 2471483648 || lon < 1499483648 || lon > 2795483648) return 'no satellite fix';
    return place((lon - HALF) / MAS, (lat - HALF) / MAS);
}
function networkSide(headingRaw, speedRaw) {
    const h = whole(headingRaw), v = whole(speedRaw);
    return { compass: h === null || h < 0 || h >= 255 ? null : (360 - h * 1.40625) % 360, speed: v === null || v < 32768 || v >= 65535 ? null : (v - 32768) / 100 };
}
const network = tail => ({ proved: true, compass: true,
    read(value) { const c = holding(value, 'statusGPSLatitude' + tail); return c ? found(networkPlace(c['statusGPSLongitude' + tail], c['statusGPSLatitude' + tail])) : 'no position in it'; },
    side(value) { const c = holding(value, 'statusHeadingGPS' + tail); return c ? networkSide(c['statusHeadingGPS' + tail], c['speedGPS' + tail]) : null; } });
FORMATS.own = network('MOST');
FORMATS.can = network('CAN');

// 5: the position feed for the driver assistance (0xB086). No program of the head unit offers it and none reads it
// (every package of 21-11 was looked through), so nothing there says how its two whole numbers are scaled. The
// family it belongs to carries map data, whose own measure is 360 degrees over 2^32; that is the first reading
// tried. Its direction is a number of degrees by its type's name; which way round is not known ('check'). Its
// speed has no known unit and is not used.
function assist(value, scale) {
    const c = holding(value, 'longitude');
    if (!c) return 'no position in it';
    const lon = whole(c.longitude), lat = whole(c.latitude);
    return found(lon === null || lat === null ? 'no numbers in it' : place(lon * scale, lat * scale), round360((holding(value, 'heading') || {}).heading));
}
FORMATS.dr = FORMATS.gps = { proved: false, compass: 'check', readings: [
    { name: 'the map\'s measure', read: v => assist(v, 360 / 4294967296) },
    { name: 'ten-millionths of a degree', read: v => assist(v, 1e-7) }] };

// 6: the satellite unit's own message (0xE021). Again nothing in the head unit offers or reads it. It carries a
// text, which by its name is the receiver's NMEA 0183 output, and two 64-bit whole numbers without a stated unit.
// The text is read as that standard's GGA and RMC sentences, each only with a matching checksum; the numbers under
// the scales such units use.
function minutes(text, side, digits) {
    const m = new RegExp('^(\\d{' + digits + '})(\\d{2}(?:\\.\\d+)?)$').exec(text || '');
    if (!m || !/^[NSEW]$/.test(side || '') || Number(m[2]) >= 60) return null;
    const d = Number(m[1]) + Number(m[2]) / 60;
    return side === 'S' || side === 'W' ? -d : d;
}
function nmea(value) {
    const top = holding(value, 'nmeaString'), text = top && typeof top.nmeaString === 'string' ? top.nmeaString : '';
    if (text.indexOf('$') < 0) return 'no text in it';
    const lines = text.split(/[\r\n]+/);
    let at = null, compass = null, speed = null, why = 'no position sentence in its text';
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim(), m = /^\$[A-Z]{2}(GGA|RMC),([^*]*)\*([0-9A-Fa-f]{2})$/.exec(line);
        if (!m) continue;
        let sum = 0;
        for (let j = 1; j < line.length - 3; j++) sum ^= line.charCodeAt(j);
        if (sum !== parseInt(m[3], 16)) { why = 'its text fails its checksum'; continue; }
        // GGA: time, latitude, N or S, longitude, E or W, kind of fix ...   RMC: time, A for valid, latitude, N or S, longitude, E or W, knots, course ...
        const f = m[2].split(','), k = m[1] === 'GGA' ? 1 : 2;
        if (m[1] === 'GGA' ? !(Number(f[5]) > 0) : f[1] !== 'A') { why = 'no satellite fix'; continue; }
        const got = place(minutes(f[k + 2], f[k + 3], 3), minutes(f[k], f[k + 1], 2));
        if (typeof got === 'string') { why = got; continue; }
        at = got;
        if (m[1] === 'RMC') { if (/^\d+(\.\d+)?$/.test(f[6] || '')) speed = Number(f[6]) * 0.514444; if (/^\d+(\.\d+)?$/.test(f[7] || '')) compass = round360(Number(f[7])); }
    }
    return found(at || why, compass, speed);
}
function unit(value, scale) {
    const c = holding(value, 'latitude'), fix = holding(value, 'gnss2dFix') || {};
    if (!c) return 'no position in it';
    const no = v => v === 0 || v === 'FALSE';
    if (no(fix.gnss2dFix) && no(fix.gnss3dFix)) return 'no satellite fix';
    const lon = whole(c.longitude), lat = whole(c.latitude);
    return found(lon === null || lat === null ? 'no numbers in it' : place(lon * scale, lat * scale));
}
FORMATS.gnss = { proved: false, compass: 'check', readings: [
    { name: 'its text (NMEA)', read: nmea },
    { name: 'billionths of a degree', read: v => unit(v, 1e-9) },
    { name: 'ten-millionths of a degree', read: v => unit(v, 1e-7) },
    { name: 'thousandths of an arc second', read: v => unit(v, 1 / MAS) }] };

// The sources in the order they are used. `service` and `member` are the names in services.js; `also` is the
// member that carries the direction and the speed, where they come apart from the position; `held` marks a value
// the service keeps and sends on change (good for as long as the service is there), against a message sent
// every so often.
const SOURCES = [
    { id: 'nav', service: 'Positioning', member: 'currentLocation', held: true, name: 'navigation', long: 'the navigation\'s own position' },
    { id: 'fix', service: 'Positioning', member: 'rawPositionData', held: true, name: 'satellite fix', long: 'the satellite fix the navigation passes on' },
    { id: 'own', service: 'PositioningCAN', member: 'statusGpsPosition', also: 'statusGpsPositionExtension', held: true, name: 'receiver', long: 'the head unit\'s own satellite receiver' },
    { id: 'can', service: 'GPSData', member: 'GPSPositionCAN', also: 'GPSPositionExtendedCAN', held: true, name: 'car network', long: 'the position on the car\'s network' },
    { id: 'dr', service: 'AssistPositioning', member: 'deadReckoningPosition', held: false, name: 'assistance (reckoned)', long: 'the assistance feed\'s reckoned position' },
    { id: 'gps', service: 'AssistPositioning', member: 'gPSPosition', held: false, name: 'assistance (satellite)', long: 'the assistance feed\'s satellite fix' },
    { id: 'gnss', service: 'GnssPositioning', member: 'positioning', held: false, name: 'satellite unit', long: 'the satellite unit\'s own message' }
];

class Position {
    // opts.offered(service): whether a service's provider is there (true, false, or null for not known yet).
    // opts.sources: other sources than the app's own, each with its `format` (the tests' way in).
    constructor(opts) {
        const o = opts || {};
        this.offered = o.offered || (() => null);
        this.sources = (o.sources || SOURCES).map(s => {
            const format = s.format || FORMATS[s.id];
            return { spec: s, format: format, count: 0, good: 0, at: 0, fix: null, why: '', apart: null, differs: 0, side: null,
                sense: format.compass === true ? SURE : 0,                        // which way round its direction counts
                reading: null, agree: (format.readings || []).map(() => 0), tried: null };   // for a form not established
        });
        this.used = null;          // the source in use
        this.stuck = null;         // a source before it whose held value was left behind
        this.anchor = null;        // the place the direction of movement is measured from, and when the car was there: { lon, lat, at }
        this.course = null; this.courseAt = 0;   // the direction of movement, and when it was last measured
        this.speed = null; this.last = null;
        this.mover = null;         // the source whose positions the movement is read off
    }
    // Whether a member of a service is one this module reads.
    reads(service, member) { return this.sources.some(s => s.spec.service === service && (s.spec.member === member || s.spec.also === member)); }
    // Every value of a position service as it arrives.
    note(service, member, value, now) {
        const src = this.sources.filter(s => s.spec.service === service && s.spec.member === member)[0];
        if (!src) {
            // the direction and the speed that come beside a position
            const host = this.sources.filter(s => s.spec.service === service && s.spec.also === member)[0];
            if (!host) return false;
            let side = null;
            try { side = host.format.side(value); } catch (e) { side = null; }
            host.side = side;
            return true;
        }
        src.count++;
        let got;
        try { got = src.format.proved ? src.format.read(value) : this._tried(src, value, now); } catch (e) { got = 'not in the form expected'; }
        if (typeof got === 'string' || !got) { src.why = got || 'nothing in it'; src.fix = null; return true; }
        src.why = ''; src.good++; src.at = now;
        src.fix = { lon: got.at[0], lat: got.at[1], compass: got.compass, speed: got.speed, offMap: got.offMap === true };
        this._compare(src, now);
        if (this._choose(now) === src) this._moved(src, now);
        return true;
    }
    _apart(a, b) {
        const k = Math.cos(a.lat * Math.PI / 180);
        return Math.sqrt(Math.pow((a.lon - b.lon) * EAST * k, 2) + Math.pow((a.lat - b.lat) * NORTH, 2));
    }
    _known(s) { return s.format.proved || s.reading !== null; }
    // The first other source of known form that holds a position of about this moment: of all of them, or only
    // of those before this one.
    _beside(src, now, before) {
        for (let j = 0; j < this.sources.length; j++) {
            const other = this.sources[j];
            if (other === src) { if (before) return null; continue; }
            if (other.fix && this._known(other) && other.differs < DOUBT && Math.abs(other.at - now) <= PAIR_MS) return other;
        }
        return null;
    }
    // A message of a source whose form is not established: every reading of it is held against a source of known
    // form. One that lies within 50 m of it five times running is this source's form from then on.
    _tried(src, value, now) {
        const ref = this._beside(src, now, false);
        let got = null, best = null;
        src.format.readings.forEach((r, k) => {
            let g;
            try { g = r.read(value); } catch (e) { g = 'not in the form expected'; }
            if (g && typeof g !== 'string' && ref) {
                const apart = this._apart({ lon: g.at[0], lat: g.at[1] }, ref.fix);
                src.agree[k] = apart <= NEAR ? src.agree[k] + 1 : 0;
                if (src.reading === null && src.agree[k] >= CONFIRM) src.reading = k;
                if (!best || apart < best.apart) best = { name: r.name, apart: apart, times: src.agree[k] };
            }
            if (k === (src.reading === null ? 0 : src.reading)) got = g;
        });
        if (ref) src.tried = best || { name: '', apart: Infinity, times: 0 };
        return src.reading === null ? (typeof got === 'string' ? got : 'its form is not established') : got;
    }
    // A source against the first source before it that holds a position of about the same moment.
    _compare(src, now) {
        const other = this._beside(src, now, true);
        if (!other) return;
        src.apart = this._apart(src.fix, other.fix);
        if (src.apart > FAR) src.differs++; else src.differs = 0;
    }
    _live(src, now) {
        if (!src.fix || !this._known(src) || src.differs >= DOUBT) return false;
        return src.spec.held ? this.offered(src.spec.service) !== false : now - src.at <= EVENT_MS;
    }
    // The source whose position is the car's: the first that holds one. A held value that another source has left
    // behind, in time and in place, is taken as stuck.
    _choose(now) {
        const live = this.sources.filter(s => this._live(s, now));
        let pick = live[0] || null;
        this.stuck = null;
        if (pick) {
            const fresher = !pick.spec.held ? null : live.filter(s => s !== pick && s.at - pick.at > STALE_MS && this._apart(s.fix, pick.fix) > STUCK)[0];
            if (fresher) { this.stuck = pick; pick = fresher; }
        }
        this.used = pick;
        return pick;
    }
    // What a source sends beside its position: its direction (degrees as sent) and its speed.
    _sent(src) {
        const f = src.fix, side = src.side || {};
        return { compass: !src.format.compass ? null : f.compass !== null ? f.compass : typeof side.compass === 'number' ? side.compass : null,
            speed: f.speed !== null ? f.speed : typeof side.speed === 'number' ? side.speed : null };
    }
    // The direction and the speed of the car, read off how its position moves.
    _moved(src, now) {
        const f = src.fix;
        // two sources lie some metres apart: the step from one to the other is not the car moving
        if (this.mover !== src) { this.mover = src; this.last = null; this.anchor = null; }
        if (this.last && now > this.last.at && now - this.last.at < 3000) {
            const v = this._apart(f, this.last) / ((now - this.last.at) / 1000);
            if (v < 90) this.speed = this.speed === null ? v : this.speed + (v - this.speed) * 0.5;
        }
        this.last = { lon: f.lon, lat: f.lat, at: now };
        if (!this.anchor || this._apart(f, this.anchor) > 400 || now - this.anchor.at > MOVE_MS) { this.anchor = { lon: f.lon, lat: f.lat, at: now }; return; }
        const d = this._apart(f, this.anchor);
        if (d < MOVE) return;
        const k = Math.cos(f.lat * Math.PI / 180);
        this.course = Math.atan2((f.lat - this.anchor.lat) * NORTH, (f.lon - this.anchor.lon) * EAST * k);
        this.courseAt = now; this.anchor = { lon: f.lon, lat: f.lat, at: now };
        // The direction the source sends, against the direction the car moves in: counted turning right, and counted
        // turning left. Driving north or south both fit and say nothing; fitting neither takes from what was believed.
        const h = this._sent(src).compass;
        if (h === null) return;
        const right = Math.abs(wrap(fromCompass(h) - this.course)) <= TURN, left = Math.abs(wrap(fromCompass(360 - h) - this.course)) <= TURN;
        if (right && !left) src.sense = Math.min(SURE, src.sense + 1);
        else if (left && !right) src.sense = Math.max(-SURE, src.sense - 1);
        else if (!right && !left) src.sense -= src.sense > 0 ? 1 : src.sense < 0 ? -1 : 0;
    }
    // Where the car is, or null: { lon, lat, at, heading, how, speed, source }.
    //   heading  the direction it drives in: radians, east 0, turning left counted up; null where not known
    //   how      where that direction is from: 'sent' | 'movement' | ''
    //   speed    metres a second, from the source or from how the position moves; null where not known
    best(now) {
        const src = this._choose(now);
        if (!src) return null;
        const f = src.fix, sent = this._sent(src), moving = this.course !== null && now - this.courseAt <= COURSE_MS;
        let heading = null, how = '';
        if (sent.compass !== null && Math.abs(src.sense) >= TRUST) { heading = fromCompass(src.sense > 0 ? sent.compass : 360 - sent.compass); how = 'sent'; }
        else if (this.course !== null) { heading = this.course; how = 'movement'; }
        return { lon: f.lon, lat: f.lat, at: src.at, heading: heading, how: how, speed: sent.speed !== null ? sent.speed : moving ? this.speed : null,
            source: src.spec.id, offMap: f.offMap };
    }
    // What the Map data page says. No position is in it: which source is in use, how old its last position is,
    // where the direction is from, and a word on each source.
    status(now) {
        const best = this.best(now), used = this.used;
        const far = m => (m >= 10000 ? Math.round(m / 1000) + ' km' : m >= 1000 ? Math.round(m / 100) / 10 + ' km' : Math.round(m) + ' m');
        const word = s => {
            const offered = this.offered(s.spec.service), read = s.reading !== null ? ' (read as ' + s.format.readings[s.reading].name + ')' : '';
            if (s === used) return 'in use' + read;
            if (s === this.stuck) return 'left behind: unchanged while the car moved on';
            if (!s.count) return offered === false ? 'not offered' : offered === true ? 'silent' : 'waiting';
            if (!this._known(s)) {
                if (!s.tried) return 'sends; not used: its form is not known, and no source of known form has sent beside it';
                return s.tried.apart <= NEAR ? 'sends; fits as ' + s.tried.name + ' (checked ' + s.tried.times + ' of ' + CONFIRM + ' times)' : 'sends; not used: fits no form tried';
            }
            if (!s.fix) return 'sends no position (' + s.why + ')';
            if (s.differs >= DOUBT) return 'set aside: ' + far(s.apart) + ' from the one in use';
            if (!this._live(s, now)) return 'stopped';
            return 'stands by' + (s.apart !== null && s.apart <= FAR ? ', agrees' : '') + read;
        };
        const sends = used ? this._sent(used).compass !== null : false, sure = used ? Math.abs(used.sense) >= TRUST : false;
        return { known: !!best, source: used ? used.spec.long : '', age: used ? Math.max(0, now - used.at) : null, held: !!(used && used.spec.held),
            heading: !best ? '' : best.how === 'sent' ? 'as that source sends it' + (used.sense < 0 ? ', counted the other way round' : '') : best.how === 'movement' ? 'from how the car moves' : 'not known until the car moves',
            // a direction is sent and not used: because it does not fit how the car moves, or because the car has not yet shown which way round it counts
            sentOff: sends && !sure && used.format.compass === true, sentWait: sends && !sure && used.format.compass !== true,
            offMap: !!(best && best.offMap),
            sources: this.sources.map(s => ({ name: s.spec.name, text: word(s) })) };
    }
}
module.exports = { Position, FORMATS, SOURCES, fromCompass, holding, whole, place, nmea, FAR, STUCK, NEAR, CONFIRM, EVENT_MS, MOVE, MOVE_MS };
