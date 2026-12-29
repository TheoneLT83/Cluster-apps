'use strict';
/** Opening the page from its tile (kit/runtime/entry.js). */
const assert = require('assert');
const { opener } = require('../../../kit/runtime/entry');

const invalid = () => { const e = new Error('openEntryState failed'); e.RemoteError = 'INVALID_UUID'; return Promise.reject(e); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function make(answers) {
    const t = { shown: false, asked: 0, errors: 0, infos: 0 };
    t.open = opener({
        retryMs: 5, map: () => null, isShown: () => t.shown,
        log: { error: () => { t.errors += 1; }, info: () => { t.infos += 1; } },
        show: () => { t.asked += 1; return (answers.shift() || (() => Promise.resolve()))().then(() => { t.shown = true; }); },
    });
    return t;
}
(async () => {
    let t = make([invalid]);
    await t.open('a', 3); await wait(30);
    assert.deepStrictEqual([t.asked, t.shown, t.errors], [2, true, 0], 'refused once: asked again');

    t = make([null, invalid]);
    await t.open('a', 3); await t.open('a', 3); await wait(30);
    assert.deepStrictEqual([t.asked, t.errors, t.infos], [2, 0, 1], 'the same tap twice: no error, not asked again');

    t = make([invalid, invalid, invalid, invalid]);
    await t.open('a', 3); await wait(60);
    assert.deepStrictEqual([t.asked, t.shown, t.errors], [3, false, 1], 'refused for good: three times, one error');

    t = make([() => Promise.reject(new Error('timeout'))]);
    await t.open('a', 3); await wait(30);
    assert.deepStrictEqual([t.asked, t.errors], [1, 1], 'another error: not repeated');

    t = make([invalid]);
    await t.open('a', 3); t.shown = true; await wait(30);
    assert.strictEqual(t.asked, 1, 'opened meanwhile: not asked again');
    console.log('entry: 5 checks ok');
})().catch((e) => { console.error(e); process.exit(1); });
