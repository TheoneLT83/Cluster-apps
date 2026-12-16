// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The downloaded map on the head unit: one small packed file for each square, in the app's own
// data folder. Reading and writing only; what a square holds is osm.js's business. From 0.9.8 a square may have a
// second file, its car parks.
//
// Room (from 0.9.8). The head unit gives every app a limit for its files, and the app's package says how much it
// asks for (package.json, oapAppSettings.maxDiskUsage). Up to 0.9.7 the package asked for the app kit's usual 20 MB
// while the map was let grow to 96 and then 512 MB. Now the package asks for DECLARED, and the map keeps to what is
// left of that after RESERVE, and to less where the owner chooses less in the settings (maps.js). When a square does
// not fit, squares further from the car than it are removed, the furthest first; when there is none further, it is
// not written. So the map on the head unit is always the squares nearest the car that fit.
const path = require('path');
const osm = require('./road_osm.js');
const KEEP = 2;                          // squares held open at once (Cluster functions: a layout of roads is built from them once)
const DECLARED = 20 * 1024 * 1024;       // Cluster functions: the app kit's usual 20 MB of disk, for the whole app
const RESERVE = 8 * 1024 * 1024;         // of it, left alone: the installed app and its log; the rest is margin (12 MB of map)
const MOST_BYTES = DECLARED - RESERVE;   // the most the map may ever take
const FULL = 'the room for the map is used up';
const NAME = /^(-?\d{1,4}_-?\d{1,4})(\.p)?\.json\.gz$/;
// An error by its kind only (ENOSPC, EDQUOT, EACCES, Z_DATA_ERROR, SyntaxError). Its text would hold the file's path, and a
// square's file is named after the square: shown on the Map data page, that would say where the car is.
function kind(e) { return String(e && (e.code || e.name) || 'error').replace(/[^A-Za-z_]/g, '').slice(0, 24) || 'error'; }
// What the head unit allows the app, as its package says it; DECLARED where the package cannot be read (off the car).
function allowance(deps) {
    const fs = deps && deps.fs || require('fs');
    try {
        const n = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).oapAppSettings.maxDiskUsage;
        return typeof n === 'number' && n > 0 && isFinite(n) ? n : DECLARED;
    } catch (e) { return DECLARED; }
}
class Store {
    constructor(dir, deps) {
        const d = deps || {};
        this.fs = d.fs || require('fs'); this.zlib = d.zlib || require('zlib');
        // without a data folder (the app outside the head unit) nothing is kept
        this.dir = dir ? path.join(dir, 'map') : null; this.open = {}; this.order = []; this.known = null; this.parks = null; this.bytes = 0; this.parkBytes = 0; this.error = '';
        this.most = typeof d.most === 'function' ? d.most : () => MOST_BYTES;   // the bytes the map may take now
        this.centre = null;    // the square the car is in, once known: what is furthest from it goes first
        this.removed = 0;      // squares removed to make room, since the app started
        this.writes = {};   // square -> how often it was written since the app started
    }
    // The squares on the head unit, read once and kept up as squares are written. A file left half written by an
    // app that was stopped is removed: nothing else would ever take it away.
    _list() {
        if (this.known) return this.known;
        this.known = {}; this.parks = {}; this.bytes = 0; this.parkBytes = 0;
        let names = [];
        try { names = this.dir ? this.fs.readdirSync(this.dir) : []; } catch (e) { names = []; }
        names.forEach(n => {
            if (/\.json\.gz\.tmp$/.test(n)) { try { this.fs.unlinkSync(path.join(this.dir, n)); } catch (e) { /* stays */ } return; }
            const m = NAME.exec(n);
            if (!m) return;
            let size = 0;
            try { size = this.fs.statSync(path.join(this.dir, n)).size; } catch (e) { size = 0; }
            if (m[2]) { this.parks[m[1]] = size; this.parkBytes += size; } else this.known[m[1]] = size;
            this.bytes += size;
        });
        return this.known;
    }
    // What changes when the square is written again: a layout of squares names its squares by this.
    version(key) { return key + '.' + (this.writes[key] || 0); }
    has(key) { return this._list()[key] !== undefined; }
    hasLots(key) { this._list(); return this.parks[key] !== undefined; }
    count() { return Object.keys(this._list()).length; }
    lotCount() { this._list(); return Object.keys(this.parks).length; }
    size() { this._list(); return this.bytes; }          // roads and car parks together
    lotSize() { this._list(); return this.parkBytes; }
    _file(key, lots) { return path.join(this.dir, key + (lots ? '.p' : '') + '.json.gz'); }
    _read(key, lots) {
        const name = lots ? 'p' + key : key;
        if (this.open[name] !== undefined) return this.open[name];
        let tile = null;
        if (lots ? this.hasLots(key) : this.has(key)) {
            try { const raw = JSON.parse(this.zlib.gunzipSync(this.fs.readFileSync(this._file(key, lots))).toString('utf8')); tile = lots ? osm.lotOpen(raw) : osm.open(raw); }
            catch (e) { tile = null; this.error = 'a square could not be read (' + kind(e) + ')'; }
        }
        this.open[name] = tile; this.order.push(name);
        while (this.order.length > KEEP) delete this.open[this.order.shift()];
        return tile;
    }
    // A square as the app uses it (osm.open), or null where there is none or it cannot be read.
    load(key) { return this._read(key, false); }
    // Its car parks (osm.lotOpen), or null.
    loadLots(key) { return this._read(key, true); }
    // A square read from the head unit, not held open (for a look at it once).
    read(key) {
        if (!this.has(key)) return null;
        try { return osm.open(JSON.parse(this.zlib.gunzipSync(this.fs.readFileSync(this._file(key, false))).toString('utf8'))); }
        catch (e) { this.error = 'a square could not be read (' + kind(e) + ')'; return null; }
    }
    // How far a square is from the car's, in squares (a square is narrower than it is tall away from the equator).
    _far(key) {
        const p = key.split('_').map(Number), c = this.centre.split('_').map(Number), k = Math.cos((c[0] + 0.5) * osm.TILE * Math.PI / 180);
        return Math.sqrt(Math.pow(p[0] - c[0], 2) + Math.pow((p[1] - c[1]) * k, 2));
    }
    // Takes a square off the head unit, with its car parks.
    drop(key) {
        this._list();
        [false, true].forEach(lots => {
            const sizes = lots ? this.parks : this.known;
            if (sizes[key] === undefined) return;
            try { this.fs.unlinkSync(this._file(key, lots)); } catch (e) { /* gone already */ }
            this.bytes -= sizes[key]; if (lots) this.parkBytes -= sizes[key];
            delete sizes[key]; delete this.open[lots ? 'p' + key : key];
        });
        this.order = this.order.filter(n => n !== key && n !== 'p' + key);
    }
    // Makes sure `grow` more bytes fit, for square `key`: '' or why not. Only squares further from the car than
    // `key` are removed for it, so a square never drives out one that is nearer.
    _fit(grow, key) {
        const most = this.most(), full = FULL + ' (' + Math.round(most / 1048576) + ' MB)';
        if (this.bytes + grow <= most) return '';
        if (!this.centre || !osm.isKey(this.centre)) return full;
        const mine = this._far(key);
        for (let guard = 0; this.bytes + grow > most && guard < 5000; guard++) {
            let worst = null, far = mine + 1e-9;
            Object.keys(this.known).concat(Object.keys(this.parks)).forEach(k => { const f = this._far(k); if (f > far) { far = f; worst = k; } });
            if (!worst) return full;
            this.drop(worst); this.removed++;
        }
        return this.bytes + grow <= most ? '' : full;
    }
    // After the room was made smaller in the settings: the furthest squares go until the rest fits. Returns how many went.
    trim() {
        this._list();
        const most = this.most();
        if (this.bytes <= most || !this.centre || !osm.isKey(this.centre)) return 0;
        const byFar = Object.keys(Object.assign({}, this.known, this.parks)).map(k => [this._far(k), k]).sort((a, b) => b[0] - a[0]);
        let gone = 0;
        while (this.bytes > most && gone < byFar.length) { this.drop(byFar[gone++][1]); this.removed++; }
        return gone;
    }
    _write(key, tile, lots) {
        if (!osm.isKey(key)) return 'not a square';
        if (!this.dir) return 'the app has no data folder';
        let packed;
        try { packed = this.zlib.gzipSync(Buffer.from(JSON.stringify(tile), 'utf8')); } catch (e) { return 'could not be packed'; }
        this._list();
        const sizes = lots ? this.parks : this.known, before = sizes[key] || 0;
        const refused = this._fit(packed.length - before, key);
        if (refused) return refused;
        const file = this._file(key, lots);
        try {
            try { this.fs.mkdirSync(this.dir); } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
            this.fs.writeFileSync(file + '.tmp', packed);
            this.fs.renameSync(file + '.tmp', file);
        } catch (e) {
            try { this.fs.unlinkSync(file + '.tmp'); } catch (gone) { /* was never there */ }
            this.error = 'writing failed (' + kind(e) + ')'; return this.error;
        }
        sizes[key] = packed.length; this.bytes += packed.length - before; if (lots) this.parkBytes += packed.length - before;
        const name = lots ? 'p' + key : key;
        delete this.open[name]; this.order = this.order.filter(k => k !== name);
        if (!lots) this.writes[key] = (this.writes[key] || 0) + 1;
        return '';
    }
    // Writes a slim square (osm.slim). Returns '' or why it was not written.
    save(key, tile) { return this._write(key, tile, false); }
    // Writes a square's car parks (osm.lotSlim). Returns '' or why not.
    saveLots(key, tile) { return this._write(key, tile, true); }
    // Removes every square. Returns how many went.
    clear() {
        const keys = Object.keys(this._list()), parks = Object.keys(this.parks);
        keys.forEach(k => { try { this.fs.unlinkSync(this._file(k, false)); } catch (e) { /* gone already */ } });
        parks.forEach(k => { try { this.fs.unlinkSync(this._file(k, true)); } catch (e) { /* gone already */ } });
        this.known = null; this.parks = null; this.open = {}; this.order = []; this.bytes = 0; this.parkBytes = 0;
        return keys.length;
    }
    // Whether the app can write and read back in its data folder: '' or why not.
    test() {
        if (!this.dir) return 'the app has no data folder';
        const file = path.join(this.dir, 'write-test.tmp'), text = 'road sight ' + Date.now();
        try {
            try { this.fs.mkdirSync(this.dir); } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
            this.fs.writeFileSync(file, text);
            const back = this.fs.readFileSync(file, 'utf8');
            this.fs.unlinkSync(file);
            return back === text ? '' : 'what was written did not read back';
        } catch (e) { return kind(e); }
    }
}
module.exports = { Store, MOST_BYTES, DECLARED, RESERVE, FULL, allowance };
