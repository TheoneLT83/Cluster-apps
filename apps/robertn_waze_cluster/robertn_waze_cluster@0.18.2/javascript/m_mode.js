// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * m_mode - BMW's M MODE button on an M car: Road, Sport or Track, each with its own instrument cluster. In Sport and
 * Track the cluster shows BMW's M view (rev bar, gear in its middle); the fullscreen map and the info bar keep off it.
 *
 *   - MDrive.controlDisplayMSystems, sent the moment the mode changes: controlDisplayCID MODE1_INFO (1) Road,
 *     MODE2_INFO (2) Sport; controlDisplayDrivingMode FAHRMODUS_3_DEFAULT (5) Track (MODE3_INFO is its question only).
 *     As Redline reads it (idrive7-apps, MIT). It stays set for about 0.2 s, so one can be missed
 *   - the cluster's slots (cluster-render's status, asked over its socket every POLL_MS): 0x220 holds the M view
 *     (content 0x1000501) while it is on screen. Road by the slots only after two looks in a row
 *
 *   const m = new MMode({ log, onChange });
 *   m.signal(value)   m.tick(wanted) each second   m.active() Sport or Track   m.mode() 'road', 'sport', 'track' or null
 */
const { readStatus, SOCK } = require('./hud_found.js');

const POLL_MS = 3000, SETTLE_MS = 1500;
const CID = { MODE1_INFO: 'road', 1: 'road', MODE2_INFO: 'sport', 2: 'sport' };
const DRIVING = { FAHRMODUS_3_DEFAULT: 'track', 5: 'track' };
const plain = (v) => (v && typeof v === 'object' ? (v.name === undefined ? v.value : v.name) : v);

/* The mode in a controlDisplayMSystems value, or null. Leaving Track, Road or Sport can come with Track still set. */
function modeOf(v) { return v ? CID[plain(v.controlDisplayCID)] || DRIVING[plain(v.controlDisplayDrivingMode)] || null : null; }

/* cluster-render's status text -> { shown: the M view on screen, age: s since the slot list came }, or null. */
function viewOf(text) {
    const s = String(text || ''), row = /^slot 0x220 status (\d+): (0x[0-9a-f]+) class \d+ map (\d+)/m.exec(s), age = /last slot table (\d+) s ago/.exec(s);
    return row && age ? { shown: row[1] === '2' && row[2] === '0x1000501' && row[3] === '1', age: Number(age[1]) } : null;
}

class MMode {
    constructor(o) {
        this.log = o.log;
        this.onChange = o.onChange || (() => {});
        this.read = o.read || ((cb) => readStatus(SOCK, cb));
        this.now = o.now || Date.now;
        this.wanted = false;
        this._reset();
    }

    _reset() { this.value = null; this.signalAt = -Infinity; this.lookAt = -Infinity; this.off = 0; }

    mode() { return this.value; }
    active() { return this.value === 'sport' || this.value === 'track'; }

    signal(v) {
        const m = modeOf(v);
        if (!m || !this.wanted) return;
        this.signalAt = this.now(); this.off = 0;
        this._set(m, 'the M MODE button');
    }

    tick(wanted) {
        if (!wanted) { if (this.wanted) { this.wanted = false; this._reset(); } return; }
        this.wanted = true;
        const at = this.now();
        if (at - this.lookAt < POLL_MS || at - this.signalAt < SETTLE_MS) return;
        this.lookAt = at;
        this.read((text) => this._look(viewOf(text), at));
    }

    _look(v, at) {
        // a list from before the last press says nothing of it
        if (!this.wanted || !v || at < this.signalAt || at - v.age * 1000 < this.signalAt) return;
        if (v.shown) { this.off = 0; if (!this.active()) this._set('sport', 'the cluster shows its M view'); return; }
        if (++this.off >= 2 && this.active()) this._set('road', 'the cluster shows its M view no more');
    }

    _set(m, why) {
        if (m === this.value) return;
        this.value = m;
        this.log.info('M MODE: ' + m + ' (' + why + ')');
        this.onChange(m);
    }
}

module.exports = { MMode, modeOf, viewOf, POLL_MS, SETTLE_MS };
