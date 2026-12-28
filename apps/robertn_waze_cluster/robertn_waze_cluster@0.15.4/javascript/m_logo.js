// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * The car's model logos (M, M5 CS, X3 M, M340i, 320d, X5 ...): the M's three stripes and the M where the model has one,
 * its letters and numbers. For the fullscreen map (full_map.js mlogo) and the Display page's list of them.
 *
 *   GROUPS           the list in its tabs: [name, [[id, words] ...]]
 *   LOGOS            the whole list: [id, words]; 'off' first
 *   isLogo(id)       one of them, not 'off'
 *   picture(id, h)   -> { w, h, d }: the logo h px high, RGBA (not multiplied by its alpha), nothing round it
 *   draw(cv, id, h)  the logo in the middle of cv over its soft shadow (cv a cleared Canvas)
 */
/* The Display page's tabs: [name, its logos' words]. */
const GROUPS = [
    ['M', 'M,1M,M2,M2 CS,M3,M3 CS,M4,M4 CS,M4 CSL,M4 GTS,M5,M5 CS,M6,M8,X3 M,X4 M,X5 M,X6 M,XM'],
    ['M Perf.', 'M35i,M40i,M40d,M50i,M50d,M60i,M135i,M140i,M235i,M240i,M340i,M340d,M440i,M440d,M550i,M550d,M760i,M850i,i4 M50,i5 M60,i7 M70,iX M60'],
    ['1 - 4', '118i,118d,120i,120d,128ti,218i,218d,220i,220d,230i,318i,318d,320i,320d,320e,330i,330d,330e,340i,420i,420d,430i,430d,440i'],
    ['5 - 8, X, Z4', '520i,520d,530i,530d,530e,540i,540d,545e,620d,630i,630d,640i,640d,730d,740i,740d,745e,750i,840i,840d,X1,X2,X3,X4,X5,X6,X7,Z4']
].map(([name, words]) => [name, words.split(',').map((w) => [w.toLowerCase().replace(/ /g, ''), w])]);
const LOGOS = GROUPS.reduce((all, g) => all.concat(g[1]), [['off', 'Off']]);
const WORDS = {};
LOGOS.forEach(([id, words]) => { WORDS[id] = words; });

const SILVER = [216, 211, 205], RED = [212, 40, 46], GOLD = [201, 160, 99];
/* The stripes and the M, in heights of the logo from its top left; the stripes lean as the M's left side does. */
const LEAN = 0.53, MARK_W = 3.09, stripe = (x, w) => [[x + LEAN, 0], [x + w + LEAN, 0], [x + w, 1], [x, 1]];
const MARK = [[[stripe(0, 0.44)], [58, 144, 220]], [[stripe(0.44, 0.44)], [31, 79, 142]], [[stripe(0.88, 0.45)], [222, 30, 58]],
    [[[[1.93, 0], [2.39, 0], [2.41, 0.4], [2.62, 0], [3.07, 0], [3.09, 1], [2.69, 1], [2.69, 0.58], [2.48, 1], [2.07, 1], [2.07, 0.56], [1.84, 1], [1.4, 1]]], SILVER]];
/* The letters and numbers beside the M, as the cars' own logos have them: wide, upright, square, thick, their corners just
 * cut. [width, outline ...], an outline x, y, x, y ... in hundredths of the height. */
