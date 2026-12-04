// SPDX-License-Identifier: MIT
// Road Sight 0.9.8 by Raslin777 (github.com/Raslin777/mgu-private-apps), MIT: LICENSE-road-sight.txt
'use strict';
// The scene page: a picture of what the front camera reports, redrawn from the
// latest values the collector holds. Read-only.
//
// Assumed, not verified on a car: the float values are metres and metres per
// second, a road user's heading is in radians and a lane line's angle in degrees,
// x points ahead of the car and y to its left, and the entries of the object
// events line up by list position.
const { gapFor, text: gaugeText } = require('./road_gauge.js');
const { words: lotWords } = require('./road_lots.js');
const FRESH_MS = 1500;        // lanes and objects arrive about 17 times a second; older values are not drawn
const SIGN_HOLD_MS = 2500;    // signs are only sent while one is in view
const LAST_SIGN_MS = 120000;  // how long the panel still names the last sign
const TRAIL_GAP_MS = 2000;    // no traffic-light event for this long ends a run of one colour code
const TRAIL_KEEP = 8, PARK_NONE = 250;
const RANGE = 120, BACK = 8, MAX_LIST = 20;
const OBJECTS = 'ObjectRecognitionFrontCamera2';

/* ---------- reading values ---------- */
function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
function flag(v) { return v === true || v === 1 || v === 'true'; }
function list(v) { return Array.isArray(v) ? v : []; }
function unfilled(v) { return v === 255 || v === 'SIGNAL_UNFILLED' || v === undefined || v === null; }
// Enum values arrive as names; a number is looked up in the same order the catalog lists them.
function name(v, table) {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && table && table[v] !== undefined) return table[v];
    return v === undefined || v === null ? '' : String(v);
}
// The object that holds `key`: the value itself or a wrapper one or two levels down.
function holder(v, key, depth) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if (v[key] !== undefined) return v;
    if ((depth || 0) >= 2) return null;
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) { const found = holder(v[keys[i]], key, (depth || 0) + 1); if (found) return found; }
    return null;
}
function latest(snapshot, service, member) {
    for (let i = 0; i < snapshot.length; i++) {
        if (snapshot[i].name !== service) continue;
        const members = snapshot[i].members;
        for (let k = 0; k < members.length; k++) if (members[k].name === member) return members[k].count ? members[k] : null;
    }
    return null;
}
function fresh(member, limit, key) {
    if (!member || member.age === null || member.age === undefined || member.age > limit) return null;
    return holder(member.value, key);
}

const OBJECT_TYPE = ['PEDESTRIAN', 'CYCLIST', 'BIKE_MOTORBIKE_MOPED', 'CAR_WITH_OR_WITHOUT_TRAILER', 'TRUCK_BUS_VAN',
    'OTHER_VEHICLE_CUSTOMARY_ROAD_USER_ACCORDING_TO_SCENE_CATALOGUE', 'UNKNOWN'];
const KIND = { PEDESTRIAN: 'pedestrian', CYCLIST: 'cyclist', BIKE_MOTORBIKE_MOPED: 'bike', CAR_WITH_OR_WITHOUT_TRAILER: 'car', TRUCK_BUS_VAN: 'truck' };
//                length, width, height when the camera gives none
const SIZE = { pedestrian: [0.6, 0.6, 1.75], cyclist: [1.8, 0.6, 1.7], bike: [2.1, 0.8, 1.5], car: [4.5, 1.85, 1.5], van: [5.4, 2, 2.3], truck: [9, 2.5, 3.3],
    bus: [12, 2.55, 3.1], other: [3, 1.6, 1.5] };
const LABEL = { pedestrian: 'Pedestrian', cyclist: 'Cyclist', bike: 'Motorbike', car: 'Car', van: 'Van', truck: 'Truck or bus', bus: 'Bus', other: 'Road user' };
const MOVEMENT = { 0: 'STATIONARY_OR_PARKING_OBJECT_UNKNOWN', 1: 'STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_ONCOMING',
    2: 'STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_SAME_AS_EGOVEHICLE', 3: 'STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_CROSSING',
    4: 'MOVING_OBJECT_MOVEMENT_DIRECTION_ONCOMMING', 5: 'MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE',
    6: 'MOVING_OBJECT_MOVEMENT_DIRECTION_CROSSING', 8: 'STATIONARY_OR_PARKING_OBJECT_ONCOMING',
    9: 'STATIONARY_OR_PARKING_OBJECT_SAME_AS_EGOVEHICLE', 10: 'STATIONARY_OR_PARKING_OBJECT_CROSSING' };
const TUBE = ['INITIALIZATION_UNKNOWN', 'OBJECT_IN_EGO_LANE', 'OBJECT_IN_NEXT_LANE_LEFT', 'OBJECT_IN_NEXT_BUT_ONE_LANE_LEFT',
    'OBJECT_IN_NEXT_LANE_RIGHT', 'OBJECT_IN_NEXT_BUT_ONE_LANE_RIGHT'];
const REFERENCE = ['CORNER_FRONT_LEFT', 'MIDDLE_FRONT', 'CORNER_FRONT_RIGHT', 'MIDDLE_SIDE_RIGHT', 'CORNER_REAR_RIGHT', 'MIDDLE_REAR',
    'CORNER_REAR_LEFT', 'MIDDLE_SIDE_LEFT'];
// where the reported point sits on the object: [towards its front, towards its left], each -1..1
const REFERENCE_AT = { CORNER_FRONT_LEFT: [1, 1], MIDDLE_FRONT: [1, 0], CORNER_FRONT_RIGHT: [1, -1], MIDDLE_SIDE_RIGHT: [0, -1],
    CORNER_REAR_RIGHT: [-1, -1], MIDDLE_REAR: [-1, 0], CORNER_REAR_LEFT: [-1, 1], MIDDLE_SIDE_LEFT: [0, 1] };
const FLASH = ['INITIALIZATION_STATUS_UNKNOWN', 'NO_FLASHING', 'FLASHING_LEFT', 'FLASHING_RIGHT', 'HAZARD_FLASHING'];
const BRAKE = ['INITIALIZATION_STATUS_UNKNOWN', 'NO_BRAKING', 'REGULAR_BRAKING', 'HEAVY_BREAKING'];
const LINE_TYPE = ['UNKNOWN', 'DASHED', 'SOLID', 'DOTTED', 'ROAD_EDGE', 'DOUBLE_LINE_CROSSABLE', 'DOUBLE_LINE_UNCROSSABLE',
    'MULTIPLE_LINES_CROSSABLE', 'MULTIPLE_LINES_UNCROSSABLE', 'CURB', 'SNOW_EDGE', 'STRUCTURED'];
const LINE_COLOUR = ['UNKNOWN', 'WHITE', 'YELLOW', 'BLUE', 'GREEN', 'RED'];
const MODEL = ['LANE_BOUNDARY_MODEL_AVAILABLE', 'LANE_BOUNDARY_MODEL_AVAILABLE_REDUCED', 'LANE_BOUNDARY_MODEL_NOT_AVAILABLE'];
const STATUS = ['ELEMENT_MEASURED_FIRST_TIME_ELEMENT_NEW', 'ELEMENT_MEASURED_FIRST_TIME_ELEMENT_NEW_PARTLY_OCCLUDED', 'ELEMENT_MEASURED',
    'ELEMENT_MEASURED_PARTLY_OCCLUDED', 'ELEMENT_PREDICTED', 'ELEMENT_PREDICTED_PARTLY_OCCLUDED'];
// ... and of a road user in the camera's list, which has a shorter table of its own (the interface catalog; no value of it has been seen on a car)
const OBJECT_STATUS = ['ELEMENT_MEASURED_FIRST_TIME_ELEMENT_NEW', 'ELEMENT_MEASURED', 'ELEMENT_PREDICTED'];
const FORM = { 0: 'INITIALIZATION_STATUS_UNKNOWN', 2: 'ROUND', 3: 'TRIANGLE', 4: 'RECTANGLE', 5: 'DIAMOND' };
const UNIT = ['INITIALIZATION_STATUS_UNKNOWN', 'KM_H', 'MPH'];
const WEATHER = ['RAIN', 'SNOW', 'FOG', 'GLARE', 'CLEAR'];
const SIGN_TYPE = { 5: 'SPEED_LIMIT', 20: 'STOP_SIGN', 21: 'GIVE_WAY' };
const VISIBILITY = ['REGULAR_ENVIRONMENT_CONDITIONS', 'RAIN_SNOW', 'FOG', 'CAMERA_COVERED'];

function pretty(text) {
    return String(text || '').replace(/^DS_/, '').replace(/_+/g, ' ').trim().toLowerCase();
}

