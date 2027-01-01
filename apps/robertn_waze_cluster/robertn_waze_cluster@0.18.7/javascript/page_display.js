// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * page_display.js - the Display page: what shows on the cluster and on the head-up display.
 *
 * On the left the display itself, live: the cluster's dials and map, or the road with the HUD over it; over it the
 * two displays to choose from (a car with a HUD), under it big buttons, one per part of the display. On the right the
 * part's own choices. A row the controller is on is explained over the picture's lower edge.
 *
 * displayPage(o): o { ctx, b (main.js background()), look, changed, blink() (a turn signal's beat), words (main.js's
 * lists of words) } -> { draw(cv, th), scroll(dy, at), focus(key), open(which, tab) }
 */
const G = require('./kit/gauges'), K = require('./kit/look');
const { withAlpha } = require('./kit/canvas');
const { t } = require('./i18n.js');
const PANEL = require('./cluster_panel.js');
const mLogo = require('./m_logo.js');
const { HUD_SIZE_STEPS } = require('./waze_cluster_control.js');
const { arrowRect, gearRect, dataRect, drawArrow, drawData, drawGear, drawLight, HUD_W, HUD_H, ARROW, GREEN, speedRect } = require('./hud_overlay.js');

/* The left column, the right one (px of the page). */
/* The cluster's black, its ends fading into the page. */
const DARK = ['#00000000','#000000a0','#000000e8','#000000','#000000','#000000','#000000','#000000','#000000','#000000','#000000e8','#000000a0','#00000000'];
const LX = 24, LW = 952, RX = 1000, RW = 576, TOP = 40, TITLE_H = 52, ROW0 = 98, ROW = 76, GAP = 8.5, DOCK_H = 104;
/* The cluster in its own px; scaled into the picture. */
const CW = 1920, CH = 600;
/* The parts of each display: [id, icon, words]. */
const TABS = {
    cluster: [['map', 'map', 'Map'], ['card', 'turn', 'Turn card'], ['bar', 'bar', 'Info bar'], ['full', 'full', 'Fullscreen'], ['alerts', 'alert', 'Alerts']],
    hud: [['map', 'map', 'Map'], ['place', 'place', 'Position'], ['drive', 'drive', 'Driving'], ['bar', 'bar', 'Readings'], ['alerts', 'alert', 'Alerts']]
};
const FULL_ICON = { fullMedia: 'music', fullFuel: 'fuel', fullTyres: 'tyre', fullTrip: 'temp', fullPower: 'bolt' };
/* The cut-outs in the fullscreen map: [setting, icon, words]. */
const CUTS = [['fullSigns', 'limit', 'Speed limit'], ['fullEdrive', 'bolt', 'eDRIVE / READY']];
const LOGO_COLS = 4, TILE_COLS = 3, TILE_H = 74, TILE_GAP = 8;

