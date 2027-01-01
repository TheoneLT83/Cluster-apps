# Changelog

## 0.18.7

- M car: the speed, its line and the symbols over and under it stand at the height of BMW's own, by the speedometer's 90.

## 0.18.6

- No changes on the head unit: the package goes with Cluster renderer 0.11.15.

## 0.18.5

- M car: the M setup under the speed is a little smaller and stands clear of the speedometer's 60.

## 0.18.4

- **Live consumption is steady**: with the head unit busy it dropped to 0 or jumped. It is worked out over the last second
  and a half, and a value that is no reading is left out.
- **M car: the driving assistance's symbols stand over the line**, left of the speed; the M setup's are larger, its bars along
  the whole line.
- **M car: the real speed on the head-up display is close to the digit under BMW's km/h**, three digits at full size.
- Fullscreen map: the cut-out for the speed limit signs has room for the SET left of the upper one.

## 0.18.3

- **Live consumption follows the pedal**: it reads 0 within about a second of letting go of it, and is looked at four times a
  second.
- The log has this drive's distance, fuel and average every five minutes.

## 0.18.2

- **M car: the gearbox's bars after a start** are always the last shift speed chosen; one changed quickly could come back
  as an earlier one.

## 0.18.1

- **M car: the real speed on the head-up display stands further left**, close to the speed limit sign and clear of BMW's own
  wide digits.
- **Average** is this drive's from the start: the fuel used while standing is not in it.

## 0.18.0

- **Live consumption**, a new widget of the fullscreen map after Now playing: the fuel used now over a bar as BMW's own,
  blue while the car rolls with no fuel used, litres an hour while standing, and the average. Trip and powertrain has it too.
- **Average** in the fullscreen map's settings: the car's own average or this drive's, which the app counts itself
  and only while the car drives at 5 km/h or more: standing with the engine on does not raise it.
- **Oil and coolant are blue under 70 °C, the gearbox oil under 50 °C**, then white, on the info bar, the head-up display
  and Trip and powertrain, which has no bars under the temperatures.
- Trip and powertrain: an average of two digits before the point is no longer cut off.

## 0.17.2

- **M car: the gearbox's three bars light up** and follow the shift speed as it is changed: the way the car names it is
  now understood.
- **Green light**: the request for BMW's gong names its length and kind the way the car's interface expects them; the car
  refused it before.

## 0.17.1

- With the car locked and left, the tyre pressures are no longer asked for every 10 seconds, so the car can sleep.

## 0.17.0

- **M car: the gear with the gearbox's three bars** on the info bar and the head-up display: which shift speed is chosen,
  first, second fastest or third fastest. The gears read D1 to D8 and S1 to S8. The bars follow the setup the car puts
  on (Road, M1 or M2); they stay dark until the car has said which.
- **The power and torque dials find each car's own maximum**: the one the car gives BMW's sport display, such as 215 kW
  and 420 Nm or 450 kW and 850 Nm, in place of 400 kW and 640 Nm on every car. It is remembered between drives. A higher
  peak reached while driving still moves the end up.
- The power reading follows M Vitals' Max power on Auto: the car's own maximum.
- Save logs holds what the car's gearbox display reports.

## 0.16.2

- A head unit whose software is too old for the cluster map says so on the Maps page, "Head unit software too old, update
  needed", in place of the technical reason, which stays in the log.

## 0.16.1

- **Settings in the new look**: open rows on the left, what the chosen setting can be on the right. A switch, a list and
  the developer options work as before, with the controller and by touch.
- **Saving logs is shown**: the Save logs button fills while the logs are saved and counts the seconds, then says Saved
  logs with a green tick, or what went wrong.
- Less CPU while Settings is open: the page is drawn when something changes, no longer 30 times a second.

## 0.16.0

- **New look**, the same as Engine Config and Fault Scanner: open rows in place of grey cards, the row the controller is
  on lit in the theme's colour, no filled buttons, larger words. On every page: Maps, Display, Turn View, Road, Map
  editor and Log.
- **One colour theme for every app**: picked in any app's settings, the others follow.
- The controller stays on a button while it can't be pressed on the Map editor page too.

## 0.15.6

- Opening Cluster functions from its tile: when the head unit refuses the page, the app asks again by itself instead of
  needing a second tap.

## 0.15.5

- **M setup** is switched in Display, Fullscreen map, Widgets, which opens while the fullscreen map is on.
  It is no longer on the Map page.
- Fixed: BMW's short messages on the cluster (the 3 °C warning) were covered again after about two seconds. The info bar
  and the fullscreen map now leave them free for at least 12 seconds.

## 0.15.4

- **M car**: while BMW's cluster asks to confirm M1 or M2 it is BMW's own again, without the map between the dials; the
  fullscreen map is back when the question is gone. The app's own M1 / M2 card is gone too.

## 0.15.3

- **Fullscreen map**: a smoother change. Turned on, BMW's widgets and the small map stay until the fullscreen map is
  ready, then all of it comes on together; turned off, BMW's widgets are back in about half a second (with Cluster
  renderer 0.11.8).
- **Fullscreen map**: when it does not come on, it is sent again by itself (after 20 seconds, then less and less often),
  and the Maps page says why. While BMW shows its own screen there, or another app has it, it waits.
- The log says why the fullscreen map is not on, also when it never started.

## 0.15.2

- **M car**: with BMW's M MODE in Sport or Track the cluster is BMW's own: no fullscreen map and no info bar. Both are
  back in Road.
- Fixed: BMW's messages at the bottom of the cluster (the seat belt, say) were covered: the app did not ask the car for
  its list of messages. While there is one, it shows through the fullscreen map, and the info bar moves up over it.
- **M car**: the info bar on the fullscreen map sits a little higher, clear of BMW's messages.

## 0.15.1

- **Logo**: the model logos are drawn like BMW's own on the cluster: wide square letters, chrome, the M's stripes in
  their shades; and smaller.
- **M car**: M1 or M2 turned on without a question leaves the fullscreen map on. While BMW's cluster asks its own
  question it takes the whole screen, so the map shows between the dials until it is answered, without a second card
  beside it; then the fullscreen map is back with the M1 or M2 card in its middle.
- **Trip & powertrain** and **Power & torque** on the fullscreen map are their earlier, bigger size again.
- **Green light**: the request for BMW's gong has the length as text: the car refused it as a number.
- The fullscreen map's speed follows the car up to 12 times a second, as the head-up display's does (it was 5).

## 0.15.0

- **M car**: while BMW's cluster asks to confirm M1 or M2 it takes the whole screen; the map now shows between the dials
  meanwhile, with a CONFIRM card in the cluster's own style on it, and the fullscreen map comes back right after. Turned
  on, **M1** or **M2** and its setup show on the map for a moment.
- **M setup** has its own switch on the Map page, under M car.
- Fixed: the M setup's symbols stayed away after the fullscreen map was briefly off, until the car changed its setup; the
  S or M beside the gear could go the same way.
- Fixed: a faint vertical line in the map right of the M setup, where its shade was cut off.

## 0.14.1

- **Turbo cool-down** takes the place of the Warm-up / cool-down reading: stopped after hard driving, the seconds to let
  the turbo cool; else OK. The time until the oil is warm is gone. Pick it again in Info bar or Readings.
- **M car**: the fullscreen map's oil, coolant and battery readings are in the bottom corners, as before 0.14.0.

## 0.14.0

- New reading **Warm-up / cool-down** (Info bar and head-up display Readings): the minutes until the engine oil is warm;
  stopped after hard driving, the seconds to let the turbo cool. An estimate from the oil's rise and how hard the car was
  driven, after chyiz's Cluster+.
