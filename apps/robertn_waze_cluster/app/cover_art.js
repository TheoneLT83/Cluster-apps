// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * cover_art - the album art of the song playing, as a small square RGBA picture for the fullscreen map's media widget.
 * CarPlay names the art's file with the song (now_playing.js cover()); the file is a JPEG (jpeg_decoder.js) or a PNG
 * (8-bit RGB or RGBA, not interlaced). Read and decoded once a song, only while the media widget wants it, and cut to
 * the middle square, then scaled down to SIZE x SIZE by averaging (no blur pass after).
 *
 *   const art = new CoverArt({ log });
 *   art.load(file, (pic) => ..., key)   pic: { w: SIZE, h: SIZE, rgba } or null (no file, not readable, not a picture)
 *   art.loadBytes(bytes, (pic) => ..., key)   the same from a picture's bytes (the centre screen's: a station's logo)
 */
const fs = require('fs');
const zlib = require('zlib');

const SIZE = 176;
const MAX_BYTES = 1536 * 1024;
const MAX_PIXELS = 1600 * 1600;
const RETRY_MS = [300, 700, 1500, 3000];

const isJpeg = (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8;
const isPng = (b) => b.length > 33 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a;

/* A PNG of 8-bit RGB (2) or RGBA (6), not interlaced -> { width, height, data: RGBA }, else null. */
function decodePng(b) {
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20), depth = b[24], type = b[25], lace = b[28];
    if (depth !== 8 || (type !== 2 && type !== 6) || lace !== 0 || !w || !h || w * h > MAX_PIXELS) return null;
    const parts = [];
    for (let at = 8; at + 8 <= b.length;) {
        const len = b.readUInt32BE(at), kind = b.toString('ascii', at + 4, at + 8);
        if (kind === 'IDAT') parts.push(b.slice(at + 8, at + 8 + len));
        if (kind === 'IEND') break;
        at += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(parts)), bpp = type === 6 ? 4 : 3, stride = w * bpp;
    if (raw.length < h * (stride + 1)) return null;
    const out = Buffer.alloc(w * h * 4), prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], row = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let i = 0; i < stride; i++) {
            const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
            let v = row[i];
            if (f === 1) v += a;
            else if (f === 2) v += up;
            else if (f === 3) v += (a + up) >> 1;
            else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
            cur[i] = v & 255;
        }
        for (let x = 0; x < w; x++) {
            const o = (y * w + x) * 4, s = x * bpp;
            out[o] = cur[s]; out[o + 1] = cur[s + 1]; out[o + 2] = cur[s + 2]; out[o + 3] = bpp === 4 ? cur[s + 3] : 255;
        }
        cur.copy(prev);
    }
    return { width: w, height: h, data: out };
}

/* The middle square of an RGBA picture, averaged down to n x n. */
function square(img, n) {
    const side = Math.min(img.width, img.height), x0 = (img.width - side) >> 1, y0 = (img.height - side) >> 1;
    const out = Buffer.alloc(n * n * 4), step = side / n;
    for (let y = 0; y < n; y++) {
        const sy0 = y0 + Math.floor(y * step), sy1 = Math.max(sy0 + 1, y0 + Math.floor((y + 1) * step));
        for (let x = 0; x < n; x++) {
            const sx0 = x0 + Math.floor(x * step), sx1 = Math.max(sx0 + 1, x0 + Math.floor((x + 1) * step));
            let r = 0, g = 0, b = 0, a = 0, k = 0;
            for (let sy = sy0; sy < sy1; sy++) {
                for (let sx = sx0, i = (sy * img.width + sx) * 4; sx < sx1; sx++, i += 4) { r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; a += img.data[i + 3]; k++; }
            }
            const o = (y * n + x) * 4;
            out[o] = r / k; out[o + 1] = g / k; out[o + 2] = b / k; out[o + 3] = a / k;
        }
    }
    return { w: n, h: n, rgba: out };
}

/* A file's bytes -> the square picture, or null. */
function decode(buf, n) {
    let img = null;
    if (isJpeg(buf)) img = require('./jpeg_decoder.js')(buf, { maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 24, formatAsRGBA: true });
    else if (isPng(buf)) img = decodePng(buf);
    return img && img.width && img.height ? square(img, n || SIZE) : null;
}

class CoverArt {
    constructor(o) {
        this.log = o && o.log;
        this.key = null;
        this.pic = null;
        this.seq = 0;
    }

    /* key: what the picture is of (the song), read again when it changes, though the file's name may not (default: the
     * name); done is called on a later turn, null when there is no picture */
    load(file, done, key) {
        key = key === undefined ? file : key;
        if (key === this.key) { const pic = this.pic; setImmediate(() => done(pic)); return; }
        const seq = ++this.seq;
        this.key = key; this.pic = null;
        if (!file || typeof file !== 'string' || file.length > 400) { setImmediate(() => done(null)); return; }
        this._read(file, done, seq, 0);
    }

    loadBytes(bytes, done, key) {
        if (key === this.key) { const pic = this.pic; setImmediate(() => done(pic)); return; }
        const seq = ++this.seq;
        this.key = key; this.pic = null;
        setImmediate(() => {
            if (seq !== this.seq) return;
            try { this.pic = bytes && bytes.length <= MAX_BYTES ? decode(bytes) : null; } catch (x) { this.pic = null; }
            if (!this.pic && this.log) this.log.warn('picture: not one (' + (bytes ? bytes.length : 0) + ' bytes)');
            done(this.pic);
        });
    }

    /* CarPlay names the file before it writes it: a missing or empty file is read again, RETRY_MS apart */
    _read(file, done, seq, tries) {
        const fail = (why, again) => {
            if (seq !== this.seq) return;
            if (again && tries < RETRY_MS.length) { setTimeout(() => this._read(file, done, seq, tries + 1), RETRY_MS[tries]); return; }
            if (this.log) this.log.warn('album art ' + file + ': ' + why);
            done(null);
        };
        fs.stat(file, (e, st) => {
            if (seq !== this.seq) return;
            if (e) { fail(e.code || e.message, e.code === 'ENOENT'); return; }
            if (!st.isFile() || !st.size) { fail(st.isFile() ? 'empty' : 'not a file', true); return; }
            if (st.size > MAX_BYTES) { fail(st.size + ' bytes'); return; }
            fs.readFile(file, (e2, buf) => {
                if (seq !== this.seq) return;
                if (e2) { fail(e2.code || e2.message); return; }
                // decoded on a later turn, so a burst of signals is handled first
                setImmediate(() => {
                    if (seq !== this.seq) return;
                    try { this.pic = decode(buf); } catch (x) { this.pic = null; }
                    if (!this.pic) { fail('not a picture (' + buf.length + ' bytes)', true); return; }
                    done(this.pic);
                });
            });
        });
    }
}

module.exports = { CoverArt, decode, decodePng, square, SIZE };
