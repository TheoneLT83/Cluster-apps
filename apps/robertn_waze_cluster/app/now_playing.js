// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * now_playing - the song that just started, for the HUD's info bar (setting hudSong). Read-only, from two signals
 * (the sources nhocleopro's HUD Widgets reads):
 *   - HmiMediaState / HMI_CID playerMetadata: the centre screen's media lines, whatever plays (CarPlay, Bluetooth,
 *     USB, radio); each line's type (TITLE / ARTIST / ALBUM) in firstLineType / secondLineType, UNDEFINED for the
 *     radio's (the station, then its text); and coverArt: the picture the centre screen shows (a station's logo, an
 *     album's art), in chunks of its bytes.
 *   - MediaPlayer / CarPlayMedia currentItemMetadata: CarPlay's [{ key: TITLE (3) | ARTIST (5) | ALBUM (7), value }].
 * A change is a title and artist other than the last ones; the first after start is not one (the song already
 * playing). An item without a title waits UNTITLED_MS for a titled one from the other source (the HMI may list artist
 * and album only), and is ignored for TITLED_MS after a titled one came.
 *
 *   const np = new NowPlaying({ signals, log, now });  np.start();
 *   np.on('song', ({ title, artist }) => ...)          np.current() -> { title, artist, at } | null
 *   np.cover() -> the album art's file CarPlay names for the song playing (while CarPlay's song is the one playing), or ''
 *   np.picture() -> { key, bytes } the centre screen's picture (a JPEG or PNG), or null. It stays until another comes:
 *              an empty one clears it only while a new song waits for its picture (CLEAR_MS on), and a new song
 *              without one asks the HMI for it ASK_MS after the change
 *   np.progress() -> { elapsed, total } seconds into the song playing, or null: the HMI's trackProgress and CarPlay's
 *              currentItemTime ({ elapsed, total }: seconds, or ms over 6 h), counted on while playing (playerState); a
 *              time within DRIFT_S (1.5 s) of the one counted keeps it; none while the HMI says it has none (the radio)
 */
const EventEmitter = require('events');

const HMI = ['de.bmw.infotainment.hmi.hmimediastate.HmiMediaState', 'HMI_CID'];
const CARPLAY = ['de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', 'CarPlayMedia'];
const UNTITLED_MS = 1500, TITLED_MS = 60000, DRIFT_S = 1.5, PICTURE_MAX = 1536 * 1024;
const ASK_MS = [1200, 1800], FRESH_MS = 1200, EMPTY_MS = 1500, CLEAR_MS = 5000;
/* JPEG or PNG bytes */
const image = (b) => b.length >= 16 && ((b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47));
/* A picture's bytes told apart from another's of the same id and size (FNV-1a). */
const crc = (b) => { let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0; return h.toString(16); };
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
/* Quotes the cluster's font lacks (the Lithuanian low and high double quotes, guillemets, curly ones) as plain ones; direction marks and other invisible
 * format characters dropped (each drew as '?'). */
const plain = (s) => String(s || '').replace(/[\u201e\u201c\u201d\u00ab\u00bb\u2033]/g, '"').replace(/[\u201a\u2018\u2019\u2039\u203a\u2032]/g, "'")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
const clean = (s) => plain(s).replace(/[\ud800-\udbff][\udc00-\udfff]/g, '').replace(/[☀-➿️]/g, '').replace(/\s+/g, ' ').trim();

/* playerMetadata -> { title, artist } (by the lines' types; untyped or UNDEFINED, as the radio's: the first line the
 * title, the second the artist). */
const UNTYPED = (ty) => !ty || ty === '0' || /UNDEFINED$/.test(ty);
function fromHmi(v) {
    const out = { title: '', artist: '' }, d = v || {};
    [['firstLineText', 'firstLineType'], ['secondLineText', 'secondLineType']].forEach(([t, ty], i) => {
        const s = clean(text(d[t])), type = en(d[ty]), role = UNTYPED(type) ? (i ? 'artist' : 'title') : ROLE[type.replace(/^.*_/, '')];
        if (s && role && role !== 'album' && !out[role]) out[role] = s;
    });
    return out;
}

