// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * Drives src/waze_cluster_control.js against tools/fakes.js.
 *
 *   node tools/test_control.js
 *
 * Covers: both sockets unreachable (the patch daemon not yet running);
 * CarPlay's Patch button / CarPlay's Remove patch button applying the one patch configuration; the map
 * following the stream with no command from the app, and an idle status
 * showing the stream's reason; a page opened while the
 * map is up reading its state, also when opened again;
 * the combined status line across patch and render state, ignoring extra
 * status fields and reading an unrecognised patch state as unknown; the
 * Patch button's prompt for a unit on an older safe area, and none from a daemon that
 * omits it; the status line a page renders on the link-up change, before the
 * first patch status arrives; the pending patch or removal (from the daemon,
 * or from its marker before the daemon runs) with Patch and Remove patch greyed; which
 * states offer Patch and Remove patch; a conflict the install left alone.
 * Android Auto: its line per state, the zoom and the phone's turn card with
 * the values on disk, marked only when the running one differs, none
 * without the patch, greyed through the spacing between changes, and its
 * pending patch from its marker before the daemon runs; markers from an
 * earlier boot are done. While any operation runs every operation is greyed
 * and sends nothing; a refused command changes neither section. A failed
 * restart: its own line and reason, the limit greying the button, CarPlay's
 * state as it was. The cluster map follows either side's patch in effect,
 * kept through a running or failed change; the turn card checkbox shows
 * the asked card while its change runs and the one on disk once it fails
 * or is refused. The capture's texts. The turn box switch: hidden by default, each toggle one guide command to the
 * render and the state as the render reports it, nothing known or sent
 * while closed or with a render that has no switch, nothing sent while the
 * cluster renderer holds the box shown. Where the map shows (the cluster,
 * the HUD, both or Off, from the cluster and from both, the HUD's size and
 * place refused while Off) and the HUD's size slider, place and
 * guard; an asked HUD size the render does not show goes after a moment,
 * on a failed save and on a render reconnect. CarPlay Wi-Fi: the band patchd reports, 5 GHz or 2.4 GHz, the
 * line under it on 2.4 GHz only, nothing while the band is unknown, from a
 * patchd before it, or with patchd gone.
 * The Logs page's client (src/logs_control.js): the socket absent before the
 * logs service runs, Save logs sending one save and the list, the address
 * and the status following the service, its errors, and closing.
 */
const assert = require('assert');
const fs = require('fs');
const { WazeClusterControl, SIZE, ZOOM_STEP, HUD_SIZE_STEPS } = require('../src/waze_cluster_control.js');
const { LogsControl } = require('../src/logs_control.js');
const { FakeRender, FakePatch, FakeLogs, RENDER_PAGE, RENDER_FPS } = require('./fakes.js');

/* short: macOS limits a socket path to 104 bytes */
const RSOCK = `/tmp/woc-r-${process.pid}.sock`;
const PSOCK = `/tmp/woc-p-${process.pid}.sock`;
const PENDING = `/tmp/woc-pending-${process.pid}.json`;
const LSOCK = `/tmp/woc-l-${process.pid}.sock`;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/* Resolves once check() holds, polling every 10 ms. */
function until(what, check) {
    const deadline = Date.now() + 1000;
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (check()) {
                resolve();
            } else if (Date.now() > deadline) {
                reject(new Error(`timed out waiting for ${what}`));
            } else {
                setTimeout(poll, 10);
            }
        };
        poll();
    });
}

function control() {
    return new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, pendingPath: PENDING, retryMs: 100 });
}

const tests = [];
function test(name, fn) {
    tests.push({ name, fn });
}

test('patch daemon unreachable: reported, not an error', async () => {
    /* Neither socket exists — the patch service has not come up yet. */
    const c = control();
    c.open();
    await until('patch absent', () => c.patch.link === 'absent');
    assert.strictEqual(c.statusText(), 'Status: Unavailable');
    assert.strictEqual(c.connectedPatch(), false);
    assert.strictEqual(c.connectedRender(), false);
    c.close();
});

test('explicit capture and early stop follow capture status without applying a patch', async (render, patch) => {
    const c=control();c.open();await until('connected',()=>c.connectedPatch());
    c.capture();await until('start sent',()=>patch.count('capture-start')===1);
    patch._broadcast({ev:'capture',capture:{state:'open'}});
    await until('capture ready',()=>c.captureButtonText()==='Stop capture');
    assert.strictEqual(c.captureText(), 'Capture: On');
    c.capture();await until('stop sent',()=>patch.count('capture-stop')===1);
    assert.strictEqual(patch.count('apply'),0);
    patch._broadcast({ev:'capture',capture:{state:'restore_failed',error:'daemon unavailable'}});
    await until('restore failure visible',()=>c.captureText()==='Capture: Failed');
    c.close();
});

test('a patch reconnect forgets an open or stopping capture until the next report', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    for (const state of ['open', 'closing']) {
        patch._broadcast({ ev: 'capture', capture: { state } });
        await until(state, () => c.captureState.state === state);
        patch.dropClients();
        await until('disconnected', () => !c.connectedPatch());
        assert.deepStrictEqual([c.captureText(), c.canCapture()], ['Capture: Unavailable', false]);
        await until('reconnected', () => c.connectedPatch());
        assert.deepStrictEqual([c.captureButtonText(), c.canCapture()], ['Start capture', true]);
        c.capture();
        await until('start sent', () => patch.count('capture-start') === 1);
        assert.strictEqual(patch.count('capture-stop'), 0);
        patch.received.length = 0;
    }
    c.close();
});

test('the turn card\'s line: what to set in the car while the render names a cluster setting as the cause; none otherwise or from a render without it',
    async (render) => {
        const c = control();
        c.open();
        await until('render status', () => c.renderStatus);
        assert.strictEqual(c.turnCardHint(), '', 'no cause: no line');
        for (const cause of ['off', 'assisted_driving_view']) {
            render.turnCardBlocked = cause;
            render.announce(render.state, render.reason);
            await until(cause, () => c.renderStatus.turn_card_blocked === cause);
            assert.strictEqual(c.turnCardHint(), 'Instrument cluster > Central display area: Map view or Route preview');
        }
        render.turnCardBlocked = 'something_newer';
        render.announce(render.state, render.reason);
        await until('a cause the app does not know', () => c.renderStatus.turn_card_blocked === 'something_newer');
        assert.strictEqual(c.turnCardHint(), '');
        render.turnCardBlocked = null;
        render.announce(render.state, render.reason);
        await until('cleared', () => c.renderStatus.turn_card_blocked === undefined);
        assert.strictEqual(c.turnCardHint(), '');
        c.close();
    });

test('connected, original: not patched', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.strictEqual(c.connectedPatch(), true);
    assert.strictEqual(c.connectedRender(), true);
    c.close();
});

test('CarPlay\'s Patch button applies the patch; patched line once done', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    c.enableMap();
    await until('applying', () => c.statusText() === 'Status: Patching…');
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'apply'), [{ cmd: 'apply', panel: 'high', mode: 'avb' }]);
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    c.close();
});

test('A unit on the older mid-panel patch is prompted to CarPlay\'s Patch button', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.announce('patched', 'mid', null);
    await until('update patch', () => c.statusText() === 'Status: Update needed');
    c.enableMap();
    await until('apply high', () => patch.count('apply') === 1);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'apply'), [{ cmd: 'apply', panel: 'high', mode: 'avb' }]);
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    c.close();
});

test('the map follows the stream; the app sends the render nothing for it', async (render, patch) => {
    const c = control();
    const seen = [];
    c.on('change', () => seen.push(c.mapText()));
    c.open();
    await until('connected', () => c.connectedRender());
    patch.announce('patched', 'high', null);
    await until('patched idle', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    render.stream(true);
    await until('showing', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    assert(seen.includes('Cluster map: Starting…'), `map lines rendered on change: ${JSON.stringify(seen)}`);
    render.stream(false);
    await until('stream stopped', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    render.announce('idle', 'Stream lost');
    await until('idle with the stream\'s reason', () => c.mapText() === 'Cluster map: Stream lost' && c.statusText() === 'Status: Patched');
    assert.deepStrictEqual(render.received, [], 'no command to the render');
    assert.strictEqual(c.show, undefined);
    assert.strictEqual(c.stop, undefined);
    /* The DLT capture window is the Capture button's alone. */
    assert(!patch.received.some((m) => m.cmd === 'capture-start'), 'the stream does not arm capture');
    assert.strictEqual(SIZE, '1088x480');
    c.close();
});

test('BMW\'s own route: both maps hidden while it guides, back after; nothing sent, Show on kept', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    c.showOn('both');
    await until('both', () => render.cluster === 1 && render.hud === 1 && c.renderStatus.hud === 1 &&
        /^Cluster map: Showing/.test(c.mapText()) && c.hudText() === 'HUD map: Showing');
    render.received.length = 0;
    render.bmwRoute = true;
    render.stream(true);
    await until('hidden', () => c.mapText() === 'Cluster map: Hidden while BMW navigation guides' &&
        c.hudText() === 'HUD map: Hidden while BMW navigation guides');
    assert.strictEqual(c.shownOn(), 'both', 'Show on as chosen');
    render.bmwRoute = false;
    render.stream(true);
    await until('back', () => /^Cluster map: Showing/.test(c.mapText()) && c.hudText() === 'HUD map: Showing');
    c.showOn('cluster');
    await until('the cluster', () => render.hud === 0 && c.hudText() === 'HUD map: Off');
    render.bmwRoute = true;
    render.stream(true);
    await until('the cluster hidden, the HUD off', () => c.mapText() === 'Cluster map: Hidden while BMW navigation guides' &&
        c.hudText() === 'HUD map: Off');
    assert(!render.received.some((m) => m.cmd === 'guide'), 'nothing about the turn box sent');
    c.close();
});

test('the turn box switch: hidden by default, toggled through the render, shown as the render says', async (render, patch) => {
    const c = control();
    c.open();
    await until('render status', () => c.hideGuidance() === true);
    c.toggleGuidance();
    await until('shown', () => c.hideGuidance() === false);
    assert.deepStrictEqual(render.received, [{ cmd: 'guide', hide: 0 }]);
    c.toggleGuidance();
    await until('hidden again', () => c.hideGuidance() === true);
    assert.deepStrictEqual(render.received[1], { cmd: 'guide', hide: 1 });
    c.close();
    assert.strictEqual(c.hideGuidance(), null, 'closed: not known');
    c.toggleGuidance();
    await sleep(50);
    assert.strictEqual(render.received.length, 2, 'nothing sent while closed');
});

test('the turn box held off by the cluster renderer: unavailable, nothing sent', async (render, patch) => {
    render.guideDisabled = 1;
    const c = control();
    c.open();
    await until('render status', () => c.renderStatus);
    assert.strictEqual(c.guidanceUnavailable(), true);
    c.toggleGuidance();
    await sleep(50);
    assert.deepStrictEqual(render.received, []);
    render.guideDisabled = 0;
    render.announce('idle', null);
    await until('available again', () => c.guidanceUnavailable() === false);
    c.close();
});

test('a render without the switch: not known, nothing sent', async (render, patch) => {
    render.hide = null;
    const c = control();
    c.open();
    await until('render status', () => c.renderStatus);
    assert.strictEqual(c.hideGuidance(), null);
    c.toggleGuidance();
    await sleep(50);
    assert.deepStrictEqual(render.received, []);
    c.close();
});

test('the cluster map: on while CarPlay or Android Auto runs its patch, a change waiting for the restart or not, either one', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa() && c.connectedRender());
    const D = [150, 400, 10];
    patch.aa = { state: 'original', density: 180, densities: D };
    patch.announce('original', null, null);
    await until('both off', () => c.statusText() === 'Status: Not patched' && c.aaStatusText() === 'Status: Not patched');
    assert.strictEqual(c.mapText(), 'Cluster map: Off');
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, densities: D };
    patch.announce('original', null, null);
    await until('Android Auto alone', () => c.aaStatusText() === 'Status: Patched');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone');
    render.stream(true);
    await until('showing', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    const SHOWING = `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`;
    /* A Zoom waiting over the running patch: aapd still draws the map. */
    patch.aa = { state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 170, diskCard: 'shown', density: 170, densities: D, runDpi: 180, runCard: 'shown' };
    patch.announce('original', null, null);
    await until('zoom pending', () => c.aaStatusText() === 'Status: Patched after restart' && c.zoomText() === 'Zoom: 170 dpi (after restart)');
    assert.strictEqual(c.mapText(), SHOWING, 'the running patch draws the map while a Zoom waits');
    /* Remove patch waiting over the running patch: the map stays until the restart. */
    patch.aa = { state: 'unknown', pending: 'revert', aapd: 'deferred', density: 170, densities: D, runDpi: 180, runCard: 'shown' };
    patch.announce('original', null, null);
    await until('removal pending', () => c.aaStatusText() === 'Status: Removed after restart');
    assert.strictEqual(c.mapText(), SHOWING, 'the running patch draws the map while Remove patch waits');
    /* A patchd that does not say what runs: as it was. */
    patch.aa = { state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 170, diskCard: 'shown', density: 170, densities: D };
    patch.announce('original', null, null);
    await until('pending, run unknown', () => c.aaStatusText() === 'Status: Patched after restart' && !('runDpi' in c.aa()));
    assert.strictEqual(c.mapText(), SHOWING, 'unknown run: as it was');
    /* Patch waiting over a stock aapd: nothing draws the map until the restart. */
    patch.aa = { state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 180, diskCard: 'shown', density: 180, densities: D, runDpi: null, runCard: null };
    patch.announce('original', null, null);
    await until('patch pending over stock', () => c.mapText() === 'Cluster map: Off');
    c.close();
});

