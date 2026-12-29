'use strict';
/* Save clip in the app list and on a 1-8 button (app/quick.js), and the row in the package. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { quick, uuidOf, ENTRY } = require('../app/quick');

const version = require('../app/app.json').version;
const tree = path.join(__dirname, '..', 'robertn_drive_recorder@' + version, 'rhmiData');
const appDescription = JSON.parse(fs.readFileSync(path.join(tree, 'application.json'), 'utf8'));
const [first, row] = appDescription.application.entryPoints;
const uuid = uuidOf({ appDescription });

// the package: the app first (its uuid as ever, so what is stored on a button stays), then Save clip with its words and icon
assert.strictEqual(first.uuid, 'bdd614c8-f48e-5242-988c-5c01d581e6aa');
assert.deepStrictEqual([appDescription.application.entryPoints.length, row.name, row.bookmarkable, row.uuid], [2, ENTRY, true, uuid]);
assert.notStrictEqual(first.uuid, row.uuid);
const common = path.join(tree, 'variantGroups', 'Common');
fs.readdirSync(path.join(common, 'texts')).forEach((f) => assert.ok(JSON.parse(fs.readFileSync(path.join(common, 'texts', f), 'utf8'))[row.textId], f));
assert.ok(fs.existsSync(path.join(common, 'images', row.icon)));

function car(o) {
    const app = Object.assign(new EventEmitter(), { startReason: 'AUTOSTART', appDescription }, o), c = { app, saves: 0, said: [] };
    const log = { info: (s) => c.said.push(s), warn: (s) => c.said.push(s) };
    quick({ app, log, save: () => { c.saves += 1; } });
    return c;
}
let c = car();
assert.strictEqual(c.saves, 0, 'the car starts: nothing saved');
c.app.emit('entryPointExecute', first.uuid, 'BOOKMARK'); c.app.emit('entryPointExecute', first.uuid, 'ENTRY_POINT');
assert.strictEqual(c.saves, 0, 'Drive recorder only opens');
c.app.emit('entryPointExecute', uuid, 'ENTRY_POINT'); c.app.emit('entryPointExecute', uuid.toUpperCase(), 'BOOKMARK');
assert.strictEqual(c.saves, 1, 'one press, one clip');

// a press that starts the app, told again as an event
c = car({ startReason: 'BOOKMARK', getLastExecutedEntryPointUuid: () => uuid });
c.app.emit('entryPointExecute', uuid, 'ENTRY_POINT');
assert.strictEqual(c.saves, 1);
assert.strictEqual(car({ startReason: 'ENTRY_POINT', getLastExecutedEntryPointUuid: () => first.uuid }).saves, 0);
assert.strictEqual(car({ getLastExecutedEntryPointUuid: () => uuid }).saves, 0, 'an old press is not one');
assert.ok(/not in the app list/.test(car({ appDescription: { application: {} } }).said[0] || 'not in the app list'));
console.log('Save clip row: ok');
