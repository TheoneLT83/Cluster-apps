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

module.exports = { opener };
