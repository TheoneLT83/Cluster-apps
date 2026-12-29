'use strict';
/** Opening the page from its tile (kit/runtime/entry.js). */
const assert = require('assert');
const { opener, presses } = require('../../../kit/runtime/entry');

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

    // what one press means: the pairs of events MainApp sends, for an app with a 1-8 action
    const press = async (events, o) => {
        const p = { open: 0, clip: 0, errors: 0 };
        const on = presses(Object.assign({ waitMs: 20, pairMs: 60, log: { error: () => { p.errors += 1; } },
            open: () => { p.open += 1; }, bookmark: () => { p.clip += 1; return Promise.resolve(true); } }, o && o(p)));
        for (const e of events) { if (typeof e === 'number') await wait(e); else on('a', e); }
        await wait(50);
        return [p.open > 0, p.clip, p.errors];
    };
    const B = 'BOOKMARK', E = 'ENTRY_POINT', U = 'UNSPECIFIED';
    assert.deepStrictEqual(await press([B, 5, E]), [false, 1, 0], '1-8 button: its action, not opened');
    assert.deepStrictEqual(await press([E, 5, B]), [false, 1, 0], 'the two the other way round');
    assert.deepStrictEqual(await press([U, 5, E]), [true, 0, 0], 'a tap: opened');
    assert.deepStrictEqual(await press([E, 5, U]), [true, 0, 0], 'a tap the other way round: opened');
    assert.deepStrictEqual(await press([E]), [true, 0, 0], 'a tap told once: opened');
    assert.deepStrictEqual(await press([B, E, 10, U, E]), [true, 1, 0], 'the button, then a tap');
    assert.deepStrictEqual(await press([B, 90, E]), [true, 1, 0], 'a later tap told once: opened');
    assert.deepStrictEqual(await press([B, E, B, E]), [false, 2, 0], 'the button twice: never opened');
    assert.deepStrictEqual(await press([E, B, E, B]), [false, 2, 0], 'twice, the other way round');
    assert.deepStrictEqual(await press([B, E], () => ({ bookmark: () => Promise.resolve(false) })), [true, 0, 0], 'refused: opened');
    assert.deepStrictEqual(await press([B, E], () => ({ bookmark: () => { throw new Error('x'); } })), [true, 0, 1], 'failed: opened');
    assert.deepStrictEqual(await press([B, E], () => ({ bookmark: null })), [true, 0, 0], 'an app without a 1-8 action: opened');
    console.log('entry: 17 checks ok');
})().catch((e) => { console.error(e); process.exit(1); });
