// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * parts - the head-unit tools Cluster functions needs (release.json's requires, the Store's renderer aside: the app
 * draws with it), each one's installed version read from /var/opt/<id>/current/component.json (the deploy tool's
 * layout, readable by all). A tool missing or older than needed is a problem the Maps page names; one that cannot be
 * read (no permission, a broken file) is not, so nothing is said without cause.
 *
 *   const p = new Parts({ root: '/var/opt' });  p.check() -> [{ id, title, have, need }]  (empty: all good)
 */
const fs = require('fs');
const path = require('path');

const NEEDS = { 'cluster-render': '0.9.14', 'waze-on-cluster': '0.16.10', 'mgu-inputgate': '1.0.0', 'turn-view': '0.8.6' };
const TITLES = { 'cluster-render': 'Cluster renderer', 'waze-on-cluster': 'Waze on cluster', 'mgu-inputgate': 'Controller gate', 'turn-view': 'Turn View' };
const CHECK_MS = 60000;

const num = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
/* a < b, as x.y.z */
function older(a, b) {
    const x = num(a), y = num(b);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
    return false;
}

class Parts {
    constructor(o) {
        this.root = (o && o.root) || '/var/opt';
        this.now = (o && o.now) || Date.now;
        this.at = -Infinity;
        this.last = [];
    }

    /* the installed version, null when not installed, undefined when it cannot be told */
    version(id) {
        try {
            const v = JSON.parse(fs.readFileSync(path.join(this.root, id, 'current', 'component.json'), 'utf8')).version;
            return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : undefined;
        } catch (e) {
            if (e && e.code === 'ENOENT') {
                try { fs.statSync(this.root); } catch (e2) { return undefined; }
                return null;
            }
            return undefined;
        }
    }

    /* the problems, read again at most once a minute */
    check() {
        if (this.now() - this.at < CHECK_MS) return this.last;
        this.at = this.now();
        this.last = Object.keys(NEEDS).map((id) => ({ id, title: TITLES[id], have: this.version(id), need: NEEDS[id] }))
            .filter((p) => p.have === null || (p.have && older(p.have, p.need)));
        return this.last;
    }
}

module.exports = { Parts, NEEDS, TITLES, older };