module.exports = function displayPage(o) {
    const { ctx, b, look: L, changed, blink, words } = o, { settings } = ctx;
    const { ctl, tv, turns, car, green, greenCodes, panelKinds, panelItems, orderOf, place, hasData, READINGS, MOST, mapNow, gearNow, dataNow, dataChoices, hudOk } = b;
    const { SWITCH_NOTE, READING_NOTE, SPEED_CHOICES, SPEED_WORDS, CARD_CHOICES, CARD_WORDS, COLOUR_CHOICES, COLOUR_WORDS, HUD_ITEMS, FULL_ITEMS, EXPLAIN, gearText, fullItemOn } = words;
    let which = 'cluster';                         // the display shown
    const tab = { cluster: 'map', hud: 'map' };    // its part
    let sub = null;                                // a list of its own over the right column: 'pages', 'logo', 'cuts'
    let logoTab = null;                            // the logos' group looked at; null: the chosen logo's
    let hl = null;                                 // the target the controller is on, 'sw-...' or 'reading-...'
    const scroll = { at: 0, max: 0, y0: 0, y1: 0, rowOf: {} };

    const flip = (key) => () => settings.set(key, settings.get(key) === false ? true : !settings.get(key));
    const isOn = (key) => settings.get(key) !== false && !!settings.get(key);
    const asName = (s) => (s === s.toLocaleUpperCase() && s !== s.toLocaleLowerCase() ? s.charAt(0) + s.slice(1).toLocaleLowerCase() : s);
    const fullSpeedNow = () => (SPEED_CHOICES.indexOf(settings.get('fullSpeed')) >= 0 ? settings.get('fullSpeed') : 'kmh');
    const logoNow = () => (mLogo.isLogo(settings.get('fullLogo')) ? settings.get('fullLogo') : 'off');
    const fullOn = () => settings.get('clusterFull') === true;
    const mLook = () => settings.get('mLook') === true;
    // an M car's own too
    const widgets = () => FULL_ITEMS.map(([, key, text]) => [key, FULL_ICON[key], text]).concat(mLook() ? [['mSetup', 'drive', 'M setup']] : []);
    const hudOnNow = () => settings.get('hudOn') !== false;
    const go = (id) => { tab[which] = id; sub = null; scroll.at = 0; changed(); };
    const show = (id) => { if (which === id) return; which = id; sub = null; scroll.at = 0; changed(); };
    const real = () => { const d = car.data(); return d && !d.demo ? d : {}; };
    /* the green light alert's camera: its codes, or that there is none */
    const camera = () => {
        const f = green.found();
        if (f === false) return t('Traffic-light camera not found');
        if (!f) return null;
        const pick = greenCodes(), seenCodes = green.seen(), l = green.codesLearned();
        const s = pick === 'b' ? t('Camera codes: green 2, red 0') : pick === 'a' ? t('Camera codes: green 3')
            : l.green === null ? t('Camera codes: learning') : t('Camera codes learned: green') + ' ' + l.green + (l.red.length ? ', ' + t('red') + ' ' + l.red.join(' ') : '');
        return s + (seenCodes.length ? '  ·  ' + seenCodes.join(' ') : '');
    };
    const cardList = () => (ctl.hasPhoneCard() ? CARD_CHOICES.concat(['phone']) : CARD_CHOICES);

    /* ---- the pictures ---- */
    /* cv moved to x, y and scaled k, for hud_overlay's arrows (they draw from 0, 0). */
    const arrowAt = (cv, x, y, w, h, dir, c) => drawArrow({
        quad: (pts, col) => cv.quad(pts.map(([px, py]) => [x + px, y + py]), col),
        fillRect: (rx, ry, rw, rh, col) => cv.fillRect(x + rx, y + ry, rw, rh, col),
    }, w, h, dir, c);
    /* Our turn card as on the cluster, w wide from x, y. */
    const turnCard = (cv, x, y, w, edge) => {
        const h = w * 0.2, k = w / 420;
        cv.roundRect(x, y, w, h, h * 0.28, '#0a0d13f2');
        cv.strokeRoundRect(x, y, w, h, h * 0.28, Math.max(1, 1.5 * k), edge || '#ffffff30');
        L.icon(cv, 'turn', x + h * 0.55, y + h / 2, h * 0.62, '#ffffff');
        cv.text('300 m', x + h * 1.15, y + h * 0.66, h * 0.42, '#ffffff', { font: 'bold', literal: true });
        cv.text('14:25', x + w - h * 0.32, y + h * 0.48, h * 0.27, '#ffffff', { font: 'bold', align: 'right', literal: true });
        cv.text('12 min', x + w - h * 0.32, y + h * 0.8, h * 0.22, '#9aa4b4', { font: 'label', align: 'right', literal: true });
        return h;
    };
    /* The cluster as its settings have it, w x h from x, y; what the open part is about bright, the rest behind. */
    const clusterScene = (cv, th, x, y, w, h) => {
        const S = th.sel || th.accent, part = tab.cluster, k = Math.min(w / CW, h / CH), ox = x + (w - CW * k) / 2, oy = y + (h - CH * k) / 2;
        const X = (v) => ox + v * k, Y = (v) => oy + v * k;
        const d = real(), full = L.glide('full', fullOn() ? 1 : 0, 420), on = ctl.clusterOn() === true || ctl.clusterOn() === null;
        const mapA = L.glide('map-on', on ? 1 : 0.14, 300), lit = (id) => L.glide('lit-' + id, part === id ? 1 : 0.7, 260);
        const dark = ctl.mapColours() !== 'day' || ctl.mapColours() === null, light = L.glide('light', dark ? 0 : 1, 300);
        const mapLit = part === 'map' || part === 'full' ? 1 : 0.72;
        cv.rampRect(x - 10, y, w + 20, h, 0, DARK);
        // the map: between the dials, or under all of it
        const mw = 1000 * k, mh = h, both = (fn) => { if (light < 1) L.at(cv, 1, () => fn(false)); if (light > 0) L.at(cv, light, () => fn(true)); };
        if (full < 1) L.at(cv, mapA * mapLit * (1 - full), () => both((li) => cv.blit(L.mapLayer(cv, mw, mh, { fade: 0.2, light: li }), X(CW / 2) - mw / 2, y)));
        if (full > 0) L.at(cv, mapA * mapLit * full, () => both((li) => cv.blit(L.mapLayer(cv, w, h, { fade: 0.1, light: li }), x, y)));
        // the dials: the car's own speed, and its gear over the engine speed
        const mph = settings.get('fullSpeed') === 'mph', kmh = G.isNum(d.speed) ? d.speed / (mph ? 1.609344 : 1) : null, g = gearNow();
        const showSpeed = !fullOn() || fullSpeedNow() !== 'off';
        L.at(cv, part === 'full' || part === 'map' ? 0.95 : 0.6, () => {
            L.dial(cv, X(330), Y(296), 205 * k, showSpeed ? Math.min(1, (kmh || 0) / (mph ? 160 : 260)) : 0, S, false, !showSpeed ? '' : kmh === null ? '--' : String(Math.round(kmh)), !showSpeed ? '' : mph ? 'mph' : 'km/h');
            L.dial(cv, X(CW - 330), Y(296), 205 * k, G.isNum(d.rpm) ? Math.min(1, d.rpm / 7000) : 0, S, true, g || '--', G.isNum(d.rpm) ? Math.round(d.rpm / 10) * 10 + ' rpm' : 'rpm');
        });
        // the fullscreen map's own: its widgets on the right, oil and coolant, the logo
        if (full > 0) {
            L.at(cv, full * lit('full'), () => {
                const pages = FULL_ITEMS.filter(([, key]) => fullItemOn(settings, key));
                pages.forEach(([, key], i) => L.icon(cv, FULL_ICON[key], X(CW - 330) + (i - (pages.length - 1) / 2) * 62 * k, Y(420), 38 * k, '#ffffff'));
                if (settings.get('fullCorner') !== false) {
                    [['oil', d.oil], ['coolant', d.coolant]].forEach(([, v], i) => {
                        L.icon(cv, 'temp', X(74 + i * 130), Y(548), 34 * k, i ? '#7db8ff' : '#ffb95a');
                        cv.text(G.isNum(v) ? Math.round(v) + '°' : '--', X(100 + i * 130), Y(560), 34 * k, '#ffffff', { font: 'bold', literal: true });
                    });
                }
                const logo = logoNow(), top = ctl.turnCard() === 'top';
                if (logo !== 'off' && !top && part !== 'alerts') mLogo.drawShapes(cv, logo, X(CW / 2), Y(52), 32 * k);
            });
        }
        // BMW's roundel, while it isn't hidden
        if (ctl.hideGuidance() === false) L.at(cv, lit('map') * (1 - full), () => {
            cv.circle(X(640), Y(120), 46 * k, '#0c0f14');
            cv.arc(X(640), Y(120), 40 * k, 46 * k, 0, 360, '#d7dbe2');
            cv.arc(X(640), Y(120), 0, 26 * k, 0, 90, '#d7dbe2'); cv.arc(X(640), Y(120), 0, 26 * k, 180, 270, '#d7dbe2');
        });
        // the info bar at the bottom, the turn card where it goes
        const bar = settings.get('clusterPanel') !== false, items = bar ? panelItems(panelKinds()) : [];
        let bottom = 560;
        if (items.length) {
            const ps = PANEL.panelSize(items), pk = Math.min(1.35 * k, w * 0.5 / ps.w);
            bottom = 576 - ps.h * pk / k;
            L.at(cv, lit('bar'), () => {
                const px = X(CW / 2) - ps.w * pk / 2, py = Y(bottom);
                if (part === 'bar') G.halo(cv, px, py, ps.w * pk, ps.h * pk, ps.h * pk / 2, S, 0.3, 14);
                PANEL.drawPanel(PANEL.scaled(cv, px, py, pk), 0, 0, items);
            });
        }
        const card = ctl.turnCard(), tw = 470 * k, edge = part === 'card' ? S : null;
        L.at(cv, lit('card'), () => {
            if (card === 'top') turnCard(cv, X(CW / 2) - tw / 2, Y(26), tw, edge);
            else if (card === 'bottom') turnCard(cv, X(CW / 2) - tw / 2, Y(bottom - 14) - tw * 0.2, tw, edge);
            else if (card === 'off') {
                cv.roundRect(X(1010), Y(40), 330 * k, 92 * k, 14 * k, '#22262ef2');
                L.icon(cv, 'turn', X(1056), Y(86), 54 * k, '#ffffff');
                cv.text('300 m', X(1100), Y(102), 42 * k, '#ffffff', { font: 'bold', literal: true });
            } else if (card === 'phone') {
                cv.roundRect(X(600), Y(40), 330 * k, 150 * k, 22 * k, '#1f63e0f2');
                L.icon(cv, 'turn', X(664), Y(100), 72 * k, '#ffffff');
                cv.text('300 m', X(720), Y(116), 46 * k, '#ffffff', { font: 'bold', literal: true });
            }
        });
        // the alerts, while they are looked at
        if (part === 'alerts') {
            if (settings.get('greenLightCluster') !== false) drawLight(lampPen(cv, X(CW / 2) - 34 * k, Y(28), 1.2 * k), 56, 150, { colour: 'green', go: true });
            if (settings.get('sideView') === true && !tv.enabled()) {
                const cw = 330 * k, ch = 220 * k, cx = X(1030), cy = Y(150);
                cv.gradientRect(cx, cy, cw, ch, [[0, '#5b6f8c'], [0.42, '#2b3442'], [0.44, '#23262c'], [1, '#33373f']]);
                cv.quad([[cx + cw * 0.62, cy + ch * 0.42], [cx + cw * 0.66, cy + ch * 0.42], [cx + cw * 0.5, cy + ch], [cx + cw * 0.32, cy + ch]], '#cfd4dc');
                cv.roundRect(cx + cw * 0.16, cy + ch * 0.4, cw * 0.24, ch * 0.24, 6 * k, '#b51f2d');
                cv.strokeRoundRect(cx, cy, cw, ch, 8 * k, 2, '#ffffff55');
            }
        }
        K.ramp(cv, x, y, w, 1, K.R.pale, 0.35); K.ramp(cv, x, y + h - 1, w, 1, K.R.pale, 0.5);
    };
    /* hud_overlay's traffic light drawn at x, y, k its scale. */
    const lampPen = (cv, x, y, k) => Object.assign(PANEL.scaled(cv, x, y, k), { circle: (a, c, r, col) => cv.circle(x + a * k, y + c * k, r * k, col) });
    /* The road through the windscreen with the HUD over it, as its settings have it. */
    const hudScene = (cv, th, x, y, w, h) => {
        const S = th.sel || th.accent, part = tab.hud, k = Math.min(h / HUD_H, w / HUD_W), ox = x + (w - HUD_W * k) / 2, oy = y + (h - HUD_H * k) / 2;
        cv.blit(L.roadLayer(cv, w, h), x, y);
        const m0 = mapNow(), m = { x: L.glide('hx', m0.x), y: L.glide('hy', m0.y), w: m0.w, h: m0.h };
        const on = ctl.hudOn() === true, ours = hudOnNow(), br = (ctl.hudBrightness() || 100) / 100;
        const lit = (id) => L.glide('hlit-' + id, part === id ? 1 : 0.5, 260);
        L.at(cv, L.glide('hud-map', on ? 0.3 + 0.7 * br : 0.16) * (part === 'map' || part === 'place' ? 1 : 0.7), () => {
            const mw = m.w * k, mh = m.h * k, mx = ox + m.x * k, my = oy + m.y * k;
            cv.blit(L.mapLayer(cv, mw, mh, { zoom: 1.5 }), mx, my);
            cv.strokeRoundRect(mx, my, Math.round(mw), Math.round(mh), 4, part === 'place' ? 3 : 1, part === 'place' ? S : '#ffffff40');
        });
        const st = turns.state();
        if (ours) {
            L.at(cv, lit('drive'), () => {
                if (settings.get('hudTurn')) {
                    const [aw, ah] = ARROW.medium;
                    ['left', 'right'].forEach((side) => {
                        const r = arrowRect(m, side, aw, ah), signal = (st.left || st.right) ? st[side] && blink() : part === 'drive';
                        arrowAt(cv, ox + r.x * k, oy + r.y * k, r.w * k, r.h * k, side === 'left' ? -1 : 1, signal ? GREEN : withAlpha(GREEN, 0.25));
                    });
                }
                const g = gearRect();
                if (settings.get('hudGear') && !mLook()) drawGear(cv, gearNow() || gearText(car.data()) || 'D', { k, x: ox + g.x * k, y: oy + g.y * k });
                if (settings.get('realSpeed')) {
                    const v = real().speed, sp = G.isNum(v) ? Math.round(v / (settings.get('fullSpeed') === 'mph' ? 1.609344 : 1)) : null;
                    cv.text(sp === null ? '--' : String(sp), ox + (speedRect().x + speedRect().w) * k, oy + (speedRect().y + speedRect().h - 8) * k, 40 * k, '#f2f5f8', { font: 'bold', align: 'right', literal: true });
                }
            });
            const dr = dataChoices().length ? dataRect(m) : null;
            if (dr) L.at(cv, lit('bar'), () => drawData(cv, ox + dr.x * k, oy + dr.y * k, dr.w * k, dataNow(true), k));
            if (part === 'alerts' && settings.get('greenLightHud')) drawLight(lampPen(cv, ox + (m.x + m.w + 24) * k, oy + m.y * k, k), 44, 112, { colour: 'green', go: true });
        }
        K.ramp(cv, x, y, w, 1, K.R.pale, 0.35); K.ramp(cv, x, y + h - 1, w, 1, K.R.pale, 0.5);
    };

    /* ---- the right column ---- */
    let rowH = ROW;                                // a longer list's rows are lower, so it fits the page (fitRows)
    const fitRows = (n, B) => { rowH = Math.min(ROW, Math.floor((B - ROW0 + GAP) / n - GAP)); };
    const rowY = (i) => ROW0 + i * (rowH + GAP);
    /* A switch's row: its setting's key, icon, words, on, run, off (can't be switched), note. */
    const sw = (cv, th, i, key, icon, text, on, run, off, note, noteColor) => L.row(cv, th, RX, rowY(i), RW, rowH, { icon, name: text, off, key: 'sw-' + key, run,
        note: note ? { text: note, color: noteColor } : null, right: (xr, cy) => { L.toggle(cv, th, xr, cy, !!on, key, off); return 72; } }, i);
    const nextRow = (cv, th, i, key, icon, text, value, run, off) => L.row(cv, th, RX, rowY(i), RW, rowH, { icon, name: text, off, key: 'sw-' + key, run,
        right: (xr, cy) => {
            const c = off ? K.white(0.3) : K.SOFT;
            L.next(cv, xr - 4, cy, c);
            cv.text(value, xr - 28, cy + 8, 23, c, { font: 'bold', align: 'right' });
            return 28 + cv.textWidth(value, 23, { font: 'bold' });
        } }, i);
    const cycle = (list, now, set) => () => set(list[(list.indexOf(now) + 1) % list.length]);
    const title = (cv, th, s, toggle, back) => L.title(cv, th, RX, TOP, RW, TITLE_H, s, toggle, back);

    const clusterMap = (cv, th) => {
        const on = ctl.clusterOn() === true, other = ctl.hudOn() === true;
        title(cv, th, t('Map'), { on, key: 'sw-map', off: !ctl.canChooseShownOn() || (on && !other), run: () => ctl.showOn(on ? 'hud' : other ? 'both' : 'cluster') });
        let i = 0;
        const colours = ctl.mapColours();
        if (colours !== null) {
            L.row(cv, th, RX, rowY(i), RW, ROW, { icon: 'moon', name: t('Cluster map colours'), key: 'sw-mapColours', run: cycle(COLOUR_CHOICES, colours, (v) => ctl.setMapColours(v)),
                right: (xr, cy) => L.choice(cv, th, xr, cy, COLOUR_CHOICES.map((c) => [c, t(COLOUR_WORDS[c])]), colours, 'mapColours') }, i);
            i++;
        }
        const guide = ctl.hideGuidance();
        sw(cv, th, i++, 'guide', 'roundel', t('Hide logo on the cluster'), guide, () => ctl.toggleGuidance(), !ctl.canToggleGuidance());
        if (ctl.sameView() !== null) sw(cv, th, i++, 'sameView', 'two', ctl.sameViewText(), ctl.sameView(), () => ctl.toggleSameView(), false, ctl.sameViewDroppedText() || null);
        sw(cv, th, i, 'mLook', 'car', t('M car'), mLook(), () => settings.set('mLook', !mLook()), false);
    };
    const clusterCard = (cv, th, B) => {
        const now = ctl.turnCard(), off = now === null, list = cardList();
        title(cv, th, t('Turn card'));
        const pick = (v) => () => ctl.setTurnCard(v), noneH = 70, th2 = (B - ROW0 - noneH - 24) / 2, tw = (RW - 12) / 2;
        list.filter((v) => v !== 'none').forEach((v, i, all) => {
            const x = RX + (i % 2) * (tw + 12), y = ROW0 + Math.floor(i / 2) * (th2 + 12), wide = i === all.length - 1 && i % 2 === 0;
            const w = wide ? RW : tw;
            L.tile(cv, th, x, y, w, th2, { key: 'card-' + v, on: now === v, off, n: true, run: pick(v), draw: (tx, ty) => {
                const pw = w - 28, ph = th2 - 58, px = tx + 14, py = ty + 14;
                cv.blit(L.mapLayer(cv, pw, ph, {}), px, py);
                const cw = Math.min(pw * 0.62, 190), ch = cw * 0.2;
                if (v === 'top') turnCard(cv, px + (pw - cw) / 2, py + 8, cw, '#ffffff66');
                else if (v === 'bottom') turnCard(cv, px + (pw - cw) / 2, py + ph - ch - 8, cw, '#ffffff66');
                else if (v === 'off') { cv.roundRect(px + pw - 108, py + 10, 98, 30, 7, '#22262e'); L.icon(cv, 'turn', px + pw - 90, py + 25, 18, '#ffffff'); cv.roundRect(px + pw - 72, py + 21, 50, 7, 3, '#ffffff'); } else {
                    cv.roundRect(px + 10, py + 10, 108, 46, 9, '#1f63e0'); L.icon(cv, 'turn', px + 32, py + 33, 24, '#ffffff'); cv.roundRect(px + 54, py + 23, 52, 7, 3, '#ffffff'); cv.roundRect(px + 54, py + 37, 34, 5, 2, '#ffffffa0');
                }
                L.words(cv, v === 'off' ? 'BMW' : t(CARD_WORDS[v]), tx + w / 2, ty + th2 - 16, 23, w - 24, th.text, { font: 'bold', align: 'center' });
            } }, i);
        });
        L.tile(cv, th, RX, B - noneH, RW, noneH, { key: 'card-none', on: now === 'none', off, n: true, run: pick('none'),
            draw: (tx, ty) => cv.text(t(CARD_WORDS.none), tx + RW / 2, ty + noneH / 2 + 8, 23, th.text, { font: 'bold', align: 'center' }) }, 4);
    };
    const cardNote = () => (ctl.renderStatus && ctl.turnCard() === null ? t('Update Waze on cluster') : ctl.turnCardHint() || null);

    const READING_ICON = { power: 'bolt', kw: 'bolt', soc: 'bolt', ev: 'bolt', oil: 'temp', coolant: 'temp', gearbox: 'temp', boost: 'drive', rpm: 'drive', torque: 'drive', speed: 'drive', tyres: 'tyre',
        fuel: 'fuel', clock: 'clock', drive: 'clock', gear: 'gear', turbo: 'clock' };
    /* A reading's value now, as [words, unit]. */
    const valueOf = (k) => {
        if (which === 'hud') { const it = dataNow(true, [k])[0]; return it && it.text !== '' ? it.text + (k === 'kw' ? ' kW' : '') : '--'; }
        const it = panelItems([k])[0];
        if (!it) return '--';
        if (it.kind === 'power') return G.isNum(it.kw) ? it.kw + ' kW' : '--';
        if (it.kind === 'gauge') return it.text === '--' ? '--' : it.text + (it.unit === 'rpm' ? '' : ' ' + it.unit);
        if (it.kind === 'tyres') { const v = Object.keys(it.bar).map((w) => it.bar[w]).filter(G.isNum); return v.length ? Math.min(...v).toFixed(1) + ' bar' : '--'; }
        return it.text || '--';
    };
    const readings = (cv, th, B) => {
        const cl = which === 'cluster', key = cl ? 'clusterPanel' : 'hudReadings', on = settings.get(key) !== false, gone = !cl && !hudOnNow();
        const off = !on || gone;
        title(cv, th, cl ? t('Info bar') : t('Readings'), { on, key: 'sw-' + key, off: gone, run: () => settings.set(key, !on) });
        const list = READINGS[which](), order = orderOf(which), most = MOST[which], y1 = B - ROW - 12, room = y1 - ROW0;
        const w = (RW - (TILE_COLS - 1) * TILE_GAP) / TILE_COLS, rows = Math.ceil(list.length / TILE_COLS);
        scroll.max = Math.max(0, rows * (TILE_H + TILE_GAP) - TILE_GAP - room);
        scroll.at = Math.min(scroll.at, scroll.max);
        scroll.y0 = ROW0; scroll.y1 = y1; scroll.rowOf = {};
        const top = ROW0 - L.glide('scroll', scroll.at, 200);
        if (scroll.max) cv.clip(RX - 6, ROW0 - 6, RW + 12, Math.round(room + 12));
        list.forEach(([k, , text], i) => {
            const x = RX + (i % TILE_COLS) * (w + TILE_GAP), row = Math.floor(i / TILE_COLS), y = top + row * (TILE_H + TILE_GAP), n = order.indexOf(k) + 1, none = hasData(which, k) === false;
            scroll.rowOf['reading-' + k] = row;
            // out of sight: a target of no height, for the controller to go on to
            const t0 = Math.min(Math.max(y, ROW0), y1), t1 = Math.max(Math.min(y + TILE_H, y1), t0);
            // a fifth takes the last one's place
            const run = off ? null : () => { place(which, !n && order.length >= most ? most - 1 : -1, k); changed(); };
            if (y + TILE_H > ROW0 - 6 && y < y1 + 6) {
                L.tile(cv, th, x, y, w, TILE_H, { key: 'reading-' + k, on: !!n, n, off: off || (none && !n), own: true, draw: (tx, ty) => {
                    const v = none ? '--' : valueOf(k);
                    L.icon(cv, READING_ICON[k] || 'drive', tx + 26, ty + 25, 24, withAlpha('#ffffff', 0.8));
                    L.words(cv, v, tx + 46, ty + 34, 26, w - 44 - (n ? 40 : 12), v === '--' ? th.dim : '#ffffff', { font: 'bold', literal: true }, 14);
                    L.words(cv, asName(t(text)), tx + 14, ty + 62, 19, w - 24, n ? '#ffffff' : K.SOFT, null, 14);
                } }, row);
            }
            L.target(cv, x, t0, w, t1 - t0, run, 'reading-' + k);
        });
        if (scroll.max) {
            cv.noclip();
            const bh = Math.max(30, room * room / (room + scroll.max)), by = ROW0 + (room - bh) * scroll.at / scroll.max;
            cv.roundRect(RX + RW + 6, ROW0, 4, room, 2, '#ffffff14');
            cv.roundRect(RX + RW + 6, by, 4, bh, 2, '#ffffff70');
            cv.scroll = { y: ROW0, bar: { x: RX + RW + 2, y: ROW0, w: 12, h: room }, knob: false };
        }
        const ak = cl ? 'clusterAuto' : 'hudAuto', auto = settings.get(ak) === true;
        L.row(cv, th, RX, B - ROW, RW, ROW, { icon: 'star', name: t('Pick for me'), off, key: 'sw-' + ak, run: () => settings.set(ak, !auto), note: { text: t('Revs, a cold engine, eDrive: their readings') },
            right: (xr, cy) => { L.toggle(cv, th, xr, cy, auto, ak, off); return 72; } }, 4);
    };

    const full = (cv, th, B) => {
        fitRows(6, B);
        const on = fullOn(), off = !on;
        // its first time on: every widget on (once, mark _fullInit)
        title(cv, th, t('Fullscreen map'), { on, key: 'sw-clusterFull', run: () => {
            settings.set('clusterFull', !on);
            if (!on && !settings.get('_fullInit')) { FULL_ITEMS.forEach(([, key]) => settings.set(key, true)); settings.set('_fullInit', 1); }
        } });
        const all = widgets(), n = all.filter(([key]) => fullItemOn(settings, key)).length, speed = fullSpeedNow(), logo = logoNow();
        nextRow(cv, th, 0, 'pages', 'list', t('Widgets'), n + ' / ' + all.length, () => { sub = 'pages'; L.lead('sw-' + all[0][0]); changed(); }, off);
        L.row(cv, th, RX, rowY(1), RW, rowH, { icon: 'drive', name: t('Speed'), off, key: 'sw-fullSpeed', run: cycle(SPEED_CHOICES, speed, (v) => settings.set('fullSpeed', v)),
            right: (xr, cy) => L.choice(cv, th, xr, cy, SPEED_CHOICES.map((c) => [c, t(SPEED_WORDS[c])]), speed, 'fullSpeed', off) }, 1);
        sw(cv, th, 2, 'fullCorner', 'temp', t('Oil and coolant'), settings.get('fullCorner') !== false, () => settings.set('fullCorner', settings.get('fullCorner') === false), off);
        const trip = settings.get('fullAverage') === 'trip';
        L.row(cv, th, RX, rowY(5), RW, rowH, { icon: 'fuel', name: t('Average'), off, key: 'sw-fullAverage', run: () => settings.set('fullAverage', trip ? 'car' : 'trip'),
            right: (xr, cy) => L.choice(cv, th, xr, cy, [['car', t('Car')], ['trip', t('Trip')]], trip ? 'trip' : 'car', 'fullAverage', off) }, 5);
        nextRow(cv, th, 3, 'fullLogo', 'logo', t('Logo'), mLogo.WORDS[logo], () => { sub = 'logo'; logoTab = null; L.lead('logo-' + logo); changed(); }, off);
        // an M car's cluster has no eDRIVE: its speed limit's alone
        if (mLook()) sw(cv, th, 4, 'fullSigns', 'size', t('Speed limit cut-out'), fullItemOn(settings, 'fullSigns'), flip('fullSigns'), off);
        else nextRow(cv, th, 4, 'cuts', 'size', t('Cut-outs'), CUTS.filter(([key]) => fullItemOn(settings, key)).length + ' / ' + CUTS.length, () => { sub = 'cuts'; L.lead('sw-' + CUTS[0][0]); changed(); }, off);
    };
    const back = () => { L.lead(sub === 'logo' ? 'sw-fullLogo' : 'sw-' + sub); sub = null; changed(); };
    const fullPages = (cv, th, B) => {
        fitRows(widgets().length, B);
        title(cv, th, t('Widgets'), null, back);
        widgets().forEach(([key, icon, text], i) => sw(cv, th, i, key, icon, t(text), fullItemOn(settings, key), flip(key), false));
    };
    const cutouts = (cv, th) => {
        title(cv, th, t('Cut-outs'), null, back);
        CUTS.forEach(([key, icon, text], i) => sw(cv, th, i, key, icon, t(text), fullItemOn(settings, key), flip(key), false));
    };
    const logos = (cv, th, B) => {
        const now = logoNow(), groups = mLogo.GROUPS, gap = 7, y0 = ROW0 + 60, S = th.sel || th.accent;
        const at = logoTab !== null ? logoTab : Math.max(0, groups.findIndex((g) => g[1].some(([id]) => id === now)));
        title(cv, th, t('Logo'), null, back);
        L.sides(cv, th, RX, ROW0, RW, 48, groups.map(([name], i) => [i, name]), at, (i) => { logoTab = i; changed(); }, 'logos');
        const rows = Math.ceil((Math.max(...groups.map((g) => g[1].length)) + 1) / LOGO_COLS), w = (RW - (LOGO_COLS - 1) * gap) / LOGO_COLS, h = (B - y0 + gap) / rows - gap;
        [['off']].concat(groups[at][1]).forEach(([id], i) => {
            const x = RX + (i % LOGO_COLS) * (w + gap), y = y0 + Math.floor(i / LOGO_COLS) * (h + gap), on = id === now;
            if (on) K.blade(cv, x, y, w, h, 1, 0); else K.tile(cv, x, y, w, h);
            if (id === 'off') cv.text(t('Off'), x + w / 2, y + h / 2 + 8, 23, '#ffffff', { font: 'bold', align: 'center' });
            else mLogo.drawShapes(cv, id, x + w / 2, y + h / 2, 17, w - 16);
            L.target(cv, x, y, w, h, () => settings.set('fullLogo', id), 'logo-' + id);
        });
    };
    const clusterAlerts = (cv, th) => {
        title(cv, th, t('Alerts'));
        sw(cv, th, 0, 'greenLightCluster', 'alert', t('Green light alert'), settings.get('greenLightCluster') !== false, flip('greenLightCluster'), false, camera());
        const ready = ctl.sideReady(), tvOn = tv.enabled();
        sw(cv, th, 1, 'sideView', 'camera', t('Side view'), settings.get('sideView') === true && !tvOn, () => { settings.set('sideViewNone', false); flip('sideView')(); }, tvOn || !ready,
            !ready ? t('Update Waze on cluster') : tvOn ? t('Off while Turn View is on') : settings.get('sideViewNone') === true ? t('No side camera given') : null);
        sw(cv, th, 2, 'fullCalls', 'phone', t('Keep map during calls'), settings.get('fullCalls') === true, () => settings.set('fullCalls', settings.get('fullCalls') !== true), !fullOn());
    };

    /* a HUD switch, by its setting */
    const hudSw = (cv, th, i, key, icon) => {
        const text = HUD_ITEMS.find(([k]) => k === key)[1];
        sw(cv, th, i, key, icon, t(text), isOn(key), flip(key), key !== 'hudOn' && !hudOnNow(), key === 'greenLightHud' ? camera() : null);
    };
    const hudMap = (cv, th) => {
        const on = ctl.hudOn() === true, other = ctl.clusterOn() === true;
        title(cv, th, t('Map'), { on, key: 'sw-hudMap', off: !ctl.canChooseShownOn() || (on && !other), run: () => ctl.showOn(on ? 'cluster' : other ? 'both' : 'hud') });
        hudSw(cv, th, 0, 'hudNight', 'moon');
        sw(cv, th, 1, 'hudKeep', 'two', t("Keep HUD map over BMW's pop-ups"), ctl.hudKeepShown() === true, () => ctl.toggleHudKeep(), !hudOnNow() || !ctl.canKeepHud());
    };
    const hudPlace = (cv, th, B) => {
        title(cv, th, t('Position'));
        const step = ctl.hudSizeStep(), w = ctl.hudWidth(), can = ctl.canChangeHudSize(), br = ctl.hudBrightness();
        L.row(cv, th, RX, rowY(0), RW, ROW, { icon: 'size', name: t('Size'), right: (xr, cy) => L.stepper(cv, th, xr, cy, w == null ? '--' : w === 0 ? t('Standard') : t('{0} %', w),
            can && step > 0 ? () => ctl.setHudSizeStep(step - 1) : null, can && step !== null && step < HUD_SIZE_STEPS ? () => ctl.setHudSizeStep(step + 1) : null, 'size', 110) }, 0);
        L.row(cv, th, RX, rowY(1), RW, ROW, { icon: 'sun', name: t('Brightness'), right: (xr, cy) => L.stepper(cv, th, xr, cy, br == null ? '--' : t('{0} %', br),
            ctl.canChangeHudBrightness(-1) ? () => ctl.stepHudBrightness(-1) : null, ctl.canChangeHudBrightness(1) ? () => ctl.stepHudBrightness(1) : null, 'bright', 110) }, 1);
        L.come(cv, 2, (dy) => {
            const y = rowY(2) + dy, h = B - rowY(2), bw = 92, bh = (h - 44) / 3, cx = RX + RW - 24 - bw * 1.5 - 10, y0 = y + 12;
            L.panel(cv, RX, y, RW, h);
            const move = (dir, c, r) => L.button(cv, th, cx - bw / 2 + c * (bw + 10), y0 + r * (bh + 10), bw, bh, dir, () => ctl.moveHud(dir), { glyph: dir, busy: !ctl.canMoveHud(dir), key: 'move-' + dir });
            move('up', 0, 0);
            move('left', -1, 1);
            L.button(cv, th, cx - bw / 2, y0 + bh + 10, bw, bh, 'o', () => ctl.centreHud(), { glyph: 'centre', busy: !ctl.canCentreHud(), key: 'centre' });
            move('right', 1, 1);
            move('down', 0, 2);
            L.icon(cv, 'place', RX + 38, y + h / 2 - 34, 26, '#ffffff');
            L.wrap(cv, ctl.hudPositionText().replace(/^[^:：]*[:：]\s*/, ''), 21, 200).slice(0, 3).forEach((s, i) => cv.text(s, RX + 16, y + h / 2 + 22 + i * 26, 21, K.SOFT, { font: 'label' }));
        });
    };
    const hudDrive = (cv, th) => {
        title(cv, th, t('Driving'));
        [['hudOn', 'full'], ['hudTurn', 'turn'], ['hudGear', 'gear'], ['realSpeed', 'drive']].filter(([key]) => key !== 'hudGear' || !mLook()).forEach(([key, icon], i) => hudSw(cv, th, i, key, icon));
    };
    const hudAlerts = (cv, th) => {
        title(cv, th, t('Alerts'));
        [['greenLightHud', 'alert'], ['hudWarn', 'warn'], ['hudSong', 'music']].forEach(([key, icon], i) => hudSw(cv, th, i, key, icon));
    };
    const PARTS = { cluster: { map: clusterMap, card: clusterCard, bar: readings, full, alerts: clusterAlerts }, hud: { map: hudMap, place: hudPlace, drive: hudDrive, bar: readings, alerts: hudAlerts } };

    /* What the row or tile the controller is on does, or what the open part has to say; null: nothing. */
    const said = () => {
        const part = tab[which];
        if (hl && /^reading-/.test(hl)) {
            const k = hl.slice(8), note = which === 'hud' && k === 'power' ? 'hudPower' : k === 'gear' && mLook() ? 'gearM' : k;
            return hasData(which, k) === false ? t('Not sent by this car') : t(READING_NOTE[note] || '');
        }
        if (hl && /^card-/.test(hl)) return t(EXPLAIN['turnCard:' + hl.slice(5)] || '');
        if (hl && /^sw-/.test(hl)) {
            const key = hl.slice(3), v = key === 'mapColours' ? ctl.mapColours() : null;
            return t(EXPLAIN[key + ':' + v] || EXPLAIN[key] || SWITCH_NOTE[key] || '');
        }
        return which === 'cluster' && part === 'card' ? cardNote() : null;
    };

    return {
        draw(cv, th) {
            const hud = hudOk(), B = G.pageBottom(cv);
            if (!hud) which = 'cluster';
            const part = tab[which];
            if (part !== 'full') sub = null;
            L.enter(which + '/' + part + '/' + (sub || ''));
            const y0 = hud ? ROW0 : TOP, h = B - DOCK_H - 12 - y0;
            if (hud) {
                L.sides(cv, th, LX, TOP, 400, 46, [['cluster', t('Cluster')], ['hud', t('Head-up display')]], which, show, 'display');
                const s = which === 'cluster' ? ctl.mapText() : ctl.hudText();
                L.words(cv, s, LX + LW - 10, TOP + 31, 21, LW - 440, K.SOFT, { align: 'right' });
            }
            (which === 'cluster' ? clusterScene : hudScene)(cv, th, LX, y0, LW, h);
            const s = said();
            if (s) {
                const lines = L.wrap(cv, s, 23, LW - 56).slice(0, 3), sh = lines.length * 28 + 20;
                cv.fillRect(LX, y0 + h - sh, LW, sh, '#0a0d13f0'); K.ramp(cv, LX, y0 + h - sh, LW, 2, K.R.redLine, 0.7);
                lines.forEach((l, i) => cv.text(l, LX + 30, y0 + h - sh + 32 + i * 28, 23, '#ffffff', { font: 'label' }));
            }
            L.dock(cv, th, LX, B - DOCK_H, LW, DOCK_H, TABS[which].map(([id, icon, text]) => [id, icon, t(text)]), part, go, which);
            if (part !== 'bar') scroll.max = 0;
            rowH = ROW;
            if (sub === 'pages') fullPages(cv, th, B);
            else if (sub === 'logo') logos(cv, th, B);
            else if (sub === 'cuts' && !mLook()) cutouts(cv, th);
            else PARTS[which][part](cv, th, B);
        },
        /* A finger dragged: the readings scroll. */
        scroll(dy, at) {
            if (!scroll.max || (at && at.x < RX)) return false;
            const was = scroll.at;
            scroll.at = Math.max(0, Math.min(scroll.max, was + dy));
            if (scroll.at !== was) changed();
            return scroll.at !== was;
        },
        /* The controller is on target key (null: on none): explained, and in sight. */
        focus(key) {
            const next = key && /^(sw|reading|card)-/.test(key) ? key : null;
            if (next !== hl) { hl = next; changed(); }
            const row = scroll.rowOf[key];
            if (!scroll.max || row === undefined) return;
            const was = scroll.at, y = row * (TILE_H + TILE_GAP), room = scroll.y1 - scroll.y0;
            if (y < was) scroll.at = y;
            else if (y + TILE_H > was + room) scroll.at = Math.min(scroll.max, y + TILE_H - room);
            if (scroll.at !== was) changed();
        },
        open(display, id) { which = display; tab[display] = id; sub = null; scroll.at = 0; },
    };
};
