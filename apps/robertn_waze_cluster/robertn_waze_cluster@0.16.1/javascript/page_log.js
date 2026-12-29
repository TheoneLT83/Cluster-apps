// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * page_log.js - the Log page: the saved logs for a phone on the car's hotspot (a QR code), saving them, the CPU
 * report, the audio trace; the app's own lines one tap further.
 *
 * logPage(o): o { b (main.js background()), look, changed, version } -> { draw(cv, th), close() (the page left) }
 */
const G = require('./kit/gauges'), K = require('./kit/look');
const { t } = require('./i18n.js');
const qrcodegen = require('./qrcodegen.js');

const LX = 24, LW = 952, RX = 1000, RW = 576, TOP = 40, ROW0 = 98, ROW = 76, GAP = 8.5;
/* The lines are drawn again at most this often: a new line each second would otherwise draw and send the whole page
 * again each second. */
const LINES_MS = 5000;

module.exports = function logPage(o) {
    const { b, look: L, changed, version } = o, { logs, cpu, ctl, lines } = b;
    let open = false, shown = null, shownAt = 0;
    let qr = null;                       // { url, code }

    /* The address as a QR code, s px across, as a layer. */
    const code = (cv, url, s) => {
        if (!qr || qr.url !== url) qr = { url, code: qrcodegen.QrCode.encodeText(url, qrcodegen.QrCode.Ecc.LOW) };
        const n = qr.code.size, k = Math.floor((s - 24) / n), at = Math.floor((s - k * n) / 2);
        return G.layer('qr|' + url + '|' + s, s, s, (c) => {
            c.roundRect(0, 0, s, s, 22, '#ffffff');
            for (let y = 0; y < n; y++) {
                for (let x = 0; x < n; x++) {
                    let w = 0;
                    while (x + w < n && qr.code.getModule(x + w, y)) w++;
                    if (w) c.fillRect(at + k * x, at + k * y, k * w, k, '#000000');
                    x += w;
                }
            }
        }, cv.textScale);
    };
    const row = (cv, th, i, icon, name, note, key, run, right, off) => L.row(cv, th, RX, ROW0 + i * (ROW + GAP), RW, ROW, { icon, name, note: note ? { text: note } : null, key, run, right, off }, i);

    /* Save logs. While one is saved the button fills from the left and counts the seconds, the light at its edge; then a
     * tick, or what went wrong. */
    const saveButton = (cv, th) => {
        const p = logs.progress(), end = logs.ended();
        if (!p && !end) { L.button(cv, th, RX, ROW0, RW, ROW, t('Save logs'), () => logs.save(), { red: true, busy: !logs.canSave(), key: 'save', icon: 'save' }); return; }
        const cy = ROW0 + ROW / 2, w = p ? Math.max(10, RW * p.part) : RW, c = p ? K.C.accent : end === 'saved' ? K.GREEN : K.ORANGE;
        cv.roundRect(RX, ROW0, RW, ROW, 4, K.white(0.06));
        cv.roundRect(RX, ROW0, w, ROW, 4, c + (p ? '55' : '30'));
        cv.roundRect(RX, ROW0 + ROW - 6, RW, 6, 3, K.white(0.16));
        cv.roundRect(RX, ROW0 + ROW - 6, w, 6, 3, c);
        if (p) {
            cv.clip(RX, ROW0, RW, ROW);
            K.glow(cv, RX + w, cy, 70, K.C.glow, 0.5);
            cv.noclip();
            cv.roundRect(RX + w - 3, ROW0, 3, ROW, 1, '#ffffff');
            L.words(cv, t('Saving…'), RX + 24, cy + 10, 29, RW - 130, '#ffffff', { font: 'bold' });
            cv.text(Math.floor(p.ms / 1000) + ' s', RX + RW - 22, cy + 10, 29, '#ffffff', { font: 'bold', align: 'right', literal: true });
        } else {
            if (end === 'saved') K.tick(cv, RX + 38, cy, 13, K.GREEN, 5); else K.cross(cv, RX + 38, cy, 11, K.ORANGE, 4);
            L.words(cv, end === 'saved' ? t('Saved logs') : logs.statusText().replace(/^[^:：]*[:：]\s*/, ''), RX + 72, cy + 10, 28, RW - 96, '#ffffff', { font: 'bold' });
        }
        // the controller stays on it; pressed again once it can be
        L.target(cv, RX, ROW0, RW, ROW, p ? null : () => logs.save(), 'save');
    };

    return {
        /* A save is being drawn: again a few times a second (main.js). */
        moving: () => !open && !!logs.progress(),
        draw(cv, th) {
            const B = G.pageBottom(cv);
            L.enter(open ? 'log-lines' : 'log');
            if (open) {
                L.title(cv, th, LX, TOP, 1552, 52, t('Log'), null, () => { open = false; L.lead('lines'); changed(); });
                K.hair(cv, LX, ROW0 - 4, 1552, 0.3);
                const now = Date.now();
                if (!shown || now - shownAt >= LINES_MS) { shown = lines.slice(-60); shownAt = now; }
                const n = Math.floor((B - ROW0 - 16) / 28), list = shown.slice(-n);
                if (!list.length) cv.text(t('Nothing logged yet'), LX + 14, ROW0 + 34, 24, K.SOFT, { font: 'label' });
                list.forEach((s, i) => cv.text(L.fit(cv, s, 21, 1524, { font: 'label' }), LX + 14, ROW0 + 28 + i * 28, 21, /WARN|ERROR/.test(s) ? th.warn : K.SOFT, { font: 'label' }));
                return;
            }
            shown = null;
            // the phone's way to the saved logs
            const url = logs.url(), h = B - ROW0, s = Math.min(330, h - 48);
            L.title(cv, th, LX, TOP, LW, 52, t('Saved logs'));
            L.panel(cv, LX, ROW0, LW, h);
            const x = LX + 24, y = ROW0 + (h - s) / 2, tx = x + s + 36, tw = LX + LW - 24 - tx;
            if (url) cv.blit(code(cv, url, s), x, Math.round(y));
            else {
                K.glow(cv, x + s / 2, y + s / 2, s * 0.5, K.C.glow, 0.16);
                L.icon(cv, 'phone', x + s / 2, y + s / 2, 96, '#ffffff50');
            }
            let ty = y + 34;
            L.wrap(cv, url ? t('Scan on a phone on the hotspot') : logs.urlText(), 27, tw, { font: 'bold' }).slice(0, 3).forEach((l) => { cv.text(l, tx, ty, 27, th.text, { font: 'bold' }); ty += 36; });
            if (url) { L.words(cv, url, tx, ty + 2, 24, tw, '#ffffff', null, 15); ty += 34; }
            ty = Math.max(ty + 18, y + 170);
            L.words(cv, logs.statusText(), tx, ty, 24, tw, th.text);
            logs.rows().filter(Boolean).slice(0, 3).forEach((r, i) => L.words(cv, r, tx, ty + 36 + i * 32, 21, tw, K.SOFT, null, 14));

            L.title(cv, th, RX, TOP, RW, 52, t('Log'));
            cv.text(version, RX + RW - 8, TOP + 34, 20, th.dim, { font: 'label', align: 'right' });
            saveButton(cv, th);
            const next = (xr, cy) => { L.next(cv, xr - 4, cy, th.dim); return 16; };
            row(cv, th, 1, 'chip', t('CPU report'), cpu.statusText().replace(/^[^:：]*[:：]\s*/, ''), 'cpu', () => cpu.start(), next, cpu.busy());
            row(cv, th, 2, 'list', t('Log'), lines.length ? lines[lines.length - 1] : null, 'lines', () => { open = true; L.lead('back'); changed(); }, next);
            const trace = ctl.audioTrace();
            if (trace !== null) row(cv, th, 3, 'sound', t('Audio trace'), null, 'audio-trace', () => ctl.toggleAudioTrace(), (xr, cy) => { L.toggle(cv, th, xr, cy, trace, 'audio-trace'); return 72; });
        },
        close() { open = false; shown = null; }
    };
};