/* currentItemMetadata -> { title, artist, cover } (cover: the album art's file, CarPlay's COVER_FILE, or '') */
function fromCarPlay(v) {
    const out = { title: '', artist: '', cover: '', carplay: true };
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
        this.carplaySong = null;   // CarPlay's last { title, artist }: its cover is the song's only while that one plays
        this.pic = null;           // { key, bytes }: the centre screen's picture
        this.picPart = null;       // { key, size, buf, got }: one coming in chunks
        this.picAt = -Infinity;    // when the picture came
        this.picWait = false;      // a new song waits for its picture
        this.emptyAt = -Infinity;  // when the HMI last said it has none
        this.picSub = null;        // the coverArt subscription (its proxy asks again)
        this.timers = [];
        this.time = null;          // { elapsed, total, at }
        this.noProgress = false;   // the HMI said the source has no time (the radio)
        this.playing = true;
    }

    async start() {
        const logged = {};
        const watch = async ([iface, inst], field, read, name) => {
            const h = {};
            h[field] = (v) => {
                if (!logged[name]) { logged[name] = true; this.log.info('song: first ' + name + ': ' + JSON.stringify(v).slice(0, 300)); }
                const m = read(v);
                if (m !== undefined) this.got(m);
            };
            const s = await this.signals.watch(iface, inst, h, this.log);
            if (s && s.error) this.log.warn('song: ' + name + ': ' + s.error);
            return s;
        };
        const time = (v) => this.gotTime(v), cpTime = (v) => this.gotTime(v, true);
        await Promise.all([watch(HMI, 'playerMetadata', fromHmi, 'media lines'), watch(CARPLAY, 'currentItemMetadata', fromCarPlay, 'CarPlay'),
            watch(HMI, 'trackProgress', time, 'track progress'), watch(CARPLAY, 'currentItemTime', cpTime, 'CarPlay time'),
            watch(CARPLAY, 'playerState', (v) => this.gotState(v), 'CarPlay state'), watch(HMI, 'coverArt', (v) => this.gotPicture(v), 'picture').then((s) => { this.picSub = s; })]
            .map((p) => p.catch((e) => this.log.warn('song: ' + (e && e.message || e)))));
    }

    got(m) {
        if (m && m.carplay && (m.title || m.artist)) this.carplaySong = { title: m.title, artist: m.artist };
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

    /* { elapsed, total } (seconds, or ms when either is over 6 h; hasProgress false: none). The HMI's hasProgress
     * false (the radio) holds until it has a time again: CarPlay's, still sent from the background, is left out. */
    gotTime(v, carplay) {
        const e = v && Number(v.elapsed), tot = v && Number(v.total);
        if (!carplay && v) this.noProgress = v.hasProgress === false;
        if (carplay && this.noProgress) return undefined;
        if (!v || v.hasProgress === false || !isFinite(e) || !isFinite(tot) || tot <= 0 || e < 0 || tot >= 0xfffffff0) { if (v && v.hasProgress === false) this.time = null; return undefined; }
        const k = tot > 21600 || e > 21600 ? 1000 : 1;
        if (tot / k > 21600 || e / k > tot / k + 2) return undefined;
        const at = Math.min(e, tot) / k, was = this.progress();
        // the HMI counts in whole seconds, CarPlay in ms: a time within DRIFT_S of the one counted keeps it, so the
        // second shown only goes on
        if (was && this.playing && Math.abs(was.total - tot / k) < 1 && Math.abs(was.elapsed - at) < DRIFT_S) return undefined;
        this.time = { elapsed: at, total: tot / k, at: this.now() };
        return undefined;
    }

    /* CarPlay's playerState: PLAY (1) counts on, PAUSE or STOP (2, 3) holds */
    gotState(v) {
        const raw = en(v);
        const playing = /(^|_)PLAY$/i.test(raw) || raw === '1' ? true : /PAUSE|STOP/i.test(raw) || raw === '2' || raw === '3' ? false : this.playing;
        if (playing !== this.playing && this.time) this.time = Object.assign({}, this.progress(), { at: this.now() });
        this.playing = playing;
        return undefined;
    }

    progress() {
        const t = this.time;
        if (!t) return null;
        const run = this.playing ? (this.now() - t.at) / 1000 : 0;
        return { elapsed: Math.min(t.total, t.elapsed + run), total: t.total };
    }

    take(m) {
        if (this.last && this.last.title === m.title && this.last.artist === m.artist) return;
        if (this.last) this.time = null;
        this.last = { title: m.title, artist: m.artist, at: this.now() };
        this.songChanged();
        if (this.first) { this.first = false; return; }
        this.log.info('song: ' + m.title + (m.artist ? ' - ' + m.artist : ''));
        this.emit('song', this.last);
    }

    /* A new song: it waits for its picture unless one came just before it (the HMI may send it first); without one in
     * ASK_MS the HMI is asked again, and when the HMI said it has none just before, the old one goes in CLEAR_MS. */
    songChanged() {
        const t = this.now();
        this.picWait = !(this.pic && t - this.picAt <= FRESH_MS);
        if (!this.picWait) return;
        ASK_MS.forEach((ms) => this.later(ms, () => { if (this.picWait) this.askPicture(); }));
        if (this.pic && t - this.emptyAt <= EMPTY_MS && this.emptyAt > this.picAt) this.clearLater();
    }

    askPicture() {
        const px = this.picSub && this.picSub.proxy;
        if (px && typeof px.getValue === 'function') px.getValue('coverArt', 2500).then((v) => this.gotPicture(v, true)).catch(() => {});
    }

    clearLater() {
        if (this.clearing) return;
        this.clearing = true;
        this.later(CLEAR_MS, () => { this.clearing = false; if (this.picWait) this.pic = null; });
    }

    later(ms, fn) {
        const id = setTimeout(() => { this.timers = this.timers.filter((x) => x !== id); fn(); }, ms);
        if (id.unref) id.unref();
        this.timers.push(id);
    }

    /* coverArt: { coverArt: bytes, coverArtId, trackId, offset, totalSize, sink }; the rear screens' (sink FOND_*) left
     * out; totalSize 0: none. A transfer starts at offset 0; a chunk of none, or past what came, is
     * dropped. */
    gotPicture(v, asked) {
        if (!v || typeof v !== 'object' || /FOND/.test(en(v.sink)) || v.sink === 1 || v.sink === 2) return undefined;
        const raw = v.coverArt, b = Buffer.isBuffer(raw) ? raw : raw instanceof Uint8Array || Array.isArray(raw) ? Buffer.from(raw) : null;
        const size = Number(v.totalSize) > 0 ? Number(v.totalSize) : b ? b.length : 0, at = Number(v.offset) > 0 ? Number(v.offset) : 0;
        if (!size) {
            if (!asked) { this.picPart = null; this.emptyAt = this.now(); }
            if (this.picWait || !this.pic) this.clearLater();
            return undefined;
        }
        if (!b || !b.length || size > PICTURE_MAX) return undefined;
        const key = [en(v.coverArtId), en(v.trackId), size].join(':');
        if (at === 0 && b.length >= size) { this.picPart = null; this.setPicture(key, b.slice(0, size)); return undefined; }
        if (at === 0) this.picPart = { key, size, buf: Buffer.alloc(size), got: 0 };
        else if (!this.picPart || this.picPart.key !== key || at > this.picPart.got) return undefined;
        const p = this.picPart, n = Math.max(0, Math.min(b.length, size - at));
        b.copy(p.buf, at, 0, n);
        p.got = Math.max(p.got, at + n);
        if (p.got >= size) { this.picPart = null; this.setPicture(key, p.buf); }
        return undefined;
    }

    setPicture(key, bytes) {
        if (!image(bytes)) return;
        this.picAt = this.now();
        this.picWait = false;
        if (this.pic && this.pic.bytes.equals(bytes)) return;
        this.pic = { key: key + ':' + crc(bytes), bytes };
    }

    current() { return this.last; }

    /* CarPlay's file while its song is the one playing: the same title, or one the other starts with (the centre
     * screen adds " • Lossless" and the like), or the same artist */
    cover() {
        const a = this.last, c = this.carplaySong;
        const same = a && c && ((a.title && c.title && (a.title.startsWith(c.title) || c.title.startsWith(a.title))) || (!a.title && a.artist && a.artist === c.artist));
        return same ? this.coverFile : '';
    }

    picture() { return this.pic; }
}

module.exports = { NowPlaying, fromHmi, fromCarPlay, UNTITLED_MS, TITLED_MS };
