// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/**
 * waze_cluster_control - the app's client of the two native waze-on-cluster
 * sockets. No OAP runtime: the app opens both while one of its pages is
 * visible, closes them when it is hidden, and renders the status texts and
 * the can*() flags.
 *
 * LineSocket holds the connection: a Unix stream socket, newline-delimited
 * JSON, one object per line, with retry while open. One drives the render
 * control socket, one the root patch daemon.
 *
 *   Render control socket (RENDER_PATH)
 *     app  -> tool  {"cmd":"guide","hide":0|1}  BMW's turn box hidden while the map shows, or not
 *                   {"cmd":"cluster"|"hud","on":"0"|"1"}, {"cmd":"hud","hud_width_pct"|"hud_x","hud_y"|"hud_keep_shown"}
 *                    the map's settings (patchd saves them)
 *     tool -> app   {"ev":"status","state":"idle"|"starting"|"showing"|"frozen"|"error"|"unsupported",
 *                    "target","page","reason","hide_bmw_guidance","guide_disabled","cluster","hud",
 *                    "hud_state","hud_width_pct","hud_x","hud_y","hud_keep_shown"}
 *                   (hud_keep_shown 0|1, absent from a tool before it)
 *                   (unsupported: the head unit refuses the tool, which stays idle)
 *                   (idle's reason: why a live stream shows no map; hide_bmw_guidance 0|1,
 *                    absent from a tool before the switch; guide_disabled 1: the cluster
 *                    renderer keeps BMW's turn box shown whatever the switch)
 *                   (bmw_route 1: only while BMW's own route guides and the map is off
 *                    on the cluster and the HUD for it)
 *                   (turn_card_blocked "off"|"assisted_driving_view": only while the
 *                    turn card is on, its map shows on the cluster, the navigation guides and the cluster's
 *                    Central display area setting keeps its manoeuvres away)
 *                   {"ev":"log"}, {"ev":"slots"}   ignored here
 *
 *   Patch daemon socket (PATCH_PATH; root helper, group tm_oap_app)
 *     app    -> daemon  {"cmd":"status"}
 *                       {"cmd":"apply","panel":"high","mode":"avb"}
 *                       {"cmd":"revert"}
 *                       {"cmd":"aa-apply"} | {"cmd":"aa-revert"}
 *                       {"cmd":"aa-density","value":n} | {"cmd":"aa-card","value":"shown"|"hidden"}
 *                       {"cmd":"cp-zoom","value":100|125|150}
 *                       {"cmd":"carplay-view","colours":"auto"|"day"|"night"} (applied at once) |
 *                       {"cmd":"carplay-view","same_view":0|1} (from the phone's next connection)
 *                       {"cmd":"reboot"}  activate a deferred change, CarPlay's or
 *                        Android Auto's, with a normal head-unit restart
 *     daemon -> app     {"ev":"status","state":"original"|"patched"|"unknown"|
 *                        "busy"|"error","panel":"high"|"mid"|null,"mode","res","safe",
 *                        "carplay","reason","pending","conflict","recovered","busy","restart","aa","wifi"}
 *                       res "WxH" and safe "WxH+X+Y": the advertised size and
 *                       its safe area, safe null while it is the default the
 *                       daemon plans for that build (a daemon before the safe
 *                       area omits safe)
 *                       carplay "deferred": the patch is written but takes effect
 *                       only at the next head-unit start (a restart is needed)
 *                       pending "apply" | "revert": which change waits for it
 *                       conflict: why the install left carplay as it was
 *                       recovered: boot recovery removed the patch (after that
 *                        many failed head-unit starts); also in aa
 *                       aa: Android Auto's patch, {"state":"original"|"patched"|
 *                        "unknown"|"absent"|"busy"|"error","reason","conflict",
 *                        "recovered","recoveredWhy" ("crash": removed after the
 *                        patched aapd crashed; else after failed head-unit starts),
 *                        "pending","aapd","dpi","diskCard","runDpi","runCard","density",
 *                        "card","densities":[min,max,step],"changeAt","error"}
 *                        (dpi and diskCard on disk; runDpi and runCard what runs
 *                        while a change is pending; changeAt: when a density or
 *                        card change is taken again; error: the last change failed)
 *                       busy: "carplay" | "aa" | "restart" while an operation runs
 *                       restart: {"state":"idle"|"restarting"|"failed","code",
 *                        "possibleAt"} (code refused | stayed | error; possibleAt:
 *                        when the restart limit takes a request again)
 *                       wifi: {"band":"5"|"2.4","iface","freq"} while CarPlay runs
 *                        over Wi-Fi and its band is known, else null (absent from
 *                        a daemon before it)
 *                       {"ev":"reboot-reply","ok":true|false,"reason"}
 *                       {"ev":"carplay-view-reply","ok":true|false,"carplay_view","reason"}
 *                       status's carplay_view: {"colours","same_view","dropped","supported","panels_info"} and
 *                        layouts_pending: true while a map layout waits for the phone's next connection
 *                       {"ev":"refused","cmd","reason"}  a command not taken
 *                       {"ev":"capture","capture":{"state","error"}}
 *                       {"ev":"log"}  ignored here
 *
 *   Pending markers (PENDING_PATH for CarPlay, AA_PENDING_PATH for Android
 *     Auto; world-readable JSON {"action":"apply"|"revert","boot"}) written with
 *     the change, so a patch the install wrote is shown before the next
 *     head-unit start starts the daemon. One with an earlier boot's id is
 *     done; one without a boot id (an older patchd's) counts.
 *
 * The render runs from boot and maps the map into the native central-map slot
 * whenever the CarPlay stream flows, and takes it down when the stream stops,
 * whether or not this app is open; its status says which. CarPlay's Patch button applies
 * the one patch configuration (high panel, the resolution SIZE the render
 * displays with the daemon's default safe area, the stock media-bus sink), and
 * Remove patch reverts it, which is what turns the map off. Installing the tool
 * writes the same patch, which takes effect at the next head-unit start. The
 * patch daemon is a new root service that may not be running until then, so
 * an unreachable patch socket is reported, not an error, and retried like the
 * render socket.
 */
'use strict';

const EventEmitter = require('events');
const fs = require('fs');
const net = require('net');
const { t } = require('./i18n.js');

const RENDER_PATH = '/dev/shm/waze-on-cluster/ctl.sock';
/* waze-on-cluster's second copy, Side view's camera (waze-on-cluster-side.conf): its map turned on while a side shows */
const SIDE_PATH = '/dev/shm/waze-on-cluster-side/ctl.sock';
/* Side view on: the camera waits at most this long for the map to give its video buffer back (showSide) */
const SIDE_WAIT_MS = 1500;
const PATCH_PATH = '/dev/shm/waze-on-cluster/patch.sock';
const PENDING_PATH = '/dev/shm/waze-on-cluster/activation-pending';
const AA_PENDING_PATH = '/dev/shm/waze-on-cluster/aa-pending';
const BOOT_ID_PATH = '/proc/sys/kernel/random/boot_id';
const RETRY_MS = 1000;
/* One Zoom in or Zoom out press, in dpi: the densities' own step. */
const ZOOM_STEP = 10;
/* Why a restart failed, by patchd's code (English keys of src/i18n.js). */
const RESTART_FAILED = { refused: 'not accepted', stayed: 'the head unit stayed on', error: 'command failed' };

/* The native central-map slot's size, which the patch advertises to the phone. */
const SIZE = '1088x480';
/* The IC_HIGH sizes of CarPlay's map zooms (patchd's zooms), and those of earlier releases until the next plan: each is ours. */
const ZOOM_SIZES = ['1088x480', '1452x640', '1920x848', '1360x600', '1632x720'];
/* The HUD map's size: HUD_STEP_PCT steps from HUD_MIN_PCT to HUD_MAX_PCT (85 %, the widest the HUD shows
 * whole), HUD_SIZE_STEPS of them. Standard (0) counts as HUD_STANDARD_PCT, about what the fitted box is. */
const HUD_MIN_PCT = 30, HUD_MAX_PCT = 85, HUD_STEP_PCT = 5, HUD_STANDARD_PCT = 57;
const HUD_SIZE_STEPS = (HUD_MAX_PCT - HUD_MIN_PCT) / HUD_STEP_PCT;
/* Where the map can show, the choices in their order on the page. */
const SHOWN_ON = ['cluster', 'hud', 'both', 'off'];
/* The HUD map moved from its centre, HUD_MOVE_PX a press, within +-HUD_MOVE_MAX; the render holds it inside the
 * HUD and reports the offset as far as it went. An asked size or place shows until the render's status has it,
 * HUD_ASKED_MS has passed, the render reconnects or patchd fails to save the size; then the render's own. */
const AWAY_MS = 20000;
const HUD_MOVE_PX = 10, HUD_MOVE_MAX = 400, HUD_ASKED_MS = 300;
/* The HUD map's brightness, % (the map alone; BMW's HUD content keeps its own): HUD_BRIGHT_STEP a press,
 * HUD_BRIGHT_MIN to 100. A waze-on-cluster before it reports none. */
const HUD_BRIGHT_MIN = 10, HUD_BRIGHT_STEP = 10;
/* At night (nightDim(true)) the map shows HUD_NIGHT_DROP points darker than the brightness chosen (80 % -> 50 %), in
 * the render only: the chosen one stays what patchd saves and what the page shows. */
const HUD_NIGHT_DROP = 30;
const MOVES = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/* One newline-delimited-JSON stream socket, reconnecting while open.
 * link: 'down' | 'up' | 'absent' (ENOENT) | 'refused' (ECONNREFUSED) | 'failed'.
 * Emits 'connect' and 'close'; each parsed object goes to onMessage(msg). */
class LineSocket extends EventEmitter {
    constructor(options) {
        super();
        const o = options || {};
        this.path = o.path;
        this.retryMs = o.retryMs || RETRY_MS;
        this._log = o.log || { info() {}, warn() {} };
        this._onMessage = o.onMessage || function () {};
        this.link = 'down';
        this.linkCode = null;
        this._open = false;
        this._socket = null;
        this._buf = '';
        this._retryTimer = null;
        this._waiters = [];
    }

    open() {
        if (!this._open) {
            this._open = true;
            this._connect();
        }
    }

    close() {
        this._open = false;
        clearTimeout(this._retryTimer);
        this._retryTimer = null;
        if (this._socket) {
            /* forgotten here, so its late events cannot touch a new connection */
            this._socket.end();
            this._socket = null;
        }
        this.link = 'down';
        this._failWaiters();
    }

    connected() {
        return this.link === 'up';
    }

    send(obj) {
        if (this._socket && this.link === 'up') {
            this._socket.write(JSON.stringify(obj) + '\n');
        }
    }

    /* One request over this open connection: resolves to the first message
     * done(msg) accepts, or null on timeout or close. */
    request(obj, done, ms) {
        if (!this.connected()) {
            return Promise.resolve(null);
        }
        return new Promise((resolve) => {
            const w = { done, resolve, timer: null };
            w.timer = setTimeout(() => {
                const i = this._waiters.indexOf(w);
                if (i >= 0) {
                    this._waiters.splice(i, 1);
                    resolve(null);
                }
            }, ms);
            this._waiters.push(w);
            this.send(obj);
        });
    }

    _failWaiters() {
        const list = this._waiters;
        this._waiters = [];
        list.forEach((w) => {
            clearTimeout(w.timer);
            w.resolve(null);
        });
    }

    _connect() {
        if (!this._open || this._socket) {
            return;
        }
        const socket = net.connect(this.path);
        this._socket = socket;
        this._buf = '';
        socket.setEncoding('utf8');
        socket.on('connect', () => {
            if (this._socket === socket) {
                this._log.info(`connected to ${this.path}`);
                this.link = 'up';
                this.linkCode = null;
                this.emit('connect');
            }
        });
        socket.on('data', (chunk) => {
            if (this._socket === socket) {
                this._onData(chunk);
            }
        });
        socket.on('error', (err) => {
            if (this._socket !== socket) {
                return;
            }
            const code = (err && err.code) || 'ERROR';
            this.link = code === 'ENOENT' ? 'absent' : code === 'ECONNREFUSED' ? 'refused' : 'failed';
            // said once, not at each try while the tool is not there
            if (this.linkCode !== code) this._log.warn(`${this.path}: ${code}`);
            this.linkCode = code;
        });
        socket.on('close', () => {
            if (this._socket !== socket) {
                return;
            }
            this._socket = null;
            if (this.link === 'up') {
                this._log.info(`${this.path}: connection closed`);
                this.link = 'refused';
            }
            this._failWaiters();
            this.emit('close');
            this._retryTimer = setTimeout(() => {
                this._retryTimer = null;
                this._connect();
            }, this.retryMs);
        });
    }

    _onData(chunk) {
        this._buf += chunk;
        let nl;
        while ((nl = this._buf.indexOf('\n')) >= 0) {
            const line = this._buf.slice(0, nl).trim();
            this._buf = this._buf.slice(nl + 1);
            if (!line) {
                continue;
            }
            let msg = null;
            try {
                msg = JSON.parse(line);
            } catch (e) {
                this._log.warn(`bad line from ${this.path}: ${line.slice(0, 80)}`);
            }
            if (msg) {
                for (let i = 0; i < this._waiters.length; i += 1) {
                    if (this._waiters[i].done(msg)) {
                        const w = this._waiters.splice(i, 1)[0];
                        clearTimeout(w.timer);
                        w.resolve(msg);
                        break;
                    }
                }
                this._onMessage(msg, line);
            }
        }
    }
}

/* patchd 0.8.0's Android Auto status for a command it turned away: busy or
 * an error, with the refusal's reason. */
function olderAaRefusal(msg) {
    const aa = msg.aa;
    return !!aa && (aa.state === 'busy' || aa.state === 'error') &&
        /^(changed moments ago|another operation|a restart is in progress|patchd is stopping|density must|card must)/.test(aa.reason || '');
}

/* A head unit that refuses every part of the tool (patchd's head-unit
 * conflict): not supported whatever is on disk, and no Patch button. */
function headUnitRefused(conflict) {
    return /^not supported on this car \(head unit:/.test(conflict || '');
}

/* A head unit whose software is older than the cluster map: its CarPlay or
 * Android Auto has no cluster display, or it has no vsomeip 3. */
function tooOld(conflict) {
    return /^not patchable: .*codingToInternal string not found/.test(conflict || '') || /head unit: software without vsomeip 3/.test(conflict || '');
}

/* Older tools signal a native map only through the patch conflict. */
function builtIn(ps) {
    return !!(ps && (ps.built_in || /^built in on this cluster/.test(ps.conflict || '')));
}

/* A conflict no Patch can get past: a head unit that refuses our parts or
 * has no Android Auto, a cluster coding the patch is not made for (or one
 * that streams the map itself, built in), a build whose edit sites the
 * patcher cannot find or verify. It is shown whatever the section's state,
 * and Patch is not offered. */
function unsupported(conflict) {
    return headUnitRefused(conflict) || /^(no Android Auto|not supported on this cluster|built in on this cluster|not patchable)/.test(conflict || '') ||
        /no cluster display is coded/.test(conflict || '');
}

/* A conflict of the patch in memory that Patch plans again past (patchd
 * aaRetryable): a plan the patcher no longer reads as patched, or one the
 * library refused for the running process. */
function retryable(conflict) {
    return /^(not applied in memory|in-memory plan unusable)/.test(conflict || '');
}

/* A patch state the conflict keeps from being applied, in the words both
 * sections use; product names the section ('CarPlay', 'Android Auto').
 * patchd's reason itself goes to its log, never on screen. */
function conflictText(conflict, product) {
    return headUnitRefused(conflict) || /^no Android Auto/.test(conflict) ? t('Not supported on this head unit')
        : /no cluster display is coded/.test(conflict) ? t('Not supported — no cluster display')
        : /^not supported on this cluster/.test(conflict) ? t('Not supported — this cluster')
        : /^built in on this cluster/.test(conflict) ? t('Built in')
        : /^not patchable/.test(conflict) ? (product === 'CarPlay' ? t('Not supported — this CarPlay version') : t('Not supported — this Android Auto version'))
        : /unreadable/.test(conflict) ? t('Unavailable')
        : retryable(conflict) ? t('Failed — press Patch to try again')
        : t('Changed by another tool');
}

/* A change that failed: the conflict that refused it in the words both
 * sections use, else that it failed, and Patch where the section offers it. */
function failedText(st, product, canPatch) {
    const why = st.error || st.reason;
    if (st.conflict && why && why.indexOf(st.conflict) >= 0) {
        return conflictText(st.conflict, product);
    }
    if (why && /^(not supported|not patchable|built in)/.test(why)) {
        return conflictText(why, product);
    }
    return canPatch ? t('Failed — press Patch to try again') : t('Failed');
}

/* Where a render status shows the map: 'cluster', 'hud', 'both', 'off'
 * (neither), or null while it has not said. */
function shownOnOf(rs) {
    const said = (v) => v === 0 || v === 1;
    if (!said(rs.cluster) || !said(rs.hud)) {
        return null;
    }
    const cluster = rs.cluster === 1, hud = rs.hud === 1;
    return cluster && hud ? 'both' : cluster ? 'cluster' : hud ? 'hud' : 'off';
}

/* After a zoom or turn-card value that waits for the next head-unit start. */
/* After a CarPlay setting that waits for the phone's next connection. */
function fromNextConnection(waits) {
    return waits ? ` ${t('(from next connection)')}` : '';
}

/* The colours of CarPlay's cluster map (Auto, Light, Dark), the choices in their order on the page. */
const MAP_COLOURS = ['auto', 'day', 'night'];
/* The turn cards: 'phone' only while CarPlay can show its full page (the map app's own card). */
const TURN_CARD_MODES = ['none', 'off', 'bottom', 'top', 'phone'];

function afterRestart(waits) {
    return waits ? ` ${t('(after restart)')}` : '';
}

class WazeClusterControl extends EventEmitter {
    /* options: renderPath, patchPath, pendingPath, aaPendingPath, bootIdPath,
     * retryMs, log ({info, warn}). Emits 'change' whenever a status text or
     * a can*() flag may have changed. */
    constructor(options) {
        super();
        const o = options || {};
        this._log = o.log || { info() {}, warn() {} };
        this._pendingPath = o.pendingPath || PENDING_PATH;
        this._aaPendingPath = o.aaPendingPath || AA_PENDING_PATH;
        this._bootIdPath = o.bootIdPath || BOOT_ID_PATH;
        this._lastPatchCmd = 'apply';
        this._wakeTimer = null;
        this._forget();
        this.awayMs = o.awayMs || AWAY_MS;
        this._away = false;   /* the cluster gave no display for AWAY_MS (clusterAway) */
        this._awayTimer = null;
        this.renderStatus = null;   /* the render tool's last status while connected */
        this._yield = false;        /* another app holds the HUD (yieldHud) */
        this._night = false;        /* the map darker at night (nightDim) */
        /* the brightness chosen, kept by the app ({ get, set }): the render's own may be the night's */
        this._dayStore = o.dayBright || null;
        this._heldHud = false;      /* the HUD map is off in the render for it, on as chosen */
        this._sideOn = false;       /* Side view's camera on the cluster (showSide) */
        this._sideListen = true;    /* Side view switched on: the camera's stream taken in (sideListen) */
        this._heldCluster = false;  /* the cluster map is off in the render for it, on as chosen */

        this.render = new LineSocket({
            path: o.renderPath || RENDER_PATH,
            retryMs: o.retryMs,
            log: this._log,
            onMessage: (msg) => this._onRender(msg)
        });
        this.side = new LineSocket({
            path: o.sidePath || SIDE_PATH,
            retryMs: o.retryMs,
            log: this._log,
            onMessage: () => {}
        });
        // (only a connection made or lost changes what the app shows: not each try while the copy is not there)
        let sideUp = false;
        this.side.on('connect', () => {
            sideUp = true;
            this.side.send({ cmd: 'listen', on: this._sideListen ? '1' : '0' });
            this.side.send({ cmd: 'cluster', on: this._sideOn ? '1' : '0' });
            this.emit('change');
        });
        this.side.on('close', () => { if (sideUp) { sideUp = false; this.emit('change'); } });
        this.patch = new LineSocket({
            path: o.patchPath || PATCH_PATH,
            retryMs: o.retryMs,
            log: this._log,
            onMessage: (msg) => this._onPatch(msg)
        });

        /* a new connection's status decides: an asked change it never answered is dropped */
        const reset = () => {
            this.renderStatus = null;
            this._noteAway(null);
            this._dropAsked();
            this._sentBright = null;
            this._heldHud = false;
            this._heldCluster = false;
            this.emit('change');
        };
        this.render.on('connect', reset);
        this.render.on('close', reset);
        this.patch.on('connect', () => { this._forget(); if (this._features) this.patch.send({ cmd: 'features', set: this._features }); this.emit('change'); });
        this.patch.on('close', () => { this._forget(); this.emit('change'); });
    }

    /* Open both sockets, each reconnecting while open. */
    open() {
        this.render.open();
        this.side.open();
        this.patch.open();
    }

    /* Close both; the tools keep running. */
    close() {
        this._dropAsked();
        this.render.close();
        this.side.close();
        this.patch.close();
        this.renderStatus = null;
        this._noteAway(null);
        this._forget();
        clearTimeout(this._wakeTimer);
        this.emit('change');
    }

    connectedRender() {
        return this.render.connected();
    }

    connectedPatch() {
        return this.patch.connected();
    }

    /* True while patchd runs an operation, CarPlay's, Android Auto's or a
     * restart, or a restart was asked for: no other is taken. */
    busy() {
        const ps = this.patchStatus;
        return this.restartRequested() || !!(ps && (ps.busy || ps.state === 'busy' || (ps.aa && ps.aa.state === 'busy')));
    }

    /* ---- CarPlay ---- */
    enableMap() {
        if (this.canEnable()) {
            this._lastPatchCmd = 'apply';
            /* The stock media-bus sink: the capture path the render joins. */
            this.patch.send({ cmd: 'apply', panel: 'high', mode: 'avb' });
        }
    }

    disableMap() {
        if (this.canDisable()) {
            this._lastPatchCmd = 'revert';
            this.patch.send({ cmd: 'revert' });
        }
    }

    /* Whether CarPlay's patch wants putting on again: another tool changed carplay, or an older app's patch
     * is on it. */
    reinstallWanted() {
        const ps = this.patchStatus;
        return !!ps && !this.pending() && ((!!ps.conflict && conflictText(ps.conflict) === t('Changed by another tool')) ||
            (ps.state === 'patched' && this._outdated(ps)));
    }

    canReinstall() {
        return this.reinstallWanted() && (this.canEnable() || this.canDisable());
    }

    /* Reinstall patch: Patch where it is taken, else Remove patch, then Patch once the original is back. */
    reinstallMap() {
        if (this.canEnable()) {
            this.enableMap();
        } else if (this.canDisable()) {
            this._reapply = true;
            this.disableMap();
        }
    }

    /* ---- where the map shows: the cluster, the HUD (experimental), both or neither (Off) ---- */
    /* 'cluster', 'hud', 'both' or 'off': as just asked for until the render
     * reports it, else as the render last said; null while it has not. */
    shownOn() {
        return this._askedShownOn || (this.renderStatus && shownOnOf(this.renderStatus));
    }

    /* Whether the map shows on the cluster / the HUD; null while the render has not said. */
    clusterOn() {
        return this._shows('cluster');
    }

    hudOn() {
        return this._shows('hud');
    }

    _shows(display) {
        const rs = this.renderStatus;
        if (!this._askedShownOn && !(rs && (rs[display] === 0 || rs[display] === 1))) {
            return null;
        }
        const on = this.shownOn();
        return on === 'both' || on === display;
    }

    /* A choice goes to the render and is saved by patchd: both connected. */
    canChooseShownOn() {
        return this.render.connected() && this.connectedPatch() && this.clusterOn() !== null && this.hudOn() !== null;
    }

    /* Shows the map on the cluster, the HUD, both or neither ('off': BMW's
     * own content on both): the render at once, patchd saves it. A display
     * turned on goes first, so a switch from one display to the other never
     * passes through neither. */
    showOn(choice) {
        if (!SHOWN_ON.includes(choice) || !this.canChooseShownOn() || choice === this.shownOn()) {
            return;
        }
        const want = { cluster: choice === 'cluster' || choice === 'both', hud: choice === 'hud' || choice === 'both' };
        const changes = ['cluster', 'hud'].filter((d) => this._shows(d) !== want[d]).sort((a, b) => want[b] - want[a]);
        this._askedShownOn = choice;
        if (this._yield) this._heldHud = want.hud;
        changes.forEach((d) => {
            this.render.send({ cmd: d, on: want[d] && !(d === 'hud' && this._yield) ? '1' : '0' });
            this.patch.send({ cmd: d, on: want[d] ? 1 : 0 });
        });
        this.emit('change');
    }

    /* Another app holds the HUD (kit/hud_claim.js): the map leaves it, in the render alone, so the choice
     * patchd keeps stands and comes back when the other app gives the HUD back; the HUD map reads as on. */
    yieldHud(on) {
        on = !!on;
        if (on === this._yield) {
            return;
        }
        this._yield = on;
        const rs = this.renderStatus;
        if (on && rs && rs.hud === 1 && this.render.connected()) {
            this._heldHud = true;
            this.render.send({ cmd: 'hud', on: '0' });
        } else if (!on && this._heldHud) {
            this._heldHud = false;
            if (this.render.connected()) {
                this.render.send({ cmd: 'hud', on: '1' });
            }
        }
        this.emit('change');
    }

    /* Side view's camera there to show (waze-on-cluster 0.10.15's second copy answers). */
    sideReady() {
        return this.side.connected();
    }

    /* Side view switched on (true): the copy takes in the camera's stream, ready for a turn signal; off, it leaves
     * the stream and decodes nothing (waze-on-cluster 0.14.27; an older copy keeps taking it in). */
    sideListen(on) {
        on = !!on;
        if (on === this._sideListen) {
            return;
        }
        this._sideListen = on;
        this.side.send({ cmd: 'listen', on: on ? '1' : '0' });
    }

    /* Side view's camera on the cluster (true) or not: the cluster map leaves the render meanwhile (the display's two
     * video buffers: the camera takes the map's), in the render alone, so the choice patchd keeps stands; off, the
     * camera goes first and the map comes back. */
    showSide(on) {
        on = !!on;
        if (on === this._sideOn) {
            return;
        }
        this._sideOn = on;
        const rs = this.renderStatus;
        clearTimeout(this._sideWait);
        this._sideWait = null;
        if (on && rs && rs.cluster === 1 && this.render.connected()) {
            this._heldCluster = true;
            this.render.send({ cmd: 'cluster', on: '0' });
            // the camera only once the map has given its video buffer back (its status no longer showing), at most
            // SIDE_WAIT_MS: sent at once, the camera's layer came before the map's went and was refused (at most 2)
            const t0 = Date.now(), wait = () => {
                this._sideWait = null;
                if (!this._sideOn) return;
                const s = this.renderStatus;
                if (s && s.state === 'showing' && Date.now() - t0 < SIDE_WAIT_MS) { this._sideWait = setTimeout(wait, 50); return; }
                this.side.send({ cmd: 'cluster', on: '1' });
            };
            this._sideWait = setTimeout(wait, 50);
            this.emit('change');
            return;
        }
        this.side.send({ cmd: 'cluster', on: on ? '1' : '0' });
        if (!on && this._heldCluster) {
            this._heldCluster = false;
            if (this.render.connected()) {
                this.render.send({ cmd: 'cluster', on: '1' });
            }
        }
        this.emit('change');
    }

    /* True while cluster-render's mapping guard keeps the HUD off. */
    hudDisabled() {
        const rs = this.renderStatus;
        return !!(rs && rs.hud_state === 'disabled');
    }

    hudText() {
        return t('HUD map: {0}', this._hudState());
    }

    _hudState() {
        const on = this.hudOn();
        if (this.render.link !== 'up' || on === null) {
            return t('Unavailable');
        }
        if (!on) {
            return t('Off');
        }
        if (this.renderStatus && this.renderStatus.bmw_route) {
            return t('Hidden while BMW navigation guides');
        }
        if (this.hudDisabled()) {
            return t('Disabled after errors');
        }
        switch (this.renderStatus.hud_state) {
        case 'yielded':
            return t('Given to another app');
        case 'showing':
            return t('Showing');
        case 'starting':
            return t('Starting…');
        case 'error':
            return t('Error');
        case 'frozen':
            return t('Frozen');
        case 'off':
            return t('Off');
        default:
            return t('Waiting for the phone');
        }
    }

    /* ---- the HUD map's size ---- */
    hudWidth() {
        if (this._askedHud != null) {
            return this._askedHud;
        }
        const v = this.renderStatus && this.renderStatus.hud_width_pct;
        return typeof v === 'number' ? v : null;
    }

    hudSizeText() {
        const w = this.hudWidth();
        return t('Size: {0}', w == null ? '—' : w === 0 ? t('Standard') : t('{0} %', w));
    }

    /* The size and place change only while the HUD is on and not disabled. */
    canChangeHudSize() {
        return this.canChooseShownOn() && this.hudOn() === true && !this.hudDisabled();
    }

    /* The size as a slider position, 0 (HUD_MIN_PCT) to HUD_SIZE_STEPS
     * (HUD_MAX_PCT); Standard sits at the step at or below its ~57 %. Null
     * while the render has not said. */
    hudSizeStep() {
        const w = this.hudWidth();
        if (w == null) {
            return null;
        }
        const pct = Math.max(HUD_MIN_PCT, Math.min(HUD_MAX_PCT, w || HUD_STANDARD_PCT));
        return Math.floor((pct - HUD_MIN_PCT) / HUD_STEP_PCT);
    }

    /* The HUD map at a slider position: the render at once, patchd saves it. */
    setHudSizeStep(step) {
        if (!Number.isInteger(step) || step < 0 || step > HUD_SIZE_STEPS || !this.canChangeHudSize() || step === this.hudSizeStep()) {
            return;
        }
        const pct = HUD_MIN_PCT + step * HUD_STEP_PCT;
        this._askedHud = pct;
        clearTimeout(this._askedHudTimer);
        this._askedHudTimer = setTimeout(() => {
            this._askedHud = null;
            this.emit('change');
        }, HUD_ASKED_MS);
        this.render.send({ cmd: 'hud', hud_width_pct: String(pct) });
        this.patch.send({ cmd: 'hud-size', hud_width_pct: pct });
        this.emit('change');
    }

    _dropAsked() {
        this._askedShownOn = null;
        this._clearAskedHud();
        clearTimeout(this._askedPosTimer);
        this._askedPos = null;
    }

    _clearAskedHud() {
        clearTimeout(this._askedHudTimer);
        this._askedHud = null;
        clearTimeout(this._askedBrightTimer);
        this._askedBright = null;
    }

    /* ---- the HUD map's brightness ---- */
    hudBrightness() {
        if (this._askedBright != null) {
            return this._askedBright;
        }
        const day = this._day();
        if (this._night && day != null) {
            return day;
        }
        const v = this.renderStatus && this.renderStatus.hud_brightness_pct;
        return typeof v === 'number' ? v : null;
    }

    _day() {
        const v = this._dayStore ? this._dayStore.get() : this._dayPct;
        return typeof v === 'number' ? v : null;
    }
    _setDay(pct) {
        this._dayPct = pct;
        if (this._dayStore && this._dayStore.get() !== pct) {
            this._dayStore.set(pct);
        }
    }
    /* What the render shows for a chosen brightness: HUD_NIGHT_DROP less at night. */
    _shown(pct) {
        return this._night ? Math.max(HUD_BRIGHT_MIN, pct - HUD_NIGHT_DROP) : pct;
    }

    /* The map darker at night (on) or as chosen again (off); the render at once, nothing saved. */
    nightDim(on) {
        on = !!on;
        if (on === this._night) {
            return;
        }
        this._night = on;
        const day = this._day();
        if (day != null) {
            this.render.send({ cmd: 'hud', hud_brightness_pct: String(this._shown(day)) });
        }
        this.emit('change');
    }

    canChangeHudBrightness(step) {
        const b = this.hudBrightness();
        return this.canChangeHudSize() && b != null && (step === undefined ||
            Math.max(HUD_BRIGHT_MIN, Math.min(100, b + step * HUD_BRIGHT_STEP)) !== b);
    }

    /* A step brighter (+1) or darker (-1): the render at once, patchd saves it. */
    stepHudBrightness(step) {
        if (!this.canChangeHudBrightness(step)) {
            return;
        }
        const pct = Math.max(HUD_BRIGHT_MIN, Math.min(100, this.hudBrightness() + step * HUD_BRIGHT_STEP));
        this._askedBright = pct;
        this._setDay(pct);
        clearTimeout(this._askedBrightTimer);
        this._askedBrightTimer = setTimeout(() => {
            this._askedBright = null;
            this.emit('change');
        }, HUD_ASKED_MS);
        this.render.send({ cmd: 'hud', hud_brightness_pct: String(this._shown(pct)) });
        this.patch.send({ cmd: 'hud-brightness', hud_brightness_pct: pct });
        this.emit('change');
    }

    hudBrightnessText() {
        const b = this.hudBrightness();
        return t('Brightness: {0}', b == null ? '—' : t('{0} %', b));
    }

    /* ---- where the HUD map is: moved from its centre, in HUD pixels ---- */
    hudOffset() {
        if (this._askedPos) {
            return this._askedPos;
        }
        const s = this.renderStatus;
        return s && typeof s.hud_x === 'number' ? [s.hud_x, s.hud_y] : null;
    }
    /* Moves it a step (left / right / up / down): the render moves it at once, patchd saves it. */
    moveHud(dir) {
        const d = MOVES[dir];
        const at = this.hudOffset();
        if (!d || !at || !this.canMoveHud(dir)) {
            return;
        }
        const clamp = (v) => Math.max(-HUD_MOVE_MAX, Math.min(HUD_MOVE_MAX, v));
        this._setHudPos(clamp(at[0] + d[0] * HUD_MOVE_PX), clamp(at[1] + d[1] * HUD_MOVE_PX));
    }
    /* Whether the map has room to move that way: none where it is as wide or
     * high as the HUD, but for a pixel of rounding. */
    canMoveHud(dir) {
        const s = this.renderStatus;
        return this.canChangeHudSize() && !(s[dir === 'left' || dir === 'right' ? 'hud_room_x' : 'hud_room_y'] <= 1);
    }
    canCentreHud() {
        const at = this.hudOffset();
        return this.canChangeHudSize() && !!at && (at[0] !== 0 || at[1] !== 0);
    }
    centreHud() {
        if (this.canCentreHud()) {
            this._setHudPos(0, 0);
        }
    }
    _setHudPos(x, y) {
        this._askedPos = [x, y];
        clearTimeout(this._askedPosTimer);
        this._askedPosTimer = setTimeout(() => {
            this._askedPos = null;
            this.emit('change');
        }, HUD_ASKED_MS);
        this.render.send({ cmd: 'hud', hud_x: String(x), hud_y: String(y) });
        this.patch.send({ cmd: 'hud-pos', hud_x: x, hud_y: y });
        this.emit('change');
    }
    /* ---- the HUD map over BMW's pop-ups ---- */
    /* True while the HUD map stays shown over them, false while it gives way;
     * null while the render has not said. */
    hudKeepShown() {
        const v = this.renderStatus && this.renderStatus.hud_keep_shown;
        return v === 0 || v === 1 ? v === 1 : null;
    }
    /* Changes as the size and place do. */
    canKeepHud() {
        return this.canChangeHudSize() && this.hudKeepShown() !== null;
    }
    /* Whether the render draws the turn card over the fullscreen map on request (its status has turn_card_hosted:
     * waze-on-cluster 0.16.2). */
    /* The setting to change while one keeps the turn card's manoeuvres away
     * (the tool's turn_card_blocked, "off" or "assisted_driving_view"); ''
     * otherwise, and with a tool that does not report it. */
    turnCardHint() {
        const v = this.renderStatus && this.renderStatus.turn_card_blocked;
        return v === 'off' || v === 'assisted_driving_view'
            ? t('Instrument cluster > Central display area: Map view or Route preview') : '';
    }

    /* The turn cards during a route, as the render last said: 'none' (neither), 'off' (BMW's turn box alone), 'bottom'
     * (ours under the phone's arrow) or 'top' (ours), BMW's hidden with ours; null while it has not. */
    turnCard() {
        const v = this.renderStatus && this.renderStatus.turn_card;
        if (v !== 'none' && v !== 'off' && v !== 'bottom' && v !== 'top') return null;
        return this.renderStatus.carplay_card === 1 ? 'phone' : v;
    }
    /* Whether the render offers 'phone': the map app's own turn card, on CarPlay with its full page (carplay_card,
     * waze-on-cluster 0.18.4). */
    hasPhoneCard() {
        const v = this.renderStatus && this.renderStatus.carplay_card;
        return v === 0 || v === 1;
    }
    /* Puts it there: the render at once and saved there; its next status shows it. */
    setTurnCard(mode) {
        if (mode === 'phone' && !this.hasPhoneCard()) return;
        if (this.turnCard() !== null && TURN_CARD_MODES.indexOf(mode) >= 0 && mode !== this.turnCard()) {
            this.render.send({ cmd: 'turn_card', mode });
        }
    }

    /* ---- CarPlay's cluster map view ---- */
    /* patchd's carplay_view while connected; null from a patchd without it. */
    carplayView() {
        const ps = this.patchStatus;
        return this.connectedPatch() && ps && ps.carplay_view ? ps.carplay_view : null;
    }
    /* While patchd's hooks run in carplay. */
    canSetCarplayView() {
        const v = this.carplayView();
        return !!v && v.supported === true;
    }
    /* The colours: the ones asked while patchd has not answered, else patchd's; null while there are none to show. */
    mapColours() {
        const v = this.carplayView();
        if (!this.canSetCarplayView()) return null;
        return this._coloursAsked || (MAP_COLOURS.indexOf(v.colours) >= 0 ? v.colours : null);
    }
    /* Sets them to 'auto', 'day' or 'night', applied at once; the asked ones show until patchd answers. */
    setMapColours(colours) {
        if (this.canSetCarplayView() && MAP_COLOURS.includes(colours) && colours !== this.mapColours()) {
            this._coloursAsked = colours;
            this._viewInFlight++;
            this.patch.send({ cmd: 'carplay-view', colours });
            this.emit('change');
        }
    }
    /* Same Apple Maps view on both screens: the one asked while patchd has not answered, else patchd's; null while it
     * cannot be set. */
    sameView() {
        const v = this.carplayView();
        if (!this.canSetCarplayView()) return null;
        return this._sameViewAsked !== null ? this._sameViewAsked : v.same_view === 1;
    }
    /* Marked while the running or last connection got the other setting. */
    sameViewText() {
        const v = this.carplayView(), same = this.sameView();
        const got = v && (v.panels_info === 0 || v.panels_info === 1) ? v.panels_info === 1 : null;
        return t('Same Apple Maps view on both screens') + fromNextConnection(same !== null && got !== null && same !== got);
    }
    /* The line under it while patchd turned it off; '' otherwise. */
    sameViewDroppedText() {
        const v = this.carplayView();
        return this.sameView() === false && v.dropped === true ? t('Turned off: CarPlay kept disconnecting') : '';
    }
    /* Flips it, taken at the phone's next connection; patchd's answer decides the tick. */
    toggleSameView() {
        const same = this.sameView();
        if (same !== null) {
            this._sameViewAsked = !same;
            this._viewInFlight++;
            this.patch.send({ cmd: 'carplay-view', same_view: this._sameViewAsked ? 1 : 0 });
            this.emit('change');
        }
    }
    /* Whether a map layout an app installed waits for the phone's next connection. */
    layoutsPending() {
        const ps = this.patchStatus;
        return !!(this.connectedPatch() && ps && ps.layouts_pending === true);
    }

    canHostCard() {
        return !!this.renderStatus && this.renderStatus.turn_card_hosted !== undefined;
    }
    /* The turn card over the fullscreen map on or off, the Bottom card's top at belowY on the panel (under the map; none:
     * inside the map): asked while the render's status says otherwise (off at each of its starts) or belowY moved, at most
     * once in 2 s. */
    hostCard(on, belowY) {
        const at = on && belowY > 0 ? belowY : 0, moved = !!on && this._cardBelow !== undefined && this._cardBelow !== at;
        if (!this.canHostCard() || (!!this.renderStatus.turn_card_hosted === !!on && !moved)) return;
        if (!moved && this._askedCard === !!on && Date.now() - (this._askedCardAt || 0) < 2000) return;
        this._askedCard = !!on;
        if (on) this._cardBelow = at;
        this._askedCardAt = Date.now();
        this.render.send(Object.assign({ cmd: 'turn_card_hosted', on: on ? '1' : '0' }, belowY > 0 ? { below_y: String(belowY) } : {}));
    }
    /* waze-on-cluster's opt-in settings (its features.conf: hosted_vpp_scale, always_packed), each 0 or 1: patchd adds
     * those the owner has no line for, read at the render's next start; asked again on each connection to patchd. */
    mapFeatures(set) {
        this._features = set;
        this.patch.send({ cmd: 'features', set });
    }
    /* Flips it: the render at once, patchd saves it; the render's next status shows it. */
    /* The audio trace (patchd's DLT follow while CarPlay or Android Auto runs), as patchd's status last said; null while it
     * has not (waze-on-cluster before 0.16.12). */
    audioTrace() {
        const v = this.patchStatus && this.patchStatus.audio_trace;
        return v === 0 || v === 1 ? v === 1 : null;
    }
    toggleAudioTrace() {
        if (this.audioTrace() !== null) this.patch.send({ cmd: 'audio-trace', on: this.audioTrace() ? 0 : 1 });
    }

    toggleHudKeep() {
        if (this.canKeepHud()) {
            const keep = !this.hudKeepShown();
            this.render.send({ cmd: 'hud', hud_keep_shown: keep ? '1' : '0' });
            this.patch.send({ cmd: 'hud-keep-shown', on: keep ? 1 : 0 });
        }
    }

    hudPositionText() {
        const at = this.hudOffset();
        if (!at) {
            return t('Position: {0}', '—');
        }
        const [x, y] = at;
        if (!x && !y) {
            return t('Position: {0}', t('Centre'));
        }
        const h = x > 0 ? t('{0} px right', x) : x < 0 ? t('{0} px left', -x) : '';
        const v = y > 0 ? t('{0} px down', y) : y < 0 ? t('{0} px up', -y) : '';
        return t('Position: {0}', h && v ? t('{0}, {1}', h, v) : h || v);
    }

    /* CarPlay's Patch button is offered for an original (never patched, or reverted), an
     * unknown or failed state, or an outdated patch, with nothing pending. */
    canEnable() {
        const ps = this._idleStatus();
        return !!ps && !unsupported(ps.conflict) &&
            (['original', 'unknown', 'error'].includes(ps.state) || (ps.state === 'patched' && this._outdated(ps)));
    }

    /* Remove patch is offered while something of ours is on disk, pending
     * or not (patchd's removable); a daemon that does not say, while
     * patched, partly patched or failed with nothing pending. */
    canDisable() {
        const ps = this.patchStatus;
        if (!this.connectedPatch() || !ps || this.busy()) {
            return false;
        }
        return ps.removable !== undefined ? ps.removable : !this.pending() && ['patched', 'unknown', 'error'].includes(ps.state);
    }

    /* The daemon's status while a CarPlay change can start, else null. */
    _idleStatus() {
        const ps = this.patchStatus;
        return this.connectedPatch() && ps && !this.busy() && !this.pending() ? ps : null;
    }

    /* The change waiting for the next head-unit start: "apply", "revert",
     * "unknown" (a daemon that does not say which), or null. From the daemon,
     * else from its marker, which the install writes before the daemon runs. */
    pending() {
        const ps = this.patchStatus;
        if (this.patch.link === 'up') {
            return ps && ps.pending ? ps.pending : ps && ps.carplay === 'deferred' ? 'unknown' : null;
        }
        return this._marker(this._pendingPath);
    }

    statusText() {
        return t('Status: {0}', this._carplayState());
    }

    /* Why CarPlay's (or Android Auto's: aa) patch cannot be applied, as patchd says it (English, for the log), or '' when nothing keeps it. */
    conflictDetail(aa) {
        const ps = this.patchStatus, s = aa ? this.aa() : ps;
        return this.patch.link === 'up' && s && s.conflict ? String(s.conflict) : '';
    }

    /* The same for the line under the status: a head unit too old for the map in plain words. */
    conflictShown(aa) {
        const c = this.conflictDetail(aa);
        return tooOld(c) ? t('Head unit software too old, update needed') : c.replace(/^not supported on this car \((.*)\)$/, '$1');
    }

    /* CarPlay's patch, in the words both sections use. */
    _carplayState() {
        const p = this.patch.link;
        if (p === 'down') {
            return t('Connecting…');
        }
        const pending = this.pending(), ps = this.patchStatus;
        if (pending === 'apply' && ps && unsupported(ps.conflict)) {
            return conflictText(ps.conflict, 'CarPlay');
        }
        if (pending) {
            return pending === 'revert' ? t('Removed after restart') : t('Patched after restart');
        }
        if (p !== 'up' || !ps) {
            return p === 'up' ? t('Connecting…') : t('Unavailable');
        }
        if (ps.state === 'busy' || ps.busy === 'carplay') {
            return this._lastPatchCmd === 'revert' ? t('Removing patch…') : t('Patching…');
        }
        if (ps.state === 'error') {
            return unsupported(ps.conflict) ? conflictText(ps.conflict, 'CarPlay') : failedText(ps, 'CarPlay', this.canEnable());
        }
        if (ps.recovered && ps.state !== 'patched' && !unsupported(ps.conflict)) {
            return t('Removed — head unit kept restarting');
        }
        if (ps.conflict && (ps.state !== 'patched' || unsupported(ps.conflict))) {
            return conflictText(ps.conflict, 'CarPlay');
        }
        if (ps.state === 'patched') {
            return this._outdated(ps) ? t('Update needed') : t('Patched');
        }
        /* Not applied: turned off with Remove patch, or not yet (an install
         * that could not plan it, a car software update since). */
        return ps.state === 'original' ? (ps.removed === 'user' ? t('Removed') : t('Not patched')) : t('Partly patched');
    }

    /* The cluster map row: the shared render's map, while CarPlay's patch
     * is in effect (on disk with nothing pending) or the running aapd runs
     * Android Auto's, as the last status outside a change said (a running
     * or failed change keeps it). */
    mapText() {
        return t('Cluster map: {0}', this._mapState());
    }

    /* True while the instrument cluster has offered no display for AWAY_MS: a moment without one is a start of the car. */
    clusterAway() {
        return this._away;
    }

    _noteAway(rs) {
        const none = !!rs && rs.state === 'starting' && /display service not available/.test(rs.reason || '');
        if (none === !!(this._awayTimer || this._away)) return;
        clearTimeout(this._awayTimer);
        this._awayTimer = null;
        this._away = false;
        if (!none) return;
        this._awayTimer = setTimeout(() => { this._awayTimer = null; this._away = true; this.emit('change'); }, this.awayMs);
        if (this._awayTimer.unref) this._awayTimer.unref();
    }

    _mapState() {
        if ((!this._inEffect.carplay && !this._inEffect.androidAuto) || this.clusterOn() === false) {
            return t('Off');
        }
        if (this.render.link !== 'up') {
            return t('Unavailable');
        }
        const rs = this.renderStatus;
        if (rs && rs.bmw_route) {
            return t('Hidden while BMW navigation guides');
        }
        switch (rs && rs.state) {
        case 'starting':
            return this.clusterAway() ? t('Instrument cluster not connected') : t('Starting…');
        case 'showing':
            return t('Showing {0}', rs.page || t('map')) + (rs.reason ? ` — ${rs.reason}` : '');
        case 'error':
            return t('Error');
        case 'frozen':
            return t('Frozen');
        case 'unsupported':
            return t('Unavailable');
        default:
            return (rs && rs.reason) || t('Waiting for the phone');
        }
    }

    /* A patch other than the one CarPlay's Patch button writes: another capture sink,
     * panel or size, a safe area other than the daemon's default (which it reports as
     * none), or the URLs the phone is asked for in a form an earlier release wrote. */
    _outdated(ps) {
        return !!((ps.mode && ps.mode !== 'avb') || (ps.panel && ps.panel !== 'high') ||
            (ps.res && !ZOOM_SIZES.includes(ps.res)) || ps.safe || ps.mapurl === 'outdated');
    }

    /* ---- BMW's turn box ---- */
    /* Whether BMW's turn box is hidden while the map shows, as the render
     * last said; null while it has not (not connected, or a tool without
     * the switch). */
    hideGuidance() {
        const rs = this.renderStatus;
        return rs && (rs.hide_bmw_guidance === 0 || rs.hide_bmw_guidance === 1) ? rs.hide_bmw_guidance === 1 : null;
    }

    /* True while the cluster renderer keeps BMW's turn box shown whatever
     * the switch says. */
    guidanceUnavailable() {
        const rs = this.renderStatus;
        return !!(rs && rs.guide_disabled === 1);
    }

    canToggleGuidance() {
        return this.hideGuidance() !== null && !this.guidanceUnavailable() && this.clusterOn() !== false;
    }

    toggleGuidance() {
        if (!this.canToggleGuidance()) return false;
        this.render.send({ cmd: 'guide', hide: this.hideGuidance() ? 0 : 1 });
        return true;
    }

    /* ---- Android Auto ---- */
    aa() {
        const ps = this.patchStatus;
        return this.connectedPatch() && ps && ps.aa ? ps.aa : null;
    }

    _aaIdle() {
        const aa = this.aa();
        return !!aa && !this.busy() && !aa.pending;
    }

    /* Nothing runs: a change may start, also while another one waits for
     * the next head-unit start (patchd then plans or turns off again, and
     * that start applies the last one). */
    _aaFree() {
        return !!this.aa() && !this.busy();
    }

    /* Android Auto's patch is planned for the next start: in effect with
     * nothing waiting, or a Patch, Zoom or card change waiting. */
    _aaArmed() {
        const aa = this.aa();
        return !!aa && (aa.pending ? aa.pending === 'apply' : aa.state === 'patched');
    }

    /* A density or card change is refused until aa.changeAt. */
    _aaSpaced() {
        const aa = this.aa();
        return !!aa && aa.changeAt > Date.now();
    }

    _aaBlocked() {
        const aa = this.aa();
        return !!aa && !!aa.conflict;
    }

    /* Patch: also over a Remove patch that waits for the next start. */
    canEnableAa() {
        const aa = this.aa();
        return this._aaFree() && (!this._aaBlocked() || retryable(aa.conflict)) && aa.pending !== 'apply' && ['original', 'unknown', 'error'].includes(aa.state);
    }

    canDisableAa() {
        const aa = this.aa();
        if (!aa || this.busy()) {
            return false;
        }
        return aa.removable !== undefined ? aa.removable : this._aaIdle() && ['patched', 'unknown', 'error'].includes(aa.state);
    }

    /* Zoom out shows more map: a lower density, from the planned one. */
    canZoom(step) {
        const aa = this.aa();
        if (!this._aaFree() || this._aaSpaced() || this._aaBlocked() || !this._aaArmed() || !aa.densities || aa.dpi == null) {
            return false;
        }
        const next = aa.dpi + step;
        return next >= aa.densities[0] && next <= aa.densities[1];
    }

    canToggleCard() {
        const aa = this.aa();
        return this._aaFree() && !this._aaSpaced() && !this._aaBlocked() && this._aaArmed() && !!aa.diskCard;
    }

    /* The density on disk, marked when the one aapd runs until the next
     * head-unit start differs; none without Android Auto's patch. */
    zoomText() {
        const aa = this.aa();
        if (!aa || aa.dpi == null) {
            return t('Zoom: {0}', '—');
        }
        return t('Zoom: {0}', t('{0} dpi', aa.dpi)) + afterRestart(aa.pending === 'apply' && aa.runDpi !== aa.dpi);
    }

    cardText() {
        const aa = this.aa();
        return t("Hide phone's turn card") + afterRestart(aa && aa.diskCard && aa.pending === 'apply' && aa.runCard !== aa.diskCard);
    }

    /* The turn card checkbox's tick: the card a change asked for while it
     * runs (the HMI ticks the box itself on a press), else the one on disk. */
    cardHidden() {
        const aa = this.aa();
        return this._cardAsked ? this._cardAsked === 'hidden' : !!aa && aa.diskCard === 'hidden';
    }

    enableAa() {
        if (this.canEnableAa()) {
            this.patch.send({ cmd: 'aa-apply' });
        }
    }

    disableAa() {
        if (this.canDisableAa()) {
            this.patch.send({ cmd: 'aa-revert' });
        }
    }

    zoom(step) {
        if (this.canZoom(step)) {
            this.patch.send({ cmd: 'aa-density', value: this.aa().dpi + step });
        }
    }

    toggleCard() {
        if (this.canToggleCard()) {
            this._cardAsked = this.aa().diskCard === 'hidden' ? 'shown' : 'hidden';
            this.patch.send({ cmd: 'aa-card', value: this._cardAsked });
        }
    }

    aaStatusText() {
        return t('Status: {0}', this._aaState());
    }

    /* Android Auto's patch, in the words both sections use. */
    _aaState() {
        const aa = this.aa();
        if (!aa) {
            if (this.patch.link === 'down') {
                return t('Connecting…');
            }
            const marker = this.connectedPatch() ? null : this._marker(this._aaPendingPath);
            return marker === 'apply' ? t('Patched after restart') : marker === 'revert' ? t('Removed after restart') : t('Unavailable');
        }
        if (aa.state === 'busy') {
            return aa.reason === 'reverting' ? t('Removing patch…') : t('Patching…');
        }
        if (aa.state === 'error' || aa.error) {
            return unsupported(aa.conflict) ? conflictText(aa.conflict, 'Android Auto') : failedText(aa, 'Android Auto', this.canEnableAa());
        }
        if (aa.pending && !(aa.pending === 'apply' && unsupported(aa.conflict))) {
            return aa.pending === 'revert' ? t('Removed after restart') : t('Patched after restart');
        }
        if (aa.recovered && aa.state !== 'patched' && !unsupported(aa.conflict)) {
            return aa.recoveredWhy === 'crash' ? t('Removed — Android Auto crashed') : t('Removed — head unit kept restarting');
        }
        /* A conflict patchd refuses changes for is named also while patched,
         * since it greys Zoom and the turn card. */
        if (aa.state === 'absent' || (aa.conflict && (aa.state !== 'patched' || this._aaBlocked()))) {
            return conflictText(aa.conflict || 'no Android Auto', 'Android Auto');
        }
        return aa.state === 'patched' ? t('Patched') : aa.state === 'original' ? (aa.removed === 'user' ? t('Removed') : t('Not patched')) : t('Partly patched');
    }

    /* ---- CarPlay's map zoom (patchd's zoom and zooms, per cent) ---- */
    /* Zoom out shows more map: the next larger size. */
    canZoomCp(step) {
        const ps = this._idleStatus();
        if (!ps || !Array.isArray(ps.zooms) || ps.zoom == null || unsupported(ps.conflict)) {
            return false;
        }
        const i = ps.zooms.indexOf(ps.zoom) - Math.sign(step);
        return i >= 0 && i < ps.zooms.length;
    }

    zoomCp(step) {
        if (this.canZoomCp(step)) {
            const ps = this.patchStatus;
            this.patch.send({ cmd: 'cp-zoom', value: ps.zooms[ps.zooms.indexOf(ps.zoom) - Math.sign(step)] });
        }
    }

    /* The zoom chosen, marked while CarPlay takes it at the next start. */
    cpZoomText() {
        const ps = this.connectedPatch() && this.patchStatus;
        if (!ps || ps.zoom == null) {
            return t('Zoom: {0}', '—');
        }
        // as a map zoom: 100 % the standard map, lower showing more of it (the size patchd gives CarPlay, inverted)
        return t('Zoom: {0}', t('{0} %', Math.round(10000 / ps.zoom))) + afterRestart(ps.carplay === 'deferred');
    }

    /* ---- CarPlay's Wi-Fi band ---- */
    /* '5' or '2.4' while CarPlay runs over Wi-Fi and patchd knows its band, else null. */
    wifiBand() {
        const w = this.connectedPatch() && this.patchStatus && this.patchStatus.wifi;
        return w && (w.band === '5' || w.band === '2.4') ? w.band : null;
    }

    /* The band's row; empty while it is not known. */
    wifiText() {
        const band = this.wifiBand();
        return band ? t('CarPlay Wi-Fi: {0}', band === '5' ? t('5 GHz') : t('2.4 GHz')) : '';
    }

    /* The line under it on 2.4 GHz; empty otherwise. */
    wifiHint() {
        return this.wifiBand() === '2.4' ? t('Audio may cut out. On your iPhone, turn Wi-Fi off and on.') : '';
    }

    /* ---- restart ---- */
    /* True while the daemon reports a written change, CarPlay's or Android
     * Auto's, that takes effect only at the next head-unit start. On a unit
     * where the service restarts at once this never holds. */
    restartNeeded() {
        const ps = this.patchStatus;
        return !!(ps && (ps.carplay === 'deferred' || (ps.aa && (ps.aa.aapd === 'deferred' || ps.aa.pending))));
    }

    /* A patch applied this boot without a restart pending, which may still want one for the map: Restart
     * head unit is offered (patchd takes it then). */
    restartOffered() {
        const ps = this.patchStatus;
        return !!(ps && ps.offered) && !this.restartNeeded();
    }

    restartRequested() {
        const r = this.patchStatus && this.patchStatus.restart;
        return this._restartRequested || !!(r && r.state === 'restarting');
    }

    /* Minutes until the restart limit takes a request again, or 0. */
    _restartWaitMin() {
        const r = this.patchStatus && this.patchStatus.restart;
        const ms = r && r.possibleAt ? r.possibleAt - Date.now() : 0;
        return ms > 0 ? Math.ceil(ms / 60000) : 0;
    }

    /* Restart head unit is taken: a change waits, nothing runs, the limit allows it. */
    canRestart() {
        return this.connectedPatch() && (this.restartNeeded() || this.restartOffered()) && !this.busy() && !this._restartWaitMin();
    }

    /* The restart's own row: under way, failed, or held by the limit; empty
     * when there is nothing to say. */
    restartText() {
        const r = (this.patchStatus && this.patchStatus.restart) || {};
        if (this.restartRequested()) {
            return t('Restart: {0}', t('In progress'));
        }
        const wait = this._restartWaitMin();
        const held = wait && this.restartNeeded();
        if (r.state === 'failed') {
            const failed = t('Failed, {0}', t(RESTART_FAILED[r.code] || RESTART_FAILED.error));
            return t('Restart: {0}', held ? t('{0} — possible in {1} min', failed, wait) : failed);
        }
        return held ? t('Restart: {0}', t('Possible in {0} min', wait)) : '';
    }

    requestRestart() {
        if (this.canRestart()) {
            this._restartRequested = true;
            this.patch.send({ cmd: 'reboot' });
            this.emit('change');
        }
    }

    /* ---- capture ---- */
    canCapture() {
        return this.connectedPatch() && !this.restartRequested() && this.captureState.state !== 'closing';
    }

    capture() {
        if (this.canCapture()) {
            const active = ['opening', 'open'].includes(this.captureState.state);
            this.patch.send({ cmd: active ? 'capture-stop' : 'capture-start' });
        }
    }

    captureButtonText() {
        return ['opening', 'open'].includes(this.captureState.state) ? t('Stop capture') : t('Start capture');
    }

    captureText() {
        const s = this.captureState;
        const value = s.state === 'unavailable' ? t('Unavailable') : s.state === 'open' ? t('On') : s.state === 'opening' ? t('Starting…')
            : s.state === 'closing' ? t('Stopping…') : s.error ? t('Failed') : t('Off');
        return t('Capture: {0}', value);
    }

    /* ---- internals ---- */
    /* A pending marker's action, or null; one with an earlier boot's id is
     * done. /dev/shm starts empty at every boot, so one without a boot id is
     * this boot's. */
    _marker(file) {
        let marker = null;
        try {
            marker = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch (e) {
            return null;
        }
        if (!marker || (marker.action !== 'apply' && marker.action !== 'revert')) {
            return null;
        }
        const boot = this._readText(this._bootIdPath).trim();
        return marker.boot && boot && marker.boot !== boot ? null : marker.action;
    }

    _readText(file) {
        try {
            return fs.readFileSync(file, 'utf8');
        } catch (e) {
            return '';
        }
    }

    /* A change once a time a status named has passed: the zoom spacing's
     * end, or the next minute of the restart limit. */
    _wake() {
        clearTimeout(this._wakeTimer);
        const ps = this.patchStatus;
        const now = Date.now();
        const at = [ps && ps.aa && ps.aa.changeAt, ps && ps.restart && ps.restart.possibleAt]
            .filter((t) => t > now)
            .map((t) => (t - now > 60000 ? now + ((t - now) % 60000 || 60000) : t));
        if (at.length) {
            this._wakeTimer = setTimeout(() => {
                this.emit('change');
                this._wake();
            }, Math.min.apply(null, at) - now + 50);
        }
    }

    /* patchd 0.8.0, which has no busy, restart or refused: its bare busy
     * status while a restart runs or a command is turned away, and its error
     * status for a failed restart, are the restart's state, not CarPlay's;
     * an Android Auto command it turns away (as busy or error) leaves
     * Android Auto's state as it was. */
    _fromOlder(msg, prev) {
        if (msg.restart || !prev) {
            return msg;
        }
        if (prev.aa && olderAaRefusal(msg)) {
            return Object.assign({}, msg, { aa: prev.aa });
        }
        if (msg.state === 'busy' && !msg.aa && /restart|another operation|stopping/.test(msg.reason || '')) {
            return /restarting the head unit/.test(msg.reason) ? Object.assign({}, prev, { restart: { state: 'restarting' } }) : prev;
        }
        if (msg.state === 'error' && /^reboot failed/.test(msg.reason || '')) {
            return Object.assign({}, msg, { state: prev.state, reason: prev.reason, restart: { state: 'failed', code: 'error' } });
        }
        return msg;
    }

    /* No status from patchd: no patch known in effect, no turn card asked for. */
    _forget() {
        this.captureState = { state: 'unavailable' };
        this._restartRequested = false;
        this.patchStatus = null;     /* the patch daemon's last status while connected */
        this._inEffect = { carplay: false, androidAuto: false };
        this._cardAsked = null;      /* the turn card an aa-card change asked for, while it runs */
        this._viewInFlight = 0;      /* carplay-view changes sent and not yet answered */
        this._coloursAsked = null;
        this._sameViewAsked = null;
    }

    /* From a status outside a change (neither busy nor an error): which
     * patch is in effect. While an Android Auto change waits for the next
     * head-unit start, what the running aapd runs (runDpi: null for none);
     * a patchd that does not say leaves it as it was. */
    _noteInEffect() {
        const ps = this.patchStatus;
        if (ps.state !== 'busy' && ps.state !== 'error' && ps.busy !== 'carplay') {
            this._inEffect.carplay = ps.state === 'patched' && !this.pending();
        }
        const aa = ps.aa;
        if (aa && aa.state !== 'busy' && aa.state !== 'error') {
            this._inEffect.androidAuto = !aa.pending ? aa.state === 'patched'
                : aa.runDpi !== undefined ? aa.runDpi !== null : this._inEffect.androidAuto;
        }
    }

    /* The asked turn card goes when its change ends: a status of Android
     * Auto that is not busy (the card on disk then shows, after a failure
     * too), or patchd 0.8.0's turn-away. */
    _noteCardAsked(msg) {
        if (msg.aa && (msg.aa.state !== 'busy' || olderAaRefusal(msg))) {
            this._cardAsked = null;
        }
    }

    _onRender(msg) {
        if (msg.ev === 'status') {
            // a render (re)started with the HUD map on while another app holds the HUD: off again
            if (this._yield && msg.hud === 1) {
                this._heldHud = true;
                this.render.send({ cmd: 'hud', on: '0' });
            }
            if (this._heldHud && msg.hud === 0) {
                msg = Object.assign({}, msg, { hud: 1, hud_state: 'yielded' });
            }
            this.renderStatus = msg;
            this._noteAway(msg);
            if (this._askedShownOn && this._askedShownOn === shownOnOf(msg)) {
                this._askedShownOn = null;
            }
            if (this._askedHud != null && msg.hud_width_pct === this._askedHud) {
                clearTimeout(this._askedHudTimer);
                this._askedHud = null;
            }
            if (this._askedBright != null && msg.hud_brightness_pct === this._shown(this._askedBright)) {
                clearTimeout(this._askedBrightTimer);
                this._askedBright = null;
            }
            // the render shows the brightness chosen (kept by the app; the render's first one when none is), at night
            // that less HUD_NIGHT_DROP: a render started again (the saved one) or left dimmed by the app's last run is
            // set right
            const bp = msg.hud_brightness_pct;
            if (typeof bp === 'number' && this._askedBright == null) {
                if (this._day() == null) {
                    this._setDay(bp);
                }
                // sent once: the statuses before the render shows it ask nothing more
                const want = this._shown(this._day());
                if (bp === want) {
                    this._sentBright = null;
                } else if (this._sentBright !== want) {
                    this._sentBright = want;
                    this.render.send({ cmd: 'hud', hud_brightness_pct: String(want) });
                }
            }
            if (this._askedPos && msg.hud_x === this._askedPos[0] && msg.hud_y === this._askedPos[1]) {
                this._askedPos = null;
            }
            this.emit('change');
        }
    }

    _onPatch(msg) {
        if (msg.ev === 'capture') {
            this.captureState = msg.capture;
            this.emit('change');
        } else if (msg.ev === 'status') {
            /* A map-only event (no aa) keeps the last Android Auto status. */
            const prev = this.patchStatus;
            const status = this._fromOlder(msg, prev);
            this.patchStatus = !status.aa && prev && prev.aa ? Object.assign({}, status, { aa: prev.aa }) : status;
            this._noteInEffect();
            this._noteCardAsked(msg);
            // Reinstall patch: the original back, Patch
            if (this._reapply && this.patchStatus.state === 'error') {
                this._reapply = false;
            } else if (this._reapply && this.canEnable()) {
                this._reapply = false;
                this.enableMap();
            }
            this._wake();
            this.emit('change');
        } else if (/^(cluster|hud|hud-size|hud-pos|hud-brightness|hud-keep-shown)-reply$/.test(msg.ev)) {
            if (!msg.ok) {
                this._log.info(`patchd did not save the setting: ${msg.reason || 'refused'}`);
            }
        } else if (msg.ev === 'features-reply') {
            if (!msg.ok) {
                this._log.info(`patchd did not set the map's upload settings: ${msg.reason || 'refused'}`);
            } else if (msg.added && msg.added.length) {
                this._log.info(`waze-on-cluster: ${msg.added.join(', ')} on from its next start`);
            }
        } else if (msg.ev === 'carplay-view-reply') {
            if (!msg.ok) {
                this._log.info(`patchd did not save the CarPlay map view: ${msg.reason || 'refused'}`);
            }
            this._viewInFlight = Math.max(0, this._viewInFlight - 1);
            if (this._viewInFlight === 0) {
                this._coloursAsked = null;
                this._sameViewAsked = null;
            }
            if (msg.carplay_view && this.patchStatus) {
                this.patchStatus = Object.assign({}, this.patchStatus, { carplay_view: msg.carplay_view });
            }
            this.emit('change');
        } else if (msg.ev === 'reboot-reply') {
            /* A failed request's reason comes in the status that follows. */
            if (!msg.ok) {
                this._restartRequested = false;
            }
            this.emit('change');
        } else if (msg.ev === 'refused') {
            this._log.info(`patchd refused ${msg.cmd}: ${msg.reason}`);
            if (msg.cmd === 'carplay-view') {
                this._viewInFlight = Math.max(0, this._viewInFlight - 1);
                if (this._viewInFlight === 0) {
                    this._coloursAsked = null;
                    this._sameViewAsked = null;
                }
                this.emit('change');
            }
            if (msg.cmd === 'aa-card') {
                this._cardAsked = null;
                this.emit('change');
            }
        }
    }
}

module.exports = { HUD_NIGHT_DROP,
    WazeClusterControl, LineSocket,
    RENDER_PATH, PATCH_PATH, PENDING_PATH, AA_PENDING_PATH, BOOT_ID_PATH,
    SIZE, ZOOM_STEP, MAP_COLOURS, TURN_CARD_MODES, RESTART_FAILED, SHOWN_ON, HUD_SIZE_STEPS, HUD_BRIGHT_MIN, HUD_BRIGHT_STEP
};
