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

carFont.hook(fonts, {});
ok(fonts.get('label', 24, 'abc').family === 'label', 'no families: the kit\'s again');
console.log('car font: ' + checks + ' checks pass');