- **Keep map during calls** (Display, Alerts; off by default): the fullscreen map stays while the phone rings or dials.
- **M car**: the oil, coolant and battery readings of the fullscreen map sit higher, clear of the M cluster's bottom strip,
  where a layer can leave a black box (Hyperionism's Cockpit+).
- Smoother: the Power and torque bars and the head-up display's engine speed and boost sliders glide to each new value.

## 0.13.2

- **Hide logo on the cluster** is greyed while the map is off on the cluster, as it does nothing then.

robertnisipeanu/idrive-apps' 0.11.7 (their numbering):
- The head-up display settings and log capture controls stay in sync across reconnections.

## 0.13.1

- The **model logos** (M5, M340i, X3 M ...) are as they were before 0.13.0.

## 0.13.0

- **M car** (Display, Map): the fullscreen map as an M car's cluster has it, in red and orange. The speed stands on the M
  line with the unit small beside it, the route's arrival on the line's left and the driving assistance under it. The song's
  bar is red and slanted. The map keeps clear of the M dials' numbers and the info bar sits lower, just over BMW's white
  lines.
- **M setup** (with M car on, Widgets; on or off): engine, chassis and steering in a row under the speed, beside the driving assistance, each a
  symbol with three short bars for its level, as the car sends them.
- With M car on, **Gear** is one of the HUD readings; the gear under the speed, which BMW's own covers there, is not drawn.
- The **widgets** (Now Playing, Trip and powertrain, Power and torque) are as small as BMW's own.
- The **model logos** (M5, M340i, X3 M ...) are drawn new: a slimmer M, clear stripes in brighter colours, lighter letters.
- **Tyre pressure** on every car as BMW's own widget: pressure over temperature round the car, a low tyre with its target.
- Fullscreen map: the cruise control shows its speedometer and set speed, without the bar before them.
- Fullscreen map: the **cut-outs** for BMW's speed limit signs and for eDRIVE / READY are switched one by one.
- New icons: the app's pages' symbols and the fullscreen map's cruise control, distance, limiter and steering
  wheel, drawn as clean modern line symbols.
- Smoother and lighter: the dark shades behind the fullscreen map's speed and widgets are worked out once and kept, so the
  speed going over 10 or 100 km/h no longer costs a heavy redraw; nothing is drawn for a value the car only repeats, or
  for a warning that is no longer shown.

## 0.12.1

- Fullscreen map: gives the cluster to BMW's call card while the phone rings or dials, and comes back once the call is
  answered or ends. On a car that keeps reporting a call that has ended, the map no longer stays off.
- Own settings for a driver: the driver is checked again right before the settings change, and a lost answer greys the
  switch until the settings are known.

## 0.12.0

- Fullscreen map: opens again when the car reports a phone call from before the map was switched on, which can be one that
  ended long ago. A call that comes in, is dialled or changes while the map shows gives the cluster to BMW's call card as before.
- Maintenance: the cluster renderer's client of 0.11.3.

## 0.11.0

- **New look for the Display, Maps and Log pages**, with everything they could do kept: big buttons and rows, switches and
  choices that slide, filled icons, and rows that come in one after the other. Nothing moves, and nothing extra is drawn,
  once a page stands still.
- **Display** shows the cluster or the windscreen itself, live, with your settings in it: the dials with the car's speed and
  gear, the map, the turn card, the info bar, the logo. Under it a big button for each part (**Map, Turn card, Info bar,
  Fullscreen, Alerts**), on the right only that part's choices.
- **The HUD map's size, brightness and place** have their own button, **Position**, on the Display page under Head-up display;
  the map moves on the drawn windscreen as it does on the real one. The Maps page's **HUD map** opens it.
- **Turn card** is picked from pictures; the **readings** are tiles with their value now, numbered in the order you tap them.
  A fifth one takes the last one's place. **Pick for me** is the former Auto.
- **Fullscreen**: what the right dial shows is picked under **Widgets**, the former pages.
- **Maps**: a picture for each place the map can show, and a card each for CarPlay and Android Auto.
- **Log**: a large QR code for the phone, Save logs in one tap; the app's lines one tap further.
- **iDrive controller**: a list opened with it goes on in the list, and closed, back on its row; a button that can't be
  pressed for now keeps the controller on it; turning goes from - to +, and over the HUD map's arrows as they stand.

## 0.10.7

- **The turn arrows on the HUD blink with the car's own lamps**, not at a pace of their own. The app hears each flash
  from the car, measures the pace and keeps it for the next drive; a broken lamp's fast blink too. The arrows are drawn
  a tenth of a second ahead, the time a picture takes to the windscreen. Idea: metil31's HUD Apps and Redline.
- Maps page: **Restart instrument cluster**, for a cluster that lost BMW's map and ours and shows its gauges alone. Only
  while parked, after Confirm, at most once a minute; the cluster and the HUD are dark for a moment. Found by
  james10424's Custom Cluster.
- Fullscreen map: 62 more to pick from for **Logo**, 93 in all, in four tabs: **M** (M4 GTS, 1M and XM new), **M
  Perf.** (M35i, M60i, M140i, i4 M50, i5 M60, i7 M70 and iX M60 new), and the other models, **1 - 4** (118i to 440i)
  and **5 - 8, X, Z4** (520i to 840d, X1 to X7, Z4).

## 0.10.6

- **HUD installed: Auto / Yes / No** in Settings, Auto by default. Auto goes by the instrument cluster, which enables the
  HUD's display slot only on a car that has one; nothing is asked over diagnostics. After two minutes of driving
  without it, every HUD choice goes: Show on, the HUD map panel and the HUD on the Display page. A HUD seen once is
  kept, also while it is switched off in the car's own menu. The setting says what Auto found: Auto (Yes) or Auto (No).
  A saved No stays No; Yes becomes Auto once.
- Fullscreen map: **Logo** (Display page, Cluster; off unless one is picked) shows a logo on the map, top middle, under the
  driver camera, where the map covers the car's own. The list on the right has M, M2 to M8 with their CS, X3 M to X6 M and
  the M Performance models (M340i, X5's M50i and others). During a route it makes room for the turn card, unless **Turn
  card** is Bottom or None. Idea and place: SzymonStach19's M Logo.
- Fullscreen map: a song title too long for its place moves to its end and back in place of being cut, after
  Hyperionism's Cockpit+. The renderer moves it by itself, without work for the app.
- Album pictures in more PNG formats (grey, with a palette) show, and one still being written is read again in place of
  showing half.
- Maps page: **Instrument cluster not connected** in place of Starting… when the cluster offers no display for 20
  seconds.
- **Save logs** makes one file with everything: each app's log, the Store's own log and a summary to read first (Maps on
  cluster 0.21.3).
- Needs Maps on cluster 0.21.3, which asks CarPlay for the map again when its first picture does not come: updating this
  app brings it along.

## 0.10.5

- Installs on head units without the `extendedLaneGuiding` signal (F40, G31 and others), also from Stores that refuse an
  app asking for a signal the car lacks. The app did not use it.
- Needs Maps on cluster 0.21.2, which shows Android Auto's map again on 2.4 GHz Wi-Fi: updating this app brings it along.

## 0.10.4

- Info bar: **Gear**, the gear engaged as D1 to D8, S1 to S8 or M1 to M8, and P, R, N.
- **Speed limit and eDRIVE cut-outs** (was Speed limit cut-out) off has the fullscreen map over BMW's eDRIVE on the rev
  dial too, as well as over its speed limit signs.
- Less CPU while the app's page is open but one of BMW's pop-ups covers it: it is drawn once a second there, at once
  when it is in front again.
- Maps page: a **Position** button is grey where the HUD map has no room to move that way.

## 0.10.3

- Display page: with the controller on a switch, the right panel explains it in place of the Info bar: what it does
  with its current choice, and for **Turn card**, **Cluster map colours** and **Hide logo on the cluster** a picture
  of the cluster with it. Moving the controller to the right brings the Info bar back; with touch it stays.
- A controller press there changes only the switch it is on. A tap on the right panel while an explanation shows only
  brings the Info bar back, so nothing hidden under it is switched.

## 0.10.2

robertnisipeanu/idrive-apps' Maps on cluster 0.8.0 to 0.10.1 (their numbering), in our Maps page:

- **Turn card** has a fifth choice, **App**, on CarPlay setups that support it: the phone's map app gets a wider area
  and draws its own directions; neither our card nor BMW's turn box shows. Each app decides what to show (Waze may
  show none).
- **Cluster map colours** (CarPlay): **Auto**, **Light** or **Dark** for the cluster map, without changing the centre
  screen's.
- **Same Apple Maps view on both screens** (CarPlay), taken at the iPhone's next connection. If CarPlay keeps
  disconnecting with it, it turns itself off and the row says so.
- Log page: each saved archive shows its date and time (UTC) and size.
- Needs waze-on-cluster 0.18.4 and cluster-render 0.10.1.

Their illustrated settings page, the Android Auto zoom slider and iDrive 8 support are not taken: our page and its
controls stay as they are.

## 0.9.167

- Log page: **Audio trace** switch, off by default. On, waze-on-cluster keeps the car's audio-glitch lines for Save
  logs during wireless CarPlay and Android Auto; off, that tracing takes no CPU. Shown with waze-on-cluster 0.16.12.
- Log page: its log lines refresh every 5 s, so the open page takes far less CPU.

## 0.9.166

- Maps: **Turn card** has four choices for a route, for the cluster map and the fullscreen map alike: **Off** (no turn
  card), **OEM** (BMW's own turn box), **Top** or **Bottom** (ours, with BMW's hidden). The fullscreen map's own Turn
  card switch is gone. Needs waze-on-cluster 0.16.10.
- **Hide logo on the cluster** hides BMW's logo alone; BMW's turn box follows Turn card.
- Fullscreen map: the Turn card at the Bottom sits under the info bar instead of behind it.

## 0.9.165

- Maps, the cluster's switches: **Turn card** puts our turn card at the top of the cluster map, at its bottom (under
  the phone's arrow) or turns it off, for BMW's own turn box alone.

## 0.9.164

- Fullscreen map: on the speed's line, while a route guides (CarPlay's, Android Auto's or BMW's), the arrival time,
  the time and the distance left ("14:32  23 min · 12 km", in miles with the speed in mph); the cruise control and
  limiter move up over it. The arrival time shows only where it agrees with the head unit's clock.

## 0.9.163

robertnisipeanu/idrive-apps' Maps on cluster 0.7.2 (their numbering):
- While BMW's navigation guides a route of its own, the cluster and HUD maps are hidden and Maps says **Hidden while
  BMW navigation guides**; they come back once the route ends. Needs waze-on-cluster 0.16.8.

## 0.9.162

- Hide logo on the cluster: the black over BMW's badge narrows towards its bottom, as the badge does, so it no longer
  covers the 0 of the dial's 260.

## 0.9.161

- Fullscreen map: every page switched on again once (Now playing, Tyre pressure and alerts, Trip and powertrain,
  Power and torque), so the BC button goes through them; the map alone is always the last, with no switch of its own.
- Fullscreen map with Side view: the page on the right stays while a turn signal is on, and steps aside only while the
  side camera shows (on a car without one, the page went at every turn signal).

## 0.9.160

- Fullscreen map: during a phone call the cluster goes back to BMW's own screen with its call card, and the fullscreen
  map comes back when the call ends.
- Fullscreen map: every shade (under the page on the right and under the speed) at most 60% black, so the map shows
  through.
- Side view on a car whose camera unit gives no side camera (a rear camera alone) turns off at the first refusal, its
  row saying "No side camera given": each ask brought BMW's camera pop-up over the cluster, our layers gone for a moment.

## 0.9.159

- While the fullscreen map's speed is in mph: the range on the HUD and the cluster's info bar, and the HUD's electric
  range, in miles; the real speed on the HUD and on the cluster's info bar (MPH) in mph.
- Fullscreen map, Hide logo on the cluster: the black round the badge reaches lower and wider, over the eDrive badge
  under it, and lies under the map (cluster-render 0.9.14), so it shows only where the map's edge fades out.

## 0.9.158

- Fullscreen map, Trip & powertrain: the range and the electric range in miles while the map's speed is in mph.
- The car's BMW font: each size made is kept, so it is made once instead of at every start (the head unit's Node
  stopped at the cache folder made before, "car font: cache EEXIST").

## 0.9.157

- Fullscreen map, Trip & powertrain and Tyre pressure: a value that changes draws only its own reading (a tyre, a
  temperature, the range) again over the page's background, kept from the first draw: about a sixth of the time for
  each change (an oil temperature's degree 3.8 ms before, 0.6 ms; a tyre's pressure 5.2 ms before, 0.9 ms).

## 0.9.156

- Fullscreen map, Trip & powertrain and Tyre pressure: the shade under the page follows its layout with every value at
  its widest, so a value that changes redraws only its own digits: about a third of the time and a hundredth of the
  upload to the cluster renderer for each change (an oil temperature's degree: 14 ms and 723 KB before, 5 ms and 7 KB).

## 0.9.155

- Less processor time with the app's screen open: the car's fast signals (engine speed, speed, torque, gear) are read
  for the screen only while its Display page shows, and the turn signals' blink draws the page again only while a
  signal is on.
- Maps, Turn card: while the cluster's Central display area setting keeps the card without manoeuvres, the row names
  the setting to change (Instrument cluster > Central display area: Map view or Route preview), with Waze on cluster
  0.16.3. From robertnisipeanu/idrive-apps' 0.7.1.

## 0.9.154

- No black app screen after the speed limit cut-out or the map's edge changed with the fullscreen map on: the map's
  fade under the shades is worked out on a 4 px grid (exact where the map's edge starts) and kept for a setting turned
  back, so the app no longer stops for seconds and the head unit no longer hides it.

## 0.9.153

- Fullscreen map, Power and torque: two matching dials in the rev colours with a space between them, each value
  right of its dial at the fill's top (as Cluster+'s fuel value), and POWER kW and TORQUE Nm under the dials.

## 0.9.152

- Fullscreen map, Power and torque: two curved bands along the rev dial's inner edge (as Cluster+'s efficiency meter),
  power outside in the rev colours, torque inside in violet, lighter to the outside, a bright line on each fill's top
  and a white mark at the most this drive; power large and torque under it, left of the bands.
- Fullscreen map pages: softer text outlines, header lines fading out at their ends, and a thin level bar under the
  oil, coolant and gearbox temperatures on Trip & powertrain.

## 0.9.151

- No brief black screen after a setting changed on the app's pages: the head unit's settings screen gets the
  settings only while it is open.

## 0.9.150

- Fullscreen map: the cut-outs on the owner's photos (2026-12-09): cut-out 1's corners 40 px, cut-out 2's 20 px,
  cut-out 3 at y 582, cut-out 4 at y 300 with 34 px corners, and a new cut-out 5 bottom right (x 1411, y 567,
  160 × 70, 30 px corners).
- Map editor page: the map drawn again only when its shape changes, less work while the page is open.

## 0.9.149

- Developer options: **Map editor page** adds a Map editor page: the cluster drawn small with the map and its cut-outs;
  the edge stepped by touch or the controller; cut-outs 1 to 6 chosen by number or a tap, moved by a tap where they
  should go, nudged and sized 2, 10 or 40 px at a time, removed and added; **Reset all** back to the defaults. The
  cut-outs' code (`CUT 1:x,y,w,h,r …`) is shown there, with **Grid layer** and in the log, beside the edge's.
- Map editor: **Draw** has a finger draw lines on the cluster (smoothed round), **Show on cluster** shows them over
  the fullscreen map; each line is written to the log, to send in.

## 0.9.148

