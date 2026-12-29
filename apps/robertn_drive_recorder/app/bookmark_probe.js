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
    spans.forEach(([a, b]) => { const s = text.slice(a, b).replace(/\s+/g, ' '); if (!seen[s]) { seen[s] = true; all.push(s); } });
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

function sources(o) {
    const main = (o && o.mainApp) || '/usr/lib/oap-mainapp';
    let sdk = (o && o.sdk) || null, js = main + '/index.js';
    if (!sdk) try { sdk = require.resolve('oap-sdk'); } catch (e) { /* none */ }
    try { js = path.join(main, JSON.parse(fs.readFileSync(main + '/package.json', 'utf8')).main || 'index.js'); } catch (e) { /* its usual name */ }
    return [['sdk', sdk, LIMIT], ['app manager', js, LIMIT], ['its pages', main + '/rhmiData/uiDescriptions/ID7/application.xml', 2000]];
}

/** look(log): one after the other, so one file is held at a time. */
function look(log, o) {
    return sources(o).reduce((p, [name, file, limit]) => p.then(() => {
        if (!file) return log.info('1-8 ' + name + ': none');
        return read(file).then((s) => {
            const r = parts(s, limit);
            log.info('1-8 ' + name + ': ' + r.found + ' parts');
            r.out.forEach((x) => log.info('1-8 ' + name + '> ' + x));
        }, (e) => log.info('1-8 ' + name + ': not readable (' + (e.code || e.message) + ')'));
    }), Promise.resolve());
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

module.exports = { parts, look, events };