test('the cluster map stays while a change runs or fails on the side in effect, the other unpatched', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa() && c.connectedRender());
    const D = [150, 400, 10];
    const aaOn = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: D };
    const send = (extra) => patch._broadcast(Object.assign(patch._status(), extra));
    /* Android Auto alone */
    send({ state: 'original', aa: aaOn });
    await until('Android Auto alone', () => c.mapText() === 'Cluster map: Waiting for the phone');
    send({ state: 'original', busy: 'aa', aa: Object.assign({}, aaOn, { state: 'busy', reason: 'applying' }) });
    await until('busy', () => c.aaStatusText() === 'Status: Patching…');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone', 'Android Auto busy');
    send({ state: 'original', aa: Object.assign({}, aaOn, { state: 'error', reason: 'Command failed' }) });
    await until('failed', () => c.aaStatusText() === 'Status: Failed — press Patch to try again');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone', 'Android Auto failed, no status after it');
    /* CarPlay alone */
    send({ state: 'patched', panel: 'high', aa: { state: 'original', density: 180, densities: D } });
    await until('CarPlay alone', () => c.aaStatusText() === 'Status: Not patched' && c.statusText() === 'Status: Patched');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone');
    send({ state: 'busy', busy: 'carplay', aa: { state: 'original', density: 180, densities: D } });
    await until('CarPlay busy', () => c.statusText() === 'Status: Patching…');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone', 'CarPlay busy');
    send({ state: 'error', reason: 'remount rw: EBUSY', aa: { state: 'original', density: 180, densities: D } });
    await until('CarPlay failed', () => c.statusText() === 'Status: Failed — press Patch to try again');
    assert.strictEqual(c.mapText(), 'Cluster map: Waiting for the phone', 'CarPlay failed');
    /* a Patch the conflict refused: the conflict, in the words both sections use */
    send({ state: 'error', reason: 'carplay was modified by something else', conflict: 'carplay was modified by something else',
        aa: { state: 'original', density: 180, densities: D } });
    await until('CarPlay refused', () => c.statusText() === 'Status: Changed by another tool');
    send({ state: 'original', aa: { state: 'error', reason: 'aapd was modified by something else', conflict: 'aapd was modified by something else', density: 180, densities: D } });
    await until('Android Auto refused', () => c.aaStatusText() === 'Status: Changed by another tool');
    /* a Patch whose plan failed its own check: refused for this build */
    send({ state: 'error', reason: 'not patchable: the edited image does not verify (sink)', aa: { state: 'original', density: 180, densities: D } });
    await until('CarPlay not patchable', () => c.statusText() === 'Status: Not supported — this CarPlay version');
    send({ state: 'original', aa: { state: 'original', density: 180, densities: D } });
    await until('both off', () => c.mapText() === 'Cluster map: Off');
    c.close();
});

test('the turn card checkbox: the asked card until its change ends; the one on disk after a failure or a refusal', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const D = [150, 400, 10];
    /* an earlier change failed: patchd keeps its error on every status, busy ones too */
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: D, error: 'saving the choice failed' };
    patch.holdAa = true;
    patch.announce('patched', 'high', null);
    await until('shown', () => c.canToggleCard() && c.cardHidden() === false);
    c.toggleCard();
    await until('busy', () => c.aa().state === 'busy');
    await sleep(50);
    assert.deepStrictEqual([c.aa().diskCard, c.cardHidden()], ['shown', true], 'the asked card while the change runs, the earlier error notwithstanding');
    patch.releaseAa();
    await until('done', () => c.aa().pending === 'apply' && c.aa().diskCard === 'hidden');
    assert.strictEqual(c.cardHidden(), true, 'the card on disk once it ends');
    /* a change that fails: the card on disk again */
    c.toggleCard();
    await until('busy again', () => c.aa().state === 'busy');
    assert.strictEqual(c.cardHidden(), false, 'asked: shown');
    patch.releaseAa('writing aa-crop.env: EACCES');
    await until('failed', () => c.aa().state === 'error');
    assert.strictEqual(c.cardHidden(), true, 'failed: hidden, as on disk');
    patch.holdAa = false;
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'hidden', density: 180, card: 'hidden', densities: D };
    patch.announce('patched', 'high', null);
    await until('idle', () => c.canToggleCard() && !c.aa().error);
    /* a refusal: the card on disk */
    patch.busy = true;
    c.toggleCard();
    assert.strictEqual(c.cardHidden(), false);
    await until('refused', () => c.cardHidden() === true);
    patch.busy = false;
    /* patchd 0.8.0 turns it away with a busy Android Auto status */
    patch.mute = true;
    c.toggleCard();
    assert.strictEqual(c.cardHidden(), false);
    await sleep(50);
    patch._broadcast(Object.assign(patch._status(), { restart: undefined, busy: undefined,
        aa: { state: 'busy', reason: 'another operation is running', density: 180, densities: D } }));
    await until('0.8.0 refusal', () => c.cardHidden() === true);
    patch.mute = false;
    c.close();
});

test('another app holds the HUD: the map leaves it in the render alone, reads as given, comes back after; patchd keeps the choice', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    await until('the cluster', () => c.shownOn() === 'cluster');
    c.showOn('both');
    await until('both', () => render.hud === 1 && c.shownOn() === 'both' && c.hudText() === 'HUD map: Showing');
    render.received.length = 0;
    c.yieldHud(true);
    await until('given', () => render.hud === 0 && c.shownOn() === 'both' && c.hudText() === 'HUD map: Given to another app');
    // a choice made meanwhile is saved; the HUD stays given
    c.showOn('cluster');
    await until('the cluster', () => c.shownOn() === 'cluster' && c.hudText() === 'HUD map: Off');
    c.showOn('both');
    await until('both, given', () => c.shownOn() === 'both' && c.hudText() === 'HUD map: Given to another app');
    assert.strictEqual(render.hud, 0, 'still off in the render');
    // a render that starts again with the HUD on: off again
    render.hud = 1;
    render.announce(render.state, render.reason);
    await until('off again', () => render.hud === 0 && c.hudText() === 'HUD map: Given to another app');
    c.yieldHud(false);
    await until('back', () => render.hud === 1 && c.hudText() === 'HUD map: Showing');
    assert(render.received.every((m) => m.cmd !== 'hud' || m.on !== undefined), 'only on and off');
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'hud').map((m) => m.on), [1, 0, 1], 'patchd saves the choices only');
    c.close();
});

test('where the map shows: the cluster by default; the HUD and both through the render, patchd saves each change; Off for neither', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    await until('the cluster', () => c.shownOn() === 'cluster' && /^Cluster map: Showing/.test(c.mapText()) && c.hudText() === 'HUD map: Off');
    assert(c.canChooseShownOn() && !c.canChangeHudSize() && !c.canCentreHud(), 'only the choice while the HUD is off');
    c.setHudSizeStep(6);
    c.moveHud('left');
    c.showOn('cluster');
    c.showOn('neither');
    assert.deepStrictEqual(render.received, [], 'nothing sent: the HUD off, the choice as it is, no such choice');
    c.showOn('hud');
    assert.deepStrictEqual([c.shownOn(), c.clusterOn(), c.hudOn()], ['hud', false, true], 'chosen at once, before the render answers');
    await until('the HUD alone', () => render.hud === 1 && render.cluster === 0 && c.renderStatus.hud === 1 &&
        c.hudText() === 'HUD map: Showing' && c.mapText() === 'Cluster map: Off');
    assert.deepStrictEqual(render.received, [{ cmd: 'hud', on: '1' }, { cmd: 'cluster', on: '0' }], 'the HUD on before the cluster off');
    assert(c.canChangeHudSize(), 'the size and place while on');
    c.showOn('both');
    await until('both', () => render.cluster === 1 && c.shownOn() === 'both' && /^Cluster map: Showing/.test(c.mapText()));
    c.showOn('cluster');
    await until('the cluster again', () => render.hud === 0 && c.shownOn() === 'cluster' && c.hudText() === 'HUD map: Off');
    assert.deepStrictEqual(render.received.slice(2), [{ cmd: 'cluster', on: '1' }, { cmd: 'hud', on: '0' }], 'only what changes');
    await until('each saved', () => patch.received.filter((m) => /^(cluster|hud)$/.test(m.cmd)).length === 4);
    assert.deepStrictEqual(patch.received.filter((m) => /^(cluster|hud)$/.test(m.cmd)),
        [{ cmd: 'hud', on: 1 }, { cmd: 'cluster', on: 0 }, { cmd: 'cluster', on: 1 }, { cmd: 'hud', on: 0 }]);
    /* Off: the cluster off, the HUD stays off, nothing else sent; the stock map back */
    render.received.length = 0;
    patch.received.length = 0;
    c.showOn('off');
    assert.deepStrictEqual([c.shownOn(), c.clusterOn(), c.hudOn()], ['off', false, false], 'Off at once, before the render answers');
    await until('off', () => render.cluster === 0 && render.hud === 0 && c.renderStatus.cluster === 0 && c.mapText() === 'Cluster map: Off');
    assert.deepStrictEqual(render.received, [{ cmd: 'cluster', on: '0' }], 'only the cluster off');
    await until('off saved', () => patch.received.some((m) => m.cmd === 'cluster'));
    assert.deepStrictEqual(patch.received.filter((m) => /^(cluster|hud)$/.test(m.cmd)), [{ cmd: 'cluster', on: 0 }]);
    assert(c.hudText() === 'HUD map: Off' && c.canChooseShownOn() && !c.canChangeHudSize() && !c.canCentreHud(), 'Off: the choice, not the HUD\'s size and place');
    c.showOn('off');
    c.setHudSizeStep(6);
    c.moveHud('left');
    await sleep(50);
    assert.deepStrictEqual(render.received, [{ cmd: 'cluster', on: '0' }], 'Off again, the HUD\'s size and place: nothing sent');
    /* both, then Off from both: each display off, both saved */
    c.showOn('both');
    await until('both from off', () => render.cluster === 1 && render.hud === 1 && c.shownOn() === 'both' && c.renderStatus.hud === 1);
    render.received.length = 0;
    patch.received.length = 0;
    c.showOn('off');
    await until('off from both', () => render.cluster === 0 && render.hud === 0 && c.renderStatus.cluster === 0 && c.renderStatus.hud === 0 &&
        c.shownOn() === 'off' && c.mapText() === 'Cluster map: Off' && c.hudText() === 'HUD map: Off');
    assert.deepStrictEqual(render.received, [{ cmd: 'cluster', on: '0' }, { cmd: 'hud', on: '0' }], 'both off');
    await until('both saved', () => patch.received.filter((m) => /^(cluster|hud)$/.test(m.cmd)).length === 2);
    assert.deepStrictEqual(patch.received.filter((m) => /^(cluster|hud)$/.test(m.cmd)), [{ cmd: 'cluster', on: 0 }, { cmd: 'hud', on: 0 }]);
    c.showOn('cluster');
    await until('the cluster from off', () => render.cluster === 1 && render.hud === 0 && c.shownOn() === 'cluster' &&
        /^Cluster map: Showing/.test(c.mapText()));
    /* a render on neither from its own configuration reads as Off, a choice still to make */
    render.cluster = 0;
    render.announce(render.state, render.reason);
    await until('neither', () => c.shownOn() === 'off' && c.canChooseShownOn());
    c.close();
    assert(!c.canChooseShownOn(), 'no choice while the render is not connected');
    assert.deepStrictEqual([c.shownOn(), c.hudText()], [null, 'HUD map: Unavailable']);
});