- Developer options: **Map edge** (all, left, right, top, bottom) moves the fullscreen map's edge out or in, and
  **Map corner** (left, right) makes its top corners rounder or flatter, live on the cluster. With **Grid layer** on,
  the edge's code (`EDGE x… y… w… h… r… rr…`) is shown over the map and written to the log, to send in for a new
  default.
- Grid layer: its lines are fainter.

## 0.9.147

- Fullscreen map: the map's edge is that of 0.9.145 again; **Map edge** is gone.
- Fullscreen map: **Turn card** (off by default) shows waze-on-cluster's turn card over the map; needs
  waze-on-cluster 0.16.2.

## 0.9.146

- Fullscreen map: **Map edge** **Wide** (the default) has the map nearer the dials' numbers, on the owner's line by
  the speedometer's 40, 60 and 80 and up to under the top numbers; **Narrow** keeps the edge of 0.9.145.
- Fullscreen map: **Speed limit cut-out** off has the map over BMW's speed limit signs, bottom left.

## 0.9.145

- HUD: the real speed from 100 km/h is squeezed a tenth narrower still, further from the speed-limit sign; up to
  99 km/h it is drawn as before.
- Log page: needs waze-on-cluster 0.16.1, whose QR code works again with Wi-Fi CarPlay connected.

## 0.9.144

