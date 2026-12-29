// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * car_font - the car's own BMW font for this app's text (the cluster's, the HUD's and the screen's), where the unit
 * has it: BMWTARG.ttf (regular) and BMWTALG.ttf (light), which the Cluster renderer tool copies from the head unit's
 * own files to FONT_DIR as it starts (apps can't read them where they are). Nothing of the font is in this
 * repository; the copy stays on the car. Without them, or with a file this can't read, the kit's own fonts stay.
 *
 * The kit draws text from atlases (kit/runtime/fonts.js get()): this makes the same atlases from the TrueType outlines, in
 * the sizes the kit's own families have, each the first time it is drawn, and keeps them in the app's data folder,
 * so a size is made once on a unit (until the font file changes) and read from there after. label and bold (bold:
 * the regular a little thicker) hold Latin-1 and Latin Extended-A too (Lithuanian's ą č ę ė į š ų ū ž among them);
 * text with a character the font lacks is drawn in the kit's font as before.
 *
 * The TrueType reading and the scanline rasterizer (4 x 4 samples a pixel, non-zero winding) follow skillZeeZ/
 * livecockpit's bmw_font.js (GPL-3.0).
 *
 *   const cf = carFont.install(fonts, { dataDir, log });   cf: { dir } where the font was found, or null
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FONT_DIR = '/var/opt/cluster-render/fonts';
const REGULAR = 'BMWTARG.ttf', LIGHT = 'BMWTALG.ttf';
/* family: its font, how much thicker (of the size), its sizes (the kit's own) and whether it holds Latin beyond ASCII */
const FAMILIES = {
    label: { light: false, emb: 0, sizes: [18, 24, 32, 44], wide: true },
    bold: { light: false, emb: 0.011, sizes: [24, 32, 44, 64], wide: true },
    num: { light: false, emb: 0.008, sizes: [40, 64, 96, 150], wide: false },
    light: { light: true, emb: 0, sizes: [32, 64, 110], wide: false },
};
const ASCII = (() => { const a = []; for (let c = 32; c < 127; c++) a.push(c); return a.concat([0xb0, 0xb7, 0x2013, 0x2014, 0x2026, 0x2022]); })();
const WIDE = (() => { const a = ASCII.slice(); for (let c = 0xa0; c <= 0x17f; c++) a.push(c); return a.concat([0x2018, 0x2019, 0x201c, 0x201d]); })();
const ATLAS_W = 1024, SUB = 4, CACHE_V = 1;

/* A TrueType font's buffer -> { unitsPerEm, ascent, descent, glyphOf(cp), advance(gid), contours(gid) }, or null. */
function parseTtf(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 64) return null;
    const tables = {};
    for (let i = 0, n = buf.readUInt16BE(4); i < n; i++) {
        const rec = 12 + i * 16;
        if (rec + 16 > buf.length) break;
        tables[buf.toString('ascii', rec, rec + 4)] = buf.readUInt32BE(rec + 8);
    }
    if (['head', 'hhea', 'hmtx', 'maxp', 'loca', 'glyf', 'cmap'].some((t) => tables[t] === undefined)) return null;
    const unitsPerEm = buf.readUInt16BE(tables.head + 18), longLoca = buf.readInt16BE(tables.head + 50) === 1;
    const ascent = buf.readInt16BE(tables.hhea + 4), descent = buf.readInt16BE(tables.hhea + 6), nMetrics = buf.readUInt16BE(tables.hhea + 34);
    const nGlyphs = buf.readUInt16BE(tables.maxp + 4);
    // cmap: format 12 (all of Unicode), else format 4 (the BMP), of a Unicode or Windows subtable
    let f4 = 0, f12 = 0;
    for (let i = 0, n = buf.readUInt16BE(tables.cmap + 2); i < n; i++) {
        const rec = tables.cmap + 4 + i * 8, pid = buf.readUInt16BE(rec), sub = tables.cmap + buf.readUInt32BE(rec + 4);
        if ((pid !== 0 && pid !== 3) || sub + 4 > buf.length) continue;
        const fmt = buf.readUInt16BE(sub);
        if (fmt === 12) f12 = sub; else if (fmt === 4 && !f4) f4 = sub;
    }
    let glyphOf;
    if (f12) {
        const n = buf.readUInt32BE(f12 + 12), g0 = f12 + 16;
        glyphOf = (cp) => {
            for (let lo = 0, hi = n - 1; lo <= hi;) {
                const mid = (lo + hi) >> 1, at = g0 + mid * 12, s = buf.readUInt32BE(at);
                if (cp < s) { hi = mid - 1; continue; }
                if (cp > buf.readUInt32BE(at + 4)) { lo = mid + 1; continue; }
                return (buf.readUInt32BE(at + 8) + cp - s) & 0xffff;
            }
            return 0;
        };
    } else if (f4) {
        const seg = buf.readUInt16BE(f4 + 6) >> 1, ends = f4 + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, ranges = deltas + seg * 2;
        glyphOf = (cp) => {
            if (cp > 0xffff) return 0;
            for (let lo = 0, hi = seg - 1; lo <= hi;) {
                const mid = (lo + hi) >> 1;
                if (cp > buf.readUInt16BE(ends + mid * 2)) { lo = mid + 1; continue; }
                const s = buf.readUInt16BE(starts + mid * 2);
                if (cp < s) { hi = mid - 1; continue; }
                const ro = buf.readUInt16BE(ranges + mid * 2), d = buf.readInt16BE(deltas + mid * 2);
                if (!ro) return (cp + d) & 0xffff;
                const at = ranges + mid * 2 + ro + (cp - s) * 2;
                if (at + 2 > buf.length) return 0;
                const g = buf.readUInt16BE(at);
                return g ? (g + d) & 0xffff : 0;
            }
            return 0;
        };
    } else return null;
    const advance = (gid) => buf.readUInt16BE(tables.hmtx + Math.min(gid, nMetrics - 1) * 4);
    const slice = (gid) => {
        if (gid < 0 || gid >= nGlyphs) return null;
        const a = longLoca ? buf.readUInt32BE(tables.loca + gid * 4) : buf.readUInt16BE(tables.loca + gid * 2) * 2;
        const b = longLoca ? buf.readUInt32BE(tables.loca + gid * 4 + 4) : buf.readUInt16BE(tables.loca + gid * 2 + 2) * 2;
        return b > a ? { off: tables.glyf + a, end: tables.glyf + b } : null;
    };
    /* gid -> its contours, each [{ x, y, on }] in font units (a composite's parts placed) */
    function contours(gid, depth) {
        const sl = (depth || 0) <= 6 && slice(gid);
        if (!sl || sl.off + 10 > buf.length) return [];
        const nc = buf.readInt16BE(sl.off);
        if (nc > 0) {
            let p = sl.off + 10;
            const endPts = [];
            for (let i = 0; i < nc; i++, p += 2) endPts.push(buf.readUInt16BE(p));
            const n = endPts[nc - 1] + 1;
            p += 2 + buf.readUInt16BE(p);
            const flags = new Uint8Array(n);
            for (let i = 0; i < n; i++) {
                const f = buf[p++];
                flags[i] = f;
                if (f & 8) for (let r = buf[p++]; r > 0 && i + 1 < n; r--) flags[++i] = f;
            }
            const coord = (short, same) => {
                const out = new Int16Array(n);
                for (let i = 0, v = 0; i < n; i++) {
                    const f = flags[i];
                    if (f & short) { const d = buf[p++]; v += f & same ? d : -d; } else if (!(f & same)) { v += buf.readInt16BE(p); p += 2; }
                    out[i] = v;
                }
                return out;
            };
            const xs = coord(2, 16), ys = coord(4, 32), out = [];
            for (let c = 0, s = 0; c < nc; s = endPts[c] + 1, c++) {
                const pts = [];
                for (let i = s; i <= endPts[c]; i++) pts.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
                out.push(pts);
            }
            return out;
        }
        if (nc === 0) return [];
        // a composite: its parts, each moved and scaled
        const out = [];
        for (let p = sl.off + 10, more = true; more && p + 4 <= sl.end;) {
            const f = buf.readUInt16BE(p), sub = buf.readUInt16BE(p + 2);
            p += 4;
            let dx = 0, dy = 0, a = 1, b = 0, c = 0, d = 1;
            if (f & 1) { if (f & 2) { dx = buf.readInt16BE(p); dy = buf.readInt16BE(p + 2); } p += 4; } else { if (f & 2) { dx = buf.readInt8(p); dy = buf.readInt8(p + 1); } p += 2; }
            if (f & 8) { a = d = buf.readInt16BE(p) / 16384; p += 2; }
            else if (f & 0x40) { a = buf.readInt16BE(p) / 16384; d = buf.readInt16BE(p + 2) / 16384; p += 4; }
            else if (f & 0x80) { a = buf.readInt16BE(p) / 16384; b = buf.readInt16BE(p + 2) / 16384; c = buf.readInt16BE(p + 4) / 16384; d = buf.readInt16BE(p + 6) / 16384; p += 8; }
            contours(sub, (depth || 0) + 1).forEach((pts) => out.push(pts.map((q) => ({ x: q.x * a + q.y * c + dx, y: q.x * b + q.y * d + dy, on: q.on }))));
            more = (f & 0x20) !== 0;
        }
        return out;
    }
    return { unitsPerEm, ascent, descent, glyphOf, advance, contours };
}

/* A contour -> its edges [x0, y0, x1, y1] in px, y down from the baseline (quadratic curves in short lines). */
function edgesOf(pts, scale) {
    if (pts.length < 2) return [];
    const all = [];
    pts.forEach((q, i) => { const nx = pts[(i + 1) % pts.length]; all.push(q); if (!q.on && !nx.on) all.push({ x: (q.x + nx.x) / 2, y: (q.y + nx.y) / 2, on: true }); });
    let first = all.findIndex((q) => q.on);
    if (first < 0) { all.unshift({ x: (all[0].x + all[1].x) / 2, y: (all[0].y + all[1].y) / 2, on: true }); first = 0; }
    const ring = all.slice(first).concat(all.slice(0, first)), poly = [];
    const px = (q) => [q.x * scale, -q.y * scale];
    poly.push(px(ring[0]));
    for (let i = 0; i < ring.length;) {
        const p0 = px(ring[i]), q1 = ring[(i + 1) % ring.length];
        if (q1.on) { poly.push(px(q1)); i += 1; continue; }
        const c = px(q1), p2 = px(ring[(i + 2) % ring.length]);
        const steps = Math.max(2, Math.min(12, Math.ceil((Math.hypot(p2[0] - p0[0], p2[1] - p0[1]) + Math.hypot(c[0] - p0[0], c[1] - p0[1])) / 2.5)));
        for (let s = 1; s <= steps; s++) {
            const t = s / steps, m = 1 - t;
            poly.push([m * m * p0[0] + 2 * m * t * c[0] + t * t * p2[0], m * m * p0[1] + 2 * m * t * c[1] + t * t * p2[1]]);
        }
        i += 2;
    }
    const out = [];
    for (let i = 0; i + 1 < poly.length; i++) if (Math.abs(poly[i][1] - poly[i + 1][1]) > 1e-6) out.push([poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]]);
    return out;
}