test('the HUD disabled by the cluster renderer: Disabled after errors, the size and place greyed, the choice kept', async (render, patch) => {
    render.hud = 1;
    render.hudState = 'disabled';
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.renderStatus);
    render.stream(true);
    await until('disabled', () => c.hudText() === 'HUD map: Disabled after errors');
    assert(c.shownOn() === 'both' && c.canChooseShownOn() && !c.canChangeHudSize() && !c.canCentreHud());
    c.setHudSizeStep(6);
    assert(!render.received.some((m) => m.cmd === 'hud'), 'no size sent while disabled');
    c.showOn('cluster');
    await until('the cluster', () => render.hud === 0 && c.shownOn() === 'cluster');
    c.showOn('both');
    await until('both again', () => render.received.filter((m) => m.cmd === 'hud').length === 2 && render.hud === 1);
    await until('still disabled', () => c.hudText() === 'HUD map: Disabled after errors');
    c.close();
});

test('the HUD map size as a slider: 5 % steps from 30 to 85 %, Standard at the step below its ~57 %', async (render, patch) => {
    render.hud = 1;
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    render.stream(true);
    await until('on', () => c.renderStatus && c.canChangeHudSize());
    assert.deepStrictEqual([c.hudSizeText(), c.hudSizeStep()], ['Size: Standard', 5], 'Standard at 55 %');
    c.setHudSizeStep(6);
    assert.deepStrictEqual([c.hudSizeText(), c.hudSizeStep()], ['Size: 60 %', 6], 'shown at once');
    await until('60 %', () => render.hudWidth === 60 && c.renderStatus.hud_width_pct === 60);
    c.setHudSizeStep(HUD_SIZE_STEPS);
    await until('85 %', () => c.renderStatus.hud_width_pct === 85 && c.hudSizeStep() === HUD_SIZE_STEPS);
    c.setHudSizeStep(0);
    await until('30 %', () => c.renderStatus.hud_width_pct === 30 && c.hudSizeText() === 'Size: 30 %');
    [-1, HUD_SIZE_STEPS + 1, 2.5, '3', 0].forEach((step) => c.setHudSizeStep(step));
    c.setHudSizeStep(1);
    await until('next step received on both sockets', () => render.hudWidth === 35 && patch.map.hud_width_pct === 35);
    assert.deepStrictEqual(render.received.map((m) => m.hud_width_pct), ['60', '85', '30', '35']);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'hud-size').map((m) => m.hud_width_pct), [60, 85, 30, 35]);
    c.close();
    assert.deepStrictEqual([c.hudSizeText(), c.hudSizeStep()], ['Size: —', null], 'nothing known while closed');
});

test('the turn card over the fullscreen map: asked while the render says otherwise, once; greyed for a render without it',
    async (render, patch) => {
    const c = control();
    c.open();
    await until('render status', () => c.renderStatus && c.canHostCard());
    c.hostCard(false);
    assert.strictEqual(render.count('turn_card_hosted'), 0, 'off as the render has it: nothing sent');
    c.hostCard(true);
    c.hostCard(true);
    await until('on', () => c.renderStatus.turn_card_hosted === 1);
    assert.deepStrictEqual(render.received.filter((m) => m.cmd === 'turn_card_hosted'), [{ cmd: 'turn_card_hosted', on: '1' }], 'asked once');
    c.hostCard(true);
    c.hostCard(false);
    await until('off', () => c.renderStatus.turn_card_hosted === 0);
    assert.strictEqual(render.count('turn_card_hosted'), 2, 'on, then off');
    c.hostCard(true, 598);
    await until('on under the map', () => c.renderStatus.turn_card_hosted === 1);
    assert.deepStrictEqual(render.received.filter((m) => m.cmd === 'turn_card_hosted').pop(), { cmd: 'turn_card_hosted', on: '1', below_y: '598' },
        'the Bottom card\'s place asked with it');
    c.hostCard(true, 598);
    assert.strictEqual(render.count('turn_card_hosted'), 3, 'where it is already: nothing sent');
    c.hostCard(true, 624);
    await until('moved', () => render.count('turn_card_hosted') === 4);
    assert.strictEqual(render.received.filter((m) => m.cmd === 'turn_card_hosted').pop().below_y, '624', 'the info bar moved: asked again');
    render.cardHosted = null;
    render.announce(render.state, render.reason);
    await until('a render without it', () => !c.canHostCard());
    c.hostCard(true);
    assert.strictEqual(render.count('turn_card_hosted'), 4, 'nothing sent to a render without it');
    c.close();
});

test('the HUD map over BMW\'s pop-ups: gives way by default; a flip goes to the render and patchd, the render\'s status shows it; ' +
    'greyed while the HUD is off and for a render without it', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    render.stream(true);
    await until('the HUD off', () => c.renderStatus && c.hudOn() === false);
    assert.deepStrictEqual([c.hudKeepShown(), c.canKeepHud()], [false, false], 'giving way, greyed while the HUD is off');
    c.toggleHudKeep();
    render.hud = 1;
    render.announce(render.state, render.reason);
    await until('on', () => c.canKeepHud());
    assert.strictEqual(render.received.filter((m) => m.hud_keep_shown !== undefined).length, 0, 'nothing sent while greyed');
    c.toggleHudKeep();
    await until('kept shown', () => c.hudKeepShown() === true && render.hudKeep === 1);
    await until('saved', () => patch.map.hud_keep_shown === 1);
    c.toggleHudKeep();
    await until('gives way again', () => c.hudKeepShown() === false && patch.map.hud_keep_shown === 0);
    assert.deepStrictEqual(render.received.filter((m) => m.hud_keep_shown !== undefined), [{ cmd: 'hud', hud_keep_shown: '1' }, { cmd: 'hud', hud_keep_shown: '0' }]);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'hud-keep-shown'), [{ cmd: 'hud-keep-shown', on: 1 }, { cmd: 'hud-keep-shown', on: 0 }]);
    render.hudKeep = null;
    render.announce(render.state, render.reason);
    await until('a render without it', () => c.hudKeepShown() === null && !c.canKeepHud());
    c.close();
});


test('the HUD map brightness: 10 % a step from 10 to 100 %, the render at once, patchd saves it; none from a tool before it', async (render, patch) => {
    render.hud = 1;
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    render.stream(true);
    await until('on', () => c.renderStatus && c.canChangeHudSize());
    assert.deepStrictEqual([c.hudBrightnessText(), c.canChangeHudBrightness(1), c.canChangeHudBrightness(-1)], ['Brightness: 100 %', false, true],
        'full by default: no brighter');
    c.stepHudBrightness(-1);
    assert.strictEqual(c.hudBrightnessText(), 'Brightness: 90 %', 'shown at once');
    await until('90 %', () => render.hudBrightness === 90 && c.renderStatus.hud_brightness_pct === 90);
    for (let i = 0; i < 9; i++) c.stepHudBrightness(-1);
    await until('down to 10 %', () => c.renderStatus.hud_brightness_pct === 10 && !c.canChangeHudBrightness(-1));
    const sent = render.received.length;
    c.stepHudBrightness(-1);
    assert.strictEqual(render.received.length, sent, 'nothing sent below 10 %');
    c.stepHudBrightness(1);
    await until('saved by patchd, each step', () => patch.received.filter((m) => m.cmd === 'hud-brightness').map((m) => m.hud_brightness_pct).slice(-2).join() === '10,20');
    render.hud = 0;
    render.announce(render.state, render.reason);
    await until('the HUD off: not changed', () => !c.canChangeHudBrightness(1) && !c.canChangeHudBrightness(-1));
    c.close();
    render.hudBrightness = null;
    render.hud = 1;
    const d = control();
    d.open();
    await until('a tool before it', () => d.renderStatus && d.canChangeHudSize());
    assert.deepStrictEqual([d.hudBrightnessText(), d.canChangeHudBrightness(-1)], ['Brightness: —', false], 'a tool before it: unknown, not offered');
    d.close();
});

test('at night the HUD map is 30 points darker in the render only: the chosen brightness shown, saved and stepped', async (render, patch) => {
    render.hud = 1;
    render.hudBrightness = 80;
    let kept = null;
    const c = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, pendingPath: PENDING, retryMs: 100,
        dayBright: { get: () => kept, set: (v) => { kept = v; } } });
    c.open();
    render.stream(true);
    await until('80 %', () => c.renderStatus && c.canChangeHudSize() && c.hudBrightness() === 80 && kept === 80);
    const saves = () => patch.received.filter((m) => m.cmd === 'hud-brightness').length;
    const saved = saves();
    c.nightDim(true);
    await until('night: 50 % in the render', () => render.hudBrightness === 50 && c.renderStatus.hud_brightness_pct === 50);
    assert.deepStrictEqual([c.hudBrightnessText(), saves()], ['Brightness: 80 %', saved], 'the chosen one shown, nothing saved');
    c.stepHudBrightness(-1);
    await until('70 % chosen: 40 % at night', () => render.hudBrightness === 40);
    assert.deepStrictEqual([c.hudBrightnessText(), kept, patch.received.filter((m) => m.cmd === 'hud-brightness').slice(-1)[0].hud_brightness_pct],
        ['Brightness: 70 %', 70, 70], 'the chosen 70 % kept and saved');
    for (let i = 0; i < 5; i++) c.stepHudBrightness(-1);
    await until('20 % chosen: never under 10 % at night', () => kept === 20 && render.hudBrightness === 10);
    c.stepHudBrightness(1); c.stepHudBrightness(1); c.stepHudBrightness(1); c.stepHudBrightness(1); c.stepHudBrightness(1);
    await until('70 % again', () => kept === 70 && render.hudBrightness === 40);
    // a render started again shows the saved 70 %: dimmed again
    render.hudBrightness = 70;
    render.announce(render.state, render.reason);
    await until('the saved one dimmed again', () => render.hudBrightness === 40);
    c.nightDim(false);
    await until('day: 70 %', () => render.hudBrightness === 70 && c.hudBrightnessText() === 'Brightness: 70 %');
    c.close();
    // the app started again by day with the render left dimmed by its last run: the chosen one back
    render.hudBrightness = 40;
    const d = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, pendingPath: PENDING, retryMs: 100,
        dayBright: { get: () => kept, set: (v) => { kept = v; } } });
    d.open();
    await until('70 % again', () => render.hudBrightness === 70 && d.hudBrightness() === 70);
    // statuses before the render shows it: sent once
    render.hudBrightness = 40;
    render.received.length = 0;
    const apply = render.received.push;
    render.received.push = function (m) { if (m.hud_brightness_pct !== undefined) render.hudBrightness = 40; return apply.call(this, m); };
    for (let i = 0; i < 5; i++) render.announce(render.state, render.reason);
    await until('asked', () => render.received.length > 0);
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(render.received.filter((m) => m.hud_brightness_pct !== undefined).length, 1, 'one brightness sent for 5 statuses');
    delete render.received.push;
    d.close();
});

