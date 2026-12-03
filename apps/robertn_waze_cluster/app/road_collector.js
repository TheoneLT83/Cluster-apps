// SPDX-License-Identifier: MIT
// Road Sight 0.9.6 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// Subscribes, read-only, to every notification of every listed service and
// keeps a count, the time and the latest value of each. Nothing is ever sent
// to the car beyond the subscriptions themselves.
const { oneLine } = require('./road_flatten.js');
const RATE_WINDOW_MS = 5000;
class Collector {
    constructor(signals, services, log, options) {
        const opts = options || {};
        this.signals = signals; this.log = log; this.now = opts.now || Date.now;
        this.logFirst = opts.logFirst || (() => true);
        this.onValue = opts.onValue || null;   // told of every value as it arrives: (service, member, value, time)
        this.stopped = false; this.proxies = [];
        // A member of kind 'asked' is the answer to a question the app put itself (see mapask.js): it
        // is not subscribed, and its latest answer is kept and listed like any other value.
        this.services = services.map(spec => ({
            spec: spec, state: 'waiting', available: null, error: '', proxy: null,
            members: spec.fields.map(name => ({ name: name, kind: 'field' }))
                .concat(spec.events.map(name => ({ name: name, kind: 'event' })))
                .concat((spec.methods || []).map(name => ({ name: name, kind: 'asked' })))
                .map(m => Object.assign(m, { count: 0, at: null, first: null, value: undefined, error: '', stamps: [] }))
        }));
    }
    _service(name) { return this.services.filter(s => s.spec.name === name)[0] || null; }
    // The proxy of a service once it is open and its provider is there; null before that.
    proxyOf(name) { const svc = this._service(name); return svc && svc.proxy && svc.available !== false ? svc.proxy : null; }
    // The latest value of one member, or undefined.
    valueOf(name, member) {
        const svc = this._service(name), m = svc && svc.members.filter(x => x.name === member)[0];
        return m && m.count ? m.value : undefined;
    }
    // How many values a member has received so far; and whether a service's provider is there (null: not known yet).
    countOf(name, member) { const svc = this._service(name), m = svc && svc.members.filter(x => x.name === member)[0]; return m ? m.count : 0; }
    offered(name) { const svc = this._service(name); return svc ? svc.available : null; }
    // Records an answer (or why there was none) under a member of kind 'asked'.
    note(name, member, value, error) {
        const svc = this._service(name), m = svc && svc.members.filter(x => x.name === member)[0];
        if (!m || this.stopped) return;
        if (error) { m.error = String(error).slice(0, 100); return; }
        m.error = '';
        this._receive(svc, m, value);
    }
    async start() {
        // One service after another: a failure in one must not stop the rest.
        for (let i = 0; i < this.services.length && !this.stopped; i++) await this._open(this.services[i]);
    }
    async _open(svc) {
        let proxy = null;
        try {
            proxy = await this.signals.proxy(svc.spec.iface, svc.spec.instance);
            if (this.stopped) { if (proxy && proxy.shutdown) await proxy.shutdown(); return; }
            this.proxies.push(proxy); svc.proxy = proxy;
            svc.state = 'subscribing';
            await this.signals.onAvailable(proxy, on => { if (!this.stopped) svc.available = on === true; });
        } catch (e) {
            svc.state = 'refused'; svc.error = String(e && e.message || e).slice(0, 120);
            this.log.warn('road-sight ' + svc.spec.name + ': ' + svc.error);
            return;
        }
        let ok = 0;
        for (let i = 0; i < svc.members.length && !this.stopped; i++) {
            const member = svc.members[i];
            if (member.kind === 'asked') { ok++; continue; }
            try {
                await this.signals.on(proxy, member.name, value => this._receive(svc, member, value), this.log);
                ok++;
            } catch (e) {
                member.error = String(e && e.message || e).slice(0, 100);
                this.log.warn('road-sight ' + svc.spec.name + '.' + member.name + ': ' + member.error);
            }
        }
        svc.state = ok === svc.members.length ? 'subscribed' : ok ? 'partly subscribed' : 'refused';
    }
    _receive(svc, member, value) {
        if (this.stopped) return;
        const now = this.now();
        // A position service's values say where the car is, to the metre. They are handed to the listener (position.js)
        // and not kept here: the pages and the log are made from what is kept, so they cannot show or write one.
        member.count++; member.at = now; member.value = svc.spec.secret ? undefined : value;
        member.stamps.push(now);
        while (member.stamps.length && now - member.stamps[0] > RATE_WINDOW_MS) member.stamps.shift();
        if (this.onValue) { try { this.onValue(svc.spec.name, member.name, value, now); } catch (e) { /* a listener must not stop the count */ } }
        if (member.first === null) {
            member.first = now;
            if (this.logFirst()) this.log.info('road-sight first ' + svc.spec.name + '.' + member.name + ': ' + this._text(svc, value));
        }
    }
    // What goes to the log for a value. The navigation's values and the position services' say where the car is: never logged.
    _text(svc, value) { return svc.spec.private || svc.spec.secret ? '(location data, not logged)' : oneLine(value, 900); }
    // Events per second over the last few seconds.
    static rate(member, now) {
        const recent = member.stamps.filter(t => now - t <= RATE_WINDOW_MS);
        return recent.length < 2 ? (recent.length ? recent.length / (RATE_WINDOW_MS / 1000) : 0)
            : (recent.length - 1) / Math.max((recent[recent.length - 1] - recent[0]) / 1000, 0.001);
    }
    snapshot() {
        const now = this.now();
        return this.services.map(svc => {
            const members = svc.members.map(m => ({ name: m.name, kind: m.kind, count: m.count, error: m.error,
                // rates only when read (the Road page draws from values and ages, many times a second)
                age: m.at === null ? null : now - m.at, get rate() { return Collector.rate(m, now); }, value: m.value }));
            const seen = members.filter(m => m.count > 0);
            return { name: svc.spec.name, iface: svc.spec.iface, group: svc.spec.group, id: svc.spec.id, evidence: svc.spec.evidence, private: !!svc.spec.private, secret: !!svc.spec.secret,
                state: svc.state, available: svc.available, error: svc.error, members: members,
                total: members.reduce((n, m) => n + m.count, 0), seen: seen.length,
                age: seen.length ? Math.min.apply(null, seen.map(m => m.age)) : null,
                get rate() { return members.reduce((n, m) => n + m.rate, 0); } };
        });
    }
    logAll() {
        const snap = this.snapshot();
        let written = 0;
        snap.forEach(svc => svc.members.forEach(m => {
            if (!m.count) return;
            written++;
            this.log.info('road-sight ' + svc.name + '.' + m.name + ' x' + m.count + ': ' + (svc.private || svc.secret ? '(location data, not logged)' : oneLine(m.value, 900)));
        }));
        this.log.info('road-sight snapshot: ' + written + ' members with data, ' +
            snap.filter(s => s.total > 0).length + ' of ' + snap.length + ' services');
        return written;
    }
    stop() {
        this.stopped = true;
        const proxies = this.proxies; this.proxies = [];
        proxies.forEach(p => { if (p && p.shutdown) Promise.resolve().then(() => p.shutdown()).catch(() => {}); });
    }
}
module.exports = { Collector };
