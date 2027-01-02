// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/* The app against an SDK built from its own page description and a stand-in
 * for the tool's socket: node tools/test_page.js */
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const Module = require('module');
const net = require('net');
const os = require('os');
const path = require('path');

const HERE = path.join(__dirname, '..');
const RHMI = path.join(HERE, 'package', 'rhmiData');
const UI = JSON.parse(fs.readFileSync(path.join(RHMI, 'uiDescriptions', 'ID7', 'uiDescription.json'), 'utf8'));
const XML = fs.readFileSync(path.join(RHMI, 'uiDescriptions', 'ID7', 'application.xml'), 'utf8');
const APP = JSON.parse(fs.readFileSync(path.join(RHMI, 'application.json'), 'utf8'));
const { SOCKET } = require('../src/control.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vim-page-'));
const sock = path.join(dir, 's');
const connect = net.connect;
net.connect = (p) => connect.call(net, p === SOCKET ? sock : p);
const exit = process.exit.bind(process);

/* ---- the tool ---- */
const tool = {
    status: { ev: 'status', state: 'starting', video: 1, others: 0 },
    got: [],
    clients: new Set(),
    refuse: false,
    tell() { this.clients.forEach((s) => s.write(`${JSON.stringify(this.status)}\n`)); },
    start() {
        this.server = net.createServer((s) => {
            this.clients.add(s);
            s.on('close', () => this.clients.delete(s));
            s.on('error', () => {});
            s.write(`${JSON.stringify(this.status)}\n`);
            s.on('data', (d) => {
                const m = JSON.parse(d);
                this.got.push(m);
                if (!this.refuse) ['video', 'others'].forEach((k) => { if (k in m) this.status[k] = m[k]; });
                this.tell();
            });
        });
        return new Promise((r) => this.server.listen(sock, r));
    },
    stop() {
        this.clients.forEach((s) => s.destroy());
        return new Promise((r) => this.server.close(r));
    }
};

/* ---- the HMI and the SDK ---- */
class Component extends EventEmitter {
    constructor(id, d) {
        super();
        Object.assign(this, { id, type: d.type, enabled: true, visible: d.properties && d.properties.Visible ? d.properties.Visible.value === 1 : true });
        this.cells = {};
        if (d.type === 'label') this.setEnabled = undefined;    // the HMI greys no label
        // the SDK's own CheckBox flips its tick at every press
        if (d.type === 'checkBox') this.on('action', () => { this.cells.eParam_RowSelected = !this.cells.eParam_RowSelected; });
    }
    getId() { return this.id; }
    setValue(row, cell, value) { assert.strictEqual(row, 0); this.cells[cell] = value; return Promise.resolve(); }
    setEnabled(v) { this.enabled = v; return Promise.resolve(); }
    setVisible(v) { this.visible = v; return Promise.resolve(); }
    updateResources() { return Promise.resolve(); }
}
const byName = {};
Object.values(UI.containers).forEach((c) => {
    byName[c.name] = new Component(1, c);
    Object.keys(c.components).forEach((id) => {
        assert.ok(XML.includes(`<component id="${id}" type="${c.components[id].type}"`), `application.xml has component ${id}`);
        byName[c.components[id].name] = new Component(id, c.components[id]);
    });
});
const rhmi = Object.assign(new EventEmitter(), {
    getByName: (n) => byName[n],
    mapEntryState: () => Promise.resolve(),
    openEntryState: () => Promise.resolve()
});
const entry = { getDescription: () => APP.application.entryPoints[0], init: () => Promise.resolve(), setAvailability: () => Promise.resolve() };
let app;
class OnlineApp extends EventEmitter {
    constructor() {
        super();
        app = this;
        Object.assign(this, { rhmiApplication: rhmi, appDescription: APP, startReason: 'ENTRY_POINT', _appStatusService: {}, reports: [] });
        ['registerActive', 'registerInactive', 'registerHmiVisible', 'unregisterHmiVisible'].forEach((n) => { this[n] = () => this.reports.push(n); });
    }
    start() { setImmediate(() => this.emit('initialized')); return Promise.resolve(); }
    initialized() { this._initialized = true; return Promise.resolve(); }
    getEntryPoints() { return [entry]; }
    destroyBundles() { return Promise.resolve(); }
}
let language;
const restarts = [];
const builders = { buildTypedProxy: (name) => Promise.resolve(/nodestatemanager/.test(name) ? {
    init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
    RequestNodeRestart: (a) => { restarts.push(a); return Promise.resolve('NsmErrorStatus_Ok'); } } : { init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
    currentDisplayLanguage: { subscribe: (f) => { language = f; return Promise.resolve(); }, getValue: () => Promise.resolve('ENGLISCH__UK') } }) };
const log = { info() {}, warn() {}, error(m) { throw new Error(m); } };
const SDK = { 'oap-sdk/src/core/OnlineApp.js': OnlineApp, 'oap-sdk/src/logging/logging': { getSDKLogger: () => log }, 'oap-sdk/src/someip/someipBuilders': builders };
const load = Module._load;
Module._load = (id, ...rest) => SDK[id] || load.call(Module, id, ...rest);