test('an asked HUD size the render does not show: the render\'s own after a moment, at once on a render reconnect; ' +
    'the same step taken again', async (render, patch) => {
    render.hud = 1;
    render.hudWidth = 50;
    const c = control();
    c.open();
    await until('on', () => c.renderStatus && c.canChangeHudSize() && c.hudSizeText() === 'Size: 50 %');
    /* a render that takes no size */
    const take = render._onCommand.bind(render);
    render._onCommand = (msg) => (msg.cmd === 'hud' && msg.hud_width_pct !== undefined ? render.received.push(msg) : take(msg));
    const asked = () => render.received.filter((m) => m.cmd === 'hud' && m.hud_width_pct !== undefined).length;
    c.setHudSizeStep(6);
    assert.strictEqual(c.hudSizeText(), 'Size: 60 %', 'shown at once');
    await until('the render\'s own again', () => c.hudSizeText() === 'Size: 50 %');
    c.setHudSizeStep(6);
    assert.strictEqual(c.hudSizeText(), 'Size: 60 %');
    await until('the same step taken again', () => asked() === 2);
    let t0 = Date.now();
    render.dropClients();
    await until('the render reconnecting: nothing asked kept', () => c.hudSizeText() === 'Size: —');
    assert(Date.now() - t0 < 250, 'at once, not after the wait');
    await until('the render\'s own after it reconnects', () => c.hudSizeText() === 'Size: 50 %');
    c.setHudSizeStep(6);
    await until('taken again after the reconnect', () => asked() === 3);
    c.close();
    assert.deepStrictEqual([c.hudSizeText(), c.hudSizeStep()], ['Size: —', null], 'nothing asked kept while closed');
});

test('disconnect clears an unconfirmed HUD move and close clears an unconfirmed Show on choice', async (render, patch) => {
    render.hud = patch.map.hud = 1;
    const c = control();
    c.open();
    await until('HUD ready', () => c.canMoveHud('right'));
    render.once('command', () => render.dropClients());
    c.moveHud('right');
    assert.strictEqual(c.hudPositionText(), 'Position: 10 px right');
    await until('disconnected', () => !c.connectedRender());
    assert.strictEqual(c.hudPositionText(), 'Position: —');
    await until('render position restored', () => c.canChooseShownOn() && c.hudPositionText() === 'Position: 10 px right');
    c.showOn('cluster');
    assert.strictEqual(c.shownOn(), 'cluster');
    c.close();
    assert.strictEqual(c.shownOn(), null);
});

test('the HUD map position: 10 px a press each way, Centre back; the render moves it and patchd saves it', async (render, patch) => {
    render.hud = 1;
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender() && c.connectedPatch());
    render.stream(true);
    await until('on', () => c.renderStatus && c.canChangeHudSize());
    assert.strictEqual(c.hudPositionText(), 'Position: Centre');
    assert(!c.canCentreHud(), 'Centre greyed while centred');
    c.moveHud('right'); c.moveHud('right'); c.moveHud('up');
    await until('moved', () => c.renderStatus.hud_x === 20 && c.renderStatus.hud_y === -10);
    assert.strictEqual(c.hudPositionText(), 'Position: 20 px right, 10 px up');
    assert(c.canCentreHud());
    c.moveHud('down'); c.moveHud('down'); c.moveHud('left');
    await until('moved back past the centre', () => c.renderStatus.hud_x === 10 && c.renderStatus.hud_y === 10);
    await until('saved', () => { const p = patch.received.filter((m) => m.cmd === 'hud-pos').slice(-1)[0]; return p && p.hud_x === 10 && p.hud_y === 10; });
    c.centreHud();
    await until('centred', () => c.renderStatus.hud_x === 0 && c.renderStatus.hud_y === 0);
    assert.strictEqual(c.hudPositionText(), 'Position: Centre');
    for (let i = 0; i < 50; i++) c.moveHud('left');
    await until('held at the limit', () => c.renderStatus.hud_x === -400);
    /* the render holds the map inside the HUD: past its edge, the place it reports */
    render.hudMaxX = 60;
    c.centreHud();
    await until('centred again', () => c.renderStatus.hud_x === 0);
    for (let i = 0; i < 9; i++) c.moveHud('right');
    assert.strictEqual(c.hudPositionText(), 'Position: 90 px right', 'as asked at first');
    await until('as far as it goes', () => c.hudPositionText() === 'Position: 60 px right');
    c.moveHud('left');
    await until('the next press moves it back at once', () => c.renderStatus.hud_x === 50);
    c.close();
});

test('a page opened while the map is up reads it, again after closing', async (render, patch) => {
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    render.stream(true);
    await until('fake showing', () => render.state === 'showing');
    const c = control();
    c.open();
    await until('showing', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    c.close();
    await until('closed', () => render._clients.size === 0);
    c.open();
    await until('showing again', () => c.mapText() === `Cluster map: Showing ${RENDER_PAGE} — ${RENDER_FPS}`);
    c.close();
});

test('Starting map while the render is mapping', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender());
    patch.announce('patched', 'high', null);
    render.announce('starting', null);
    await until('starting', () => c.mapText() === 'Cluster map: Starting…');
    c.awayMs = 50;
    render.announce('starting', 'target unavailable: display service not available');
    await until('no display for a while', () => c.mapText() === 'Cluster map: Instrument cluster not connected');
    render.announce('starting', null);
    await until('starting again', () => c.mapText() === 'Cluster map: Starting…');
    c.close();
});

test('a frozen stream: the map line says so', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedRender());
    patch.announce('patched', 'high', null);
    render.announce('frozen', "the phone's cluster stream froze");
    await until('frozen', () => c.mapText() === 'Cluster map: Frozen');
    c.close();
});

test('CarPlay\'s Remove patch button reverts', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.announce('patched', 'high', null);
    await until('patched', () => c.statusText() === 'Status: Patched');
    c.disableMap();
    await until('reverting', () => c.statusText() === 'Status: Removing patch…');
    assert.strictEqual(patch.count('revert'), 1);
    await until('original', () => c.statusText() === 'Status: Not patched');
    c.close();
});

test('status line on the link-up change, before the first patch status', async (render, patch) => {
    const c = control();
    /* The page renders on every change. The link-up change fires with the last
     * patch status cleared and the new one not yet arrived. */
    const seen = [];
    c.on('change', () => seen.push(c.statusText()));
    c.open();
    await until('connected', () => c.connectedPatch());
    assert(seen.includes('Status: Connecting…') && !seen.some((l) => /enable|reboot/i.test(l)),
        `status lines rendered on change: ${JSON.stringify(seen)}`);
    c.close();
});

test('extra status fields are ignored; an unrecognised state is not shown as patched', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.connectedRender());
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', selfstart: 'patched', edits: [1, 2, 3, 4] });
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    /* e.g. a binary patched before the self-start edit, reported under a new state name */
    patch._broadcast({ ev: 'status', state: 'partial', panel: 'high', mode: 'udp' });
    await until('needs enable', () => c.statusText() === 'Status: Partly patched');
    /* written but deferred to the next head-unit start: show the restart-needed
     * line with the daemon's reason, not "enable" */
    patch._broadcast({ ev: 'status', state: 'unknown', panel: 'high', mode: 'udp', carplay: 'deferred', reason: 'patch written; takes effect at the next head-unit start' });
    await until('restart needed', () => c.statusText() === 'Status: Patched after restart');
    /* patched onto another sink by an older app: the stream never reaches the
     * render, so CarPlay's Patch button is prompted instead of the render line */
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'udp' });
    await until('update capture', () => c.statusText() === 'Status: Update needed');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '720x320' });
    await until('update resolution', () => c.patchStatus.mode === 'avb' && c.patchStatus.res === '720x320');
    assert.strictEqual(c.statusText(), 'Status: Update needed');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '1088x480' });
    await until('patched avb', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    c.close();
});

test('a safe area other than the daemon\'s default prompts CarPlay\'s Patch button, which writes the default', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.connectedRender());
    /* 1088x480 with the whole frame as the safe area: the guidance banner
     * lands under the gauges, so CarPlay's Patch button is prompted. */
    patch.res = '1088x480';
    patch.safe = '1088x480+0+0';
    patch.announce('patched', 'high', null);
    await until('update safe area', () => c.statusText() === 'Status: Update needed');
    c.enableMap();
    await until('applied', () => patch.count('apply') === 1 && !patch.busy);
    assert.strictEqual(patch.safe, null);
    await until('current', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    /* A daemon that omits safe (before the safe area) is taken as current. */
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '1088x480' });
    await until('older daemon', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone' && c.patchStatus.safe === undefined);
    /* Any safe area the daemon reports is not its default (504x368 at 286,72 of
     * earlier releases, 0.10.6's, a custom one): its Patch button is prompted and
     * writes the default, which the daemon reports as none. */
    let applies = 1;
    for (const other of ['504x368+286+72', '476x306+306+72', '8x368+534+72']) {
        patch.safe = other;
        patch.announce('patched', 'high', null);
        await until(other + ' safe area', () => c.statusText() === 'Status: Update needed');
        c.enableMap();
        applies++;
        await until('applied again', () => patch.count('apply') === applies && !patch.busy);
        assert.strictEqual(patch.safe, null);
        await until('current again', () => c.statusText() === 'Status: Patched');
    }
    c.close();
});

test('a patch with the URLs the phone is asked for in an earlier release\'s form prompts CarPlay\'s Patch button, which writes them', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch() && c.connectedRender());
    patch.res = SIZE;
    patch.safe = null;
    patch.mapurl = 'outdated';
    patch.announce('patched', 'high', null);
    await until('update map URL', () => c.statusText() === 'Status: Update needed' && c.canEnable());
    c.enableMap();
    await until('applied', () => patch.count('apply') === 1 && !patch.busy);
    await until('current', () => c.statusText() === 'Status: Patched' && !c.canEnable());
    /* The map alone, a build without the edits, and one where they are stock, are current. */
    for (const m of ['map', null, 'off']) {
        patch.mapurl = m;
        patch.announce('patched', 'high', null);
        await until('current with ' + m, () => c.patchStatus.mapurl === m && c.statusText() === 'Status: Patched' && !c.canEnable());
    }
    c.close();
});

test('installed, before the head-unit start: the marker shows the pending patch, no buttons', async () => {
    /* The install wrote the patch; the daemon starts at the next head-unit
     * start, so only its marker says so. */
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'apply', reason: 'patch written; takes effect at the next head-unit start' }) + '\n');
    const c = control();
    c.open();
    await until('patch absent', () => c.patch.link === 'absent');
    assert.strictEqual(c.statusText(), 'Status: Patched after restart');
    assert.strictEqual(c.canEnable(), false);
    assert.strictEqual(c.canDisable(), false);
    assert.strictEqual(c.restartNeeded(), false, 'no daemon to reboot through');
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'revert' }) + '\n');
    assert.strictEqual(c.statusText(), 'Status: Removed after restart');
    fs.unlinkSync(PENDING);
    assert.strictEqual(c.statusText(), 'Status: Unavailable');
    c.close();
});

test('a pending apply from the daemon: its line, a restart, Patch greyed and Remove patch offered; a pending removal greys both', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.pending = 'apply';
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('pending', () => c.statusText() === 'Status: Patched after restart');
    assert.strictEqual(c.canEnable(), false);
    assert.strictEqual(c.canDisable(), true);
    assert.strictEqual(c.restartNeeded(), true);
    patch.pending = 'revert';
    patch.announce('unknown', null, 'patch removed; the original carplay runs from the next head-unit start', 'deferred');
    await until('removal pending', () => c.statusText() === 'Status: Removed after restart');
    assert.strictEqual(c.canEnable(), false);
    assert.strictEqual(c.canDisable(), false);
    c.requestRestart();
    await until('restarting', () => c.restartText() === 'Restart: In progress');
    c.close();
});

test('CarPlay\'s Patch button only for original, unknown or outdated; CarPlay\'s Remove patch button only for a patch', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, false], 'original');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: SIZE, safe: null });
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [false, true], 'patched');
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'mid', mode: 'avb', res: null, safe: null });
    await until('outdated', () => c.statusText() === 'Status: Update needed');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, true], 'outdated patch');
    patch._broadcast({ ev: 'status', state: 'unknown', panel: 'high', reason: 'self-start edit missing (older patch); CarPlay\'s Patch button applies it' });
    await until('unknown', () => c.statusText() === 'Status: Partly patched');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, true], 'unknown');
    patch._broadcast({ ev: 'status', state: 'busy', reason: 'applying' });
    await until('busy', () => c.statusText() === 'Status: Patching…');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [false, false], 'busy');
    c.close();
});