- HUD: the real speed keeps its height when its digits are wider than its place (the car's BMW font, from 100 km/h):
  it is squeezed across to fit instead of drawn smaller, clear of the speed-limit sign.

## 0.9.143

- HUD: the real speed shrinks to fit its place when its digits are wider (the car's BMW font: from 100 km/h), so it
  no longer runs under the speed-limit sign.

## 0.9.142

- The car's own BMW font for the app's text (the cluster, the HUD and its screen) where the Cluster renderer 0.9.12
  has copied it from the head unit; Lithuanian's letters included. Each size is made the first time it is drawn and
  kept, so only that first draw costs time. Without the font the app's own fonts stay.

## 0.9.141

- Fullscreen map: while the cluster lists a Check Control message, its pop-up shows through the map at the bottom
  middle (where BMW draws it, from vucko-adv/apps' Zeiger), and the map comes back whole when the message goes.
- Maps page: when the cluster renderer keeps Cluster functions off the display until the next ignition cycle (its
  layers kept restarting the cluster), it says so in place of the map's state; the log says why.

## 0.9.140

- Fullscreen map, media widget: at a song change the last album art stays until the new one is ready, so the
  square no longer goes blank in between; a song without art clears it.

## 0.9.139

- Maps page: when a tool Cluster functions needs is missing or too old (Cluster renderer, Waze on cluster, Controller
  gate, Turn View), it says which, with its version, and what to do in the Store, in place of the map's state; the
  log names it too. Nothing shows while all is well.
- Requires Waze on cluster 0.16.0, numbered past robertnisipeanu's 0.15.2, so a car with that one gets this
  repository's.

## 0.9.138

- Fullscreen map: the shades under the page and the speed stop where the map does, with the map's own soft edge, so
  BMW's dials around it are no longer darkened.
- Fullscreen map, Now playing: no timeline on the radio (the head unit says it has no time; CarPlay's, still sent
  from the background, was shown instead). The bar moves every 2 seconds.
- Turn View (turn-view 0.8.7): switched off, it draws nothing in the fullscreen map's place on iDrive 7 (it drew its
  dark shade and "Turn View is off" over the map and the dials' numbers); iDrive 8's picked widget still says it is off.

## 0.9.137

- The app's screen draws again for the car's samples only on its Display page, at most 4 times a second: each sample
  (speed and engine speed, tens a second) drew whatever page was open again, 8 to 56 ms each (most of the 40 % of a
  core a CPU report measured with the screen open).
- Fullscreen map, Tyre pressure: each tyre's temperature beside its corner's name, when the car sends it
  (TPMS statusTyreTemperature, read with the pressures; a change drawn only when a whole degree changes).
- **Turn View: the camera unit asked itself** (IterioDev's Turn View 1.7.3, turn-view 0.8.6 with their camera build of
  tool 0.11.1): when the head unit's camera service gives no front view and the camera unit is off, the front camera
  is asked of the camera unit (XView3D changePerspective, DR_ACTIVE then DR_STANDBY, view 1 then 5); the path that
  worked is remembered (camreq.json in the app's data) and the camera unit put back off when Turn View stops. The
  cluster also shows the camera unit's DR_STANDBY picture. Never asked over a parking view, a crash recording or
  another app's camera view (Drive recorder's all-cameras view 7 is now left alone instead of counted as the front:
  the cluster draws no front camera from it); view 7 is no longer asked. Side view, the kept claim and the parking
  view giving the camera back work as before. Not yet tried on a car.

## 0.9.136

- Fullscreen map, Now playing: the song's time still changes each second, its bar moves every 5 seconds, less work for the head unit.
- Fullscreen map: the shade under the speed as wide as the number shown, one, two or three digits.

## 0.9.135

- Fullscreen map: the shade under the speed reaches further left, past its first digit at 100 km/h and over; it and the page's shade fade out more softly.

## 0.9.134

- Green light: until the camera's codes are learned on the car, a light it could be wrong about is not shown, so a green no longer shows as red.

## 0.9.133

- Fullscreen map, Now playing: the page back where it was before 0.9.129, clear of the rev counter; the music note in the middle of its tile.

## 0.9.132

- Fullscreen map: the speed's digits are whole and upright again, without bits of other digits.

## 0.9.131

- Fullscreen map: the page on the right stays during a phone call.

## 0.9.130

- Maps, CarPlay: Zoom goes 100, 75 and 57 % (57 % the widest screen CarPlay takes here), with waze-on-cluster 0.14.38, which the app needs. A zoom chosen before is taken as 75 %.
- Fullscreen map, Now playing: the shade under the song is black again, whatever the cover.

## 0.9.129

- Fullscreen map, Now playing: the cover or music note, the song and the timeline sit in the middle of the right dial's opening.

## 0.9.128

- Maps, CarPlay: the zoom reads as a map zoom, 100 % the standard map and - going to 80 % and 67 % to show more of it; a zoomed-out map no longer asks for Reinstall patch.
- Fullscreen map: the speed's digits keep their places, each as wide as the widest digit, so a changing last digit no longer moves the others.

## 0.9.127

- Fullscreen map, Now playing: the see-through shade under the song takes the colours of its cover (dark tones of its two main colours, as in T3RRORTOAST's Afterglow) instead of black, as see-through as before so the title and the map stay readable; a grey or black cover keeps the black shade.

## 0.9.126

- Fullscreen map, Now playing: a Bluetooth or USB song's picture stays until the next one comes, so it no longer goes blank between songs or for a moment while one plays; a new song without its picture asks the centre screen for it again after 1.2 and 1.8 s.
- Maps, CarPlay: Zoom - and + (100, 125 or 150 %). - shows more map: CarPlay draws a larger map at the same detail and the cluster shows it smaller, so street names and icons get smaller too. It takes effect when CarPlay next starts (waze-on-cluster 0.14.37, which the app needs).
- Gearbox oil: a car whose broadcast sends a gearbox oil temperature that never changes gets it from the gearbox unit (22 6000 or 22 DA12) instead; when that does not answer, the broadcast's value stays.

## 0.9.125

- Fullscreen map, Now playing: the radio shows its station and its text, with the station's logo; every source shows the picture the centre screen shows, CarPlay's album art where there is none.
- CarPlay's patch puts the car's arrow in the middle of the cluster map (waze-on-cluster 0.14.36, which the app needs), with waze-on-cluster's turn card at the top of the map.

## 0.9.124

- The head unit gives the app 192 MB of memory and 60% of a core, as for other apps: with the fullscreen map and the HUD on, it ended the app at 150 MB and the map started again.

## 0.9.123

- The cluster renderer's quarantine of an app whose layers keep restarting the cluster (cluster-render 0.9.8): the app stops sending to it while quarantined, and starts again when the connection comes back.

## 0.9.122

- Fullscreen map: the cruise control, the speed limiter and the steering assistant shown above the speed as BMW's
  cluster shows them, from the cluster's own display data: the cruise control's symbol (a slanted bar and a
  speedometer), the limiter's with LIM, the set speed, the distance kept to the car in front as BMW's bars (1-4, set
  with the distance buttons) and the steering wheel. Green while it acts, grey on standby or while the accelerator
  overrides it, red when too close.
- Fullscreen map: the page on the right steps aside while a call rings, is on, is dialled or is held, so BMW's call
  card shows whole.
- The car's kind told by itself (petrol or diesel, plug-in hybrid, electric; from its driving modes, the engine and
  eDrive's battery data) and kept: the battery's readings not offered on a petrol or diesel car, the engine's (oil,
  coolant, boost, revs, gearbox, fuel) not on an electric one; an electric car's Trip page shows its range and charge.
  The idea from Hyperionism's idrive7-cockpit-plus.
- Fullscreen map: no layer over BMW's gear window (the D, bottom right), which makes the cluster black out a box: the
  page's shade and the grid layer end above it, and any layer over it is not made (logged).
- Fullscreen map: each layer sends the renderer only the box that changed since its last draw (the whole layer when
  most of it changed), as the HUD does: less to copy and upload when a digit or the song's time changes.
- Fullscreen map: the speed drawn by the renderer from a font of its own (text layers), not as a picture from the
  app: less work for the app each time the speed changes. The picture as before on a renderer without text layers.
- Fullscreen map with **Speed** off: the map stays fullscreen with the left side clear (it closed the fullscreen map
  before).
- Fullscreen map's shape on the cluster's own lines: clear of the speedometer's and the rev dial's numbers, the speed
  limit signs and eDRIVE; the top left corner a straight line past 100 and 140; the map a little smaller, so more
  roads show.
- **Hide logo on the cluster**: the black cover only above the map's top edge, never over the map.
- Fullscreen map: the BC button turns the page when let go, and not at all when held a second or longer (BMW's
  trip reset).
- Trip & powertrain page: two columns, three rows (three columns ran the average into the range).
- Settings: **Developer options** last, with **Grid layer**: a pixel grid over the cluster with the map's outline, to
  mark where the map should end.
- Road page: Raslin777's Road Sight 0.9.8. The camera's distances to road users are measured against the car's own
  speed (parked and stopped road users come nearer as fast as the car drives) and corrected once the app is sure,
  the scale kept for the next drive. The car park the car is in is drawn from the downloaded map (fetched with the
  roads for the squares near the car). The map keeps within its 12 MB, the squares furthest from the car removed
  first when one does not fit.
- Road page: the downloaded map is left out by the memory the app really holds (the JS heap and its buffers), not the
  process's size, which never falls again: the map comes back once memory is free.
- Cluster renderer 0.9.5 or later (the map's shape uses its six cutouts and its own top right corner).

## 0.9.101

- Fullscreen map: the speed and the pages in lettering near the cluster's own (Barlow, SIL OFL), Europe's Latin
  letters (ė, é ...) in it too. Now Playing's timeline as BMW's own media widget's: a blue bar to where the song
  is, its end slanted, a thin light line on after a small gap, the time played over its end.
- With Waze's map on the HUD only, the cluster's info bar shows alone in place of BMW's map; with **Info bar** off,
  BMW's map stays.
- The cluster's info bar sits higher: 10 px over the small map, 16 px on the fullscreen map, clear of BMW's
  notices.
- The fullscreen map's song timeline is drawn once a second: the HMI's and CarPlay's times no longer move its
  second back and forth.

## 0.9.100

- Car data is read only while something shows it: engine speed, temperatures, torque, boost, the speed and the gear
  each while a HUD or info bar reading, the HUD's gear or speed, Auto, the warnings, a fullscreen map page or the
  green light uses it, and all while the app's own screen is open. The car stops sending the rest (20 s after it is
  last used), which saves work for this app and BMW's SOME/IP service.
- Slow readings (temperatures, battery charge and electric range, tyres, gearbox oil, fuel range, clock, drive time)
  are taken every 5 s, and the HUD and the info bar are looked at once a second while nothing fast shows.
- Fullscreen map: the Power page moves about 13 times a second.
- Display page: the info bar's preview draws again on the head unit (an arrow on a cold temperature stopped it, with
  an error in the log at every picture).
- Road page: while the app nears its memory limit the downloaded map's roads are laid out over a smaller area (from
  115 MB), or left out (from 130 MB), so the head unit does not end the app; a line at the foot says when the
  fullscreen map is on, as the page can be slow then.
- The green light and its map check run only while the green light is switched on for the HUD or the cluster.
- HUD gear: always white (R amber); the red from the shift point is left to Redline's shift lights. Engine speed is
  then read for the gear only on a car that does not send its gear.
- Fullscreen map: only the page on screen reads its data (Power & torque: engine speed, torque, the sport display's
  power; Trip & powertrain: the fuel used and the gearbox unit's oil temperature), so with Now Playing on screen none
  of them is read; the power and torque most are marked while their page shows.
- Fullscreen map: Speed (Off | Km/h | Mph, Km/h by default) on the Display page; Off leaves out the number, BMW's line
  over it and the shade under it.

## 0.9.99

- Fullscreen map: the cut-out bottom left follows the owner's red line round BMW's speed limit signs in four steps
  (from the speedometer's km/h over the signs, two steps down to the info bar), faded over 28 px; on the right the map
  reaches the rev dial's inner rim, with a rounded cut-out at eDRIVE (Cluster renderer 0.9.4).
- Road page: less memory, so the head unit no longer ends the app soon after the page opens (it did at 170 to 182 MB,
  over the app's 150 MB): the map's roads round the car take about a quarter of the memory they did.
- Road page: the vehicles' pictures are made about a third faster (the same picture), and the page is drawn up to 15
  times a second while a picture is quick, fewer while it is slow, so it keeps to about a third of a core.
- Fullscreen map and HUD: their layers are drawn on the same canvases again instead of new ones each time (less work
  for the memory's clean-up while driving).

## 0.9.97

- Fullscreen map: the soft bite round BMW's speed limit signs again, a little higher and wider than before 0.9.96, so
  the next sign is only just under the map's edge and its distance beside it shows.

## 0.9.96

- Fullscreen map: the cut-out bottom left follows the owner's line: from the speedometer's km/h up over BMW's speed
  limit sign, then a step lower to the info bar, and the map ends close to it instead of fading out far around it
  (Cluster renderer 0.9.3).

## 0.9.95

- Turn View and Side view: the camera asked of the car's camera unit is given back when the head unit shuts the app
  down (an update, too much memory, the car switching off), before the app exits, so BMW's own camera views do not find
  the unit still in Turn View's view ("Camera failure").
- Turn View and Side view: while a parking view shows (reverse, the automatic camera) nothing is asked of the camera
  unit and Cluster functions' claim on it is given back; the side or front camera is asked again once the parking view
  ends. While the camera unit is not ready (still starting, or its camera service gone) Side view asks three times and
  then waits for it, instead of claiming the camera anew every 10 seconds.

## 0.9.94

- Road page: less memory (the head unit has ended the app at about 180 MB, each time soon after the page opened). It lays out only the roads
  within 3 km of the car, not every road of the squares round it; a square downloaded nearby no longer lays them all
  out again (that was the lag while squares came in); the green light keeps only the squares' traffic lights; the
  wrong-way check uses the roads laid out already.
- Road page: drawn 10 times a second, so the maps keep their share of the head unit's processor.
- Fullscreen map: the bite bottom left follows the owner's outline: higher over the speedometer's foot, and across to
  the info bar (Cluster renderer 0.9.2).
- Fullscreen map: BMW's own map no longer shows round Waze's edges: the cluster's map slot is kept black under it.

## 0.9.93

- The Display page opens again (it stopped at the green light's line about the camera codes).
- Less memory: the Road page and the green light's map check share the map squares they hold, and the green light
  sees squares downloaded since the app started.

## 0.9.92

- Road page: level crossings (a gate where they have barriers, a locomotive where they have none) and a roundabout
  sign where the road enters one, from the downloaded map. Squares downloaded before show their crossings once
  they are fetched again.
- Road page: Wrong way on a motorway: driving against a motorway carriageway's direction for 3 s above 20 km/h,
  where the map is downloaded, shows a no-entry sign and Wrong way over the top of the picture.
  Both after giuseppesalatino-boop's driving-assistant (mgu-apps, MIT).

## 0.9.91

- Green light alert, from the front camera: the light in front of the car is the one shown, picked by where the
  camera sees each light (nearest the car's line, a plain light before a turn arrow, none of a cross street's);
  where the Road page's map is downloaded, a camera light counts only where the map has a traffic light ahead (no
  more lamps or signs taken for a light). The camera's colour codes are learned on the car (Camera codes: learned on
  the car, the default): its green and red from the light the car moves off at, twice; until then green 3 as before.
  Ideas from Raslin777's Road Sight and giuseppesalatino-boop's driving-assistant (both MIT).

## 0.9.90

- Road page: Raslin777's Road Sight 0.9.6. Vehicles as 3D models (a body with wheel arches, a glass cabin, wheels with
  rims, lamps; a van, a bus and a lorry of their own), lit, with their lamps' light on the road; the car's own lane lit
  ahead; distance marks in its lane every 20 m (50 ft); road users the camera loses for a moment (hidden behind another
  vehicle, or beside the car) kept and drawn see-through where they probably are. The models are built one or two
  steps simpler while a picture takes longer than 22 ms to make.

## 0.9.89

- CPU report: no longer restarts the app. It measures without Node's profiler, which could take the app down; the
  busiest processes' threads, this app's own time and how late its timers ran instead of its functions. A tap while a
  report runs does nothing.
- Display page: opens again. Its preview of the info bar stopped it opening in 0.9.88.
- Road page map: the 12 squares nearest the car are kept; the page opened again fetches only those missing (not 12
  more further out each time), and the car entering another square tops up its nearest 12.
- Fullscreen map: the map leaves out BMW's speed limit signs at the bottom, the next limit and its distance too
  (a wider, rounded cut-out).
- Power and torque: the peak's mark holds 3 s, then follows the value again. The scales go to 400 (power) and 640
  (torque) as BMW's own, in the units shown, higher only where this car has shown more (remembered between drives).
- Power (fullscreen map and HUD): from BMW's sport display, as M Vitals reads it: its % of the car's maximum times
  M Vitals' "Max power (100% on sport display)", and the power scale at least that maximum. Without M Vitals (or with
  its power worked out from torque x rpm): torque x rpm. Torque is the car's crankshaft torque, as M Vitals'.

## 0.9.88

- Fullscreen map, Power and torque: BMW's sport-display style: two crescents curved like ")", torque on the left and
  power on the right, filling from the bottom up blue, light blue, purple, pink and red near the top of the scale, the
  drive's most a white mark, the scale's top over each. Drawn by the renderer's GPU (a shader given only the fill), so
  the head unit's processor draws no pixels for them.
- Log page: **CPU report**: 60 s measured, then written to the log (Save logs takes it): every process's and its
  busiest threads' share of a core, what this app drew for the cluster and the HUD (each layer's draws and KB a
  second), and this app's own functions by the time they took.
- Road page: Raslin777's Road Sight 0.9.3: the gap to the car ahead in place of the camera's number, the camera's
  cars ahead only, the lane row as the cluster shows it, and the car's own position for the road ahead from a
  downloaded map (OpenStreetMap): its lanes and arrows, side roads, traffic lights and stop signs.
- Road page map: downloaded by itself while the Road page is open, through the Store's internet (the uplink): the
  squares round the car (about 5.5 by 4 km each, about 50 KB kept) once its position is known, then those the road
  leads into while driving, one at a time; a line at the bottom says how it goes. Nothing runs with the page closed.
  At most 12 MB kept. Only the square asked for is sent, never the car's place. **Allow map downloads for Road page**
  (Settings, on) turns it off.
- Info bar: a new look: thin values (Inter Light) over small letter-spaced labels, thin dividers between the cells, a
  subtle edge round the pill; the kW over a dashed bar (blue, purple near the battery's limit, green recuperating).
  Its size is unchanged. The battery's charge is labelled **BATTERY**.
- Info bar: **Engine speed** and **Boost** are gauges like the kW: the value over a dashed bar (the engine speed's
  amber and red where the shift point and the redline are).
- Info bar: oil, coolant and gearbox oil have a small arrow up while warming up (cold, the engine running); too hot,
  the value is red and its cell pulses red for the first 6 s (a warning taking the bar over too).

## 0.9.87

- Requires Waze on cluster 0.14.29 and with it the Cluster renderer 0.9.0 (this repository's, with the full-screen
  map's shape and faded edges): a car with robertnisipeanu's 0.8.x renderer gets it with this update.
- Battery kW usage: a light touch of the pedal or the brake no longer shows a jump (100 kW, or 50-70 kW recuperating)
  for a second: a value far from the battery's last reading shows once a reading agrees or it holds 1.5 s.
- Fullscreen map: **Hide logo on the cluster** works with it on: the car's badge (M60i, eDrive) is covered, and the
  map round its cover is black, so the cover no longer shows as a black box over the map.
- Fullscreen map: **Oil and coolant** (Display, Cluster) switches the oil and coolant temperatures in the corner off.

## 0.9.86

- Auto readings (HUD and cluster info bar): the eDrive readings (kW and electric range) come in only while there is
  electric range left; with an empty battery the readings chosen by hand stay, so the last of them (e.g. Coolant) is no
  longer replaced by "EV 0 km".

## 0.9.85

- Full-screen map: the map's picture is cut from Waze 1052 px wide (was 1054), a multiple of 4, so waze-on-cluster can send it
  packed (less CPU and smoother).

## 0.9.84

- Full-screen map: the map shows in the owner's outline (an oval with rounded corners, less a soft bite round BMW's
  speed limit sign) with soft edges, and the dials' numbers on both sides stay clear of it (with Cluster renderer's
  shaped hosts; a soft-edged rectangle with an older one).
- Full-screen map: the shade under the page on the right follows what the page draws (text, art, bars), round and
  soft at its edges, in place of a square; the shade under the speed is small and round the number.
- Full-screen map: Turn View and Side view show their camera in the map's place, its shape and size, with the speed
  kept and the page gone meanwhile; the fullscreen map no longer turns off for them. Side view shows the camera of
  the turn signal's side (not the front one) and comes on faster.
- Full-screen map: BMW's media and call pop-ups show over it (Cluster renderer's conf gives way to them on the
  panel), instead of flashing BMW's screen and going.
- Full-screen map: No widget (the map alone) as a page; the BC button (bit 0x40 of the indicator stalk's buttons)
  goes to the next page or dismisses an alert; Trip shows oil, coolant and gearbox temperatures with the average
  and the range; Power & torque's bars follow the car smoothly.
- Full-screen map: nothing of it stays subscribed while the car is locked and left, so the car can sleep; the log
  says why the map went off.
- Info bar: on the fullscreen map it sits low in the middle of BMW's bottom strip; with every item switched off it
  goes.
- Side view's copy listens to the camera only while a turn signal is on or a side shows (about 17 % CPU less).
- Now Playing: quotes and invisible marks the cluster's font lacks no longer draw as '?'.

## 0.9.83

- Full-screen map: no gear number by BMW's D any more. Any layer there left a black box over the right-side page
  in D (and sometimes S or M) until the next D/S change; BMW's own gear and the HUD's still show it.
- Full-screen map: Waze reaches up to the top edge of the cluster, over BMW's logo and picture there (the eDrive logo
  no longer shows through above the map).
