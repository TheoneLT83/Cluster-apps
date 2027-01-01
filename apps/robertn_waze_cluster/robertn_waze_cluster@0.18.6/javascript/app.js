// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Cluster functions: the phone's map on the instrument cluster and the HUD (waze-on-cluster), turn signals and
 * the gear on the HUD (hud_overlay.js), drawn by the Store's renderer with the idrive7-apps kit (kit/).
 *
 * background(bg): what runs from the platform's start (the app starts by itself, "mguAppStartType":
 * "autostart"), with its screen closed too: the waze-on-cluster clients, the gear, the turn signals, the HUD
 * overlay, the HMI's display language. start(ctx): the screen, its pages (the header's tabs):
 *   Maps      where the map shows (Cluster, HUD, both), its state; this driver's own settings; the cluster's restart;
 *             CarPlay's and Android Auto's patch, zoom and turn card (page_maps.js)
 *   Display   the cluster and the HUD drawn live, with a big button per part of each and its choices: the map, the turn
 *             card, the info bar, the fullscreen map, the alerts; the HUD map's size, brightness and place (page_display.js)
 *   Log       the saved logs for a phone on the car's hotspot, the CPU report, the app's log (page_log.js)
 *   (A car without a head-up display, found by hud_found.js or setting HUD installed No: no HUD on the Maps and Display pages.)
 *   Settings  the kit's settings sheet: Displays on HUD (off: nothing of this app on the HUD), Real speed on HUD (left of BMW's own speed), the colours, the
 *             layout
 * Every word is in the HMI's display language (i18n.js), English where a language has none, with the glyphs of
 * fonts/ (tools/bake_fonts.py). Arabic, Hebrew and Thai are drawn in English: the kit draws no shaping or
 * right-to-left; their words show on the tile and the HMI's own screens.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges'), K = require('./kit/look');
const Car = require('./kit/car');
const Engine = require('./kit/engine');
const revs = require('./revs.js');
const fonts = require('./kit/fonts');
const carFont = require('./car_font.js');
const i18n = require('./i18n.js');
const { WazeClusterControl } = require('./waze_cluster_control.js');
const { LogsControl } = require('./logs_control.js');
const path = require('path');
const fs = require('fs');
const { PANEL_BAR, HudOverlay, mapRect } = require('./hud_overlay.js');
const { HvData } = require('./hv_data.js');
const { MoreData } = require('./more_data.js');
const { Diag } = require('./kit/diag');
const { TurnView, CAL: TV_CAL } = require('./turn_view.js');
const turnviewCamreq = require('./turnview_camreq.js');
const PANEL = require('./cluster_panel.js');
const { CpuReport } = require('./cpu_report.js');
const { HudClaim } = require('./kit/hud_claim');
const { GreenLight } = require('./green_light.js');
const { LightMap } = require('./light_map.js');
const { Store } = require('./road_mapstore.js');
const { Units, scaleTop } = require('./units.js');
const { TurnSignals } = require('./turn_signals.js');
const { BlinkClock } = require('./blink_clock.js');
const { ClusterRestart } = require('./cluster_restart.js');
const { AssistState } = require('./assist_state.js');
const { CallState } = require('./call_state.js');
const { TurboTimer } = require('./turbo_timer.js');
const { DestInfo } = require('./dest_info.js');
const { VehicleKind, fits } = require('./vehicle_kind.js');
const { HudFound } = require('./hud_found.js');
const { MMode } = require('./m_mode.js');
const { NowPlaying } = require('./now_playing.js');
const { Parts } = require('./parts.js');
const { RoadPage } = require('./road_page.js');
const { FullMap, WIDGETS, MAP_FEATURES, fuelText, fuelLit } = require('./full_map.js');
const mLogo = require('./m_logo.js');
const { MapEditor, shapeOf, sketchShown } = require('./map_editor.js');
const look = require('./look.js');
const M_LOOK = require('./m_look.js');
const { Drivelogic } = require('./m_gear.js');
const displayPage = require('./page_display.js');
const mapsPage = require('./page_maps.js');
const logPage = require('./page_log.js');
const { CoverArt } = require('./cover_art.js');
const { FuelUse } = require('./fuel_use.js');
const { ProfileSync, sessionReader } = require('./profile_sync.js');

const { t } = i18n;
const W = 1600, H = 520;
const PAGES = ['Maps', 'Display', 'Turn View', 'Road', 'Log'];
/* The HUD's switches on the Display page: the setting, its words. */
const HUD_ITEMS = [['hudOn', 'Displays on HUD'], ['hudTurn', 'Turn signals'], ['hudGear', 'Gear'], ['realSpeed', 'Real speed on HUD'],
    ['greenLightHud', 'Green light alert'], ['hudNight', 'Dimmer at night'], ['hudWarn', 'Warnings take over'], ['hudSong', 'Song name']];
/* The fullscreen map's pages (full_map.js WIDGETS), each with its switch; the BC button goes to the next one on. */
const FULL_ITEMS = [['media', 'fullMedia', 'Now playing'], ['fuel', 'fullFuel', 'Live consumption'], ['tyres', 'fullTyres', 'Tyre pressure and alerts'], ['trip', 'fullTrip', 'Trip and powertrain'],
    ['power', 'fullPower', 'Power and torque']];
/* A page's switch: each on until switched off. */
const fullItemOn = (settings, key) => settings.get(key) !== false;
/* A tyre this far under its target (bar), or under FULL_RED_BAR, makes the fullscreen map's tyre alert red (else amber). */
const FULL_RED_UNDER = 0.8, FULL_RED_BAR = 1.5;
/* The fullscreen map stays FULL_HOLD_MS after the map stops showing (a moment's gap: no flicker of BMW's gauges); a BC
 * button press counts once in BC_MS; one held BC_LONG_MS or longer (BMW's trip reset) is no press. */
const FULL_HOLD_MS = 4000, BC_MS = 220, BC_BIT = 0x40, BC_LONG_MS = 1000;
/* Power & torque: the peak's mark held this long, then it follows the value again; each scale's top the one
 * the car itself gives for its sport display (statusVehicleDynamicEngineMaxValue: 215 kW on one car, 450 kW on another),
 * or the most this car has shown where it is more (units.js scaleTop). Both are kept in the data folder (PEAK_FILE), so
 * the scales are right before the car has sent it again. SCALE_TOP, kW and Nm: the least on a car that never sent one. */
const PEAK_HOLD_MS = 3000, PEAK_FILE = 'power_top.json', SCALE_TOP = { power: 250, torque: 400 };
/* The sport display's power counts this long after it came (the car sends it while the engine runs). */
const SPORT_MS = 2000;
/* The Road page's scene (the car's sensors send about 10 to 25 a second): up to ROAD_FPS frames a second, down to
 * ROAD_MIN_FPS while a frame takes long, so the page keeps to about 1 / ROAD_SHARE of a core (the maps and BMW's own
 * programs need the rest). */
const ROAD_FPS = 15, ROAD_MIN_FPS = 8, ROAD_SHARE = 3;
/* The app's screen drawn again for the car's samples at most this often, and only on the page that shows them (Display):
 * each sample (speed and engine speed come tens of times a second) drew the open page again, 8 to 56 ms of JS a time. */
const SAMPLE_DRAW_MS = 250;
const SAVE_STEP_MS = 250;
/* Side view: the side signalled, its camera on the cluster (waze-on-cluster's Side view copy) while Turn View is off; kept SIDE_HOLD_MS after
 * the signal (its blink and a lane change's short taps). Hazards: nothing. */
const SIDE_HOLD_MS = 1500;
/* The car's day / night enum (setting hudNight: the HUD map darker at night, waze_cluster_control nightDim). */
const DAY_NIGHT = { KEINE_AENDERUNG: 0, TAG: 1, NACHT: 2, SIGNAL_UNGUELTIG: 3 };
/* The HUD's readings in the row under the map, up to HUD_DATA_MAX at once: the reading, its setting, its words
 * (hudData: the one reading an earlier version chose, taken over once). */
const HUD_DATA_MAX = 4;
/* Auto's choice held at least this long before a lower one takes over; a warning shown this long when it starts; what is
 * too hot, deg C (a low tyre: more_data.js lowTyre). */
/* The info bar alone on the cluster (the map on the HUD only) stays this long after the HUD map last showed. */
const BAR_ALONE_HOLD_MS = 10000;
const HUD_MS = 80, PANEL_MS = 200, POWER_MS = 75, FUEL_MS = 250;  // the HUD's values and the fullscreen map's speed looked at again 12.5 times a second, the info bar's 5
/* With nothing fast shown (engine speed, boost, power, torque, the speed, the gear), the HUD and the info bar are looked
 * at again every SLOW_TICK_MS; slow readings (temperatures, the battery's charge and range, tyres, fuel, the clock) are
 * taken again every SLOW_MS. */
const SLOW_TICK_MS = 1000, SLOW_MS = 5000;
/* The turbo cool-down reading worked out again at most this often. */
const TURBO_MS = 950;
/* The HUD's sliders eased over this long; one not drawn for EASE_GAP_MS starts at its value. */
const EASE_MS = 150, EASE_GAP_MS = 500;
const FAST = ['rpm', 'boost', 'power', 'torque', 'kw', 'speed', 'gear'];
/* A value too hot pulses on the cluster's info bar this long when it gets there, PULSE_MS a beat. */
const HOT_PULSE_MS = 6000, PULSE_MS = 500;
const AUTO_HOLD_MS = 8000, WARN_SHOW_MS = 20000, SONG_SHOW_MS = 10000, HOT = { oil: 130, coolant: 115, gearbox: 120 };
const HUD_DATA = [['kw', 'hudKw', 'Battery kW usage'], ['ev', 'hudEv', 'Electric range'], ['soc', 'hudSoc', 'Battery charge'],
    ['oil', 'hudOil', 'Oil'], ['coolant', 'hudCoolant', 'Coolant'], ['boost', 'hudBoost', 'Boost'], ['rpm', 'hudRpm', 'Engine speed'],
    ['power', 'hudPower', 'Power'], ['torque', 'hudTorque', 'Torque'], ['tyres', 'hudTyres', 'Tyre pressures'],
    ['gearbox', 'hudGearbox', 'Gearbox oil'], ['fuel', 'hudFuel', 'Fuel range'], ['clock', 'hudClock', 'Clock'], ['drive', 'hudDrive', 'Drive time'],
    ['gear', 'hudGearRead', 'Gear'], ['turbo', 'hudCoolDown', 'Turbo cool-down']];
/* An earlier version's HUD readings of two values each: the readings that take their place (once, mark hudSplit). */
const HUD_SPLIT = { hudTemps: ['hudOil', 'hudCoolant'], hudPower: ['hudPower', 'hudTorque'], hudClock: ['hudClock', 'hudDrive'], hudEv: ['hudKw', 'hudEv'] };
/* The cluster's info bar (cluster_panel.js): its items, each switched on the Display page (up to PANEL_MAX): the item,
 * its setting, its words. */
const PANEL_ITEMS = [['power', 'clusterKw', 'Battery kW usage'], ['soc', 'clusterSoc', 'Battery charge'], ['oil', 'clusterOil', 'OIL'],
    ['coolant', 'clusterCoolant', 'COOLANT'], ['boost', 'clusterBoost', 'Boost'], ['rpm', 'clusterRpm', 'Engine speed'],
    ['torque', 'clusterTorque', 'TORQUE'], ['speed', 'clusterSpeed', 'Real speed'], ['tyres', 'clusterTyres', 'Tyre pressures'],
    ['gearbox', 'clusterGearbox', 'Gearbox oil'], ['fuel', 'clusterFuel', 'Fuel range'], ['clock', 'clusterClock', 'Clock'],
    ['drive', 'clusterDrive', 'Drive time'], ['gear', 'clusterGear', 'Gear'], ['turbo', 'clusterCoolDown', 'Turbo cool-down']];
const PANEL_MAX = 4, VEHICLE_MS = 2000;
/* The fullscreen map's speed on the left (setting fullSpeed), and its words. */
const SPEED_CHOICES = ['off', 'kmh', 'mph'];
const SPEED_WORDS = { off: 'Off', kmh: 'Km/h', mph: 'Mph' };
// the turn cards during a route: Off (none), OEM (BMW's turn box alone), ours at the Top or the Bottom (BMW's hidden)
const CARD_CHOICES = ['none', 'off', 'top', 'bottom'];
const CARD_WORDS = { none: 'Off', off: 'OEM', top: 'Top', bottom: 'Bottom', phone: 'App' };
// CarPlay's cluster map colours: the row goes Auto, Day, Night in turn
const COLOUR_CHOICES = ['auto', 'day', 'night'];
const COLOUR_WORDS = { auto: 'Auto', day: 'Light', night: 'Dark' };
/* Auto's readings among the ones chosen by hand: those chosen stay in their places, the last of them giving theirs up to
 * Auto's that are missing, up to max. */
function withAuto(auto, chosen, max) {
    const out = chosen.slice(0, max), missing = auto.filter((k) => out.indexOf(k) < 0);
    for (let i = out.length - 1; i >= 0 && out.length + missing.length > max; i--) {
        if (auto.indexOf(out[i]) < 0) out.splice(i, 1);
    }
    return out.concat(missing).slice(0, max);
}
/* Auto's eDrive situation: the car has eDrive, the engine is stopped and there is electric range left (an empty
 * battery, under 1 km, drives nothing on electric; a range not known yet counts as some). */
