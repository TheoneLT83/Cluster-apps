// SPDX-License-Identifier: MIT
// The invented samples below are from Raslin777's Road Sight tools/preview.cjs (MIT: LICENSE-road-sight.txt).
'use strict';
/**
 * Offline check of the Road page (app/road_page.js): with invented driver-assistance values (not a recording from a
 * car) the page subscribes to every service while open, draws the scene, and lets go of them once closed.
 *
 *   node tools/test_road.js [out.png]     out.png: the page as drawn
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const HERE = path.join(__dirname, '..');
const { Canvas } = require(path.join(HERE, '..', '..', 'kit', 'runtime', 'canvas.js'));
const { RoadPage } = require(path.join(HERE, 'app', 'road_page.js'));
// ---- an invented moment on a three-lane road ----
// A line the way the test car sends one: the angle in degrees, one curve piece, and "invalid" flags
// that mark the second piece and the vertical curvatures as not given.
const line = (y, angle, curve, len) => ({ laneBoundaryInvalidFlags: 254, statusMeasurement: 'ELEMENT_MEASURED', existenceProbability: 0.98,
    verticalCurvatureSegment1: 0, verticalCurvatureChangeSegment1: 0, modelQualifier: 'LANE_BOUNDARY_MODEL_AVAILABLE',
    pointSegment1: { commonPoint2DInvalidFlags: 252, x: 0, y: y }, baseSegment1: { commonClothoidBaseInvalidFlags: 252, angle: angle, curvature: curve },
    parametersSegment1: { commonClothoidParametersInvalidFlags: 252, curvatureChange: 0.000004, validLength: len },
    parametersSegment2: { commonClothoidParametersInvalidFlags: 255, curvatureChange: 0, validLength: 0 }, id: 6, accuracyLevel: 255 });
const besideLane = (sure, kind) => ({ invalid_flags: 252, lane_existence_probability: sure, laneType: kind, lane_type_existence_probability: 0.9 });
// The road model's lanes: a centre line of up to five curve pieces and a width (values invented).
const piece = (angle, curve, len) => ({ invalid_flags: 240, angle: angle, curvature: curve, curvature_change: 0, valid_length: len });
const modelLane = (y, width) => ({ invalidFlags: 0, centerLine: { numSegments: 2, startPoint: { commonPoint2DInvalidFlags: 252, x: 0, y: y },
    segments: [piece(0.23, -0.0009, 30), piece(0.2, -0.0009, 32), piece(0, 0, 0), piece(0, 0, 0), piece(0, 0, 0)],
    segmentsConfidence: new Array(5).fill({ confidence: 90, fusionWeights: [1, 0, 0, 0] }) },
    width: width, widthConfidence: 90, laneEndingType: 0, existenceProbability: 0.97, trackId: 1 });
const mark = (type, colour) => ({ width: 0.15, typeInfo: { type: type, existenceProbability: 0.9 }, color: colour });
// [x ahead, y left, class, movement, lane, speed, heading, brake, indicator]
const USERS = [
    [27.5, 0.1, 'CAR_WITH_OR_WITHOUT_TRAILER', 'MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE', 'OBJECT_IN_EGO_LANE', 12.6, 0.01, 'REGULAR_BRAKING', 'NO_FLASHING'],
    [48, 3.7, 'TRUCK_BUS_VAN', 'MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE', 'OBJECT_IN_NEXT_LANE_LEFT', 14.8, 0.02, 'NO_BRAKING', 'NO_FLASHING'],
    [14, -3.6, 'CAR_WITH_OR_WITHOUT_TRAILER', 'MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE', 'OBJECT_IN_NEXT_LANE_RIGHT', 13.9, 0.0, 'NO_BRAKING', 'FLASHING_LEFT'],
    [62, 7.1, 'CAR_WITH_OR_WITHOUT_TRAILER', 'MOVING_OBJECT_MOVEMENT_DIRECTION_ONCOMMING', 'INITIALIZATION_UNKNOWN', 13.3, 3.13, 'NO_BRAKING', 'NO_FLASHING'],
    [36, 10.4, 'CAR_WITH_OR_WITHOUT_TRAILER', 'MOVING_OBJECT_MOVEMENT_DIRECTION_ONCOMMING', 'INITIALIZATION_UNKNOWN', 12.1, 3.14, 'NO_BRAKING', 'NO_FLASHING'],
    [22, -7.2, 'PEDESTRIAN', 'STATIONARY_OR_PARKING_OBJECT_UNKNOWN', 'INITIALIZATION_UNKNOWN', 0.1, 0, 'NO_BRAKING', 'NO_FLASHING'],
    [80, 0.4, 'CAR_WITH_OR_WITHOUT_TRAILER', 'MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE', 'OBJECT_IN_EGO_LANE', 15.2, 0.03, 'NO_BRAKING', 'NO_FLASHING']
];
const pad = (items, blank) => items.concat(new Array(20 - items.length).fill(blank));
const stamp = { nanoseconds: 31250000, seconds: 4821, sync_state: 'KSTDTIMESTAMPSYNCSTATE_INSYNC' };
const head = { length: 0, counter: 12, dataID: 7, cRC: 0, timestamp: stamp, eventDataQualifier: 'EVENT_DATA_AVAILABLE', numberOfObjects: USERS.length };
const sign = (type, form, value, x, y, z, right) => ({ timestamp: 4821, value: value, type: type, trafficSignForm: form,
    position: { left: !right, right: right, overhead: false }, firstSupplementalType: 'SIGNAL_UNFILLED', secondSupplementalType: 'SIGNAL_UNFILLED',
    additionalInfo: 'NO_ADDITIONAL_RESTRICTION', variable: false, location: { locationInvalidFlags: 0, x: x, y: y, z: z } });
const noSign = { timestamp: 0, value: 0, type: 'SIGNAL_UNFILLED', trafficSignForm: 'SIGNAL_UNFILLED', position: { left: false, right: false, overhead: false }, location: { x: 0, y: 0, z: 0 } };
const SAMPLES = {
    'LaneBoundaries|LaneBoundaries': { length: 1201, counter: 3, dataID: 1, cRC: 0, timestamp: 4821, eventDataQualifier: 'EVENT_DATA_AVAILABLE',
        extendedQualifier: 'NORMAL_OPERATION_MODE',
        laneRecognitionFront: { laneRecognitionInvalidFlags: 254, widthEgoLane: 3.5, routing: 'LANE_ROUTING_REGULAR', visibilityConditions: 'REGULAR_ENVIRONMENT_CONDITIONS' },
        // in the car's order: left and right line of the own lane, then the next line to the left and to the right
        laneBoundaryFront: [line(1.75, 0.23, -0.0009, 62), line(-1.75, 0.23, -0.0009, 60), line(5.3, 0.23, -0.0009, 55), line(-5.25, 0.23, -0.0009, 48)],
        laneBoundaryPropertiesFront: [mark('DASHED', 'WHITE'), mark('DASHED', 'WHITE'), mark('DOUBLE_LINE_UNCROSSABLE', 'YELLOW'), mark('SOLID', 'WHITE')] },
    // the car's verdict on a lane change, and on the lanes beside its own (values invented)
    'LaneBoundaries|LaneChange': { timestamp: 4821, eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION_MODE',
        laneChangeInfo: { laneChangeInfoStructInvalidFlags: 254, laneChange: 'NO_LANE_CHANGE', existenceProbability: 0.99 } },
    'Lanes|LanesDetection': { timestamp: stamp, eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION_MODE',
        laneLeft: besideLane(0.97, 'KLANETYPEEGODIRECTIONLANE'), laneLeftNext: besideLane(0.9, 'KLANETYPEONCOMINGDIRECTIONLANE'),
        laneRight: besideLane(0.96, 'KLANETYPEEGODIRECTIONLANE'), laneRightNext: besideLane(0.04, 'KLANETYPEUNKNOWN'),
        laneEgo: besideLane(0.99, 'KLANETYPEEGODIRECTIONLANE') },
    // the own car's size as BMW's scene service gives it (values invented)
    'SichtAbsicht|configuration': { egoVehicleLength: 5.26, egoVehicleWidth: 1.9, extensions: [] },
    // BMW's finished scene for the Assisted Driving View (values invented): three lanes, the car followed, two more
    // the camera has too, and a van beside the car that the camera cannot see
    'SichtAbsicht|cyclicSceneUpdate': { scene: { sourceTimeStamp: { seconds: 4821, nanoSeconds: 0 }, displayState: 'DISPLAY',
        egoVehicle: { positionY: 0.02, absoluteVelocityX: 13.4, laneId: 2,
            accState: { accState: 'ACTIVE', desiredDistanceSteps: 'TWO_STEPS', desiredDistance: 30, actualDistance: 27.5, followingState: 'FOLLOWING' },
            lsaState: { lsaManeuver: 'NO_MANEUVER', laneMarkingDisplayLeft: 'VISIBLE', laneMarkingLaneIdLeft: 2, laneMarkingDisplayRight: 'VISIBLE', laneMarkingLaneIdRight: 2, lsaDropCounter: 0 },
            hands0ff0ption60State: 'AVAILABLE', lightStatus: { highBeam: false, lowBeam: true, fogLightFront: false, fogLightRear: false, positionLight: true } },
        detectedObjects: [
            { objectId: 70, classification: 'CAR_WITHOUT_TRAILER', laneId: 2, positionX: 29.7, positionY: 0.12, absoluteVelocityX: 12.6, length: 4.5, width: 1.85, height: 1.5, highlighting: 'FOLLOWING' },
            { objectId: 71, classification: 'TRUCK', laneId: 1, positionX: 52.5, positionY: 3.72, absoluteVelocityX: 14.8, length: 9, width: 2.5, height: 3.4, highlighting: 'NONE' },
            { objectId: 72, classification: 'CAR_WITHOUT_TRAILER', laneId: 3, positionX: 16.2, positionY: -3.58, absoluteVelocityX: 13.9, length: 4.5, width: 1.85, height: 1.5, highlighting: 'NONE' },
            { objectId: 73, classification: 'VAN', laneId: 1, positionX: -3.5, positionY: 3.57, absoluteVelocityX: 14.2, length: 5.4, width: 2, height: 2.3, highlighting: 'NONE' }],
        lanes: [{ laneId: 1, available: true, centerY: 3.52, width: 3.5 }, { laneId: 2, available: true, centerY: 0.02, width: 3.5 },
            { laneId: 3, available: true, centerY: -3.48, width: 3.5 }, { laneId: 4, available: false, centerY: 0, width: 0 }],
        extensions: [] } },
    'DAADataServer|RoadModel': { timestamp: stamp, eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION_MODE',
        leftLane: modelLane(3.5, 3.5), egoLane: modelLane(0.02, 3.5), rightLane: modelLane(-3.5, 3.4) },
    'ObjectRecognitionFrontCamera2|ObjectPosition': Object.assign({}, head, {
        objectPositionInfo: pad(USERS.map(u => ({ objectPositionInfoInvalidFlags: 0, positionX: u[0], positionY: u[1] })), { objectPositionInfoInvalidFlags: 3, positionX: 0, positionY: 0 }),
        objectDimensionInfo: pad(USERS.map(u => ({ objectDimensionInfoInvalidFlags: 1, length: 0, width: /TRUCK/.test(u[2]) ? 2.5 : /PEDES/.test(u[2]) ? 0.6 : 1.85, heigth: /TRUCK/.test(u[2]) ? 3.4 : /PEDES/.test(u[2]) ? 1.75 : 1.5 })), { length: 0, width: 0, heigth: 0 }) }),
    'ObjectRecognitionFrontCamera2|ObjectRecognition': Object.assign({}, head, { extendedQualifier: 'NORMAL_OPERATION_MODE',
        objectRecognitionInfo: pad(USERS.map((u, i) => ({ statusMeasurement: 'ELEMENT_MEASURED', statusMovement: u[3], classificationType: u[2],
            modeLateral: 'OBJECT_FOLLOWS_DRIVING_LANE_NO_CUTTING_IN_OR_OUT', drivingTubeMapping: u[4], objectID: 70 + i, referencePoint: u[6] > 1 ? 'MIDDLE_FRONT' : 'MIDDLE_REAR' })),
        { statusMeasurement: 'SIGNAL_UNFILLED', statusMovement: 'SIGNAL_UNFILLED', classificationType: 'SIGNAL_UNFILLED', objectID: 255 }) }),
    'ObjectRecognitionFrontCamera2|ObjectMovement': Object.assign({}, head, {
        objectMovementInfo: pad(USERS.map(u => ({ objectMovementInfoInvalidFlags: 0, speedAbsoluteX: u[5] * Math.cos(u[6]), speedAbsoluteY: u[5] * Math.sin(u[6]),
            accelerationAbsoluteX: 0, accelerationAbsoluteY: 0, yawAngle: u[6], yawSpeed: 0 })), { speedAbsoluteX: 0, speedAbsoluteY: 0, yawAngle: 0, yawSpeed: 0 }) }),
    'ObjectRecognitionFrontCamera2|ObjectSensorSpecificFrontCamera': Object.assign({}, head, {
        objectFrontCameraInfo: pad(USERS.map(u => ({ statusFlashlight: u[8], statusBrakingLight: u[7], percentageOwnDrivingLane: 0, iTTC: 0 })),
            { statusFlashlight: 'SIGNAL_UNFILLED', statusBrakingLight: 'SIGNAL_UNFILLED' }) }),
    'SignRecognitionFrontCamera|TrafficSignRecognitionFrontCamera': { timestamp: 4821, eventDataQualifier: 'EVENT_DATA_AVAILABLE', extendedQualifier: 'NORMAL_OPERATION_MODE',
        trafficSignRecognition: { version: 98, visibilityCondition: 'REGULAR_ENVIRONMENT_CONDITIONS', numberSigns: 2, speedLimitUnit: 'MPH' },
        trafficSign: pad([sign('SPEED_LIMIT', 'RECTANGLE', 45, 33, -8.2, 2.6, true), sign('DS_ROAD_WORKS', 'DIAMOND', 0, 54, -8.6, 2.9, true)], noSign) },
    'TrafficLightRecognitionFrontCameraLegacy|RecognitionTrafficLightCamera': { trafficLightID: 3, trafficLightPositionX: 252, trafficLightPositionY: 124,
        trafficLightPositionZ: 86, trafficLightStatus: 0, trafficLightArrow: 0, trafficLightIndicateDirection: 0, trafficLightColor: 2, qualityRecognitionTrafficLight: 10 },
    'GapVehicleAhead|GapVehicleDrivingAhead': { qualifierFunctionVehicleDrivingAhead: 'FUNKTION_VERFUEGBAR', statusMeasurementVehicleDrivingAhead: 'ELEMENT__GEMESSEN',
        gapVehicleDrivingAhead: 28, vehicleTypeVehicleDrivingAhead: 'ZWEISPURIGES_FAHRZEUG', lampStatusVehicleDrivingAhead: 'LICHT_AN' },
    'GapVehicleAhead|DataFrontVehicle': { frontVehicleObjectID: 70, frontVehicleSpeedX: 1500, frontVehicleSpeedY: 1500, frontVehicleGapX: 56, frontVehicleGapY: 1503,
        qualifierEventDataFunctionFrontVehicle: 'EVENT_DATA_AVAILABLE', qualifierExtendedFunctionFrontVehicle: 'NORMAL_OPERATION_MODE' },
    'Weather|RecognitionWeather': { rangeOfSightCamera: 'UNKNOWN', statusWeatherCamera: 'CLEAR', statusWeatherIntensityCamera: 0 },
    'TrafficSignRecognition|TrafficSignRecognition': { presentWithdrawalLimitSpeed: 1, recognitionNoPassing: 0, nextWithdrawalLimitSpeed: 0,
        presentClassLimitSpeed: 8, nextClassLimitSpeed: 254, countryCodingTrafficSign: 2, displayTextMessage: 0, unitOfMeasurementSpeedLimit: 1,
        displayTextMessageNpi: 0, statusDataMatchingCameraADAS: 1, statusStreetTyp: 1, evaluationStreetTyp: 0, displaySupplementalSign: 0,
        triggerPresentClassLimitSpeed: 0, displaySpeedNPIDistance: 253, controlSLIWarning: 0 },
    // the navigation's word on the road, and the map's path ahead (names and numbers invented)
    'CurrentLinkInfo|currentLinkInfo': { valid: true, link: { tileDescriptor: { productId: 1, tileId: 545554321, updateRegionId: 12 }, linkId: 4711 },
        adasStreetType: 'URBAN_BOTH_DIRECTIONS', functionalRoadClass: 'SECOND_CLASS_ROAD', vssGantryPresence: 'UNKNOWN', gantryId: 0, offset: 0.4, vehicleOrientation: true },
    'Guidance|currentRoad': { elements: [{ text: 'Harbour Road' }] },
    'Guidance|nextIntersection': { intersection: { elements: [{ text: 'Mill Lane' }] }, serviceIcons: [], distance: { distance: '300', unit: 'FEET', rawDistance: 91.4 } },
    'Guidance|guidanceState': 'INACTIVE',
    'Guidance|isOnGuidableRoad': true,
    'MapData|mpp': { mainPathLinks: [4711, 4712, 4719].map((id, i) => ({ linkDescriptor: { tileDescriptor: { productId: 1, tileId: 545554321, updateRegionId: 12 }, linkId: id },
        nextLinks: [], isPositiveDirection: true, length: [18400, 52100, 240300][i] })),
        sidePathLinks: [{ linkDescriptor: { tileDescriptor: { productId: 1, tileId: 545554321, updateRegionId: 12 }, linkId: 4730 }, nextLinks: [], isPositiveDirection: false, length: 9100 }] },
    'ParkDistanceInformation|FrontDistanceNotificationPDC2': { gapBarrierSector1PDCFSLH: 253, gapBarrierSector2PDCFSLH: 253, gapBarrierSector3PDCFSLH: 253,
        gapBarrierSector4PDCFSLH: 253, gapBarrierSector1PDCFSRH: 253, gapBarrierSector2PDCFSRH: 253, gapBarrierSector3PDCFSRH: 253, gapBarrierSector4PDCFSRH: 253 },
    'ParkDistanceInformation|RearDistanceNotificationPDC2': { gapBarrierSector1PDCRSLH: 121, gapBarrierSector2PDCRSLH: 163, gapBarrierSector3PDCRSLH: 253,
        gapBarrierSector4PDCRSLH: 253, gapBarrierSector1PDCRSRH: 253, gapBarrierSector2PDCRSRH: 253, gapBarrierSector3PDCRSRH: 253, gapBarrierSector4PDCRSRH: 253 }
};
const PERIOD = { LaneBoundaries: 60, Lanes: 60, DAADataServer: 100, SichtAbsicht: 100, ObjectRecognitionFrontCamera2: 60, SignRecognitionFrontCamera: 100, TrafficLightRecognitionFrontCameraLegacy: 60,
    GapVehicleAhead: 60, Weather: 200, TrafficSignRecognition: 500, ParkDistanceInformation: 1000, CurrentLinkInfo: 2000, Guidance: 2000, MapData: 2000 };

let checks = 0;
const ok = (c, m) => { checks += 1; assert(c, m); };

(async () => {
    const handlers = {}, opened = [], shut = [];
    const signals = {
        async proxy(iface) { const p = { iface, shutdown: async () => shut.push(iface) }; opened.push(iface); return p; },
        async onAvailable(p, fn) { fn(!!PERIOD[p.iface.split('.').pop()]); },
        async on(p, name, fn) { handlers[p.iface.split('.').pop() + '|' + name] = fn; },
        async off() {},
    };
    const road = new RoadPage({ signals, log: { info() {}, warn() {} } });
    ok(!road.isOpen, 'closed at start');
    road.open();
    await new Promise((r) => setTimeout(r, 50));
    ok(road.isOpen && opened.length >= 15, 'open: the services asked for (' + opened.length + ')');
    let cv = null;
    for (let now = 0; now <= 3000; now += 20) {
        Object.keys(SAMPLES).forEach((key) => { const p = PERIOD[key.split('|')[0]]; if (p && now % p === 0 && handlers[key]) handlers[key](SAMPLES[key]); });
        if (now % 120 === 0) { cv = new Canvas(1600, 520); road.draw(cv, Date.now()); }
    }
    const px = cv.png();
    ok(px.length > 20000, 'the scene drawn (' + px.length + ' bytes)');
    if (process.argv[2]) fs.writeFileSync(process.argv[2], px);
    road.close();
    ok(!road.isOpen, 'closed');
    // the app's memory in use: the map's roads over a smaller area from 80 MB, left out from 100 MB, back step by step
    {
        let mb = 100;
        const page = new RoadPage({ signals, log: { info() {}, warn() {} }, used: () => mb * 1024 * 1024, busy: () => true });
        page.open();
        const steps = [[70, 0], [83, 1], [75, 1], [101, 2], [95, 2], [87, 1], [69, 1], [67, 0]].map(([m]) => { mb = m; page._memory(); return page.maps.level; });
        ok(JSON.stringify(steps) === '[0,1,1,2,2,1,1,0]', 'memory steps ' + steps);
        mb = 101; page._memory();
        ok(page.maps.own({ lat: 48, lon: 11, at: 1, heading: 0 }, 1, 10) === null && page.maps.ownWhy === 'the app is short of memory', 'no map while short');
        const drawn = new Canvas(1600, 520);
        page.draw(drawn, Date.now());
        ok(drawn.png().length > 1000, 'drawn with the fullscreen map\'s line');
        page.close();
    }
    // the map: the nearest squares round the car that are missing, once a square; opened again, only what is missing
    {
        const have = new Set(), asked = [];
        const page = new RoadPage({ signals, log: { info() {}, warn() {} } });
        page.maps = { store: { has: (k) => have.has(k) }, down: { pending: () => 0, add: (keys) => { asked.push(keys.slice()); keys.forEach((k) => have.add(k)); } } };
        page.around = ''; page._nearest('1100_480');
        ok(asked.length === 1 && asked[0].length === 12 && asked[0][0] === '1100_480', 'the car\'s square first, the 12 nearest');
        page._nearest('1100_480');
        ok(asked.length === 1, 'the same square: nothing asked again');
        page.around = ''; page._nearest('1100_480');
        ok(asked.length === 1, 'the page opened again with all 12 on the head unit: nothing fetched');
        have.delete('1100_481'); page.around = ''; page._nearest('1100_480');
        ok(asked.length === 2 && asked[1].join() === '1100_481', 'only the missing one: ' + asked[1]);
        page._nearest('1100_481');
        ok(asked.length === 3 && asked[2].length < 12, 'another square: its nearest not there yet (' + asked[2].length + ')');
    }
    {
        // level crossings and roundabouts from the map (after giuseppesalatino-boop's driving-assistant, MIT)
        const osm = require(path.join(HERE, 'app', 'road_osm.js'));
        const mm = require(path.join(HERE, 'app', 'road_mapmatch.js'));
        const lat = 45.07, lon = 7.68, key = osm.keyOf(lat, lon), d = 0.0009;   // ~70 m east, 100 m north
        const way = (id, tags, pts) => ({ type: 'way', id, tags, geometry: pts.map(([a, b]) => ({ lat: a, lon: b })) });
        const node = (id, tags, a, b) => ({ type: 'node', id, tags, lat: a, lon: b });
        const tile = osm.open(osm.slim({ elements: [
            way(1, { highway: 'primary' }, [[lat, lon], [lat, lon + d], [lat, lon + 2 * d], [lat, lon + 3 * d]]),
            way(2, { highway: 'primary', junction: 'roundabout' }, [[lat, lon + 3 * d], [lat + 0.0002, lon + 3.3 * d], [lat, lon + 3.6 * d], [lat - 0.0002, lon + 3.3 * d], [lat, lon + 3 * d]]),
            node(3, { railway: 'level_crossing' }, lat, lon + d),
            node(4, { railway: 'level_crossing', 'crossing:barrier': 'no' }, lat, lon + 2 * d),
            node(5, { railway: 'level_crossing', 'crossing:barrier': 'yes' }, lat + 0.01, lon),
            node(6, { highway: 'traffic_signals' }, lat + 0.01, lon + 0.01),
        ] }, key, 1));
        ok(tile.nodes.map((n) => n.kind).join() === 'rail,railopen,rail,light', 'crossings with and without barriers, the lights as before: ' + tile.nodes.map((n) => n.kind));
        const roads = new mm.Roads([tile], [lon, lat]);
        const line = mm.lineOf(roads.lay([[lon, lat], [lon + 3 * d, lat], [lon + 3.3 * d, lat + 0.0002]]));
        const kinds = (l) => mm.match(roads, l).things.filter((t) => t.kind !== 'road').map((t) => t.kind + '@' + Math.round(t.s));
        ok(kinds(line).join() === 'rail@71,railopen@142,round@216', 'a crossing each, then the roundabout where it begins: ' + kinds(line));
        const back = mm.lineOf(roads.lay([[lon + 3 * d, lat], [lon, lat]]));
        ok(kinds(back).join() === 'railopen@71,rail@142', 'the crossings the other way too: ' + kinds(back));
        // with a reach, only the roads within it are laid out
        const far = { ways: tile.ways.concat([{ id: 99, cls: 'primary', rank: 2, one: 0, pts: [[lon + 0.2, lat], [lon + 0.21, lat]] }]), nodes: [] };
        ok(new mm.Roads([far], [lon, lat]).ways.length === 3 && new mm.Roads([far], [lon, lat], 3000).ways.length === 2, 'a road 15 km off left out with a reach of 3 km');
        // a layout is named by its squares' versions: another square written leaves it as it is
        const { Store } = require(path.join(HERE, 'app', 'road_mapstore.js'));
        const files = {}, fsFake = { readdirSync: () => Object.keys(files), statSync: (f) => ({ size: files[path.basename(f)].length }), mkdirSync() {},
            writeFileSync: (f, b) => { files[path.basename(f)] = b; }, renameSync: (a, b) => { files[path.basename(b)] = files[path.basename(a)]; delete files[path.basename(a)]; },
            readFileSync: (f) => files[path.basename(f)] };
        const st = new Store('/data', { fs: fsFake });
        st.save('900_150', { v: 1, ways: [], nodes: [] });
        const v = st.version('900_150');
        st.save('900_151', { v: 1, ways: [], nodes: [] });
        ok(st.version('900_150') === v && st.version('900_151') !== st.version('900_152'), 'another square written: this one\'s version kept');
        st.save('900_150', { v: 1, ways: [], nodes: [] });
        ok(st.version('900_150') !== v, 'the square written again: a new version');
    }
    console.log('road: ' + checks + ' checks pass');
})().catch((e) => { console.error(e); process.exitCode = 1; });