- Full-screen map: the tyre alert shows only with the Tyre pressure & alerts page on. A tyre counts as low at 0.5 bar
  under its target (was 0.3; red at 0.8; the HUD and info bar warning too), and once the BC button dismisses a tyre
  or gearbox alert it stays away for the rest of the drive.
- Full-screen map: waze-on-cluster's packed upload is asked of its root helper (waze-on-cluster 0.14.28), which owns
  features.conf; the app could not write it.
- Road page: parked, it says lanes and cars show while driving (the front camera sends them only then).
- The BC button: the indicator stalk's buttons are logged as the car sends them, to find the BC button's signal
  (the cluster's selection stays invalid on some cars).

## 0.9.82

- Full-screen map: Waze fills a lens from dial to dial whose edges fade softly into BMW's picture (with Cluster
  renderer 0.6.27; hard edges with an older one), in place of the windows cut in it.
- Full-screen map: turns on waze-on-cluster's packed upload for the hosted map (its features.conf, never over a line
  the owner set), so it moves more smoothly from waze-on-cluster's next start.
- Full-screen map: the log says each gear shown and whether its number is drawn.

## 0.9.81

- 0.9.78 to 0.9.80 went out with 0.9.77's code: this one carries their changes.
- Full-screen map: Waze fills the cluster between BMW's dials, under the turn signals; BMW's dial rings, their numbers
  and Check Control pop-ups show through windows cut in it. BMW's needles are under the map.

## 0.9.79

- Full-screen map: the BC button dismisses a tyre or gearbox warning with a single page shown too; the speed is
  drawn without the grey tile; the gear number sits next to BMW's D and shows only in D, not in S or M.
