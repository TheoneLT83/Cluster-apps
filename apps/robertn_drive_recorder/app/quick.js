'use strict';
/**
 * Save clip on a 1-8 button, stored from the app's page: registers it with the head unit under its own uuid
 * while the controller is on Save clip, and saves a clip when that button is pressed (the app opens as well).
 *
 * A press starts the app (startReason BOOKMARK) or, while it runs, arrives as a change of visibility with the
 * bookmark's uuid. A tile stored on a button has the tile's uuid instead: it only opens the app.
 */
/* The button's own id: the same on every car and in every version, a stored button keeps it. */
const UUID = 'e5edc182-05c9-5c5b-9819-044a980911ca';
const ACTION = 'save-clip', SAME_PRESS_MS = 1500, WAIT_MS = 5000;

/** quick({ app, log, save }): save() saves a clip. Returns { offer() }: the controller is on Save clip. */
function quick(o) {
    const { app, log } = o;
    let offered = false, last = 0;
    const same = (id) => String(id).toLowerCase() === UUID;
    const press = (how) => {
        if (Date.now() - last < SAME_PRESS_MS) return;      // told twice: one press
        last = Date.now();
        log.info('1-8 button: Save clip (' + how + ')');
        o.save();
    };
    const seen = () => {
        try {
            const v = app.getVisibilityData && app.getVisibilityData();
            if (v && v.visible !== false && String(v.reason) === 'BOOKMARK' && same(v.sourceUuid)) press('running');
        } catch (e) { log.warn('1-8 visibility: ' + e); }
    };
    try {
        if (app && app.on) app.on('changeVisibility', seen);
        if (app && String(app.startReason) === 'BOOKMARK' && app.getLastExecutedBookmarkUuid && same(app.getLastExecutedBookmarkUuid())) press('started the app');
    } catch (e) { log.warn('1-8 button: ' + e); }
    return {
        offer() {
            if (offered) return;
            offered = true;
            if (!app || typeof app.registerBookmark !== 'function') { log.info('1-8 store: this head unit has none for apps'); return; }
            const timer = setTimeout(() => log.warn('1-8 store: no answer'), WAIT_MS);
            Promise.resolve().then(() => app.registerBookmark({ uuid: UUID, extraData: { action: ACTION } }))
                .then(() => log.info('1-8 store: Save clip registered'), (e) => log.warn('1-8 store: refused (' + String((e && e.message) || e).slice(0, 300) + ')'))
                .then(() => clearTimeout(timer));
        },
    };
}

module.exports = { quick, UUID };
