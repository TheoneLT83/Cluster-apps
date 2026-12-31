// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * app/car_font.js with an open font in the car font's place (DejaVu Sans, where the machine has it): the kit's
 * families drawn from it, Lithuanian's letters in label and bold, each size made once and read from the cache after,
 * the kit's own fonts without the files.
 *
 *   node apps/robertn_waze_cluster/tools/test_car_font.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..', '..');
const fonts = require(path.join(REPO, 'kit', 'runtime', 'fonts.js'));
const carFont = require(path.join(__dirname, '..', 'app', 'car_font.js'));
let checks = 0;
const ok = (c, m) => { checks++; assert(c, m); };

const FAMILIES = Object.keys(carFont.FAMILIES), lines = [];
const log = { info: (m) => lines.push(m), warn: (m) => lines.push('W ' + m) };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'car-font-'));

// no font: nothing changes
ok(carFont.install(fonts, { fontDir: path.join(tmp, 'none'), dataDir: tmp, log }) === null, 'no font: null');
ok(fonts.get('label', 24, 'abc').family === 'label', 'no font: the kit\'s label');

const SRC = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'].find((f) => fs.existsSync(f));
if (!SRC) { console.log('car font: ' + checks + ' checks pass (no DejaVu Sans here: the font itself not tried)'); process.exit(0); }
const dir = path.join(tmp, 'fonts');
fs.mkdirSync(dir);
fs.copyFileSync(SRC, path.join(dir, 'BMWTARG.ttf'));
fs.writeFileSync(path.join(tmp, 'bad.ttf'), 'not a font');
ok(carFont.parseTtf(fs.readFileSync(path.join(tmp, 'bad.ttf'))) === null, 'not a font: null');

ok(carFont.install(fonts, { fontDir: dir, dataDir: tmp, log }), 'the font found');
FAMILIES.forEach((f) => ok(fonts.get(f, 24, '128').family === 'car-' + f, f + ': from the car font'));
const lt = 'ąčęėįšųūžĄČĘĖĮŠŲŪŽ';
['label', 'bold'].forEach((f) => {
    const g = fonts.get(f, 24, lt);
    ok(g.family === 'car-' + f, f + ': Lithuanian text stays in the car font');
    ok(Array.from(lt).every((ch) => g.glyphs[ch.codePointAt(0)] && g.glyphs[ch.codePointAt(0)][2] > 0), f + ': every Lithuanian letter drawn');
});
const a = fonts.get('label', 24, 'A').glyphs[65];
ok(a[3] > 12 && a[3] < 24 && a[5] < 0 && a[6] > 10, 'A: about cap height, above the baseline, an advance');
const sp = fonts.get('label', 24, ' ').glyphs[32];
ok(sp && sp[2] === 0 && sp[6] > 3, 'space: nothing drawn, an advance');
ok(fonts.get('num', 96, '5').glyphs[0x105] === undefined, 'num: ASCII only');

// cached: a second install reads the sizes made, makes none
const made = lines.filter((l) => / made in /.test(l)).length;
ok(made >= 4 && fs.readdirSync(path.join(tmp, 'car-font')).length === made, 'each size made once, kept in the data folder');
carFont.install(fonts, { fontDir: dir, dataDir: tmp, log });
FAMILIES.forEach((f) => fonts.get(f, 24, 'x').glyphs);
ok(lines.filter((l) => / made in /.test(l)).length === made, 'from the cache the second time');

// the head unit's Node 8: mkdirSync takes no recursive and throws EEXIST for a folder there; each size still kept
{
    const mk = fs.mkdirSync, tmp8 = fs.mkdtempSync(path.join(os.tmpdir(), 'car-font8-'));
    fs.mkdirSync = (d) => mk(d);
    try {
        const n = lines.length;
        carFont.install(fonts, { fontDir: dir, dataDir: tmp8, log });
        ['label', 'bold'].forEach((f) => fonts.get(f, 24, 'x').glyphs);
        const now = lines.slice(n);
        ok(!now.some((l) => /^W car font: cache/.test(l)) && fs.readdirSync(path.join(tmp8, 'car-font')).length ===
            now.filter((l) => / made in /.test(l)).length, 'Node 8: every size made kept in the cache: ' + now.join('; '));
    } finally { fs.mkdirSync = mk; }
}

// the HUD's real speed with the wider font: a three-digit speed stays in its rect, clear of the speed-limit sign
{
    const pkg = fs.readdirSync(path.join(__dirname, '..')).find((d) => d.startsWith('robertn_waze_cluster@'));
    const js = path.join(__dirname, '..', pkg, 'javascript');
    const pf = require(path.join(js, 'kit', 'fonts.js')), { Canvas } = require(path.join(js, 'kit', 'canvas.js'));
    require(path.join(js, 'car_font.js')).install(pf, { fontDir: dir, dataDir: tmp, log });
    const H = require(path.join(js, 'hud_overlay.js')), R = H.SPEED_RECT;
    const lefts = {};
    ['88', '106', '188', '250'].forEach((n) => {
        const cv = new Canvas(R.w, R.h).clear([0, 0, 0, 0]);
        H.drawSpeed(cv, n);
        let left = R.w;
        for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) if (cv.d[(y * R.w + x) * 4 + 3] > 0) left = Math.min(left, x);
        ok(left >= 1 && left < R.w, 'HUD real speed ' + n + ': inside its rect (left edge ' + left + ')');
        lefts[n] = left;
    });
    const room = R.w - 4, x = R.w - 2;
    ok(lefts['106'] >= x - Math.round(room * H.WIDE_SQUEEZE) - 1, 'HUD real speed 106: narrower than the rect\'s room (left edge ' + lefts['106'] + ')');
    const plain = new Canvas(R.w, R.h).clear([0, 0, 0, 0]), drawn = new Canvas(R.w, R.h).clear([0, 0, 0, 0]);
    plain.text('88', x, R.h - 8, H.SPEED_SIZE, '#f2f5f8', { font: 'bold', align: 'right' });
    H.drawSpeed(drawn, '88');
    ok(Buffer.compare(Buffer.from(plain.d), Buffer.from(drawn.d)) === 0, 'HUD real speed 88: drawn as it is, not squeezed');
    ok(new Canvas(1, 1).textWidth('188', H.SPEED_SIZE, { font: 'bold' }) > R.w, 'the wide font\'s 188 at full size would not fit');
    // an M car's: right of the sign (x 207), up to the wide digit under BMW's km/h (x 310), all of it in its rect
    const P = require(path.join(js, 'cluster_panel.js')), M = H.M_SPEED_RECT;
    P.setM(true);
    ok(H.speedRect() === M && M.x > 207 && M.x + M.w > 296 && M.x + M.w < 310, 'an M car: beside the digit, clear of it');
    ['9', '49', '88', '106', '188', '250'].forEach((n) => {
        const cv = new Canvas(M.w, M.h).clear([0, 0, 0, 0]);
        H.drawSpeed(cv, n);
        let left = M.w, right = 0;
        for (let i = 3; i < cv.d.length; i += 4) if (cv.d[i] > 0) { const at = ((i - 3) / 4) % M.w; left = Math.min(left, at); right = Math.max(right, at); }
        ok(left >= 1 && right < M.w - 1, 'an M car\'s ' + n + ': whole (' + left + ' to ' + right + ')');
    });
    P.setM(false);
    ok(H.speedRect() === R, 'any other car: its own place');
}

carFont.hook(fonts, {});
ok(fonts.get('label', 24, 'abc').family === 'label', 'no families: the kit\'s again');
console.log('car font: ' + checks + ' checks pass');