/* cp at size px -> { w, h, ox, oy, adv, bmp } (bmp null: nothing to draw, a space); emb: px thicker to the right */
function rasterize(ttf, cp, size, emb) {
    const gid = ttf.glyphOf(cp), scale = size / ttf.unitsPerEm, adv = ttf.advance(gid) * scale + emb;
    const edges = [];
    (gid ? ttf.contours(gid) : []).forEach((c) => edgesOf(c, scale).forEach((e) => edges.push(e)));
    if (!edges.length) return { w: 0, h: 0, ox: 0, oy: 0, adv, bmp: null };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    edges.forEach((e) => { x0 = Math.min(x0, e[0], e[2]); x1 = Math.max(x1, e[0], e[2]); y0 = Math.min(y0, e[1], e[3]); y1 = Math.max(y1, e[1], e[3]); });
    const ox = Math.floor(x0), oy = Math.floor(y0), w = Math.max(1, Math.ceil(x1) - ox + (emb > 0 ? Math.ceil(emb) + 1 : 0)), h = Math.max(1, Math.ceil(y1) - oy);
    const cov = new Float32Array(w * h), xs = [];
    for (let py = 0; py < h; py++) for (let sy = 0; sy < SUB; sy++) {
        const y = oy + py + (sy + 0.5) / SUB;
        xs.length = 0;
        for (const e of edges) if ((e[1] <= y && e[3] > y) || (e[3] <= y && e[1] > y)) xs.push([e[0] + (y - e[1]) / (e[3] - e[1]) * (e[2] - e[0]), e[3] > e[1] ? 1 : -1]);
        xs.sort((a, b) => a[0] - b[0]);
        for (let i = 0, wind = 0, from = 0; i < xs.length; i++) {
            const was = wind;
            wind += xs[i][1];
            if (!was && wind) from = xs[i][0];
            else if (was && !wind) {
                const a = from - ox, b = xs[i][0] - ox + emb;
                for (let px = Math.max(0, Math.floor(a)); px <= Math.min(w - 1, Math.floor(b)); px++) {
                    let hit = 0;
                    for (let sx = 0; sx < SUB; sx++) { const x = px + (sx + 0.5) / SUB; if (x >= a && x <= b) hit++; }
                    cov[py * w + px] += hit / (SUB * SUB);
                }
            }
        }
    }
    const bmp = new Uint8Array(w * h);
    for (let i = 0; i < bmp.length; i++) bmp[i] = Math.min(255, Math.round(cov[i] * 255));
    return { w, h, ox, oy, adv, bmp };
}