const FIVE = [0, 0, 150, 0, 150, 27, 46, 27, 46, 40, 146, 40, 150, 44, 150, 96, 146, 100, 0, 100, 0, 73, 104, 73, 104, 62, 0, 62];
const SIX = [[4, 0, 146, 0, 146, 26, 46, 26, 46, 40, 146, 40, 150, 44, 150, 96, 146, 100, 4, 100, 0, 96, 0, 4], [46, 60, 46, 77, 104, 77, 104, 60]];
const GLYPHS = {
    '0': [150, [4, 0, 146, 0, 150, 4, 150, 96, 146, 100, 4, 100, 0, 96, 0, 4], [46, 27, 46, 73, 104, 73, 104, 27]],
    '1': [70, [0, 0, 70, 0, 70, 100, 22, 100, 22, 27, 0, 27]],
    '2': [150, [0, 0, 146, 0, 150, 4, 150, 58, 146, 62, 46, 62, 46, 73, 150, 73, 150, 100, 0, 100, 0, 44, 4, 40, 104, 40, 104, 27, 0, 27]],
    '3': [152, [0, 0, 148, 0, 152, 4, 152, 46, 148, 50, 152, 54, 152, 96, 148, 100, 0, 100, 0, 73, 101, 73, 101, 60, 48, 60, 48, 40, 101, 40, 101, 27, 0, 27]],
    '4': [152, [74, 0, 138, 0, 138, 50, 152, 50, 152, 74, 138, 74, 138, 100, 92, 100, 92, 74, 0, 74, 0, 50], [92, 23, 92, 50, 52, 50]],
    '5': [150, FIVE],
    '6': [150].concat(SIX),
    '7': [146, [0, 0, 146, 0, 146, 30, 88, 100, 32, 100, 92, 27, 0, 27]],
    '8': [150, [4, 0, 146, 0, 150, 4, 150, 46, 146, 50, 150, 54, 150, 96, 146, 100, 4, 100, 0, 96, 0, 54, 4, 50, 0, 46, 0, 4], [46, 24, 46, 40, 104, 40, 104, 24], [46, 60, 46, 76, 104, 76, 104, 60]],
    '9': [150].concat(SIX.map((o) => o.map((v, i) => (i % 2 ? 100 : 150) - v))),
    C: [146, [4, 0, 146, 0, 146, 27, 46, 27, 46, 73, 146, 73, 146, 100, 4, 100, 0, 96, 0, 4]],
    S: [150, [4, 0, 146, 0, 146, 27, 46, 27, 46, 40, 146, 40, 150, 44, 150, 96, 146, 100, 2, 100, 2, 73, 104, 73, 104, 62, 4, 62, 0, 58, 0, 4]],
    L: [130, [0, 0, 46, 0, 46, 73, 130, 73, 130, 100, 0, 100]],
    X: [178, [20, 0, 68, 0, 95, 24, 121, 0, 178, 0, 125, 48, 178, 100, 121, 100, 92, 76, 59, 100, 0, 100, 60, 48]],
    i: [46, [0, 30, 46, 30, 46, 100, 0, 100], [0, 0, 46, 0, 46, 19, 0, 19]],
    d: [136, [90, 0, 136, 0, 136, 100, 4, 100, 0, 96, 0, 32, 4, 28, 90, 28], [44, 50, 44, 78, 90, 78, 90, 50]],
    Z: [150, [0, 0, 150, 0, 150, 28, 72, 73, 150, 73, 150, 100, 0, 100, 0, 72, 78, 27, 0, 27]],
    G: [150, [4, 0, 148, 0, 148, 27, 46, 27, 46, 73, 104, 73, 104, 62, 78, 62, 78, 42, 150, 42, 150, 96, 146, 100, 4, 100, 0, 96, 0, 4]],
    T: [146, [0, 0, 146, 0, 146, 27, 96, 27, 96, 100, 50, 100, 50, 27, 0, 27]],
    t: [92, [18, 6, 62, 6, 62, 28, 92, 28, 92, 48, 62, 48, 62, 78, 92, 78, 92, 100, 22, 100, 18, 96, 18, 48, 0, 48, 0, 28, 18, 28]],
    e: [136, [4, 28, 132, 28, 136, 32, 136, 73, 44, 73, 44, 81, 130, 81, 130, 100, 4, 100, 0, 96, 0, 32], [44, 46, 44, 57, 92, 57, 92, 46]]
};
const GAP = 0.15, SPACE = 0.36;
/* Chrome: a colour at v of the height, lightest above the middle: how much white is in it. */
const SHINE = [[0, 0.1], [0.18, 0.3], [0.27, 0.95], [0.42, 0.95], [0.5, 0.15], [0.62, 0], [1, 0.08]];
function shine(v) {
    const i = Math.max(1, SHINE.findIndex(([y]) => y >= v)), [y0, a] = SHINE[i - 1], [y1, b] = SHINE[i];
    return a + (b - a) * (v - y0) / (y1 - y0);
}
/* Silver turns white, the colours only lighter. */
const lit = (col, v) => { const k = shine(v) * (col === SILVER ? 1 : 0.4); return col.map((c) => c + (255 - c) * k); };

/* A logo's parts in heights: { w, parts: [[outlines, colour, x0, x1]] }. */
function parts(id) {
    const words = WORDS[id], out = [];
    let x = 0;
    const put = (outlines, col) => {
        let x0 = Infinity, x1 = -Infinity;
        outlines.forEach((o) => o.forEach(([px]) => { x0 = Math.min(x0, px); x1 = Math.max(x1, px); }));
        out.push([outlines, col, x0, x1]);
    };
    const special = id === 'm5cs' ? GOLD : RED;
    words.split(' ').forEach((word, n) => {
        if (n) x += SPACE;
        Array.from(word).forEach((ch, i) => {
            if (ch === 'M') {
                if (i) x += GAP;
                MARK.forEach(([outlines, col]) => put(outlines.map((o) => o.map(([px, py]) => [px + x, py])), col));
                x += MARK_W;
                return;
            }
            const [w, ...outlines] = GLYPHS[ch];
            if (i) x += GAP;
            put(outlines.map((o) => {
                const pts = [];
                for (let k = 0; k < o.length; k += 2) pts.push([x + o[k] / 100, o[k + 1] / 100]);
                return pts;
            }), /^(CS|GTS)/.test(word) ? special : SILVER);
            x += w / 100;
        });
    });
    return { w: out.reduce((m, p) => Math.max(m, p[3]), 0), parts: out };
}

