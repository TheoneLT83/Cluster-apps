# robertn_waze_cluster: Cluster functions

The iDrive app for [waze-on-cluster](../../native/waze-on-cluster), which shows the phone's map (CarPlay: Waze,
Apple Maps or Google Maps; Android Auto) on the instrument cluster and the HUD of an iDrive 7 (MGU) head unit, and
for the HUD's turn signals and gear. Its screens are drawn by the Store's renderer (mgu-render) with the
[idrive7-apps](https://github.com/TheoneLT83/idrive7-apps) kit (`../../kit`), in that kit's look: the header's
tabs, the settings sheet, the colour themes. Everything is done from the HMI; no shell is needed.

Install it from this repository's catalog through the [mgu Store](https://github.com/robertnisipeanu/mgu-store).
It requires waze-on-cluster 0.9.6, which brings the cluster renderer and writes the CarPlay patch, and the Android
Auto patch where the car supports it, as it installs (one head-unit start activates them), and the Store's
renderer `mgu-render` 0.6.17, which every car with the Store has: the Store updates it first where it is older, and
the controller gate `mgu-inputgate` 1.0.0, loaded into the HMI at the next start, which gives the app's screen the
iDrive controller (the tabs, buttons and settings sheet with the knob). Both come from mgu-store; the controller gate
of idrive7-apps, where installed, is the same and counts. Nothing else of idrive7-apps is needed. After that the map is on the cluster
whenever the phone streams it, whether or not this app is open.

Set **Instrument cluster > Central display area** to **Map view**: the phone's map replaces the stock map while
its cluster stream shows a map (waze-on-cluster's README has the details).

To remove, remove the app in the Store, then the Waze tool, which reverts the patch.

## Pages

| Tab | |
|---|---|
| **Maps** | **Show on**: a picture each for Cluster, HUD and Cluster + HUD, with the cluster map's and the HUD map's state; **Own settings for this driver**; **HUD map** (opens its **Position** on the Display page); **Restart instrument cluster** (only parked, confirmed with a second tap; the cluster goes dark for a moment, `app/cluster_restart.js`), for a cluster that lost BMW's map or the app's displays. A card each for **CarPlay** and **Android Auto**: its patch's state, **Patch** (**Reinstall patch** while another tool's or an older app's patch is on carplay: Remove patch where Patch is not taken, then Patch) and **Remove patch** (a confirm step), the zoom (- / +), CarPlay's Wi-Fi band and Android Auto's **Hide phone's turn card**. **Restart head unit** (a confirm step) at the top while a change waits for it or after a patch applied without one |
| **Display** | The display itself drawn live, a big button under it for each of its parts, the part's choices on the right; on a car with a HUD, **Cluster** and **Head-up display** over it. **Cluster**: **Map** (on or off, **Cluster map colours** with CarPlay: **Auto**, **Light** or **Dark**, the centre screen's unchanged; **Hide logo on the cluster**, BMW's logo while no route guides; **Same Apple Maps view on both screens**, taken at the iPhone's next connection, turned off by itself if CarPlay keeps disconnecting with it; **M car**), **Turn card** during a route (**BMW**: its own turn box, **Top** or **Bottom**: ours, BMW's hidden, **App** on CarPlay setups that support it: the map app draws its own directions on a wider map, **Off**), **Info bar** (up to four readings, numbered in their order by the order they are tapped; one more takes the last one's place; **Pick for me**: Auto), **Fullscreen** (the fullscreen map, its **Widgets**, speed, corner readings, logo and cut-outs) and **Alerts** (the green light, the side camera, **Keep map during calls**: the fullscreen map stays while the phone rings or dials). **Head-up display**: **Map**, **Position** (**Size**, 5 % a step, 30-85 %, 65 % by default; **Brightness**, 10 % a step, 10-100 %, 50 % by default: the map alone dims, BMW's own HUD content keeps its brightness; the arrows move the map 10 px a press, 20 px right and 30 px up by default, the middle button centres it; greyed while the map is not on the HUD or the cluster renderer keeps the HUD off after errors), **Driving** (**Displays on HUD**, **Turn signals**, **Gear**, **Real speed on HUD**), **Readings** and **Alerts**. With the controller on a choice, the picture's lower edge says what it does |
| **Log** | the saved logs: the QR code and address a phone opens them with, on the car's hotspot or on the phone's hotspot the car joined, and the archives; **Save logs**; the **CPU report**; **Log**: the app's own lines (refreshed every 5 s); **Audio trace** (keeps the car's audio-glitch lines for Save logs during wireless CarPlay and Android Auto; off, it costs no CPU) |
| **Settings** | the kit's settings sheet: **HUD installed** (**Auto**: found by itself from the instrument cluster's display slots, `app/hud_found.js`, after two minutes of driving; **Yes** or **No** by hand; without a HUD none of its choices show), **Displays on HUD** (off: nothing of this app on the HUD, which goes back to BMW's own layout), **Real speed on HUD** (for a car with a mileage blocker, which stops BMW's own speed: the car's own speed left of it), **Power unit**, **Torque unit** and **Boost unit** (Auto: M Vitals', Dyno's or Live Data's where one is installed and its settings can be read, else kW, Nm, bar), the colour theme, the screen layout, demo data |

