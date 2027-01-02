// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * The app's words in the head unit's display language. The English text is
 * the key: t('Starting…') is its translation in the language in use, or the
 * English where there is none. tools/gen_locales.js writes the language
 * table (src/locales.js) and each language's words (package/locales/<code>.json).
 */
const fs = require('fs');
const path = require('path');
const LOCALES = require('./locales.js');

/* Beside javascript/ in the installed app, in the staged tree in the repository. */
const DIR = [path.join(__dirname, '..', 'package', 'locales'), path.join(__dirname, '..', 'locales')]
    .find((d) => fs.existsSync(d));

let current = null;
let words = {};

/* The HMI's display language (a CommonTypes.Language name), English for any
 * other. Returns whether the language changed. */
function setHmiLanguage(value) {
    const next = LOCALES.find((l) => l.hmiLanguages.indexOf(value) >= 0) || null;
    if (next === current) {
        return false;
    }
    current = next;
    try {
        words = next ? JSON.parse(fs.readFileSync(path.join(DIR, `${next.code}.json`), 'utf8')) : {};
    } catch (e) {
        words = {};
    }
    return true;
}

function t(key) {
    return words[key] || key;
}

module.exports = { setHmiLanguage, t };
