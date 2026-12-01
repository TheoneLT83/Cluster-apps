// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * road_page - the Road page: the road as the car's cameras and sensors see it (lanes, road users, signs, the traffic
 * light, parking sensors), drawn by Raslin777's Road Sight (road_*.js, MIT). Read-only: it subscribes to the
 * driver-assistance services of road_services.js while the page is open, and to nothing once it closes.
 *
 *   const road = new RoadPage({ signals, log, codes });   codes() -> 'a' | 'b': green_light.js's colour codes
 *   road.open()    road.close()    road.draw(cv, now)   the scene over the whole canvas
 */
const SERVICES = require('./road_services.js');
const { Collector } = require('./road_collector.js');
const scene = require('./road_scene.js');
const drive = require('./road_drive.js');
const { Steady } = require('./road_steady.js');

class RoadPage {
    constructor(o) {
        this.signals = o.signals;
        this.log = o.log;
        this.codes = o.codes || (() => 'a');   // the camera's traffic-light colour codes: green_light.js CODES
        this.collector = null;
        this.trail = null;
        this.steady = null;
    }

    get isOpen() { return !!this.collector; }

    open() {
        if (this.collector) return;
        const trail = this.trail = scene.lightTrail();
        this.steady = new Steady();
        const c = this.collector = new Collector(this.signals, SERVICES, this.log, {
            logFirst: () => true,
            onValue: (service, member, value, now) => { if (member === 'RecognitionTrafficLightCamera') trail.note(scene.readLight(value), now); },
        });
        c.start().then(() => {
            const snap = c.snapshot();
            this.log.info('road: ' + snap.filter((s) => /subscribed/.test(s.state)).length + ' of ' + snap.length + ' services subscribed');
        }, (e) => this.log.warn('road: ' + (e && e.message || e)));
    }

    close() {
        if (!this.collector) return;
        this.collector.stop();
        this.collector = null;
    }

    /* The drive view (the memory between frames, road_steady.js) once it holds a picture, else the plain scene. */
    draw(cv, now) {
        if (!this.collector) return;
        scene.setLamps(this.codes() === 'b' ? { 0: 'red', 2: 'green' } : { 1: 'red', 2: 'red', 3: 'green' });
        const picture = scene.build(this.collector.snapshot());
        picture.trail = this.trail ? this.trail.list() : [];
        picture.asked = null; picture.frame = ''; picture.road = null; picture.ahead = null;
        const memory = this.steady, seen = memory.update(picture, now);
        picture.mapped = seen ? seen.mapped : null; picture.twins = seen ? seen.twins : '';
        picture.guided = seen ? seen.guided : null;
        if (seen) drive.drawDrive(cv, picture, Object.assign(seen, { whole: (n, v, s) => memory.whole(n, v, s) }), now, false);
        else scene.drawScene(cv, picture, now);
    }
}

module.exports = { RoadPage };