async function until(what, f) {
    for (let i = 0; !f(); i += 1) {
        assert.ok(i < 300, `never: ${what}`);
        await new Promise((r) => setTimeout(r, 10));
    }
}
const { vimVideo: video, vimOthers: others, vimStatus: status, vimPreview: preview, vimRestart: restart } = byName;
const beside = () => [preview.cells.Illustration, preview.cells.Description];
const settled = () => new Promise((r) => setTimeout(r, 50));
const ticks = () => [video.cells.eParam_RowSelected, others.cells.eParam_RowSelected];

(async () => {
    require('../src/robertn_video_in_motion.js');

    await until('the page says a restart is pending', () => status.visible);
    await settled();
    assert.strictEqual(status.cells.Text, 'Restart pending');
    assert.deepStrictEqual([video.visible, others.visible, restart.visible], [false, false, true]);
    assert.strictEqual(restart.cells.Text, 'Restart now');
    assert.deepStrictEqual(beside(), ['preview-restart.png', 'Restart the head unit to finish setup']);
    restart.emit('action', {});
    restart.emit('action', {});
    await until('restarting', () => status.cells.Text === 'Restarting');
    await settled();
    assert.strictEqual(restarts.length, 0); // the page shows it before the display stops redrawing
    await until('the restart is asked for', () => restarts.length);
    await settled();
    assert.deepStrictEqual(restarts, [{ RestartReason: 'NsmRestartReason_Application', RestartType: 1 }]);
    assert.strictEqual(restart.visible, false);

    await tool.start();
    await until('the tool is starting', () => status.cells.Text === 'Starting…');
    tool.status.state = 'active';
    tool.tell();
    await until('the status line goes', () => !status.visible);
    await settled();
    assert.deepStrictEqual([video.visible, others.visible, restart.visible], [true, true, false]);
    assert.deepStrictEqual(ticks(), [true, false]);
    assert.deepStrictEqual([video.enabled, others.enabled], [true, true]);
    assert.deepStrictEqual([video.cells.Text, others.cells.Text], ['Video in motion', 'Other functions in motion']);

    // the picture and text beside the list follow the focus
    assert.deepStrictEqual(beside(), ['preview-video.png', 'Lets passengers watch videos in motion']);
    others.emit('focus', { row: 0, value: true });
    video.emit('focus', { row: 0, value: false });
    await settled();
    assert.deepStrictEqual(beside(), ['preview-others.png', 'Lets passengers type and read full messages in motion']);

    // one press, delivered as the raw event and as the component's action
    const press = (box) => {
        rhmi.emit('userEvent', { eventType: 'ACTION', sourceId: box.getId() });
        box.emit('action', {});
    };
    press(others);
    await until('the other locks are ticked', () => ticks()[1] === true);
    await settled();
    assert.deepStrictEqual(tool.got, [{ cmd: 'set', others: 1 }]);

    // a second press too soon after it changes neither the lock nor the tick
    press(others);
    await settled();
    assert.strictEqual(tool.got.length, 1);
    assert.deepStrictEqual(ticks(), [true, true]);

    // a refused choice leaves the box as it was
    tool.refuse = true;
    press(video);
    await settled();
    assert.strictEqual(tool.got.length, 2);
    assert.deepStrictEqual(ticks(), [true, true]);
    tool.refuse = false;

    language('DEUTSCH');
    await until('German', () => video.cells.Text === 'Video in Bewegung');
    language('ENGLISCH__UK');

    tool.status.state = 'unsupported';
    tool.tell();
    await until('unsupported', () => status.visible && status.cells.Text === 'Not supported on this head unit');
    assert.strictEqual(video.enabled, false);

    // hidden: no connection; shown again: connected
    rhmi.emit('applicationStackChanged', { OTHER: 1 });
    await until('disconnected', () => tool.clients.size === 0);
    rhmi.emit('applicationStackChanged', { ROOT_APP: 1 });
    await until('connected again', () => tool.clients.size === 1);
    assert.deepStrictEqual(app.reports.slice(-4), ['unregisterHmiVisible', 'registerInactive', 'registerActive', 'registerHmiVisible']);

    // every language has every text, and the generated files match locales/
    const gen = require('./gen_locales.js');
    assert.strictEqual(fs.readFileSync(gen.OUT, 'utf8'), gen.source(), 'src/locales.js is current');
    const words = Object.keys(gen.read()[0].words).sort();
    gen.read().forEach((l) => assert.deepStrictEqual(Object.keys(l.words).sort(), words, l.code));
    const texts = gen.texts();
    Object.keys(texts).forEach((n) => assert.deepStrictEqual(JSON.parse(fs.readFileSync(
        path.join(RHMI, 'variantGroups', 'Common', 'texts', n), 'utf8')), texts[n], n));

    const exited = new Promise((r) => { process.exit = r; });
    app.emit('shutdown');
    assert.strictEqual(await exited, 0);
    await tool.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('ok    the page');
    exit(0);
})().catch((e) => { console.error(e); exit(1); });