Every word is in the HMI's display language, read at the start and on each change, English where a language has
none: the pages, the kit's header, Settings tab and settings sheet, the tile and the HMI's own screens. The drawn
screens' letters beyond the kit's come from the app's glyph atlases (`fonts/`, `tools/bake_fonts.py`: accented
Latin, Vietnamese, Greek, Cyrillic, Chinese, Japanese, Korean). Arabic, Hebrew and Thai are drawn in English (the kit
draws no shaping or right-to-left), as the Store's drawn screens are; their words show on the tile and the HMI's own
screens.

Where the Cluster renderer (0.9.12 and later) has copied the car's own BMW font, the app draws its text in it, on the
cluster, the HUD and its screen (`app/car_font.js`): each size is made from the font the first time it is drawn and
kept in the app's data folder; Lithuanian's and the other Latin letters included; a character the font lacks, or a
car without the font, keeps the app's own fonts.

## The HUD overlay

`app/hud_overlay.js` draws on the HUD through the cluster renderer (target `hud`, 800 x 480, class `overlay`, over
the map and BMW's content), with the app's screen closed too, one row under the map (inside its bottom edge where the
HUD has no room under it, within its sides), following the map's size and place:

- the left turn arrow right after BMW's own speed reading (short of the map's middle), the right one at the map's
  right edge, 34 x 26 px, blinking 330 ms on, 330 ms off (BMW's own pace, lit first) while their side is on;
- the gear beside the left arrow, from the car only (`VehicleInformation` `DataPowerTrain2` and
  `statusGearboxDrive`, as Live Data reads them), never from demo data;
- between the gear and the right arrow, the one reading chosen: **Electric range** (`EV`, with the eDrive power: a
  slider centred on 0 with its kW, green while the battery takes power), **Oil and coolant**, **Boost** (FES
  `statusSwitchDriveDynamicSport2` as M Vitals reads it, a slider up to its boost limit, else 2 bar), **Power and
  torque** (FES `statusActualValueTorque2` and torque x rpm) or **Engine speed** (a slider to 8000 rpm petrol, 6000 diesel: white, yellow, then red from 700 rpm under the redline, the red lower while the oil is cold, from 4500 rpm petrol and 3000 diesel at 20 °C to the warm point at 90 °C; the gear turns red with it, and both flash from 300 rpm under the redline);
- **Pick for me** (under the readings) picks the reading for what the car is doing, the first that holds: revving
  into the yellow zone, **Engine speed** (and **Boost** where the car gives it); oil or coolant under 70 °C, **Oil
  and coolant**; driving on the battery, **Electric range**; else the readings chosen by hand (none chosen: nothing). One
  higher in that list takes over at once, a lower one after 8 s;
  the cluster's info bar (Display page, Cluster) has its own **Pick for me** for the same situations: **Engine speed** (and
  **Boost**), **OIL** and **COOLANT**, **Battery kW usage** and **Battery charge**, else its items chosen by hand;
