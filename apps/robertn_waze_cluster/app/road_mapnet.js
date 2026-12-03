// SPDX-License-Identifier: MIT
// Road Sight 0.9.6 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The one place this app talks to the internet: asking the public Overpass server of
// OpenStreetMap for the roads of a square, and nothing else. Only ever to HOST, only when the
// owner has allowed map downloads in the settings, and never with anything about the car beyond
// the square asked for.
//
// On the head unit an app reaches the internet through the Store's uplink (package flag
// "mguInternet"). The uplink routes the app's traffic but leaves the head unit's own name lookup
// as it is, so names are looked up with the name servers the uplink was given (LEASE).
const https = require('https');
const zlib = require('zlib');
const osm = require('./road_osm.js');
const HOST = 'overpass-api.de';
const LEASE = '/run/mgu-uplink/lease.json';
const MOST_WIRE = 8 * 1024 * 1024, MOST_TEXT = 32 * 1024 * 1024;   // an answer larger than this is not taken
const ASK_MS = 90000, REACH_MS = 40000;   // the public server is shared and can be slow: half a minute for a square has been seen
const PAUSE_MS = 1500;              // between two squares: the server is shared
const WAIT_MS = 20000, TRIES = 3;   // after a refusal or a failure, and how often a square is tried
const GIVE_UP = 5;                  // failures in a row after which the download stops

