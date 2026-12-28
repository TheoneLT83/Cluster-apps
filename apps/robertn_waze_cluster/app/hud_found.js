// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * hud_found - whether this car has a head-up display, from the instrument cluster itself: it lists the display slots of
 * both kinds of HUD (0x323, and the F Series' 0x373) and enables the one the car has. cluster-render keeps that list; its
 * status is asked for over its socket. Nothing is asked of the car.
 *
 *   yes   a HUD's slot was enabled once. Kept for good (dataDir/hud.json), and not asked again: a HUD switched off in the
 *         car's own menu stays one the car has
 *   no    DRIVEN_MS driven with the cluster's own slots enabled and no HUD's. Kept, and looked at again every AGAIN_MS:
 *         a HUD's slot enabled later makes it yes
 *   null  not known yet: the app takes it as a car with one
 *
 * Only driving counts: standing with the ignition on, a car with a HUD can have its slot off for minutes.
 *
 *   const found = new HudFound({ log, dataDir, speed: () => km/h or null, onChange: (found) => {} });
 *   found.start(); found.found(); found.asking()
 */
const fs = require('fs');
const net = require('net');
const path = require('path');

const SOCK = '/dev/shm/cluster-render/render.sock';
const TICK_MS = 10000, AGAIN_MS = 60000, DRIVEN_MS = 120000, MOVING_KMH = 5, TIMEOUT_MS = 3000, MAX_BYTES = 1 << 20;
const HUD_SLOTS = ['0x323', '0x373'];
const CLUSTER_SLOTS = ['0x100', '0x200'];   // the middle and the right side

/* cluster-render's status text -> true (a HUD's slot enabled), false (the cluster's enabled, the HUD's listed and off),
 * null (no slot list, or the cluster off). */
function hudIn(text) {
    const slots = {}, re = /^slot (0x[0-9a-f]+) status (\d+):/gm;
    let m;
    while ((m = re.exec(String(text || '')))) slots[m[1]] = Number(m[2]);
    if (HUD_SLOTS.some((s) => slots[s] > 0)) return true;
    return HUD_SLOTS.some((s) => slots[s] === 0) && CLUSTER_SLOTS.some((s) => slots[s] > 0) ? false : null;
}

/* cluster-render's status text, or null; cb once. */
function readStatus(sock, cb) {
    let done = false, buf = Buffer.alloc(0);
    const c = net.connect(sock);
    const end = (v) => { if (done) return; done = true; clearTimeout(timer); c.destroy(); cb(v); };
    const timer = setTimeout(() => end(null), TIMEOUT_MS);
    c.on('error', () => end(null));
    c.on('close', () => end(null));
    c.on('connect', () => {
        const body = Buffer.from('J' + JSON.stringify({ op: 'status' })), head = Buffer.alloc(4);
        head.writeUInt32LE(body.length, 0);
        c.write(Buffer.concat([head, body]));
    });
    c.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (!done && buf.length >= 4) {
            const n = buf.readUInt32LE(0);
            if (n < 1 || n > MAX_BYTES) return end(null);
            if (buf.length < 4 + n) return;
            let ev = null;
            if (buf[4] === 0x4a) try { ev = JSON.parse(buf.toString('utf8', 5, 4 + n)); } catch (e) { /* not ours */ }
            buf = buf.slice(4 + n);
            if (ev && ev.ev === 'status') end(String(ev.text));
        }
    });
}

class HudFound {
    constructor(o) {
        this.log = o.log;
        this.speed = o.speed;
        this.onChange = o.onChange || (() => {});
        this.read = o.read || ((cb) => readStatus(o.sock || SOCK, cb));
        this.now = o.now || Date.now;
        this.file = o.dataDir ? path.join(o.dataDir, 'hud.json') : null;
        this.value = null;
        // slots: the answer came from the cluster's slots (another version's hud.json says it from something else)
        try { const v = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (v.slots === true && typeof v.found === 'boolean') this.value = v.found; } catch (e) { /* not yet */ }
        this.drivenMs = 0;
        this.lastAt = 0;
        this.askedAt = 0;
        this.timer = null;
    }

    found() { return this.value; }
    /* The speed is needed: not known yet. */
    asking() { return this.value === null; }

    start() {
        if (this.value === true || this.timer) return this;
        this.timer = setInterval(() => this.tick(), TICK_MS);
        this.tick();
        return this;
    }

    tick() {
        const at = this.now();
        if (this.value === false && this.askedAt && at - this.askedAt < AGAIN_MS) return;
        this.askedAt = at;
        this.read((text) => this.see(hudIn(text)));
    }

    /* One look at the slots: true, false or null (hudIn). */
    see(hud) {
        const at = this.now(), v = this.speed(), moving = typeof v === 'number' && v > MOVING_KMH;
        if (hud === false && moving && this.lastAt) this.drivenMs += Math.min(2 * TICK_MS, at - this.lastAt);
        this.lastAt = hud === false && moving ? at : 0;
        if (hud === true) this._set(true);
        else if (this.value === null && this.drivenMs >= DRIVEN_MS) this._set(false);
    }

    _set(v) {
        if (v === this.value) return;
        this.value = v;
        this.log.info('HUD: ' + (v ? 'this car has one' : 'none on this car (its slot off while driving)'));
        if (v) { clearInterval(this.timer); this.timer = null; }
        if (this.file) try { fs.writeFileSync(this.file, JSON.stringify({ found: v, slots: true })); } catch (e) { this.log.warn('HUD save: ' + e); }
        this.onChange(v);
    }
}

module.exports = { HudFound, hudIn, readStatus, SOCK, DRIVEN_MS, TICK_MS };