/* ---------- lane lines ---------- */
// The car sends four lines in a fixed order. The head unit's own positioning service reads them
// as the left and right line of the car's lane, then the next line to the left and to the right
// (LaneBoundariesImpl::onLaneBoundariesEvent in libnavsens_mgu.so, firmware 21-11).
const SLOT = ['left', 'right', 'next left', 'next right'];
// A line's angle arrives in DEGREES. On the test car a certain, measured line on a straight road
// came with angle 0.4478: as radians that would be 26 degrees across the lane. Versions up to
// 0.4.1 took it as radians, which threw the lines across the picture (0.4.0) and then left most
// of them out (0.4.1). No program in the head unit uses the angle, so this rests on the car's
// values, not on BMW's code.
const DEG = Math.PI / 180;
// Each part of a line carries "invalid" flags: bit n set means the part's n-th number is not
// given, and the unused bits are set as well. Read off the test car: 252 for a point, a base and
// a first piece that were all given, 255 for a second piece that was not, and 254 for the line
// itself (existence probability given, the two vertical curvatures not).
function invalid(flags, bit) { return typeof flags === 'number' && isFinite(flags) && ((flags >> bit) & 1) === 1; }
function given(value, flags, bit) { return invalid(flags, bit) ? null : num(value); }
// The state of a line of the own lane, shown by its colour the way the instrument cluster tints
// its two lane "rails". The rule is this app's own: the distance from the car's side to the line.
// The car's width is the one BMW's scene service gives; without it, the test car's body (ownCar).
const CAR = { len: 5, wid: 1.9 };   // metres, used until the car says otherwise
// Where the camera's list of road users counts from. The number it sends is not the gap to the road
// user. Read off three photos that show the app's number and the vehicle itself through the
// windscreen (2026-11-28 and 2026-12-01): 11 was sent with about 4 m between the bumpers, 14 with
// about 6 m, and a car crossing some 30 m off was sent as 30, which rules out feet. That fits
// metres counted from the middle of the own car's rear axle (BMW's usual zero point) to the middle
// of the road user: on the test car 4.1 m from the axle to the nose, plus half the other vehicle.
// Good to about a metre and a half; no number of the list itself has been photographed.
// The owner has since reported, three times, road users at about half the distance shown. From 0.9.7 the app
// measures what the number counts in against the car's own speed (gauge.js); this reading is what is drawn while
// that measurement says metres, or says nothing yet.
const AXLE = { nose: 4.1, share: 0.78 };   // rear axle to the nose: on the test car (G12), and as a share of a length the car sends
const NEAR_LINE = 0.3;   // the car's side closer than this to the line: amber
const ON_LINE = 0.05;    // closer than this, or over it: red
// What a line must keep to before it is drawn as a lane line: one the car drives along is within
// a few degrees of its direction and bends gently.
const LINE = {
    sure: 0.5,       // the camera's own existence probability, 0 to 1
    angle: 12,       // degrees off the car's direction
    curve: 0.03,     // 1/m, a bend of 33 m radius
    change: 0.002,   // 1/m2, how fast the bend may tighten
    aside: 12,       // metres to the side at the car
    short: 3         // metres of line the camera vouches for
};
// A line is two joined curve pieces: offset, heading and curvature at its start, and how fast the
// curvature changes in each piece. Returns the line, { out: why } for one the camera reports but
// that is not drawn, or null for an empty place in the list. Both carry `raw`, the numbers as sent.
// `half` is half the car's width.
function boundary(b, props, slot, half) {
    if (!b || typeof b !== 'object') return null;
    const start = b.pointSegment1 || {}, base = b.baseSegment1 || {}, one = b.parametersSegment1 || {}, two = b.parametersSegment2 || {};
    const y0 = given(start.y, start.commonPoint2DInvalidFlags, 1);
    if (y0 === null) return null;
    const quality = name(b.modelQualifier, MODEL);
    if (quality === 'LANE_BOUNDARY_MODEL_NOT_AVAILABLE' || unfilled(b.modelQualifier)) return null;
    if (b.statusMeasurement === 255 || b.statusMeasurement === 'SIGNAL_UNFILLED') return null;
    const prob = given(b.existenceProbability, b.laneBoundaryInvalidFlags, 0);
    if (prob !== null && prob < 0.05) return null;
    const length = n => (n === null || n < 0 ? 0 : Math.min(n, RANGE));
    const fb = base.commonClothoidBaseInvalidFlags, f1 = one.commonClothoidParametersInvalidFlags, f2 = two.commonClothoidParametersInvalidFlags;
    const x0 = given(start.x, start.commonPoint2DInvalidFlags, 0) || 0, deg = given(base.angle, fb, 0), c = given(base.curvature, fb, 1) || 0;
    const k1 = given(one.curvatureChange, f1, 0) || 0, k2 = given(two.curvatureChange, f2, 0) || 0;
    // The far piece is only used when it is given and its bend is believable. Whether its length
    // is its own or is counted from the start of the line is not known; it is taken as counted
    // from the start, the reading that never draws further than the camera vouches for. The test
    // car sent no far piece in the one message that was read.
    const l1 = length(given(one.validLength, f1, 1)), reach = Math.max(l1, Math.abs(k2) > LINE.change ? 0 : length(given(two.validLength, f2, 1)));
    if (reach <= 0) return null;
    const raw = { slot: slot, y: y0, deg: deg, len: reach };
    const out = why => ({ out: why, raw: raw });
    if (reach < LINE.short) return out('too short');
    if (prob !== null && prob < LINE.sure) return out('unsure (' + Math.round(prob * 100) + '%)');
    if (deg !== null && Math.abs(deg) > LINE.angle) return out(Math.round(Math.abs(deg)) + ' deg off');
    if (Math.abs(y0) > LINE.aside) return out('too far aside');
    if (Math.abs(c) > LINE.curve || Math.abs(k1) > LINE.change) return out('too curved');
    const info = props && props.typeInfo || {};
    // the camera is carrying the line on from memory instead of seeing it
    const predicted = /PREDICTED/.test(name(b.statusMeasurement, STATUS));
    // How far the car's side is from a line of its own lane; below zero the car is over the line.
    const gap = slot === 0 ? y0 - half : slot === 1 ? -y0 - half : null;
    // The sideways offset is the number BMW's own software relies on, so a line without an angle
    // is still drawn, straight ahead.
    return { x0: x0, y0: y0, a: (deg || 0) * DEG, c: deg === null ? 0 : c, k1: deg === null ? 0 : k1, k2: deg === null ? 0 : k2, l1: l1,
        start: x0 - BACK, end: x0 + reach, slot: slot, raw: raw, predicted: predicted,
        type: name(info.type, LINE_TYPE) || 'UNKNOWN', colour: name(props && props.color, LINE_COLOUR) || 'UNKNOWN',
        gap: gap, state: gap === null || predicted ? '' : gap < ON_LINE ? 'on' : gap < NEAR_LINE ? 'near' : '' };
}
// Sideways position of a line at distance x ahead.
function laneY(b, x) {
    const s = x - b.x0;
    if (s <= b.l1) return b.y0 + b.a * s + b.c * s * s / 2 + b.k1 * s * s * s / 6;
    const l = b.l1, t = s - l;
    const y = b.y0 + b.a * l + b.c * l * l / 2 + b.k1 * l * l * l / 6, heading = b.a + b.c * l + b.k1 * l * l / 2, curve = b.c + b.k1 * l;
    return y + heading * t + curve * t * t / 2 + b.k2 * t * t * t / 6;
}
function lanes(snapshot, half) {
    const v = fresh(latest(snapshot, 'LaneBoundaries', 'LaneBoundaries'), FRESH_MS, 'laneBoundaryFront');
    if (!v) return { lines: [], out: [], raw: [], width: null, visibility: '', routing: '' };
    const props = list(v.laneBoundaryPropertiesFront), road = v.laneRecognitionFront || {};
    const read = list(v.laneBoundaryFront).slice(0, 8).map((b, i) => boundary(b, props[i], i, half)).filter(Boolean);
    const lines = read.filter(l => !l.out), width = given(road.widthEgoLane, road.laneRecognitionInvalidFlags, 0);
    return { lines: lines, out: read.filter(l => l.out).map(l => l.out), raw: read.map(l => l.raw),
        width: width !== null && width > 1.5 && width < 7 ? width : null,
        visibility: unfilled(road.visibilityConditions) ? '' : name(road.visibilityConditions, VISIBILITY),
        routing: unfilled(road.routing) ? '' : name(road.routing) };
}
// The car's own verdict on a lane change: to the left, to the right or none, with how sure it is.
// Both lane services carry one; the camera's is tried first. Not seen on a car yet.
const CHANGE = ['UNKNOWN', 'DRIVING_LANE_CHANGE_LEFT', 'DRIVING_LANE_CHANGE_RIGHT', 'NO_LANE_CHANGE'];
function laneChange(snapshot) {
    const read = service => {
        const v = fresh(latest(snapshot, service, 'LaneChange'), FRESH_MS, 'laneChangeInfo'), info = v && v.laneChangeInfo;
        if (!info || typeof info !== 'object') return null;
        const kind = name(info.laneChange, CHANGE), sure = given(info.existenceProbability, info.laneChangeInfoStructInvalidFlags, 0);
        const dir = /LEFT/.test(kind) ? 'left' : /RIGHT/.test(kind) ? 'right' : '';
        return { dir: dir, kind: kind, sure: sure, shown: dir !== '' && (sure === null || sure >= 0.5) };
    };
    return read('LaneBoundaries') || read('Lanes');
}
// Which lanes the car sees beside its own, and of what kind: the one to the left and to the right,
// and the one beyond each of them. Two lanes on each side is all the car reports; it is the only
// source of lanes beyond the neighbours (the camera measures the lines of the own lane and of
// its two neighbours, and the navigation's map gives an app no lane count). `ahead` holds what
// the same message says for further along the road ("foresight"): shown as sent, not drawn.
// The car sends this message (33 a second on the test car); no value of it has been photographed.
const LANE_KIND = ['KLANETYPEUNKNOWN', 'KLANETYPEHARDSHOULDER', 'KLANETYPECARPOOLLANE', 'KLANETYPEONCOMINGDIRECTIONLANE', 'KLANETYPEEGODIRECTIONLANE'];
function beside(snapshot) {
    const v = fresh(latest(snapshot, 'Lanes', 'LanesDetection'), FRESH_MS, 'laneEgo');
    if (!v) return null;
    const lane = l => {
        if (!l || typeof l !== 'object') return { sure: null, exists: false, kind: '' };
        const sure = given(l.lane_existence_probability, l.invalid_flags, 0), kind = name(l.laneType, LANE_KIND);
        return { sure: sure, exists: sure !== null && sure >= 0.5,
            kind: /ONCOMING/.test(kind) ? 'oncoming' : /SHOULDER/.test(kind) ? 'hard shoulder' : /CARPOOL/.test(kind) ? 'carpool' : /EGODIRECTION/.test(kind) ? 'same way' : '' };
    };
    return { left: lane(v.laneLeft), right: lane(v.laneRight), leftNext: lane(v.laneLeftNext), rightNext: lane(v.laneRightNext),
        ahead: { left: lane(v.laneLeftForesight), right: lane(v.laneRightForesight), leftNext: lane(v.laneLeftNextForesight), rightNext: lane(v.laneRightNextForesight) } };
}
// The assistance computer's own road model: the left, the own and the right lane, each as a centre
// line of up to five curve pieces with a width. It is the lane data the car prepares for display.
// Nothing is drawn from it yet: only the own lane's numbers are shown as sent, so that a photo
// tells what they look like on the car.
function roadModel(snapshot) {
    const v = fresh(latest(snapshot, 'DAADataServer', 'RoadModel'), FRESH_MS, 'egoLane');
    const lane = v && v.egoLane;
    if (!lane || typeof lane !== 'object') return null;
    const line = lane.centerLine || {}, start = line.startPoint || {}, pieces = list(line.segments), count = num(line.numSegments);
    let len = 0;
    pieces.slice(0, count === null ? 5 : Math.max(0, Math.min(count, 5))).forEach(p => { const l = num(p && p.valid_length); if (l !== null && l > 0) len += l; });
    return { y: num(start.y), angle: num((pieces[0] || {}).angle), width: num(lane.width), len: len, pieces: count, sure: num(lane.existenceProbability) };
}

/* ---------- BMW's own scene ---------- */
// The head unit runs a program, SAbController ("Sicht/Absicht"), that takes the assistance
// computer's raw data, filters it and sends out a finished scene for the Assisted Driving View:
// which lanes there are (centre and width), the road users it chose to show (class, lane,
// position, size, highlight), how each line of the own lane is to be shown (including the lane
// departure and lane change warnings), a lane-change manoeuvre and the cruise control's state.
// This reads that scene. It reaches an app: with 0.5.1 on the test car its road users and the
// hands-off plate showed (the owner's report, 2026-11-29). No value of it has been photographed,
// so its units and zero point are still taken as assumed (metres, x ahead, y left, lanes and
// road users in one frame in which the own car sits at egoVehicle.positionY).
const DISPLAY = ['DO_NOT_DISPLAY', 'DISPLAY', 'DISPLAY_REDUCED'];
const MARKING = ['NOT_VISIBLE', 'VISIBLE', 'VISIBLE_REDUCED', 'VISIBLE_WARNING_LANE_CHANGE', 'VISIBLE_WARNING_LANE_DEPARTURE'];
const MANEUVER = ['NO_MANEUVER', 'LANE_CHANGE_LEFT', 'LANE_CHANGE_RIGHT', 'LANE_CHANGE_SEARCH_LEFT', 'LANE_CHANGE_SEARCH_RIGHT'];
const ACC_STATE = ['OFF', 'ACTIVE', 'OVERRULED', 'TAKE_OVER_REQUEST', 'STANDBY'];
const FOLLOW = ['NOT_FOLLOWING', 'FOLLOWING', 'REQUEST_START_DRIVING', 'OVERRULED', 'TAKE_OVER_REQUEST'];
const HIGHLIGHT = ['NONE', 'FOLLOWING', 'WARNING'];
const SCENE_CLASS = { 0: 'MOTORBIKE', 1: 'MOPED', 2: 'CYCLIST', 3: 'CAR_WITHOUT_TRAILER', 4: 'CAR_WITH_TRAILER', 5: 'VAN', 6: 'TRUCK', 7: 'TRUCK_WITH_TRAILER', 8: 'BUS', 255: 'UNKNOWN' };
const HANDS_OFF = ['NOT_AVAILABLE', 'AVAILABLE', 'ACTIVE'];
// What BMW's class of a road user is drawn as, and what it is called.
const SCENE_LOOK = { MOTORBIKE: ['bike', 'Motorbike'], MOPED: ['bike', 'Moped'], CYCLIST: ['cyclist', 'Cyclist'], CAR_WITHOUT_TRAILER: ['car', 'Car'],
    CAR_WITH_TRAILER: ['car', 'Car with trailer'], VAN: ['van', 'Van'], TRUCK: ['truck', 'Truck'], TRUCK_WITH_TRAILER: ['truck', 'Truck with trailer'], BUS: ['bus', 'Bus'] };
function lookOf(kind) { return Object.prototype.hasOwnProperty.call(SCENE_LOOK, kind) ? SCENE_LOOK[kind] : ['other', 'Road user']; }
const SCENE_MS = 2000;
function bmwScene(snapshot) {
    const v = fresh(latest(snapshot, 'SichtAbsicht', 'cyclicSceneUpdate'), SCENE_MS, 'egoVehicle');
    if (!v || !v.egoVehicle || typeof v.egoVehicle !== 'object') return null;
    const ego = v.egoVehicle, lsa = ego.lsaState && typeof ego.lsaState === 'object' ? ego.lsaState : {};
    const acc = ego.accState && typeof ego.accState === 'object' ? ego.accState : {}, egoY = num(ego.positionY) || 0;
    const lanes = list(v.lanes).map(l => (l && typeof l === 'object' ? { id: num(l.laneId), on: flag(l.available), y: num(l.centerY), wide: num(l.width) } : null))
        .filter(l => l && l.on && l.y !== null && l.wide !== null && l.wide > 1.5 && l.wide < 7 && Math.abs(l.y) < 30).slice(0, 8)
        .map(l => ({ id: l.id, y: l.y - egoY, wide: l.wide }));
    // speed: along the road, over the ground (the name says "absolute"), taken as metres per second
    const objects = list(v.detectedObjects).map(o => (o && typeof o === 'object' ? { id: num(o.objectId), kind: name(o.classification, SCENE_CLASS), lane: num(o.laneId),
        x: num(o.positionX), y: num(o.positionY), len: within(o.length, 0.2, 30, 0), wid: within(o.width, 0.2, 5, 0), hgt: within(o.height, 0.3, 5, 0),
        speed: within(o.absoluteVelocityX, -100, 100, null), mark: name(o.highlighting, HIGHLIGHT) } : null))
        .filter(o => o && o.x !== null && o.y !== null && o.x > -BACK && o.x < 200 && Math.abs(o.y) < 40 && (o.len > 0 || o.wid > 0)).slice(0, MAX_LIST)
        .map(o => {
            // Sideways, BMW's number is taken as measured in the same frame as its lanes. BMW also names the
            // lane each road user is in. Where the two contradict each other (the number puts it well outside
            // the lane BMW names) and the number fits as a distance from that lane's middle, it is read that
            // way: a road user BMW has in the next lane is then not drawn in the car's own.
            const lane = o.lane === null ? null : lanes.filter(l => l.id === o.lane)[0] || null, reach = lane ? lane.wide / 2 + 0.8 : 0;
            const byLane = !!lane && Math.abs(o.y - egoY - lane.y) > reach && Math.abs(o.y) <= reach;
            return Object.assign(o, { sent: o.y, y: byLane ? lane.y + o.y : o.y - egoY, byLane: byLane, look: lookOf(o.kind)[0], label: lookOf(o.kind)[1] });
        });
    const manoeuvre = name(lsa.lsaManeuver, MANEUVER), following = name(acc.followingState, FOLLOW);
    // the catalog spells this member with zeros in place of two of its letters
    const hands = name(ego.hands0ff0ption60State !== undefined ? ego.hands0ff0ption60State : ego.handsOffOption60State, HANDS_OFF);
    return { display: name(v.displayState, DISPLAY), egoY: egoY, egoLane: num(ego.laneId), speed: within(ego.absoluteVelocityX, -100, 100, null),
        lanes: lanes, objects: objects,
        left: name(lsa.laneMarkingDisplayLeft, MARKING), right: name(lsa.laneMarkingDisplayRight, MARKING),
        leftLane: num(lsa.laneMarkingLaneIdLeft), rightLane: num(lsa.laneMarkingLaneIdRight),
        change: /LEFT/.test(manoeuvre) ? 'left' : /RIGHT/.test(manoeuvre) ? 'right' : '', searching: /SEARCH/.test(manoeuvre),
        hands: HANDS_OFF.indexOf(hands) >= 0 ? hands : '',
        acc: name(acc.accState, ACC_STATE), following: following, wanted: num(acc.desiredDistance), actual: num(acc.actualDistance) };
}
// The own car's length and width, as BMW's scene service gives them for its own view. A field:
// sent on subscribing and when it changes, so it is used whatever its age. Not seen on a car, and
// whether the width counts the mirrors is not known. Without it the test car's body is used.
function ownCar(snapshot) {
    const m = latest(snapshot, 'SichtAbsicht', 'configuration');
    const v = m && (holder(m.value, 'egoVehicleLength') || holder(m.value, 'egoVehicleWidth'));
    if (!v) return { len: CAR.len, wid: CAR.wid, sent: null };
    return { len: within(v.egoVehicleLength, 3, 7, CAR.len), wid: within(v.egoVehicleWidth, 1.4, 2.6, CAR.wid), sent: [num(v.egoVehicleLength), num(v.egoVehicleWidth)] };
}
// BMW's scene lists the road users its Assisted Driving View shows, each with the lane it is in.
// One the camera's own list has too stays the camera's box, which knows brake lights and
// indicators; it takes BMW's highlight and, where the camera gives no speed, BMW's. One the camera
// does not have is added as a vehicle of its own, so that traffic in the lanes beside the car is
// drawn. Assumed, not confirmed: BMW's position is the middle of the road user, in metres, on a
// road drawn straight (the bend of the own lane is added back).
//
// BMW's scene is a picture for its own view, not a measurement: its program has settings that
// squeeze distances so that far road users fit the view, and that carry a lost road user on by
// prediction. Drawn beside the camera's list as it is, the same vehicle then stands twice: once
// where the camera sees it and once nearer, in the same lane, moving at another pace. So:
// - A road user of BMW's is the camera's one when it is in the same lane (within TWIN.across
//   sideways, both measured from the road's line) and stands where BMW's squeezing could have
//   put it: no more than TWIN.along beyond the camera's, and nearer by no more than TWIN.along
//   plus, beyond the first TWIN.near metres, what squeezing down to TWIN.squeeze would make.
//   Where several fit, the best fit is taken first.
// - In the car's own lane, beyond the patch right in front of the car that the camera cannot
//   see (TWIN.near), nothing of BMW's is put in front of a road user the camera reports there:
//   the camera would have seen it. Beside the own lane a road user only BMW has stays drawn.
const TWIN = { across: 1.6, along: 6, squeeze: 0.3, near: 10, own: 1.75 };
// BMW's word on the lane of one of its road users, in the camera's terms: the car's own lane, another one, or not said.
function tubeOf(o, bmw) { return o.lane === null || bmw.egoLane === null ? '' : o.lane === bmw.egoLane ? 'OBJECT_IN_EGO_LANE' : 'OBJECT_IN_ANOTHER_LANE'; }
function mergeUsers(users, bmw, curve) {
    if (!bmw) return users;
    const out = users.slice(), flat = u => u.y - curve(u.x), options = [], got = {}, used = {};
    bmw.objects.forEach((o, j) => users.forEach((u, i) => {
        const dy = Math.abs(flat(u) - o.y);
        if (dy <= TWIN.across && o.x <= u.x + TWIN.along && u.x <= o.x + TWIN.along + Math.max(0, o.x - TWIN.near) * (1 / TWIN.squeeze - 1)) options.push({ o: j, u: i, d: Math.abs(u.x - o.x) + dy });
    }));
    options.sort((p, q) => p.d - q.d);
    options.forEach(c => { if (got[c.o] === undefined && !used[c.u]) { got[c.o] = c.u; used[c.u] = true; } });
    bmw.objects.forEach((o, j) => {
        const y = o.y + curve(o.x);
        if (got[j] !== undefined) {
            const twin = users[got[j]];
            twin.mark = o.mark;
            if (twin.speed === null && o.speed !== null) twin.speed = Math.abs(o.speed);
            return;
        }
        if (o.x > TWIN.near && Math.abs(o.y) < TWIN.own && users.some(u => u.x > o.x && Math.abs(flat(u)) < TWIN.own && Math.abs(flat(u) - o.y) <= TWIN.across)) return;
        const look = lookOf(o.kind), size = SIZE[look[0]], back = o.speed !== null && o.speed < -2;
        out.push({ id: o.id, kind: look[0], label: look[1], x: o.x, y: y, dist: o.x, side: y, yaw: (back ? Math.PI : 0) + Math.atan(curve(o.x + 1) - curve(o.x)),
            len: o.len || size[0], wid: o.wid || size[1], hgt: o.hgt || size[2], tube: tubeOf(o, bmw),
            state: o.speed === null ? '' : Math.abs(o.speed) > 0.5 ? 'moving' : 'stopped', oncoming: back, crossing: false,
            speed: o.speed === null ? null : Math.abs(o.speed), brake: 0, flash: '', mark: o.mark, scene: true });
    });
    return out;
}
// BMW's word on how a line is shown replaces this app's own rule. It names the lane each of its
// two lines belongs to: the left edge of one lane and the right edge of another, which need not
// be the car's own lane. For the own lane, or with no lane named, the warning goes to the camera's
// left or right line as before. For another lane it goes to the camera line nearest that lane's
// edge; where the camera has no line there, the edge itself is drawn (drawEdges).
function warn(bmw, lines) {
    const out = [];
    lines.forEach(l => { if (l.slot < 2) l.state = ''; });
    [['left', bmw.left, bmw.leftLane, 1, 0], ['right', bmw.right, bmw.rightLane, -1, 1]].forEach(s => {
        const kind = /DEPARTURE/.test(s[1]) ? 'departure' : /LANE_CHANGE/.test(s[1]) ? 'change' : '';
        if (!kind) return;
        const named = s[2], own = named === null || bmw.egoLane === null || named === bmw.egoLane;
        const lane = named === null ? null : bmw.lanes.filter(l => l.id === named)[0] || null, edge = lane ? lane.y + s[3] * lane.wide / 2 : null;
        let line = own ? lines.filter(l => l.slot === s[4])[0] || null : null;
        if (!line && edge !== null) line = lines.filter(l => Math.abs(l.y0 - edge) < 1.2).sort((a, b) => Math.abs(a.y0 - edge) - Math.abs(b.y0 - edge))[0] || null;
        if (line) line.state = kind;
        out.push({ side: s[0], kind: kind, lane: named, own: own, slot: line ? line.slot : null, edge: line ? null : edge });
    });
    return out.sort((a, b) => (a.kind === 'departure' ? 0 : 1) - (b.kind === 'departure' ? 0 : 1));
}