function onBattery(hv, rpm) {
    const km = hv.range();
    return hv.installed() && (!G.isNum(rpm) || rpm < 300) && !(G.isNum(km) && km < 1);
}
/* An info bar item the car and the settings offer: the battery's only with eDrive, Real speed only with its setting; and
 * only what fits the car's kind (vehicle_kind.js: no battery on a petrol or diesel car, no engine on an electric one). */
const offers = (k, hv, settings, kind) => (k !== 'power' && k !== 'soc' || hv.installed()) && (k !== 'speed' || !!settings.get('realSpeedCluster'))
    && fits(k, kind, k === 'power' || k === 'soc');
/* The HUD's readings this car has: the battery's with eDrive (the HUD's power is the engine's and the battery's); the gear
 * with an M car's look (m), whose HUD has BMW's own where the gear under the speed would be. */
const offersHud = (k, hv, kind, m) => (k !== 'gear' || !!m) && ((k !== 'kw' && k !== 'ev' && k !== 'soc') || hv.installed()) && fits(k, kind, k === 'kw' || k === 'ev' || k === 'soc');
// the switches' notes, by setting
const SWITCH_NOTE = { map: 'CarPlay or Android Auto map', guide: 'The roundel over the map', turnCard: 'During a route: the next turn and arrival', greenLightCluster: 'Tells you when the light turns green',
    sideView: 'Side camera while you signal', hudOn: 'Everything of ours on the HUD', hudTurn: 'Arrows beside the map', hudGear: 'Under the speed',
    realSpeed: 'Without the speedometer\'s margin', greenLightHud: 'Tells you when the light turns green', hudNight: 'The map darker at night',
    hudWarn: 'Low tyres and hot oil in place of the readings', hudSong: 'A new song\'s title for 10 s', hudKeep: 'Calls and lists leave the map shown',
    clusterFull: 'BMW\'s own dials around the map: Map view in the car', fullMedia: 'Album art with CarPlay; the BC button shows the next',
    fullPower: 'Bars up to the most this drive', fullFuel: 'Fuel used now and on average', fullTrip: 'Oil, coolant, gearbox; fuel used and range', fullCorner: 'Bottom left corner',
    fullSpeed: 'In place of BMW\'s, left', fullSigns: 'Off: the map covers it', fullEdrive: 'Off: the map covers it', mSetup: 'Engine, chassis and steering, under the speed',
    fullLogo: 'On the map, under the driver camera', fullCalls: 'The map stays; no call card on the cluster' };
/* A highlighted switch's explanation, in English like the notes: per setting, or per its value. */
const EXPLAIN = {
    map: 'The phone\'s map (CarPlay or Android Auto) in the middle of the cluster, in place of BMW\'s. Off: BMW\'s own content.',
    guide: 'Hides BMW\'s roundel logo that shows over the map while no route guides. BMW\'s turn box follows Turn card.',
    'turnCard:none': 'No turn card: neither ours nor BMW\'s turn box shows during a route.',
    'turnCard:off': 'BMW\'s own turn box, as from the factory.',
    'turnCard:top': 'Our card at the top of the cluster map: the next turn, arrival time and time left. BMW\'s turn box is hidden.',
    'turnCard:bottom': 'Our card at the bottom of the cluster map, under the phone\'s arrow: the next turn, arrival time and time left. BMW\'s turn box is hidden.',
    'turnCard:phone': 'The map app draws its own directions on a wider map. Neither our card nor BMW\'s turn box shows. Each app decides what to show; Waze may show none.',
    'mapColours:auto': 'The cluster map is light by day and dark at night, following the car. The centre screen keeps its own colours.',
    'mapColours:day': 'The cluster map stays light. The centre screen keeps its own colours.',
    'mapColours:night': 'The cluster map stays dark, as BMW has it. The centre screen keeps its own colours.',
    sameView: 'Apple Maps shows the same view on the cluster as on the centre screen. Taken at the iPhone\'s next connection; it turns itself off if CarPlay keeps disconnecting.',
    greenLightCluster: 'While you wait at a red light, the cluster tells you when it turns green. Uses the front camera.',
    sideView: 'The side camera\'s picture on the cluster while you signal.',
    fullCalls: 'The fullscreen map stays while the phone rings or dials. The call shows on the centre screen alone, not on the cluster. Off: BMW\'s call card takes the cluster meanwhile.',
    clusterFull: 'The map over the whole cluster, with BMW\'s own dials around it. Set Instrument cluster › Central display area to Map view in the car.',
    hudMap: 'The phone\'s map on the windscreen. Its size, brightness and place are under Position.',
    clusterPanel: 'A bar of up to four readings at the bottom of the cluster map.',
    hudReadings: 'Up to four readings under the HUD map.',
    clusterAuto: 'Shows revs while you rev, oil and coolant while the engine is cold and the electric range on the battery, in the places of the last ones picked.',
    hudAuto: 'Shows revs while you rev, oil and coolant while the engine is cold and the electric range on the battery, in the places of the last ones picked.',
    mLook: 'For BMW M cars: the speed, tyres, music and map edge as on the M cluster, in red and orange, with the M setup under the speed and the gear among the HUD readings.',
    cuts: 'Room in the map for BMW\'s own signs. Off: the map covers them.',
    pages: 'What the right dial shows on the fullscreen map; the BC button on the stalk goes to the next one.',
    fullAverage: 'The average fuel use on the fullscreen map: the car\'s own since its reset, or this drive\'s, counted by the app from 1 km, without the time standing.',
    fullLogo: 'A logo on the fullscreen map, top middle. Press to pick one from the list. A turn card at the top takes its place during a route.'
};
/* What each reading is, under its name on the Display page (cluster and HUD alike, by the reading). */
const READING_NOTE = { power: 'Hybrid battery, in and out, kW', kw: 'Hybrid battery, in and out, kW', soc: 'Hybrid battery, % charged',
    ev: 'Distance left on the battery', oil: 'Engine oil temperature, °C', coolant: 'Engine coolant temperature, °C', boost: 'Turbo pressure',
    rpm: 'Revs, coloured from the shift point', torque: 'Engine torque now', speed: 'The car\'s speed, without the speedometer\'s margin',
    tyres: 'The four tyres, bar', gearbox: 'Gearbox oil temperature, °C', fuel: 'Distance left in the tank', clock: 'Time of day',
    drive: 'Time since the engine started', gear: 'P, R, N, D1-D8, S1-S8, M1-M8',
    gearM: 'P, R, N, D1-D8, S1-S8',
    turbo: 'Stopped after hard driving: seconds to let the turbo cool', hudPower: 'Engine power now' };
const LOG_LINES = 60;
const HMI_CONTEXT = ['de.bmw.infotainment.hmi.hmicontext.HMIContext', 'HMI_CID'];
/* The HUD overlay's state, by hud.state(), for the log. */
const HUD_STATES = { off: 'nothing to show', waiting: 'waiting for the HUD', shown: 'shown', disabled: 'off after errors', unavailable: 'no HUD' };
/* The display languages drawn in English. */
const DRAWN_ENGLISH = ['ar', 'he', 'th'];

/* The app's glyph atlases (fonts/woc-*.json) for the language in use: its Chinese or Japanese, its Latin. */
function useFonts(code) {
    fonts.useScripts({ latin: code === 'vi' ? 'woc-vietnamese' : 'woc-latin', greek: 'woc-greek', cyrillic: 'woc-cyrillic',
        korean: 'woc-korean', cjk: code === 'ja' ? 'woc-japanese' : code === 'zh-TW' ? 'woc-cjk-tc' : 'woc-cjk-sc' });
}


/* MDrive.dataDisplayGearbox: the programme the cluster shows beside the gear (names or wire numbers). */
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };

/* P / R / N / D, D1 ... D9, S1 ... S8 (sport), M1 ... M8 (manual) from car.js's data: its gear (-1 R, 0 N/P, 1...),
 * the selector stage and the programme (program: the cluster's, else the gearbox status's mode). An M car (mCar) shifts
 * by hand in its sequential mode, S1 ... S8. */
function gearText(d) {
    if (!d) return null;
    const q = d.program || (d.mode === 'S' || d.mode === 'M' ? d.mode : null), p = d.mCar && q === 'M' ? 'S' : q;
    const ahead = (g) => (p || 'D') + (G.isNum(g) && g > 0 ? g : '');
    if (d.stage === 'D') return ahead(d.gear);
    if (d.stage) return d.stage;
    if (!G.isNum(d.gear)) return p;
    return d.gear < 0 ? 'R' : d.gear === 0 ? p || 'N' : ahead(d.gear);
}

/* An end of the sport display's scales as sent, kW or Nm: 0 for none (65535) or no such engine. */
const sportEnd = (v) => (G.isNum(v) && v >= 50 && v <= 2500 ? v : 0);

/* The settings' labels and choices in the display language: the English ones kept, the schema's translated. HUD installed's
 * Auto says what was found (hud_found.js): Auto (Yes), Auto (No); Auto alone while not known. */
function translateSettings(settings) {
    (settings.schema || []).forEach((s) => {
        s._en = s._en || { label: s.label, group: s.group, options: (s.options || []).map((o) => o[1]) };
        s.label = t(s._en.label);
        if (s._en.group) s.group = t(s._en.group);
        (s.options || []).forEach((o, i) => { o[1] = t(s._en.options[i]); });
        const found = s.key === 'hudInstalled' && settings.hudFound ? settings.hudFound.found() : null;
        if (found !== null) s.options[0][1] += ' (' + t(found ? 'Yes' : 'No') + ')';
    });
}