- The HUD and the info bar no longer stop on a song title cut to fit (a Node call the car doesn't have).

## 0.9.78

- A new song's name shows for 10 s on the HUD and the full-screen map.

## 0.9.77

- The demo car data runs only while demo is on: no 20-times-a-second timer in the background otherwise.

## 0.9.76

- The HUD's readings, the info bar and the other layers on the cluster and the HUD send only the part of their picture
  that changed (a knob, a digit): about a sixth of the bytes on the link to the cluster, which the map shares.
- The Road page reads its services' values without working out their rates each frame: a fifth less work a frame.

## 0.9.75

- Display page with the iDrive controller: both Cluster and Head-up display can be picked (the one picked kept its
  place), the knob goes through the info bar's and the HUD's readings row by row and the list scrolls to the row it is
  on (no stop on the scroll bar), and a switch's row is one stop.
- The Road page draws its scene 15 times a second (it took a frame each time the renderer could: about half of one
  core).

## 0.9.74

- Road page: Raslin777's Road Sight 0.8.0. It draws two lanes on each side with their direction, and the lanes and
  arrows of the navigation's lane row before a turn. It no longer draws cars that aren't there in your own lane.
- Nothing of ours stays on the cluster or the HUD once the car is locked and left (the fullscreen map, the info bar,
  the HUD's readings), so a map left up at switch-off can't keep the car from sleeping.

## 0.9.73

- Fullscreen map: a hybrid's charge (SOC) in the bottom right corner, off BMW's charge dial.

## 0.9.72

- Fullscreen map, in Cluster+'s design (chyiz/idrive7-cluster-plus): the pages the BC button changes are Now playing
  (the album art over a blurred backdrop of it, the time left over a slanted bar), Tyre pressure and alerts (the four
  tyres round the car; a low tyre or a hot gearbox shows its alert until the BC button dismisses it), Trip and
  powertrain (fuel now and on average, ranges, gearbox oil, drive time) and Power and torque (bars filling upwards),
  drawn over the map with no card. Also the gear next to BMW's D, the oil and coolant bottom left and a hybrid's
  charge bottom right. None of it shows with the fullscreen map off.

## 0.9.71

- Fullscreen map, over the cluster's Map view with BMW's own dials, turn signals and bottom strip: the car's real speed
  (the info bar's) in place of BMW's speed on the left, and in place of BMW's widget on the right a card the BC button
  changes: the song with its album art and timeline, the tyres against their target, power and torque bars, and the
  fuel used now (with Live Data's learned figure) and on average. The info bar stays.

## 0.9.70

- Fullscreen map: the Waze map in the cluster's Map view, between BMW's own dials (speed, engine speed, fuel and
  temperature) and over BMW's bottom strip, in place of a cluster of its own; Hide logo on the cluster is off while it
  is on (its cover showed as a black box in Map view). Its pages (song and album art, tyres, power, fuel use) are gone.

## 0.9.69

- Album art: CarPlay names the art's file before it writes it, so the file is read again until it is there (up to
  about 5 s); when it never comes, the reason is in the log.

## 0.9.68

- Fullscreen map (Display page, Cluster): the Waze map over the whole cluster in place of BMW's gauges and widgets,
  inside a frame with a speed dial on the left and an engine speed dial on the right, each glowing up to its value;
  the car's real speed and the gear in the dials, the turn signals at the top, the range, the time and the info bar
  at the bottom; in the right dial a page the BC button changes: the song with its album art and timeline, the tyres
  against their target pressure, power and torque bars, and the fuel used now (with Live Data's learned figure) and
  on average.

## 0.9.67

- The package holds 0.9.66's changes: 0.9.66 was published with the app as it was in 0.9.65.

## 0.9.66

- Side view switched off: the camera's video isn't taken in, so it uses no CPU (needs Waze on cluster 0.14.27;
  with an older one Side view works as before).
- The Display page: both panels as wide as each other; tap a place, then a reading, and the next empty place lights
  up for the next one; readings the car does not send greyed out; a single HUD reading in the middle of its row.
- The readings' data is looked for less often, and no more once every reading has come.
- Street names on the Road page draw whole in every European Latin alphabet (Lithuanian's ė, ų, ū, Latvian's ķ ...),
  not with "?" in their place.

## 0.9.65

- The battery's charge (SOC) and its kW show on the HUD and in the cluster's info bar again when eDrive is opened or
  started after this app: what is shown is looked at again each second, not only at the start and on a setting
  change, and eDrive is asked for the charge again each time the car is in use after it was locked and left.

## 0.9.64

- A low tyre warning reads "Low tyre pressure: RL: 2.4 BAR" (the label yellow, each low wheel white, its pressure
  red; with three or four, BAR once at the end), on the HUD and in the cluster's info bar, clear of the turn
  signals; then the chosen items come back. Other warnings (oil, coolant, gearbox oil too hot) show
  in the cluster's info bar too while they show on the HUD.
- A new look: tabs, buttons, choices and status labels in normal case ("Display", "Patch", "Unavailable"); the chosen
  tab and choice lit from below with a glowing line, buttons with smaller corners and thin edges; a picked reading or
  phone a sweep of the theme's colour with a glowing mark at its left.
- Section headings in normal case ("Info bar", "Phone maps"); a pressed button lights up with a ring spreading
  from it.

## 0.9.63

- Road page: the road as the car's cameras and sensors see it (lanes, road users, signs, the traffic light, parking
  sensors), from Raslin777's Road Sight. It listens to the car only while the page is open.
- Green light alert: the camera's colour codes are set per car under the alert's switch (tap the line): green 3 (the
  default), or green 2 and red 0 (as Raslin777 matched on a G12). The line also lists the codes the camera sent.
- HUD: a warning (a low tyre, oil, coolant or gearbox oil too hot) shows centred in the info bar, then the chosen
  readings come back.
- HUD: Song name (off by default): when the song changes, its title over its artist, centred in the info bar, for 15 s.

## 0.9.62

With cluster-render 0.6.25 (robertnisipeanu/idrive-apps' 0.8.16-0.8.18: the cluster keeps the map and the HUD on
screen on iDrive 7, and a drive starts within the remembered upload limit) and waze-on-cluster 0.14.24 (a picture for
every frame again).

## 0.9.61

Traffic light alert, front camera: a green light no longer flickers to yellow or red, and reds are no longer shown as
yellow. The camera reports every light in view, each with its own id (other lanes, turn arrows), and its colour numbers
for red and yellow are not documented and differ from car to car. So the alert now trusts the camera only for green and
no-light (the same across cars): a lit non-green light shows red, not yellow, and a non-green light seen right after a
green is taken as another light, leaving the green ahead shown. A car's true yellow and red-and-yellow still come from
BMW's own traffic-light signal where the car provides it.

## 0.9.60

eDrive's readings (kW, battery charge, electric range) come back after a head-unit restart: while they are chosen
for the HUD or the info bar, eDrive is asked for the charge 15 s, 30 s, 1, 2 and 4 minutes after the start, about
12 s each time, and no more once it answers. (Its shared file is gone after a restart, and eDrive writes it only
once asked: neither app started it.)

## 0.9.59

The car locked and left stops the gearbox reads again: the car's VehicleCondition is in the app's signals (0.9.56 asked
for it without, so the reads went on).

## 0.9.58

With waze-on-cluster 0.14.22 and cluster-render 0.6.24 (robertnisipeanu/idrive-apps' faster, lighter map; Android Auto's geometry by a redirect).

## 0.9.57

Less processor time: the HUD's layers are drawn 12.5 times a second, on the HUD's own tick, not at every engine speed or speed sample the car sends (about 64 a second with the engine speed bar shown): measured on a computer with the car's samples at 50 a second, 139 layer updates in 10 s instead of 639.

## 0.9.56

The car can sleep with the gearbox oil on the HUD or the cluster: the gearbox unit is not asked while the car is locked and left (parked or standby, nobody in it). Its broadcast stops when the car is switched off, which is when the unit was asked instead, every 5 s, keeping the car's buses awake.

## 0.9.55

The map patch's Status words of waze-on-cluster 0.14.21: Built in (a cluster that shows the CarPlay / Android Auto map itself), Removed (turned off with Remove patch), and why a car is not supported (no cluster display, this cluster, this CarPlay or Android Auto version), in every language.

## 0.9.54

The cluster renderer's client from cluster-render 0.6.23 (a hosted map can be hidden rather than drawn on its own slot).

## 0.9.53

Less CPU (it was the head unit's busiest process at about 35 %): the cluster's info bar is looked at 5 times a second
instead of 12.5 and drawn again only when a number it shows changes (kW in its shown steps, engine speed in 50s); the
HUD still 12.5 times a second, its bars drawn again only when they move 1 % of their range; eDrive's file is read when
it changes (watched) and once a second besides, not 10 times a second.
Cold is blue up to 70 °C (oil, coolant, gearbox oil; it was 50 °C), on the cluster's info bar and the HUD. The log
no longer fills with the camera service that is never offered on its own (asked once) and with the hidden settings,
which have no component.

## 0.9.52

The traffic light from the front camera: code 0, which the camera sends with no light ahead, is no light (it showed
red); a light counts only while the car is at walking pace, once the camera has reported the same colour for 0.3 s,
and shows only while the camera keeps reporting it (5 s after the last report) instead of 2 minutes; code 2 is
yellow. The app stays on the Store's renderer where idrive7-apps' own renderer runs too: its kit's spec is
spec.json, so mgu-render no longer takes it for an idrive7-apps app and sends it to that renderer (the drops).

## 0.9.50

The Maps page draws whole again with a long map status (Cluster map: Unavailable): shortening it used a string
function the head unit's Node 8 does not have, so every frame stopped after the status, without its buttons and
without touch.

## 0.9.49

Each tap and controller input is answered to the renderer, also one that leaves the page as it is (a greyed-out
button): mgu-render no longer takes the app for one not acting on input and hands the screen to the HMI for 10 s.

## 0.9.48

Android Auto's Patch, Remove patch, Zoom and the turn card can be changed while another change waits for the next
head-unit start, and take effect then (waze-on-cluster 0.14.14), from robertnisipeanu/idrive-apps.

## 0.9.47

The cluster renderer's client from cluster-render 0.6.18 (text layers, layers over a scene file).

## 0.9.46

The Display page's info bar readings share the room down to the panel's foot: fewer of them (no hybrid battery)
taller with larger names, more of them smaller, so they always fill it and never run past it.

## 0.9.45

The cluster renderer's client from cluster-render 0.6.17: the HUD map's frames go through shared memory where the
renderer takes them.

## 0.9.44

Android Auto's Status says when boot recovery removed its patch because Android Auto crashed (`Removed — Android Auto
crashed`), from robertnisipeanu/idrive-apps' 0.6.15; other restores keep `Removed — head unit kept restarting`.

## 0.9.43

The traffic light: the camera's lights count only once the car has driven since it was started (a parked car's
camera, just started, could show a red light that is not there). Auto on the info bars adds its readings to the ones
chosen, in the places of the last of them, instead of showing only its own. The Maps page's map and HUD states stay
inside the panel, cut with an ellipsis when long.

## 0.9.42

The Display page's Cluster / HUD bar and the info bar's readings are bigger (a long name a little smaller rather than
cut); in every bar of choices (Show on, Cluster / HUD, Near a turn / Always) the ones not chosen are boxes with an
edge, so each reads as a button.

## 0.9.41

New look, the same functions: the selected page has a short line under its name; buttons with round corners, filled
in the theme's colour when chosen, with dark words on Ice White and Night Amber; Cluster / HUD, Show on and Turn
View's Near a turn / Always as one bar each. The Display page's switches have an icon each and a thin line under them,
across the whole panel; the readings to pick are numbered in the order they show, the lines after their heading say
how many are picked, and Auto is a switch next to it with what it does. Maps lists CarPlay and Android Auto with
their patch's state (a tap picks one for the buttons under them), and the maps' state as small pills, green while
showing. Headings have a short bar in the theme's colour; picked readings glow in it; a pressed button lights up and a
switch slides; the pictures are dark screens with grey roads.

HUD: **Warnings take over** (Display page, HUD) switches off the warnings that take the info bar over.

Green light alert: the camera's lights in any colour but green show red (at a stop: red, or red and yellow), not only
the one code taken for red, so the red shows while waiting and the green after it gets its GO; each code a car's
camera sends is in the log once ("camera colour code").

## 0.9.40

The cluster's info bar has Auto too (its last button on the Display page's Cluster tab): engine speed and boost while
revving, oil and coolant while cold, the battery's kW and charge on the battery, else the items chosen by hand, the
same situation as the HUD's Auto.

## 0.9.39

HUD: the gear and the Engine speed slider flash from 300 rpm under the redline. The info bar has Auto, the reading for
what the car is doing (revving, cold oil, on the battery; otherwise the readings chosen by hand), and a warning takes it over for 20 s when it
starts: a low tyre, or oil, coolant or gearbox oil too hot.

## 0.9.37

HUD: the Engine speed slider is coloured by zone, white, then yellow, then red from 700 rpm under the engine's
redline (petrol or diesel, read from the car), the red starting lower while the oil is cold and climbing as it warms;
the gear turns red from the same point. After WoodyCode23's HUD (woody-apps, GPL-3.0).

## 0.9.36

robertnisipeanu/idrive-apps' Maps on cluster 0.6.13 and 0.6.14: CarPlay's and Android Auto's Status says why a patch
failed, in the words the conflict uses, and a build waze-on-cluster cannot patch shows its reason instead of
"Untested version". Requires waze-on-cluster 0.14.6.

## 0.9.35

The cluster renderer's client from cluster-render 0.6.13, which knows its `preload` and `others_fps` layer
fields; the app itself is unchanged.

## 0.9.34

Side view: the camera shows on the cluster only once the camera unit shows the side asked for (read back 0.3 s after
the request, then every 0.5 s), so its own all-cameras view at the car's start or the front view never flashes up; a
side not given after 3 requests (the camera unit restarted, or ignores the request) gets the camera claimed anew; a
claim a stopped copy of the app left (a Store update) is given back at the next start.

## 0.9.33

Turn View takes the camera as it is when it already shows the front camera in a view of several (Drive recorder's
all cameras): it no longer asks for the front camera alone, which kept Drive recorder from recording ("all cameras
asked 3 times, the ECU stays at view 1").

Side view shows the side camera: waze-on-cluster's second copy (waze-on-cluster 0.10.15) draws the camera unit's
video while a side shows, the cluster map leaving it meanwhile; IterioDev's camera tool shows only the front or rear
camera, so the picture stayed black. The camera is asked for without Turn View's tool. Without waze-on-cluster
0.10.15, Side view says "Update Waze on cluster".

## 0.9.32

robertnisipeanu/idrive-apps' 0.6.12 (waze-on-cluster 0.10.12 here): the safe area CarPlay keeps its guidance in is
504x368 at (286, 72) again, as before 0.9.30; from the next head-unit start.

## 0.9.31

- **Turn View shows near a turn, or always** (turn-view 0.8.1): the choice of showing it with a turn signal is gone;
  a car that had it chosen shows it near a turn.

## 0.9.30

- **Side view** (Display page, Cluster): while a turn signal is on, that side's camera in the cluster's map area, kept
  1.5 s after the signal; hazards show nothing. Only while Turn View is off, so the two never take the camera from each
  other (turn-view 0.8.0).
- **Turn View: the turn sign** (turn-view 0.8.0, IterioDev's): near a turn three blue chevrons, like a curve sign,
  stand just past it and point the way, fading in from 100 m and growing as it comes; nothing while driving straight.

robertnisipeanu/idrive-apps' 0.6.11 (waze-on-cluster 0.10.11 here): Apple Maps and Google Maps keep their arrival
time, road names and turn card inside the part of the cluster map you can see, from the next head-unit start.

## 0.9.29

- **Turn View: when it shows** (turn-view 0.7.5), on its page: Signal or turn (a turn signal on or the turn
  near), Turn only, or Always, each in Map view.
- **Turn View as IterioDev's** (turn-view 0.7.5): the turn card (arrow and distance) back on the cluster, and the
  arrows on the road drawn up to about 50 m ahead, so their bend into the turn shows from there.
- **Turn View comes up faster:** the front camera is asked of the camera ECU as soon as the cluster wants it, not
  5 s later, and checked every 0.5 s.
- **The HUD map's brightness sent once when the renderer comes back**, not again with each of its first statuses.
- Diagnostics (waze-on-cluster 0.10.9): the load line names the app each busy `node` process runs
  (`node:robertn_store[745] 44%`).

## 0.9.28

- **Waze's turns on the HUD and the cluster taken out again** (waze-on-cluster 0.10.7): they were read from
  CarPlay's card on the centre screen, so they stopped as soon as another app was in front.

## 0.9.27

- **Turn View without the turn card** (turn-view 0.7.4): the cluster shows the camera and the arrows on the road
  only; the turn and its distance are BMW's own on the HUD (Waze's too).

## 0.9.26

- **Waze's turns on the HUD and the cluster** (waze-on-cluster 0.10.6, from JustAnotherPU's waze-hud): Waze sends
  CarPlay no route guidance, so BMW showed no arrows for it. Its next turn is now read from CarPlay's card on the
  centre screen (the arrow, the distance and the street) and handed to BMW's own navigation, as CarPlay hands Apple
  Maps' and Google Maps' turns: BMW's arrow, distance and street on the HUD and the cluster, and Turn View gets the
  turns too. The distance and street are read with templates made from Inter, a free font close to Apple's: nothing
  to install. Setting "Waze turns on HUD and cluster" (on).

## 0.9.25

- **Traffic light on the cluster and the HUD:** at up to 10 km/h, the light the car sees ahead in its colour (red,
  red and yellow, yellow, green); when it turns green after red, "GO" and BMW's gong (as alexp50's Green Light Alert
  plays it). Gone above 10 km/h. The light's colour is read however the car sends it (a number, a name or a
  { value } object), and any light the camera tracks counts.
- **Turn View only when it helps** (turn-view 0.7.3): switched on, it shows the camera only while a turn signal is
  on or the next turn is near (100 m, and just after it), and only with Map view selected on the cluster; the rest of
  the time the cluster keeps the Waze map, which leaves for the HUD only while Turn View shows.
- **Turn View's turn card smaller and higher** (turn-view 0.7.2): 0.55x, right under the cluster's top badge; the
  arrows bend toward the turn from 100 m.
- robertnisipeanu/idrive-apps' Maps on cluster 0.6.9 and 0.6.10 (waze-on-cluster 0.10.4, cluster-render 0.6.5): the
  cluster map asks CarPlay for its arrival-time card, and a patch written without it is offered again by CarPlay's
  Patch button; the status says "Showing map"; image layers stay hidden until their first complete upload.

## 0.9.24

- **Turn View starts at once:** switched on, the Waze map leaves the cluster first and the camera is asked for once
  the cluster's video is free (at most 3 s), so it no longer shows "Cluster video full" for a while.

## 0.9.23

- **Turn View: the front camera is asked for.** 0.9.22 looked for BMW's SOME/IP builders where the package does not
  have them, so it never asked the camera unit, and the cluster said "No camera" on a car with cameras. The camera
  interfaces are declared in full, as IterioDev's Turn View app has them.

## 0.9.22

- **Turn View** (IterioDev's, with their permission): the front camera in the cluster's central map area with
  navigation arrows on the road and a turn card. A Turn View tab switches it on or off (kept over a start of the car), shows
  the camera, the route and the next turn, and calibrates the arrows. While it is on, the Waze map leaves the cluster:
  to the HUD, or off on a car without one; it comes back when Turn View goes off. Its tool (turn-view) comes with
  Cluster functions.
- Carries cluster-render 0.6.0's client (Robert's latest: layers over a scene file, a scene hosting another target).

## 0.9.21

- **The clock shows the car's time:** UTC from the cluster with the time zone set in BMW's menu (summer time
  included); it showed the head unit's UTC clock, hours off. The zone the car sends goes to the log once.
- **Gearbox oil on cars that do not broadcast it:** read from the gearbox unit, as M Vitals does (ZF 8HP first),
  only while the gearbox oil is chosen in an info bar.

## 0.9.20

- **Fits a smaller screen of the same shape** (an MGU retrofitted to an NBT Evo display, 1440x540): the pages as on
  1920x720, scaled to the screen, with every button; they were cut off on the right, their buttons missing.

## 0.9.19

- **Dimmer at night dims the HUD map only**, 30 points under the brightness chosen (80 % -> 50 %, 70 % -> 40 %, never
  under 10 %); the info bar, turn signals and gear stay as bright as BMW's own speed. The chosen brightness is still
  what the Maps page shows and what is saved.
- **More readings for both info bars:** tyre pressures (the cluster: all four, a low one red; the HUD: the lowest),
  gearbox oil, fuel range, the clock and the drive time (since the car was switched on). Read from what the car sends
  by itself, nothing asked of its units. Their words are English in every language.
- **On the HUD too, oil, coolant and gearbox oil are blue while cold** (under 50 °C), as on the cluster.
- **Display page:** the switches and the info bar's choices take most of the page (three a row, bigger), the pictures
  less; "Traffic-light camera found" is a small line under Green light alert.
- Carries cluster-render 0.5.9's client (Robert's latest).

## 0.9.18

- Robert's latest: the HUD map gives way to BMW's HUD pop-ups (calls, media, lists), never to route guidance
  (waze-on-cluster 0.9.15, cluster-render 0.5.3). Display > HUD: Keep HUD map over BMW's pop-ups (off by default).

## 0.9.17

- **The HUD's info bar** starts a little further from km/h, and the right turn signal moved back inside the HUD's
  edge (from photos in the car).

## 0.9.16

- **The HUD's info bar level with the turn signals**, both arrows in BMW's speed row, the right one further right; the
  readings start right after km/h and fill the space: as large as fits (one reading big), three fit with power and
  torque. Display > HUD calls it Info bar.
- **Battery charge on the HUD** as its number (SOC 49%), no slider.

## 0.9.15

- **The HUD's row, wider**: the left turn signal at the HUD's left edge, left of BMW's speed-limit sign; the gear under
  BMW's km/h, as small as it; the right turn signal at the HUD's right edge. The readings get the space from after
  BMW's speed to the right turn signal.
- **Display page**: the Cluster tab first, then HUD; it opens on Cluster.
- **Up to 3 readings on the HUD** (Display > HUD, n/3), as the cluster's info bar: the one chosen before stays on.

## 0.9.14

- **Info bar**: Real speed (the car's own speed, km/h), offered on the Display page once Settings has **Real speed on cluster** on.

## 0.9.13

- Robert's latest Waze on cluster (0.9.14 here) and cluster renderer 0.5.2.

## 0.9.12

- **Info bar**: only with the map on the cluster; its switch and items are off while the map is not there.

## 0.9.11

- **Info bar**: the kW item is called Battery kW usage on the Display page.

## 0.9.10

- **kW as fast as the car's eDRIVE needle** with eDrive 2.9: eDrive works the battery's power out from the needle, the AC compressor and its readings, and the cluster's bar and the HUD take each new value at once (eDrive's file watched, the bar easing over 80 ms).
- **The kW bars to the battery's limits**: full at the power the battery allows now, each way (from eDrive 2.9), and zero a quarter along: recuperating to the left, driving to the right.

## 0.9.9

- **Display page**: the HUD's picture is cut at its glass with the GPU renderer too (0.9.7's picture stopped the page drawing there), and both pictures are a little smaller, clear of the panel's bottom.

## 0.9.8

- **Info bar** on the Display page shows how many items are on, of the four (e.g. 2/4).

## 0.9.7

- **Info bar** a little lower on the cluster.
- **Dimmer at night** works: the car's day / night signal is now asked for; the HUD's parts at 40 % after dark.
- **Display page**: the HUD's picture stays inside its frame with a big map.

## 0.9.6

- **Info bar**: a dark see-through bar (no tab); its items picked as the HUD's reading, a button each on the Display
  page: kW, battery charge, oil, coolant, boost, engine speed, torque (up to four; kW and charge with eDrive).
- **Green light alert** on the cluster: a smaller traffic light at the top of the cluster's middle.

## 0.9.5

- **Info bar on the cluster** (Display > Cluster, on by default): up to three values in the middle of the cluster, a
  little low, on a grey tab, while the Waze map shows there: the battery's kW with its bar (blue, green while
  recuperating, amber from 60 kW), its charge, oil, coolant (blue while cold), boost, engine speed or torque. Auto:
  kW, charge and oil with eDrive, else oil, coolant and engine speed.
- **Battery charge** between the HUD's turn signals (with eDrive).
- **Dimmer at night** (Display > HUD, on by default): the HUD's parts at 60 % after dark (the car's light sensor).
- **The kW is quicker**: with eDrive 2.8.4 the battery's power is read as fast as with eDrive's own screen open,
  each reading reaches the HUD and the cluster at once, and the bar eases between readings. The HUD's kW bar is
  coloured as the cluster's.

## 0.9.4

- **HUD installed: Yes / No** (Yes by default) in place of finding the HUD by itself, which did not work on every car.
- The HUD's and the cluster's settings are on the Display page only (no longer in Settings).
- **Display page**: the cluster on top, the HUD under it as wide as it (the part of the HUD the glass shows); each
  shows only what is switched on (the turn signals
  blink, the needles move, the traffic light comes now and then, the logo shows while not hidden).
- With idrive7-apps' Redline 1.15.2: the shared HUD folder can be written by every app, so Redline's HUD takes
  the HUD over and the map gives way.

## 0.9.3

- **Hide logo on the cluster** (the switch's new name).
- **Green light alert**: the Display page says whether the car's traffic-light camera was found (looked for 30 s
  after the start); without one the alert cannot show.
- The Store shows this update log (the catalog names CHANGELOG.md from this release on).

## 0.9.2

- **The green light alert is a traffic light**: red and yellow faint, green lit, on the cluster and the HUD.
- **Display page**: the switches on the left, the pictures of the cluster and the HUD on the right.
- **Hide BMW logo on cluster** is on the Display page only (Cluster tab), no longer on the Maps page.
- **Sharing the HUD with Redline**: Cluster functions says it is there in /dev/shm/mgu-hud (with
  idrive7-apps' kit/hud_claim.js), where Redline can read it.

## 0.9.1

- **Display page: a HUD tab and a Cluster tab.** HUD: Displays on HUD, turn signals, gear, real speed, the green
  light alert and the reading between the turn signals. Cluster: the map, hiding BMW's logo and the green light
  alert. On the left, the cluster and the HUD as pictures that move (the needles, the turn signals, "GO" now and
  then), each with what of the app is on there. The Display page is there on a car without a HUD too (Cluster only).
- **Green light alert on each display**: its own switch for the HUD and for the cluster.
- In Settings, the HUD's settings are under "On the HUD", the cluster's under "Cluster".

## 0.9.0

- **Green light alert** (setting, on by default): when the traffic light ahead turns green while the car waits at it,
  "GO" shows in the middle of the cluster and on the HUD for 4 s. From BMW's own traffic-light display
  (driver assistance), and the front camera's traffic lights where the car has them; the camera's colour codes are
  logged once each, so they can be checked. Not while driving; at most once each 10 s.

## 0.8.9

- **Head-up display: Auto / On / Off** in the settings: Auto goes by what the car answers (as in 0.8.8), On and
  Off say it outright.
- **Another app on the HUD**: while another app holds the HUD (Redline's Show on HUD, from idrive7-apps with
  kit/hud_claim.js), the HUD map and the turn signals, gear and data give way; the HUD map reads "Given to another
  app". Redline gives the HUD back when the car is switched off or the head unit starts again, and all of it shows
  as before. The choice where the map shows is kept throughout.

## 0.8.8

- **Full screen by default, once more**: the screen layout goes back to Full screen once on a car that kept
  Standard from before; a later choice is kept.
- **Cars without a head-up display**: the app asks the HUD's control unit (0x3D) over the head unit's diagnostic
  channel, the instrument cluster first, and keeps the answer. Without a HUD there is no Display page, no HUD map
  panel, no HUD choice under Show on, no HUD settings, and nothing of the app on the HUD; a map set to the HUD
  shows on the cluster. When the cluster does not answer either, the HUD's settings stay shown.
- **The HUD map's size moves nothing else**: the turn signals, the gear and the data are placed by a
  Standard-size box at the map's centre, so a bigger or smaller map leaves them where they are; moving the map
  still moves them with it.
- **CarPlay multitouch is no other tool**: with waze-on-cluster 0.9.11, the drop-in of mgu-store's CarPlay
  multitouch (which the iDrive7 Assistant installs with the Store) is not a conflict, so the patch shows as
  Patch, not as changed by another tool.

## 0.8.7

- **Why a patch cannot be applied**: under CarPlay's or Android Auto's status, the patch helper's reason (for
  example the head unit's variant it does not know), and in the log each time it changes.

## 0.8.6

- **Own settings for this driver** (Maps page, beside Hide BMW logo on cluster): the map's settings (where it
  shows, the HUD map's size, place and brightness) per driver profile, as the head unit's user account; unticked,
  the profile uses the shared ones. Greyed while no profile is known. From robertnisipeanu/idrive-apps'
  robertn_waze_cluster 0.6.3 (waze-on-cluster 0.9.3, here 0.9.9).

## 0.8.5

- **Gear**: S1 ... S8 in sport and M1 ... M8 in manual, as the cluster shows them (MDrive's gearbox programme, else
  the gearbox status's selector); the values the car sends are in the log. The gear's letters are centred in the
  row, level with the arrows.
- **Faster readings**: boost, power and torque, engine speed, the temperatures and the real speed reach the HUD
  within about a tenth of a second (each looked at every 80 ms, the layers up to 25 frames a second); the electric
  range and the battery's power four times a second (with eDrive 2.7.11).
- **HUD map**: its top and sides fade out more (56 px), its bottom less (16 px) (waze-on-cluster 0.9.8,
  cluster-render 0.4.5).

## 0.8.4

- **Display page** draws again: it stopped with an error before drawing anything, and while open the screen
  stopped updating, so the Maps page's choices (Cluster / HUD / Cluster + HUD, Hide BMW logo on cluster) seemed
  not to take.

## 0.8.3

- **A phone call shows on the HUD**: the HUD steps aside while BMW's call notification shows (its slot 0x321;
  cluster-render 0.4.3), as it does for the media pop-ups.
- **HUD map**: its edges fade out over 40 px each side, as the cluster's own map fades, a little narrower
  (waze-on-cluster 0.9.6).
- **Electric range** comes from idrive7-apps' eDrive (its power and its real range), and is offered only while eDrive
  is installed: this app no longer reads the battery unit itself, which disturbed eDrive's own reads.
- **Power and torque**: on a hybrid the power counts what the battery gives the motor (from eDrive), so electric
  driving shows its power.
- **Turn arrows**: one size, smaller, with a shorter tail; they blink at BMW's own pace (330 ms), the first flash
  whole; the row under the map sits closer to it, and the reading between the arrows is wider.
- **Displays on HUD** is on once more on every car (on by default).

## 0.8.2

- **Turn signals on the HUD from the car**: the arrows follow the indicator stalk and the hazard switch (both arrows),
  from `de.bmw.body.Light` `StatusFunctionsIndicators`.
- **Displays on HUD** (Settings): off, nothing of this app shows on the HUD, and the cluster renderer gives the HUD
  back to BMW's own layout a few seconds later (the HUD map stays under Maps' Show on).
- The cluster renderer 0.4.2 (with waze-on-cluster 0.9.5) logs what BMW shows in the HUD's slots, so where a phone
  call's notification goes while this app has the HUD can be read from the saved logs.

## 0.8.1

- **HUD**: the map's edges fade out, 16 px each side, instead of a hard cut (waze-on-cluster 0.9.4 with cluster-render
  0.4.1); the cluster's map is as it was.
- **Display**: the switches and the reading on the left, a larger picture of the HUD on the right. Test left / Test
  right and the gear's readout are gone; the HUD overlay's state, where the gear comes from (the car or demo data) and
  the signal catalog's turn-signal fields are in the log, each when it changes.
- **HUD**: the reading fills the space between the gear and the right arrow: the eDrive slider takes what the range
  leaves, oil and coolant are spread across it; the gear is slimmer and next to the left arrow.
- **Between the turn signals**, three more readings: **Boost** (the sport display's, a slider up to M Vitals' boost
  limit, else 2 bar, with the value in the knob), **Power and torque** (the car's crankshaft torque and torque x rpm)
  and **Engine speed** (a 0-7000 rpm slider with the rpm in the knob). **Power unit**, **Torque unit** and **Boost
  unit** in Settings: Auto takes M Vitals', Dyno's or Live Data's where one is installed and readable, else kW, Nm, bar.

## 0.8.0

- **HUD**: the turn arrows, the gear and one reading in one row under the map, BMW's own speed and limit sign left
  as they are: the left arrow right after BMW's speed, the gear beside it, the right arrow at the map's right edge,
  and between them the reading chosen: **Electric range** with the eDrive power (a slider with its kW, green while
  regenerating) or **Oil and coolant**.
- **Real speed on HUD** (Settings): the car's own speed left of BMW's speed reading, for a car whose mileage blocker
  stops BMW's.
- **Display** (was Info): **Turn signals** and **Gear** on or off, the reading **Between the turn signals** (None,
  Electric range, Oil and coolant), with a picture of the HUD.
- **Maps**: **Reinstall patch** while another tool's or an older app's patch is on carplay, and **Restart head unit**
  after a patch applied without one too (waze-on-cluster 0.9.3). **Hide BMW logo on cluster** names the switch that was
  Hide BMW's turn box.
- The HUD map starts at 65 % wide, 50 % brightness, 20 px right and 30 px up (waze-on-cluster 0.9.3).

## 0.7.0

Cluster functions: the app is named so, with a new icon (an instrument cluster), and is drawn by the Store's
renderer with the idrive7-apps kit, in its look: tabs Maps, Info, Log and the kit's Settings sheet. It starts
with the head unit, as waze-on-cluster does: the HUD's turn signals and gear need no opening of the app.

- **Maps**: Show on (Cluster, HUD, Cluster + HUD), the cluster map's and HUD map's state, Hide BMW's turn box;
  CarPlay or Android Auto, each with its patch (Patch, Remove patch), CarPlay's Wi-Fi band, Android Auto's zoom and
  turn card, Restart head unit while a change waits for it; the HUD map's Size, Position and **Brightness** (10 % a
  step, 10-100 %: the map alone dims, BMW's own HUD content keeps its brightness), with a picture of the HUD.
- **Turn signals and gear on the HUD**: small arrows over the map's top corners, within its sides, blinking while
  their side is on, and the gear under the map at its right side, drawn through the cluster renderer. The gear comes from
  the car; the turn signals show for Test left / Test right on the Info page, which lists the fields of the car's
  signal catalog that may carry them.
- **Log**: the app's log and the saved logs for a phone on the car's hotspot.
- **Settings**: turn signals and gear on the HUD, the arrows' size, colours, layout.
- In the HMI's display language, every page, the settings and the tile; Arabic, Hebrew and Thai pages in English.

Requires waze-on-cluster 0.9.2 (the brightness), the Store's renderer mgu-render 0.6.17 and the controller gate
mgu-inputgate 1.0.0 (the iDrive controller on the app's screen; from mgu-store, or idrive7-apps' own).

## 0.6.1

Android Auto's Patch is offered on an `Untested version` too, and patches
it; an install leaves such a version as it is. While Android Auto reports
any other conflict, Zoom out, Zoom in and Hide phone's turn card are greyed
and its Status names the conflict (`Changed by another tool`, `Not
supported on this car`, `Unavailable`), also while it is patched.

Remove patch, for CarPlay and Android Auto, is offered whenever something
of the patch is on disk, also while it waits for a restart (`Patched after
restart`). A patch waiting over the original is removed at once and the
Status reads `Not patched`; one waiting over a running patch leaves a
removal that waits too (`Removed after restart`). Requires
waze-on-cluster 0.9.1, which finds Android Auto's edit sites in any aapd
build, undoes the proven builds without their backups, and refuses a
removal of the tool while an edit of its own is left.

## 0.6.0

The map on the HUD, contributed by eroobeeroo and wesleyredhat. Show on, a
drop-down in General, chooses where the map shows: Cluster (the default),
HUD (experimental) or Cluster and HUD (experimental); with both the HUD uses
up to half the upload bandwidth, only what it needs. With the map not on
the cluster, `Cluster map: Off` and the Hide BMW's turn box checkbox is
greyed. A HUD section: `HUD map: …`, the Size slider (5 %
a step from 30 % to 85 %) and `Position: …` with Move left, Move right, Move
up, Move down and Centre, greyed while the HUD is off, and while the
cluster renderer keeps it off after errors (`HUD map: Disabled after
errors`). The settings take effect at once and are kept for the next
start, in a file of their own that waze-on-cluster 0.8 does not read, so
going back to it keeps working. These rows are in the head unit's display language, as is the rest
of the page. Requires waze-on-cluster 0.9.0.

The page's sections: General first, then HUD, CarPlay, Android Auto.
Restart head unit and its Restart row are the page's last rows, so nothing
above them moves when they show.

CarPlay's section shows `CarPlay Wi-Fi: 5 GHz` or `CarPlay Wi-Fi: 2.4 GHz`
while CarPlay runs over Wi-Fi and waze-on-cluster knows the band. On 2.4
GHz a line under it says `Audio may cut out. On your iPhone, turn Wi-Fi off
and on.` Saved logs include CarPlay's Wi-Fi band, the Wi-Fi interfaces'
counters and the kernel's Wi-Fi connection lines.

## 0.5.7

The map's capture starts at boot after the head unit's media bus is up,
ordered after BMW's own media services and never holding any of them up.
Requires waze-on-cluster 0.8.6.

## 0.5.6

When boot recovery removed a patch because the head unit kept restarting
with it, its Status row reads `Removed — head unit kept restarting`, in the
display language, also with part of the patch left, until its Patch button
applies the patch again. On a head unit that refuses the tool, `Not
supported on this car` comes first. Requires waze-on-cluster 0.8.5.

## 0.5.5

On a HIGH F car where waze-on-cluster 0.8.2 removed the patch at boot, the
update puts it back by itself: the app shows `Status: Patched after
restart`, and the map returns at the next head-unit start or drive.
Requires waze-on-cluster 0.8.4.

## 0.5.4

HIGH F head units are supported again, as every variant is; only a head
unit whose variant cannot be read shows `Not supported on this car`.
Requires waze-on-cluster 0.8.3.

## 0.5.3

Every word on both pages, and the tile's name, in the head unit's display
language: each language the iDrive 7 HMI offers, English where a language
has no translation. A change of the display language shows at once. Values
from the tools (reasons, addresses, numbers) are shown as they are.

## 0.5.2

On a head unit that refuses the tool (HIGH F, or a variant it cannot
read), CarPlay and Android Auto both read `Status: Not supported on this
car`, also while a patch from before is on disk or an apply of it waits
for the next start, which boot recovery turns into a restore; Restart head
unit stays offered while one is needed. Neither Patch button, Zoom out,
Zoom in nor the turn card checkbox is offered there; Remove patch stays.
`Cluster map: Unavailable` while the tool reports itself unsupported, and
the Hide BMW's turn box row is greyed. Requires waze-on-cluster 0.8.2.

## 0.5.1

The main page in three sections under header rows. CarPlay and Android Auto
have the same rows with the same words: `Status: …`, Patch and Remove
patch; Android Auto adds Zoom (`Zoom: 170 dpi`), Zoom out, Zoom in and the
Hide phone's turn card checkbox. General: `Cluster map: …` (the map the
shared render draws for either phone), the Hide BMW's turn box checkbox,
Logs, and Restart head unit with its `Restart: …` row. Info rows read
`Name: Value`; on/off settings are `Hide …` checkboxes; `(after restart)`
marks a value that waits for the next head-unit start. Both Status rows
use one set of words (`Patched`, `Not patched`, `Patching…`, `Patched after
restart`, `Failed`, `Not supported on this car`, …). Rows stay in place and
are greyed when they cannot act; while any change runs, every change in
both sections is greyed. Restart head unit, the last row, shows only while
a change waits for a restart; its row says when it failed, why, and when
the 10-minute limit allows the next. The log lines and the setup line are
off the main page; Start capture is on the Logs page. Restart head unit
asks the Node State Manager for a normal restart. Requires
waze-on-cluster 0.8.1.

## 0.5.0

Android Auto next to CarPlay: a line with its state (patched and its
density, off, pending, not supported on this car, untested aapd build),
Enable Android Auto, Disable Android Auto, Zoom out and Zoom in for the
density, and Hide turn card / Show turn card. Restart head unit also
activates a pending Android Auto change. Requires waze-on-cluster 0.8.0.

## 0.4.4

Hide BMW turn box: a checkbox on the main page. Ticked (the default), BMW's
own CarPlay turn-by-turn box on the cluster stays hidden while the Waze map
shows; unticked, it shows. The choice takes effect at once and is kept
across restarts and updates. While the cluster renderer keeps the box shown
(its mapping guard), the checkbox is greyed and labelled unavailable.
Requires waze-on-cluster 0.7.13.

## 0.4.3

A Logs page: Save logs saves an archive of the tools' logs, the journal
lines they keep and their status, and a phone on the car's Wi-Fi hotspot
downloads the saved archives from the address the page shows, as text and as
a QR code. Requires waze-on-cluster 0.7.11.

## 0.4.1

While CarPlay's stream is live but shows no map, the status says why, from
waze-on-cluster 0.7.2 on: "Stream lost — reconnect CarPlay", or "Stream
lost — restarting CarPlay" where the tool restarts CarPlay itself.

## 0.4.0

The page says to set Instrument cluster > Central display area to Map view:
the Waze map replaces the stock map while CarPlay streams it, and the stock
map is back when the stream ends or freezes. A frozen stream shows "Map
frozen — reconnect CarPlay". Requires waze-on-cluster 0.6.0.

## 0.3.1

The page says to set Instrument cluster > Central display area to Off: with
Map view, Route preview or Assisted Driving View there, the cluster shows its
own content in the centre instead of the map.

## 0.3.0

Installing the app from the Store installs the Waze tool and the cluster
renderer too. The tool writes the CarPlay patch as it installs, without
restarting CarPlay; until the next head-unit start the app shows "Patch
pending — reboot to activate". Enable map appears only when the patch is
off, unknown or out of date, Disable map only when it is on. When the install
leaves CarPlay unpatched (an unknown CarPlay build, or another tool starting
CarPlay), the app says why and offers Enable map. The Store can remove the
app and then the Waze tool, which restores CarPlay.

## 0.2.11

When a patch change waits for the next head-unit start, the app says so and
offers a Restart head unit button. A boot recovery service restores the
original CarPlay binary after repeated failed starts with the patch.

## 0.2.10

The map appears on the cluster by itself when CarPlay streams it and goes
away when the stream stops; there is no Show or Stop button. Disable map
turns the feature off.

## 0.2.9

Enable map sets the area where the phone places its guidance, so Waze's
next-turn banner stays visible between the gauges. Units patched with a
full-frame area are prompted to update.

## 0.2.8

The map is drawn in the cluster's native map area (1088x480), under the
gauges. Units patched at another size are prompted to Enable map again.

## 0.2.7

Enable map applies a single patch configuration, including the size the
phone renders the map at. Units on another panel setting are prompted to
update.

## 0.2.6

Enable map uses a single capture path; the capture mode row is removed.
Capture logs has its own button.

## 0.2.5

The status line reads "Patch state unknown — enable the map" until the patch
daemon reports, so the page opens cleanly.

## 0.2.4

After Enable map, the cluster stream starts with the CarPlay session. A patch
waiting for the next head-unit start reads "Patch pending — …".

## 0.2.3

The diagnostic capture window is up to 5 minutes.

## 0.2.2

Capture mode offers a UDP stream sink.

## 0.2.1

Capture logs: a bounded DLT capture, with its status and an early stop.

## 0.2.0

A capture mode choice for Enable map.

## 0.1.0

First release: a page to apply and revert the CarPlay patch, show and stop
the map on the cluster, and read both tools' logs.