/* ---------- road users ---------- */
function within(v, low, high, fallback) { const n = num(v); return n !== null && n > low && n < high ? n : fallback; }
// `scale` (from 0.9.7): what the camera's number along the road is divided by, where the app has measured that it
// does not count in metres, or the owner has set it (gauge.js). 1 or nothing: the reading above, unchanged.
function objects(snapshot, car, scale) {
    const k = typeof scale === 'number' && isFinite(scale) && scale > 0 ? scale : 1;
    const event = (member, key) => fresh(latest(snapshot, OBJECTS, member), FRESH_MS, key) || {};
    const pos = event('ObjectPosition', 'objectPositionInfo');
    const places = list(pos.objectPositionInfo);
    if (!places.length) return [];
    const sizes = list(pos.objectDimensionInfo);
    const kinds = list(event('ObjectRecognition', 'objectRecognitionInfo').objectRecognitionInfo);
    const moves = list(event('ObjectMovement', 'objectMovementInfo').objectMovementInfo);
    const cams = list(event('ObjectSensorSpecificFrontCamera', 'objectFrontCameraInfo').objectFrontCameraInfo);
    // How sure the camera is that the road user exists: a whole number, taken as per cent (255 for not given).
    // Not seen on a car; the first one is shown as sent in the small print.
    const probs = list(event('ObjectProbability', 'objectProbabilityInfo').objectProbabilityInfo);
    let count = num(pos.numberOfObjects);
    count = Math.min(count === null ? places.length : count, places.length, MAX_LIST);
    // the list counts from the rear axle; this app from EGO_NOSE behind the car's nose
    const shift = (car && car.sent ? AXLE.share * car.len : AXLE.nose) - EGO_NOSE;
    const out = [];
    for (let i = 0; i < count; i++) {
        const p = places[i] || {}, px = num(p.positionX), py = num(p.positionY);
        if (px === null || py === null || (px === 0 && py === 0) || Math.abs(px) > 250 || Math.abs(py) > 60) continue;
        const r = kinds[i] || {}, m = moves[i] || {}, d = sizes[i] || {}, cam = cams[i] || {};
        if (r.statusMeasurement === 255 || r.statusMeasurement === 'SIGNAL_UNFILLED') continue;
        const kind = KIND[name(r.classificationType, OBJECT_TYPE)] || 'other', dflt = SIZE[kind];
        const movement = name(r.statusMovement, MOVEMENT);
        const oncoming = /ONCOM/.test(movement), moving = /^MOVING/.test(movement);
        const len = within(d.length, 0.3, 30, dflt[0]), wid = within(d.width, 0.2, 4, dflt[1]), hgt = within(d.heigth, 0.3, 5, dflt[2]);
        const yaw = within(m.yawAngle, -7, 7, oncoming ? Math.PI : 0);
        // the point of the road user its position refers to: a member of the position entry in the older form of this list, which the
        // test car does not send (its form has none: the position is then taken as the road user's middle)
        const at = REFERENCE_AT[name(p.referencePoint !== undefined ? p.referencePoint : r.referencePoint, REFERENCE)] || [0, 0];
        const cos = Math.cos(yaw), sin = Math.sin(yaw), fx = at[0] * len / 2, fy = at[1] * wid / 2;
        const vx = num(m.speedAbsoluteX), vy = num(m.speedAbsoluteY);
        const flash = name(cam.statusFlashlight, FLASH), brake = name(cam.statusBrakingLight, BRAKE);
        const sent = num((probs[i] || {}).existenceProbability), sure = sent === null || sent === 255 || sent < 0 ? null : sent > 1 ? Math.min(sent, 100) / 100 : sent;
        // its middle in this app's frame, and the gap: from the car's nose to the nearest part of it
        const reach = (Math.abs(cos) * len + Math.abs(sin) * wid) / 2;
        let x = px - (fx * cos - fy * sin) - shift, dist = x - EGO_NOSE - reach;
        // with another scale the number is taken as counted to the road user's nearest face (gauge.js, ANCHOR); ahead of
        // the car it is never drawn into the car's own nose
        if (k !== 1) { dist = gapFor(px, k); if (px > 0) dist = Math.max(0.3, dist); x = EGO_NOSE + dist + reach; }
        out.push({ id: num(r.objectID), kind: kind, x: x, y: py - (fx * sin + fy * cos), dist: dist, sent: px, side: py,
            yaw: yaw, len: len, wid: wid, hgt: hgt, tube: name(r.drivingTubeMapping, TUBE),
            state: moving ? 'moving' : /^STOPPED/.test(movement) ? 'stopped' : /^STATIONARY/.test(movement) ? 'parked' : '',
            oncoming: oncoming, crossing: /CROSSING/.test(movement),
            speed: vx === null ? null : Math.sqrt(vx * vx + (vy || 0) * (vy || 0)),
            brake: brake === 'HEAVY_BREAKING' ? 2 : brake === 'REGULAR_BRAKING' ? 1 : 0,
            flash: flash === 'FLASHING_LEFT' ? 'left' : flash === 'FLASHING_RIGHT' ? 'right' : flash === 'HAZARD_FLASHING' ? 'both' : '',
            sure: sure, sureSent: sent,
            // the camera's own word that it did not measure this road user in this message, and carries it on by itself
            predicted: /PREDICTED/.test(String(name(r.statusMeasurement, OBJECT_STATUS))) });
    }
    return out;
}
// The road user ahead in the car's own lane, nearest first.
function leadOf(items) {
    const ahead = items.filter(o => o.x > EGO_NOSE);
    let own = ahead.filter(o => o.tube === 'OBJECT_IN_EGO_LANE');
    if (!own.length && !ahead.some(o => /LANE/.test(o.tube))) own = ahead.filter(o => Math.abs(o.side) < 1.3 && !o.oncoming);
    return own.sort((a, b) => a.dist - b.dist)[0] || null;
}

