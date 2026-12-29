'use strict';
/**
 * How this head unit stores a part of an app's page on a 1-8 button, for the app's log: what the unit's own oap-sdk and
 * app manager say about bookmarks, and the events the app gets (each name once), so holding a button on the page shows
 * what the HMI answers. Reads only; once a run, when the page is first shown.
 */
const fs = require('fs');
const path = require('path');

const AROUND = 240, LIMIT = 9000, BIGGEST = 16 * 1048576;
const FIRST = /registerBookmark|bookmarkUuid|bookmarkController|bookmarkPool|createBookmark|setBookmark|onBookmark|"bookmark"|'bookmark'|Bookmark:5/;

/** The parts of a text around "bookmark", the ones on registering first, no part twice, at most `limit` characters. */
function parts(text, limit) {
    const re = /bookmark/gi, spans = [];
    let m;
    while ((m = re.exec(text))) {
        const from = Math.max(0, m.index - AROUND), to = Math.min(text.length, m.index + AROUND), last = spans[spans.length - 1];
        if (last && from <= last[1] && to - last[0] < 1500) last[1] = to; else spans.push([from, to]);
        if (spans.length > 3000) break;
    }
    const seen = {}, all = [];
    spans.forEach(([a, b]) => { const s = text.slice(a, b).replace(/[^\x21-\x7e]+/g, ' '); if (!seen[s]) { seen[s] = true; all.push(s); } });
    const list = all.filter((s) => FIRST.test(s)).concat(all.filter((s) => !FIRST.test(s))), out = [];
    let n = 0;
    for (const s of list) { if (n + s.length > limit) continue; n += s.length; out.push(s); }
    return { found: all.length, out };
}

const read = (f) => new Promise((res, rej) => fs.stat(f, (e, st) => {
    if (e) return rej(e);
    if (st.size > BIGGEST) return rej(new Error('too large: ' + st.size));
    return fs.readFile(f, 'utf8', (e2, s) => (e2 ? rej(e2) : res(s)));
}));

/* How the oap-sdk declares one on a page: the text after each of these. */
const DECLARED = [/class Bookmark\b/, /\bBookmark:\s*5\b/, /class AppBookmarks?\w*/, /[.\["']changeVisibility\b/, /changeVisibilityHandler\(\w+\)\{/];
const declared = (text) => DECLARED.map((re) => { const m = re.exec(text); return m && text.slice(Math.max(0, m.index - 300), m.index + 1500).replace(/\s+/g, ' '); }).filter(Boolean);

/* The page files below a folder (BMW's apps, and the ones beside this app) that name a bookmark: [file, its part]. */
function pages(roots) {
    const found = [];
    let looked = 0;
    const walk = (dir, deep) => {
        let names = [];
        try { names = fs.readdirSync(dir); } catch (e) { return; }
        names.forEach((n) => {
            const f = path.join(dir, n);
            let st = null;
            if (n === 'node_modules' || looked > 400 || found.length >= 6) return;
            try { st = fs.lstatSync(f); } catch (e) { return; }
            if (st.isDirectory()) { if (deep < 5) walk(f, deep + 1); return; }
            if (n !== 'application.xml' || st.size > 2097152) return;
            looked += 1;
            let s = '';
            try { s = fs.readFileSync(f, 'utf8'); } catch (e) { return; }
            const m = /type="bookmark"|<property id="5"/.exec(s);
            if (m) found.push([f, s.slice(Math.max(0, m.index - 500), m.index + 500).replace(/\s+/g, ' ')]);
        });
    };
    roots.forEach((r) => walk(r, 0));
    return { looked, found };
}

function sources(o) {
    const main = (o && o.mainApp) || '/usr/lib/oap-mainapp';
    let sdk = (o && o.sdk) || null, js = main + '/src/main.js';
    if (!sdk) try { sdk = require.resolve('oap-sdk'); } catch (e) { /* none */ }
    // the whole program is one of these (the other one, if there, only loads it)
    const size = (f) => { try { return fs.statSync(f).size; } catch (e) { return -1; } };
    js = [js, main + '/src/main.bundle.js', main + '/index.js'].sort((a, b) => size(b) - size(a))[0];
    return [['sdk', sdk, LIMIT], ['app manager', js, LIMIT], ['its pages', main + '/rhmiData/uiDescriptions/ID7/application.xml', 2000]];
}

/** look(log, { roots }): one after the other, so one file is held at a time; roots: folders of apps to look through. */
function look(log, o) {
    return sources(o).reduce((p, [name, file, limit]) => p.then(() => {
        if (!file) return log.info('1-8 ' + name + ': none');
        return read(file).then((s) => {
            const r = parts(s, limit);
            log.info('1-8 ' + name + ': ' + r.found + ' parts');
            r.out.forEach((x) => log.info('1-8 ' + name + '> ' + x));
            if (name === 'sdk') declared(s).forEach((x) => log.info('1-8 declared> ' + x));
        }, (e) => log.info('1-8 ' + name + ': not readable (' + (e.code || e.message) + ')'));
    }), Promise.resolve()).then(() => {
        const r = pages((o && o.roots) || []);
        log.info('1-8 pages: ' + r.found.length + ' of ' + r.looked + ' name one');
        r.found.forEach(([f, x]) => log.info('1-8 page ' + f + '> ' + x));
    });
}

/** events(log, name, emitter): each event it emits, by name, once. */
function events(log, name, em) {
    if (!em || typeof em.emit !== 'function') return;
    const emit = em.emit, seen = {};
    const told = function (ev) {
        const k = String(ev);
        if (!seen[k]) {
            seen[k] = true;
            let what = '';
            if (/bookmark/i.test(k)) try { what = ' ' + JSON.stringify([].slice.call(arguments, 1)).slice(0, 400); } catch (e) { /* not JSON */ }
            log.info('1-8 event ' + name + ' ' + k + what);
        }
        return emit.apply(this, arguments);
    };
    try { em.emit = told; } catch (e) { log.info('1-8 event ' + name + ': not told (' + e.message + ')'); }
}

module.exports = { parts, look, events, declared, pages };
