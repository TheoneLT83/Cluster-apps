// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * cover_art - the album art of the song playing, as a small square RGBA picture for the fullscreen map's media widget.
 * CarPlay names the art's file with the song (now_playing.js cover()); the file is a JPEG (jpeg_decoder.js) or a PNG
 * (not interlaced). Read and decoded once a song, only while the media widget wants it, and cut to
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

/* A PNG, not interlaced, 8 bits a channel, or grey or a palette's of 1 to 8 -> { width, height, data: RGBA }, else null. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function decodePng(b) {
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20), depth = b[24], type = b[25], lace = b[28], ch = CHANNELS[type];
    if (!ch || lace !== 0 || !w || !h || w * h > MAX_PIXELS) return null;
    if (depth !== 8 && !((type === 0 || type === 3) && (depth === 1 || depth === 2 || depth === 4))) return null;
    const parts = [];
    let pal = null, clear = null;
    for (let at = 8; at + 8 <= b.length;) {
        const len = b.readUInt32BE(at), kind = b.toString('ascii', at + 4, at + 8), body = b.slice(at + 8, at + 8 + len);
        if (kind === 'IDAT') parts.push(body);
        else if (kind === 'PLTE') pal = body;
        else if (kind === 'tRNS') clear = body;
        if (kind === 'IEND') break;
        at += 12 + len;
    }
    if (type === 3 && !pal) return null;
    const stride = Math.ceil(w * ch * depth / 8), bpp = Math.max(1, ch * depth >> 3);
    const raw = zlib.inflateSync(Buffer.concat(parts), { maxOutputLength: h * (stride + 1) + 65536 });
    if (raw.length < h * (stride + 1)) return null;
    // the filters undone in place, row by row
    for (let y = 0; y < h; y++) {
        const at = y * (stride + 1) + 1, f = raw[at - 1], above = at - stride - 1;
        if (f > 4) return null;
        for (let i = 0; f && i < stride; i++) {
            const a = i >= bpp ? raw[at + i - bpp] : 0, up = y ? raw[above + i] : 0, c = y && i >= bpp ? raw[above + i - bpp] : 0;
            if (f === 1) raw[at + i] += a;
            else if (f === 2) raw[at + i] += up;
            else if (f === 3) raw[at + i] += (a + up) >> 1;
            else { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); raw[at + i] += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
        }
    }
    const out = Buffer.alloc(w * h * 4), most = (1 << depth) - 1;
    for (let y = 0; y < h; y++) {
        const at = y * (stride + 1) + 1;
        for (let x = 0; x < w; x++) {
            const o = (y * w + x) * 4, s = at + x * ch;
            if (type === 2 || type === 6) { out[o] = raw[s]; out[o + 1] = raw[s + 1]; out[o + 2] = raw[s + 2]; out[o + 3] = type === 6 ? raw[s + 3] : 255; continue; }
            if (type === 4) { out[o] = out[o + 1] = out[o + 2] = raw[s]; out[o + 3] = raw[s + 1]; continue; }
            const v = depth === 8 ? raw[s] : raw[at + (x * depth >> 3)] >> (8 - depth - (x * depth & 7)) & most;
            if (type === 0) { out[o] = out[o + 1] = out[o + 2] = Math.round(v * 255 / most); out[o + 3] = 255; continue; }
            out[o] = pal[v * 3]; out[o + 1] = pal[v * 3 + 1]; out[o + 2] = pal[v * 3 + 2]; out[o + 3] = clear && v < clear.length ? clear[v] : 255;
        }
    }
    return { width: w, height: h, data: out };
}
/* A JPEG whose end (FF D9) is not there yet: still being written. */
function unfinished(b) {
    return isJpeg(b) && b.lastIndexOf(Buffer.from([0xff, 0xd9])) < 0;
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
                if (unfinished(buf) && tries < RETRY_MS.length) { fail('not whole', true); return; }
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
