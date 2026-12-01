// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * now_playing - the song that just started, for the HUD's info bar (setting hudSong). Read-only, from two signals
 * (the sources nhocleopro's HUD Widgets reads):
 *   - HmiMediaState / HMI_CID playerMetadata: the centre screen's media lines, whatever plays (CarPlay, Bluetooth,
 *     USB, radio); each line's type (TITLE / ARTIST / ALBUM) in firstLineType / secondLineType.
 *   - MediaPlayer / CarPlayMedia currentItemMetadata: CarPlay's [{ key: TITLE (3) | ARTIST (5) | ALBUM (7), value }].
 * A change is a title and artist other than the last ones; the first after start is not one (the song already
 * playing). An item without a title waits UNTITLED_MS for a titled one from the other source (the HMI may list artist
 * and album only), and is ignored for TITLED_MS after a titled one came.
 *
 *   const np = new NowPlaying({ signals, log, now });  np.start();
 *   np.on('song', ({ title, artist }) => ...)          np.current() -> { title, artist, at } | null
 *   np.cover() -> the album art's file CarPlay names for the song playing, or ''
 */
const EventEmitter = require('events');

const HMI = ['de.bmw.infotainment.hmi.hmimediastate.HmiMediaState', 'HMI_CID'];
const CARPLAY = ['de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', 'CarPlayMedia'];
const UNTITLED_MS = 1500, TITLED_MS = 60000;
const ROLE = { TITLE: 'title', 3: 'title', ARTIST: 'artist', 5: 'artist', ALBUM: 'album', 7: 'album', COVER_FILE: 'cover', 17: 'cover' };

const en = (v) => { if (v && typeof v === 'object' && !Array.isArray(v)) v = v.name !== undefined ? v.name : v.value; return v === undefined || v === null ? '' : String(v); };
const text = (x) => {
    for (let i = 0; i < 3 && x && typeof x === 'object' && !Array.isArray(x); i++) {
        const ks = Object.keys(x), k = ks.find((q) => typeof x[q] === 'string');
        if (k) return x[k];
        if (!ks.length) break;
        x = x[ks[0]];
    }
    return typeof x === 'string' || typeof x === 'number' ? String(x) : '';
};
// whitespace collapsed; emoji and symbols the HUD's fonts have no glyph for left out
const clean = (s) => String(s || '').replace(/[\ud800-\udbff][\udc00-\udfff]/g, '').replace(/[☀-➿️]/g, '').replace(/\s+/g, ' ').trim();

/* playerMetadata -> { title, artist } (by the lines' types; untyped: the first line the title, the second the artist). */
function fromHmi(v) {
    const out = { title: '', artist: '' }, d = v || {};
    [['firstLineText', 'firstLineType'], ['secondLineText', 'secondLineType']].forEach(([t, ty], i) => {
        const s = clean(text(d[t])), role = ROLE[en(d[ty]).replace(/^.*_/, '')] || (en(d[ty]) ? null : i ? 'artist' : 'title');
        if (s && role && role !== 'album' && !out[role]) out[role] = s;
    });
    return out;
}

/* currentItemMetadata -> { title, artist, cover } (cover: the album art's file, CarPlay's COVER_FILE, or '') */
function fromCarPlay(v) {
    const out = { title: '', artist: '', cover: '' };
    (Array.isArray(v) ? v : []).forEach((e) => {
        const r = ROLE[en(e && e.key)];
        if ((r === 'title' || r === 'artist') && !out[r]) out[r] = clean(text(e.value));
        if (r === 'cover' && !out.cover) out.cover = text(e.value).replace(/\0/g, '').trim();
    });
    return out;
}

class NowPlaying extends EventEmitter {
    constructor(o) {
        super();
        this.signals = o.signals;
        this.log = o.log;
        this.now = o.now || Date.now;
        this.last = null;          // { title, artist, at }
        this.first = true;
        this.titledAt = -Infinity;
        this.wait = null;
        this.coverFile = '';
    }

    async start() {
        const logged = {};
        const watch = async ([iface, inst], field, read, name) => {
            const h = {};
            h[field] = (v) => {
                if (!logged[name]) { logged[name] = true; this.log.info('song: first ' + name + ': ' + JSON.stringify(v).slice(0, 300)); }
                this.got(read(v));
            };
            const s = await this.signals.watch(iface, inst, h, this.log);
            if (s && s.error) this.log.warn('song: ' + name + ': ' + s.error);
        };
        await Promise.all([watch(HMI, 'playerMetadata', fromHmi, 'media lines'), watch(CARPLAY, 'currentItemMetadata', fromCarPlay, 'CarPlay')]
            .map((p) => p.catch((e) => this.log.warn('song: ' + (e && e.message || e)))));
    }

    got(m) {
        if (m && 'cover' in m && m.cover !== this.coverFile && (m.title || m.artist || !m.cover)) this.coverFile = m.cover;
        if (!m || (!m.title && !m.artist)) return;
        const t = this.now();
        if (!m.title) {
            if (t - this.titledAt < TITLED_MS) return;
            clearTimeout(this.wait);
            this.wait = setTimeout(() => this.take(m), UNTITLED_MS);
            if (this.wait.unref) this.wait.unref();
            return;
        }
        this.titledAt = t;
        clearTimeout(this.wait);
        this.take(m);
    }

    take(m) {
        if (this.last && this.last.title === m.title && this.last.artist === m.artist) return;
        this.last = { title: m.title, artist: m.artist, at: this.now() };
        if (this.first) { this.first = false; return; }
        this.log.info('song: ' + m.title + (m.artist ? ' - ' + m.artist : ''));
        this.emit('song', this.last);
    }

    current() { return this.last; }

    cover() { return this.coverFile; }
}

module.exports = { NowPlaying, fromHmi, fromCarPlay, UNTITLED_MS, TITLED_MS };