/* ---------- signs, traffic light, conditions ---------- */
function signs(snapshot) {
    const member = latest(snapshot, 'SignRecognitionFrontCamera', 'TrafficSignRecognitionFrontCamera');
    const v = member && holder(member.value, 'trafficSign');
    if (!v) return { current: [], last: null, lastAge: null, unit: '' };
    const head = v.trafficSignRecognition || {}, entries = list(v.trafficSign);
    const unitName = name(head.speedLimitUnit, UNIT), unit = unitName === 'MPH' ? 'mph' : unitName === 'KM_H' ? 'km/h' : '';
    let count = num(head.numberSigns);
    count = Math.min(count === null ? entries.length : count, entries.length, MAX_LIST);
    const all = [];
    for (let i = 0; i < count; i++) {
        const s = entries[i] || {};
        if (unfilled(s.type) || s.type === 0) continue;
        const where = s.location || {}, side = s.position || {}, x = num(where.x), y = num(where.y), z = num(where.z);
        const placed = x !== null && y !== null && x > 0.5 && x < 200 && Math.abs(y) < 60;
        all.push({ type: name(s.type, SIGN_TYPE), form: name(s.trafficSignForm, FORM), value: num(s.value), unit: unit,
            x: placed ? x : null, y: placed ? y : null, z: z !== null && z > 0.3 && z < 12 ? z : 2.2,
            side: flag(side.overhead) ? 'overhead' : flag(side.left) ? 'left' : flag(side.right) ? 'right' : '' });
    }
    all.sort((a, b) => (a.x === null ? 999 : a.x) - (b.x === null ? 999 : b.x));
    const age = member.age === null || member.age === undefined ? Infinity : member.age;
    return { current: age <= SIGN_HOLD_MS ? all : [], last: all.length && age <= LAST_SIGN_MS ? all[0] : null, lastAge: age, unit: unit };
}
function isLimit(sign) { return /SPEED_LIMIT/.test(sign.type) && !/WITHDRAWAL/.test(sign.type) && sign.value !== null && sign.value > 0; }
function signText(sign) {
    return isLimit(sign) ? 'limit ' + sign.value + (sign.unit ? ' ' + sign.unit : '') : pretty(sign.type) || 'sign';
}
// The legacy traffic-light event carries raw codes only. ID 63 and colour 15 are the catalog's
// defaults, taken here as "no light". On the test car a light came as ID 3, colour 2, quality 10.
// Colour codes 0 (red) and 2 (green) have been matched on the car; see LAMP.
function readLight(value) {
    const v = holder(value, 'trafficLightColor');
    if (!v) return null;
    const id = num(v.trafficLightID), colour = num(v.trafficLightColor);
    return { present: id !== null && id !== 63 && colour !== null && colour !== 15, id: id, colour: colour,
        status: num(v.trafficLightStatus), arrow: num(v.trafficLightArrow), quality: num(v.qualityRecognitionTrafficLight),
        at: [num(v.trafficLightPositionX), num(v.trafficLightPositionY), num(v.trafficLightPositionZ)] };
}
function light(snapshot) {
    const v = fresh(latest(snapshot, 'TrafficLightRecognitionFrontCameraLegacy', 'RecognitionTrafficLightCamera'), FRESH_MS, 'trafficLightColor');
    return v ? readLight(v) : null;
}
// Remembers how long each colour code lasted, which is how the codes are matched to colours:
// the short phase between a green and a red one is yellow.
function lightTrail() {
    const runs = [];   // { code: a colour code, or null for no light; from; to }
    return {
        note(seen, now) {
            const code = seen && seen.present ? seen.colour : null;
            let last = runs[runs.length - 1];
            if (last && now - last.to > TRAIL_GAP_MS) {      // the event stopped for a while: no light in between
                if (last.code === null) last.to = now; else runs.push(last = { code: null, from: last.to, to: now });
            }
            if (last && last.code === code) last.to = now;
            else runs.push({ code: code, from: last ? last.to : now, to: now });
            while (runs.length > TRAIL_KEEP) runs.shift();
        },
        // Oldest first, without the time before the first light and after the last one.
        list() {
            let from = 0, to = runs.length;
            while (from < to && runs[from].code === null) from++;
            while (to > from && runs[to - 1].code === null) to--;
            return runs.slice(from, to).map(r => ({ code: r.code, ms: r.to - r.from }));
        }
    };
}
// The legacy sign event gives the speed limit as a class code, not decoded.
function limitClass(snapshot) {
    const v = fresh(latest(snapshot, 'TrafficSignRecognition', 'TrafficSignRecognition'), 5000, 'presentClassLimitSpeed');
    const cls = v ? num(v.presentClassLimitSpeed) : null;
    return cls === null || cls < 0 || cls >= 250 ? null : { cls: cls, unit: num(v.unitOfMeasurementSpeedLimit) };
}
// Parking sensors: four sectors on each half of the front and of the rear bumper, as raw numbers.
// Taken as centimetres, with 250 and above as "nothing in range" (the test car sent 253 with
// nothing near) and sector 1 as the outermost. None of that is confirmed. These are fields,
// sent when a value changes, so they are used whatever their age.
function sectors(snapshot, member, end) {
    const m = latest(snapshot, 'ParkDistanceInformation', member);
    const v = m && holder(m.value, 'gapBarrierSector1PDC' + end + 'SLH');
    if (!v) return null;
    const cell = (side, i) => {
        const n = num(v['gapBarrierSector' + i + 'PDC' + end + 'S' + side + 'H']);
        return { name: side + i, value: n !== null && n >= 0 && n < PARK_NONE ? n : null };
    };
    return [cell('L', 1), cell('L', 2), cell('L', 3), cell('L', 4), cell('R', 4), cell('R', 3), cell('R', 2), cell('R', 1)];   // left to right
}
function parking(snapshot) {
    const front = sectors(snapshot, 'FrontDistanceNotificationPDC2', 'F'), rear = sectors(snapshot, 'RearDistanceNotificationPDC2', 'R');
    if (!front && !rear) return null;
    let nearest = null;
    [['front', front], ['rear', rear]].forEach(end => (end[1] || []).forEach(c => {
        if (c.value !== null && (!nearest || c.value < nearest.value)) nearest = { value: c.value, end: end[0], name: c.name };
    }));
    return { front: front, rear: rear, nearest: nearest };
}
// The legacy "vehicle ahead" fields: raw numbers without a known unit.
function ahead(snapshot) {
    const g = fresh(latest(snapshot, 'GapVehicleAhead', 'GapVehicleDrivingAhead'), 3000, 'gapVehicleDrivingAhead');
    if (!g) return null;
    const measured = name(g.statusMeasurementVehicleDrivingAhead);
    return { seen: !/^(KEIN|0$|FUNKTION|SIGNAL|13$|14$|15$)/.test(measured) && measured !== '', gap: num(g.gapVehicleDrivingAhead),
        lamp: /LICHT_AN|^1$/.test(name(g.lampStatusVehicleDrivingAhead)) ? 'lights on' : /LICHT_AUS|^0$/.test(name(g.lampStatusVehicleDrivingAhead)) ? 'lights off' : '' };
}
function weather(snapshot) {
    const v = fresh(latest(snapshot, 'Weather', 'RecognitionWeather'), 10000, 'statusWeatherCamera');
    if (!v || v.statusWeatherCamera === 255) return '';
    const status = name(v.statusWeatherCamera, WEATHER);
    return /^[A-Z_]+$/.test(status) && status !== 'UNKNOWN' ? pretty(status) : '';
}
// What the camera says about the weather: its kind, how far it can see, and a strength number
// whose scale is not known. The test car sent "clear", sight unknown and strength 0.
const SIGHT = ['SIGHT_0', 'SIGHT_1_TO_50', 'SIGHT_50_TO_100', 'SIGHT_100_TO_150', 'SIGHT_150_TO_300', 'SIGHT_GREATER_THAN_300'];
const SIGHT_TEXT = { SIGHT_0: 'no sight', SIGHT_1_TO_50: 'sight under 50 m', SIGHT_50_TO_100: 'sight 50 to 100 m', SIGHT_100_TO_150: 'sight 100 to 150 m',
    SIGHT_150_TO_300: 'sight 150 to 300 m', SIGHT_GREATER_THAN_300: 'sight over 300 m' };
const SIGHT_METRES = { SIGHT_0: 5, SIGHT_1_TO_50: 50, SIGHT_50_TO_100: 100, SIGHT_100_TO_150: 150, SIGHT_150_TO_300: 300 };
function sky(snapshot) {
    const v = fresh(latest(snapshot, 'Weather', 'RecognitionWeather'), 10000, 'statusWeatherCamera');
    if (!v) return null;
    const status = v.statusWeatherCamera === 255 ? '' : name(v.statusWeatherCamera, WEATHER);
    const sight = v.rangeOfSightCamera === 255 || v.rangeOfSightCamera === undefined ? '' : name(v.rangeOfSightCamera, SIGHT);
    const kind = /^(RAIN|SNOW|FOG|GLARE|CLEAR)$/.test(status) ? status.toLowerCase() : '', strength = num(v.statusWeatherIntensityCamera);
    if (!kind && !SIGHT_TEXT[sight]) return null;
    return { kind: kind, sight: SIGHT_TEXT[sight] || '', reach: SIGHT_METRES[sight] || null, strength: strength !== null && strength >= 0 && strength < 250 ? strength : null };
}
/* ---------- the navigation and the map ---------- */
// The type of the road the car is on, as the navigation's map has it. From it follow two things
// the picture's rules use: whether traffic can come the other way on this carriageway, and whether
// it is a motorway, where there are no pedestrians and no traffic lights. The road's name and the
// next junction come from the route guidance service. Fields: sent on subscribing and on a change,
// so they are used whatever their age. None of this has been seen on a car.
const { STREET, roadText } = require('./road_ahead.js');
const DISTANCE_UNIT = { 1: 'km', 2: 'mi', 3: 'mi', 4: 'm', 5: 'yd', 6: 'ft', KM: 'km', MILE_UK: 'mi', MILE_US: 'mi', METER: 'm', YARD: 'yd', FEET: 'ft' };
const GUIDING = ['INACTIVE', 'CALCULATING_ROUTE', 'ACTIVE'];
// A name the navigation gives as a list of pieces (texts, spaces, icons): the texts, joined.
function described(value) {
    const d = holder(value, 'elements');
    return d ? list(d.elements).map(e => (e && typeof e.text === 'string' ? e.text : '')).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
}
// A field's value may arrive bare or wrapped as { value: ... }.
function bare(v) { return v && typeof v === 'object' && !Array.isArray(v) && v.value !== undefined ? v.value : v; }
// The navigation's lane row: the lanes it shows before a turn or an exit while route guidance runs (the
// row of arrows in the head-up display and the instrument cluster). Each lane has the direction of the
// route in it, the other arrows painted on it, and whether it is one to take; between the lanes
// stands whether the line is solid or dashed; and the row says which lane the car is in. A field of
// the route guidance service, which the app already listened to; from 0.8.0 the lanes are drawn from it.
// No value of it has been seen on a car. Assumed: the lanes are listed from the left to the right, and
// the car's lane is given as a place in that list, counted from 0. An entry marked "ellipsis" is not a
// lane: it stands for more lanes on that side than the row shows.
const TURN = ['NONE', 'STRAIGHT_ON', 'LEFT', 'SLIGHT_LEFT', 'HARD_LEFT', 'RIGHT', 'SLIGHT_RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT', 'UTURN_LEFT'];
const LANE_INFO = ['NONE', 'ELLIPSIS', 'BUS', 'HOV', 'SCOOTER', 'BIKE', 'TOLL_ETC', 'TOLL_CASH', 'TOLL_ETC_CASH', 'BLOCKED'];
const MARKER = ['', 'SOLID', 'DASHED'];
function laneRow(snapshot) {
    const m = latest(snapshot, 'Guidance', 'currentLaneGuiding'), v = m && holder(m.value, 'rows');
    if (!v) return null;
    const sent = list(v.rows).filter(r => r && typeof r === 'object' && list(r.lanes).length).slice(0, 3);
    if (!sent.length) return null;   // the field is there and empty: no lane row is shown just now
    const turns = d => (Array.isArray(d) ? d : d === undefined || d === null ? [] : [d]).map(x => name(x, TURN)).filter(x => TURN.indexOf(x) > 0);
    // one row: its lanes without the "more lanes" entries, the lines between them, and the stretch of the route it holds for, as sent
    const one = row => {
        const all = list(row.lanes).slice(0, 14).map(l => {
            const o = l && typeof l === 'object' ? l : {}, take = turns(o.directionsToFollow).concat(turns(o.directionToFollow)).filter((d, i, a) => a.indexOf(d) === i);
            return { take: take, other: turns(o.otherDirections).filter(d => take.indexOf(d) < 0), on: flag(o.isHighlighted), info: name(o.additionalLaneInfo, LANE_INFO) };
        });
        const moreLeft = all.length > 1 && all[0].info === 'ELLIPSIS', moreRight = all.length > 1 && all[all.length - 1].info === 'ELLIPSIS';
        const lanes = all.slice(moreLeft ? 1 : 0, all.length - (moreRight ? 1 : 0)), sentBest = num(row.recommendedCarPositionLaneIndex);
        const inRow = n => (n !== null && n - (moreLeft ? 1 : 0) >= 0 && n - (moreLeft ? 1 : 0) < lanes.length && Math.round(n) === n ? n - (moreLeft ? 1 : 0) : null);
        return { lanes: lanes, markers: list(row.laneMarkers).map(x => name(x, MARKER)), best: inRow(sentBest), moreLeft: moreLeft, moreRight: moreRight, sentBest: sentBest,
            len: num(row.length), toGo: num(row.distanceToDestination), inRow: inRow };
    };
    // The first row is the road the car is on: the car's lane is a place in it. The rows after it are the lanes further
    // along the route (the instrument cluster stacks them above the first), kept as `next`.
    const rows = sent.map(one), first = rows[0], sentCar = num(v.carPositionLaneIndex);
    const out = Object.assign({}, first, { car: first.inRow(sentCar), sentCar: sentCar, rows: list(v.rows).length, next: rows.slice(1) });
    rows.forEach(r => { delete r.inRow; }); delete out.inRow;
    return out;
}
// The row in a few letters, for the small print: S straight on, L and R left and right (s slight, h hard), U a U-turn;
// a star marks a lane to take, brackets the lane the car is in, dots more lanes than the row shows.
const TURN_LETTER = { STRAIGHT_ON: 'S', LEFT: 'L', SLIGHT_LEFT: 'sL', HARD_LEFT: 'hL', RIGHT: 'R', SLIGHT_RIGHT: 'sR', HARD_RIGHT: 'hR', UTURN_RIGHT: 'U', UTURN_LEFT: 'U' };
function rowText(row) {
    const lane = (l, i) => { const t = l.take.concat(l.other).map(d => TURN_LETTER[d]).join('+') || '-', mark = t + (l.on ? '*' : '') + (l.info && l.info !== 'NONE' ? ' ' + pretty(l.info) : ''); return i === row.car ? '[' + mark + ']' : mark; };
    return (row.moreLeft ? '... ' : '') + row.lanes.map(lane).join(' | ') + (row.moreRight ? ' ...' : '');
}
// The same with the direction of the route in each lane kept apart from the other arrows: "S/R" is straight on for the
// route, with a right arrow that is not the route's. For the rows further along, where it matters which arrows are grey.
function nextText(row) {
    const say = l => (l.take.map(d => TURN_LETTER[d]).join('+') || '-') + (l.other.length ? '/' + l.other.map(d => TURN_LETTER[d]).join('+') : '') + (l.on ? '*' : '');
    return (row.moreLeft ? '... ' : '') + row.lanes.map(say).join(' | ') + (row.moreRight ? ' ...' : '');
}
// Two older signals about the same thing, shown as sent and not used. The head unit sends its lane row to the
// instrument cluster in a short form (which lanes are shown, which are best, the car's lane); and the catalog has a
// message with which a unit in the car tells the navigation how many lanes there are and which one the car is in.
// Whether this car sends either to an app is not known.
function laneSignals(snapshot) {
    const rows = [], bits = n => (typeof n === 'number' && isFinite(n) ? (n >>> 0).toString(2) : '--');
    const old = latest(snapshot, 'LaneGuiding', 'laneGuiding'), o = old && holder(old.value, 'currentLane');
    if (o) rows.push('lane signal to the cluster: car in lane ' + code(o.currentLane) + ', shown ' + bits(o.currentGuidingHighlightedLanes) + ', best ' + bits(o.currentGuidingBestLanes) +
        ', shift ' + code(o.laneShift) + ', ' + (pretty(name(o.statusLaneGuiding)) || '--'));
    const back = latest(snapshot, 'FeedbackLaneGuiding', 'correctionDataLaneGuiding'), f = back && holder(back.value, 'currentNumberOfLanes');
    if (f) rows.push('lane word from the car: ' + code(f.currentNumberOfLanes) + ' lanes, car in lane ' + code(f.currentLane) + ', next ' + code(f.nextNumberOfLanes) + ' lanes, ' + (pretty(name(f.useXPadData)) || '--'));
    return rows;
}
function navigation(snapshot) {
    const field = (service, member) => { const m = latest(snapshot, service, member); return m ? m.value : undefined; };
    const link = holder(field('CurrentLinkInfo', 'currentLinkInfo'), 'adasStreetType');
    const street = link && link.valid !== false && link.valid !== 0 ? name(link.adasStreetType, STREET) : '';
    const known = /^[A-Z_]+$/.test(street) ? street : '';
    const junction = holder(field('Guidance', 'nextIntersection'), 'intersection');
    const far = junction && junction.distance && typeof junction.distance === 'object' ? junction.distance : null;
    const where = junction ? described(junction.intersection) : '', shown = far && typeof far.distance === 'string' ? far.distance.trim() : '';
    const unit = far ? DISTANCE_UNIT[far.unit] || '' : '', on = bare(field('Guidance', 'isOnGuidableRoad'));
    const out = { street: known, road: described(field('Guidance', 'currentRoad')),
        next: where ? where + (shown ? ', ' + shown + (unit ? ' ' + unit : '') : '') : '',
        guiding: name(bare(field('Guidance', 'guidanceState')), GUIDING) === 'ACTIVE',
        onRoad: on === undefined || on === null ? null : flag(on),
        // no traffic the other way on this carriageway; and a motorway, without pedestrians or traffic lights
        noOncoming: /ONEWAY|WITH_DIVIDING|ENTRY|EXIT|^MOTORWAY/.test(known), fast: /MOTORWAY/.test(known),
        // the lane row of the route guidance, and the older lane signals as sent
        row: laneRow(snapshot), laneSignals: laneSignals(snapshot) };
    return out.street || out.road || out.next || out.onRoad !== null || out.row || out.laneSignals.length ? out : null;
}
// What the map service has sent about the road ahead: the most probable path as a chain of links.
// Only counted here; see mapask.js for the question the app asks about those links.
function mapPath(snapshot) {
    const m = latest(snapshot, 'MapData', 'mpp'), v = m && holder(m.value, 'mainPathLinks');
    if (!v) return null;
    const links = list(v.mainPathLinks), sum = links.reduce((n, l) => n + (l && typeof l.length === 'number' && isFinite(l.length) ? l.length : 0), 0);
    return { links: links.length, side: list(v.sidePathLinks).length, length: sum };
}
// The road as connected lane pieces, which the assistance computer of newer cars sends for their
// own driving view. Only counted and shown as sent: nothing is drawn from it before it has been seen.
function roadPieces(snapshot) {
    const m = latest(snapshot, 'RoadOutputAssistedDrivingView', 'roadSegmentUpdate'), v = m && holder(m.value, 'laneSegments');
    if (!v) return null;
    const pieces = list(v.laneSegments), first = pieces[0] && typeof pieces[0] === 'object' ? pieces[0] : {}, line = list(first.centerline);
    const point = q => (q && typeof q === 'object' ? Object.keys(q).slice(0, 3).map(k => two(q[k])).join(' / ') : '--');
    return { pieces: pieces.length, lines: list(v.laneBoundaries).length, own: num(v.egoVehicleLaneSegmentIndex), points: line.length,
        first: line.length ? point(line[0]) : '', last: line.length ? point(line[line.length - 1]) : '' };
}
function countOf(snapshot, service, member) { const m = latest(snapshot, service, member); return m ? m.count : undefined; }
function ageOf(snapshot, service, member) { const m = latest(snapshot, service, member); return m ? m.age : null; }

