// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * m_gear - an M car's gear reading: the gear with its three Drivelogic bars.
 *
 * The stage (1 to 3, how fast the gearbox shifts), from BMW's MDrive:
 *   - dataDisplayGearbox, what the cluster shows beside the gear: a stage in it, where the car sends one,
 *     counts first (displayDriveLogicGearbox _1 to _3)
 *   - statusMDriveTwo.statusMDrive2StageGearbox STUFE_1 to STUFE_3, sent when a setup is put on (M1, M2, back to Road,
 *     the car locked: statusMDrive2 M_MINUS_DRIVE_EIN), then KEINE_AENDERUNG: the last one stays. With M_MINUS_DRIVE_AUS
 *     it is what M1 or M2 has saved, not what is on.
 * Kept in the data folder (FILE): the car sends it only when it changes.
 */
const fs = require('fs');
const path = require('path');

const FILE = 'drivelogic.json';
const STAGE_KEY = /stage|stufe|drivelogic/i, ON = ['M_MINUS_DRIVE_EIN', 1], SEEN_MAX = 12;

/* STUFE_1 ... STUFE_3, _1 ... _3 or 1 ... 3 as a number, else null. */
function stageOf(v) {
    const raw = v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v;
    if (raw === 1 || raw === 2 || raw === 3) return raw;
    const m = typeof raw === 'string' ? /^(?:STUFE)?_([123])$/.exec(raw) : null;
    return m ? Number(m[1]) : null;
}

class Drivelogic {
    constructor(o) {
        this.log = (o && o.log) || null;
        this.file = o && o.dataDir ? path.join(o.dataDir, FILE) : null;
        this.stage = null;          // 1 to 3; null: not known
        this.live = false;          // the cluster's own gearbox data has it
        this.seen = [];
        try { this.stage = this.file ? stageOf(JSON.parse(fs.readFileSync(this.file, 'utf8')).stage) : null; } catch (e) { /* none yet */ }
    }

    /* MDrive.dataDisplayGearbox: its fields in the log (each new set once, SEEN_MAX at most), and its stage. */
    gearbox(v) {
        if (!v || typeof v !== 'object') return;
        const keys = Object.keys(v).filter((k) => typeof v[k] !== 'function'), all = keys.map((k) => k + ' ' + JSON.stringify(v[k])).join(', ');
        if (this.log && this.seen.length < SEEN_MAX && this.seen.indexOf(all) < 0) { this.seen.push(all); this.log.info('gearbox display: ' + all); }
        const s = keys.filter((k) => STAGE_KEY.test(k)).map((k) => stageOf(v[k])).filter((x) => x)[0];
        if (s) { this.live = true; this._set(s, 'the gearbox display'); }
    }

    /* MDrive.statusMDriveTwo. */
    drive(v) {
        if (this.live || !v || ON.indexOf(v.statusMDrive2) < 0) return;
        const s = stageOf(v.statusMDrive2StageGearbox);
        if (s) this._set(s, 'the M setup');
    }

    _set(s, from) {
        if (s === this.stage) return;
        this.stage = s;
        if (this.log) this.log.info('gearbox stage: ' + s + ' (' + from + ')');
        if (!this.file) return;
        // at once: of two writes under way together, the older could end last
        try { fs.writeFileSync(this.file, JSON.stringify({ stage: s })); } catch (e) { if (this.log) this.log.warn('gearbox stage: ' + e.message); }
    }
}

/* The three bars, each taller than the last, slanted as BMW's; the first `stage` lit. From x, their
 * foot on y, the tallest h high. */
const BARS = 3, LIT = '#ff8a1f', OFF = '#4a515e';
const barSize = (h) => ({ w: h * 0.2, gap: h * 0.12, slant: h * 0.2 });
const barsWidth = (h) => { const b = barSize(h); return BARS * b.w + (BARS - 1) * b.gap + b.slant; };
function drawBars(cv, x, y, h, stage) {
    const b = barSize(h);
    for (let i = 0; i < BARS; i++) {
        const bh = h * (0.5 + 0.25 * i), s = b.slant * bh / h, at = x + i * (b.w + b.gap);
        cv.quad([[at + s, y - bh], [at + s + b.w, y - bh], [at + b.w, y], [at, y]], i < stage ? LIT : OFF);
    }
}

module.exports = { Drivelogic, stageOf, barsWidth, drawBars };