/* One size of a family as the kit has its atlases: the characters of chars the font has, in rows ATLAS_W wide. */
function bake(ttf, size, chars, emb) {
    const scale = size / ttf.unitsPerEm, placed = [];
    let x = 0, y = 0, row = 0;
    chars.forEach((cp) => {
        if (cp !== 32 && !ttf.glyphOf(cp)) return;
        const g = rasterize(ttf, cp, size, emb * size);
        if (g.bmp) { if (x + g.w > ATLAS_W) { x = 0; y += row + 1; row = 0; } g.x = x; g.y = y; x += g.w + 1; row = Math.max(row, g.h); }
        placed.push([cp, g]);
    });
    const H = y + row + 1, alpha = Buffer.alloc(ATLAS_W * H), glyphs = {};
    placed.forEach(([cp, g]) => {
        if (g.bmp) for (let r = 0; r < g.h; r++) alpha.set(g.bmp.subarray(r * g.w, (r + 1) * g.w), (g.y + r) * ATLAS_W + g.x);
        glyphs[cp] = [g.bmp ? g.x : 0, g.bmp ? g.y : 0, g.w, g.h, g.ox, g.oy, Math.round(g.adv * 100) / 100];
    });
    return { size, ascent: Math.round(ttf.ascent * scale), descent: Math.round(-ttf.descent * scale), atlasW: ATLAS_W, atlasH: H, glyphs, alpha };
}