// Everything the picture needs, as plain values.
// `opts.gap` (from 0.9.7): gauge.scaleFor()'s { k, how, measured }, the scale of the camera's distances and where it comes from.
function build(snapshot, opts) {
    const car = ownCar(snapshot), road = lanes(snapshot, car.wid / 2), seen = signs(snapshot), bmw = bmwScene(snapshot);
    const gap = opts && opts.gap ? opts.gap : null;
    const camera = objects(snapshot, car, gap ? gap.k : 1), users = mergeUsers(camera, bmw, bend(road.lines));
    return { lanes: road.lines, lanesOut: road.out, lanesRaw: road.raw, model: roadModel(snapshot), bmw: bmw, car: car, warned: bmw ? warn(bmw, road.lines) : [],
        gap: gap,
        change: bmw && bmw.change ? { dir: bmw.change, kind: bmw.searching ? 'LOOKING_FOR_A_GAP' : 'LANE_CHANGE', sure: null, shown: true } : laneChange(snapshot),
        beside: beside(snapshot),
        laneWidth: road.width, visibility: road.visibility, routing: road.routing,
        // the lead is the camera's where it has one; a road user known from BMW's scene alone only stands in
        objects: users, lead: leadOf(camera) || leadOf(users.filter(o => o.scene)), signs: seen.current, lastSign: seen.last, lastSignAge: seen.lastAge, unit: seen.unit,
        // for the memory between frames (steady.js): the camera's own list, and a counter per source that tells a new message from an old one
        camera: camera, stamps: { camera: countOf(snapshot, OBJECTS, 'ObjectPosition'), scene: countOf(snapshot, 'SichtAbsicht', 'cyclicSceneUpdate'),
            lanes: countOf(snapshot, 'LaneBoundaries', 'LaneBoundaries') },
        nav: navigation(snapshot), map: mapPath(snapshot), pieces: roadPieces(snapshot),
        light: light(snapshot), trail: [], limit: limitClass(snapshot), parking: parking(snapshot),
        ahead: ahead(snapshot), weather: weather(snapshot), sky: sky(snapshot),
        laneAge: ageOf(snapshot, 'LaneBoundaries', 'LaneBoundaries'), objectAge: ageOf(snapshot, OBJECTS, 'ObjectPosition'),
        live: road.lines.length > 0 || road.out.length > 0 || users.length > 0 || !!(bmw && (bmw.lanes.length || bmw.objects.length)) };
}

/* ---------- drawing ---------- */
const VIEW = { x: 0, y: 30, w: 1096, h: 490 };   // the display covers the top 30 px of the canvas
const PANEL = { x: 1108, y: 40, w: 478 };
// The viewpoint: behind and above the car, looking slightly down.
const CAM = { back: 13, up: 4.6, pitch: 0.15, focal: 1050, cx: 548, horizon: 96, near: 3 };
const COS = Math.cos(CAM.pitch), SIN = Math.sin(CAM.pitch), CY = CAM.horizon + CAM.focal * Math.tan(CAM.pitch);
const C = { skyTop: '#060b14', skyLow: '#16263b', ground: '#0a1017', road: '#151c26', own: '#1d2836', white: '#e9eff8', yellow: '#f2c230',
    edge: '#7d8a9a', text: '#edf4ff', dim: '#a6b5c8', faint: '#6f8097', panel: '#090e15', card: '#121e2c', live: '#7fd9c1', warn: '#ffb62a',
    car: '#4f7fd6', lead: '#2fbf9b', oncoming: '#7f8da3', person: '#ffb62a', ego: '#cfd6e2', glass: '#2a3442', brake: '#ff3b30',
    brakeOff: '#6b1f1c', head: '#fff3c4', blink: '#ffa200', red: '#d6362c', sign: '#f4f6f8', ink: '#11161d', pole: '#5c6877', plate: '#060b14d8',
    lampOff: '#39424f', sectorOff: '#26313f', against: '#2a1a1d', shoulder: '#0e1319', fromBmw: '#8a7fd6' };
const LIT = { literal: true };

// A point in metres (ahead, left, up) to canvas pixels; null when it is behind the viewpoint.
function project(x, y, z) {
    const dx = x + CAM.back, dz = (z || 0) - CAM.up, depth = dx * COS - dz * SIN;
    if (!(depth >= CAM.near)) return null;
    return [CAM.cx - CAM.focal * y / depth, CY - CAM.focal * (dx * SIN + dz * COS) / depth, depth];
}
const shades = {};
function shade(hex, k) {
    const key = hex + k;
    if (shades[key]) return shades[key];
    const part = i => { const v = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k))); return (v < 16 ? '0' : '') + v.toString(16); };
    return (shades[key] = '#' + part(1) + part(3) + part(5));
}
// A filled four-corner shape, corners always handed over in the same turning direction.
function quad(cv, p, colour) {
    let area = 0;
    for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4]; if (!a || !b) return; area += a[0] * b[1] - b[0] * a[1]; }
    if (!isFinite(area) || Math.abs(area) < 1) return;
    cv.quad(area < 0 ? [p[3], p[2], p[1], p[0]] : p, colour);
}
function label(cv, text, x, y, size, colour, opts) {
    return cv.text(String(text), x, y, size, colour, opts ? Object.assign({ literal: true }, opts) : LIT);
}
function width(cv, text, size, opts) {
    return typeof cv.textWidth === 'function' ? cv.textWidth(String(text), size, opts ? Object.assign({ literal: true }, opts) : LIT) : String(text).length * size * 0.52;
}
// Shortens a text to a pixel width, keeping its start and its end.
function fit(cv, text, size, max) {
    let s = String(text);
    if (width(cv, s, size) <= max) return s;
    for (let keep = s.length - 3; keep > 4; keep--) {
        const head = Math.ceil(keep * 0.55), cut = s.slice(0, head) + '..' + s.slice(s.length - (keep - head));
        if (width(cv, cut, size) <= max) return cut;
    }
    return s.slice(0, 4) + '..';
}

function drawGround(cv) {
    cv.gradientRect(VIEW.x, 0, VIEW.w, CAM.horizon, [[0, C.skyTop], [1, C.skyLow]]);
    cv.fillRect(VIEW.x, CAM.horizon, VIEW.w, VIEW.y + VIEW.h - CAM.horizon, C.ground);
    [25, 50, 100].forEach(m => {
        const p = project(m, 0, 0);
        if (!p) return;
        cv.line(VIEW.x + 14, p[1], VIEW.x + 34, p[1], 1.5, C.faint);
        label(cv, m + ' m', VIEW.x + 42, p[1] + 5, 14, C.faint);
    });
}
function step(x) { return Math.max(3, (x + CAM.back) * 0.12); }
// A surface on the road between two sideways positions given as functions of the distance ahead.
function band(cv, ya, yb, from, to, colour) {
    if (!(to > from)) return;
    let prev = null, x = from;
    for (let guard = 0; guard < 200; guard++) {
        const pa = project(x, ya(x), 0), pb = project(x, yb(x), 0), cur = pa && pb ? [pa, pb] : null;
        if (prev && cur) quad(cv, [prev[0], [cur[0][0], cur[0][1] - 1], [cur[1][0], cur[1][1] - 1], prev[1]], colour);
        prev = cur;
        if (x >= to) break;
        x = Math.min(x + step(x), to);
    }
}
function strip(cv, a, b, colour) {
    band(cv, x => laneY(a, x), x => laneY(b, x), Math.max(a.start, b.start), Math.min(a.end, b.end), colour);
}
// How the own lane bends, from the camera's two lines of it: the sideways shift at a distance
// ahead, carried on in the same direction beyond where the lines end. Zero without those lines.
function bend(lines) {
    const own = lines.filter(l => l.slot < 2);
    if (!own.length) return () => 0;
    const shift = (l, x) => {
        const at = Math.min(Math.max(x, l.start), l.end), slope = laneY(l, l.end) - laneY(l, l.end - 1);
        return laneY(l, at) - l.y0 + (x > l.end ? slope * (x - l.end) : 0);
    };
    return x => own.reduce((sum, l) => sum + shift(l, x), 0) / own.length;
}
const SCENE_RANGE = 80;   // how far ahead BMW's lanes are drawn, metres
// The road surface: the own lane between its two lines, and a lane on each side where there is one.
// When the car says whether a lane exists beside its own, that decides: a lane it reports is drawn
// even without a far line (as wide as the own lane), and one it denies is not drawn. Without that
// word from the car a side lane is drawn only between two real lines.
function drawRoad(cv, m) {
    // BMW's scene names the lanes outright (centre and width): those are drawn, bent like the
    // camera's lines of the own lane, with the own lane lighter. Its lanes are straight.
    if (m.bmw && m.bmw.lanes.length) {
        const curve = bend(m.lanes);
        m.bmw.lanes.forEach(l => {
            const own = l.id !== null && l.id === m.bmw.egoLane || Math.abs(l.y) < l.wide / 2;
            band(cv, x => l.y + l.wide / 2 + curve(x), x => l.y - l.wide / 2 + curve(x), -BACK, SCENE_RANGE, own ? C.own : C.road);
        });
        return;
    }
    const at = slot => m.lanes.filter(l => l.slot === slot)[0] || null, left = at(0), right = at(1);
    if (left && right) strip(cv, left, right, C.own);
    const wide = m.laneWidth || (left && right ? Math.abs(left.y0 - right.y0) : 3.5);
    [[left, at(2), 1, m.beside && m.beside.left], [right, at(3), -1, m.beside && m.beside.right]].forEach(s => {
        const near = s[0], info = s[3];
        if (!near || (m.beside ? !(info && info.exists) : !s[1])) return;
        const far = s[1] || Object.assign({}, near, { y0: near.y0 + s[2] * wide });
        strip(cv, near, far, info && info.kind === 'oncoming' ? C.against : info && info.kind === 'hard shoulder' ? C.shoulder : C.road);
    });
}
// The road users BMW's scene shows, as flat marks on the road under this app's own boxes: green
// for the one the cruise control follows, red for one it warns about, a faint outline otherwise.
function drawMarks(cv, m) {
    if (!m.bmw) return;
    const curve = bend(m.lanes);
    m.bmw.objects.forEach(o => {
        const hl = (o.len || 4.5) / 2 + 0.4, hw = (o.wid || 1.9) / 2 + 0.3, y = o.y + curve(o.x);
        const colour = o.mark === 'FOLLOWING' ? C.lead + 'aa' : o.mark === 'WARNING' ? C.brake + 'aa' : C.edge + '55';
        quad(cv, [project(o.x + hl, y + hw, 0.01), project(o.x + hl, y - hw, 0.01), project(o.x - hl, y - hw, 0.01), project(o.x - hl, y + hw, 0.01)], colour);
    });
}
// A warning from BMW's scene for a lane edge where the camera has no line: the edge itself, in red,
// bent like the own lane.
function drawEdges(cv, m) {
    const edges = list(m.warned).filter(w => w.edge !== null);
    if (!edges.length) return;
    const curve = bend(m.lanes), far = 60;
    edges.forEach(w => {
        let x = -BACK;
        for (let guard = 0; guard < 200 && x < far; guard++) {
            const next = Math.min(x + step(x), far), p = project(x, w.edge + curve(x), 0), q = project(next, w.edge + curve(next), 0);
            if (p && q) cv.line(p[0], p[1], q[0], q[1], Math.max(1.3, Math.min(6, CAM.focal * 0.16 / ((p[2] + q[2]) / 2))), C.brake);
            x = next;
        }
    });
}
// An arrow on the road ahead while the car reports a lane change.
function drawChange(cv, change) {
    if (!change || !change.shown) return;
    const d = change.dir === 'left' ? 1 : -1, at = (x, y) => project(x, y * d, 0.02);
    quad(cv, [at(11, 0.2), at(13, 0.2), at(13, 1.7), at(11, 1.7)], C.live);
    quad(cv, [at(9.6, 1.7), at(14.4, 1.7), at(12, 2.9), at(12, 2.9)], C.live);
}
function segment(cv, b, x1, x2, shift, colour) {
    const p = project(x1, laneY(b, x1) + shift, 0), q = project(x2, laneY(b, x2) + shift, 0);
    if (!p || !q) return;
    cv.line(p[0], p[1], q[0], q[1], Math.max(1.3, Math.min(6, CAM.focal * 0.16 / ((p[2] + q[2]) / 2))), colour);
}
function drawLine(cv, b) {
    const edge = /EDGE|CURB/.test(b.type);
    // red: on the line, or BMW's own lane departure or lane change warning; amber: close to the line
    let colour = b.state === 'near' ? C.warn : b.state ? C.brake : b.colour === 'YELLOW' ? C.yellow : edge ? C.edge : C.white;
    if (b.predicted) colour += '88';
    const shifts = /DOUBLE|MULTIPLE/.test(b.type) ? [-0.14, 0.14] : [0];
    shifts.forEach(shift => {
        if (b.type === 'DASHED' || b.type === 'DOTTED') {
            const period = b.type === 'DOTTED' ? 4 : 10, on = b.type === 'DOTTED' ? 1.2 : 4;
            for (let d = Math.floor(b.start / period) * period; d < b.end; d += period) {
                const from = Math.max(d, b.start), to = Math.min(d + on, b.end);
                if (to > from) segment(cv, b, from, to, shift, colour);
            }
            return;
        }
        let x = b.start;
        for (let guard = 0; guard < 200 && x < b.end; guard++) { const next = Math.min(x + step(x), b.end); segment(cv, b, x, next, shift, colour); x = next; }
    });
}

