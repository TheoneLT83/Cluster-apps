// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/* The daemon against test/fake_hmi: node test/test.js <build/host> */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');

const BIN = path.resolve(process.argv[2]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-in-motion-'));
const running = new Set();
let n = 0;

function start(cmd, args, stdio) {
    const p = spawn(cmd, args, { stdio });
    running.add(p);
    p.exited = new Promise((resolve) => p.on('exit', (code) => { running.delete(p); resolve(code); }));
    return p;
}

/* Lines of a stream, one at a time. */
function lines(stream) {
    const got = [];
    const waiting = [];
    readline.createInterface({ input: stream }).on('line', (l) => (waiting.length ? waiting.shift()(l) : got.push(l)))
        .on('error', () => {});     // a connection the daemon drops
    return () => new Promise((resolve, reject) => {
        if (got.length) return resolve(got.shift());
        const t = setTimeout(() => reject(new Error('no line in 8 s')), 8000);
        waiting.push((l) => { clearTimeout(t); resolve(l); });
        return undefined;
    });
}

async function hmi(mode) {
    const name = `vim_hmi_${n += 1}`;
    const p = start(path.join(BIN, 'fake_hmi'), [mode || '', name], ['pipe', 'pipe', 'inherit']);
    const next = lines(p.stdout);
    assert.strictEqual(await next(), 'ready');
    return { name, p, ask: (l) => { p.stdin.write(`${l || ''}\n`); return next(); } };
}

function daemon(h, state) {
    const sock = path.join(dir, `s${n}`, 'control.sock');
    return { sock, p: start(path.join(BIN, 'video-in-motion'), ['-p', h.name, '-s', sock, '-d', state], ['ignore', 'ignore', 'ignore']) };
}

async function app(sock) {
    for (let i = 0; ; i += 1) {
        const s = net.connect(sock);
        const ok = await new Promise((r) => { s.on('connect', () => r(true)); s.on('error', () => r(false)); });
        if (ok) {
            const next = lines(s);
            return { s, next: async () => JSON.parse(await next()), send: (o) => s.write(`${JSON.stringify(o)}\n`) };
        }
        assert.ok(i < 100, 'the socket never came');
        await new Promise((r) => setTimeout(r, 30));
    }
}

/* The first status in this state. */
async function until(a, state) {
    for (;;) {
        const m = await a.next();
        if (m.state === state) return m;
    }
}

function stateDir() {
    return fs.mkdtempSync(path.join(dir, 'state-'));
}

const tests = {
    async 'video is unlocked at first start, the other locks are not; stopping gives both back'() {
        const h = await hmi();
        const d = daemon(h, stateDir());
        const a = await app(d.sock);
        assert.deepStrictEqual(await until(a, 'active'), { ev: 'status', state: 'active', video: 1, others: 0 });
        assert.strictEqual(await h.ask(), '0 1');
        d.p.kill('SIGTERM');
        assert.strictEqual(await d.p.exited, 0);
        assert.strictEqual(await h.ask(), '0 0');
        assert.ok(!fs.existsSync(d.sock));
    },
    async 'each choice applies at once, reaches every open page and outlives a restart of the HMI'() {
        const state = stateDir();
        let h = await hmi();
        let d = daemon(h, state);
        const a = await app(d.sock);
        await until(a, 'active');
        const b = await app(d.sock);
        await b.next();
        a.send({ cmd: 'set', video: 0 });
        assert.deepStrictEqual([(await a.next()).video, (await b.next()).video], [0, 0]);
        assert.strictEqual(await h.ask(), '0 0');
        b.send({ cmd: 'set', others: 1 });
        assert.strictEqual((await b.next()).others, 1);
        assert.strictEqual(await h.ask(), '1 0');
        assert.strictEqual(fs.readFileSync(path.join(state, 'settings'), 'utf8'), 'video=0\nothers=1\n');
        d.p.kill('SIGKILL');
        await d.p.exited;
        h = await hmi();
        d = daemon(h, state);
        const c = await app(d.sock);
        assert.deepStrictEqual(await until(c, 'active'), { ev: 'status', state: 'active', video: 0, others: 1 });
        assert.strictEqual(await h.ask(), '1 0');
    },
    async 'a service the HMI makes later is found'() {
        const h = await hmi('--late');
        const a = await app(daemon(h, stateDir()).sock);
        assert.strictEqual((await a.next()).state, 'starting');
        assert.strictEqual(await h.ask('make'), '0 0');
        await until(a, 'active');
        assert.strictEqual(await h.ask(), '0 1');
    },
    async 'a process without the service is left alone, and a choice is still kept'() {
        const p = start('sleep', ['60'], 'ignore');
        n += 1;
        const a = await app(daemon({ name: 'sleep' }, stateDir()).sock);
        await until(a, 'unsupported');
        a.send({ cmd: 'set', video: 0 });
        assert.deepStrictEqual(await a.next(), { ev: 'status', state: 'unsupported', video: 0, others: 0 });
        p.kill();
    },
    async 'a choice that cannot be saved is refused; bad input changes nothing'() {
        const h = await hmi();
        const a = await app(daemon(h, path.join(dir, 'missing')).sock);
        await until(a, 'active');
        a.send({ cmd: 'set', others: 1 });
        assert.strictEqual((await a.next()).others, 0);
        for (const bad of ['{}', 'x', '{"cmd":"set","video":2}', '{"cmd":"set","video":10}', '{"cmd":"get","video":0}']) {
            a.s.write(`${bad}\n`);
            assert.strictEqual((await a.next()).video, 1, bad);
        }
        const closed = new Promise((r) => a.s.on('close', r));
        a.s.write('y'.repeat(300));
        await closed;
        assert.strictEqual(await h.ask(), '0 1');
    }
};

(async () => {
    let failed = 0;
    for (const name of Object.keys(tests)) {
        try {
            await tests[name]();
            console.log(`ok    ${name}`);
        } catch (e) {
            failed += 1;
            console.log(`FAIL  ${name}\n${e.stack}`);
        }
        running.forEach((p) => p.kill('SIGKILL'));
    }
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(failed ? 1 : 0);
})();