- the cluster's info bar shows over Waze's map on the cluster; with the map on the HUD only it shows alone in place of
  BMW's map (which steps aside for the car's driving-assistance screen and pop-ups as Waze's map does), and with
  **Info bar** off BMW's map is back;
- a warning takes the info bar over for 20 s when it starts, in red, with Pick for me or without: a low tyre, oil from
  130 °C, coolant from 115 °C, gearbox oil from 120 °C; it shows again if it clears and comes back (**Warnings take
  over**, on unless switched off);
- with **Real speed on HUD**, the car's own speed (`Vehicle2` `statusCarSpeed2`, which a mileage blocker leaves
  alone) left of BMW's speed reading, right of its speed-limit sign.

The electric range and the eDrive power come from idrive7-apps' eDrive, which reads the battery unit; two apps
reading it at once disturb each other, so this app does not: eDrive writes its power and its real range once a second
to `/tmp/mgu-edrive.json`, and `app/hv_data.js` reads it. **Electric range** is offered only while eDrive is installed.
With **Power and torque** a hybrid's power is the engine's (torque x rpm) plus what the battery gives the motor.

Each is an image layer drawn on transparent pixels, which the HUD shows as nothing; an arrow that is off is blank,
not dropped, so a blink asks nothing of the HUD's slot. Nothing is asked of the renderer while there is nothing to
show.

The turn signals come from the car: `de.bmw.body.Light` instance 1, `StatusFunctionsIndicators` (notify only,
its value sent when subscribed and on each change), member `activeFunctionIndicateDirection`: `DAUERBLINKEN_LINKS`
and `TIPPBLINKEN_LINKS` (the comfort blink of a tap) the left arrow, the `..._RECHTS` ones the right, `WARNBLINKEN_MANUELL`
and `CRASH_BLINKEN` both, anything else none (`app/turn_signals.js`). It holds steady while the stalk or the hazard
switch is set; the arrows blink on the overlay's own 330 ms.

The arrows blink with the car's lamps (`app/blink_clock.js`): the turn signal's message sent again at each flash
(`StatusFunctionsIndicators2`), or the lamps' own state (`CDS2.statusIndicate`) where the car sends it, sets when a flash
begins and how long it lasts; the pace is kept for the next drive. A car that sends neither gets the usual 640 ms. They are
drawn 100 ms ahead, the time a picture takes to reach the windscreen.

## The fullscreen map