test('a patch turned off with Remove patch reads Removed, and Patch is offered', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.removed = 'user';
    patch.announce('original', null, null);
    await until('removed', () => c.statusText() === 'Status: Removed');
    assert.strictEqual(c.canEnable(), true);
    patch.removed = undefined;
    patch.announce('original', null, null);
    await until('not patched', () => c.statusText() === 'Status: Not patched');
    c.close();
});

test('a conflict the install left alone is shown; CarPlay\'s Patch button stays the user\'s choice except where no Patch gets past it, which shows also while patched', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.conflict = 'carplay.service starts /bin/sh (/etc/systemd/system/carplay.service.d/60-other.conf)';
    patch.announce('original', null, null);
    await until('conflict', () => c.statusText() === 'Status: Changed by another tool');
    assert.strictEqual(c.canEnable(), true);
    for (const [conflict, text] of [
        ['not patchable: self-start: onSuggestUi call not found', 'Status: Not supported — this CarPlay version'],
        ['not supported on this car (KI_KOMBI_VARIANT 0: no cluster display is coded)', 'Status: Not supported — no cluster display'],
        ['not supported on this cluster (KI_KOMBI_VARIANT 4; the map is made for KI_KOMBI_VARIANT 7)', 'Status: Not supported — this cluster'],
        ['built in on this cluster (KI_KOMBI_VARIANT 9: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in'],
        ['built in on this cluster (KI_KOMBI_VARIANT 10: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in'],
        ['not supported on this car (kombi nicht_aktiv: no cluster display is coded)', 'Status: Not supported — no cluster display'],
        ['not supported on this cluster (kombi high_35up; the map is made for high_4_1)', 'Status: Not supported — this cluster'],
        ['not supported on this cluster (kombi unexpected; the map is made for high_4_1)', 'Status: Not supported — this cluster'],
        ['built in on this cluster (kombi ic_box_high: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in'],
        ['built in on this cluster (kombi ic_box_mid: CarPlay and Android Auto stream the cluster map themselves)', 'Status: Built in']]) {
        for (const state of ['unknown', 'original', 'patched']) {
            patch.conflict = conflict;
            patch.announce(state, state === 'patched' ? 'high' : null, null);
            await until(conflict + ' ' + state, () => c.patchStatus.conflict === conflict && c.patchStatus.state === state);
            assert.deepStrictEqual([c.statusText(), c.canEnable()], [text, false]);
        }
    }
    patch.conflict = null;
    patch.announce('original', null, null);
    await until('not patched', () => c.statusText() === 'Status: Not patched');
    patch.conflict = 'not supported on this cluster (KI_KOMBI_VARIANT 4; the map is made for KI_KOMBI_VARIANT 7)';
    patch.announce('error', null, 'the patch in memory could not be planned (planned for KI_KOMBI_VARIANT 7, the car reads 4)');
    await until('failed with an unsupported conflict', () => c.statusText() === 'Status: Not supported — this cluster' && !c.canEnable());
    patch.conflict = 'in-memory plan unusable: variant: slot 4 is not OTHER';
    patch.announce('unknown', null, null);
    await until('unusable plan', () => c.statusText() === 'Status: Failed — press Patch to try again' && c.canEnable());
    c.close();
});

test('head-unit software without vsomeip 3: not supported in both sections, no Patch', async (render, patch) => {
    const NOT = 'not supported on this car (head unit: software without vsomeip 3 is not supported (no libvsomeip3.so.3))';
    render.hide = null;
    render.guideDisabled = 1;
    render.hud = null;
    const c = control();
    c.open();
    await until('connected', () => c.aa() && c.connectedRender());
    render.announce('unsupported', NOT);
    patch.conflict = NOT;
    patch.aa = { state: 'original', density: 180, densities: [150, 400, 10], conflict: NOT };
    patch.announce('original', null, null);
    await until('not supported', () => c.statusText() === 'Status: Not supported on this head unit' && c.aaStatusText() === 'Status: Not supported on this head unit');
    const OLD = 'Head unit software too old, update needed';
    assert.deepStrictEqual([c.conflictShown(false), c.conflictShown(true)], [OLD, OLD]);
    assert.strictEqual(c.conflictDetail(false), NOT, 'the log keeps the reason');
    // a CarPlay and Android Auto from before the cluster map
    patch.conflict = 'not patchable: variant: codingToInternal string not found (+3 more)';
    patch.aa = { state: 'original', density: 180, densities: [150, 400, 10], conflict: 'not patchable: variant: codingToInternal string not found' };
    patch.announce('original', null, null);
    await until('too old', () => c.conflictShown(false) === OLD && c.conflictShown(true) === OLD && /codingToInternal/.test(c.conflictDetail(false)));
    // any other build that is not recognised keeps its reason
    patch.conflict = 'not patchable: sink: not found';
    patch.announce('original', null, null);
    await until('another reason', () => c.conflictShown(false) === 'not patchable: sink: not found');
    assert.deepStrictEqual([c.canEnable(), c.canDisable(), c.canEnableAa(), c.canDisableAa()], [false, false, false, false]);
    assert.strictEqual(c.mapText(), 'Cluster map: Off');
    c.close();
});

test('a head unit that refuses the tool: not supported in both sections, also patched or with an apply pending; no Patch, zoom or card; the map unavailable; the turn box and the HUD greyed', async (render, patch) => {
    const NOT = 'not supported on this car (head unit: unknown variant is not supported (no hwvariant= on the kernel command line))';
    const D = [150, 400, 10];
    render.hide = null;
    render.guideDisabled = 1;
    render.hud = null;
    const c = control();
    c.open();
    await until('connected', () => c.aa() && c.connectedRender());
    render.announce('unsupported', NOT);
    patch.conflict = NOT;
    patch.aa = { state: 'original', density: 180, densities: D, conflict: NOT };
    patch.announce('original', null, null);
    await until('not supported', () => c.statusText() === 'Status: Not supported on this head unit' && c.aaStatusText() === 'Status: Not supported on this head unit');
    assert.deepStrictEqual([c.canEnable(), c.canDisable(), c.canEnableAa(), c.canDisableAa()], [false, false, false, false]);
    assert.strictEqual(c.mapText(), 'Cluster map: Off');
    assert.strictEqual(c.hideGuidance(), null, 'the turn box row is greyed');
    /* A patch still on disk until boot recovery restores it: still not
     * supported, Remove patch offered, the map unavailable. */
    patch.res = SIZE;
    patch.safe = null;
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, densities: D, conflict: NOT };
    patch.announce('patched', 'high', null);
    await until('patched, not supported', () => c.mapText() === 'Cluster map: Unavailable');
    assert.deepStrictEqual([c.statusText(), c.aaStatusText()], ['Status: Not supported on this head unit', 'Status: Not supported on this head unit']);
    assert.deepStrictEqual([c.canEnable(), c.canDisable(), c.canEnableAa(), c.canDisableAa()], [false, true, false, true]);
    assert.deepStrictEqual([c.canZoom(-ZOOM_STEP), c.canZoom(ZOOM_STEP), c.canToggleCard()], [false, false, false]);
    /* A patch written before, waiting for the start that boot recovery
     * removes it at: not supported, the restart still offered. */
    patch.pending = 'apply';
    patch.aa = { state: 'unknown', pending: 'apply', aapd: 'deferred', density: 180, densities: D, conflict: NOT };
    patch.announce('unknown', null, null, 'deferred');
    await until('pending, not supported', () => c.canRestart());
    assert.deepStrictEqual([c.statusText(), c.aaStatusText()], ['Status: Not supported on this head unit', 'Status: Not supported on this head unit']);
    patch.pending = null;
    assert.strictEqual(c.hudText(), 'HUD map: Unavailable');
    assert.deepStrictEqual([c.canChooseShownOn(), c.canChangeHudSize(), c.canCentreHud()], [false, false, false],
        'the choice and the HUD rows greyed');
    c.enableMap();
    c.toggleGuidance();
    c.showOn('hud');
    c.setHudSizeStep(6);
    c.moveHud('left');
    await sleep(50);
    assert.strictEqual(patch.count('apply'), 0);
    assert.strictEqual(patch.count('cluster') + patch.count('hud') + patch.count('hud-size') + patch.count('hud-pos'), 0, 'nothing saved');
    assert.deepStrictEqual(render.received, []);
    c.close();
});

test('a patch boot recovery removed says so until its Patch button applies it again', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.recovered = 2;
    patch.announce('original', null, null);
    await until('removed', () => c.statusText() === 'Status: Removed — head unit kept restarting');
    assert.deepStrictEqual([c.canEnable(), c.canDisable()], [true, false]);
    c.enableMap();
    await until('sent', () => patch.received.some((m) => m.cmd === 'apply'));
    patch.recovered = null;
    patch.announce('patched', 'high', null);
    await until('patched', () => c.statusText() === 'Status: Patched');
    patch.aa = { state: 'original', density: 180, densities: [150, 400, 10], recovered: 1 };
    patch.announce('patched', 'high', null);
    await until('aa removed', () => c.aaStatusText() === 'Status: Removed — head unit kept restarting');
    assert.strictEqual(c.canEnableAa(), true);
    patch.aa = { state: 'original', density: 180, densities: [150, 400, 10], recovered: 1, recoveredWhy: 'crash' };
    patch.announce('patched', 'high', null);
    await until('aa removed after a crash', () => c.aaStatusText() === 'Status: Removed — Android Auto crashed');
    assert.strictEqual(c.canEnableAa(), true);
    patch.aa = { state: 'patched', dpi: 180, density: 180, densities: [150, 400, 10] };
    patch.announce('patched', 'high', null);
    await until('aa patched', () => c.aaStatusText() === 'Status: Patched');
    /* aapd restored, its aapd.conf left patched: still the restore */
    patch.aa = { state: 'unknown', density: 180, densities: [150, 400, 10], recovered: 1 };
    patch.announce('patched', 'high', null);
    await until('aa partly', () => c.aaStatusText() === 'Status: Removed — head unit kept restarting');
    assert.strictEqual(c.canEnableAa(), true);
    /* A head unit that refuses the tool, after an earlier restore: not supported first */
    const NOT = 'not supported on this car (head unit: unknown variant is not supported (no hwvariant= on the kernel command line))';
    patch.recovered = 2;
    patch.conflict = NOT;
    patch.aa = { state: 'original', density: 180, densities: [150, 400, 10], recovered: 1, conflict: NOT };
    patch.announce('original', null, null);
    await until('refused first', () => c.statusText() === 'Status: Not supported on this head unit' && c.aaStatusText() === 'Status: Not supported on this head unit');
    assert.deepStrictEqual([c.canEnable(), c.canEnableAa()], [false, false]);
    c.close();
});

test('a deferred patch offers a restart; one press reboots once', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    assert.strictEqual(c.restartNeeded(), false, 'no restart before a deferred patch');
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('restart needed', () => c.restartNeeded());
    assert.strictEqual(c.statusText(), 'Status: Patched after restart');
    c.requestRestart();
    await until('reboot sent', () => patch.count('reboot') === 1);
    await until('restarting', () => c.restartText() === 'Restart: In progress');
    assert.strictEqual(c.restartRequested(), true);
    /* A second press does not send another reboot. */
    c.requestRestart();
    await sleep(50);
    assert.strictEqual(patch.count('reboot'), 1, 'the restart is sent once');
    assert.strictEqual(patch.reboots, 1, 'the daemon reboots once');
    c.close();
});

test('no restart button when carplay restarts at once (never deferred)', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    /* An apply that restarts carplay reports carplay "restarted", never
     * "deferred": the restart is not needed. */
    patch._broadcast({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: SIZE, safe: null, carplay: 'restarted' });
    await until('patched', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Waiting for the phone');
    assert.strictEqual(c.restartNeeded(), false);
    c.requestRestart();
    await sleep(50);
    assert.strictEqual(patch.count('reboot'), 0, 'no reboot is sent when none is needed');
    c.close();
});