// A box on the road: centre x, y, heading, length, width, from height z0 up to z1.
function corners(o, z0, z1) {
    const cos = Math.cos(o.yaw), sin = Math.sin(o.yaw), hl = o.len / 2, hw = o.wid / 2;
    const at = (lx, ly, z) => project(o.x + lx * cos - ly * sin, o.y + lx * sin + ly * cos, z);
    const foot = [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]];   // front left, front right, rear right, rear left
    const low = foot.map(f => at(f[0], f[1], z0)), high = foot.map(f => at(f[0], f[1], z1));
    return low.concat(high).every(Boolean) ? { low: low, high: high, at: at } : null;
}
function drawBox(cv, o, z0, z1, colour, lid) {
    const k = corners(o, z0, z1);
    if (!k) return null;
    const sides = [0, 1, 2, 3].map(i => { const j = (i + 1) % 4; return { i: i, depth: k.low[i][2] + k.low[j][2], pts: [k.low[i], k.low[j], k.high[j], k.high[i]] }; });
    sides.sort((a, b) => b.depth - a.depth).forEach(s => quad(cv, s.pts, shade(colour, s.i % 2 ? 0.55 : 0.75)));
    quad(cv, k.high, lid || colour);
    return k;
}
// A lamp on the front (+1) or rear (-1) face: u runs from the object's right (0) to its left (1), v from the ground up.
function lamp(cv, o, face, u0, u1, v0, v1, colour) {
    const hl = face * o.len / 2 * 1.01, cos = Math.cos(o.yaw), sin = Math.sin(o.yaw);
    const at = (u, v) => { const ly = (u - 0.5) * o.wid; return project(o.x + hl * cos - ly * sin, o.y + hl * sin + ly * cos, v * o.hgt); };
    quad(cv, [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], colour);
}
// Whether the front (+1) or rear (-1) face is turned towards the viewpoint.
function faces(o, face) {
    const fx = o.x + face * o.len / 2 * Math.cos(o.yaw), fy = o.y + face * o.len / 2 * Math.sin(o.yaw);
    return face * (Math.cos(o.yaw) * (-CAM.back - fx) + Math.sin(o.yaw) * (0 - fy)) > 0;
}
function drawLamps(cv, o, now) {
    if (o.kind === 'pedestrian' || o.kind === 'cyclist') return;
    const blink = Math.floor(now / 350) % 2 === 0;
    [-1, 1].forEach(face => {
        if (!faces(o, face)) return;
        const colour = face < 0 ? (o.brake ? C.brake : C.brakeOff) : C.head;
        lamp(cv, o, face, 0.06, 0.3, 0.5, 0.7, colour); lamp(cv, o, face, 0.7, 0.94, 0.5, 0.7, colour);
        if (face < 0 && o.brake === 2) lamp(cv, o, face, 0.36, 0.64, 0.8, 0.9, C.brake);
        if (blink && (o.flash === 'right' || o.flash === 'both')) lamp(cv, o, face, 0, 0.16, 0.46, 0.74, C.blink);
        if (blink && (o.flash === 'left' || o.flash === 'both')) lamp(cv, o, face, 0.84, 1, 0.46, 0.74, C.blink);
    });
}
// A road user known from BMW's scene alone has its own colour, so that a picture tells the two sources apart.
function drawUser(cv, o, lead, now, tags, unit) {
    const person = o.kind === 'pedestrian' || o.kind === 'cyclist';
    const k = drawBox(cv, o, 0, o.hgt, person ? C.person : lead ? C.lead : o.oncoming ? C.oncoming : o.scene ? C.fromBmw : C.car);
    if (!k) return;
    drawLamps(cv, o, now);
    const top = project(o.x, o.y, o.hgt + 0.5), wide = Math.abs(k.low[2][0] - k.low[3][0]) + Math.abs(k.low[0][0] - k.low[1][0]);
    // The tag: how far ahead (not for one beside the car) and, while it moves, how fast. The speed is
    // left off a road user too small in the picture for the longer tag (a car beyond about 50 m).
    const text = [o.dist >= 1 ? lengthText(o.dist, unit) : '', o.state === 'moving' && o.speed !== null && (lead || wide > 70) ? speedText(o.speed, unit) : '']
        .filter(Boolean).join(', ');
    if (!text || !top || !(lead || wide > 26) || top[0] < VIEW.x + 30 || top[0] > VIEW.x + VIEW.w - 30 || top[1] < VIEW.y + 44) return;
    // one beside the car would put its tag under the plates on the left: the tag moves right, onto the road user itself
    const hidden = top[0] < VIEW.x + 210 && top[1] > 236;
    tags.push({ text: text, x: hidden ? VIEW.x + 262 : top[0], y: top[1], lead: lead });
}
// Distance labels, each on a dark plate so it reads over lines and other cars; the nearest is drawn last.
function drawTags(cv, tags) {
    tags.forEach(t => {
        const size = t.lead ? 20 : 15, w = width(cv, t.text, size) + 14;
        cv.roundRect(t.x - w / 2, t.y - size - 2, w, size + 9, 6, C.plate);
        label(cv, t.text, t.x, t.y, size, t.lead ? C.live : C.text, { align: 'center' });
    });
}
// The own car, as long and as wide as the car says it is. Its nose stays where it was drawn before.
const EGO_NOSE = 0.6;
function drawEgo(cv, car) {
    const mid = EGO_NOSE - car.len / 2, body = { x: mid, y: 0, yaw: 0, len: car.len, wid: car.wid, hgt: 0.85 };
    drawBox(cv, body, 0.15, 0.85, C.ego);
    drawBox(cv, { x: mid - 0.3, y: 0, yaw: 0, len: car.len * 0.48, wid: car.wid - 0.28 }, 0.85, 1.42, C.glass, shade(C.ego, 0.88));
    lamp(cv, body, -1, 0.05, 0.3, 0.55, 0.85, C.brakeOff); lamp(cv, body, -1, 0.7, 0.95, 0.55, 0.85, C.brakeOff);
}

// A sign face of half-size r centred on (x, y).
function signIcon(cv, x, y, r, sign) {
    const type = sign.type, form = sign.form, limit = isLimit(sign);
    const up = k => [[x - 1, y - r * k], [x + 1, y - r * k], [x + r * k, y + r * 0.8 * k], [x - r * k, y + r * 0.8 * k]];
    const down = k => [[x - r * k, y - r * 0.8 * k], [x + r * k, y - r * 0.8 * k], [x + 1, y + r * k], [x - 1, y + r * k]];
    const diamond = k => [[x, y - r * k], [x + r * k, y], [x, y + r * k], [x - r * k, y]];
    let mark = '!', ink = C.ink;
    if (type === 'STOP_SIGN') { cv.circle(x, y, r, C.red); mark = r >= 15 ? 'STOP' : ''; ink = C.sign; }
    else if (/GIVE_WAY/.test(type)) { quad(cv, down(1), C.red); quad(cv, down(0.6), C.sign); mark = ''; }
    else if (form === 'DIAMOND') { quad(cv, diamond(1), C.ink); quad(cv, diamond(0.86), C.yellow); }
    else if (form === 'TRIANGLE') { quad(cv, up(1), C.red); quad(cv, up(0.62), C.sign); }
    else if (form === 'RECTANGLE') { cv.roundRect(x - r * 0.8, y - r, r * 1.6, r * 2, r * 0.15, C.ink); cv.roundRect(x - r * 0.8 + 2, y - r + 2, r * 1.6 - 4, r * 2 - 4, r * 0.12, C.sign); mark = ''; }
    else if (form === 'ROUND') { cv.circle(x, y, r, /WITHDRAWAL|END_OF/.test(type) ? C.edge : C.red); cv.circle(x, y, r * 0.74, C.sign); mark = ''; }
    else { cv.roundRect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7, r * 0.2, C.edge); mark = '?'; }
    if (limit) mark = String(sign.value);
    if (mark && r >= 9) {
        const size = mark.length > 3 ? r * 0.55 : mark.length > 2 ? r * 0.72 : r * 0.95;
        label(cv, mark, x, y + size * 0.36, size, limit ? C.ink : ink, { align: 'center', font: 'bold' });
    }
}
function drawSign(cv, sign) {
    const foot = project(sign.x, sign.y, 0), top = project(sign.x, sign.y, sign.z);
    if (!foot || !top) return;
    const r = Math.max(10, Math.min(36, CAM.focal * 0.8 / top[2]));
    cv.line(foot[0], foot[1], top[0], top[1], Math.max(1.5, r * 0.14), C.pole);
    signIcon(cv, top[0], top[1], r, sign);
}

function card(cv, y, h, title) {
    cv.roundRect(PANEL.x, y, PANEL.w, h, 10, C.card);
    label(cv, title, PANEL.x + 16, y + 26, 15, C.faint);
}
function speedText(metresPerSecond, unit) {
    if (metresPerSecond === null) return '';
    return unit === 'mph' ? Math.round(metresPerSecond * 2.23694) + ' mph' : Math.round(metresPerSecond * 3.6) + ' km/h';
}
// A distance for the driver: in feet where the car counts in miles, to the nearest foot or metre.
function lengthParts(metres, unit) { return unit === 'mph' ? [Math.round(Math.max(0, metres) * 3.28084), 'ft'] : [Math.round(Math.max(0, metres)), 'm']; }
function lengthText(metres, unit) { return lengthParts(metres, unit).join(' '); }
function ageText(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return '';
    return ms < 1000 ? Math.round(ms) + ' ms' : ms < 60000 ? Math.round(ms / 1000) + ' s' : Math.round(ms / 60000) + ' min';
}
function code(v) { return typeof v === 'number' && isFinite(v) ? String(v) : '--'; }

// A signal head, w wide. A lamp is lit only for a colour code that has been matched to a colour.
// Matched by the owner on the test car on 2026-11-28: 0 is red and 2 is green. Codes 1 and 3 are
// not matched (3 was seen once, for 3 s between two red phases), so they light nothing.
// colour code -> 'red', 'yellow' or 'green'; Cluster functions sets the car's own (setLamps: its green light alert's codes)
let LAMP = { 0: 'red', 2: 'green' };
function setLamps(map) { LAMP = map; }
const LAMPS = [['red', '#ff3b30'], ['yellow', '#ffa200'], ['green', '#2fbf9b']];
function colourOf(v) { return typeof v === 'number' && LAMP[v] !== undefined ? LAMP[v] : ''; }
function signal(cv, x, y, w, colourCode) {
    const h = w * 2.4, lit = colourOf(colourCode);
    cv.roundRect(x - 1.5, y - 1.5, w + 3, h + 3, w * 0.24, C.pole);
    cv.roundRect(x, y, w, h, w * 0.2, C.ink);
    LAMPS.forEach((lamp, i) => cv.circle(x + w / 2, y + h * (0.19 + i * 0.31), w * 0.27, lit === lamp[0] ? lamp[1] : C.lampOff));
}
// The light the camera follows, shown in the corner of the picture: where it stands is not decoded.
function drawLight(cv, tl) {
    if (!tl || !tl.present) return;
    const x = VIEW.x + VIEW.w - 88;
    cv.roundRect(x, 38, 74, 112, 10, C.plate);
    signal(cv, x + 23, 47, 28, tl.colour);
    label(cv, colourOf(tl.colour) || 'code ' + code(tl.colour), x + 37, 138, 15, C.text, { align: 'center' });
}
function trailText(trail) {
    const span = ms => (ms < 90000 ? Math.round(ms / 1000) + ' s' : Math.round(ms / 60000) + ' min');
    return list(trail).filter(r => r && typeof r.ms === 'number' && isFinite(r.ms)).slice(-4)
        .map(r => (r.code === null ? 'none ' : colourOf(r.code) ? colourOf(r.code) + ' ' : 'code ' + code(r.code) + ' for ') + span(r.ms)).join(' > ');
}

// Eight sectors fanned around one bumper of the small car: dir -1 for the front (up), +1 for the rear.
const PARK = { x: 16, y: 302, w: 176, h: 204 };
function fan(cv, cx, cy, dir, cells) {
    for (let i = 0; i < 8; i++) {
        const a0 = (-76 + i * 19 + 1.5) * Math.PI / 180, a1 = (-76 + (i + 1) * 19 - 1.5) * Math.PI / 180;
        const v = cells && cells[i] ? cells[i].value : null;
        const colour = v === null ? C.sectorOff : v < 60 ? C.brake : v < 120 ? C.warn : C.lead;
        const at = (a, r) => [cx + r * Math.sin(a), cy + dir * r * Math.cos(a)];
        quad(cv, [at(a0, 34), at(a1, 34), at(a1, 50), at(a0, 50)], colour);
    }
}
// The smallest reading at one bumper and the sector it is in; the colours show the rest.
function sectorText(end, cells) {
    const near = list(cells).filter(c => c.value !== null).sort((a, b) => a.value - b.value)[0];
    return near ? end + ' ' + near.value + ' at ' + near.name : '';
}
// Shown only while a sensor reports something; otherwise one line says the sensors are quiet.
function drawParking(cv, p) {
    if (!p) return;
    if (!p.nearest) {
        const quiet = 'parking sensors: nothing near';
        cv.roundRect(VIEW.x + 10, 488, width(cv, quiet, 13) + 18, 24, 6, C.plate);
        label(cv, quiet, VIEW.x + 19, 505, 13, C.dim);
        return;
    }
    const cx = PARK.x + PARK.w / 2, top = PARK.y + 58;
    cv.roundRect(PARK.x, PARK.y, PARK.w, PARK.h, 10, C.plate);
    label(cv, 'PARKING SENSORS', PARK.x + 12, PARK.y + 22, 13, C.faint);
    fan(cv, cx, top + 22, -1, p.front); fan(cv, cx, top + 56, 1, p.rear);
    cv.roundRect(cx - 21, top, 42, 78, 10, C.ego);
    cv.roundRect(cx - 15, top + 22, 30, 30, 5, C.glass);
    [sectorText('front', p.front), sectorText('rear', p.rear)].filter(Boolean)
        .forEach((t, i) => label(cv, fit(cv, t, 13, PARK.w - 20), PARK.x + 10, PARK.y + 182 + i * 16, 13, C.text));
}

