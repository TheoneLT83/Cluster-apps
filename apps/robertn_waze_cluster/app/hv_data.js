// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * hv_data - a plug-in hybrid's high-voltage battery for the HUD, from idrive7-apps' eDrive: the power in or out of it
 * now and its real electric range (the range eDrive's Range page has, learned from this car's driving).
 *
 * eDrive reads the battery unit over the head unit's diagnostic link; two apps doing that at once disturb each other,
 * so this app does not: eDrive writes what it has to SHARED, a file anyone may read ({ t, kw, soc, rangeKm, limitOut,
 * limitIn }), at each new power (eDrive 2.9: as fast as the car's eDRIVE needle), and this reads it as soon as it is
 * written (its folder watched), and every READ_MS besides. While the HUD or the cluster shows the power or the charge, this
 * says so in WANTED ({ t, power, soc }, each second): eDrive 2.8.4 then reads the power as fast as with its own
 * screen open, and the charge too. Only while eDrive is installed (installed(): an app folder beside this one whose
 * staged id is "edrive", or its file seen) is the electric range offered.
 *
 * After a head-unit start /tmp is empty, and eDrive writes its file only once asked: while the battery's readings
 * are chosen (asked()), this asks for the charge PROBES after it starts and after the car is in use again (probe()),
 * each time for PROBE_MS (eDrive started with the car reads it every 10 s while asked), and no more once the file is
 * there.
 *
 *   const hv = new HvData({ log, appRoot });
 *   hv.start(); hv.stop();
 *   hv.installed()             eDrive is on the unit
 *   hv.power(), hv.range()     kW (+ the battery gives power, - it takes it) and km, or null (eDrive not running,
 *                              or not read lately)
 *
 * eDrive's fast kW is worked out from the cluster's eDRIVE needle, which flicks on a light touch of the pedal or the
 * brake (100 kW for a moment, then back). A fast kW more than SPIKE_KW from the battery's last reading (kwRead) is
 * shown only once a reading comes near it or it has held CONFIRM_MS; meanwhile power() is the reading.
 *   hv.soc()                   the battery's charge, %, or null
 *   hv.powerShown()            the power eased toward the last reading (for a bar that moves smoothly)
 *   hv.limits()                { out, in }: the kW the battery allows now (eDrive 2.9: its limits), or null
 *   hv.want({ power, soc })    what is shown now (WANTED for eDrive)
 *   hv.on('change', fn)
 */
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const SHARED = '/tmp/mgu-edrive.json', WANTED = '/tmp/mgu-edrive-wanted.json';
const WANT_MS = 1000, EASE_MS = 80;
const SPIKE_KW = 25, CONFIRM_MS = 1500;
const READ_MS = 1000, POWER_FRESH_MS = 5000, RANGE_FRESH_MS = 120000, LOOK_MS = 60000;
const EDRIVE = 'edrive';
const PROBES = [15000, 30000, 60000, 120000, 240000], PROBE_MS = 12000;

const num = (v) => typeof v === 'number' && isFinite(v);

class HvData extends EventEmitter {
    constructor(opts) {
        const o = opts || {};
        super();
        this.log = o.log || { info() {}, warn() {} };
        this.appRoot = o.appRoot || null;
        this.asked = o.asked || (() => false);
        this.wantedFile = o.wantedFile || WANTED;
        this.probeTimers = [];
        this.probes = o.probes || PROBES; this.probeMs = o.probeMs || PROBE_MS;
        this.file = o.file || SHARED;
        this.last = null; this.text = '';
        this.found = null; this.lookedAt = 0;
        this.timer = null;
        this.wanted = { power: false, soc: false };
        this.wantedAt = 0;
        this.shownKw = null; this.shownAt = 0;
        this.jumpAt = 0;
    }

    start() {
        if (this.timer) return;
        const read = () => {
            let text = '';
            try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) { /* eDrive not running */ }
            if (text === this.text) return;
            this.text = text;
            try { this.last = text ? JSON.parse(text) : null; } catch (e) { this.last = null; }
            this.emit('change');
        };
        read();
        // a new file is renamed over SHARED: the folder's watch sees it at once; read every READ_MS too, in case
        this.timer = setInterval(() => { read(); this._tellWanted(); }, READ_MS);
        try {
            const name = path.basename(this.file);
            this.watcher = fs.watch(path.dirname(this.file), (ev, f) => { if (!f || f === name) read(); });
            this.watcher.on('error', () => { this.watcher = null; });
        } catch (e) { this.watcher = null; }
    }

    /* Asks a running eDrive for the charge PROBES after now, while its readings are chosen and its file is not there. */
    probe() {
        this.probeTimers.forEach(clearTimeout);
        this.probeTimers = this.probes.map((at) => setTimeout(() => {
            if (this.last || fs.existsSync(this.file) || !this.asked()) return;
            const until = Date.now() + this.probeMs;
            const ask = () => {
                if (Date.now() > until || fs.existsSync(this.file)) { clearInterval(iv); return; }
                this._write({ t: Date.now(), power: false, soc: true });
            };
            const iv = setInterval(ask, this.probeMs / 12);
            ask();
        }, at));
        this.probeTimers.forEach((x) => { if (x.unref) x.unref(); });
    }

    _write(w) {
        try {
            fs.writeFileSync(this.wantedFile + '.tmp', JSON.stringify(w), { mode: 0o644 });
            fs.renameSync(this.wantedFile + '.tmp', this.wantedFile);
        } catch (e) { /* /tmp not writable: eDrive reads at its own pace */ }
    }

    stop() {
        clearInterval(this.timer);
        this.timer = null;
        if (this.watcher) { try { this.watcher.close(); } catch (e) { /* gone */ } this.watcher = null; }
    }

    /* eDrive is on the unit: an app folder beside this one holding it (looked at once a minute), or its file seen. */
    installed() {
        if (this.last || fs.existsSync(this.file)) return true;
        if (Date.now() - this.lookedAt > LOOK_MS) {
            this.lookedAt = Date.now();
            const was = this.found;
            this.found = false;
            try {
                const parent = path.dirname(this.appRoot);
                this.found = fs.readdirSync(parent).some((d) => {
                    try {
                        return JSON.parse(fs.readFileSync(path.join(parent, d, 'source', 'javascript', 'kit', 'app-spec.json'), 'utf8')).id === EDRIVE;
                    } catch (e) { return false; }
                });
            } catch (e) { /* nothing to look in */ }
            if (was !== this.found) this.log.info('eDrive ' + (this.found ? 'is installed: the electric range from it' : 'is not installed: no electric range'));
        }
        return !!this.found;
    }

    want(w) {
        const was = this.wanted;
        this.wanted = { power: !!(w && w.power), soc: !!(w && w.soc) };
        // a change is told at once (eDrive reads fast for it), the same again each WANT_MS
        if (was.power !== this.wanted.power || was.soc !== this.wanted.soc) { this.wantedAt = 0; this._tellWanted(); }
    }

    /* WANTED, each second while something is wanted: eDrive reads fast for it. */
    _tellWanted() {
        const w = this.wanted;
        if (!(w.power || w.soc) || Date.now() - this.wantedAt < WANT_MS) return;
        this.wantedAt = Date.now();
        this._write({ t: Date.now(), power: w.power, soc: w.soc });
    }

    soc() {
        const l = this._fresh(RANGE_FRESH_MS);
        return l && num(l.soc) ? l.soc : null;
    }

    powerShown() {
        const kw = this.power(), now = Date.now();
        if (kw === null) { this.shownKw = null; return null; }
        if (this.shownKw === null) this.shownKw = kw;
        else this.shownKw += (kw - this.shownKw) * Math.min(1, (now - this.shownAt) / EASE_MS);
        this.shownAt = now;
        return this.shownKw;
    }

    _fresh(ms) {
        return this.last && num(this.last.t) && Date.now() - this.last.t < ms ? this.last : null;
    }

    power() {
        const l = this._fresh(POWER_FRESH_MS);
        if (!l || !num(l.kw)) return null;
        if (!l.fast || !num(l.kwRead) || Math.abs(l.kw - l.kwRead) <= SPIKE_KW) { this.jumpAt = 0; return l.kw; }
        const now = Date.now();
        if (!this.jumpAt) this.jumpAt = now;
        return now - this.jumpAt >= CONFIRM_MS ? l.kw : l.kwRead;
    }

    limits() {
        const l = this._fresh(RANGE_FRESH_MS);
        return l && num(l.limitOut) && l.limitOut > 0 ? { out: l.limitOut, in: num(l.limitIn) && l.limitIn > 0 ? l.limitIn : null } : null;
    }

    range() {
        const l = this._fresh(RANGE_FRESH_MS);
        return l && num(l.rangeKm) ? l.rangeKm : null;
    }
}

module.exports = { HvData, SHARED, WANTED, SPIKE_KW, CONFIRM_MS };
