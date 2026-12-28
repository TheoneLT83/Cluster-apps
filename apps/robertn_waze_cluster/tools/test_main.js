// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Offline check of app/main.js's two halves: start() (the screen) sees only what background() returns, so every name
 * of background()'s that start() calls or reads a member of is among those it takes from it.
 *
 *   node tools/test_main.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'app', 'main.js'), 'utf8');
const from = MAIN.indexOf('async function background(bg) {'), to = MAIN.indexOf('\nmgu.run({');
assert(from >= 0 && to > from, 'app/main.js: background() and mgu.run');
const bg = MAIN.slice(from, to), start = MAIN.slice(to).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');   // without comments
// background()'s own names (declared at its top level)
const names = new Set(Array.from(bg.matchAll(/^ {4}(?:const|let|function) ([A-Za-z_$][\w$]*)/gm), (m) => m[1]));
// what start() takes from it, and the names it declares itself
const took = /const \{([^}]*)\} = b;/.exec(start);
assert(took, 'start(): const { ... } = b;');
const given = new Set(took[1].split(',').map((n) => n.trim()));
const own = new Set(Array.from(start.matchAll(/\b(?:const|let|var|function) ([A-Za-z_$][\w$]*)/g), (m) => m[1]));
const used = (n) => new RegExp('(?<![\\w$.\'"])' + n.replace(/\$/g, '\\$') + '\\s*[(.[]').test(start);
const missing = Array.from(names).filter((n) => !given.has(n) && !own.has(n) && used(n));
assert.deepStrictEqual(missing, [], 'start() uses background()\'s ' + missing.join(', ') + ' without taking it from background()\'s answer');
console.log('main: start() takes the ' + given.size + ' names it uses of background()\'s ' + names.size);
// the car sends these only when they change: let go, they would stay unknown
['mSetup', 'program'].forEach((n) => assert(!new RegExp(`^ *(if \\(.*\\) )?${n} = null;`, 'm').test(bg), n + ' is kept while its signal is not shown'));
