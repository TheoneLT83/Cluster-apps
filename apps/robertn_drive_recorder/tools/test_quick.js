'use strict';
/* Save clip on a 1-8 button (app/quick.js). */
const assert = require('assert');
const { EventEmitter } = require('events');
const { quick, UUID } = require('../app/quick');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function car(o) {
    const app = new EventEmitter(), said = [];
    const tell = (s) => said.push(s);
    Object.assign(app, { startReason: 'AUTOSTART', getVisibilityData: () => app.v }, o);
    let saves = 0;
    const q = quick({ app, log: { info: tell, warn: tell }, save: () => { saves += 1; } });
    return { app, q, said, saves: () => saves, shown: (v) => { app.v = v; app.emit('changeVisibility'); } };
}

(async () => {
    let c = car();
    c.shown({ visible: true, reason: 'ENTRY_POINT', sourceUuid: UUID });
    c.shown({ visible: true, reason: 'BOOKMARK', sourceUuid: 'the-tile' });
    c.shown({ visible: false, reason: 'BOOKMARK', sourceUuid: UUID });
    c.shown(null);
    assert.strictEqual(c.saves(), 0, 'the tile, another button or a page that closes saves nothing');
    c.shown({ visible: true, reason: 'BOOKMARK', sourceUuid: UUID.toUpperCase() });
    c.shown({ visible: true, reason: 'BOOKMARK', sourceUuid: UUID });
    assert.strictEqual(c.saves(), 1, 'one press, one clip');

    c = car({ startReason: 'BOOKMARK', getLastExecutedBookmarkUuid: () => UUID });
    assert.strictEqual(c.saves(), 1, 'a press that starts the app');
    c = car({ startReason: 'BOOKMARK', getLastExecutedBookmarkUuid: () => 'the-tile' });
    assert.strictEqual(c.saves(), 0);

    const asked = [];
    c = car({ registerBookmark: (x) => { asked.push(x); return Promise.resolve(); } });
    c.q.offer(); c.q.offer();
    await wait(5);
    assert.deepStrictEqual(asked, [{ uuid: UUID, extraData: { action: 'save-clip' } }], 'registered once');
    assert.deepStrictEqual(c.said, ['1-8 store: Save clip registered']);
    for (const f of [() => Promise.reject(new Error('FAILED_TO_REGISTER')), () => { throw new Error('no proxy'); }]) {
        c = car({ registerBookmark: f });
        c.q.offer();
        await wait(5);
        assert.ok(/^1-8 store: refused/.test(c.said[0]), 'a refusal is only told');
    }
    car().q.offer();
    quick({ app: null, log: { info() {}, warn() {} }, save() {} }).offer();
    console.log('1-8 Save clip: ok');
})().catch((e) => { console.error(e); process.exit(1); });
