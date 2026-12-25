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

const SILVER = [230, 230, 231], RED = [212, 40, 46], GOLD = [201, 160, 99];
/* The stripes and the M, in heights of the logo from its top left; the stripes lean as the M's left side does. */
const LEAN = 0.553, MARK_W = 2.858, stripe = (x, w) => [[x + LEAN, 0], [x + w + LEAN, 0], [x + w, 1], [x, 1]];
const MARK = [[[stripe(0, 0.373)], [51, 160, 209]], [[stripe(0.373, 0.404)], [55, 52, 133]], [[stripe(0.777, 0.404)], [197, 43, 48]],
    [[[[1.856, 0], [2.236, 0], [2.25, 0.439], [2.494, 0], [2.827, 0], [2.858, 1], [2.504, 1], [2.504, 0.552], [2.271, 1], [1.938, 1], [1.942, 0.561], [1.708, 1], [1.302, 1]]], SILVER]];
/* The letters and numbers beside the M: [width, outline ...], an outline x, y, x, y ... in hundredths of the height.
 * Outlines of Russo One (Jovanny Lemonad, SIL OFL 1.1, LICENSE-russo-one.txt). */
const GLYPHS = {
    '0': [84, [59, 27, 58, 22, 55, 20, 50, 19, 34, 19, 30, 20, 27, 22, 26, 27, 26, 73, 27, 78, 30, 80, 34, 81, 50, 81, 55, 80, 58, 78, 59, 73], [84, 73, 84, 82, 81, 89, 78, 95, 72, 98, 65, 101, 56, 101, 29, 101, 19, 101, 12, 98, 7, 95, 3, 89, 1, 82, 0, 73, 0, 27, 1, 18, 3, 11, 7, 5, 12, 2, 19, -1, 29, -1, 56, -1, 65, -1, 72, 2, 78, 5, 81, 11, 84, 18, 84, 27]],
    '1': [49, [24, 100, 24, 22, 7, 28, 0, 11, 26, 0, 49, 0, 49, 100]],
    '2': [77, [77, 31, 76, 39, 73, 46, 67, 52, 65, 54, 62, 56, 60, 58, 29, 80, 77, 80, 77, 100, 0, 100, 0, 73, 51, 36, 51, 29, 50, 24, 48, 21, 43, 20, 3, 20, 3, 0, 49, 0, 58, 1, 65, 3, 70, 7, 74, 12, 76, 19, 77, 29]],
    '3': [80, [53, 101, 36, 101, 19, 100, 0, 99, 0, 79, 19, 80, 35, 81, 47, 81, 49, 81, 51, 81, 52, 80, 53, 78, 54, 76, 54, 74, 54, 69, 53, 64, 50, 61, 46, 60, 16, 60, 16, 40, 43, 40, 48, 39, 50, 36, 51, 31, 51, 29, 50, 24, 48, 21, 43, 20, 1, 20, 1, 0, 50, 0, 59, 1, 65, 3, 71, 6, 74, 11, 76, 18, 77, 26, 77, 31, 75, 36, 73, 40, 70, 43, 67, 45, 63, 47, 70, 50, 75, 55, 79, 63, 79, 66, 80, 69, 80, 73, 80, 74, 79, 83, 77, 90, 73, 95, 68, 99, 61, 101]],
    '4': [89, [53, 80, 0, 80, 0, 60, 34, 0, 63, 0, 29, 60, 53, 60, 53, 39, 79, 39, 79, 60, 89, 60, 89, 80, 79, 80, 79, 100, 53, 100]],
    '5': [80, [53, 101, 36, 101, 19, 100, 0, 99, 0, 79, 19, 80, 35, 81, 47, 81, 49, 81, 51, 81, 52, 80, 53, 78, 54, 76, 54, 74, 54, 67, 53, 62, 50, 60, 46, 59, 4, 59, 4, 0, 73, 0, 73, 20, 30, 20, 30, 39, 53, 39, 61, 39, 68, 41, 73, 45, 77, 50, 79, 56, 80, 64, 80, 74, 79, 83, 77, 90, 73, 95, 68, 99, 61, 101]],
    '6': [81, [27, -1, 41, -1, 57, 0, 74, 1, 74, 21, 69, 20, 65, 20, 61, 20, 57, 20, 54, 20, 52, 19, 50, 19, 47, 19, 45, 19, 41, 19, 38, 19, 34, 19, 30, 19, 27, 22, 26, 26, 26, 39, 35, 37, 43, 36, 50, 36, 60, 36, 66, 36, 71, 38, 76, 42, 79, 46, 81, 51, 81, 57, 81, 76, 81, 84, 79, 90, 75, 95, 70, 99, 63, 101, 54, 101, 27, 101, 19, 101, 12, 99, 7, 95, 3, 90, 1, 84, 0, 76, 0, 26, 1, 17, 3, 10, 7, 5, 12, 1, 19, -1], [43, 56, 39, 56, 36, 56, 33, 56, 30, 57, 28, 57, 26, 57, 26, 73, 27, 78, 30, 80, 34, 81, 47, 81, 52, 80, 55, 78, 56, 73, 56, 61, 56, 59, 55, 58, 54, 57, 53, 56, 52, 56, 51, 56]],
    '7': [77, [0, 0, 77, 0, 77, 20, 44, 100, 16, 100, 50, 20, 0, 20]],
    '8': [87, [34, 60, 30, 61, 27, 64, 26, 69, 26, 74, 26, 76, 27, 78, 28, 80, 29, 81, 31, 81, 33, 81, 54, 81, 56, 81, 58, 81, 60, 80, 61, 78, 61, 76, 61, 74, 61, 69, 60, 64, 58, 61, 53, 60], [37, 19, 32, 20, 30, 22, 29, 27, 29, 31, 30, 36, 32, 39, 37, 40, 50, 40, 55, 39, 58, 36, 59, 31, 59, 27, 58, 22, 55, 20, 50, 19], [87, 74, 86, 83, 84, 90, 81, 95, 75, 99, 69, 101, 60, 101, 27, 101, 19, 101, 12, 99, 7, 95, 3, 90, 1, 83, 0, 74, 0, 73, 1, 66, 2, 60, 5, 55, 9, 51, 13, 49, 17, 47, 13, 45, 10, 43, 7, 40, 5, 36, 3, 31, 3, 26, 3, 24, 4, 16, 6, 10, 9, 5, 15, 1, 21, -1, 30, -1, 57, -1, 66, -1, 73, 1, 78, 5, 81, 10, 84, 16, 84, 24, 84, 26, 84, 31, 83, 36, 80, 40, 77, 43, 74, 45, 70, 47, 77, 50, 82, 55, 86, 63, 87, 66, 87, 69, 87, 73]],
    '9': [81, [7, 79, 25, 80, 39, 81, 49, 81, 51, 81, 52, 81, 54, 80, 55, 78, 56, 76, 56, 74, 56, 61, 47, 63, 39, 64, 31, 64, 21, 64, 15, 64, 10, 62, 6, 58, 3, 54, 1, 49, 0, 43, 0, 24, 1, 16, 3, 10, 7, 5, 12, 1, 19, -1, 27, -1, 54, -1, 63, -1, 70, 1, 75, 5, 79, 10, 81, 16, 81, 24, 81, 74, 81, 83, 79, 90, 75, 95, 70, 99, 63, 101, 54, 101, 40, 101, 25, 100, 7, 99], [39, 44, 44, 44, 50, 44, 56, 43, 56, 27, 55, 22, 52, 20, 47, 19, 34, 19, 30, 20, 27, 22, 26, 27, 26, 39, 26, 41, 26, 42, 27, 43, 28, 44, 29, 44, 31, 44]],
    C: [80, [80, 99, 60, 100, 42, 101, 27, 101, 19, 101, 12, 99, 7, 95, 3, 90, 1, 83, 0, 74, 0, 29, 1, 19, 3, 12, 7, 7, 12, 3, 19, 1, 29, 0, 80, 0, 80, 20, 34, 20, 30, 21, 27, 24, 26, 29, 26, 74, 26, 76, 27, 78, 28, 80, 29, 81, 31, 81, 33, 81, 35, 81, 37, 81, 39, 81, 42, 81, 44, 81, 47, 81, 49, 81, 52, 81, 54, 81, 57, 81, 61, 81, 64, 80, 69, 80, 74, 80, 80, 79]],
    S: [87, [1, 79, 25, 80, 42, 81, 54, 81, 56, 81, 58, 81, 60, 80, 61, 78, 61, 76, 61, 74, 61, 61, 29, 61, 19, 61, 12, 58, 7, 55, 3, 49, 1, 42, 0, 33, 0, 29, 1, 19, 3, 12, 7, 7, 12, 3, 19, 1, 29, 0, 79, 0, 79, 20, 34, 20, 30, 21, 27, 24, 26, 29, 26, 31, 27, 36, 30, 39, 34, 40, 60, 40, 69, 41, 75, 43, 81, 47, 84, 52, 86, 59, 87, 67, 87, 74, 86, 83, 84, 90, 81, 95, 75, 99, 69, 101, 60, 101, 55, 101, 50, 101, 45, 101, 31, 101, 22, 100, 12, 99, 1, 99]],
    L: [78, [26, 80, 78, 80, 78, 100, 0, 100, 0, 0, 26, 0]],
    X: [97, [68, 0, 96, 0, 64, 50, 97, 100, 69, 100, 49, 69, 29, 100, 0, 100, 33, 50, 1, 0, 29, 0, 49, 31]],
    i: [36, [36, 27, 36, 100, 11, 100, 11, 46, 0, 46, 0, 27], [11, -1, 36, -1, 36, 19, 11, 19]],
    d: [77, [55, 100, 54, 93, 49, 96, 44, 98, 40, 99, 35, 101, 31, 101, 28, 101, 21, 101, 15, 101, 10, 99, 6, 96, 3, 91, 1, 86, 0, 80, 0, 47, 1, 41, 3, 35, 6, 30, 11, 27, 16, 25, 23, 24, 52, 24, 52, 0, 77, 0, 77, 100], [35, 81, 40, 80, 46, 79, 52, 78, 52, 44, 31, 44, 28, 44, 26, 46, 25, 49, 25, 76, 25, 77, 26, 78, 26, 79, 27, 80, 29, 81, 30, 81]],
    Z: [81, [81, 20, 31, 80, 81, 80, 81, 100, 0, 100, 0, 80, 50, 20, 0, 20, 0, 0, 81, 0]],
    G: [89, [89, 98, 72, 99, 56, 101, 41, 101, 27, 101, 21, 101, 15, 100, 10, 98, 7, 95, 4, 91, 2, 86, 0, 81, 0, 74, 0, 29, 0, 22, 2, 16, 4, 11, 7, 7, 11, 4, 16, 2, 22, 0, 29, 0, 80, 0, 80, 20, 34, 20, 31, 21, 28, 22, 26, 25, 26, 29, 26, 74, 26, 76, 26, 77, 27, 78, 28, 80, 29, 80, 30, 81, 31, 81, 33, 81, 41, 81, 49, 81, 56, 81, 63, 81, 63, 60, 44, 60, 44, 43, 89, 43]],
    T: [86, [56, 100, 30, 100, 30, 20, 0, 20, 0, 0, 86, 0, 86, 20, 56, 20]],
    t: [57, [57, 100, 50, 101, 43, 101, 37, 101, 30, 101, 25, 101, 21, 100, 18, 98, 14, 96, 12, 92, 10, 89, 9, 85, 9, 80, 9, 44, 0, 44, 0, 24, 9, 24, 11, 7, 34, 7, 34, 24, 51, 24, 51, 44, 34, 44, 34, 76, 34, 77, 34, 78, 34, 79, 35, 80, 36, 81, 37, 81, 38, 81, 39, 81, 57, 81]],
    e: [74, [31, 41, 28, 41, 26, 42, 25, 44, 25, 46, 25, 54, 49, 54, 49, 46, 49, 44, 48, 42, 46, 41, 44, 41], [71, 99, 58, 100, 45, 101, 33, 101, 21, 101, 17, 101, 13, 100, 9, 98, 6, 96, 3, 92, 1, 89, 0, 85, 0, 80, 0, 46, 0, 41, 2, 36, 3, 32, 6, 29, 9, 26, 13, 24, 18, 23, 23, 23, 51, 23, 56, 23, 61, 24, 65, 26, 68, 29, 71, 32, 73, 36, 74, 41, 74, 46, 74, 72, 25, 72, 25, 78, 25, 79, 25, 80, 26, 81, 27, 82, 28, 82, 29, 83, 30, 83, 38, 83, 47, 82, 59, 82, 71, 81]]

};
const SLANT = 0.12, GAP = 0.1, SPACE = 0.34;

