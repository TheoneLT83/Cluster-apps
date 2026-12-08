// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Offline check of app/parts.js: a tool missing or older than needed is named, one new enough or unreadable is not,
 * and its needs are release.json's requires (the Store's renderer aside).
 *
 *   node tools/test_parts.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Parts, NEEDS, older } = require(path.join(__dirname, '..', 'app', 'parts.js'));

let checks = 0;
const eq = (a, b, m) => { checks += 1; assert.deepStrictEqual(a, b, m); };

const rel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'release.json'), 'utf8')).requires;
const want = Object.assign({}, rel); delete want['mgu-render'];
eq(NEEDS, want, 'the needs are release.json\'s requires, mgu-render aside');
eq([older('0.15.2', '0.16.0'), older('0.16.0', '0.16.0'), older('0.9.11', '0.9.5'), older('1.2.2', '1.0.0')], [true, false, false, false], 'versions compared as numbers');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'parts-'));
const put = (id, v) => { fs.mkdirSync(path.join(root, id, 'current'), { recursive: true }); fs.writeFileSync(path.join(root, id, 'current', 'component.json'), JSON.stringify({ id, version: v })); };
Object.keys(NEEDS).forEach((id) => put(id, NEEDS[id]));
let t = 0;
const p = new Parts({ root, now: () => t });
eq(p.check(), [], 'all there and new enough: nothing said');
put('waze-on-cluster', '0.15.2');
fs.rmSync(path.join(root, 'turn-view'), { recursive: true });
eq(p.check(), [], 'read again only after a minute');
t += 60000;
eq(p.check().map((b) => [b.id, b.have, b.need]), [['waze-on-cluster', '0.15.2', NEEDS['waze-on-cluster']], ['turn-view', null, NEEDS['turn-view']]], 'too old and missing: named');
fs.writeFileSync(path.join(root, 'waze-on-cluster', 'current', 'component.json'), '{broken');
put('turn-view', NEEDS['turn-view']);
t += 60000;
eq(p.check(), [], 'an unreadable one: nothing said');
eq(new Parts({ root: path.join(root, 'nowhere'), now: () => 0 }).check(), [], 'no /var/opt to read: nothing said');
fs.rmSync(root, { recursive: true });
console.log('parts: ' + checks + ' checks pass');
