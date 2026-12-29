'use strict';
/* The 1-8 button (app/main.js bookmark): one clip a press, none while one is being saved, false when it isn't saved. */
const assert = require('assert');
const path = require('path');
const Module = require('module');
let impl = null;
const load = Module._load;
Module._load = function (name, parent, main) {
    if (name === './kit/mgu') return { run: (i) => { impl = i; }, onShutdown() {} };
    if (/^\.\/kit\//.test(name)) return load.call(this, path.join(__dirname, '../../../kit/runtime', name.slice(6)), parent, main);
    return load.apply(this, arguments);
};
require('../app/main.js');
(async () => {
    let saves = 0, end = null, state = null;
    const rec = { status: () => ({ lastState: state }), save: () => { saves += 1; return new Promise((res, rej) => { end = { res, rej }; }); } };
    const ctx = { log: { info() {} }, background: { rec } };
    const first = impl.bookmark(ctx);
    assert.strictEqual(await impl.bookmark(ctx), true, 'pressed again: not an error');
    assert.strictEqual(saves, 1, 'one clip');
    end.res(true);
    assert.strictEqual(await first, true);
    state = 'saving';
    assert.strictEqual(await impl.bookmark(ctx), true, 'Save clip pressed on the page before');
    assert.strictEqual(saves, 1);
    state = 'saved';
    const refused = impl.bookmark(ctx); end.res(false);
    assert.strictEqual(await refused, false, 'not saved: the app opens');
    const broken = impl.bookmark(ctx); end.rej(new Error('x'));
    await assert.rejects(broken);
    const next = impl.bookmark(ctx); end.res(true);
    assert.strictEqual(await next, true, 'usable after a failure');
    assert.strictEqual(saves, 4);
    assert.strictEqual(impl.bookmark({ log: ctx.log, background: null }), false, 'no recorder: the app opens');
    console.log('1-8 button: ok');
})().catch((e) => { console.error(e); process.exit(1); });
