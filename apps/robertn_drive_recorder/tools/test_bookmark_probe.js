'use strict';
/* What the log says about 1-8 buttons (app/bookmark_probe.js). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parts, look, events, declared, pages } = require('../app/bookmark_probe');

const far = 'x'.repeat(2000);
let r = parts('navBookmark one' + far + 'a.registerBookmark({uuid:1})' + far + 'nothing', 5000);
assert.strictEqual(r.found, 2);
assert.ok(/registerBookmark/.test(r.out[0]), 'registering first');
r = parts((far + 'bookmark').repeat(200), 1000);
assert.ok(r.found === 2 && r.out.join('').length <= 1000, 'the same part once');
let many = ''; for (let i = 0; i < 500; i++) many += far + i + ' bookmark ' + i;
assert.ok(parts(many, 9000).out.join('').length <= 9000, 'never more than the limit');
assert.deepStrictEqual(parts('none', 100), { found: 0, out: [] });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-probe-'));
fs.writeFileSync(dir + '/sdk.js', 'this.registerBookmark(u)');
fs.mkdirSync(dir + '/main/src', { recursive: true });
fs.writeFileSync(dir + '/main/src/main.js', 'load()');
fs.writeFileSync(dir + '/main/src/main.bundle.js', 'bookmarkController.init()');
fs.mkdirSync(dir + '/apps/a/ui', { recursive: true });
fs.writeFileSync(dir + '/apps/a/ui/application.xml', '<component id="4" type="bookmark"/>');
fs.writeFileSync(dir + '/apps/application.xml', '<component id="4" type="label"/>');
assert.strictEqual(declared(far + 'class Bookmark extends C{setUuid(){}}').length, 1);
assert.deepStrictEqual(declared('class BookmarkX'), []);
r = pages([dir + '/apps', dir + '/none']);
assert.ok(r.looked === 2 && r.found.length === 1 && /ui.application\.xml$/.test(r.found[0][0]), 'the pages that name one');
const said = [], log = { info: (s) => said.push(s) };
look(log, { sdk: dir + '/sdk.js', mainApp: dir + '/main' }).then(() => {
    assert.ok(said.some((s) => /^1-8 sdk> .*registerBookmark/.test(s)));
    assert.ok(said.some((s) => /^1-8 app manager> bookmarkController/.test(s)));
    assert.ok(said.some((s) => /^1-8 its pages: not readable \(ENOENT\)/.test(s)), 'a missing file is only told');
    said.length = 0;
    const em = new (require('events').EventEmitter)();
    let got = 0;
    em.on('bookmarkSet', () => { got += 1; });
    events(log, 'hmi', em); events(log, 'none', null);
    em.emit('bookmarkSet', { uuid: 'a' }); em.emit('bookmarkSet', { uuid: 'a' }); em.emit('visible', 1);
    assert.strictEqual(got, 2, 'the events still arrive');
    assert.deepStrictEqual(said, ['1-8 event hmi bookmarkSet [{"uuid":"a"}]', '1-8 event hmi visible']);
    events(log, 'fixed', Object.freeze({ emit() {} }));
    assert.ok(/^1-8 event fixed: not told/.test(said[2]), 'an object that takes no listener: the app goes on');
    console.log('1-8 log: ok');
}).catch((e) => { console.error(e); process.exit(1); });