test('a refused restart reply clears the asked flag so the button returns', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('restart needed', () => c.restartNeeded());
    /* The daemon refuses this request (a restart is already underway); its
     * reply carries no status, so the deferred state is unchanged. */
    patch._rebooting = true;
    c.requestRestart();
    await until('requested', () => c.restartRequested());
    await until('cleared', () => !c.restartRequested());
    assert.strictEqual(c.restartNeeded(), true, 'still deferred, so the button is offered again');
    assert.strictEqual(patch.reboots, 0, 'the refused request reboots nothing');
    c.close();
});

test('Android Auto: its line per state; Patch, Remove patch and zoom only where they apply, also while a change waits for the restart', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const D = [150, 400, 10];
    const cases = [
        [{ state: 'original', density: 180, densities: D }, 'Status: Not patched', [true, false, false, false]],
        [{ state: 'patched', dpi: 180, diskCard: 'shown', density: 180, densities: D }, 'Status: Patched', [false, true, true, true]],
        [{ state: 'patched', dpi: 400, diskCard: 'shown', density: 400, densities: D }, 'Status: Patched', [false, true, true, false]],
        [{ state: 'unknown', density: 180, densities: D }, 'Status: Partly patched', [true, true, false, false]],
        [{ state: 'original', density: 180, densities: D, removed: 'user' }, 'Status: Removed', [true, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'not supported on this car (KI_KOMBI_VARIANT 0: no cluster display is coded)' }, 'Status: Not supported — no cluster display', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'not patchable: gate: variant check not found' }, 'Status: Not supported — this Android Auto version', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'not supported on this cluster (KI_KOMBI_VARIANT 11; the map is made for KI_KOMBI_VARIANT 7)' }, 'Status: Not supported — this cluster', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'built in on this cluster (KI_KOMBI_VARIANT 9: CarPlay and Android Auto stream the cluster map themselves)' }, 'Status: Built in', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'built in on this cluster (KI_KOMBI_VARIANT 10: CarPlay and Android Auto stream the cluster map themselves)' }, 'Status: Built in', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'not supported on this car (kombi nicht_aktiv: no cluster display is coded)' }, 'Status: Not supported — no cluster display', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'not supported on this cluster (kombi high_35up; the map is made for high_4_1)' }, 'Status: Not supported — this cluster', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'built in on this cluster (kombi ic_box_mid: CarPlay and Android Auto stream the cluster map themselves)' }, 'Status: Built in', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'not supported on this car (head unit: software without vsomeip 3 is not supported (no libvsomeip3.so.3))' }, 'Status: Not supported on this head unit', [false, false, false, false]],
        [{ state: 'patched', dpi: 180, diskCard: 'shown', density: 180, densities: D, removable: true, conflict: 'not supported on this cluster (KI_KOMBI_VARIANT 4; the map is made for KI_KOMBI_VARIANT 7)' },
            'Status: Not supported — this cluster', [false, true, false, false]],
        [{ state: 'unknown', density: 180, densities: D, conflict: 'in-memory plan unusable: readystart: not located' }, 'Status: Failed — press Patch to try again', [true, true, false, false]],
        [{ state: 'error', reason: 'the patch in memory could not be planned (planned for KI_KOMBI_VARIANT 7, the car reads 4)', density: 180, densities: D,
            conflict: 'not supported on this cluster (KI_KOMBI_VARIANT 4; the map is made for KI_KOMBI_VARIANT 7)' }, 'Status: Not supported — this cluster', [false, true, false, false]],
        [{ state: 'original', density: 180, conflict: 'aapd.conf not usable: no number SCREENS/KOMBI_DISPLAY/DIMENSIONS/12.3/SA_WIDTHPIXELS' }, 'Status: Changed by another tool', [false, false, false, false]],
        [{ state: 'original', density: 180, conflict: 'aapd.service starts /opt/other/aapd (/etc/systemd/system/aapd.service.d/x.conf)' }, 'Status: Changed by another tool', [false, false, false, false]],
        [{ state: 'absent', conflict: 'no Android Auto on this head unit' }, 'Status: Not supported on this head unit', [false, false, false, false]],
        [{ state: 'unknown', pending: 'apply', aapd: 'deferred', density: 180 }, 'Status: Patched after restart', [false, false, false, false]],
        [{ state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 170, diskCard: 'shown', density: 170, densities: D, runDpi: 180, runCard: 'shown', removable: true },
            'Status: Patched after restart', [false, true, true, true]],
        [{ state: 'unknown', pending: 'revert', aapd: 'deferred', density: 180 }, 'Status: Removed after restart', [true, false, false, false]],
        [{ state: 'busy', reason: 'applying', density: 180 }, 'Status: Patching…', [false, false, false, false]],
        [{ state: 'busy', reason: 'reverting', density: 180 }, 'Status: Removing patch…', [false, false, false, false]],
        [{ state: 'error', reason: 'another change to / is running; try again', density: 180 }, 'Status: Failed — press Patch to try again', [true, true, false, false]],
        [{ state: 'patched', dpi: 180, diskCard: 'shown', density: 170, densities: D, error: 'Command failed' }, 'Status: Failed', [false, true, true, true]],
        [{ state: 'original', density: 180, conflict: 'aapd was modified by something else' }, 'Status: Changed by another tool', [false, false, false, false]],
        [{ state: 'unknown', density: 180, conflict: 'aapd status unreadable: Error: Command failed: …' }, 'Status: Unavailable', [false, true, false, false]],
    ];
    for (const [aa, line, can] of cases) {
        patch.aa = aa;
        patch.announce('patched', 'high', null);
        await until(`${line} ${JSON.stringify(aa)}`, () => JSON.stringify(c.aa()) === JSON.stringify(aa));
        assert.strictEqual(c.aaStatusText(), line);
        assert.deepStrictEqual([c.canEnableAa(), c.canDisableAa(), c.canZoom(-10), c.canZoom(10)], can, line);
    }
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: D };
    patch.announce('patched', 'high', null);
    await until('patched', () => c.canZoom(-10) && !c.aa().error);
    assert.strictEqual(c.zoomText(), 'Zoom: 180 dpi');
    assert.deepStrictEqual([c.cardText(), c.cardHidden()], ["Hide phone's turn card", false]);
    /* Each change waits for the next head-unit start, and the next one is
     * taken meanwhile: that start runs the last. */
    c.zoom(-10);
    await until('zoom sent', () => patch.count('aa-density') === 1);
    await until('zoom waits', () => c.aa().pending === 'apply' && c.aa().dpi === 170 && c.aa().runDpi === 180);
    assert.deepStrictEqual([c.aaStatusText(), c.zoomText(), c.canZoom(-10), c.canToggleCard(), c.canEnableAa(), c.canDisableAa()],
        ['Status: Patched after restart', 'Zoom: 170 dpi (after restart)', true, true, false, true]);
    c.toggleCard();
    await until('card sent', () => patch.count('aa-card') === 1);
    await until('card waits', () => c.aa().pending === 'apply' && c.aa().diskCard === 'hidden' && c.aa().runCard === 'shown');
    c.disableAa();
    await until('revert sent', () => patch.count('aa-revert') === 1);
    await until('removal waits', () => c.aa().pending === 'revert' && c.aa().runDpi === 180);
    assert.deepStrictEqual([c.aaStatusText(), c.canEnableAa(), c.canDisableAa(), c.canZoom(-10), c.canToggleCard()],
        ['Status: Removed after restart', true, false, false, false], 'Patch offered over a waiting removal; Zoom and the card without a planned patch');
    c.enableAa();
    await until('apply sent', () => patch.count('aa-apply') === 1);
    await until('patch waits again', () => c.aa().pending === 'apply' && c.aa().dpi === 170 && c.aa().diskCard === 'hidden');
    patch.aaStart();
    await until('the head-unit start runs the last', () => c.aa().state === 'patched' && !c.aa().pending && c.aa().dpi === 170 &&
        c.aa().diskCard === 'hidden');
    assert.deepStrictEqual(patch.received.filter((m) => /^aa-/.test(m.cmd)),
        [{ cmd: 'aa-density', value: 170 }, { cmd: 'aa-card', value: 'hidden' }, { cmd: 'aa-revert' }, { cmd: 'aa-apply' }]);
    c.close();
    assert.deepStrictEqual([c.zoomText(), c.cardText(), c.cardHidden()], ['Zoom: —', "Hide phone's turn card", false], 'no value while closed');
});

test('Remove patch while something of ours is on disk, pending too; greyed otherwise and while any change runs', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const cases = [
        [{ state: 'unknown', pending: 'apply', carplay: 'deferred', removable: true }, true],
        [{ state: 'unknown', pending: 'revert', carplay: 'deferred', removable: false }, false],
        [{ state: 'patched', removable: true }, true],
        [{ state: 'unknown', removable: true }, true],
        [{ state: 'error', removable: true }, true],
        [{ state: 'original', conflict: 'carplay was modified by something else', removable: true }, true],
        [{ state: 'original', removable: false }, false],
        [{ state: 'original', removable: undefined }, false],
        [{ state: 'patched', removable: undefined }, true],
        [{ state: 'unknown', pending: 'apply', carplay: 'deferred', removable: undefined }, false],
    ];
    for (const [s, can] of cases) {
        patch.pending = s.pending || null;
        patch.conflict = s.conflict || null;
        patch.removable = s.removable;
        patch.announce(s.state, 'high', null, s.carplay);
        await until(JSON.stringify(s), () => c.patchStatus && c.patchStatus.state === s.state && c.patchStatus.removable === s.removable &&
            (c.patchStatus.pending || null) === (s.pending || null));
        assert.strictEqual(c.canDisable(), can, JSON.stringify(s));
    }
    const aaCases = [
        [{ state: 'unknown', pending: 'apply', aapd: 'deferred', density: 180, removable: true }, true],
        [{ state: 'unknown', pending: 'revert', aapd: 'deferred', density: 180, removable: false }, false],
        [{ state: 'patched', dpi: 180, diskCard: 'shown', density: 180, removable: true }, true],
        [{ state: 'original', density: 180, conflict: 'aapd was modified by something else', removable: true }, true],
        [{ state: 'original', density: 180, removable: false }, false],
        [{ state: 'busy', reason: 'applying', density: 180, removable: true }, false],
    ];
    patch.pending = null;
    patch.removable = undefined;
    for (const [aa, can] of aaCases) {
        patch.aa = aa;
        patch.announce('original', null, null);
        await until(JSON.stringify(aa), () => JSON.stringify(c.aa()) === JSON.stringify(aa));
        assert.strictEqual(c.canDisableAa(), can, JSON.stringify(aa));
    }
    patch.aa = { state: 'unknown', pending: 'apply', aapd: 'deferred', density: 180, removable: true };
    patch.announce('original', null, null);
    await until('pending', () => c.canDisableAa());
    c.disableAa();
    await until('revert sent', () => patch.count('aa-revert') === 1);
    c.close();
});

test('Android Auto patched with a conflict patchd refuses changes for: Zoom and the turn card greyed, the conflict named, Remove patch offered', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const D = [150, 400, 10];
    const patched = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: D, removable: true };
    const cases = [
        [null, true, 'Status: Patched', [false, true, true, true, true]],
        ['aapd.service starts /opt/other/aapd (/etc/systemd/system/aapd.service.d/x.conf)', true, 'Status: Changed by another tool', [false, true, false, false, false]],
        ['aapd is another build than our backup', false, 'Status: Changed by another tool', [false, false, false, false, false]],
        ['not supported on this car (KI_KOMBI_VARIANT 0: no cluster display is coded)', true, 'Status: Not supported — no cluster display', [false, true, false, false, false]],
        ['aapd state unreadable: timed out', true, 'Status: Unavailable', [false, true, false, false, false]],
    ];
    for (const [conflict, removable, line, can] of cases) {
        const aa = Object.assign({}, patched, { removable }, conflict ? { conflict } : {});
        patch.aa = aa;
        patch.announce('patched', 'high', null);
        await until(`${conflict}`, () => JSON.stringify(c.aa()) === JSON.stringify(aa));
        assert.strictEqual(c.aaStatusText(), line, `${conflict}`);
        assert.deepStrictEqual([c.canEnableAa(), c.canDisableAa(), c.canZoom(-10), c.canZoom(10), c.canToggleCard()], can, `${conflict}`);
    }
    c.zoom(-10);
    c.toggleCard();
    await sleep(100);
    assert.strictEqual(patch.received.filter((m) => /^aa-(density|card)$/.test(m.cmd)).length, 0, 'a greyed Zoom or turn card sends nothing');
    c.close();
});