// The name servers of the uplink, as a lookup function for a request; null where there is no uplink lease.
function leaseLookup(leasePath, deps) {
    const fs = deps && deps.fs || require('fs'), dns = deps && deps.dns || require('dns');
    if (!leasePath || !fs.existsSync(leasePath)) return null;
    return function (hostname, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        let servers;
        try { servers = JSON.parse(fs.readFileSync(leasePath, 'utf8')).dns; } catch (e) { servers = null; }
        if (!Array.isArray(servers) || !servers.length) { callback(new Error('the uplink names no name server')); return; }
        let resolver;
        try { resolver = new dns.Resolver(); resolver.setServers(servers); } catch (e) { callback(new Error('the uplink\'s name servers are not usable')); return; }
        resolver.resolve4(hostname, (error, addresses) => {
            if (error || !addresses || !addresses.length) { callback(error || new Error('no address for ' + hostname)); return; }
            if (options && options.all) callback(null, addresses.map(a => ({ address: a, family: 4 })));
            else callback(null, addresses[0], 4);
        });
    };
}
// How the uplink stands, for the Map data page: 'no uplink' | 'uplink without name servers' | 'uplink ready'.
function uplink(leasePath, deps) {
    const fs = deps && deps.fs || require('fs');
    try {
        if (!fs.existsSync(leasePath)) return 'no uplink';
        const servers = JSON.parse(fs.readFileSync(leasePath, 'utf8')).dns;
        return Array.isArray(servers) && servers.length ? 'uplink ready' : 'uplink without name servers';
    } catch (e) { return 'uplink not readable'; }
}
// One request to HOST. `done(error, { status, text, wire, ms })`. Returns a handle with destroy().
function send(method, path, body, opts, done) {
    const o = opts || {}, started = Date.now();
    let finished = false, deadline = null;
    const end = (error, result) => { if (finished) return; finished = true; clearTimeout(deadline); done(error, result); };
    const headers = { 'user-agent': 'RoadSight/' + (o.version || '0') + ' (iDrive app)', 'accept-encoding': 'gzip', 'accept': 'application/json' };
    let data = null;
    if (body !== null && body !== undefined) { data = Buffer.from(body, 'utf8'); headers['content-type'] = 'application/x-www-form-urlencoded'; headers['content-length'] = data.length; }
    const settings = { host: HOST, port: 443, method: method, path: path, headers: headers };
    if (o.ca) settings.ca = o.ca;
    const lookup = leaseLookup(o.leasePath === undefined ? LEASE : o.leasePath, o);
    if (lookup) settings.lookup = lookup;
    let req;
    try {
        req = (o.request || https.request)(settings, res => {
            const chunks = [];
            let size = 0;
            res.on('data', chunk => {
                size += chunk.length;
                if (size > MOST_WIRE) { end(new Error('the answer is too large')); req.destroy(); return; }
                chunks.push(chunk);
            });
            res.on('error', error => end(error));
            res.on('aborted', () => end(new Error('the answer was cut off')));
            res.on('end', () => {
                const raw = Buffer.concat(chunks);
                const finish = text => end(null, { status: res.statusCode, text: text, wire: size, ms: Date.now() - started });
                if (/gzip/i.test(String(res.headers && res.headers['content-encoding'] || ''))) {
                    zlib.gunzip(raw, (error, plain) => {
                        if (error) { end(new Error('the answer could not be unpacked')); return; }
                        if (plain.length > MOST_TEXT) { end(new Error('the answer is too large')); return; }
                        finish(plain.toString('utf8'));
                    });
                } else finish(raw.toString('utf8'));
            });
        });
    } catch (e) { end(e); return { destroy() {} }; }
    const limit = o.timeoutMs || ASK_MS;
    req.setTimeout(limit, () => { end(new Error('no answer in ' + Math.round(limit / 1000) + ' s')); req.destroy(); });
    // a socket's own limit does not cover a name lookup or a connection that never comes about
    deadline = setTimeout(() => { end(new Error('no answer in ' + Math.round(limit / 1000) + ' s')); req.destroy(); }, limit + 2000);
    req.on('error', error => end(error));
    req.end(data);
    return { destroy() { end(new Error('stopped')); try { req.destroy(); } catch (e) { /* closed already */ } } };
}
// Whether the server can be reached at all: `done(error, { status, ms })`. Sends nothing about the car.
function reach(opts, done) {
    return send('GET', '/api/status', null, Object.assign({ timeoutMs: REACH_MS }, opts), (error, r) => done(error, r ? { status: r.status, ms: r.ms } : null));
}
// The roads of one square: `done(error, slimSquare, { wire, ms })`. `error.again` says whether trying later can help.
function fetchSquare(key, day, opts, done) {
    if (!osm.isKey(key)) { done(new Error('not a square')); return { destroy() {} }; }
    return send('POST', '/api/interpreter', 'data=' + encodeURIComponent(osm.query(key)), opts, (error, r) => {
        if (error) { error.again = true; done(error); return; }
        if (r.status !== 200) {
            const e = new Error(r.status === 429 ? 'the server asks to wait (429)' : r.status === 504 || r.status === 503 ? 'the server is busy (' + r.status + ')' : 'the server answered ' + r.status);
            e.again = r.status === 429 || r.status >= 500; done(e); return;
        }
        let tile;
        try { tile = osm.slim(JSON.parse(r.text), key, day); } catch (e) { const bad = new Error('the answer was not a map: ' + String(e && e.message || e).slice(0, 40)); bad.again = false; done(bad); return; }
        // the server reports a question it could not finish in the answer itself
        if (/"remark"\s*:\s*"[^"]*(runtime error|timed out|out of memory)/i.test(r.text.slice(-600))) { const busy = new Error('the server could not finish the question'); busy.again = true; done(busy); return; }
        done(null, tile, { wire: r.wire, ms: r.ms });
    });
}
// Fetches squares one after another and puts them in the store. Driven by tick(now); nothing happens
// without `allowed()` saying yes.
class Downloader {
    constructor(store, opts) {
        const o = opts || {};
        this.store = store; this.opts = o; this.allowed = o.allowed || (() => false); this.log = o.log || { info() {}, warn() {} };
        this.fetch = o.fetch || fetchSquare;
        this.queue = []; this.busy = null; this.next = 0; this.tries = 0; this.row = 0;
        this.done = 0; this.failed = 0; this.total = 0; this.wire = 0; this.state = 'idle'; this.note = ''; this.lastMs = null;
    }
    // Adds squares that are not on the head unit yet. Returns how many were added.
    add(keys, fresh) {
        if (fresh) { this.done = 0; this.failed = 0; this.total = 0; this.wire = 0; this.row = 0; this.note = ''; }
        let added = 0;
        keys.forEach(k => { if (osm.isKey(k) && !this.store.has(k) && this.queue.indexOf(k) < 0 && this.busy !== k) { this.queue.push(k); added++; } });
        this.total += added;
        if (added && this.state !== 'working') this.state = 'waiting';
        return added;
    }
    pending() { return this.queue.length + (this.busy ? 1 : 0); }
    stop(why) {
        this.queue = [];
        if (this.handle) { try { this.handle.destroy(); } catch (e) { /* gone */ } }
        this.handle = null; this.busy = null; this.state = 'stopped'; this.note = why || 'stopped';
    }
    tick(now) {
        // switched off in the settings while a download runs: it stops at once, and a question that is out is dropped
        if ((this.busy || this.queue.length) && !this.allowed()) { this.stop('map downloads are switched off in the settings'); return; }
        if (this.busy || !this.queue.length) { if (!this.busy && !this.queue.length && (this.state === 'working' || this.state === 'waiting')) this.state = 'idle'; return; }
        if (now < this.next) { this.state = 'waiting'; return; }
        const key = this.queue[0];
        this.busy = key; this.state = 'working';
        const day = Math.floor(now / 86400000);
        this.handle = this.fetch(key, day, this.opts.net || {}, (error, tile, info) => {
            if (this.busy !== key) return;   // stopped meanwhile
            this.busy = null; this.handle = null;
            const at = (this.opts.now || Date.now)();
            if (!error) {
                const refused = this.store.save(key, tile);
                if (refused) { this.failed += this.queue.length; this.queue = []; this.state = 'failed'; this.note = refused; return; }
                this.queue.shift(); this.done++; this.tries = 0; this.row = 0; this.wire += info ? info.wire : 0; this.lastMs = info ? info.ms : null;
                this.next = at + PAUSE_MS; this.state = this.queue.length ? 'waiting' : 'idle'; this.note = '';
                return;
            }
            this.note = String(error.message || error).slice(0, 70); this.row++;
            if (this.row >= GIVE_UP) { this.failed += this.queue.length; this.queue = []; this.state = 'failed'; this.log.warn('road-sight map download stopped: ' + this.note); return; }
            if (error.again && ++this.tries < TRIES) { this.next = at + WAIT_MS * this.tries; this.state = 'waiting'; return; }
            this.queue.shift(); this.failed++; this.tries = 0; this.next = at + PAUSE_MS; this.state = this.queue.length ? 'waiting' : 'idle';
        });
    }
    status() { return { state: this.state, done: this.done, failed: this.failed, total: this.total, left: this.pending(), wire: this.wire, note: this.note, lastMs: this.lastMs }; }
}
module.exports = { HOST, LEASE, send, reach, fetchSquare, leaseLookup, uplink, Downloader, PAUSE_MS, WAIT_MS, TRIES, GIVE_UP };