/* A logo's parts in heights: { w, parts: [[outlines, colour, x0, x1]] }. */
function parts(id) {
    const words = WORDS[id], out = [];
    let x = 0, afterM = false;
    const put = (outlines, col) => {
        let x0 = Infinity, x1 = -Infinity;
        outlines.forEach((o) => o.forEach(([px]) => { x0 = Math.min(x0, px); x1 = Math.max(x1, px); }));
        out.push([outlines, col, x0, x1]);
    };
    const special = id === 'm5cs' ? GOLD : RED;
    words.split(' ').forEach((word, n) => {
        if (n) x += word === 'M' ? 0.12 : SPACE;
        Array.from(word).forEach((ch, i) => {
            if (ch === 'M') {
                if (i) x += GAP;
                MARK.forEach(([outlines, col]) => put(outlines.map((o) => o.map(([px, py]) => [px + x, py])), col));
                x += MARK_W; afterM = true;
                return;
            }
            const [w, ...outlines] = GLYPHS[ch];
            if (i) x += afterM ? GAP : GAP * 0.8;
            put(outlines.map((o) => {
                const pts = [];
                for (let k = 0; k < o.length; k += 2) pts.push([x + o[k] / 100 + SLANT * (1 - o[k + 1] / 100), o[k + 1] / 100]);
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
                if (part) { n++; r += part[1][0]; g += part[1][1]; b += part[1][2]; }
            }
            if (!n) continue;
            const o = (y * w + x) * 4;
            d[o] = r / n; d[o + 1] = g / n; d[o + 2] = b / n; d[o + 3] = 255 * n / (N * N);
        }
    }
    return { w, h, d };
}

/* The logo as four-cornered shapes, for a page that draws no pictures: { w, quads: [[corners, colour]] }, 1 high. Each
 * outline is cut into bands between its corners' heights. */
const cut = {};
function quads(id) {
    if (cut[id]) return cut[id];
    const logo = parts(id), out = [];
    logo.parts.forEach(([outlines, col]) => {
        const colour = '#' + col.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
        const ys = outlines.reduce((all, o) => all.concat(o.map((p) => p[1])), []).sort((a, b) => a - b).filter((y, i, a) => !i || y - a[i - 1] > 0.004);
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
                out.push([[[l[1], y0], [r[1], y0], [r[2], y1], [l[2], y1]], colour, i + 2 < ys.length]);
            }
        }
    });
    cut[id] = { w: logo.w, quads: out };
    return cut[id];
}
/* The logo h px high in the middle of x, y. Bands overlap by half a pixel, so no line shows between them. */
function drawShapes(cv, id, x, y, h) {
    const q = quads(id), x0 = x - q.w * h / 2, y0 = y - h / 2;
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