test('zoom and turn card: the value on disk, "(after restart)" only for the setting that waits, none without the patch', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const D = [150, 400, 10];
    const show = async (aa) => {
        patch.aa = aa;
        patch.announce('patched', 'high', null);
        await until(JSON.stringify(aa), () => JSON.stringify(c.aa()) === JSON.stringify(aa));
        return [c.zoomText(), c.cardText(), c.cardHidden()];
    };
    assert.deepStrictEqual(await show({ state: 'original', density: 200, card: 'hidden', densities: D }), ['Zoom: —', "Hide phone's turn card", false]);
    assert.deepStrictEqual([c.canZoom(-10), c.canToggleCard()], [false, false], 'greyed without the patch');
    assert.deepStrictEqual(await show({ state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 170, diskCard: 'shown', runDpi: 180,
        runCard: 'shown', density: 170, card: 'shown', densities: D }), ['Zoom: 170 dpi (after restart)', "Hide phone's turn card", false]);
    assert.deepStrictEqual(await show({ state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 180, diskCard: 'hidden', runDpi: 180,
        runCard: 'shown', density: 180, card: 'hidden', densities: D }), ['Zoom: 180 dpi', "Hide phone's turn card (after restart)", true]);
    assert.deepStrictEqual(await show({ state: 'unknown', pending: 'apply', aapd: 'deferred', dpi: 180, diskCard: 'shown', runDpi: null,
        runCard: null, density: 180, card: 'shown', densities: D }), ['Zoom: 180 dpi (after restart)', "Hide phone's turn card (after restart)", false]);
    assert.deepStrictEqual([c.canZoom(-10), c.canZoom(10), c.canToggleCard()], [true, true, true], 'offered while a change waits');
    /* chosen 170, the apply failed: the disk's 180 and the failure */
    assert.deepStrictEqual(await show({ state: 'patched', dpi: 180, diskCard: 'shown', density: 170, card: 'shown', densities: D, error: 'x' }),
        ['Zoom: 180 dpi', "Hide phone's turn card", false]);
    assert.strictEqual(c.aaStatusText(), 'Status: Failed');
    c.close();
});

test('the spacing between zoom and card changes greys both until it ends', async (render, patch) => {
    const c = control();
    let changes = 0;
    c.on('change', () => changes++);
    c.open();
    await until('connected', () => c.aa());
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: [150, 400, 10], changeAt: Date.now() + 300 };
    patch.announce('patched', 'high', null);
    await until('spaced', () => c.aa().changeAt && !c.canZoom(-10) && !c.canToggleCard());
    assert.strictEqual(c.canDisableAa(), true, 'only the zoom and the card wait');
    c.zoom(-10);
    c.toggleCard();
    const before = changes;
    await until('a change when the spacing ends, for the page to render', () => changes > before);
    assert.deepStrictEqual([c.canZoom(-10), c.canToggleCard()], [true, true], 'taken again');
    assert.strictEqual(patch.count('aa-density') + patch.count('aa-card'), 0, 'nothing sent while greyed');
    c.close();
});

test('while any operation runs, every operation is greyed in both sections and nothing is sent', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const D = [150, 400, 10];
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: D };
    patch.announce('original', null, null);
    await until('idle', () => c.canEnable() && c.canDisableAa());
    const all = () => [c.canEnable(), c.canDisable(), c.canEnableAa(), c.canDisableAa(), c.canZoom(-10), c.canZoom(10), c.canToggleCard()];
    for (const busy of ['carplay', 'aa', 'restart']) {
        patch._broadcast(Object.assign(patch._status(), { busy }));
        await until(busy, () => c.patchStatus.busy === busy);
        if (busy === 'aa' || busy === 'restart') assert.strictEqual(c.statusText(), 'Status: Not patched', busy);
        assert.deepStrictEqual(all(), [false, false, false, false, false, false, false], busy);
        c.enableMap();
        c.disableMap();
        c.enableAa();
        c.disableAa();
        c.zoom(-10);
        c.toggleCard();
        c.requestRestart();
    }
    await sleep(50);
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd !== 'status'), [], 'nothing sent');
    patch._broadcast(patch._status());
    await until('idle again', () => c.canEnable() && c.canDisableAa());
    c.close();
});

test('a refused command changes neither section', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    patch.aa = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, card: 'shown', densities: [150, 400, 10] };
    patch.announce('patched', 'high', null);
    await until('on', () => c.aaStatusText() === 'Status: Patched' && c.statusText() === 'Status: Patched');
    const lines = [c.statusText(), c.aaStatusText(), c.canEnable(), c.canDisableAa()];
    patch._broadcast({ ev: 'refused', cmd: 'aa-density', reason: 'changed moments ago; try again in a few seconds' });
    await sleep(50);
    assert.deepStrictEqual([c.statusText(), c.aaStatusText(), c.canEnable(), c.canDisableAa()], lines);
    c.close();
});

test('Android Auto before the daemon runs: its marker, else unavailable; a marker with an earlier boot\'s id is done', async () => {
    const aaPending = `${PENDING}.aa`;
    const boot = `${PENDING}.boot`;
    fs.writeFileSync(boot, 'boot-2\n');
    const c = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, pendingPath: PENDING, aaPendingPath: aaPending,
        bootIdPath: boot, retryMs: 100 });
    assert.strictEqual(c.aaStatusText(), 'Status: Connecting…');
    c.open();
    await until('patch absent', () => c.patch.link === 'absent');
    assert.strictEqual(c.aaStatusText(), 'Status: Unavailable');
    fs.writeFileSync(aaPending, JSON.stringify({ action: 'apply', boot: 'boot-2' }) + '\n');
    assert.strictEqual(c.aaStatusText(), 'Status: Patched after restart');
    fs.writeFileSync(aaPending, JSON.stringify({ action: 'apply', boot: 'boot-1' }) + '\n');
    assert.strictEqual(c.aaStatusText(), 'Status: Unavailable', 'an earlier boot\'s marker');
    /* an older patchd's marker, no boot id, however old it looks */
    fs.writeFileSync(aaPending, JSON.stringify({ action: 'revert' }) + '\n');
    fs.writeFileSync(PENDING, JSON.stringify({ action: 'apply' }) + '\n');
    [aaPending, PENDING].forEach((f) => fs.utimesSync(f, Date.now() / 1000 - 86400, Date.now() / 1000 - 86400));
    assert.deepStrictEqual([c.aaStatusText(), c.statusText()], ['Status: Removed after restart', 'Status: Patched after restart']);
    [aaPending, boot].forEach((f) => fs.unlinkSync(f));
    c.close();
});

test('patchd 0.8.0: an Android Auto refusal and failure, the bare busy of its restart and its failed restart', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.aa());
    const D = [150, 400, 10];
    const on = { state: 'patched', dpi: 180, diskCard: 'shown', density: 180, densities: D };
    const old = (extra) => Object.assign({ ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: SIZE, safe: null }, extra);
    patch._broadcast(old({ aa: on }));
    await until('on', () => c.aaStatusText() === 'Status: Patched' && c.canZoom(-10));
    /* turned away, as 0.8.0 does: an error or busy Android Auto status with
     * the refusal's reason, and no status after it */
    patch._broadcast(old({ aa: { state: 'error', reason: 'changed moments ago; try again in a few seconds', density: 170, densities: D } }));
    patch._broadcast(old({ aa: { state: 'busy', reason: 'another operation is running', density: 170, densities: D } }));
    await sleep(50);
    assert.deepStrictEqual([c.aaStatusText(), c.zoomText(), c.canZoom(-10), c.canDisableAa()], ['Status: Patched', 'Zoom: 180 dpi', true, true],
        'Android Auto as it was, no text, nothing greyed');
    patch._broadcast(old({ state: 'unknown', carplay: 'deferred', pending: 'apply', reason: 'patch written; takes effect at the next head-unit start', aa: on }));
    await until('pending', () => c.statusText() === 'Status: Patched after restart' && c.canRestart());
    patch._broadcast({ ev: 'status', state: 'busy', reason: 'restarting the head unit' });
    await until('restarting', () => c.restartText() === 'Restart: In progress');
    assert.strictEqual(c.statusText(), 'Status: Patched after restart', 'CarPlay\'s line as it was');
    patch._broadcast({ ev: 'status', state: 'busy', reason: 'another operation is running' });
    await sleep(50);
    assert.strictEqual(c.statusText(), 'Status: Patched after restart', 'a refusal leaves it too');
    patch._broadcast(old({ state: 'error', reason: 'reboot failed: Command failed', carplay: 'deferred', pending: 'apply', aa: on }));
    await until('failed', () => c.restartText() === 'Restart: Failed, command failed');
    assert.deepStrictEqual([c.statusText(), c.canRestart()], ['Status: Patched after restart', true]);
    /* an Android Auto change that failed, not a refusal */
    patch._broadcast(old({ aa: { state: 'error', reason: 'saving the choice failed: EROFS', density: 170, densities: D } }));
    await until('Android Auto failed', () => c.aaStatusText() === 'Status: Failed — press Patch to try again');
    c.close();
});

test('a failed restart: its own line with a short reason, the limit greys the button, CarPlay\'s state as it was', async (render, patch) => {
    const c = control();
    c.open();
    await until('connected', () => c.connectedPatch());
    patch.pending = 'apply';
    patch.announce('unknown', 'high', 'patch written; takes effect at the next head-unit start', 'deferred');
    await until('pending', () => c.canRestart());
    const carplay = [c.statusText(), c.canEnable(), c.canDisable()];
    patch.rebootFails = 'refused';
    c.requestRestart();
    await until('failed', () => c.restartText() === 'Restart: Failed, not accepted' && !c.restartRequested());
    assert.deepStrictEqual([c.statusText(), c.canEnable(), c.canDisable()], carplay, 'CarPlay untouched by the failure');
    assert.strictEqual(c.canRestart(), true, 'a refused restart can be asked again');
    patch.rebootFails = 'stayed';
    c.requestRestart();
    await until('stayed', () => c.restartText() === 'Restart: Failed, the head unit stayed on — possible in 10 min');
    assert.strictEqual(c.canRestart(), false, 'held by the limit');
    assert.deepStrictEqual([c.statusText(), c.canEnable(), c.canDisable()], carplay);
    c.requestRestart();
    await sleep(50);
    assert.strictEqual(patch.count('reboot'), 2, 'nothing sent while held');
    patch.restart = { state: 'idle', possibleAt: Date.now() + 90000 };
    patch._broadcast(patch._status());
    await until('limit line', () => c.restartText() === 'Restart: Possible in 2 min' && !c.canRestart());
    c.close();
});

test('capture texts; capture sends nothing while closing', async (render, patch) => {
    const c = control();
    const text = (capture) => { c.captureState = capture; return [c.captureButtonText(), c.captureText()]; };
    assert.deepStrictEqual(text({ state: 'unavailable' }), ['Start capture', 'Capture: Unavailable']);
    assert.deepStrictEqual(text({ state: 'closed' }), ['Start capture', 'Capture: Off']);
    assert.deepStrictEqual(text({ state: 'opening' }), ['Stop capture', 'Capture: Starting…']);
    assert.deepStrictEqual(text({ state: 'open' }), ['Stop capture', 'Capture: On']);
    assert.deepStrictEqual(text({ state: 'closing' }), ['Start capture', 'Capture: Stopping…']);
    assert.deepStrictEqual(text({ state: 'restore_failed', error: 'daemon unavailable' }), ['Start capture', 'Capture: Failed']);
    c.open();
    await until('connected', () => c.connectedPatch());
    c.captureState = { state: 'closing' };
    c.capture();
    await sleep(50);
    assert.strictEqual(patch.count('capture-start') + patch.count('capture-stop'), 0);
    c.close();
});

