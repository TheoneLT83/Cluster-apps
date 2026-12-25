// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Offline check of Restart instrument cluster (app/cluster_restart.js): one UDS 11 01 to the KOMBI, only parked, once a
 * minute; refused, no answer, no link.
 *
 *   node tools/test_cluster_restart.js        (after node tools/stage.js)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HERE = path.join(__dirname, '..');
const tree = fs.readdirSync(HERE).find((d) => /^robertn_waze_cluster@/.test(d) && fs.statSync(path.join(HERE, d)).isDirectory());
const { ClusterRestart } = require(path.join(HERE, tree, 'javascript', 'cluster_restart.js'));
let n = 0;
const eq = (a, b, what) => { assert.deepStrictEqual(a, b, what); n++; };

(async () => {
    let t = 1000, parked = false, answer = [0x51, 0x01];
    const sent = [], log = { info() {}, warn() {} };
    const diag = { physical: async (ecu, sid, data, ms, accept, o) => {
        sent.push([ecu, sid, data, o.maxRetries]);
        if (answer instanceof Error) throw answer;
        if (answer) assert(accept(answer), 'its own answer taken');
        return answer;
    } };
    const r = new ClusterRestart({ diag, log, parked: () => parked, now: () => t });
    await r.run();
    eq([r.can(), sent, r.state()], [false, [], ''], 'not parked: nothing sent');
    parked = true;
    await r.run();
    eq([sent, r.state()], [[[0x60, 0x11, [0x01], 0]], 'going'], 'parked: one hard reset to the cluster, never sent again by itself');
    await r.run();
    eq([sent.length, r.can()], [1, false], 'pressed again: not within a minute');
    t += 21000;
    eq(r.state(), '', 'started: nothing said');
    t += 40000; answer = null;
    await r.run();
    eq([sent.length, r.state()], [2, 'going'], 'a minute later, no answer: it is restarting');
    t += 61000; answer = [0x7F, 0x11, 0x22];
    await r.run();
    eq(r.state(), 'failed', 'refused');
    t += 61000; answer = new Error('no diagnostic link');
    await r.run();
    eq(r.state(), 'failed', 'no link');
    t += 11000;
    eq(r.state(), '', 'said for a while');
    console.log('cluster restart: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
