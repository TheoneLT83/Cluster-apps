'use strict';
/**
 * Opens the app's main screen for an entry point (a tile, the home-screen widget, a bookmark).
 *
 * The HMI can refuse the state (INVALID_UUID / INVALID_COMPONENTID): right after a tap started the
 * app, and when one tap arrives twice, the second time with the screen already up. A screen that is
 * up needs nothing more; otherwise it is asked for again, `RETRY_MS` apart, instead of needing a
 * second tap.
 */
const RETRY_MS = 800;
const text = (e) => String(e && e.message ? e.message : e) + ' ' + JSON.stringify(e || {});

/** open(uuid, tries); map(uuid) and show(uuid) return promises, isShown() says whether the screen is up. */
function opener(o) {
    let opening = null;
    const open = (uuid, tries) => {
        if (opening) return opening;   // MainApp can send the same tap twice
        let again = false;
        opening = Promise.resolve().then(() => o.map(uuid)).then(() => o.show(uuid))
            .catch((e) => {
                if (!/INVALID/.test(text(e))) o.log.error('open entry state', e);
                else if (o.isShown()) o.log.info('open entry state: on screen already');
                else if ((tries || 1) > 1) again = true;
                else o.log.error('open entry state', e);
            })
            .then(() => {
                opening = null;
                if (again) setTimeout(() => { if (!o.isShown()) open(uuid, tries - 1); }, o.retryMs || RETRY_MS);
            });
        return opening;
    };
    return open;
}

/**
 * What one press means, for an app whose 1-8 button does something of its own (o.bookmark).
 *
 * MainApp reports a press as two events, milliseconds apart and in either order: a tap on the tile
 * as UNSPECIFIED and ENTRY_POINT, a 1-8 button as BOOKMARK and ENTRY_POINT. The ENTRY_POINT beside
 * a BOOKMARK opens nothing; one that comes first waits `WAIT_MS` for the event beside it.
 *
 * o: open(uuid), bookmark(uuid) (a promise; false: open the app instead), log. Returns on(uuid, reason).
 */
const PAIR_MS = 2000, WAIT_MS = 400;
function presses(o) {
    const pair = o.pairMs || PAIR_MS;
    let marked = 0, waiting = null;
    const stop = () => { clearTimeout(waiting); waiting = null; };
    return (uuid, reason) => {
        const why = String(reason);
        if (!o.bookmark) return o.open(uuid);
        if (why === 'BOOKMARK') {
            // its ENTRY_POINT came first (waiting), or is still to come
            marked = waiting ? 0 : Date.now();
            stop();
            return Promise.resolve().then(() => o.bookmark(uuid))
                .catch((e) => { o.log.error('1-8 button', e); return false; })
                .then((ok) => (ok === false ? o.open(uuid) : undefined));
        }
        if (why !== 'ENTRY_POINT') { stop(); return o.open(uuid); }
        if (marked && Date.now() - marked < pair) { marked = 0; return undefined; }
        stop();
        waiting = setTimeout(() => { waiting = null; o.open(uuid); }, o.waitMs || WAIT_MS);
        return undefined;
    };
}

module.exports = { opener, presses };
