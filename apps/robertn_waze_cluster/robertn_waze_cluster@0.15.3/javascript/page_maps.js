// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * page_maps.js - the Maps page: on the left where the phone's map shows (a picture each: the cluster, the HUD, both),
 * this driver's own settings, the cluster's restart and the way to the HUD map's place; on the right a card for each
 * phone: its patch, zoom, and what it says.
 *
 * mapsPage(o): o { b (main.js background()), look, place() (opens the HUD map's place) } -> { draw(cv, th) }
 */
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { t } = require('./i18n.js');
const { ZOOM_STEP } = require('./waze_cluster_control.js');

const LX = 24, LW = 952, RX = 1000, RW = 576, TOP = 40, ROW0 = 98, ROW = 76, GAP = 8.5;
const OK = '#25e05a';

module.exports = function mapsPage(o) {
    const { b, look: L } = o, { ctl, restartCluster, profiles, parts, blocked, fullProblem, hudOk } = b;

    /* The little cluster and the little windscreen the choices show, w x h from x, y. */
    const clusterPic = (cv, th, x, y, w, h) => {
        const S = th.sel || th.accent, r = Math.min(h * 0.32, w * 0.15), dx = w * 0.19;
        cv.roundRect(x, y, w, h, 14, '#000000');
        cv.blit(L.mapLayer(cv, w * 0.72, h, { fade: 0.24 }), x + w * 0.14, y);
        [x + dx, x + w - dx].forEach((cx, i) => {
            const [a, c] = i ? [360 - 334, 360 - 218] : [218, 334], m = i ? [360 - 290, 142] : [218, 290];
                        cv.arc(cx, y + h / 2, r * 0.94, r * 1.06, a, c, '#ffffff30', { round: true });
            cv.arc(cx, y + h / 2, r * 0.92, r * 1.08, m[0], m[1], S, { round: true });
        });
        cv.strokeRoundRect(x, y, w, h, 14, 1, '#ffffff20');
    };
    const hudPic = (cv, th, x, y, w, h, behind) => {
        cv.blit(L.roadLayer(cv, w, h, 14, behind), x, y);
        const mw = Math.round(w * 0.36), mh = Math.round(h * 0.46), mx = x + (w - mw) / 2, my = y + h * 0.16;
        cv.blit(L.mapLayer(cv, mw, mh, { zoom: 1.5 }), mx, my);
        cv.strokeRoundRect(mx, my, mw, mh, 3, 1.5, '#ffffff70');
        cv.strokeRoundRect(x, y, w, h, 14, 1, '#ffffff20');
    };
    /* A state in a small box, a dot of its colour before it, its right edge (or left, from: 'left') at x. */
    const state = (cv, th, x, cy, w, s, c, left) => {
        const opt = { font: 'bold' }, txt = L.fit(cv, String(s), 16, w - 40, opt), tw = cv.textWidth(txt, 16, opt) + 40, x0 = left ? x : x - tw;
        cv.roundRect(x0, cy - 16, tw, 32, 16, withAlpha(c, 0.16));
        cv.circle(x0 + 17, cy, 4.5, c);
        cv.text(txt, x0 + 28, cy + 6, 16, c, opt);
        return tw;
    };
    const shows = (s) => s !== t('Off') && s !== t('Unavailable');

    const places = (cv, th, B) => {
        const on = ctl.shownOn(), can = ctl.canChooseShownOn(), list = [['cluster', 'Cluster'], ['hud', 'HUD'], ['both', 'Cluster + HUD']].filter(([v]) => v === 'cluster' || hudOk());
        const gap = 12, w = (LW - gap * (list.length - 1)) / list.length, h = B - ROW - 12 - ROW0;
        const pw = Math.min(w - 28, 560), ph = h - 98;
        list.forEach(([v, text], i) => L.tile(cv, th, LX + i * (w + gap), ROW0, w, h, { key: 'show-' + v, on: on === v, n: true, off: !can, run: () => ctl.showOn(v), draw: (x, y) => {
            const px = x + (w - pw) / 2, py = y + 14;
            if (v === 'cluster') clusterPic(cv, th, px, py, pw, ph);
            else if (v === 'hud') hudPic(cv, th, px, py, pw, ph, '#191b1f');
            else {
                hudPic(cv, th, px, py, pw, ph * 0.56, '#191b1f');
                clusterPic(cv, th, px, py + ph * 0.6, pw, ph * 0.4);
            }
            L.words(cv, t(text), x + w / 2, y + h - 52, 23, w - 28, th.text, { font: 'bold', align: 'center' });
            const s = v === 'cluster' ? ctl._mapState() : v === 'hud' ? ctl._hudState() : '';
            if (s) L.words(cv, s, x + w / 2, y + h - 22, 17, w - 28, v === 'hud' && ctl.hudDisabled() ? th.warn : shows(s) ? OK : th.dim, { align: 'center' }, 13);
        } }, i));
    };
    /* What keeps the map from working, in place of the pictures' states; null: nothing does. */
    const trouble = () => {
        // cluster-render keeps it off the display until the next ignition cycle
        if (blocked()) return ['The cluster renderer stopped Cluster functions until the car is switched off and on', 'Its layers kept restarting the cluster. Save logs on the Log page and report it'];
        // a tool it needs missing or too old (parts.js), with what to do in the Store
        const bad = parts.check();
        if (!bad.length) {
            // the fullscreen map asked for and not on the cluster (full_map.js problem)
            const f = fullProblem && fullProblem();
            return f && ['Fullscreen map: ' + f.why, f.wait ? 'It comes back by itself' : 'Trying again by itself, try ' + f.tries];
        }
        const first = bad[0].have ? bad[0].title + ' ' + bad[0].have + ' is too old (needs ' + bad[0].need + ')' : bad[0].title + ' is not installed';
        return [first + (bad.length > 1 ? ', and ' + (bad.length - 1) + ' more missing or too old' : ''), bad.some((p) => p.have)
            ? 'In the Store: update it, or remove the other source\'s and install Cluster functions again' : 'In the Store: install Cluster functions again, which installs it'];
    };

    const phone = (cv, th, y, h, i, p) => L.come(cv, i + 1, (dy) => {
        y += dy;
        L.panel(cv, RX, y, RW, h, 26);
        cv.roundRect(RX + 16, y + 14, 48, 48, 15, '#ffffff18');
        L.icon(cv, 'phone', RX + 40, y + 38, 28, '#ffffff');
        const nw = cv.textWidth(p.name, 24, { font: 'bold' });
        cv.text(p.name, RX + 80, y + 47, 24, th.text, { font: 'bold' });
        state(cv, th, RX + RW - 16, y + 38, RW - 80 - nw - 40, p.state, p.dot);
        const by = y + h - 64, cy = (y + 70 + by) / 2;
        // why the patch can't be applied, else the zoom (- shows more of the map) and what else the phone has
        if (p.why) L.wrap(cv, p.why, 17, RW - 40).slice(0, 3).forEach((s, n, a) => cv.text(s, RX + 20, cy + 6 + (n - (a.length - 1) / 2) * 23, 17, th.warn, { font: 'label' }));
        else {
            L.words(cv, p.zoom, RX + 20, cy + 7, 18, 142, th.text, null, 13);
            L.button(cv, th, RX + 170, cy - 23, 54, 46, '-', p.out, { glyph: 'minus', busy: !p.out, key: p.key + 'zoom-' });
            L.button(cv, th, RX + 232, cy - 23, 54, 46, '+', p.in, { glyph: 'plus', busy: !p.in, key: p.key + 'zoom+' });
            p.more(RX + 306, cy, RW - 322);
        }
        let x = RX + 16;
        const w = (RW - 32 - 10 * (p.buttons.length - 1)) / p.buttons.length;
        p.buttons.forEach(([s, run, opts]) => { L.button(cv, th, x, by, w, 50, s, run, opts); x += w + 10; });
    });

    return {
        draw(cv, th) {
            const B = G.pageBottom(cv), bad = trouble(), ps = ctl.patchStatus, aa = ctl.aa();
            L.enter('maps');
            L.title(cv, th, LX, TOP, LW, 52, t('Show on'));
            // a change waiting for the head unit's restart, or one offered after a patch
            if (ctl.restartNeeded() || ctl.restartOffered()) {
                L.button(cv, th, LX + LW - 330, TOP, 330, 48, t('Restart head unit'), () => ctl.requestRestart(), { confirm: true, red: ctl.canRestart(), busy: !ctl.canRestart(), key: 'restart', icon: 'redo' });
                if (ctl.restartText()) L.words(cv, ctl.restartText(), LX + LW - 350, TOP + 31, 17, 380, th.dim, { align: 'right' }, 13);
            }
            places(cv, th, B);
            if (bad) {
                const y = B - ROW - 12 - 98;
                cv.card(LX + 12, y, LW - 24, 86, 18, [[0, '#2a1a12f7'], [1, '#1c120df7']]);
                cv.strokeRoundRect(LX + 12, y, LW - 24, 86, 18, 1.5, withAlpha(th.warn, 0.7));
                L.icon(cv, 'warn', LX + 50, y + 42, 34, th.warn);
                L.words(cv, bad[0], LX + 84, y + 38, 20, LW - 120, th.warn, { font: 'bold' }, 14);
                L.words(cv, bad[1], LX + 84, y + 66, 17, LW - 120, th.text, null, 13);
            }

            // this driver's own settings (greyed while no profile is known); the cluster stuck without its map: restarted,
            // only parked; the HUD map's place
            const y = B - ROW, hud = hudOk(), gap = 12, w = (LW - gap * (hud ? 2 : 1)) / (hud ? 3 : 2);
            const own = profiles.ownShown(), rs = restartCluster.state();
            L.row(cv, th, LX, y, w, ROW, { icon: 'person', name: t('Own settings for this driver'), off: !profiles.canChooseOwn(), key: 'profile-own', run: () => profiles.setOwn(!own),
                right: (xr, cy) => { L.toggle(cv, th, xr, cy, own, 'profile-own', !profiles.canChooseOwn()); return 72; } }, 3);
            if (hud) L.row(cv, th, LX + w + gap, y, w, ROW, { icon: 'place', name: t('HUD map'), key: 'hud-place', run: o.place, note: { text: t('Position') },
                right: (xr, cy) => { L.next(cv, xr - 4, cy, th.dim); return 16; } }, 4);
            const note = rs === 'going' ? t('In progress') : rs === 'failed' ? t('Failed') : restartCluster.parked() ? '' : t('Only when parked');
            L.button(cv, th, LX + LW - w, y, w, ROW, t('Restart instrument cluster'), () => restartCluster.run(), { confirm: true, busy: !restartCluster.can(), key: 'restart-cluster', icon: 'redo', note,
                noteColor: rs === 'failed' ? th.warn : th.dim });

            const h = (B - TOP - 12) / 2, dot = (st, pending) => (pending ? th.warn : st === 'patched' ? OK : th.dim);
            const why = (android) => ctl.conflictDetail(android).replace(/^not supported on this car \((.*)\)$/, '$1');
            phone(cv, th, TOP, h, 0, { key: 'cp-', name: 'CarPlay', state: ctl._carplayState(), dot: dot(ps && ps.state, ctl.pending()), why: why(false), zoom: ctl.cpZoomText(),
                out: ctl.canZoomCp(-1) ? () => ctl.zoomCp(-1) : null, in: ctl.canZoomCp(1) ? () => ctl.zoomCp(1) : null,
                more: (x, cy, mw) => L.wrap(cv, ctl.wifiText(), 17, mw).slice(0, 2).forEach((s, n, a) => cv.text(s, x, cy + 6 + (n - (a.length - 1) / 2) * 22, 17, th.dim, { font: 'label' })),
                buttons: [ctl.reinstallWanted() ? [t('Reinstall patch'), () => ctl.reinstallMap(), { red: true, busy: !ctl.canReinstall(), key: 'cp-reinstall' }]
                    : [t('Patch'), () => ctl.enableMap(), { red: ctl.canEnable(), busy: !ctl.canEnable(), key: 'cp-patch' }],
                [t('Remove patch'), () => ctl.disableMap(), { confirm: true, busy: !ctl.canDisable(), key: 'cp-unpatch' }]] });
            phone(cv, th, TOP + h + 12, h, 1, { key: '', name: 'Android Auto', state: ctl._aaState(), dot: dot(aa && aa.state, aa && aa.pending), why: why(true), zoom: ctl.zoomText(),
                out: ctl.canZoom(-ZOOM_STEP) ? () => ctl.zoom(-ZOOM_STEP) : null, in: ctl.canZoom(ZOOM_STEP) ? () => ctl.zoom(ZOOM_STEP) : null,
                more: (x, cy, mw) => {
                    const can = ctl.canToggleCard();
                    L.wrap(cv, ctl.cardText(), 16, mw - 88).slice(0, 3).forEach((s, n, a) => cv.text(L.fit(cv, s, 16, mw - 84, { font: 'label' }), x, cy + 6 + (n - (a.length - 1) / 2) * 20, 16, can ? th.text : th.dim, { font: 'label' }));
                    L.toggle(cv, th, x + mw, cy, ctl.cardHidden(), 'card', !can);
                    L.target(cv, x, cy - 26, mw, 52, can ? () => ctl.toggleCard() : null, 'card', 20);
                },
                buttons: [[t('Patch'), () => ctl.enableAa(), { red: ctl.canEnableAa(), busy: !ctl.canEnableAa(), key: 'aa-patch' }],
                    [t('Remove patch'), () => ctl.disableAa(), { confirm: true, busy: !ctl.canDisableAa(), key: 'aa-unpatch' }]] });
        }
    };
};