function drawPanel(cv, m) {
    cv.fillRect(VIEW.x + VIEW.w, 0, 1600 - VIEW.w - VIEW.x, 520, C.panel);
    const x = PANEL.x + 16, max = PANEL.w - 32, lead = m.lead;
    card(cv, 40, 110, 'AHEAD IN YOUR LANE');
    if (lead) {
        const far = lengthParts(lead.dist, m.unit), big = String(far[0]), w = width(cv, big, 54, { font: 'num' });
        label(cv, big, x, 122, 54, C.text, { font: 'num' });
        label(cv, far[1], x + w + 8, 122, 22, C.dim);
        const state = lead.brake === 2 ? 'braking hard' : lead.brake ? 'braking' : lead.state;
        label(cv, fit(cv, (lead.label || LABEL[lead.kind]) + (state ? ', ' + state : ''), 19, max - 190), x + 190, 90, 19, lead.brake ? C.warn : C.text);
        // Its speed, and against the own speed from BMW's scene: whether the gap is closing, and
        // the gap in seconds at the own speed. Both speeds are taken as metres per second.
        const own = m.bmw ? m.bmw.speed : null, rel = own !== null && lead.speed !== null && !lead.oncoming ? own - lead.speed : null;
        const pace = [lead.state === 'moving' ? speedText(lead.speed, m.unit) : '',
            rel === null ? '' : Math.abs(rel) < 0.5 ? 'same speed' : (rel > 0 ? 'closing ' : 'pulling away ') + speedText(Math.abs(rel), m.unit)].filter(Boolean).join(', ');
        const gap = own !== null && own > 2 && lead.dist > 0 && lead.dist / own < 20 ? lead.dist / own : null;
        const more = [gap === null ? '' : 'gap ' + gap.toFixed(1) + ' s', lead.flash ? 'indicator ' + (lead.flash === 'both' ? 'hazard' : lead.flash) : ''].filter(Boolean).join(', ');
        [pace, more].filter(Boolean).forEach((t, i) => label(cv, fit(cv, t, 15, max - 190), x + 190, 108 + i * 17, 15, C.dim));
    } else label(cv, 'Nothing seen', x, 104, 24, C.dim);
    // the cruise control's state from BMW's scene takes the place of the older raw signal
    if (m.bmw && m.bmw.acc && m.bmw.acc !== 'OFF')
        label(cv, fit(cv, 'Cruise control ' + pretty(m.bmw.acc) + ', ' + pretty(m.bmw.following) +
            (m.bmw.wanted !== null ? ', set ' + two(m.bmw.wanted) : '') + (m.bmw.actual !== null ? ', now ' + two(m.bmw.actual) : ''), 13, max), x, 144, 13, C.dim);
    else if (m.ahead && m.ahead.seen)
        label(cv, fit(cv, 'Older signal: value ' + (m.ahead.gap === null ? '--' : m.ahead.gap) + (m.ahead.lamp ? ', ' + m.ahead.lamp : '') + ' (unit not known)', 13, max), x, 144, 13, C.faint);

    card(cv, 158, 120, 'SIGNS');
    if (m.signs.length) m.signs.slice(0, 3).forEach((s, i) => {
        const sx = x + 30 + i * 150;
        signIcon(cv, sx, 216, 20, s);
        label(cv, fit(cv, signText(s), 14, 144), sx - 26, 252, 14, C.dim);
    });
    else if (m.lastSign) {
        signIcon(cv, x + 30, 222, 20, m.lastSign);
        label(cv, fit(cv, 'Last: ' + signText(m.lastSign), 20, max - 70), x + 70, 216, 20, C.dim);
        label(cv, ageText(m.lastSignAge) + ' ago' + (m.lastSign.side ? ', on the ' + m.lastSign.side : ''), x + 70, 238, 15, C.faint);
    } else label(cv, 'None seen yet', x, 224, 22, C.dim);
    if (m.limit)
        label(cv, fit(cv, 'Older signal: speed-limit class ' + m.limit.cls + ', unit code ' + code(m.limit.unit) + ' (not decoded)', 14, max), x, 270, 14, C.faint);

    card(cv, 286, 104, 'TRAFFIC LIGHT');
    const tl = m.light && m.light.present ? m.light : null, trail = trailText(m.trail);
    signal(cv, x, 322, 24, tl ? tl.colour : null);
    const lines = tl
        ? ['code ' + code(tl.colour) + ', status ' + code(tl.status) + ', arrow ' + code(tl.arrow) + ', quality ' + code(tl.quality) + ', at ' + list(tl.at).map(code).join(' / ')]
        : [];
    if (trail) lines.push('So far: ' + trail);
    if (lines.length < 2) lines.push('Matched on the car: code 0 red, code 2 green');
    label(cv, tl ? 'Light ' + code(tl.id) + ': ' + (colourOf(tl.colour) || 'colour not matched') : 'No light tracked', x + 40, 338, 19, tl ? C.text : C.dim);
    lines.forEach((t, i) => label(cv, fit(cv, t, 14, max - 40), x + 40, 358 + i * 20, 14, i ? C.faint : C.dim));

    card(cv, 398, 96, 'ROAD');
    label(cv, m.lanes.length ? (m.laneWidth ? 'Lane ' + m.laneWidth.toFixed(1) + ' m wide, ' : '') + m.lanes.length + (m.lanes.length === 1 ? ' line' : ' lines') + ' drawn' : 'No lane lines drawn',
        x, 448, 18, m.lanes.length ? C.text : C.dim);
    const note = laneNote(m);
    label(cv, fit(cv, note.text, 15, max), x, 468, 15, note.colour);
    const age = Math.max(m.laneAge === null ? -1 : m.laneAge, m.objectAge === null ? -1 : m.objectAge);
    label(cv, fit(cv, m.objects.length + (m.objects.length === 1 ? ' road user' : ' road users') + ' tracked' + (age >= 0 ? ', data ' + ageText(age) + ' old' : ''), 15, max), x, 487, 15, C.dim);
}