const inside = (outlines, x, y) => {
    let on = false;
    for (const p of outlines) {
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
            if (p[i][1] > y !== p[j][1] > y && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) on = !on;
        }
    }
    return on;
};
const isLogo = (id) => id !== 'off' && WORDS[id] !== undefined;

/* 4 x 4 samples a pixel. */
function picture(id, h) {
    const N = 4, logo = parts(id), w = Math.ceil(logo.w * h), d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const near = logo.parts.filter((p) => p[2] * h < x + 1 && p[3] * h > x);
            let n = 0, r = 0, g = 0, b = 0;
            for (let s = 0; s < N * N && near.length; s++) {
                const u = (x + (s % N + 0.5) / N) / h, v = (y + (Math.floor(s / N) + 0.5) / N) / h, part = near.find((p) => inside(p[0], u, v));
                if (part) { const c = lit(part[1], v); n++; r += c[0]; g += c[1]; b += c[2]; }
            }
            if (!n) continue;
            const o = (y * w + x) * 4;
            d[o] = r / n; d[o + 1] = g / n; d[o + 2] = b / n; d[o + 3] = 255 * n / (N * N);
        }
    }
    return { w, h, d };
}

/* The logo as four-cornered shapes, for a page that draws no pictures: { w, quads: [[corners, colour]] }, 1 high. Each
 * outline is cut into bands between its corners' heights and CUTS, the shine's. */
const CUTS = [0.13, 0.22, 0.46, 0.56];
const cut = {};
function quads(id) {
    if (cut[id]) return cut[id];
    const logo = parts(id), out = [];
    logo.parts.forEach(([outlines, col]) => {
        const colour = (y) => '#' + lit(col, y).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
        const ys = outlines.reduce((all, o) => all.concat(o.map((p) => p[1])), CUTS.slice()).sort((a, b) => a - b).filter((y, i, a) => !i || y - a[i - 1] > 0.004);
        for (let i = 0; i + 1 < ys.length; i++) {
            const y0 = ys[i], y1 = ys[i + 1], mid = (y0 + y1) / 2, xs = [];
            outlines.forEach((o) => o.forEach((p, k) => {
                const q = o[(k + 1) % o.length];
                if (p[1] > mid === q[1] > mid) return;
                const at = (y) => p[0] + (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]);
                xs.push([at(mid), at(y0), at(y1)]);
            }));
            xs.sort((a, b) => a[0] - b[0]);
            for (let k = 0; k + 1 < xs.length; k += 2) {
                const l = xs[k], r = xs[k + 1];
                out.push([[[l[1], y0], [r[1], y0], [r[2], y1], [l[2], y1]], colour(mid), i + 2 < ys.length]);
            }
        }
    });
    cut[id] = { w: logo.w, quads: out };
    return cut[id];
}
/* The logo h px high, or at most `most` px wide, in the middle of x, y. Bands overlap by half a pixel, so no line shows between them. */
function drawShapes(cv, id, x, y, tall, most) {
    const q = quads(id), h = most ? Math.min(tall, most / q.w) : tall, x0 = x - q.w * h / 2, y0 = y - h / 2;
    q.quads.forEach(([pts, colour, more]) => cv.quad(pts.map(([px, py], i) => [x0 + px * h, y0 + py * h + (more && i > 1 ? 0.5 : 0)]), colour));
}

const SHADOW = { r: 9, a: 0.6 };
function draw(cv, id, h) {
    const p = picture(id, h), x0 = (cv.w - p.w) >> 1, y0 = (cv.h - p.h) >> 1, R = SHADOW.r, d = cv.d;
    const cover = (x, y) => (x < 0 || y < 0 || x >= p.w || y >= p.h ? 0 : p.d[(y * p.w + x) * 4 + 3] / 255);
    for (let y = Math.max(0, y0 - R); y < Math.min(cv.h, y0 + p.h + R); y++) {
        for (let x = Math.max(0, x0 - R); x < Math.min(cv.w, x0 + p.w + R); x++) {
            // the shadow: the logo's pixels spread over R px, darkest beside them
            const px = x - x0, py = y - y0, c = cover(px, py);
            let m = c;
            for (let j = -R; j <= R && m < 1; j++) {
                for (let i = -R; i <= R; i++) {
                    const k = 1 - Math.sqrt(i * i + j * j) / (R + 1);
                    if (k > m) m = Math.max(m, cover(px + i, py + j) * k);
                }
            }
            const a = c + SHADOW.a * m * m * (3 - 2 * m) * (1 - c);
            if (a <= 0) continue;
            const o = (y * cv.w + x) * 4, s = (py * p.w + px) * 4;
            for (let k = 0; k < 3; k++) d[o + k] = c ? Math.round(p.d[s + k] * c / a) : 0;
            d[o + 3] = Math.round(a * 255);
        }
    }
}

module.exports = { GROUPS, LOGOS, WORDS, isLogo, picture, draw, drawShapes };