test('a map-only status event keeps the Android Auto line', async (render, patch) => {
    const c = control();
    c.open();
    patch.aa = { state: 'patched', dpi: 180, density: 180, densities: [150, 400, 10] };
    patch.announce('patched', 'high', null);
    await until('patched', () => c.aaStatusText() === 'Status: Patched');
    patch._broadcast({ ev: 'status', state: 'error', reason: 'another change to / is running; try again' });
    await until('map error', () => c.patchStatus.state === 'error');
    assert.strictEqual(c.aaStatusText(), 'Status: Patched');
    assert.strictEqual(c.canDisableAa(), true);
    c.close();
});

test('a pending Android Auto change alone offers the restart; CarPlay\'s line is unchanged', async (render, patch) => {
    const c = control();
    c.open();
    patch.announce('patched', 'high', null);
    await until('connected', () => c.aa());
    assert.strictEqual(c.restartNeeded(), false);
    patch.aa = { state: 'unknown', pending: 'apply', aapd: 'deferred', density: 180 };
    patch.res = SIZE;
    patch.safe = null;
    patch.announce('patched', 'high', null);
    await until('restart needed', () => c.restartNeeded());
    assert.strictEqual(c.statusText(), 'Status: Patched', 'CarPlay has nothing pending');
    assert.strictEqual(c.canRestart(), true);
    c.requestRestart();
    await until('rebooted', () => patch.reboots === 1);
    c.close();
});

test('CarPlay Wi-Fi: the band patchd knows, the line to turn the iPhone\'s Wi-Fi off and on on 2.4 GHz only; nothing without either', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.deepStrictEqual([c.wifiBand(), c.wifiText(), c.wifiHint()], [null, '', ''], 'no band');
    patch.setWifi({ band: '5', iface: 'p2p-wlan0-0', freq: 5785 });
    await until('5 GHz', () => c.wifiText() === 'CarPlay Wi-Fi: 5 GHz');
    assert.deepStrictEqual([c.wifiBand(), c.wifiHint()], ['5', '']);
    patch.setWifi({ band: '2.4', iface: 'p2p-wfd0-1', freq: 2437 });
    await until('2.4 GHz', () => c.wifiText() === 'CarPlay Wi-Fi: 2.4 GHz');
    assert.strictEqual(c.wifiHint(), 'Audio may cut out. On your iPhone, turn Wi-Fi off and on.');
    patch.setWifi({ band: '6', iface: 'p2p-wlan0-0', freq: 5955 });
    await until('a band the app does not know', () => c.wifiText() === '' && c.wifiHint() === '');
    patch.setWifi(null);
    await until('unknown', () => c.patchStatus.wifi === null && c.wifiBand() === null);
    patch.setWifi({ band: '2.4', iface: 'p2p-wlan0-1', freq: 2462 });
    await until('2.4 GHz again', () => c.wifiBand() === '2.4');
    patch.announce('patched', 'high', null);
    await until('a status of another change keeps it', () => c.statusText() === 'Status: Patched');
    assert.strictEqual(c.wifiBand(), '2.4');
    await patch.close();
    await until('patchd gone', () => !c.connectedPatch());
    assert.deepStrictEqual([c.wifiBand(), c.wifiText(), c.wifiHint()], [null, '', ''], 'patchd gone: no band');
    c.close();
});

test('CarPlay zoom: - shows more map (the next larger size), + less; none at the ends, while busy, or from a patchd before it', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    assert.deepStrictEqual([c.cpZoomText(), c.canZoomCp(-1), c.canZoomCp(1)], ['Zoom: —', false, false], 'a patchd before it');
    patch.zoom = 100;
    patch.announce('patched', 'high', null);
    await until('100 %', () => c.cpZoomText() === 'Zoom: 100 %');
    assert.deepStrictEqual([c.canZoomCp(-1), c.canZoomCp(1)], [true, false], 'at 100 %: only out');
    c.zoomCp(-1);
    await until('75 %', () => c.cpZoomText() === 'Zoom: 75 %');
    c.zoomCp(-1);
    await until('57 %', () => c.cpZoomText() === 'Zoom: 57 %');
    assert.deepStrictEqual([c.canZoomCp(-1), c.canZoomCp(1)], [false, true], 'at 57 %: only in');
    c.zoomCp(-1);
    c.zoomCp(1);
    await until('back to 75 %', () => c.cpZoomText() === 'Zoom: 75 %');
    assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'cp-zoom').map((m) => m.value), [133, 176, 133]);
    patch.announce('patched', 'high', null, 'deferred');
    await until('after restart', () => c.cpZoomText() === 'Zoom: 75 % (after restart)');
    patch.res = '1920x848';
    patch.announce('patched', 'high', null);
    await until('zoomed size is ours', () => c.statusText() === 'Status: Patched' && !c.reinstallWanted());
    c.close();
});

test('CarPlay Wi-Fi from a patchd before it: none', async (render, patch) => {
    const c = control();
    c.open();
    await until('original', () => c.statusText() === 'Status: Not patched');
    const older = patch._status();
    delete older.wifi;
    patch._broadcast(older);
    await sleep(50);
    assert.deepStrictEqual([c.wifiBand(), c.wifiText(), c.wifiHint()], [null, '', '']);
    c.close();
});

test('Side view: the cluster map leaves the render while the camera copy shows, then comes back', async (render, patch) => {
    const SSOCK = `/tmp/woc-s-${process.pid}.sock`;
    const side = new FakeRender(SSOCK);
    await side.listen();
    const c = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, sidePath: SSOCK, pendingPath: PENDING, retryMs: 100 });
    c.open();
    await until('render status', () => c.clusterOn() === true && c.sideReady());
    await until('side told at connect: listening, camera off', () => side.received.length === 2);
    assert.deepStrictEqual(side.received, [{ cmd: 'listen', on: '1' }, { cmd: 'cluster', on: '0' }]);
    c.showSide(true);
    await until('map off, camera on', () => render.received.length === 1 && side.received.length === 3);
    assert.deepStrictEqual([render.received[0], side.received[2]], [{ cmd: 'cluster', on: '0' }, { cmd: 'cluster', on: '1' }]);
    c.showSide(false);
    await until('camera off, map back', () => render.received.length === 2 && side.received.length === 4);
    assert.deepStrictEqual([side.received[3], render.received[1]], [{ cmd: 'cluster', on: '0' }, { cmd: 'cluster', on: '1' }]);
    // Side view switched off: the copy leaves the camera's stream, once
    c.sideListen(false);
    c.sideListen(false);
    await until('stream left', () => side.received.length === 5);
    assert.deepStrictEqual(side.received[4], { cmd: 'listen', on: '0' });
    c.close();
    await side.close();
});

test('turn card: the map app\'s own card on CarPlay where the render offers it, our choices otherwise', async (render, patch) => {
    const c = control();
    c.open();
    await until('turn card', () => c.turnCard() === 'top');
    assert.strictEqual(c.hasPhoneCard(), false);
    c.setTurnCard('phone');
    await sleep(200);
    assert.strictEqual(c.turnCard(), 'top', 'no phone card without the render offering it');
    render.carplayCard = 0;
    render._broadcast(render._status());
    await until('offered', () => c.hasPhoneCard());
    c.setTurnCard('phone');
    await until('phone', () => c.turnCard() === 'phone');
    c.setTurnCard('none');
    await until('none', () => c.turnCard() === 'none' && render.carplayCard === 0);
    c.close();
});

test('CarPlay map view: colours at once, same view on both screens, patchd\'s word decides', async (render, patch) => {
    patch.carplayView = { colours: 'night', same_view: 0, dropped: false, supported: true, panels_info: 0 };
    const c = control();
    c.open();
    await until('view', () => c.mapColours() === 'night');
    assert.strictEqual(c.sameView(), false);
    c.setMapColours('auto');
    assert.strictEqual(c.mapColours(), 'auto', 'the asked colours show at once');
    await until('saved', () => patch.carplayView.colours === 'auto' && c.mapColours() === 'auto');
    c.toggleSameView();
    await until('same view', () => patch.carplayView.same_view === 1 && c.sameView() === true);
    assert.ok(/next connection/.test(c.sameViewText()), c.sameViewText());
    patch.carplayView = Object.assign({}, patch.carplayView, { same_view: 0, dropped: true });
    patch._broadcast(patch._status());
    await until('dropped', () => c.sameViewDroppedText() !== '');
    patch.carplayView = Object.assign({}, patch.carplayView, { supported: false });
    patch._broadcast(patch._status());
    await until('unsupported', () => c.mapColours() === null && c.sameView() === null);
    c.close();
});

test('render unreachable while patched', async (render, patch) => {
    /* Only the patch daemon is up (the render socket is absent in this case). */
    const c = new WazeClusterControl({ renderPath: `/tmp/woc-none-${process.pid}.sock`, patchPath: PSOCK, retryMs: 100 });
    c.open();
    await until('patch up', () => c.connectedPatch());
    patch.announce('patched', 'high', null);
    await until('map unavailable', () => c.statusText() === 'Status: Patched' && c.mapText() === 'Cluster map: Unavailable');
    assert.strictEqual(c.connectedRender(), false);
    c.close();
});

test('logs: before the logs service runs, unavailable and nothing to save', async () => {
    const l = new LogsControl({ path: LSOCK, retryMs: 50 });
    l.open();
    assert.strictEqual(l.statusText(), 'Saved logs: Connecting…');
    await until('absent', () => l.socket.link === 'absent');
    assert.strictEqual(l.statusText(), 'Saved logs: Unavailable');
    assert.strictEqual(l.canSave(), false);
    assert.strictEqual(l.url(), null);
    assert.strictEqual(l.urlText(), 'Address: —');
    assert.deepStrictEqual(l.rows(), ['', '', '', '', '']);
    l.close();
});

test('logs: Save logs saves once, then lists the archive; the address and QR text follow the service', async () => {
    const logs = new FakeLogs(LSOCK);
    await logs.listen();
    try {
        const l = new LogsControl({ path: LSOCK, retryMs: 50 });
        l.open();
        await until('state', () => l.state);
        assert.strictEqual(l.statusText(), 'Saved logs: None');
        assert.strictEqual(l.urlText(), `Address: ${logs.url}`);
        assert.strictEqual(l.canSave(), true);
        l.save();
        await until('saving', () => l.statusText() === 'Saved logs: Saving…');
        assert.strictEqual(l.canSave(), false, 'no second save while one runs');
        await until('saved', () => l.statusText() === 'Saved logs: 1');
        assert.strictEqual(logs.count('save'), 1);
        assert(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC · 412 KB$/.test(l.rows()[0]), l.rows()[0]);
        assert.deepStrictEqual(l.rows().slice(1), ['', '', '', '']);
        logs.url = null;
        logs.announce();
        await until('hotspot off', () => l.urlText() === 'Address: Wi-Fi hotspot off');
        assert.strictEqual(l.url(), null);
        logs.failWith = 'no-space';
        l.save();
        await until('no space', () => l.statusText() === 'Saved logs: Not enough space');
        logs.failWith = 'too-large';
        l.save();
        await until('too large', () => l.statusText() === 'Saved logs: Too large to save');
        l.close();
        await until('closed', () => logs._clients.size === 0);
        assert.strictEqual(l.state, null);
        l.save();
        await sleep(50);
        assert.strictEqual(logs.count('save'), 3, 'nothing sent once closed');
    } finally {
        await logs.close();
        try { fs.unlinkSync(LSOCK); } catch (e) { /* gone */ }
    }
});

async function main() {
    let failed = 0;
    for (const t of tests) {
        const needsServers = t.fn.length > 0;
        const render = new FakeRender(RSOCK);
        const patch = new FakePatch(PSOCK);
        if (needsServers) {
            await render.listen();
            await patch.listen();
        }
        try {
            await t.fn(render, patch);
            console.log(`ok   ${t.name}`);
        } catch (err) {
            failed++;
            console.log(`FAIL ${t.name}\n     ${err && err.stack}`);
        } finally {
            if (needsServers) {
                await render.close();
                await patch.close();
            }
            [RSOCK, PSOCK, PENDING].forEach((p) => {
                try {
                    fs.unlinkSync(p);
                } catch (e) {
                    /* gone */
                }
            });
        }
    }
    console.log(`${tests.length - failed}/${tests.length} passed`);
    process.exit(failed ? 1 : 0);
}

main();
