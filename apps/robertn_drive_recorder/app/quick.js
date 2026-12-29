'use strict';
/**
 * Save clip in the app list: a row of its own beside Drive recorder (app.json "entries"), which BMW stores on a 1-8 button
 * like any app. Pressed, either way, it saves a clip and the app opens (the kit does that for every row of an app).
 *
 * One press arrives as two events with the row's uuid, milliseconds apart: UNSPECIFIED (a tap) or BOOKMARK (a 1-8 button)
 * and ENTRY_POINT. A press that starts the app came before it listened: the start reason and the last uuid tell.
 */
const ENTRY = 'ROBERTN_DRIVE_RECORDER_SAVE_CLIP', SAME_PRESS_MS = 1500;

/** The row's uuid, from the app's description as the head unit gives it, or the package's own file. */
function uuidOf(app) {
    const from = (d) => ((d && d.application && d.application.entryPoints) || []).filter((e) => e.name === ENTRY).map((e) => String(e.uuid).toLowerCase())[0];
    let id = from(app && app.appDescription);
    // app.js runs from <package>/javascript or <app>/source/javascript
    ['../rhmiData/application.json', '../../rhmiData/application.json'].forEach((f) => { if (!id) try { id = from(require(f)); } catch (e) { /* the other one */ } });
    return id || null;
}

/** quick({ app, log, save }): save() saves a clip. */
function quick(o) {
    const { app, log } = o, uuid = o.uuid || uuidOf(app);
    let last = 0;
    if (!uuid || !app) { log.warn('Save clip: not in the app list'); return; }
    const press = (id, why) => {
        if (String(id).toLowerCase() !== uuid || Date.now() - last < SAME_PRESS_MS) return;
        last = Date.now();
        log.info('Save clip pressed (' + why + ')');
        o.save();
    };
    app.on('entryPointExecute', (id, reason) => press(id, reason));
    const start = String(app.startReason);
    if (start === 'ENTRY_POINT' || start === 'BOOKMARK') press(app.getLastExecutedEntryPointUuid && app.getLastExecutedEntryPointUuid(), start + ', started the app');
}

module.exports = { quick, uuidOf, ENTRY };
