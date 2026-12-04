// SPDX-License-Identifier: MIT
// Road Sight 0.9.6 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The downloaded map on the head unit: one small packed file for each square, in the app's own
// data folder. Reading and writing only; what a square holds is osm.js's business.
const path = require('path');
const osm = require('./road_osm.js');
const KEEP = 2;                          // squares held open at once (a layout of roads is built from them once)
const MOST_BYTES = 12 * 1024 * 1024;     // the app never keeps more map than this (Cluster functions: within its 20 MB of disk)
const NAME = /^(-?\d{1,4}_-?\d{1,4})\.json\.gz$/;
// An error by its kind only (ENOSPC, EACCES, Z_DATA_ERROR, SyntaxError). Its text would hold the file's path, and a
// square's file is named after the square: shown on the Map data page, that would say where the car is.
function kind(e) { return String(e && (e.code || e.name) || 'error').replace(/[^A-Za-z_]/g, '').slice(0, 24) || 'error'; }
class Store {
    constructor(dir, deps) {
        const d = deps || {};
        this.fs = d.fs || require('fs'); this.zlib = d.zlib || require('zlib');
        // without a data folder (the app outside the head unit) nothing is kept
        this.dir = dir ? path.join(dir, 'map') : null; this.open = {}; this.order = []; this.known = null; this.bytes = 0; this.error = '';
        this.writes = {};   // square -> how often it was written since the app started
    }
    // The squares on the head unit, read once and kept up as squares are written.
    _list() {
        if (this.known) return this.known;
        this.known = {}; this.bytes = 0;
        let names = [];
        try { names = this.dir ? this.fs.readdirSync(this.dir) : []; } catch (e) { names = []; }
        names.forEach(n => {
            const m = NAME.exec(n);
            if (!m) return;
            let size = 0;
            try { size = this.fs.statSync(path.join(this.dir, n)).size; } catch (e) { size = 0; }
            this.known[m[1]] = size; this.bytes += size;
        });
        return this.known;
    }
    // What changes when the square is written again: a layout of squares names its squares by this.
    version(key) { return key + '.' + (this.writes[key] || 0); }
    has(key) { return this._list()[key] !== undefined; }
    count() { return Object.keys(this._list()).length; }
    size() { this._list(); return this.bytes; }
    // A square as the app uses it (osm.open), or null where there is none or it cannot be read.
    load(key) {
        if (this.open[key] !== undefined) return this.open[key];
        const tile = this.read(key);
        this.open[key] = tile; this.order.push(key);
        while (this.order.length > KEEP) delete this.open[this.order.shift()];
        return tile;
    }
    // A square read from the head unit, not held open (for a look at it once).
    read(key) {
        if (!this.has(key)) return null;
        try { return osm.open(JSON.parse(this.zlib.gunzipSync(this.fs.readFileSync(path.join(this.dir, key + '.json.gz'))).toString('utf8'))); }
        catch (e) { this.error = 'a square could not be read (' + kind(e) + ')'; return null; }
    }
    // Writes a slim square (osm.slim). Returns '' or why it was not written.
    save(key, tile) {
        if (!osm.isKey(key)) return 'not a square';
        if (!this.dir) return 'the app has no data folder';
        let packed;
        try { packed = this.zlib.gzipSync(Buffer.from(JSON.stringify(tile), 'utf8')); } catch (e) { return 'could not be packed'; }
        const list = this._list(), before = list[key] || 0;
        if (this.bytes - before + packed.length > MOST_BYTES) return 'the map on the head unit is full (' + Math.round(MOST_BYTES / 1048576) + ' MB)';
        const file = path.join(this.dir, key + '.json.gz');
        try {
            try { this.fs.mkdirSync(this.dir); } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
            this.fs.writeFileSync(file + '.tmp', packed);
            this.fs.renameSync(file + '.tmp', file);
        } catch (e) { this.error = 'writing failed (' + kind(e) + ')'; return this.error; }
        list[key] = packed.length; this.bytes += packed.length - before;
        delete this.open[key]; this.order = this.order.filter(k => k !== key);
        this.writes[key] = (this.writes[key] || 0) + 1;
        return '';
    }
    // Removes every square. Returns how many went.
    clear() {
        const keys = Object.keys(this._list());
        keys.forEach(k => { try { this.fs.unlinkSync(path.join(this.dir, k + '.json.gz')); } catch (e) { /* gone already */ } });
        this.known = null; this.open = {}; this.order = []; this.bytes = 0;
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
module.exports = { Store, MOST_BYTES };