**Fullscreen map** (Display page, Cluster; off unless switched on) is for the cluster's Map view (the car's display
settings: Instrument cluster, Map view): the Waze map in BMW's map, between BMW's own dials, turn signals, range,
clock and bottom strip, with ours where BMW's own sit in that view (`app/full_map.js`, image layers on target
`panel`). The widgets on the right, the corner readings and their places follow
[Cluster+](https://github.com/chyiz/idrive7-cluster-plus) (GPL-3.0); the cluster hides its own right-side widget while
an app draws there.

- **Cut-outs**: **Speed limit** (BMW's speed limit signs, bottom left) and **eDRIVE / READY** (on the rev dial), each on
  or off; off has the map over it;
- **M car** (Map; off unless switched on) is for a car with the M cluster (`app/m_look.js`): the map between the M dials'
  numbers with a cut-out for the speed limit, the real speed over a line at BMW's place, orange and red in place of blue
  in the widgets and the info bar, the info bar lower, the gear as an info bar
  and HUD reading (HUD content has it nowhere else; D1 to D8 and S1 to S8, with the gearbox's three bars for the shift
  speed chosen, from `MDrive` `statusMDriveTwo` or the gearbox display, `app/m_gear.js`), and **M setup**, a switch among the widgets: engine, chassis and
  steering as the car reports them, small under the speed. With BMW's M MODE in Sport or Track the cluster is BMW's own:
  no fullscreen map and no info bar (`app/m_mode.js`);
- **Turn card** at
  Top or Bottom shows waze-on-cluster's turn card over this map too, the Bottom one under the info bar;
- Developer options' **Map edge** and **Map corner** move the map's edges and round its top corners, and **Map editor
  page** adds a page to move them and the cut-outs (1 to 6: chosen by number or a tap, moved by a tap, sized, removed,
  added) by touch or the controller; the codes (`EDGE x189 y104 w1548 h512 r548 rr420` and `CUT 1:495,528,94,220,40 …`
  by default) are shown on that page, with **Grid layer** and in the log; its **Draw** has a finger draw lines on the
  cluster (made round), **Show on cluster** shows them over the map, and each line goes to the log;
- on the left, over the map, the car's real speed (`Vehicle2` `statusCarSpeed2`, the info bar's KM/H) on a dark tile
  in place of BMW's number;
- next to BMW's D, the gear engaged; bottom left, the engine oil and coolant temperatures (switch **Oil and coolant**);
  in the bottom right corner, a hybrid's charge;
- on the right, inside the engine speed's dial, one of the **Widgets** switched on, as large as BMW's own, the steering wheel's BC button
  going to the next (`KombiIF` `statusKombiSelection`: its first value is where it stands, then each change a press):
  **Now playing** (the album art over a blurred backdrop of it, the title and the artist: CarPlay's `COVER_FILE`, a
  JPEG or PNG read and decoded once a song, `app/cover_art.js`, read again until CarPlay has written it; under it the
  time left over a slanted bar, from `HmiMediaState` `trackProgress` or CarPlay's `currentItemTime` and
  `playerState`, counted on while it plays), **Live consumption** (`app/fuel_use.js`, as BMW's own
  widget: the fuel used now from the engine's injection counter, `CDS2` `statusInjectionVolume`, over a bar from 0 to 30 l/100 km,
  its left end blue while the car rolls with no fuel used; standing, litres an hour; and the average), **Tyre pressure and alerts** (as BMW's own widget: each tyre's
  pressure over its temperature round the car, a low one's target, `TPMS` `statusTargetTyrePressure`), **Trip and powertrain** (the
  oil, coolant and gearbox oil temperatures, blue while cold: oil and coolant under 70 °C, gearbox oil under 50 °C; the average and
  the fuel used now, the range and a hybrid's electric range) and **Power and torque** (two curved bands along
  the rev dial's inner edge in its colours, power outside and torque inside with a space between them, filling
  upwards to the car's own maximum, FES `statusVehicleDynamicEngineMaxValue`, remembered, or the most so far when that is higher,
  a white mark at the most so far; each value right of
  its band at the fill's top, POWER kW and TORQUE Nm under the bands); every widget on by default, and after them
  the map alone (always). **Average** picks the board computer's average (`KombiIF` `statusBordcomputerAverage`) or this drive's,
  counted by the app from the injection counter and the speed while the car drives at 5 km/h or more;
  over 15 litres or more it is fitted to what leaves the tank (`app/tank_scale.js`, `KombiIF` `statusRangeTankStatus`).

A tyre under its target (red at 0.5 bar under it or under 1.5 bar) or the gearbox oil at 120 °C shows its alert in
place of the widget until the BC button dismisses it; a new one shows again.

The info bar stays where it is. **Hide logo on the cluster** covers the car's badge (top middle) with a black box
there too; the map round it is made black (a soft-edged patch, `drawLogoCover`) so the box shows as part of the map's
top edge. A layer is drawn again only when what
it shows changed: the speed at most 8 times a second, the widget's values twice, the song's time once a second and its bar
every 2 seconds (layers of their own). A widget's data is read only while it shows (the BC button only with two widgets or more). With the fullscreen
map off, none of these show. **Logo** opens a list on the right (tabs: M, M Perf., 1 - 4 and 5 - 8, X, Z4: 118i to 840d, X1 to X7) and draws the one
picked over the map, top middle, under the driver camera's window (`app/m_logo.js`, one picture sent once); it goes while a camera shows, and during a route unless the turn card is Bottom or None.

## Started with the car

The package starts with the platform (`"mguAppStartType": "autostart"` in its `package.json`, which the Store's
deploy tool lists for the app manager): the app manager starts it with the head unit, starts it again if it stops
and never stops it for running in the background, so the HUD overlay works without the app being opened, as
waze-on-cluster's map does. What needs no screen (the waze-on-cluster clients, the gear, the turn signals, the HUD
overlay, the display language) is `background()` in `app/main.js`, which the kit runs from the start with or without
the app's screens; the pages are `start()`.

## The sockets

Unix stream sockets, newline-delimited JSON, group `tm_oap_app`. The app
holds the first two while it runs (the HUD overlay follows the map's size and
place) and the third while the Log page is shown, and retries each once a
second; the tools keep running without it. The render takes one owner at a
time: `waze-on-cluster run` from a shell is told `busy` while the app runs.

- **Render** `/dev/shm/waze-on-cluster/ctl.sock`. The app sends
  `{"cmd":"guide","hide":0|1}` (Hide BMW logo on cluster), `{"cmd":"cluster"|"hud","on"}` (Show on),
  `{"cmd":"hud","hud_width_pct"}`, `{"cmd":"hud","hud_x","hud_y"}` and `{"cmd":"hud","hud_brightness_pct"}`. The tool sends
  `{"ev":"status","state","target","page","reason","upload_cap_kb_per_s","upload_reason","hide_bmw_guidance","guide_disabled",
  "cluster","hud","hud_state","hud_width_pct","hud_brightness_pct","hud_x","hud_y"}`
  (`state` idle, starting, showing, frozen or error; `hide_bmw_guidance` 0
  or 1; `guide_disabled` 1 while the cluster renderer keeps the box shown),
  and `{"ev":"log","line"}`, which the app does not show.
- **Patch daemon** `/dev/shm/waze-on-cluster/patch.sock` (root). The app sends
  `{"cmd":"apply","panel":"high","mode":"avb"}`, `{"cmd":"revert"}`,
  `{"cmd":"aa-apply"}`, `{"cmd":"aa-revert"}`, `{"cmd":"aa-density","value"}`, `{"cmd":"aa-card","value"}`,
  `{"cmd":"reboot"}`, `{"cmd":"capture-start"|"capture-stop"}`, and saves the map settings:
  `{"cmd":"cluster"|"hud","on"}`, `{"cmd":"hud-size"}`, `{"cmd":"hud-pos"}`, `{"cmd":"hud-brightness"}`. The daemon sends
  `{"ev":"status","state","panel","mode","res","safe","carplay","reason","pending","conflict","busy","restart","aa","wifi"}`
  (`aa`: `{"state","reason","conflict","pending","aapd","dpi","diskCard","runDpi","runCard","density","card","densities","changeAt","error"}`;
  `restart`: `{"state","code","reason","possibleAt"}`; `wifi`: `{"band","iface","freq"}`, `band` `"5"` or
  `"2.4"`, while CarPlay runs over Wi-Fi and its band is known, else `null`)
  (`state` original, patched, unknown, busy or error; `carplay: "deferred"`
  while a change waits for the next start), `{"ev":"capture",…}`,
  `{"ev":"reboot-reply","ok","reason"}`, `{"ev":"refused","cmd","reason"}`
  (a command not taken; it changes nothing on the page) and
  `{"ev":"log","line"}`, which the app does not show. waze-on-cluster's
  PATCH.md, "Activation", has the fields.
- **Logs** `/dev/shm/waze-on-cluster/logs.sock`; a connection starts the
  logs service. The app sends `{"cmd":"save"}`. The service sends
  `{"ev":"state","url","saving","error","saved","archives":[{"name","size","mtime"}]}`
  on connect and on each change (`url` null without the hotspot's address;
  `error` `no-space`, `too-large` or `failed`).

A patch with another sink, panel, size (not `1088x480`) or safe area (not
`504x368+286+72`) shows `Status: Update needed`.

## Build and test

```sh
python3 tools/bake_fonts.py <fontdir> # fonts/ from locales/ (Pillow; the fonts it names), after a change of words
node tools/stage.js                  # robertn_waze_cluster@<version>/ from app/, src/, fonts/, locales/ and kit/ (Python 3), committed
node tools/build.js                  # robertn_waze_cluster@<version>.tgz from it
node tools/test_control.js           # the socket clients against fake sockets
node tools/test_i18n.js              # every language: its words, placeholders and glyphs
make -C ../../native/cluster-render build/host/host_service
node tools/test_hud.js ../../native/cluster-render/build/host/host_service   # the HUD overlay against the renderer on the host
```

The package has no `node_modules/oap-sdk`, which is BMW's: the Store's deploy tool generates it on the head unit
from the unit's own apps (mgu-store `tools/oap_link.js` `preparePackage`).

`node tools/fakes.js <render.sock> <patch.sock>` runs the fakes by hand; Enter starts or stops a fake CarPlay stream.

| Path | |
|---|---|
| `app/app.json` | the kit's description of the app: its screen, settings and signals |
| `app/main.js` | the background, the screen, the Turn View page |
| `app/look.js` | the look of the pages: buttons, rows, switches that slide, icons, the drawn map |
| `app/page_display.js`, `app/page_maps.js`, `app/page_log.js` | the Display, Maps and Log pages |
| `app/hud_overlay.js`, `app/turn_signals.js` | the HUD's turn arrows and gear; which turn signal is on |
| `app/blink_clock.js` | the turn arrows' blink, in step with the car's lamps |
| `app/cluster_restart.js` | the Maps page's instrument cluster restart |
| `app/icon.png` | the tile's icon (`tools/icon.svg`) |
| `fonts/` | the app's glyph atlases and their fonts' licences (`tools/bake_fonts.py`) |
| `src/waze_cluster_control.js` | the render and patch socket clients and the status logic |
| `src/logs_control.js` | the logs socket client |
| `src/i18n.js`, `src/locales.js`, `locales/<code>.json` | the clients' words; the languages, written by `tools/gen_locales.js` |
| `src/qrcodegen.js` | Project Nayuki's QR code generator (MIT, `LICENSE-qrcodegen.txt`) |
| `app/road_*.js` (but `road_page.js`) | Raslin777's Road Sight 0.9.8 (MIT, `LICENSE-road-sight.txt`): the Road page's scene, the car's own position and the downloaded map (OpenStreetMap squares fetched while the page is open, setting **Allow map downloads for Road page**; the app's only use of the internet) |
| `app/car_font.js` | the car's own BMW font for the app's text; its TrueType reading and rasterizer follow skillZeeZ's [livecockpit](https://github.com/skillZeeZ/livecockpit) `bmw_font.js` (GPL-3.0, as this app) |
| `app/full_map.js` | the fullscreen map's widgets and corner readings, after chyiz's [Cluster+](https://github.com/chyiz/idrive7-cluster-plus) (GPL-3.0, as this app) |
| `app/m_logo.js` | the fullscreen map's logos, drawn after BMW's own on the cluster |
| `app/vehicle_kind.js`, the gear window in `app/full_map.js` (`KEEP_OUT`) | ideas from Hyperionism's [idrive7-cockpit-plus](https://github.com/Hyperionism/idrive7-cockpit-plus) (GPL-3.0, as this app): telling petrol/diesel, plug-in hybrid and electric cars apart, and keeping every layer off BMW's gear window (x 1380-1460, y 656-720) |
| `app/turbo_timer.js` | the Turbo cool-down reading's estimate, after chyiz's [Cluster+](https://github.com/chyiz/idrive7-cluster-plus) `warmup.rs` (GPL-3.0, as this app) |
| `tools/` | stage, build, fakes, tests, icon |
| `robertn_waze_cluster@<version>/` | the package tree (`tools/stage.js`) |

## License

GPL-3.0-or-later (`LICENSE`). The kit is MIT (`../../kit/LICENSE`, shipped as `LICENSE-kit.txt`); the cluster
renderer's client is MPL-2.0; the glyph atlases are drawn from the Ubuntu font family (Ubuntu Font Licence) and Noto
Sans (SIL Open Font License), their licences in `fonts/`. Third-party files keep their own licenses.
