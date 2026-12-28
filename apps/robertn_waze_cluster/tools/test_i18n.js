// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * Offline check of the languages of the waze-on-cluster clients (src/i18n.js, locales/*.json and
 * what tools/gen_locales.js writes from them): every word they show (the t() literals of
 * src/waze_cluster_control.js, src/logs_control.js and the app's pages, the words of the lists t() is given an
 * element of) is a key, and every t() call is one of those; every locale is one of the Store's
 * languages with the oap-sdk's text file names, and has a translation of every key with the same
 * {n} placeholders and no other; src/locales.js is as the tool writes it; every HMI display
 * language has one locale or English; the HMI's display language picks the locale, English for
 * any other; a word a language lacks is its English; arguments are data.
 *
 *   node tools/test_i18n.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HERE = path.join(__dirname, '..');
const SRC = path.join(HERE, 'src');
const locales = require('./gen_locales.js');
const i18n = require(path.join(SRC, 'i18n.js'));

let checks = 0;
const ok = (cond, msg) => { checks += 1; assert(cond, msg); };
const eq = (got, want, msg) => { checks += 1; assert.deepStrictEqual(got, want, msg); };

/* The Display page's explanations of a highlighted switch (app/main.js EXPLAIN), in English like its notes. */
function EXPLAIN_WORDS() {
    const m = /const EXPLAIN = (\{[^}]*\});/.exec(fs.readFileSync(path.join(HERE, 'app', 'main.js'), 'utf8'));
    assert(m, 'app/main.js: EXPLAIN');
    return Object.values(Function(`return ${m[1]};`)());
}
/* Words shown in English in every language (the owner's choice: no translations for them). */
const ENGLISH_ONLY = [].concat(EXPLAIN_WORDS(), ['OEM', 'BATTERY', 'CPU report', 'Developer options', 'Grid layer', 'Oil, coolant, gearbox; average and range', 'map', 'Camera codes: green 3', 'Camera codes: green 2, red 0', 'Camera codes: learned on the car', 'Camera codes: learning', 'Camera codes learned: green', 'red', 'Side view', 'Off while Turn View is on', 'No side camera given', 'Side view: no side camera given', 'Update Waze on cluster', 'Tyre pressures', 'Gearbox oil', 'Fuel range', 'Clock and drive time', 'Clock', 'Drive time',
    'GEARBOX', 'RANGE', 'TIME', 'DRIVE', 'TYRES', 'Low tyre pressure', 'Turn View',
    // the fullscreen map's speed
    'Speed', 'Off', 'Km/h', 'Mph', 'In place of BMW\'s, left',
    // the Display page's
    'Fullscreen', 'Alerts', 'Driving', 'Readings', 'Widgets', 'Pick for me',
    'Head-up display', 'HUD readings', 
    'Revs, a cold engine, eDrive: their readings', 'Not sent by this car',
    'CarPlay or Android Auto map', 'The roundel over the map', 'During a route: the next turn and arrival', 'Tells you when the light turns green',
    'Side camera while you signal', 'Everything of ours on the HUD', 'Arrows beside the map', 'Under the speed',
    'Without the speedometer\'s margin', 'The map darker at night', 'Low tyres and hot oil in place of the readings',
    'A new song\'s title for 10 s', 'Calls and lists leave the map shown', 'Hybrid battery, in and out, kW',
    'Hybrid battery, % charged', 'Distance left on the battery', 'Engine oil temperature, °C',
    'Engine coolant temperature, °C', 'Turbo pressure', 'Revs, coloured from the shift point', 'Engine torque now',
    'The car\'s speed, without the speedometer\'s margin', 'The four tyres, bar', 'Gearbox oil temperature, °C',
    'Distance left in the tank', 'Time of day', 'Time since the engine started', 'P, R, N, D1-D8, S1-S8, M1-M8', 'Engine power now', 'Oil',
    'Warm-up / cool-down', 'WARM-UP', 'COOL DOWN', 'ENGINE', 'Warm', 'Minutes until the oil is warm; stopped after hard driving, seconds for the turbo to cool',
    'Keep map during calls', 'The map stays; no call card on the cluster',
    'Coolant', 'Power', 'Torque',
    // the fullscreen map's switches
    'Fullscreen map', 'Now playing', 'Tyre pressure and alerts', 'Trip and powertrain', 'Power and torque',
    'BMW\'s own dials around the map: Map view in the car', 'Album art with CarPlay; the BC button shows the next',
    'Bars up to the most this drive', 'Fuel now with Live Data\'s learned figure', 'Bottom left corner',
    'Turn card', 'Cut-outs', 'Speed limit', 'Speed limit cut-out', 'eDRIVE / READY', 'M car', 'M setup', 'Off: the map covers it', 'Engine, chassis and steering, under the speed', 'Logo', 'On the map, under the driver camera', 'Map editor page', 'Map editor', 'Cut-out', 'Map edge', 'Edge', 'Reset all', 'All', 'Left', 'Right', 'Top', 'Bottom', 'Corner left', 'Corner right', 'Not used', 'Add', 'Width', 'Height', 'Corner', 'Remove', 'Draw', 'Draw on the cluster with a finger', 'Lines', 'Show on cluster', 'Shown on cluster', 'Undo', 'Clear', 'Map edge: all', 'Map edge: left', 'Map edge: right', 'Map edge: top', 'Map edge: bottom', 'Map corner: left', 'Map corner: right', 'Off: the map covers them']);

