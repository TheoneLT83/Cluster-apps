// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* hud_found.js: a car with a HUD, one without, one not known yet; kept for the next start; the status read over a socket
 * as cluster-render sends it. */
const assert = require('assert');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { HudFound, hudIn, readStatus, DRIVEN_MS, TICK_MS } = require('../app/hud_found.js');

const log = { info() {}, warn() {} };
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hf-'));
const table = (s) => 'upload: cap 5500 KB/s\ntarget hud: slot 0x323 scene 0x1000400 800x480: idle\n' +
    Object.keys(s).map((k) => 'slot ' + k + ' status ' + s[k] + ': 0x0 class 0 map 0\n').join('');
const WITH = table({ '0x100': 2, '0x200': 2, '0x323': 1, '0x373': 0 }), FSERIES = table({ '0x100': 2, '0x323': 0, '0x373': 1 }),
    NONE = table({ '0x100': 2, '0x200': 2, '0x323': 0, '0x373': 0 }), ASLEEP = table({ '0x100': 0, '0x200': 0, '0x323': 0, '0x373': 0 });

ok(hudIn(WITH) === true && hudIn(FSERIES) === true, 'either HUD\'s slot enabled');
ok(hudIn(NONE) === false, 'the cluster on, no HUD\'s slot');
ok(hudIn(ASLEEP) === null && hudIn('') === null && hudIn(null) === null && hudIn(table({ '0x100': 2 })) === null, 'the cluster off, or no list');

/* A car: its status text and speed; go(ms) lets time pass. */
function car(d, text, speed) {
    const c = { text, speed, t: 1000, changes: [], reads: 0 };
    c.f = new HudFound({ log, dataDir: d, speed: () => c.speed, now: () => c.t, read: (cb) => { c.reads++; cb(c.text); }, onChange: (v) => c.changes.push(v) });
    c.go = (ms) => { for (const end = c.t + ms; c.t < end;) { c.t += TICK_MS; c.f.tick(); } };
    return c;
}

{ const d = dir(), c = car(d, NONE, 0);
  c.go(1800000);
  ok(c.f.found() === null && c.f.asking(), 'standing for half an hour: not known');
  c.speed = 50; c.go(DRIVEN_MS - 2 * TICK_MS);
  ok(c.f.found() === null, 'not driven long enough');
  c.go(4 * TICK_MS);
  ok(c.f.found() === false && !c.f.asking() && c.changes.join() === 'false', 'two minutes driven without: none');
  const again = car(d, NONE, 50);
  ok(again.f.found() === false, 'kept for the next start');
  again.go(600000);
  ok(again.reads <= 11, 'looked at once a minute then: ' + again.reads);
  again.text = WITH; again.go(120000);
  ok(again.f.found() === true && again.changes.join() === 'true', 'its slot enabled later: one after all'); }

{ const d = dir(), c = car(d, WITH, 0);
  c.go(TICK_MS);
  ok(c.f.found() === true, 'the slot enabled: at once, standing');
  const again = car(d, NONE, 80);
  again.go(DRIVEN_MS * 3);
  ok(again.f.found() === true, 'switched off in the car\'s menu later: still one'); }

{ const c = car(dir(), ASLEEP, 60);
  c.go(DRIVEN_MS * 3); c.text = null; c.go(DRIVEN_MS * 3);
  ok(c.f.found() === null, 'the cluster off or cluster-render not there: not known'); }

{ const d = dir();
  fs.writeFileSync(path.join(d, 'hud.json'), JSON.stringify({ found: false, at: 1 }));
  ok(car(d, NONE, 0).f.found() === null, 'an answer not from the slots is not taken'); }

// the socket: the answer in pieces after another event; nobody there
const sock = path.join(dir(), 's');
const msg = (o) => { const b = Buffer.from('J' + JSON.stringify(o)), h = Buffer.alloc(4); h.writeUInt32LE(b.length, 0); return Buffer.concat([h, b]); };
const srv = net.createServer((c) => c.once('data', (d) => {
    ok(d.readUInt32LE(0) === d.length - 4 && JSON.parse(d.toString('utf8', 5)).op === 'status', 'asks for the status');
    const all = Buffer.concat([msg({ ev: 'target', target: 'hud' }), msg({ ev: 'status', text: WITH })]);
    c.write(all.slice(0, 30)); setTimeout(() => c.write(all.slice(30)), 20);
})).listen(sock, () => readStatus(sock, (text) => {
    ok(text === WITH, 'the text whole');
    srv.close();
    readStatus(sock + '-none', (t2) => { ok(t2 === null, 'nobody there'); console.log('hud found: ' + n + ' checks pass'); });
}));