// The weather the camera reports. Over the road: haze beyond how far it can see (or a fixed band of
// it in fog), streaks for rain, flakes for snow, a bright band for glare. Beside the road: a small
// plate with a symbol, the kind and the range of sight.
const HAZE = ['88', '70', '58', '40', '2a', '16'], MIST = '#9fb0c4';
function drawWeather(cv, w, now) {
    if (!w) return;
    const floor = VIEW.y + VIEW.h, t = (now || 0) / 1000;
    const far = w.reach ? project(w.reach, 0, 0) : null, depth = far && far[1] > CAM.horizon ? Math.min(far[1] - CAM.horizon, 260) : w.kind === 'fog' ? 110 : 0;
    for (let i = 0; depth && i < HAZE.length; i++) cv.fillRect(VIEW.x, CAM.horizon + i * depth / HAZE.length, VIEW.w, depth / HAZE.length + 1, MIST + HAZE[i]);
    if (w.kind === 'glare') [['33', -30], ['66', -12], ['66', 6], ['33', 24]].forEach(b => cv.fillRect(VIEW.x, CAM.horizon + b[1], VIEW.w, 18, C.head + b[0]));
    if (w.kind === 'rain' || w.kind === 'snow') {
        const count = 28 + Math.min(Math.max(w.strength || 0, 0), 7) * 8, room = floor - CAM.horizon - 20, speed = w.kind === 'rain' ? 900 : 110;
        for (let i = 0; i < count; i++) {
            const x = VIEW.x + ((i * 97 + 13) % 1000) / 1000 * VIEW.w, y = CAM.horizon + ((i * 61 + 7) % 400 + t * speed) % room;
            if (w.kind === 'rain') cv.line(x, y, x - 5, y + 16, 1.2, '#9fc4e866'); else cv.circle(x, y, 2, '#e9eff8aa');
        }
    }
}
// The weather plate, drawn after the road users so that one beside the car does not cover it.
function drawWeatherPlate(cv, w) {
    if (!w) return;
    const px = VIEW.x + 16, py = 244, cx = px + 26, cy = py + 25;
    cv.roundRect(px, py, 176, 50, 10, C.plate);
    const cloud = () => { cv.circle(cx - 7, cy - 2, 7, C.dim); cv.circle(cx + 2, cy - 6, 9, C.dim); cv.circle(cx + 10, cy - 1, 6, C.dim); cv.roundRect(cx - 13, cy - 2, 28, 8, 4, C.dim); };
    if (w.kind === 'clear' || w.kind === 'glare') {
        const reach = w.kind === 'glare' ? 19 : 15, colour = w.kind === 'glare' ? C.head : C.yellow;
        cv.circle(cx, cy, 8, colour);
        for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; cv.line(cx + 11 * Math.cos(a), cy + 11 * Math.sin(a), cx + reach * Math.cos(a), cy + reach * Math.sin(a), 2, colour); }
    } else if (w.kind === 'fog') [-8, 0, 8].forEach((dy, k) => cv.line(cx - 14 + k * 3, cy + dy, cx + 14 - k * 3, cy + dy, 3, C.dim));
    else if (w.kind === 'rain') { cloud(); [-8, 0, 8].forEach(dx => cv.line(cx + dx + 2, cy + 9, cx + dx - 2, cy + 17, 2, '#9fc4e8')); }
    else if (w.kind === 'snow') { cloud(); [-8, 0, 8].forEach(dx => cv.circle(cx + dx, cy + 13, 2.2, C.white)); }
    else label(cv, '?', cx, cy + 8, 22, C.dim, { align: 'center' });
    const kind = w.kind ? w.kind.charAt(0).toUpperCase() + w.kind.slice(1) : 'Weather not known';
    label(cv, kind + (w.strength && w.kind !== 'clear' ? ', strength ' + w.strength : ''), px + 56, py + (w.sight ? 22 : 31), 16, C.text);
    if (w.sight) label(cv, w.sight, px + 56, py + 40, 13, C.dim);
}
// Hands-off driving, as BMW's scene reports it: not available, available or active. A steering
// wheel on a small plate, grey, white or green.
const HANDS = { NOT_AVAILABLE: ['not available', C.lampOff], AVAILABLE: ['available', C.text], ACTIVE: ['active', C.lead] };
function drawHands(cv, state) {
    const look = HANDS[state];
    if (!look) return;
    const px = VIEW.x + 16, py = 74, cx = px + 27, cy = py + 25, colour = look[1];
    cv.roundRect(px, py, 176, 50, 10, C.plate);
    cv.circle(cx, cy, 17, colour); cv.circle(cx, cy, 12.5, C.skyTop); cv.circle(cx, cy, 4.5, colour);
    cv.line(cx - 13, cy, cx - 4, cy, 3.5, colour); cv.line(cx + 4, cy, cx + 13, cy, 3.5, colour); cv.line(cx, cy + 4, cx, cy + 13, 3.5, colour);
    label(cv, 'Hands-off', px + 56, py + 22, 16, C.text);
    label(cv, look[0], px + 56, py + 40, 13, state === 'ACTIVE' ? C.lead : C.dim);
}
// The lane numbers as the car sends them, in the sky above the road: the two lines of the own lane
// and the road model's own lane. They are there so that a photo of the picture carries the values.
function two(v) { return typeof v === 'number' && isFinite(v) ? String(Math.round(v * 100) / 100) : '--'; }
function rawText(m) {
    const rows = [], own = list(m.lanesRaw).filter(r => r && r.slot < 2);
    if (own.length) rows.push('lines as sent: ' + own.map(r => SLOT[r.slot] + ' ' + two(r.y) + ' m, ' + two(r.deg) + ' deg, ' + Math.round(r.len) + ' m long').join(' | '));
    // the lanes the car sees beside its own, as sent: how sure it is of each (0 to 1) and its kind, from the far left to the far right
    const side = (where, l) => where + ' ' + two(l && l.sure) + (l && l.kind ? ' ' + l.kind : '');
    const four = b => [side('2nd left', b.leftNext), side('left', b.left), side('right', b.right), side('2nd right', b.rightNext)].join(' | ');
    const besideRows = m.beside ? ['lanes beside: ' + four(m.beside)].concat(m.beside.ahead ? ['further ahead: ' + four(m.beside.ahead)] : []) : [];
    // the road user ahead: the camera's number as sent (rear axle to its middle), its length, and the gap made of the two;
    // beside them the cruise control's own distance and the older signal, to check the gap from one photo
    if (m.lead && typeof m.lead.sent === 'number') rows.push('ahead as sent: ' + two(m.lead.sent) + ', long ' + two(m.lead.len) + ' | gap ' + two(Math.max(0, m.lead.dist)) + ' m' +
        (m.gap && m.gap.k !== 1 ? ' (number / ' + two(m.gap.k) + ')' : '') +
        (m.bmw && m.bmw.actual !== null ? ' | cruise control ' + two(m.bmw.actual) : '') + (m.ahead && m.ahead.seen && m.ahead.gap !== null ? ' | older signal ' + m.ahead.gap : ''));
    // BMW's finished scene takes the place of its raw inputs: the road model
    if (m.bmw) {
        const b = m.bmw, one = v => (typeof v === 'number' && isFinite(v) ? String(Math.round(v * 10) / 10) : '--');
        rows.push('BMW scene: ' + (pretty(b.display) || '--') + ', car at y ' + two(b.egoY) + ' in lane ' + code(b.egoLane) + ', speed ' + one(b.speed) +
            (m.car && m.car.sent ? ', size ' + two(m.car.sent[0]) + ' x ' + two(m.car.sent[1]) : ''));
        rows.push('BMW lines: left ' + (pretty(b.left) || '--') + ' (lane ' + code(b.leftLane) + '), right ' + (pretty(b.right) || '--') + ' (lane ' + code(b.rightLane) + ')');
        rows.push('BMW lanes (id: centre / width): ' + (b.lanes.map(l => code(l.id) + ': ' + two(l.y) + ' / ' + two(l.wide)).join(', ') || 'none'));
        // two road users with their sideways number as sent: enough to check units and the zero point from a photo. First any whose
        // number was read from its lane, then the ones in another lane than the car's, which tell most about the zero point
        const rank = o => (o.byLane ? 0 : o.lane !== b.egoLane ? 1 : 2), told = [0, 1, 2].reduce((all, r) => all.concat(b.objects.filter(o => rank(o) === r)), []);
        rows.push('BMW users, ' + b.objects.length + (b.objects.length ? ' (lane: x / y, speed): ' + told.slice(0, 2).map(o =>
            lookOf(o.kind)[0] + ' ' + code(o.lane) + ': ' + one(o.x) + ' / ' + one(o.sent) + (o.byLane ? ' (read from its lane)' : '') + ', ' + one(o.speed)).join(' | ') : ''));
        return rows.concat(besideRows);
    }
    if (m.model) rows.push('road model, own lane: y ' + two(m.model.y) + ', angle ' + two(m.model.angle) + ', width ' + two(m.model.width) + ', ' + Math.round(m.model.len) + ' long');
    besideRows.forEach(r => rows.push(r));
    if (m.change) rows.push('lane change: ' + (pretty(m.change.kind) || '--') + ' ' + two(m.change.sure));
    return rows;
}
// What the navigation, the map service and the road pieces of newer cars sent, and how the question to the
// map service went (m.asked, from mapask.js): one row each, only for what is there.
function navText(m) {
    const rows = [], n = m.nav, a = m.asked, one = v => (typeof v === 'number' && isFinite(v) ? String(Math.round(v * 10) / 10) : '--');
    const said = n ? [n.street ? pretty(n.street) : '', n.road, n.next ? 'next ' + n.next : '', n.onRoad === false ? 'off the map' : ''].filter(Boolean) : [];
    if (n && (said.length || !(n.row && n.row.source === 'map'))) rows.push('navigation: ' + said.join(' | '));
    if (m.map || a) rows.push('map: ' + [m.map ? m.map.links + ' links ahead, ' + Math.round(m.map.length) + ' long, ' + m.map.side + ' beside' : 'no path sent',
        a ? 'asked ' + a.asked + ', answered ' + a.answered + (a.note ? ' (' + a.note + ')' : a.state ? ' (' + a.state + ')' : '') : ''].filter(Boolean).join(' | '));
    // what the map says of this stretch (m.road, from ahead.js), and what the drive view draws from it (m.mapped, from steady.js)
    const r = m.road, here = r && r.here, d = m.mapped;
    if (here && here.known) rows.push('map road: ' + [roadText(here), here.street ? pretty(here.street) : '', here.to !== null && here.to !== undefined ? 'for ' + Math.round(here.to) + ' m' : '',
        r.place && r.place.into !== null ? Math.round(r.place.into) + ' m into the stretch' : 'place not known'].filter(Boolean).join(' | '));
    if (r && d) {
        const drawn = [d.divider ? 'a divider' : '', d.line ? 'the course of the road' : ''].filter(Boolean);
        rows.push('drawn from the map: ' + (drawn.length ? drawn.join(', ') : 'nothing') + (!d.divider && d.why ? ' | no divider: ' + d.why : '') + (!d.line && d.lineWhy ? ' | no course: ' + d.lineWhy : ''));
    }
    // where the road's course is from when the navigation sends none: the downloaded map, by the car's own position (maps.own)
    if (r && r.own) rows.push('road ahead: worked out from the downloaded map and the car\'s position' + (r.line && r.s !== null && r.s !== undefined ? ', ' + Math.round(r.line.len - r.s) + ' m of it' : ''));
    // the road itself, from 0.9.3: the downloaded map's lanes here, and whether they are the road drawn or the camera's
    // are, with what the camera saw (m.laidOut, from steady.js)
    const o = m.laidOut, lanes = k => k + (k === 1 ? ' lane' : ' lanes');
    // with the map only (a setting, from 0.9.4), and no road of the map here: nothing of the road is drawn
    if (o && o.none) rows.push('map only (a setting): no road is drawn, ' + o.why);
    else if (o) {
        const has = lanes(o.n) + ' your way' + (o.guess ? ' (the usual: the map gives no count)' : '') + (o.oneway ? ', one-way' : ', ' + o.against + ' against') + (o.middle ? ', ' + o.middle + ' between' : '');
        // short rows: a row that does not fit the picture is cut in its middle
        if (o.used) {
            rows.push((o.only ? 'map only (a setting): ' : 'road from the map: ') + has);
            rows.push('car in lane ' + (o.car + 1) + ' of ' + o.n + ' from the left, ' + o.how);
            if (o.blind) rows.push('no lines seen: the car is taken to be in the middle of its lane');
            if (o.doubt) rows.push((o.only ? 'not used (map only): ' : o.unsure ? 'the map stays (camera not sure): ' : 'the map stays for now: ') + o.doubt);
        } else {
            rows.push('road from the camera: ' + o.why);
            rows.push(o.past ? 'the two agree again: the map\'s lanes return in a moment' : 'the map has ' + has + ' here');
        }
    }
    // the navigation's lane row as sent, and what the drive view makes of it (m.guided, from steady.js)
    if (n && n.row) {
        const g = m.guided;
        // the downloaded map's lanes stand in where the navigation shows no row: the same form, another source
        const fromMap = n.row.source === 'map';
        if (fromMap) rows.push('map lanes (OpenStreetMap): ' + rowText(n.row) + (n.row.how ? ' (' + n.row.how + ')' : '') + ', for ' + one(n.row.len) + ' m');
        else rows.push('navigation lanes: ' + rowText(n.row) + ' (car ' + code(n.row.sentCar) + ', best ' + code(n.row.sentBest) + ' as sent)');
        // the rows further along the route, with the stretch each holds for as sent (length, and distance to the destination)
        list(n.row.next).forEach((r, i) => rows.push(fromMap ? 'then, in ' + one(r.toGo) + ' m: ' + rowText(r)
            : 'then: ' + nextText(r) + ' (length ' + one(r.len) + ', ' + one(r.toGo) + ' to go; this row ' + one(n.row.len) + ', ' + one(n.row.toGo) + ')'));
        // where the map's lanes are the road, a row adds no lane: its arrows go onto the lanes drawn, where it has one for each
        if (g && o && o.used) { if (!fromMap || !g.used) rows.push(g.used ? 'lane row: its arrows are on the map\'s lanes' : 'lane row: no arrows on the road: ' + g.why); }
        else if (g) rows.push(g.used ? 'lane row drawn: +' + g.added + (g.added === 1 ? ' lane' : ' lanes') + ' your way, car in lane ' + (g.car + 1) + ' of ' + n.row.lanes.length + ' from the left, ' + g.how
            : 'lane row not drawn: ' + g.why);
    }
    if (n) list(n.laneSignals).forEach(t => rows.push(t));
    // what the downloaded map places ahead (maps.js): side roads, traffic lights and stop signs, the nearest first
    if (m.osm && list(m.osm.things).length) rows.push('map ahead' + (m.osmDraw === false ? ' (not drawn: switched off)' : '') + ': ' + m.osm.things.filter(t => t.x > 0).slice(0, 5).map(t =>
        (t.kind === 'road' ? 'road ' + t.side : t.kind === 'light' ? 'light' : t.kind === 'stop' ? 'stop sign' : t.kind === 'yield' ? 'give way' : t.kind) + ' in ' + Math.round(t.x) + ' m').join(', '));
    // how BMW's list of road users was used (steady.js): how many are the camera's, how many were left out, and BMW's distances against the camera's
    if (m.twins) m.twins.split(' | ').forEach((t, i) => rows.push(i ? t : 'BMW road users: ' + t));
    // the road users drawn from memory after the camera stopped reporting them (steady.js, KEEP)
    if (m.kept) m.kept.split(' | ').forEach(t => rows.push(t));
    // the car park the car is in, from the downloaded map and the car's own position (lots.js): a sketch, never seen by the camera
    if (m.lot) rows.push(m.lot.on ? 'car park (from the map): ' + (m.lot.inside ? lotWords(m.lot.inside) : 'on an aisle of one') + ' | ' + m.lot.near.lots + (m.lot.near.lots === 1 ? ' outline' : ' outlines') + ' and ' +
        m.lot.near.aisles + (m.lot.near.aisles === 1 ? ' aisle' : ' aisles') + ' round the car' + (m.lotWhy ? ' | not drawn: ' + m.lotWhy : '')
        : 'car park: the car is in none of the map (' + m.lot.near.lots + (m.lot.near.lots === 1 ? ' outline' : ' outlines') + ' round the car)');
    // the scale of the camera's distances: what is used, and what the app has measured against the car's speed (gauge.js)
    if (m.gap) gaugeText(m.gap).split(' | ').forEach(t => rows.push(t));
    if (m.pieces) rows.push('road pieces: ' + m.pieces.pieces + ', lines ' + m.pieces.lines + ', own ' + code(m.pieces.own) +
        (m.pieces.points ? ', first centre line ' + m.pieces.points + ' points from ' + m.pieces.first + ' to ' + m.pieces.last : ''));
    const first = list(m.camera)[0];
    if (first && first.sureSent !== null && first.sureSent !== undefined) rows.push('camera certainty of the first road user, as sent: ' + code(first.sureSent));
    if (m.frame) rows.push('picture: ' + m.frame);
    return rows;
}
// The first three rows stand in the sky. BMW's lanes and road users, which would run into the
// distance tags of far road users there, stand on a plate in the bottom right corner of the picture.
function drawRaw(cv, m) {
    const rows = rawText(m).map(t => fit(cv, t, 13, 640)), low = rows.slice(3).concat(navText(m).map(t => fit(cv, t, 13, 640)));
    rows.slice(0, 3).forEach((t, i) => label(cv, t, 340, 50 + i * 16, 13, C.faint));
    if (!low.length) return;
    const wide = Math.max.apply(null, low.map(t => width(cv, t, 13))) + 18, x = VIEW.x + VIEW.w - 10 - wide, y = 514 - low.length * 16 - 6;
    cv.roundRect(x, y, wide, low.length * 16 + 6, 6, C.plate);
    low.forEach((t, i) => label(cv, t, x + 9, y + 16 + i * 16, 13, C.dim));
}
// One line on the Road card: what matters most about the lane right now.
function laneNote(m) {
    // BMW's warning is named whether or not the camera has the line, with the lane when it is not the own one
    const warned = list(m.warned)[0];
    if (warned) return { text: (warned.kind === 'departure' ? 'Lane departure warning, ' : 'Lane change warning, ') +
        (warned.slot !== null ? SLOT[warned.slot] : warned.side) + ' line' + (warned.own ? '' : ' of lane ' + code(warned.lane)), colour: C.brake };
    if (m.change && m.change.shown) return { text: (m.bmw && m.bmw.searching ? 'Looking for a gap to the ' : 'Lane change to the ') + m.change.dir, colour: C.live };
    const own = m.lanes.filter(l => l.state).sort((a, b) => a.gap - b.gap)[0];
    if (own) return { text: own.state === 'on' ? 'On the ' + SLOT[own.slot] + ' line' : Math.max(0, own.gap).toFixed(1) + ' m to the ' + SLOT[own.slot] + ' line',
        colour: own.state === 'on' ? C.brake : C.warn };
    const out = list(m.lanesOut);
    if (out.length) return { text: 'Left out: ' + out.slice(0, 3).join(', ') + (out.length > 3 ? ' and ' + (out.length - 3) + ' more' : ''), colour: C.dim };
    if (m.beside) {
        const say = l => (l.exists ? l.kind === 'oncoming' ? 'oncoming lane' : l.kind === 'hard shoulder' ? 'hard shoulder' : l.kind === 'carpool' ? 'carpool lane' : 'lane' : 'no lane');
        return { text: 'Left: ' + say(m.beside.left) + ', right: ' + say(m.beside.right), colour: C.dim };
    }
    const sight = [m.visibility ? 'visibility ' + pretty(m.visibility).replace(' environment conditions', '') : '', m.weather ? 'weather ' + m.weather : ''].filter(Boolean).join(', ');
    return { text: sight || 'no visibility data', colour: C.dim };
}

function drawScene(cv, m, now) {
    drawGround(cv);
    drawRoad(cv, m);
    m.lanes.forEach(b => drawLine(cv, b));
    drawEdges(cv, m);
    drawMarks(cv, m);
    drawChange(cv, m.change);
    const car = m.car || CAR, mid = EGO_NOSE - car.len / 2;
    const things = m.signs.filter(s => s.x !== null).map(s => ({ depth: s.x, sign: s }))
        .concat(m.objects.filter(o => o.x > -BACK).map(o => ({ depth: o.x, user: o }))).sort((a, b) => b.depth - a.depth);
    const tags = [];
    const paint = t => { if (t.sign) drawSign(cv, t.sign); else drawUser(cv, t.user, t.user === m.lead, now || 0, tags, m.unit); };
    things.filter(t => t.depth >= mid).forEach(paint);
    drawWeather(cv, m.sky, now);
    drawEgo(cv, car);
    things.filter(t => t.depth < mid).forEach(paint);   // level with the car's rear half or behind it: nearer to the viewpoint than the car
    drawTags(cv, tags);
    drawWeatherPlate(cv, m.sky);
    drawHands(cv, m.bmw ? m.bmw.hands : '');
    drawParking(cv, m.parking);
    drawLight(cv, m.light);
    drawPanel(cv, m);
    label(cv, 'SCENE', 24, 62, 24, C.text, { font: 'bold' });
    label(cv, m.live ? 'live from the front camera' : 'waiting for camera data', 124, 62, 17, m.live ? C.live : C.warn);
    drawRaw(cv, m);
    if (!m.live) label(cv, 'No lane or object data in the last ' + FRESH_MS / 1000 + ' s', CAM.cx, 250, 20, C.dim, { align: 'center' });
}

module.exports = { build, drawScene, project, laneY, fit, pretty, signText, readLight, lightTrail, trailText, rawText, navText, navigation, laneRow, rowText,
    signIcon, isLimit, signal, colourOf, setLamps, drawParking, speedText, lengthText, lookOf, FRESH_MS, SIGN_HOLD_MS, AXLE };