/* ---- the words the app shows ---- */
const used = new Set();
const literal = /\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*[,)]/g;
// t() given an element of a list: the list's words are keys
const DYNAMIC = {
    'waze_cluster_control.js': ['t(RESTART_FAILED[r.code] || RESTART_FAILED.error)'],
    'logs_control.js': ['t(ERRORS[s.error] || ERRORS.failed)'],
    'map_editor.js': ['t(label)'],
    // (the match ends at the first ')': HUD_STATES[hud.state()] reads as its start)
    'main.js': ['t(s._en.label)', 't(s._en.group)', 't(s._en.options[i])', "t(found ? 'Yes' : 'No')", 't(p)'],
    'page_display.js': ['t(COLOUR_WORDS[c])', 't(CARD_WORDS[v])', 't(CARD_WORDS.none)', 't(text)', 't(SPEED_WORDS[c])', 't(text)', 't(text)', 't(text)',
        "t(READING_NOTE[which === 'hud' && k === 'power' ? 'hudPower' : k] || '')", "t(EXPLAIN['turnCard:' + hl.slice(5)", "t(EXPLAIN[key + ':' + v] || EXPLAIN[key] || SWITCH_NOTE[key] || '')", 't(text)'],
    'page_maps.js': ['t(text)']
};
const MODULES = ['src/waze_cluster_control.js', 'src/logs_control.js', 'app/main.js', 'app/page_display.js', 'app/page_maps.js', 'app/page_log.js', 'app/map_editor.js'];
MODULES.forEach((m) => {
    const name = path.basename(m);
    const s = fs.readFileSync(path.join(HERE, m), 'utf8');
    let x;
    while ((x = literal.exec(s))) {
        used.add(x[2].replace(/\\'/g, '\''));
    }
    const other = (s.match(/\bt\((?!\s*['"])[^)]*\)/g) || []);
    eq(other, DYNAMIC[name] || [], `${name}: every t() of a word not written out is a known list's`);
});
Object.values(require(path.join(SRC, 'waze_cluster_control.js')).RESTART_FAILED).forEach((w) => used.add(w));
Object.values(require(path.join(SRC, 'logs_control.js')).ERRORS).forEach((w) => used.add(w));
// app/main.js's lists t() is given an element of (read from its source: it needs the kit to run)
const MAIN = fs.readFileSync(path.join(HERE, 'app', 'main.js'), 'utf8');
const list = (name) => {
    const m = new RegExp(`const ${name} = (\\[[^\\]]*\\]|\\{[^}]*\\});`).exec(MAIN);
    assert(m, `app/main.js: ${name}`);
    const v = Function(`return ${m[1]};`)();
    return Array.isArray(v) ? v : Object.values(v);
};
list('PAGES').forEach((w) => used.add(w));
['SWITCH_NOTE', 'READING_NOTE', 'SPEED_WORDS', 'CARD_WORDS', 'COLOUR_WORDS', 'EXPLAIN'].forEach((n) => list(n).forEach((w) => used.add(w)));
// the Display page's switches and readings: [setting or value, words]
// the info bar's items: [item, setting, words]
Function(`return ${/const PANEL_ITEMS = (\[[\s\S]*?\]\]);/.exec(MAIN)[1]};`)().forEach((it) => used.add(it[2]));
['HUD_ITEMS', 'HUD_DATA', 'FULL_ITEMS'].forEach((n) => Function(`return ${new RegExp(`const ${n} = (\\[[\\s\\S]*?\\]\\]);`).exec(MAIN)[1]};`)().forEach((it) => used.add(it[it.length - 1])));
// the Maps page's places, the Display page's parts
const pageSource = (f) => fs.readFileSync(path.join(HERE, 'app', f), 'utf8');
['Cluster', 'HUD', 'Cluster + HUD'].forEach((w) => { ok(pageSource('page_maps.js').indexOf(`'${w}']`) >= 0, `app/page_maps.js: ${w}`); used.add(w); });
Object.values(Function(`return ${/const TABS = (\{[\s\S]*?\n\});/.exec(pageSource('page_display.js'))[1]};`)()).forEach((l) => l.forEach((it) => used.add(it[2])));
// the Road page's words, drawn on the canvas (which translates them)
const ROAD = fs.readFileSync(path.join(HERE, 'app', 'road_page.js'), 'utf8');
['Wrong way'].forEach((w) => { ok(ROAD.indexOf(`cv.text('${w}'`) >= 0, `app/road_page.js: ${w}`); used.add(w); });
// the settings' labels and choices (translated at a language change), and the HMI's strings the kit writes
const APP = JSON.parse(fs.readFileSync(path.join(HERE, 'app', 'app.json'), 'utf8'));
APP.settings.forEach((s) => { used.add(s.label); if (s.group) used.add(s.group); (s.options || []).forEach((o) => used.add(o[1])); });
APP.screens.forEach((sc) => (sc.buttons || []).forEach((b) => used.add(b[1])));
used.add(APP.title);
ok(used.size > 40, `the app's words (${used.size})`);
['Status: {0}', 'Patched', 'Restart: {0}', 'the head unit stayed on', 'Not enough space', 'HUD map: {0}', 'Brightness: {0}', 'Maps',
    'Turn signals on the HUD', 'Cluster functions', 'Settings']
    .forEach((w) => ok(used.has(w), `"${w}" is a key`));

// WOC_I18N_WORDS=1: print the words and stop (for translating them)
if (process.env.WOC_I18N_WORDS) {
    console.log(JSON.stringify(Array.from(used)));
    process.exit(0);
}

/* ---- each locale ---- */
// the oap-sdk's text file of each HMI display language (CommonTypesConverters LANGUAGE_SOMEIP_TO_TS_MAP)
const SDK_TEXTS = {
    ARABISCH: 'ar_AE', CHINESISCH_SIMPLE: 'zh_CN', CHINESISCH_TRADITIONELL: 'zh_TW', DAENISCH: 'da_DK', DEUTSCH: 'de_DE',
    ENGLISCH__UK: 'en_GB', ENGLISCH__US: 'en_US', FINNISCH: 'fi_FI', FLAEMISCH: 'nl_BE', FRANZOESISCH: 'fr_FR',
    FRANZOESISCH__CA: 'fr_CA', GRIECHISCH: 'el_GR', HEBRAEISCH_IVRIT: 'he_IL', INDONESISCH: 'id_ID', ITALIENISCH: 'it_IT',
    JAPANISCH: 'ja_JP', KANTONESISCH_SIMPLE: 'zh_yue_Hans_CN', KANTONESISCH_TRADITIONELL: 'zh_yue_Hant_CN', KOREANISCH: 'ko_KR',
    NIEDERLAENDISCH: 'nl_NL', NORWEGISCH: 'no_NO', POLNISCH: 'pl_PL', PORTUGIESISCH: 'pt_PT', PORTUGIESISCH__BR: 'pt_BR',
    RUMAENISCH: 'ro_RO', RUSSISCH: 'ru_RU', SCHWEDISCH: 'sv_SE', SLOWAKISCH: 'sk_SK', SLOWENISCH: 'sl_SI', SPANISCH: 'es_ES',
    SPANISCH__US: 'es_MX', THAI: 'th_TH', TSCHECHISCH: 'cs_CZ', TUERKISCH: 'tr_TR', UKRAINISCH: 'uk_UA', UNGARISCH: 'hu_HU',
    VIETNAMESISCH: 'vi_VN'
};
// the Store's languages (mgu-store apps/robertn_store/locales)
const CODES = ['ar', 'cs', 'da', 'de', 'el', 'es', 'es-US', 'fi', 'fr', 'fr-CA', 'he', 'hu', 'id', 'it', 'ja', 'ko', 'nb', 'nl',
    'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sk', 'sl', 'sv', 'th', 'tr', 'uk', 'vi', 'zh-CN', 'zh-TW'];
const placeholders = (s) => (s.match(/\{\d+\}/g) || []).sort();
const all = locales.read();
eq(all.map((l) => l.code).sort(), CODES.slice().sort(), 'the Store\'s languages');
eq(fs.readFileSync(locales.OUT, 'utf8'), locales.source(), 'src/locales.js as tools/gen_locales.js writes it');
eq(i18n.codes(), all.map((l) => l.code), 'every locale in the app');
const untranslated = [];
all.forEach((l) => {
    const n = `${l.code}.json`;
    ok(Array.isArray(l.hmiLanguages) && l.hmiLanguages.length && l.hmiLanguages.every((h) => SDK_TEXTS[h]), `${n}: hmiLanguages`);
    eq(l.rhmiTexts, l.hmiLanguages.map((h) => SDK_TEXTS[h]), `${n}: rhmiTexts, the oap-sdk's file of each of its HMI languages`);
    eq(Object.keys(l).sort(), ['code', 'hmiLanguages', 'rhmiTexts', 'words'], `${n}: hmiLanguages, rhmiTexts, words`);
    Object.keys(l.words).forEach((k) => {
        ok(typeof l.words[k] === 'string' && l.words[k].trim() !== '', `${n}: "${k}" is translated`);
        eq(placeholders(l.words[k]), placeholders(k), `${n}: "${k}" has the placeholders of its English`);
        ok(!/[​-‏‪-‮⁠-⁤⁦-⁩﻿]/.test(l.words[k]), `${n}: "${k}" has no hidden characters`);
        eq(l.words[k], l.words[k].normalize('NFC'), `${n}: "${k}" is NFC`);
    });
    eq(Object.keys(l.words).filter((k) => !used.has(k)), [], `${n}: translations of words the app does not show`);
    const missing = Array.from(used).filter((k) => !Object.prototype.hasOwnProperty.call(l.words, k) && ENGLISH_ONLY.indexOf(k) < 0);
    if (missing.length) {
        untranslated.push(`${n}: ${missing.length} of ${used.size} words without a translation`);
    }
});
// every HMI display language: English or one locale's, with its text file
const covered = ['ENGLISCH__UK', 'ENGLISCH__US'].concat(...all.map((l) => l.hmiLanguages));
eq(covered.slice().sort(), Object.keys(SDK_TEXTS).sort(), 'every HMI display language, once');

/* ---- the glyphs: every character a drawn language's words have, in the atlas that draws it (app/main.js useFonts) ---- */
const ATLAS = { vi: 'vietnamese', el: 'greek', ru: 'cyrillic', uk: 'cyrillic', 'zh-CN': 'cjk-sc', 'zh-TW': 'cjk-tc', ja: 'japanese', ko: 'korean' };
const DRAWN_ENGLISH = ['ar', 'he', 'th'];
const glyphs = {};
const atlas = (fam) => glyphs[fam] || (glyphs[fam] = JSON.parse(fs.readFileSync(path.join(HERE, 'fonts', `woc-${fam}.json`), 'utf8')).sizes);
all.filter((l) => DRAWN_ENGLISH.indexOf(l.code) < 0).forEach((l) => {
    const text = Object.values(l.words).join('') + Object.values(l.words).map((w) => w.toUpperCase()).join('');
    ['', '-bold'].forEach((weight) => atlas((ATLAS[l.code] || 'latin') + weight).forEach((size) => {
        const missing = Array.from(new Set(Array.from(text))).filter((ch) => ch.codePointAt(0) >= 32 && !size.glyphs[ch.codePointAt(0)]);
        eq(missing, [], `${l.code}: every character in woc-${ATLAS[l.code] || 'latin'}${weight} at ${size.size} px (tools/bake_fonts.py)`);
    }));
});
ok(MAIN.indexOf(`const DRAWN_ENGLISH = ${JSON.stringify(DRAWN_ENGLISH).replace(/"/g, "'").replace(/,/g, ', ')};`) >= 0, 'app/main.js draws ar, he and th in English');

/* ---- the display language ---- */
const LIVE = require(path.join(SRC, 'locales.js'));
const de = LIVE.find((l) => l.code === 'de');
const deWords = de.words;
de.words = { 'Status: {0}': 'Zustand: {0}', Patched: 'Gepatcht', 'Possible in {0} min': 'Möglich in {0} Min.' };
eq(i18n.language(), 'en', 'English at first');
eq(i18n.t('Status: {0}', i18n.t('Patched')), 'Status: Patched', 'English with its arguments');
ok(i18n.setHmiLanguage('DEUTSCH'), 'German: a change');
eq(i18n.language(), 'de', 'DEUTSCH: de');
ok(!i18n.setHmiLanguage('DEUTSCH'), 'the same language: no change');
eq(i18n.t('Status: {0}', i18n.t('Patched')), 'Zustand: Gepatcht', 'the name and the value each translated');
eq(i18n.t('Status: {0}', '{1} Failed'), 'Zustand: {1} Failed', 'arguments are data');
eq(i18n.t('Possible in {0} min', 8), 'Möglich in 8 Min.', 'a number in its place');
eq(i18n.t('Zoom out'), 'Zoom out', 'a word the language lacks: its English');
eq(i18n.t('Not a word the app has'), 'Not a word the app has', 'an unknown word: itself');
[['FLAEMISCH', 'nl'], ['KANTONESISCH_SIMPLE', 'zh-CN'], ['KANTONESISCH_TRADITIONELL', 'zh-TW'], ['PORTUGIESISCH__BR', 'pt-BR'],
    ['SPANISCH__US', 'es-US'], ['FRANZOESISCH__CA', 'fr-CA'], ['NORWEGISCH', 'nb'], ['ARABISCH', 'ar']].forEach(([h, code]) => {
    i18n.setHmiLanguage(h);
    eq(i18n.language(), code, `${h}: ${code}`);
});
['ENGLISCH__UK', 'ENGLISCH__US', 'SIGNAL_UNGUELTIG', 'KEINE_SPRACHE', 'KLINGONISCH', 11, null, undefined, {}].forEach((v) => {
    i18n.setHmiLanguage('DEUTSCH');
    ok(i18n.setHmiLanguage(v), `${JSON.stringify(v)}: a change`);
    eq([i18n.language(), i18n.t('Status: {0}', i18n.t('Patched'))], ['en', 'Status: Patched'], `${JSON.stringify(v)}: English`);
});
de.words = deWords;

console.log(`i18n: ${all.length} locales, ${used.size} words, ${checks} checks pass`);
assert(!untranslated.length, `every locale needs a translation of every word:\n  ${untranslated.join('\n  ')}`);
console.log('i18n: every locale has every word');
