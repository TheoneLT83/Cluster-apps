// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * icons.js - the small line icons in front of the switches: draw(cv, name, cx, cy, c), about 24 px across,
 * centred at cx, cy, in colour c. An unknown name draws nothing.
 */
const LW = 2;

const ICONS = {
    // a folded map
    map(cv, x, y, c) {
        cv.polyline([[x - 10, y - 6], [x - 3.5, y - 9], [x + 3.5, y - 6], [x + 10, y - 9], [x + 10, y + 6], [x + 3.5, y + 9],
            [x - 3.5, y + 6], [x - 10, y + 9], [x - 10, y - 6]], LW, c);
        cv.line(x - 3.5, y - 9, x - 3.5, y + 6, LW, c);
        cv.line(x + 3.5, y - 6, x + 3.5, y + 9, LW, c);
    },
    // a roundel, struck through
    guide(cv, x, y, c) {
        cv.arc(x, y, 7.5, 7.5 + LW, 0, 360, c);
        cv.line(x - 9, y + 9, x + 9, y - 9, LW, c);
    },
    // a traffic light
    light(cv, x, y, c) {
        cv.strokeRoundRect(x - 5.5, y - 11, 11, 22, 3, LW, c);
        [-5.5, 0, 5.5].forEach((d) => cv.circle(x, y + d, 2.2, c));
    },
    // the info bar: a box in three
    bar(cv, x, y, c) {
        cv.strokeRoundRect(x - 11, y - 6, 22, 12, 3, LW, c);
        cv.line(x - 3.5, y - 3, x - 3.5, y + 3, LW, c);
        cv.line(x + 3.5, y - 3, x + 3.5, y + 3, LW, c);
    },
    // a camera
    camera(cv, x, y, c) {
        cv.strokeRoundRect(x - 11, y - 7, 22, 15, 3, LW, c);
        cv.arc(x, y + 0.5, 3.5, 3.5 + LW, 0, 360, c);
        cv.fillRect(x - 5, y - 10, 7, 3, c);
    },
    // the windscreen with the picture on it
    hud(cv, x, y, c) {
        cv.polyline([[x - 11, y + 8], [x - 8, y - 8], [x + 8, y - 8], [x + 11, y + 8], [x - 11, y + 8]], LW, c);
        cv.roundRect(x - 4, y - 3, 8, 5, 1, c);
    },
    // both arrows
    turn(cv, x, y, c) {
        cv.quad([[x - 12, y], [x - 4, y - 6], [x - 4, y + 6], [x - 12, y]], c);
        cv.quad([[x + 12, y], [x + 4, y - 6], [x + 4, y + 6], [x + 12, y]], c);
    },
    // the gear lever's D
    gear(cv, x, y, c) {
        cv.strokeRoundRect(x - 10, y - 10, 20, 20, 4, LW, c);
        cv.text('D', x, y + 5, 14, c, { align: 'center', font: 'bold' });
    },
    // a dial with its needle
    speed(cv, x, y, c) {
        cv.arc(x, y + 3, 9, 9 + LW, -120, 120, c);
        cv.line(x, y + 3, x + 5, y - 3, LW, c);
        cv.circle(x, y + 3, 2, c);
    },
    // a crescent moon
    night(cv, x, y, c) {
        cv.arc(x, y, 7, 9, 190, 430, c);
        cv.arc(x + 4.5, y - 4.5, 7, 9, 170, 280, c);
    },
    // a warning triangle
    warn(cv, x, y, c) {
        cv.polyline([[x, y - 10], [x + 11, y + 9], [x - 11, y + 9], [x, y - 10]], LW, c);
        cv.line(x, y - 3, x, y + 3, LW, c);
        cv.circle(x, y + 6, 1.3, c);
    },
    // one window over another
    layers(cv, x, y, c) {
        cv.strokeRoundRect(x - 10, y - 8, 14, 11, 2, LW, c);
        cv.roundRect(x - 4, y - 2, 14, 11, 2, c);
    },
    // a note: two heads joined by a beam
    music(cv, x, y, c) {
        cv.circle(x - 6, y + 7, 3.5, c);
        cv.circle(x + 7, y + 5, 3.5, c);
        cv.line(x - 3, y + 7, x - 3, y - 8, LW, c);
        cv.line(x + 10, y + 5, x + 10, y - 10, LW, c);
        cv.line(x - 3, y - 8, x + 10, y - 10, LW + 1, c);
    },
    // a person
    person(cv, x, y, c) {
        cv.arc(x, y - 4, 4, 4 + LW, 0, 360, c);
        cv.arc(x, y + 11, 8, 8 + LW, -70, 70, c);
    },
    // the cluster's two dials
    cluster(cv, x, y, c) {
        cv.arc(x - 6, y + 2, 6, 6 + LW, -130, 130, c);
        cv.arc(x + 6, y + 2, 6, 6 + LW, -130, 130, c);
    },
    // a lightning bolt
    bolt(cv, x, y, c) {
        cv.polyline([[x + 3, y - 11], [x - 6, y + 2], [x, y + 2], [x - 3, y + 11], [x + 6, y - 2], [x, y - 2], [x + 3, y - 11]], LW, c);
    },
    // a battery, part full
    battery(cv, x, y, c) {
        cv.strokeRoundRect(x - 11, y - 6, 20, 12, 2, LW, c);
        cv.fillRect(x + 10, y - 3, 3, 6, c);
        cv.fillRect(x - 8, y - 3, 9, 6, c);
    },
    // a thermometer
    temp(cv, x, y, c) {
        cv.strokeRoundRect(x - 3, y - 11, 6, 15, 3, LW, c);
        cv.circle(x, y + 7, 5, c);
    },
    // a tyre
    tyre(cv, x, y, c) {
        cv.arc(x, y, 9, 9 + LW, 0, 360, c);
        cv.arc(x, y, 4, 4 + LW, 0, 360, c);
    },
    // a fuel pump
    fuel(cv, x, y, c) {
        cv.strokeRoundRect(x - 8, y - 10, 11, 20, 2, LW, c);
        cv.fillRect(x - 6, y - 8, 7, 6, c);
        cv.line(x + 3, y - 4, x + 8, y, LW, c);
        cv.line(x + 8, y, x + 8, y + 8, LW, c);
    },
    // a clock
    clock(cv, x, y, c) {
        cv.arc(x, y, 9, 9 + LW, 0, 360, c);
        cv.line(x, y, x, y - 6, LW, c);
        cv.line(x, y, x + 4, y + 2, LW, c);
    },
    // a stopwatch
    timer(cv, x, y, c) {
        cv.arc(x, y + 1, 8, 8 + LW, 0, 360, c);
        cv.line(x - 3, y - 11, x + 3, y - 11, LW, c);
        cv.line(x, y + 1, x + 4, y - 3, LW, c);
    },
};

function draw(cv, name, cx, cy, c) {
    const f = ICONS[name];
    if (f) f(cv, cx, cy, c);
}

module.exports = { draw, ICONS };
