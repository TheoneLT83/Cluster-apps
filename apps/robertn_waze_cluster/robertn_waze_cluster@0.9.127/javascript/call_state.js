// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * call_state - the phone, for the fullscreen map; watched only while it shows (watch(true)).
 * ConnectivityAggregator.aggregatedCallState is one value for all the phone's calls: DISCONNECTED 0, INCOMING 1,
 * ACTIVE 2, DIALING 3, HELD 4. Any but 0: BMW's call card comes up on the right, and our page there steps aside.
 * busy() is true while so; onChange(fn) is called when it changes.
 */
const CALL = 'de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator';
const CALLS = { DISCONNECTED: 0, INCOMING: 1, ACTIVE: 2, DIALING: 3, HELD: 4 };

function callOf(v) {
    const r = v && typeof v === 'object' ? v.aggregatedCallState : v;
    if (typeof r === 'number') return r >= 0 && r <= 4 ? r : null;
    if (typeof r === 'string') { const n = CALLS[r.toUpperCase()]; return n === undefined ? null : n; }
    return null;
}

class CallState {
    constructor(o) {
        this.signals = o.signals;
        this.log = o.log;
        this.sub = null;
        this.fns = [];
        this.state = null;
    }

    onChange(fn) { this.fns.push(fn); }

    /* Watched (on) or not; idempotent. Nothing's kept when off. */
    watch(on) {
        if (!!on === !!this.sub) return;
        if (!on) {
            this.sub.then((s) => s && s.shutdown && s.shutdown());
            this.sub = null;
            this.state = null;
            return;
        }
        this.sub = this.signals.watch(CALL, '1', { aggregatedCallState: (v) => this.got(v) }, this.log)
            .catch((e) => { this.log.warn('call: ' + (e && e.message || e)); return null; });
    }

    got(v) {
        const n = callOf(v);
        if (n === null && !this.odd) { this.odd = true; this.log.info('call: state not read: ' + JSON.stringify(v)); }
        const was = this.busy();
        this.state = n;
        if (this.busy() === was) return;
        this.log.info('call: ' + (this.busy() ? Object.keys(CALLS)[n] + ', the page steps aside' : 'none, the page back'));
        this.fns.forEach((fn) => fn());
    }

    busy() { return this.state !== null && this.state > 0; }
}

module.exports = { CallState, callOf };
