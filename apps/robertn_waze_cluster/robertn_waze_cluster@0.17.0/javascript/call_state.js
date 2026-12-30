// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * call_state - the phone, for the fullscreen map; watched while its setting is on (watch(true)).
 * ConnectivityAggregator.aggregatedCallState is one value for all the phone's calls: DISCONNECTED 0, INCOMING 1,
 * ACTIVE 2, DIALING 3, HELD 4. While the phone rings or dials, the fullscreen map gives the cluster back to BMW's screen
 * and its call card (setting fullCalls: it stays, and this is not watched). An answered call does not count: a car can keep reporting ACTIVE after the call has ended (seen on
 * an F97), which would keep the fullscreen map off for good.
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
        this.log.info('call: ' + (this.busy() ? Object.keys(CALLS)[n] + ', the fullscreen map steps aside' : 'not ringing, the fullscreen map back'));
        this.fns.forEach((fn) => fn());
    }

    busy() { return this.state === CALLS.INCOMING || this.state === CALLS.DIALING; }
}

module.exports = { CallState, callOf };