/* A size of a family, made on first use (from the cache file when there is one, else baked and written there). */
function lazySize(name, size, made) {
    let s = null;
    const o = { size, family: 'car-' + name, cacheKey: 'car-' + name + ':' + size };
    ['ascent', 'descent', 'atlasW', 'atlasH', 'glyphs', 'alpha'].forEach((k) => Object.defineProperty(o, k, { enumerable: true, get: () => (s || (s = made()))[k] }));
    return o;
}

/* The kit's fonts.get() drawing families from fams: a text a family holds every character of in it (the smallest baked
 * size at least the one asked, else the largest), any other text as the kit has it. Hooked once. */
function hook(fonts, fams) {
    if (!fonts._carGet) {
        const kitGet = fonts.get;
        fonts._carGet = kitGet;
        fonts.get = (name, size, text) => {
            const fam = fonts._carFams[name];
            if (!fam || (text && !Array.from(String(text)).every((ch) => fam[0].glyphs[ch.codePointAt(0)]))) return kitGet(name, size, text);
            return fam.filter((f) => f.size >= size).sort((a, b) => a.size - b.size)[0] || fam[fam.length - 1];
        };
    }
    fonts._carFams = fams;
}

function install(fonts, o) {
    const log = (o && o.log) || null, dir = (o && o.fontDir) || FONT_DIR, cacheDir = o && o.dataDir ? path.join(o.dataDir, 'car-font') : null;
    let reg, lit;
    try { reg = fs.readFileSync(path.join(dir, REGULAR)); } catch (e) {
        if (log) log.info('car font: none (' + (e.code || e.message) + '), the kit\'s fonts');
        return null;
    }
    try { lit = fs.readFileSync(path.join(dir, LIGHT)); } catch (e) { lit = null; }
    const ttf = parseTtf(reg), ttfLight = (lit && parseTtf(lit)) || ttf;
    if (!ttf || !ttf.glyphOf(48)) { if (log) log.warn('car font: ' + REGULAR + ' not readable, the kit\'s fonts'); return null; }
    const stamp = CACHE_V + '-' + reg.length + '-' + (lit ? lit.length : 0);
    const fams = {};
    Object.keys(FAMILIES).forEach((name) => {
        const F = FAMILIES[name];
        fams[name] = F.sizes.map((size) => lazySize(name, size, () => {
            const file = cacheDir && path.join(cacheDir, name + '-' + size + '-' + stamp + '.json');
            try {
                const c = JSON.parse(fs.readFileSync(file, 'utf8'));
                return Object.assign(c, { alpha: zlib.inflateSync(Buffer.from(c.alpha, 'base64')) });
            } catch (e) { /* not made yet */ }
            const t0 = Date.now(), b = bake(F.light ? ttfLight : ttf, size, F.wide ? WIDE : ASCII, F.emb);
            if (log) log.info('car font: ' + name + ' ' + size + ' made in ' + (Date.now() - t0) + ' ms');
            if (file) {
                try {
                    // the head unit's Node 8 has no recursive mkdir: an existing folder throws
                    try { fs.mkdirSync(cacheDir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
                    // the older font's sizes go
                    fs.readdirSync(cacheDir).filter((f) => f.startsWith(name + '-' + size + '-') && !f.endsWith(stamp + '.json')).forEach((f) => fs.unlinkSync(path.join(cacheDir, f)));
                    fs.writeFileSync(file, JSON.stringify(Object.assign({}, b, { alpha: zlib.deflateSync(b.alpha).toString('base64') })));
                } catch (e) { if (log) log.warn('car font: cache ' + (e.code || e.message)); }
            }
            return b;
        }));
    });
    hook(fonts, fams);
    if (log) log.info('car font: ' + dir + (lit ? '' : ' (no light: the regular)'));
    return { dir };
}

module.exports = { install, hook, parseTtf, rasterize, bake, FONT_DIR, FAMILIES };