/* ---- in the background: from the platform's start, with or without the screen ---- */
async function background(bg) {
    const { settings } = bg;
    // the app's log, also kept for the Log page
    const lines = [];
    const keep = (lvl) => (...a) => {
        const s = a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
        lines.push(new Date().toTimeString().slice(0, 8) + ' ' + (lvl === 'info' ? '' : lvl.toUpperCase() + ' ') + s);
        if (lines.length > LOG_LINES) lines.shift();
        return bg.log[lvl](...a);
    };
    const log = { info: keep('info'), warn: keep('warn'), error: keep('error') };
    const listeners = [];
    const changed = () => listeners.forEach((fn) => fn());
    // the car's own BMW font where the Cluster renderer tool has copied it, else the kit's (car_font.js)
    carFont.install(fonts, { dataDir: bg.dataDir, log });

    // the HUD map's brightness as chosen, kept here: at night the render shows it darker (hudNight)
    const ctl = new WazeClusterControl({ log, dayBright: { get: () => settings.get('hudDayBright'), set: (v) => settings.set('hudDayBright', v) } });
    const logs = new LogsControl({ log });
    // the Log page's CPU report (cpu_report.js): 60 s measured, written to this log
    const cpu = new CpuReport({ log, onChange: () => changed() });
    const blinkClock = new BlinkClock({ dataDir: bg.dataDir, log });
    const turns = new TurnSignals({ signals: bg.signals, log, clock: blinkClock });
    // the map settings per driver profile (the head unit's user account), page shown or not
    let readProfile = null;
    try { readProfile = sessionReader(require('oap-sdk').someipBuilders, log); } catch (e) { log.warn('driver profiles unavailable: ' + e.message); }
    const profiles = new ProfileSync({ control: ctl, log, readProfile });
    // the tools it needs: one missing or too old named in the log and on the Maps page
    const parts = new Parts();
    parts.check().forEach((b) => log.warn('parts: ' + b.id + ' ' + (b.have || 'not installed') + ', needs ' + b.need));
    const hud = new HudOverlay({ log, clock: blinkClock });
    // cluster-render keeping this app's layers off the display until the next ignition cycle (its loss guard: they kept
    // restarting the cluster or the HUD); said on the Maps page
    const blocked = () => (hud.cr && hud.cr.quarantine) || (full && full.map && full.map.cr.quarantine) || '';
    const onQuarantine = (who) => (why) => log.warn('cluster renderer: ' + who + (why ? ' kept off the display until the next ignition cycle (' + why + ')' : ' back'));
    if (hud.cr) hud.cr.on('quarantine', onQuarantine('the HUD overlay and info bar'));
    // a car without a head-up display: nothing of ours on it, and none of its settings or pages. hudInstalled: Auto (what
    // hud_found.js found; not known yet: as with one), Yes, No
    // an earlier version saved its default Yes: Auto now, once; a No stays
    if (settings.get('hudAsked') !== true) { if (settings.get('hudInstalled') === 'yes') settings.set('hudInstalled', 'auto'); settings.set('hudAsked', true); }
    let hudChanged = () => {};
    const hudFound = settings.hudFound = new HudFound({ log, dataDir: bg.dataDir, speed: () => { const d = car.data(); return d && !d.demo ? d.speed : null; }, onChange: () => hudChanged() });
    const hudOk = () => { const v = settings.get('hudInstalled'); return v === 'yes' || (v !== 'no' && hudFound.found() !== false); };
    // the app's Display page shown: every signal read (carWanted), its previews and its "Not sent by this car"
    let screenShown = false;
    // its Maps page shown: the speed and the gear read, for Restart instrument cluster
    let mapsShown = false;
    // another app holding the HUD (Redline turned on, until the car is switched off; kit/hud_claim.js): ours gives way
    let givenTo = [];
    const given = () => givenTo.length > 0;
    // boost from the sport display (FES), as M Vitals reads it: bar, 0.01 a step, 255 no value; the power in % of the
    // car's maximum (255 no value), as the sport display shows it, with when it came
    // the M setup (m_look.js setupOf), as an M car sends it
    // kept while it is not shown: the car sends it only when it changes, or when it is watched anew
    let mSetup = null, mSetupSeen = '';
    const mLook = () => settings.get('mLook') === true, mSetupOn = () => mLook() && settings.get('mSetup') !== false;
    // BMW's M MODE: in Sport and Track its own M view has the cluster, without the fullscreen map and the info bar
    const mMode = new MMode({ log, onChange: () => toPanel() }), mModeWanted = () => mLook() && !more.left() && ctl.clusterOn() === true
        && (settings.get('clusterFull') === true || settings.get('clusterPanel') !== false);
    const mView = () => mLook() && mMode.active();
    let boost = null, program = null, sportPct = null, sportAt = 0;
    const drivelogic = new Drivelogic({ log, dataDir: bg.dataDir });
    // petrol or diesel (kit/engine.js): the engine speed's scale and zones (revs.js)
    const engine = new Engine({ settings, dataDir: bg.dataDir, log });
    const car = new Car(Object.assign({}, bg, { log }), ['gear', 'speed', 'rpm', 'temps', 'torque'], {
        [Engine.SIGNAL[0]]: engine.handlers(),
        'de.bmw.infotainment.drivingexcitement.FES': {
            statusSwitchDriveDynamicSport2: (v) => { const r = v && v.displayBoostPressure; boost = G.isNum(r) && r !== 255 ? r * 0.01 : null; },
            // the driving mode: a plug-in hybrid's own modes say what drives the car (vehicle_kind.js)
            statusFESVehicleDynamicSwitchHMI: (v) => vehicle.mode(v && v.actualValueModeDrivingExperience),
            statusVehicleDynamicEngine: (v) => { const r = v && v.displaySportEnginePower; sportPct = G.isNum(r) && r !== 255 ? r : null; sportAt = Date.now(); },
            statusVehicleDynamicEngineMaxValue: (v) => {
                const kw = sportEnd(v && v.displayMaximumValuePower), nm = sportEnd(v && v.displayMaximumValueTorque);
                sportNote(kw, nm);
            },
        },
        // S or M beside the gear, as the cluster shows it
        'de.bmw.infotainment.misc.MDrive': {
            dataDisplayGearbox: (v) => {
                program = PROGRAMS[v && v.displayProgramGearbox] || null;
                drivelogic.gearbox(v);
            },
            statusMDriveTwo: (v) => drivelogic.drive(v),
            controlDisplayMSystems: (v) => {
                mMode.signal(v);
                mSetup = M_LOOK.setupOf(v);
                const s = JSON.stringify(mSetup);
                if (s !== mSetupSeen) { mSetupSeen = s; log.info('M setup: ' + s); }
            },
        },
    });
    const units = new Units({ settings, appRoot: bg.dataDir && path.dirname(bg.dataDir), log });
    /* The power in kW, as M Vitals has it: the sport display's % of the car's maximum times M Vitals' "Max power (100% on
     * sport display)" (units.maxPower()) while the car sends it (SPORT_MS); else the engine's (torque x rpm) and on a hybrid
     * what the battery gives the motor (eDrive's), so electric driving shows. d: the car's readings (not the demo's). */
    const powerKw = (d) => {
        peakTop();       // (reads the car's maximum kept from the last drive)
        const max = units.maxPower(sportTop.kw);
        if (max && G.isNum(sportPct) && Date.now() - sportAt < SPORT_MS) return sportPct / 100 * max;
        const nm = d.torque, rpm = d.rpm, engine = G.isNum(nm) && G.isNum(rpm) ? Math.max(0, nm * rpm / 9549) : null, kwB = hv.power();
        return engine === null && !G.isNum(kwB) ? null : (engine || 0) + (G.isNum(kwB) ? Math.max(0, kwB) : 0);
    };
    // the electric range only while eDrive is installed (it has the battery's numbers)
    // the battery's readings chosen for the HUD or the cluster (by hand, or Auto's electric range)
    const hvAsked = () => ['hudKw', 'hudEv', 'hudSoc', 'clusterKw', 'clusterSoc', 'hudAuto', 'clusterAuto'].some((k) => settings.get(k) === true);
    const hv = new HvData({ log, appRoot: bg.dataDir && path.dirname(bg.dataDir), asked: hvAsked });
    hv.probe();
    // what drives the car (vehicle_kind.js): only what it has offered and shown; seen every VEHICLE_MS
    const vehicle = new VehicleKind({ log, dataDir: bg.dataDir });
    const kind = () => vehicle.kind();
    setInterval(() => {
        const d = car.data();
        if (d && !d.demo) vehicle.see({ rpm: d.rpm, oil: d.oil, speed: d.speed, fuelRange: more.range(), hvSoc: hv.soc(), hvRange: hv.range() });
    }, VEHICLE_MS);
    // tyre pressures, gearbox oil, the fuel range, the clock and the drive time (more_data.js)
    // the gearbox unit is asked over the diagnostic link (as M Vitals) only while the gearbox oil is shown and the car's
    // broadcast has none
    const diag = new Diag(bg.signals, log);
    diag.quiet = true; diag.busyLog = false;
    diag.init().catch((e) => log.warn('diagnostic link: ' + (e && e.message || e)));
    const more = new MoreData({ signals: bg.signals, log, diag }).start();
    // standing, and in P on a car that says its gear
    const restartCluster = new ClusterRestart({ diag, log, onChange: () => changed(),
        parked: () => { const d = car.data(); return !d.demo && G.isNum(d.speed) && d.speed < 1 && (!d.stage || d.stage === 'P'); } });
    // an earlier version's one reading (hudData) becomes its switch, once
    { const was = settings.get('hudData'), it = HUD_DATA.find(([v]) => v === was), key = was === 'temps' ? 'hudTemps' : it && it[1]; if (key) { settings.set(key, true); settings.set('hudData', 'off'); } }
    // an earlier version's two-value HUD readings become their two readings, once
    if (settings.get('hudSplit') !== true) {
        const was = Object.keys(HUD_SPLIT).filter((k) => settings.get(k) === true);
        was.forEach((k) => HUD_SPLIT[k].forEach((k2) => settings.set(k2, true)));
        settings.set('hudSplit', true);
    }
    // the speed limit's and eDRIVE's cut-outs were one switch (fullSigns): both as it was, once
    if (!settings.get('_cutSplit')) { if (settings.get('fullSigns') === false) settings.set('fullEdrive', false); settings.set('_cutSplit', 1); }
    /* The readings of the cluster's info bar and of the HUD's row, by which ('cluster', 'hud'): [reading, setting, words],
     * those this car has; the most shown at once. */
    const READINGS = { cluster: () => PANEL_ITEMS.filter(([k]) => offers(k, hv, settings, kind())), hud: () => HUD_DATA.filter(([k]) => offersHud(k, hv, kind(), mLook())) };
    const MOST = { cluster: PANEL_MAX, hud: HUD_DATA_MAX };
    const ORDER_KEY = { cluster: 'clusterOrder', hud: 'hudOrder' };
    /* The readings switched on, in their places from the left: the saved order (clusterOrder, hudOrder), then any switched
     * on that it does not name (an earlier version's), up to MOST. */
    function orderOf(which) {
        const on = READINGS[which]().filter(([, key]) => settings.get(key) === true).map(([k]) => k);
        const saved = Array.isArray(settings.get(ORDER_KEY[which])) ? settings.get(ORDER_KEY[which]) : [];
        return saved.filter((k) => on.indexOf(k) >= 0).concat(on.filter((k) => saved.indexOf(k) < 0)).slice(0, MOST[which]);
    }
    /* Saves list as which's readings: its order, each reading's switch. */
    function saveOrder(which, list) {
        READINGS[which]().forEach(([k, key]) => { const want = list.indexOf(k) >= 0; if ((settings.get(key) === true) !== want) settings.set(key, want); });
        settings.set(ORDER_KEY[which], list.slice());
    }
    /* Reading k into place slot (from 0): where it already shows, the two change places; tapped in its own place, it goes;
     * a place past the last: it joins at the end. Without a place (slot < 0): on or off, at the end. */
    function place(which, slot, k) {
        const list = orderOf(which), at = list.indexOf(k);
        if (slot < 0 || slot >= MOST[which]) {
            if (at >= 0) list.splice(at, 1); else if (list.length < MOST[which]) list.push(k);
        } else if (at === slot) list.splice(at, 1);
        else if (at >= 0) { if (slot < list.length) { list[at] = list[slot]; list[slot] = k; } else { list.splice(at, 1); list.push(k); } }
        else if (slot < list.length) list[slot] = k;
        else list.push(k);
        saveOrder(which, list);
    }
    /* Whether the car has sent a reading's value since this start: null while that can't be told yet (the car's data
     * not live for NO_DATA_MS while the app's screen shows, when every signal is read), else true or false. The
     * battery's, the clock and the drive time always count. Looked for each second in the values already read, every
     * 10 s once NO_DATA_MS has passed, no more once all came. */
    const NO_DATA_MS = 60000, seen = {};
    let liveSince = 0;
    const sourceOf = (which, k) => (which === 'hud' && k === 'power' ? 'torque' : k === 'kw' ? 'power' : k);
    const VALUE = { oil: (r) => r.oil, turbo: (r) => r.rpm, coolant: (r) => r.coolant, rpm: (r) => r.rpm, torque: (r) => r.torque, speed: (r) => r.speed,
        boost: () => boost, gearbox: () => more.gearbox(), fuel: () => more.range(), gear: (r) => (gearText(Object.assign({}, r, { program })) ? 1 : null),
        tyres: () => { const p = more.tyres(); return p && Object.keys(p).some((w) => G.isNum(p[w])) ? 1 : null; } };
    (function look() {
        const d = car.data(), real = d && !d.demo ? d : null;
        if (real) {
            Object.keys(VALUE).forEach((k) => { if (!seen[k] && G.isNum(VALUE[k](real))) seen[k] = true; });
            if (Object.keys(VALUE).every((k) => seen[k])) return;
        }
        if (!real || !screenShown) liveSince = 0;
        else if (!liveSince) liveSince = Date.now();
        setTimeout(look, liveSince && Date.now() - liveSince >= NO_DATA_MS ? 10000 : 1000);
    })();
    const hasData = (which, k) => {
        const s = sourceOf(which, k);
        if (['power', 'soc', 'ev', 'clock', 'drive'].indexOf(s) >= 0 || seen[s]) return true;
        return liveSince && Date.now() - liveSince >= NO_DATA_MS ? false : null;
    };
    /* The HUD's readings switched on, in their places, up to HUD_DATA_MAX. */
    const manualChoices = () => orderOf('hud');
    // setting hudReadings off: none of them (a warning or a song still shows)
    const dataChoices = () => (settings.get('hudReadings') === false ? [] : settings.get('hudAuto') === true ? autoChoices() : manualChoices());
    /* Auto (setting hudAuto): the readings for what the car is doing, the first that holds -
     *   revving (from the yellow zone): engine speed, and boost where the car gives it;
     *   oil or coolant under PANEL.COLD_C: oil and coolant;
     *   driving on the battery (eDrive, the engine stopped, electric range left): the electric range;
     *   else the readings chosen by hand (none: nothing).
     * Its readings join those chosen by hand, taking the places of the last of them (withAuto).
     * A choice higher in the list takes over at once; a lower one only after AUTO_HOLD_MS, so it doesn't flicker. */
    let autoNow = null, autoSince = 0;
    const AUTO_ORDER = ['rev', 'cold', 'ev', 'manual'];
    /* What Auto shows for (the HUD's info bar, setting hudAuto, and the cluster's, clusterAuto): one situation for both. */
    function autoPick() {
        const d = car.data(), real = d && !d.demo ? d : {}, now = Date.now();
        const st = G.isNum(real.rpm) ? revs.stage(real.rpm, revZones(real)) : 'white';
        const pick = st !== 'white' ? 'rev'
            : (G.isNum(real.oil) && real.oil < PANEL.COLD_C.oil) || (G.isNum(real.coolant) && real.coolant < PANEL.COLD_C.coolant) ? 'cold'
            : onBattery(hv, real.rpm) ? 'ev' : 'manual';
        if (autoNow === null || (pick !== autoNow && (AUTO_ORDER.indexOf(pick) < AUTO_ORDER.indexOf(autoNow) || now - autoSince >= AUTO_HOLD_MS))) {
            if (pick !== autoNow) { autoNow = pick; autoSince = now; }
        } else if (pick === autoNow) autoSince = now;
        return autoNow;
    }
    function autoChoices() {
        // all switched off: none, Auto's too
        if (!manualChoices().length) return [];
        const a = autoPick();
        return withAuto(a === 'rev' ? (G.isNum(boost) ? ['rpm', 'boost'] : ['rpm']) : a === 'cold' ? ['oil', 'coolant'] : a === 'ev' ? ['kw', 'ev'] : [],
            manualChoices(), HUD_DATA_MAX);
    }
    /* A warning takes the info bar over for WARN_SHOW_MS when it starts (a low tyre, oil, coolant or gearbox oil too hot),
     * with Auto or the owner's readings; it shows again if it clears and comes back. */
    const warnSeen = {};
    // a slow reading's value held SLOW_MS (none yet: looked at each time)
    const slowHeld = {};
    const slow = (key, fn) => {
        const now = Date.now(), h = slowHeld[key];
        if (h && now - h.at < SLOW_MS && h.v !== null && h.v !== undefined) return h.v;
        const v = fn();
        slowHeld[key] = { at: now, v };
        return v;
    };
    // a range and a speed in miles while the fullscreen map's speed is in mph (setting fullSpeed), else in km
    const miles = () => settings.get('fullSpeed') === 'mph';
    const inUnit = (km) => (G.isNum(km) && miles() ? km / 1.609344 : km);
    // the turbo cooling down after hard driving (turbo_timer.js), from the car's own values each second while shown
    const turbo = new TurboTimer(), turboHeld = { at: 0, v: null };
    const turboItem = () => {
        const d = car.data(), real = d && !d.demo ? d : {}, now = Date.now();
        if (now - turboHeld.at >= TURBO_MS) { turboHeld.at = now; turboHeld.v = turbo.note({ rpm: real.rpm, torque: real.torque, speed: real.speed, boost }, now); }
        const s = turboHeld.v;
        return { kind: 'value', label: t('COOL DOWN'), text: s === null ? '--' : s ? s + ' s' : 'OK' };
    };
    // a HUD slider's value eased toward the car's last one, so it glides between readings
    const easedAt = {};
    const eased = (k, v) => {
        const now = Date.now(), e = easedAt[k];
        if (!G.isNum(v)) { delete easedAt[k]; return v; }
        if (!e || now - e.at > EASE_GAP_MS) { easedAt[k] = { v, at: now }; return v; }
        e.v += (v - e.v) * Math.min(1, (now - e.at) / EASE_MS);
        e.at = now;
        return e.v;
    };
    const nowPlaying = new NowPlaying({ signals: bg.signals, log });
    const songNow = () => { const s = nowPlaying.current(); return s && s.shown && Date.now() - s.at < SONG_SHOW_MS ? s : null; };
    const warningNow = () => {
        const d = car.data(), real = d && !d.demo ? d : {}, now = Date.now(), out = [];
        const low = more.lowTyre(), p = more.tyres(), gb = more.gearbox();
        const on = {
            // "Low tyre pressure: RL: 2.4 BAR", each low wheel (FL FR RL RR) with its pressure
            tyres: low.length ? { label: t('Low tyre pressure'), wheels: low.map((w) => [w, p[w]]), text: low.map((w) => w + ' ' + (G.isNum(p[w]) ? p[w].toFixed(1) : '--')).join(' ') } : null,
            oil: G.isNum(real.oil) && real.oil >= HOT.oil ? { label: t('OIL'), text: Math.round(real.oil) + '°' } : null,
            coolant: G.isNum(real.coolant) && real.coolant >= HOT.coolant ? { label: t('COOLANT'), text: Math.round(real.coolant) + '°' } : null,
            gearbox: G.isNum(gb) && gb >= HOT.gearbox ? { label: t('GEARBOX'), text: Math.round(gb) + '°' } : null,
        };
        Object.keys(on).forEach((k) => {
            if (!on[k]) { delete warnSeen[k]; return; }
            if (warnSeen[k] === undefined) { warnSeen[k] = now; log.info('HUD warning: ' + k + ' ' + on[k].text); }
            if (now - warnSeen[k] < WARN_SHOW_MS) out.push(Object.assign({ kind: 'value', warn: true, centre: true, key: k }, on[k]));
        });
        return out;
    };
    /* The cluster's info bar (cluster_panel.js): the items switched on (the battery's only with eDrive; none of them:
     * no bar), while setting clusterPanel is on and the Waze map shows on the cluster, or on the HUD alone (the bar then
     * alone in BMW's map's place: barAlone). */
    const panelManual = () => orderOf('cluster');
    // Auto (clusterAuto): the cluster's items for the same situation as the HUD's (autoPick) among the ones chosen
    const panelKinds = () => {
        // Auto only among items chosen: all switched off, the bar goes
        if (settings.get('clusterAuto') !== true || !panelManual().length) return panelManual();
        const a = autoPick(), ok = (l) => l.filter((k) => offers(k, hv, settings, kind()));
        const l = a === 'rev' ? ok(G.isNum(boost) ? ['rpm', 'boost'] : ['rpm']) : a === 'cold' ? ok(['oil', 'coolant'])
            : a === 'ev' ? ok(['power', 'soc']) : [];
        return withAuto(l, panelManual(), PANEL_MAX);
    };
    // nothing of ours on the cluster while the car is locked and left: a layer held there keeps the cluster awake
    // the map on the HUD alone, shown there now or BAR_ALONE_HOLD_MS ago (a warning takes the HUD off a moment)
    let hudShownAt = 0;
    const barAlone = () => {
        if (ctl.clusterOn() !== false || ctl.hudOn() !== true || !ctl.renderStatus) return false;
        if (ctl.renderStatus.hud_state === 'showing') hudShownAt = Date.now();
        return Date.now() - hudShownAt < BAR_ALONE_HOLD_MS;
    };
    const panelOn = () => settings.get('clusterPanel') !== false && !more.left() && !mView()
        && ((ctl.clusterOn() === true && !!ctl.renderStatus && ctl.renderStatus.state === 'showing') || barAlone());
    // when each value got too hot (oil, coolant, gearbox): it pulses HOT_PULSE_MS from then
    const hotAt = {};
    const pulseNow = (since, now) => since !== undefined && now - since < HOT_PULSE_MS && Math.floor((now - since) / PULSE_MS) % 2 === 0;
    const panelItems = (kinds) => {
        const d = car.data(), real = d && !d.demo ? d : {}, now = Date.now();
        const val = (label, v, text, cold) => ({ kind: 'value', label, text: G.isNum(v) ? text : '--', cold: G.isNum(v) && !!cold });
        // a temperature: cold (an arrow up while the engine runs: warming up), or too hot (red, pulsing a moment)
        const temp = (key, label, v) => {
            const it = val(label, v, Math.round(v) + '°', v < PANEL.COLD_C[key]);
            if (it.cold && G.isNum(real.rpm) && real.rpm > 0) it.warming = true;
            if (G.isNum(v) && v >= HOT[key]) {
                if (hotAt[key] === undefined) hotAt[key] = now;
                it.hot = true;
                if (pulseNow(hotAt[key], now)) it.pulse = true;
            } else delete hotAt[key];
            return it;
        };
        return (kinds || panelKinds()).map((k) => {
            // in the steps shown (0.1 kW under 10, else 1 kW): the bar is drawn again only when its number changes
            if (k === 'power') { const kw = hv.powerShown(); return { kind: 'power', kw: !G.isNum(kw) ? null : Math.abs(kw) < 10 ? Math.round(kw * 10) / 10 : Math.round(kw), limits: hv.limits() }; }
            if (k === 'soc') { const soc = slow('soc', () => hv.soc()); return val(t('BATTERY'), soc, Math.round(soc) + '%'); }
            if (k === 'oil') return temp('oil', t('OIL'), slow('oil', () => real.oil));
            if (k === 'coolant') return temp('coolant', t('COOLANT'), slow('coolant', () => real.coolant));
            if (k === 'rpm') {
                // a gauge to the scale's top, amber and red where the revs' zones are (revs.js)
                const top = engine.scaleMax(), z = revZones(real), has = G.isNum(real.rpm);
                return { kind: 'gauge', unit: 'rpm', text: has ? String(Math.round(real.rpm / 50) * 50) : '--',
                    frac: has ? Math.round(real.rpm / 50) * 50 / top : null, amberFrom: z.yellow / top, redFrom: z.red / top };
            }
            if (k === 'speed') return val(miles() ? 'MPH' : 'KM/H', real.speed, String(Math.round(inUnit(real.speed))));
            if (k === 'tyres') return { kind: 'tyres', bar: slow('tyres', () => more.tyres()) || {}, low: more.lowTyre() };
            if (k === 'gearbox') return temp('gearbox', t('GEARBOX'), slow('gearbox', () => more.gearbox()));
            if (k === 'fuel') { const r = inUnit(slow('fuel', () => more.range())); return val(t('RANGE'), r, String(Math.round(r))); }
            if (k === 'clock') return { kind: 'value', label: t('TIME'), text: slow('clock', () => more.clock()) };
            if (k === 'drive') return { kind: 'value', label: t('DRIVE'), text: slow('drive', () => more.driveTime()) };
            if (k === 'gear') return gearItem();
            if (k === 'turbo') return turboItem();
            if (k === 'boost') {
                const b = units.boost(G.isNum(boost) && !(d && d.demo) ? boost : NaN);
                const has = G.isNum(b.value), text = !has ? '--' : b.unit === 'bar' ? b.value.toFixed(1) : String(Math.round(b.value));
                return { kind: 'gauge', unit: b.unit, text, frac: has ? Math.max(0, Number(text) / b.max) : null };
            }
            const q = units.torque(G.isNum(real.torque) ? real.torque : NaN);
            return val(q.unit.toUpperCase(), q.value, String(Math.round(q.value)));
        });
    };
    // a warning takes the cluster's info bar over too, as long as the HUD's: a low tyre as its message alone
    const panelWarn = () => {
        const w = settings.get('hudWarn') === false ? [] : warningNow(), tyre = w.find((x) => x.key === 'tyres');
        return tyre ? [{ kind: 'tyrewarn', label: tyre.label, wheels: tyre.wheels }] : w.map((x) => ({ kind: 'value', label: x.label, text: x.text, warn: true, pulse: pulseNow(warnSeen[x.key], Date.now()) }));
    };
    /* The fullscreen map (setting clusterFull, full_map.js): over the cluster's Map view while the map shows on the
     * cluster (FULL_HOLD_MS more), the real speed in place of BMW's on the left and on the right a page of FULL_ITEMS
     * in place of BMW's widget, the BC button going to the next; a low tyre or the gearbox hot shows over the page
     * until the BC button dismisses it. What a page
     * needs is read only while it shows: the album art once a song, the fuel used (fuel_use.js). */
    const full = { map: null, since: 0, page: null, bc: null, bcBase: null, bcAt: 0, fuel: null, art: new CoverArt({ log }), artKey: null, pic: null,
        picN: 0, peak: { kw: 0, nm: 0, kwAt: 0, nmAt: 0 }, top: null, topSaved: null, tick: null, alert: null, dismissed: {} };
    // the ends of the sport display's scales as the car gives them, kW and Nm (0: never sent)
    const sportTop = { kw: 0, nm: 0 };
    // the most this car has shown, read once from the data folder; written again when it grew by a tenth
    const topFile = bg.dataDir ? path.join(bg.dataDir, PEAK_FILE) : null;
    const peakTop = () => {
        if (!full.top) {
            let t = null;
            try { t = topFile ? JSON.parse(fs.readFileSync(topFile, 'utf8')) : null; } catch (e) { t = null; }
            t = t || {};
            sportTop.kw = sportTop.kw || sportEnd(t.carKw); sportTop.nm = sportTop.nm || sportEnd(t.carNm);
            full.top = { kw: G.isNum(t.kw) ? t.kw : 0, nm: G.isNum(t.nm) ? t.nm : 0 };
            full.topSaved = Object.assign({}, full.top);
        }
        return full.top;
    };
    const topSave = () => {
        const t = full.top;
        full.topSaved = { kw: t.kw, nm: t.nm };
        if (topFile) fs.writeFile(topFile, JSON.stringify({ kw: Math.round(t.kw), nm: Math.round(t.nm), carKw: sportTop.kw, carNm: sportTop.nm }), (e) => e && log.warn('power top: ' + e.message));
    };
    const sportNote = (kw, nm) => {
        peakTop();
        if ((!kw || kw === sportTop.kw) && (!nm || nm === sportTop.nm)) return;
        sportTop.kw = kw || sportTop.kw; sportTop.nm = nm || sportTop.nm;
        log.info('sport display: up to ' + sportTop.kw + ' kW, ' + sportTop.nm + ' Nm');
        topSave();
    };
    // the peak's mark: a new most at once, held PEAK_HOLD_MS, then the value again
    const peakNote = (k, v) => {
        if (!G.isNum(v)) return;
        const now = Date.now(), t = peakTop();
        if (v >= full.peak[k] || now - full.peak[k + 'At'] > PEAK_HOLD_MS) { if (v >= full.peak[k]) full.peak[k + 'At'] = now; full.peak[k] = v; }
        if (v > t[k]) {
            t[k] = v;
            if (v > full.topSaved[k] * 1.1) topSave();
        }
    };
    // the pages the BC button goes through, the map alone ('none') always last
    // the M logo on the fullscreen map (setting fullLogo): a route's turn card at the top takes its place
    const mLogoShows = () => mLogo.isLogo(settings.get('fullLogo')) && (['none', 'bottom'].indexOf(ctl.turnCard()) >= 0 || !dest.now(false)) ? settings.get('fullLogo') : null;
    const fullPages = () => FULL_ITEMS.filter(([p, key]) => fullItemOn(settings, key) && (p !== 'fuel' || kind() !== 'bev')).map(([p]) => p).concat(['none']);
    // every page on, once (mark _fullAll), whatever was switched off before
    if (!settings.get('_fullAll')) { FULL_ITEMS.forEach(([, key]) => settings.set(key, true)); settings.set('_fullAll', 1); }
    /* Turn View's or Side view's camera: the fullscreen map stays on, the camera in a window in its middle
     * (full_map.js CAM_HOST); the Waze map leaves the cluster meanwhile, so the fullscreen map is held without it. */
    const fullCam = { tv: null };
    // Side view counted only while the camera unit shows the side asked for, not from the turn signal on
    const camShows = () => !!(fullCam.tv && (fullCam.tv.shows() || (fullCam.tv.sideNow && (!fullCam.tv.cam || fullCam.tv.cam.sideOn()))));
    // the cruise control, the speed limiter and the steering wheel symbol as BMW's cluster shows them (assist_state.js)
    const assist = new AssistState({ signals: bg.signals, log });
    assist.onChange(() => { if (full.map) toFull(); });
    assist.start();
    // a phone call: the fullscreen map gives the cluster back to BMW's own screen, its call card on it, while it rings or dials (call_state.js)
    const call = new CallState({ signals: bg.signals, log });
    call.onChange(() => toFull());
    // the route's arrival time, time and distance left under the speed (dest_info.js), watched while the map shows
    const dest = new DestInfo({ signals: bg.signals, log });
    dest.onChange(() => { if (full.map) toFull(); });
    // (setting fullCalls: the map stays, calls not watched)
    const callsYield = () => settings.get('fullCalls') !== true;
    const fullOn = () => {
        if (settings.get('clusterFull') !== true || more.left() || mView() || (callsYield() && call.busy())) return false;
        if (camShows() && full.map) { full.since = Date.now(); return true; }
        if (ctl.clusterOn() === true && !!ctl.renderStatus && ctl.renderStatus.state === 'showing') { full.since = Date.now(); return true; }
        return !!full.map && Date.now() - full.since < FULL_HOLD_MS;
    };
    // the BC button (on the indicator stalk's end): the cluster's choice of board computer content changes with each press;
    // the first value is where it stands
    const bcWatch = (on) => {
        if (on === !!full.bc) return;
        if (!on) {
            [full.bc, full.stalk].forEach((p) => p && p.then((sub) => sub && sub.shutdown && sub.shutdown()).catch((e) => log.warn('BC button: ' + e.message)));
            full.bc = full.stalk = null;
            return;
        }
        // the BC button: bit 0x40 of the indicator stalk's buttons (Light.IndicatorSteeringColumn), set while it is held
        // (found on the car, 2026-12-01; the cluster's KombiSelection stays invalid there); a press is the bit going off
        // again within BC_LONG_MS (held longer, BMW's cluster resets the trip: no page turned), unless the cluster's own
        // choice already counted it while held
        full.bcHeld = false;
        full.bcDown = 0;
        full.stalk = bg.signals.watch('de.bmw.body.Light', '1', {
            IndicatorSteeringColumn: (v) => {
                const n = v && typeof v === 'object' ? v.operationColumnStalks : null;
                if (typeof n !== 'number' || n === 255) return;
                const held = (n & BC_BIT) !== 0, was = full.bcHeld;
                full.bcHeld = held;
                if (held && !was) full.bcDown = Date.now();
                else if (!held && was) {
                    const now = Date.now(), long = now - full.bcDown >= BC_LONG_MS;
                    if (long) log.info('BC button: held ' + (now - full.bcDown) + ' ms, the trip reset: no page turned');
                    else if (full.bcAt < full.bcDown) bcPress('stalk');
                }
            },
        }, log).catch((e) => { log.warn('BC button: stalk: ' + (e && e.message || e)); return null; });
        // on cars whose cluster reports it: its choice of board computer content, changed with each press
        full.bcBase = null;
        full.bc = bg.signals.watch('de.bmw.infotainment.KombiIF', '1', {
            statusKombiSelection: (v) => {
                if (!v || typeof v !== 'object') return;
                const sig = v.statusActivationInstrumentPackContent + ':' + v.statusActivationInstrumentPackBC, was = full.bcBase;
                full.bcBase = sig;
                if (sig !== was) log.info('BC button: KombiSelection ' + sig);
                if (was === null || sig === was || /^65535:/.test(sig)) return;
                bcPress('cluster');
            },
        }, log).catch((e) => { log.warn('BC button: ' + (e && e.message || e)); return null; });
    };
    /* A press of the BC button: dismisses the alert shown, else the next page. One within BC_MS of the last (both signals
     * for one press) is the same press. */
    function bcPress(from) {
        const now = Date.now();
        if (now - full.bcAt < BC_MS) return;
        full.bcAt = now;
        if (full.alert) { full.dismissed[full.alert.kind] = true; log.info('fullscreen map: BC button (' + from + '), ' + full.alert.kind + ' alert dismissed for this drive'); toFull(); return; }
        const pages = fullPages();
        if (!pages.length) return;
        full.page = pages[(pages.indexOf(full.page) + 1) % pages.length];
        log.info('fullscreen map: BC button (' + from + '), ' + full.page);
        toFull();
    }
    const fuel = new FuelUse({ signals: bg.signals, log, speed: () => { const d = car.data(); return d && !d.demo ? d.speed : null; } });
    /* This drive's average is chosen for a page of the fullscreen map: the drive is counted the whole way. */
    const tripWanted = () => settings.get('clusterFull') === true && settings.get('fullAverage') === 'trip' && kind() !== 'bev' && !more.left()
        && ['fullFuel', 'fullTrip'].some((k) => fullItemOn(settings, k));
    const fuelPage = () => !!full.map && !full.alert && (full.page === 'fuel' || full.page === 'trip');
    const fuelWanted = () => {
        fuel.need({ page: fuelPage(), trip: tripWanted() });
        fuel.tick();
        if (fuelPage()) toFull();
    };
    /* The fuel used now and on average (setting fullAverage: the car's own or this drive's), and its key. */
    const fuelNow = () => {
        const now = fuel.now(), average = fuel.average(settings.get('fullAverage') === 'trip');
        return { fuel: { now, average }, key: [fuelText(now), Math.round(fuelLit(now) * 100), !!(now && now.coast), fuelText(average)] };
    };
    /* The page's values and their key (drawn again only when it changes): in the steps shown. */
    const fullWidget = (page, real) => {
        if (page === 'media') {
            // the centre screen's picture (the radio's station logo too), else CarPlay's album art
            const s = nowPlaying.current(), song = s && (s.title || s.artist) ? s : null;
            const hmi = song ? nowPlaying.picture() : null, cover = song && !hmi ? nowPlaying.cover() : '';
            const key = song ? [hmi ? hmi.key : cover, song.title, song.artist].join('|') : '';
            // the last picture stays until the new one is decoded (no blank square at a song change); none to load: none
            if (key !== full.artKey) {
                full.artKey = key; full.picN++;
                if (!hmi && !cover) full.pic = null;
                const got = (pic) => { if (full.artKey === key && pic !== full.pic) { full.pic = pic; full.picN++; toFull(); } };
                if (hmi) full.art.loadBytes(hmi.bytes, got, key);
                else if (cover) full.art.load(cover, got, key);
            }
            return { data: { media: song && { title: song.title, artist: song.artist, art: full.pic } }, key: [key, full.picN] };
        }
        if (page === 'tyres') {
            const f = units.boost(1), unit = { name: f.unit, fmt: (v) => (f.unit === 'bar' ? (v * f.value).toFixed(1) : String(Math.round(v * f.value))) };
            const bar = more.tyres() || {}, target = more.targets() || {}, low = more.lowTyre(), temp = more.temps() || {};
            const tk = Object.keys(temp).map((w) => (G.isNum(temp[w]) ? Math.round(temp[w]) : '-')).join();
            return { data: { tyres: { bar, target, low, unit, temp } }, key: [bar, target, low, f.unit, tk] };
        }
        if (page === 'power') {
            const p = units.power(G.isNum(full.kw) ? full.kw : NaN), q = units.torque(G.isNum(full.nm) ? full.nm : NaN), pf = units.power(1).value, qf = units.torque(1).value;
            const rpm = G.isNum(real.rpm) ? Math.round(real.rpm / 50) * 50 : null;
            // each scale's top in the units shown; a car that never sent one: M Vitals' maximum power, or SCALE_TOP
            const t = peakTop(), kwTop = scaleTop(sportTop.kw, t.kw, units.maxPower() || SCALE_TOP.power, pf),
                nmTop = scaleTop(sportTop.nm, t.nm, SCALE_TOP.torque, qf);
            const data = { power: p.value, powerUnit: p.unit, powerMax: kwTop, powerPeak: full.peak.kw * pf,
                torque: q.value, torqueUnit: q.unit, torqueMax: nmTop, torquePeak: full.peak.nm * qf, rpm };
            // the bars, the peaks and the values move between draws of the page (full_map.js): only the scales and units draw it again
            return { data: { power: data }, key: [kwTop, nmTop, p.unit, q.unit] };
        }
        if (page === 'fuel') { const { fuel: use, key } = fuelNow(); return { data: { fuel: use }, key }; }
        if (page === 'trip') {
            const { fuel: use, key: fuelKey } = fuelNow(), r = (v) => (G.isNum(v) ? Math.round(v) : null);
            const trip = { fuel: use, oil: real.oil, coolant: real.coolant, gearbox: more.gearbox(), range: more.range(),
                hybrid: hv.installed() && kind() !== 'ice', kind: kind(), evRange: hv.range(), soc: hv.soc(), miles: miles() };
            return { data: { trip }, key: [fuelKey, r(trip.oil), r(trip.coolant), r(trip.gearbox), r(trip.range), trip.hybrid, r(trip.evRange), trip.kind, r(trip.soc),
                trip.miles] };
        }
        return { data: null, key: null };
    };
    /* The alert over the page, only with the Tyre pressure & alerts page on: a low tyre (red when FULL_RED_UNDER under its
     * target or under FULL_RED_BAR), else the gearbox oil at HOT.gearbox; none of a kind once the BC button dismissed one
     * of it, for the rest of the drive (the head unit's run). */
    const fullAlert = () => {
        if (fullPages().indexOf('tyres') < 0) return null;
        const low = more.lowTyre(), p = more.tyres() || {}, tg = more.targets() || {}, gb = more.gearbox();
        let a = null;
        if (low.length) {
            const red = low.some((w) => p[w] < FULL_RED_BAR || (G.isNum(tg[w]) && p[w] <= tg[w] - FULL_RED_UNDER));
            a = { id: 'tyres:' + low.slice().sort().join(','), kind: 'tyres', severity: red ? 'red' : 'amber', title: low.length > 1 ? 'Low tyre pressure' : 'Low tyre pressure ' + low[0],
                detail: red ? 'Stop and check the tyres' : 'Check the tyre pressure' };
        } else if (G.isNum(gb) && gb >= HOT.gearbox) {
            a = { id: 'gearbox', kind: 'gearbox', severity: 'red', title: 'Gearbox hot', hero: Math.round(gb) + '°C', advice: 'Gearbox oil', detail: 'Drive gently to cool it' };
        }
        return a && !full.dismissed[a.kind] ? a : null;
    };
    /* Turn View draws into the host of the map (the fullscreen map's) only while the IterioDev cluster design's slot
     * file says 'turnview' (native/turn-view, SLOT_FILE): written while the fullscreen map is on, unless a design of its
     * own wrote something else there; removed again when it goes. */
    const TV_SLOT = '/dev/shm/iteriodev-clusterdesign/slot';
    function tvSlot(on) {
        if (on === !!full.slot) return;
        try {
            if (on) {
                let had = '';
                try { had = fs.readFileSync(TV_SLOT, 'utf8').trim(); } catch (e) { /* none */ }
                if (had && had !== 'turnview') return;
                try { fs.mkdirSync(path.dirname(TV_SLOT)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
                fs.writeFileSync(TV_SLOT, 'turnview');
            } else fs.unlinkSync(TV_SLOT);
        } catch (e) { log.warn('fullscreen map: Turn View slot: ' + (e && e.message || e)); }
        full.slot = on;
    }
    /* Why the fullscreen map is off, for the log. */
    const fullWhy = () => (settings.get('clusterFull') !== true ? 'setting off' : more.left() ? 'car left' : mView() ? 'M MODE ' + mMode.mode() : callsYield() && call.busy() ? 'a phone call'
        : ctl.clusterOn() !== true ? 'Waze on the cluster ' + (ctl.clusterOn() === null ? 'not known' : 'off')
        : 'Waze ' + (ctl.renderStatus ? ctl.renderStatus.state + (ctl.renderStatus.reason ? ': ' + ctl.renderStatus.reason : '') : 'render tool not connected')
            + ' for ' + FULL_HOLD_MS / 1000 + ' s');
    /* The fullscreen map's speed (setting fullSpeed): km/h or mph; null off or not known. */
    const fullSpeed = () => {
        const d = car.data(), sp = settings.get('fullSpeed');
        return sp === 'off' || !d || d.demo || !G.isNum(d.speed) ? null : sp === 'mph' ? d.speed / 1.609344 : d.speed;
    };
    /* The fullscreen map drawn (or closed); true while it is on. */
    function toFull() {
        const on = fullOn(), pages = on ? fullPages() : [];
        // watched from the first time the map shows until the setting is off, so no press is missed
        // not while the car is locked and left: nothing of the fullscreen map's subscribed while the car can sleep
        bcWatch(on || (!!full.bc && settings.get('clusterFull') === true && !more.left()));
        call.watch(settings.get('clusterFull') === true && callsYield() && !more.left());
        dest.watch(on);
        if (!on) {
            if (full.tick) { clearInterval(full.tick); full.tick = null; }
            tvSlot(false);
            if (full.map) { full.map.close(); full.map = null; full.artKey = null; full.pic = null; log.info('fullscreen map: off (' + fullWhy() + ')'); }
            // asked for and not on: why, for the log, once each reason
            const why = settings.get('clusterFull') === true ? fullWhy() : '';
            if (why !== full.why) { full.why = why; if (why) log.info('fullscreen map: waits (' + why + ')'); }
            return false;
        }
        full.why = '';
        if (!full.map) { full.map = new FullMap({ log, onShown: () => toPanel(), onProblem: () => changed() }); full.map.cr.on('quarantine', onQuarantine('the fullscreen map')); ctl.mapFeatures(MAP_FEATURES); log.info('fullscreen map: on'); }
        tvSlot(true);
        if (pages.indexOf(full.page) < 0) full.page = pages[0] || null;
        const d = car.data(), real = d && !d.demo ? d : {};
        full.alert = fullAlert();
        // the power as the HUD's (powerKw), the car's crankshaft torque; the most this drive
        full.kw = powerKw(real);
        full.nm = G.isNum(real.torque) ? Math.max(0, real.torque) : null;
        if (full.page === 'power') { peakNote('kw', full.kw); peakNote('nm', full.nm); }
        const wd = fullWidget(full.alert ? 'tyres' : full.page, real);
        // the song's timeline moves on its own: drawn again each second while the media page shows a song playing
        const song = full.page === 'media' && !full.alert ? nowPlaying.progress() : null;
        if (song && nowPlaying.playing && !full.tick) full.tick = setInterval(toFull, 1000);
        else if (!(song && nowPlaying.playing) && full.tick) { clearInterval(full.tick); full.tick = null; }
        // the oil and coolant bottom left (setting fullCorner); a hybrid's battery charge bottom right (no gear: any layer
        // by BMW's D leaves a black box, full_map.js)
        const corner = settings.get('fullCorner') !== false && kind() !== 'bev';
        // the speed on the left (setting fullSpeed): km/h, mph, or none
        const sp = settings.get('fullSpeed'), mph = sp === 'mph', speedOn = sp !== 'off';
        full.map.update(Object.assign({ speed: fullSpeed(), unit: !speedOn ? null : mph ? 'mph' : 'km/h', oil: corner ? real.oil : null, coolant: corner ? real.coolant : null,
            hideLogo: ctl.hideGuidance() === true, mLogo: mLogoShows(), checkControl: more.checkControl(),
            soc: hv.installed() && kind() !== 'ice' && G.isNum(hv.soc()) ? hv.soc() : null, page: full.page, pages, alert: full.alert, widget: wd.data,
            widgetKey: JSON.stringify(wd.key), song, cam: camShows(), assist: assist.state(), dest: speedOn ? dest.now(mph) : null, // the developer grid (Settings, Developer options)
            grid: settings.get('fullGrid') === true, setup: mSetupOn() ? mSetup : null },
            // its cut-outs, its edge moved (Developer options, Map edge), an M car's look
            shapeOf(settings), sketchShown(settings)));
        return true;
    }
    // the gear in the HUD's readings the first time an M car's look is on, where there is room for it
    const mGear = () => {
        if (!mLook() || settings.get('_mGear')) return;
        settings.set('_mGear', 1);
        if (settings.get('hudGear') !== false && orderOf('hud').length < MOST.hud && orderOf('hud').indexOf('gear') < 0) place('hud', -1, 'gear');
    };
    PANEL.setM(mLook());
    settings.onChange(() => { PANEL.setM(mLook()); mGear(); });
    const toPanel = () => {
        toFull();
        if (!panelOn()) return hud.panel(null);
        const w = panelWarn(), items = w.length ? w : panelItems();
        // in its small place until the fullscreen map is on screen: a layer of it on the panel would take BMW's widgets off early
        return hud.panel(items.length ? items : null, !!full.map && full.map.shown, barAlone(), more.checkControl());
    };
    // the battery unit is read only while its power, charge or range is shown; eDrive is told which (hv_data.js WANTED)
    const hvWanted = () => {
        const hudShows = settings.get('hudOn') !== false && hudOk() ? dataChoices() : [], kinds = settings.get('clusterPanel') !== false ? panelKinds() : [];
        const power = hudShows.some((c) => c === 'ev' || c === 'power') || kinds.indexOf('power') >= 0, soc = hudShows.indexOf('soc') >= 0 || kinds.indexOf('soc') >= 0;
        hv.want({ power, soc });
        if (power || soc) hv.start(); else hv.stop();
    };
    // the HUD map darker at night (the car's light sensor), with setting hudNight; the info bar, the turn signals and the
    // gear stay as bright as BMW's own speed
    let night = false;
    const dimNow = () => ctl.nightDim(night && settings.get('hudNight') !== false);
    bg.signals.watch('de.bmw.infotainment.vehicle.Vehicle', '1', {
        statusDayNightChangeOver: (v) => {
            const x = v && typeof v === 'object' ? v.dayNightChangeOver : v, c = typeof x === 'string' ? DAY_NIGHT[x] : x;
            if (c === 1 || c === 2) { if (night !== (c === 2)) log.info('HUD: ' + (c === 2 ? 'night' : 'day')); night = c === 2; dimNow(); }
        },
    }, log).catch((e) => log.warn('day / night: ' + e.message));
    const mapNow = () => mapRect(ctl.hudWidth() || 0, ctl.hudOffset() || [0, 0]);
    const revZones = (real) => revs.zones(engine.redline(), engine.value('coldLimit', { diesel: 3000, petrol: 4500 }), real.oil);
    // the engine speed's stage (revs.js): the HUD's engine speed slider red from the shift point, flashing near the redline
    const revStage = () => { const d = car.data(); return d && !d.demo && G.isNum(d.rpm) ? revs.stage(d.rpm, revZones(d)) : 'white'; };
    // the gear on the HUD and the info bar: the car's own, never demo data
    const gearNow = () => { const d = car.data(); return d && !d.demo ? gearText(Object.assign({}, d, { program, mCar: mLook() })) : null; };
    // among the readings; an M car's with its Drivelogic bars (m_gear.js), none lit while the stage is not known
    const gearItem = () => Object.assign({ kind: 'value', label: t('GEAR'), text: gearNow() || '--' }, mLook() ? { stage: drivelogic.stage || 0 } : {});
    /* The data under the map (hud_overlay.js drawData), the car's own only; preview: every chosen one, '--' for
     * a value not known; list: these instead of the chosen. */
    const dataNow = (preview, list) => {
        const warn = preview || settings.get('hudWarn') === false ? [] : warningNow();
        // a low tyre's message alone (it takes the row), else the warnings side by side
        if (warn.length) { const tyre = warn.find((w) => w.key === 'tyres'); return tyre ? [tyre] : warn.slice(0, HUD_DATA_MAX); }
        // a song that just started: its title over its artist, alone and centred, for SONG_SHOW_MS (setting hudSong)
        const song = !preview && settings.get('hudSong') === true ? songNow() : null;
        if (song) return [{ kind: 'value', label: song.artist, text: song.title || song.artist, centre: true }];
        const d = car.data(), real = d && !d.demo ? d : {}, out = [];
        // cold: blue under PANEL.COLD_C, as the cluster's info bar (oil, coolant, gearbox oil)
        const value = (label, v, unit, cold) => { if (G.isNum(v) || preview) out.push({ kind: 'value', label, text: G.isNum(v) ? Math.round(v) + unit : '--', cold: !!cold && G.isNum(v) && v < PANEL.COLD_C[cold] }); };
        // a slider's place in 1 % steps of its range: drawn again only when it moves that far
        const slider = (v, min, max, text, green, color) => { if (G.isNum(v) || preview) out.push({ kind: 'slider', value: G.isNum(v) ? min + Math.round((v - min) / (max - min) * 100) / 100 * (max - min) : null, min, max, text, green, color }); };
        (list || dataChoices()).forEach((c) => {
            if (c === 'kw') {
                // eased between eDrive's readings; blue out, green recuperating, amber from 60 kW (as the cluster's bar): zero a
                // quarter along, each side up to the battery's limit
                const kw = hv.powerShown(), lim = hv.limits() || {}, out = lim.out || PANEL.MAX_OUT, inn = lim.in || PANEL.MAX_IN;
                slider(G.isNum(kw) ? (kw >= 0 ? 3 * Math.min(1, kw / out) : -Math.min(1, -kw / inn)) : null, -1, 3, G.isNum(kw) ? Math.round(Math.abs(kw)) : '', G.isNum(kw) && kw < 0,
                    !G.isNum(kw) ? null : kw < 0 ? PANEL.GREEN : kw >= PANEL.AMBER_KW ? PANEL.AMBER : PANEL.BLUE);
            } else if (c === 'ev') {
                value(t('EV'), inUnit(slow('ev', () => hv.range())), miles() ? ' mi' : ' km');
            } else if (c === 'soc') {
                value('SOC', slow('soc', () => hv.soc()), '%');
            } else if (c === 'boost') {
                const b = units.boost(G.isNum(boost) && !(d && d.demo) ? boost : NaN);
                slider(eased('boost', b.value), 0, b.max, G.isNum(b.value) ? (b.unit === 'bar' ? b.value.toFixed(1) : Math.round(b.value)) + ' ' + b.unit : '');
            } else if (c === 'power') {
                const kw = powerKw(real), p = units.power(G.isNum(kw) ? kw : NaN);
                value(t('POWER'), p.value, ' ' + p.unit);
            } else if (c === 'torque') {
                const q = units.torque(G.isNum(real.torque) ? real.torque : NaN);
                value(t('TORQUE'), q.value, ' ' + q.unit);
            } else if (c === 'rpm') {
                // white, yellow, red from the shift point; the red lower while the oil is cold (revs.js)
                slider(eased('rpm', real.rpm), 0, engine.scaleMax(), G.isNum(real.rpm) ? Math.round(real.rpm / 10) * 10 : '', false,
                    G.isNum(real.rpm) ? revs.colour(revs.stage(real.rpm, revZones(real)), revs.flashOn(Date.now())) : null);
            } else if (c === 'oil') {
                value(t('OIL'), slow('oil', () => real.oil), '°', 'oil');
            } else if (c === 'coolant') {
                value(t('COOLANT'), slow('coolant', () => real.coolant), '°', 'coolant');
            } else if (c === 'tyres') {
                // the lowest tyre, red while one is low
                const p = slow('tyres', () => more.tyres()), lows = p ? Object.keys(p).map((w) => p[w]).filter(G.isNum) : [];
                if (lows.length || preview) out.push({ kind: 'value', label: t('TYRES'), text: lows.length ? Math.min.apply(null, lows).toFixed(1) + ' bar' : '--', warn: more.lowTyre().length > 0 });
            } else if (c === 'gearbox') {
                value(t('GEARBOX'), slow('gearbox', () => more.gearbox()), '°', 'gearbox');
            } else if (c === 'fuel') {
                value(t('RANGE'), inUnit(slow('fuel', () => more.range())), miles() ? ' mi' : ' km');
            } else if (c === 'clock') {
                out.push({ kind: 'value', label: t('TIME'), text: slow('clock', () => more.clock()) });
            } else if (c === 'drive') {
                out.push({ kind: 'value', label: t('DRIVE'), text: slow('drive', () => more.driveTime()) });
            } else if (c === 'gear') {
                out.push(gearItem());
            } else if (c === 'turbo') {
                out.push(turboItem());
            }
        });
        return out;
    };
    // the car's own speed (a mileage blocker leaves it alone), with the setting realSpeed
    const speedNow = () => { const d = car.data(); return settings.get('realSpeed') && d && !d.demo && G.isNum(d.speed) ? Math.round(inUnit(d.speed)) : null; };
    // the gear under BMW's speed; an M car has BMW's own there: among the readings instead
    const hudGearBox = () => settings.get('hudGear') !== false && !mLook();
    // Displays on HUD off: nothing of ours on the HUD, which the renderer then gives back to BMW's own layout
    const toHud = () => (settings.get('hudOn') === false || !hudOk() || given() || more.left() ? hud.update({ turn: {}, gear: null, map: mapNow(), showTurn: false, showGear: false,
        data: [], speed: null }) : hud.update({
        turn: turns.state(), gear: gearNow(), map: mapNow(),
        showTurn: !!settings.get('hudTurn'), showGear: hudGearBox(), data: dataNow(false), speed: speedNow(),
    }));
    // the HUD is drawn on its HUD_MS tick below, not at every sample (the car sends engine speed and speed tens of
    // times a second: a layer drawn at each was most of this app's processor time)
    // the app's screen told of the car's samples apart (onSample): only its Display page shows them
    const sampleListeners = [];
    car.onSample(() => sampleListeners.forEach((fn) => fn()));
    // a flash, and a warning's end, need the HUD drawn again between the car's samples
    let warnShown = false;
    setInterval(() => {
        const warn = Object.keys(warnSeen).some((k) => Date.now() - warnSeen[k] < WARN_SHOW_MS);
        // (once more when it ends: the owner's items back; a condition that lasts longer than its warning draws nothing)
        if (revStage() === 'flash' || warn || warnShown) toHud();
        if (warn || warnShown) toPanel();
        warnShown = warn;
    }, revs.FLASH_MS);
    // a song's name shown, and gone again SONG_SHOW_MS later
    nowPlaying.on('song', (s) => { s.shown = true; toHud(); if (full.map) toFull(); setTimeout(toHud, SONG_SHOW_MS + 50); });
    nowPlaying.start().catch((e) => log.warn('song: ' + e.message));
    hv.on('change', () => { toHud(); changed(); });
    more.on('change', () => { toHud(); toPanel(); changed(); });
    const gearWanted = () => more.wantGearbox((settings.get('hudOn') !== false && hudOk() && dataChoices().indexOf('gearbox') >= 0) ||
        (settings.get('clusterPanel') !== false && panelKinds().indexOf('gearbox') >= 0) || (!!full.map && full.page === 'trip'));
    gearWanted();
    settings.onChange(gearWanted);
    // the turn card over the fullscreen map too, where the cluster's Turn card row puts it (Off: none); Bottom under the
    // info bar (waze-on-cluster 0.16.10)
    const hostCard = () => ctl.hostCard(settings.get('clusterFull') === true, PANEL_BAR.bottom + 8);
    ctl.on('change', () => { hostCard(); toHud(); toPanel(); changed(); });
    settings.onChange(hostCard);
    // Turn View (IterioDev's, native/turn-view): its tool's switch and calibration, the front camera asked of the camera
    // unit (BMW's SDK on the car; none in a preview), the Waze map out of the cluster while it is on
    // BMW's SDK as the deploy tool makes it for this package: require('oap-sdk')'s someipBuilders (no inner paths)
    let sdk = null;
    try { sdk = require('oap-sdk').someipBuilders || null; } catch (e) { /* a preview: no camera request */ }
    if (!sdk) log.warn('turn view: no SOME/IP builders: the front camera is not asked for');
    // (memoFile: the camera path that gave the front view, ICAM2Proxy or XView3D, kept over starts: IterioDev 1.7.3)
    const tvLog = (...a) => log.info('turn view: ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    const tv = new TurnView({ log, ctl, hudOk, store: settings, camreq: sdk ? turnviewCamreq.create({ someipBuilders: sdk, log: tvLog, memoFile: bg.dataDir ? path.join(bg.dataDir, 'camreq.json') : null }) : null }).start();
    // the front or a side camera asked of the camera unit given back before the app exits (else BMW's own camera
    // views can find the unit still in our view: "Camera failure")
    mgu.onShutdown(() => tv.close());
    tv.on('change', changed);
    ctl.on('change', () => tv.mapChanged());
    logs.on('change', changed);
    profiles.on('change', changed);
    // Turn View shows while a turn signal is on (or the turn is near): the tool is told
    let sideTimer = null;
    function sideNow() {
        const st = turns.state(), on = settings.get('sideView') === true && !tv.enabled();
        // the camera's stream received only while a turn signal is on or a side shows (listening costs the copy
        // ~17 % CPU while nothing shows)
        ctl.sideListen(on && (!!(st.left || st.right) || !!tv.sideNow));
        const s = on && st.left && !st.right ? 'left' : on && st.right && !st.left ? 'right' : null;
        // the camera copy shown only while the ECU shows the side asked for (no mosaic or front view in between)
        const shown = () => !!tv.sideNow && (!tv.cam || tv.cam.sideOn());
        if (s || !on) { clearTimeout(sideTimer); sideTimer = null; tv.side(s); ctl.showSide(shown()); toFull(); return; }
        ctl.showSide(shown());
        toFull();
        if (tv.sideNow && !sideTimer) sideTimer = setTimeout(() => { sideTimer = null; tv.side(null); ctl.showSide(false); sideNow(); toFull(); }, SIDE_HOLD_MS);
    }
    turns.on('change', () => { toHud(); const st = turns.state(); if (typeof tv !== 'undefined' && tv) { tv.signal(!!(st.left || st.right)); sideNow(); } changed(); });
    tv.on('change', sideNow);
    // Side view where the camera unit gives no side camera (a car with a rear camera alone): each ask brings BMW's
    // camera pop-up over the cluster, so Side view is turned off at the first refusal, its row saying why
    tv.on('change', () => {
        const c = tv.camStatus();
        if (settings.get('sideView') !== true || c.state !== 'refused' || !/^no (left|right) camera given/.test(c.text || '')) return;
        log.warn('side view: ' + c.text + ': turned off');
        settings.set('sideViewNone', true);
        settings.set('sideView', false);
    });
    fullCam.tv = tv;
    tv.on('change', () => toFull());
    settings.onChange(() => { hvWanted(); claims(); toHud(); toPanel(); dimNow(); sideNow(); changed(); });
    // its copy off the camera's stream from the start (sideNow listens while a turn signal is on)
    ctl.sideListen(false);
    // boost, torque, the temperatures and the programme come without a sample of their own: the HUD looks again every
    // HUD_MS (its bars move with the car), the cluster's info bar, numbers only, every PANEL_MS; a layer is drawn and
    // sent only when what it shows changed
    // fast: a reading that moves with the car, the gear or the speed shown (FAST, SLOW_TICK_MS)
    let hudAt = 0, panelAt = 0;
    const hudFast = () => hudGearBox() || !!settings.get('realSpeed') || revStage() === 'flash' ||
        dataChoices().some((c) => FAST.indexOf(c) >= 0);
    setInterval(() => {
        if (full.map) full.map.speed(fullSpeed());
        if (settings.get('hudOn') === false || !hudOk() || given()) return;
        const now = Date.now();
        if (now - hudAt < SLOW_TICK_MS - HUD_MS / 2 && !hudFast()) return;
        hudAt = now;
        toHud();
    }, HUD_MS);
    setInterval(() => {
        const now = Date.now();
        if (now - panelAt < SLOW_TICK_MS - PANEL_MS / 2 && !full.map && !(panelOn() && panelKinds().some((k) => FAST.indexOf(k) >= 0))) return;
        panelAt = now;
        toPanel();
    }, PANEL_MS);
    // Power & torque on the fullscreen map: its bars follow the car every POWER_MS (each a layer moved, nothing drawn)
    setInterval(() => { if (full.map && full.page === 'power' && !full.alert) toFull(); }, POWER_MS);
    // the fuel used now: looked at every FUEL_MS, after the car's values that wait to be read, drawn when it changed
    let fuelKey = '';
    setInterval(() => {
        if (fuelPage()) setImmediate(() => { const key = JSON.stringify(fuelNow().key); if (key !== fuelKey) { fuelKey = key; toFull(); } });
    }, FUEL_MS);
    const claims = () => {
        HudClaim.standing('robertn_waze_cluster', settings.get('hudOn') !== false && hudOk());
        const now = hudOk() ? HudClaim.others('robertn_waze_cluster') : [];
        if (now.join() === givenTo.join()) return;
        log.info(now.length ? 'HUD: given to ' + now.join(', ') + ' while it holds it' : 'HUD: ours again');
        givenTo = now;
        ctl.yieldHud(given());
        toHud(); changed();
    };
    setInterval(claims, 1000);
    // what is shown changes without a setting too (eDrive seen, the auto items, the HUD there): looked at again each second
    /* The car's signals read now (kit/car.js need): only what the HUD, the cluster's info bar, the fullscreen map's
     * page, the green light or the app's own screen shows; the car stops sending the rest. */
    const carWanted = () => {
        const hudOn = settings.get('hudOn') !== false && hudOk() && !given() && !more.left();
        const hudData = hudOn ? dataChoices() : [], panel = panelOn() ? panelKinds() : [], shown = hudData.concat(panel);
        const has = (...ks) => ks.some((k) => shown.indexOf(k) >= 0);
        const auto = (hudOn && settings.get('hudAuto') === true && hudData.length > 0) || (panel.length > 0 && settings.get('clusterAuto') === true);
        const warn = (hudOn || panel.length > 0) && settings.get('hudWarn') !== false;
        const gear = (hudOn && hudGearBox()) || has('gear');
        // the fullscreen map's page on screen now (an alert over it: none), and its speed unless set Off
        const fullPage = (p) => !!full.map && !full.alert && full.page === p;
        const fullSpeed = !!full.map && settings.get('fullSpeed') !== 'off';
        // the gear worked out from engine speed and speed only on a car that has not sent its own (kit/car.js GearGuess)
        const guess = gear && car.data().gearGuessed === true;
        const power = has('power') || fullPage('power');
        const want = {
            rpm: screenShown || has('rpm', 'turbo') || power || guess || auto,
            temps: screenShown || has('oil', 'coolant') || warn || auto || (!!full.map && settings.get('fullCorner') !== false) || fullPage('trip'),
            torque: screenShown || has('torque', 'turbo') || power,
            speed: screenShown || mapsShown || hudFound.asking() || has('speed', 'turbo') || guess || fullSpeed || fullPage('trip') || fullPage('fuel') || tripWanted() || (hudOn && !!settings.get('realSpeed')) ||
                settings.get('greenLightHud') !== false || settings.get('greenLightCluster') !== false,
            gear: screenShown || mapsShown || gear,
            statusSwitchDriveDynamicSport2: screenShown || has('boost', 'turbo') || auto,
            statusVehicleDynamicEngine: screenShown || power,
            statusVehicleDynamicEngineMaxValue: power,
            dataDisplayGearbox: screenShown || gear,
            controlDisplayMSystems: mModeWanted(),
            // sent only when a setup is put on: watched from the car's start while the gear is among the readings chosen
            statusMDriveTwo: mLook() && !more.left() && ['hud', 'cluster'].some((w) => orderOf(w).indexOf('gear') >= 0),
            statusVehiclePartType: true,
        };
        car.need(Object.keys(want).filter((k) => want[k]));
        if (!want.statusSwitchDriveDynamicSport2) boost = null;
        if (!want.statusVehicleDynamicEngine) sportPct = null;
    };
    hvWanted();
    carWanted();
    setInterval(() => { hvWanted(); gearWanted(); carWanted(); fuelWanted(); mMode.tick(mModeWanted()); }, 1000);
    // the car in use again: a running eDrive is asked for the charge again, as after a start
    more.on('inUse', () => hv.probe());

    // the HMI's display language, at the start and on each change
    const language = (v) => {
        if (!i18n.setHmiLanguage(v)) return;
        if (DRAWN_ENGLISH.indexOf(i18n.language()) >= 0) {
            log.info('display language ' + v + ': drawn in English');
            i18n.setHmiLanguage(null);
        } else {
            log.info('display language ' + v + ': ' + i18n.language());
        }
        useFonts(i18n.language());
        translateSettings(settings);
        changed();
    };
    translateSettings(settings);
    useFonts(i18n.language());
    try {
        const { someipBuilders } = require('oap-sdk');
        let proxy;
        someipBuilders.buildTypedProxy(HMI_CONTEXT[0], HMI_CONTEXT[1])
            .then((p) => { proxy = p; return proxy.init(); })
            .then(() => proxy.waitUntilAvailable())
            .then(() => proxy.currentDisplayLanguage.subscribe(language))
            .then(() => proxy.currentDisplayLanguage.getValue())
            .then(language)
            .catch((e) => log.warn('display language unavailable: ' + (e && e.message)));
    } catch (e) { log.warn('display language unavailable: ' + e.message); }

    // what the Display page does not show: in the log when it changes
    let said = {};
    const say = (key, text) => { if (text && said[key] !== text) { said[key] = text; log.info(text); } };
    const sayStates = () => {
        say('hud', 'HUD overlay: ' + HUD_STATES[hud.state()]);
        say('cp-conflict', ctl.conflictDetail(false) && 'CarPlay patch: ' + ctl.conflictDetail(false));
        say('aa-conflict', ctl.conflictDetail(true) && 'Android Auto patch: ' + ctl.conflictDetail(true));
        const d = car.data();
        say('gear', d && d.demo ? 'demo: no gear from the car' : gearNow() ? 'gear from the car' : 'no gear from the car yet');
    };
    setInterval(sayStates, 2000);
    turns.start();
    // the light the car waits at: red while it stands, green with "GO" and the gong; on the cluster, and on the HUD while
    // ours is shown there
    // the camera's lights checked against the downloaded map (the Road page's squares), its codes learned on the car
    // one set of map squares in memory for the green light's check and the Road page
    const mapStore = new Store(bg.dataDir || null);
    const lightMap = new LightMap({ signals: bg.signals, log, store: mapStore });
    const greenCodes = () => { const c = settings.get('greenLightCodes'); return c === 'a' || c === 'b' ? c : 'auto'; };
    const green = new GreenLight({ signals: bg.signals, log, speed: () => { const d = car.data(); return d && !d.demo ? d.speed : null; },
        codes: greenCodes, map: lightMap,
        learned: { get: () => { try { return JSON.parse(settings.get('greenLightLearned') || 'null'); } catch (e) { return null; } },
            set: (v) => settings.set('greenLightLearned', JSON.stringify(v)) } });
    green.on('show', (s) => {
        hud.go(s, settings.get('greenLightHud') !== false && hudOk() && settings.get('hudOn') !== false && !given(),
            settings.get('greenLightCluster') !== false);
    });
    // the green light, and the downloaded map's check of it, run only while it is switched on for the HUD or the cluster
    let greenOn = false;
    const greenWanted = () => {
        const want = settings.get('greenLightHud') !== false || settings.get('greenLightCluster') !== false;
        if (want === greenOn) return;
        greenOn = want;
        if (want) { lightMap.start(); green.start().catch((e) => log.warn('green light: ' + e.message)); } else { green.stop(); lightMap.stop(); }
    };
    greenWanted();
    settings.onChange(greenWanted);

    ctl.open();
    profiles.start();
    toHud();
    // a map set to show on a HUD this car does not have goes to the cluster (once the render and patchd answer)
    const toCluster = () => {
        if (hudOk() || ['hud', 'both'].indexOf(ctl.shownOn()) < 0 || !ctl.canChooseShownOn()) return;
        log.info('no HUD: the map shows on the cluster');
        ctl.showOn('cluster');
    };
    ctl.on('change', toCluster);
    settings.onChange((key) => { if (key === 'hudInstalled') toCluster(); });
    hudChanged = () => { translateSettings(settings); toCluster(); toHud(); changed(); };
    hudFound.start();
    log.info('Cluster functions ' + bg.spec.version + ' started (' + (bg.app && bg.app.startReason) + ')');
    // the Road page's map squares, kept in the data folder, fetched while it is open (setting roadMap)
    const road = new RoadPage({ signals: bg.signals, log, dataDir: bg.dataDir, store: mapStore, mapOnline: () => settings.get('roadMap') !== false, lamps: () => green.lamps(),
        busy: () => !!full.map });
    return { cpu, tv, ctl, logs, turns, hud, hv, profiles, parts, blocked, fullProblem: () => (full.map ? full.map.problem() : null), car, lines, log, mapNow, gearNow, dataNow, dataChoices, hudOk, green, greenCodes, panelKinds, panelItems, road, orderOf, place, hasData, READINGS, MOST, onChange: (fn) => listeners.push(fn), onSample: (fn) => sampleListeners.push(fn),
        restartCluster, screen: (name) => {
            const disp = name === 'Display', maps = name === 'Maps';
            if (screenShown !== disp || mapsShown !== maps) { screenShown = disp; mapsShown = maps; carWanted(); }
        } };
}

mgu.run({
    background,

    async start(ctx) {
        const { ui, settings } = ctx;
        const b = ctx.background || await background(ctx);
        const { tv, logs, turns, profiles, log, hudOk, road } = b;
        let page = 0, version = 0, drawn = -1, blink = true;
        // the kit's header and Settings tab in the display language too
        const changed = () => {
            version++;
            ctx.display.settingsLabel = t('Settings');
            if (ctx.display.screen) ctx.display.screen.title = t('Cluster functions');
        };
        b.onChange(changed);
        // a car sample: drawn again only on the Display page, at most every SAMPLE_DRAW_MS (the 1 s tick below the rest)
        let sampleAt = 0;
        b.onSample(() => {
            const now = Date.now();
            if (now - sampleAt < SAMPLE_DRAW_MS || PAGES[page] !== 'Display') return;
            sampleAt = now;
            changed();
        });
        // the turn signals' blink; the Display page's pictures move with it
        // (drawn again only while a signal is on: the pictures are steady otherwise)
        setInterval(() => {
            blink = !blink;
            const st = turns.state();
            if (st.test || ((st.left || st.right) && pagesNow()[page] === 'Display')) changed();
        }, 400);
        setInterval(changed, 1000);
        // a save of the logs under way fills its button, four steps a second (nothing is drawn for it otherwise)
        setInterval(() => { if (logsOpen && shown && logs2.moving()) changed(); }, SAVE_STEP_MS);
        changed();

        /* ---- the pages ---- */
        const pagesNow = () => (settings.get('fullEditor') === true ? PAGES.slice(0, -1).concat('Map editor', PAGES[PAGES.length - 1]) : PAGES);
        /* The app's own look (look.js) and its pages; their words are main.js's lists. */
        const L = look();
        const small = (cv, th, s, x, y, w, color, size) => { if (s) L.words(cv, s, x, y, size, w, color || th.text, null, 15); };
        L.onArmed(changed);
        const display = displayPage({ ctx, b, look: L, changed, blink: () => blink, words: { SWITCH_NOTE, READING_NOTE, SPEED_CHOICES, SPEED_WORDS, CARD_CHOICES, CARD_WORDS, COLOUR_CHOICES, COLOUR_WORDS,
            HUD_ITEMS, FULL_ITEMS, EXPLAIN, gearText, fullItemOn } });
        const maps = mapsPage({ b, look: L, place: () => { display.open('hud', 'place'); L.lead('dock-place'); page = pagesNow().indexOf('Display'); changed(); } });
        const logs2 = logPage({ b, look: L, changed, version: t('Cluster functions') + ' ' + ctx.spec.version });
        // a finger dragged on the Display page's readings scrolls them; the controller goes through them
        if (ctx.onScroll) ctx.onScroll((dy, at) => (pagesNow()[page] === 'Display' ? display.scroll(dy, at) : false));
        if (ctx.onFocusTarget) ctx.onFocusTarget((key) => { if (key !== L.on) { L.on = key; changed(); } display.focus(pagesNow()[page] === 'Display' ? key : null); });

        const editor = new MapEditor({ settings, changed, look: L, log: ctx.log });
        /* Turn View (IterioDev's): on / off and what the tool says on the left, its calibration on the right. Words in
         * English in every language. */
        const TV_CAMERA = { decoding: ['Front camera', 'ok'], waiting: ['Waiting for the camera', ''], idle: ['Waiting for Map view', ''],
            stalled: ['Camera busy', 'warn'], refused: ['Cluster video full', 'crit'], off: ['Off', ''], restarting: ['Camera tool restarting', 'warn'],
            missing: ['Camera tool missing', 'crit'] };
        const TV_ROUTE = { none: 'No route', active: 'Active', recalculating: 'Recalculating' };
        function drawTurnView(cv, th) {
            const st = tv.state, s = st && st.status, on = tv.enabled();
            const col = (k) => (k === 'ok' ? th.ok || th.text : k === 'warn' ? th.warn : k === 'crit' ? th.crit || th.warn : th.text);
            L.enter('turn-view');
            const note = (s, x, y, w, color) => L.words(cv, s, x, y, 21, w, color || K.DIM, null, 14);
            // the switch by the name; when it shows in Map view
            L.title(cv, th, 24, 40, 900, 52, 'Turn View', { on, key: 'tv-on', off: !st, run: () => tv.enable(!on) });
            L.sides(cv, th, 24, 98, 900, 52, [['near', 'Near a turn'], ['always', 'Always']], tv.show(), (v) => { if (st) tv.setShow(v); }, 'tv-show');
            if (!st) {
                L.wrap(cv, 'The Turn View tool is not running: install Turn View in the Store (Head-unit tools), then restart the head unit.', 26, 860)
                    .forEach((l, i) => small(cv, th, l, 38, 204 + i * 34, 870, th.warn, 26));
            } else {
                const cam = s && s.state === 'off' && !on ? ['Off', ''] : (s && TV_CAMERA[s.camera]) || [(s && s.camera) || '--', ''];
                const nav = s && s.nav === 'no navigation data' ? ['No guidance: is navigation on?', 'warn'] : [(s && TV_ROUTE[s.route]) || (s && s.route) || '--', s && s.route === 'active' ? 'ok' : ''];
                const m = s && s.maneuver;
                const cs = tv.camStatus();
                [['Camera', cam], ['Route', nav], ['Navigation from', [(s && s.provider) || '--', '']],
                    ['Next turn', [m ? m.text + ' · ' + m.kind + (m.exit ? ' · exit ' + m.exit : '') : s && s.route === 'active' ? 'None ahead' : '--', '']],
                    ['Camera request', [cs.text.charAt(0).toUpperCase() + cs.text.slice(1), cs.state === 'on' ? 'ok' : cs.state === 'refused' || cs.state === 'rearonly' ? 'crit' : '']],
                ].forEach(([k, v], i) => L.come(cv, i, (dy) => {
                    const y = 160 + i * 50 + dy;
                    small(cv, th, k, 38, y + 33, 250, K.DIM, 24);
                    small(cv, th, v[0], 300, y + 33, 610, col(v[1]), 26);
                    K.hair(cv, 38, y + 48, 880, 0.17);
                }));
                note('Stays as you left it at the next start. Instrument cluster > Central display area: Map view.', 38, 440, 880);
                note(on ? (hudOk() ? 'While it is on, the Waze map is on the HUD only.' : 'While it is on, the Waze map is off.')
                    : (hudOk() ? 'Switched on, it moves the Waze map to the HUD; off, the map comes back.' : 'Switched on, it turns the Waze map off; off, the map comes back.'), 38, 468, 880);
            }
            note('Turn View by IterioDev', 38, 500, 400);

            L.title(cv, th, 964, 40, 600, 52, 'Calibrate');
            if (!tv.calibrating) {
                L.wrap(cv, 'Marks at 5, 10 and 20 m show on the camera: move them onto the road.', 24, 580).forEach((l, i) => small(cv, th, l, 978, 130 + i * 32, 590, K.SOFT, 24));
                L.button(cv, th, 978, 200, 300, 64, 'Calibrate', () => { L.lead('tv-h-'); tv.calib(true); }, { red: true, key: 'tv-calib', busy: !st });
                return;
            }
            const d = tv.draft || {};
            Object.keys(TV_CAL).forEach((k, i) => {
                const c = TV_CAL[k], y = 98 + i * 64, v = typeof d[k] === 'number' ? d[k].toFixed(c.decimals) + c.unit : '--';
                small(cv, th, c.label, 978, y + 38, 290, th.text, 25);
                L.stepper(cv, th, 1564, y + 30, v, () => tv.nudge(k, -1), () => tv.nudge(k, 1), 'tv-' + k, 130);
                K.hair(cv, 978, y + 62, 580, 0.17);
            });
            L.button(cv, th, 978, 436, 180, 54, tv.saved ? 'Saved' : 'Save', () => tv.save(), { red: !tv.saved, key: 'tv-save' });
            L.button(cv, th, 1174, 436, 180, 54, 'Reset', () => tv.reset(), { key: 'tv-reset', confirm: true });
            L.button(cv, th, 1370, 436, 194, 54, 'Done', () => { L.lead('tv-calib'); tv.calib(false); }, { key: 'tv-done' });
        }

        let logsOpen = false, shown = false;
        let roadAt = 0, roadMs = 0;   // the last Road frame's start; the time a Road frame takes, averaged
        async function render(force) {
            if (!force && drawn === version) return;
            drawn = version;
            const pages = pagesNow();
            if (page >= pages.length) page = 0;
            // the car's signals read for the screen only while a page that shows them is open (they come tens of times a second)
            b.screen(shown ? pages[page] : null);
            // the calibration marks only while its page is open; the Road page's services only while it is open
            if (pages[page] !== 'Turn View' && tv.calibrating) tv.calib(false);
            if ((pages[page] === 'Road') !== road.isOpen) { if (road.isOpen) road.close(); else road.open(); }
            const want = pages[page] === 'Log';
            if (want !== logsOpen) { logsOpen = want; if (want) logs.open(); else { logs.close(); logs2.close(); } }
            const th = ctx.theme();
            const cv = ctx.canvas(W, H);
            L.begin(cv, th, pages[page] === 'Road');          // (the scene covers all of it)
            ({ Maps: maps.draw, Display: display.draw, 'Turn View': drawTurnView, Road: (c) => road.draw(c, Date.now()), 'Map editor': (c, th) => editor.draw(c, th), Log: logs2.draw })[pages[page]](cv, th);
            G.frame(cv, th, pages.map((p) => t(p)), page, []);
            await ui.image('MAIN_GFX', cv);
            follow();
        }
        /* A press opened or closed a list: the controller goes on in it, where it was used (its place was on the page). */
        function follow() {
            const d = ctx.display, want = L.want;
            if (!want) return;
            const tgt = d && !d.sheet && /^tgt:/.test(d.focusKey || '') ? (d.pageTargets || []).find((q) => q.key === want.key) : null;
            // its row may still be coming in
            if (tgt || Date.now() > want.until) L.want = null;
            if (tgt) { d._focus({ k: 'tgt:' + want.key, tgt }); d._repaint(); }
        }

        ui.onClick('BTN_PAGE', () => { page = (page + 1) % pagesNow().length; changed(); });
        ctx.hideButton('BTN_PAGE');
        ctx.onTab((i) => { if (i !== page && i < pagesNow().length) { page = i; changed(); } });
        ctx.onLayout(changed);
        ctx.onTap((x, y) => { if (pagesNow()[page] === 'Map editor') editor.tap(x, y); });
        // a finger drawing on the Map editor page: its moves go to the editor before the kit's touch handling (this
        // package's own copy of kit/display.js, which passes a page only taps and up-and-down scrolls)
        const disp = ctx.display;
        if (disp && typeof disp._touch === 'function') {
            const touch = disp._touch.bind(disp);
            let drawing = false;
            disp._touch = (phase, x, y) => {
                if (phase === 1) drawing = !disp.sheet && pagesNow()[page] === 'Map editor' && editor.drag(1, x, y) === true;
                else if (drawing) { editor.drag(phase, x, y); if (phase === 3) drawing = false; return; }
                if (!drawing) touch(phase, x, y);
            };
        }
        G.onConfirm(changed);
        // the Road page's scene moves: drawn again ROAD_MIN_FPS to ROAD_FPS times a second while it is open, by how long
        // a frame takes (the renderer would take a frame each refresh: about half a core for the scene)
        ctx.loop('MAIN', ROAD_FPS, () => {
            const onRoad = pagesNow()[page] === 'Road', now = Date.now();
            const gap = Math.min(1000 / ROAD_MIN_FPS, Math.max(1000 / ROAD_FPS, ROAD_SHARE * roadMs));
            if (onRoad && now - roadAt < gap - 4) return render(false);
            // something slides: drawn at each refresh until it stands
            if (!onRoad) return render(L.moving());
            roadAt = now;
            return render(true).then(() => { const ms = Date.now() - now; roadMs = roadMs ? roadMs * 0.8 + ms * 0.2 : ms; });
        });
        const redraw = () => { changed(); setTimeout(changed, 600); };
        ui.onVisible((name, on) => {
            if (name === 'MAIN') { shown = !!on; b.screen(shown ? pagesNow()[page] : null); }
            if (name === 'MAIN' && on) { profiles.refresh(); redraw(); }
            if (name === 'MAIN' && !on && logsOpen) { logsOpen = false; logs.close(); }
            if (name === 'MAIN' && !on) road.close();
        });
        render(true).catch((e) => log.warn('first render: ' + e));
    },
});

module.exports = { gearText, HUD_STATES };
