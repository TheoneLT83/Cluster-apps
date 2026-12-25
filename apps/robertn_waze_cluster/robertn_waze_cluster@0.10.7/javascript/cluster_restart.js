// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * cluster_restart - restarts the instrument cluster (the KOMBI, 0x60) over the diagnostic link: UDS 11 01, a hard reset.
 * For a cluster that dropped BMW's map and every layer of ours and shows its gauges alone, which it does until the car is
 * started again; james10424's Custom Cluster found that this brings them back.
 *
 * The cluster and the HUD go dark while it starts, so only with the car parked, which is looked at again as it is sent, and
 * at most once in GAP_MS. Nothing else is ever sent from here.
 *
 *   const restart = new ClusterRestart({ diag, log, parked: () => true, onChange });
 *   restart.can()     whether it may be pressed now
 *   restart.state()   '' | 'going' | 'failed'
 *   restart.run()
 */
const { replyTo } = require('./kit/diag');

const KOMBI = 0x60, ECU_RESET = 0x11, HARD = 0x01;
const REPLY_MS = 3000, GAP_MS = 60000;
/* How long it says so: the cluster starting, a failure. */
const GOING_MS = 20000, FAILED_MS = 10000;

class ClusterRestart {
    constructor(o) {
        this.diag = o.diag;
        this.log = o.log;
        this.parked = o.parked;
        this.onChange = o.onChange || (() => {});
        this.now = o.now || Date.now;
        this.sentAt = -Infinity;
        this.said = '';
        this.until = 0;
    }

    state() { return this.now() < this.until ? this.said : ''; }
    can() { return this.parked() && this.now() - this.sentAt >= GAP_MS; }

    _say(state, ms) { this.said = state; this.until = this.now() + ms; this.onChange(); }

    async run() {
        if (!this.can()) return;
        this.sentAt = this.now();
        this._say('going', GOING_MS);
        this.log.warn('instrument cluster: restart asked for');
        try {
            // no retry while the link is busy: a reset sent late could find the car driving
            const r = await this.diag.physical(KOMBI, ECU_RESET, [HARD], REPLY_MS, replyTo(ECU_RESET, [HARD]), { maxRetries: 0 });
            // no answer: it may be starting already
            if (r && r[0] === 0x7F) throw new Error('refused (' + r[2] + ')');
            this.log.info('instrument cluster: ' + (r ? 'restarting' : 'no answer, it may be restarting'));
        } catch (e) {
            this.log.warn('instrument cluster: not restarted: ' + (e && e.message || e));
            this._say('failed', FAILED_MS);
        }
    }
}

module.exports = { ClusterRestart, GAP_MS };
