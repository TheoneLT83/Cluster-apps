// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * in_use - whether the car is in use, from its own state (VehicleCondition): false once it is locked and left (parked or
 * standby, nobody in it), true with anybody in it, and on a car that does not send it.
 *
 *   const inUse = watchInUse(signals, log);   inUse() -> true | false
 *   watchRestart(signals, log, fn)            fn(true | false): see below
 */
const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
// statusConditionVehicle, names or wire numbers: 1-3 = parked or standby, nobody in the car
const LEFT = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3 };
const NAMES = Object.assign({ WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 }, LEFT);

function watchInUse(signals, log) {
    let used = true;
    signals.watch(CONDITION, '1', {
        VehicleCondition: (v) => {
            const raw = v && v.statusConditionVehicle, n = typeof raw === 'number' ? raw : NAMES[raw];
            if (!(n >= 1 && n <= 12) || used === n > 3) return;
            used = n > 3;
            log.info(used ? 'the car is in use again: the cameras\' state is read' : 'the car is locked and left: the cameras\' state is not read, so it can sleep');
        },
    }, log).catch((e) => log.warn('car state: ' + (e && e.message || e)));
    return () => used;
}

/**
 * watchRestart(signals, log, fn): fn(true) once the head unit is about to restart (its power mode RESET_MODE_USER_OFF, well
 * before its services go), fn(false) when it is on after all. Any other mode (off, asleep) says nothing.
 */
const LIFECYCLE = 'de.bmw.infotainment.lifecycle.lifecycle.Lifecycle';
const RESET = { RESET_MODE_USER_OFF: 15 };
const ON = { ICONIC_EXPERIENCE_MODE: 60, FOND_LOCK: 80, WELCOME_SCREEN: 90, GOODBYE_SCREEN: 92, FULL_ON_USER_ON: 99, ENTERTAINMENT_MODE_USER_ON: 100 };
const isOne = (modes, v) => Object.keys(modes).some((k) => v === k || v === modes[k]);

function watchRestart(signals, log, fn) {
    let last = false;
    signals.watch(LIFECYCLE, 'Front', {
        powerStateDetailed: (v) => {
            const now = isOne(RESET, v) ? true : isOne(ON, v) ? false : last;
            if (now === last) return;
            last = now;
            fn(now);
        },
    }, log).catch((e) => log.warn('power mode: ' + (e && e.message || e)));
}

module.exports = { watchInUse, watchRestart };
