# Changelog

## 1.0.33

- The cameras are given back as soon as the head unit is told to restart, so its start does not show the recorder's raw
  camera picture on the whole screen. Recording goes on once the app has started again.

## 1.0.32

- With the car locked and left, the cameras' state is no longer read every 2 seconds, so the car can sleep. While the
  car is in use it is read as before.
- The car's speed is asked for every second only while the app is on the screen.

## 1.0.31

- **Save clip in the app list**, beside Drive recorder: it saves a clip and opens the app. Hold a 1-8 button on it to store
  it there; the button then saves a clip. Drive recorder stored on a button opens the app, as before.
- The app no longer looks through the head unit's files for how to store a button of its page.

## 1.0.30

- **Save clip on a 1-8 button, first try**: with the controller on Save clip the app now registers it with the head unit,
  and a press of a button that holds it saves a clip and opens the app. Whether BMW accepts it is written in the app's log.
- The app's log also says how BMW's own apps let a button of their page be stored on 1-8.

## 1.0.29

- A 1-8 button with the Drive recorder tile stored on it opens the app, like a tap on the tile.
- The app's log says how this head unit stores a button of an app's page on 1-8, for storing Save clip there.

## 1.0.28

- A 1-8 button with the Drive recorder tile stored on it saves a clip without opening the app.

## 1.0.27

- **New look**, the same as Cluster functions, Engine Config and Fault Scanner: a larger Save clip, the cameras and the
  clips as open rows, a larger picture in a clip.
- **Colour theme** in Settings, shared: picked in any app, the others follow.

## 1.0.26

- A tap on its tile that the head unit refuses is tried again, up to three times.
- A car signal this firmware doesn't have is no longer logged as a warning.

## 1.0.25

- **Records again after the car slept**: the camera request ends when the car is locked and left; it is now made again
  once the cameras are back, instead of "Not recording" until the head unit restarts.
- The Record page says "Waiting for the car's cameras" while they aren't there, without the camera unit's own words
  (those stay in Diagnostics).
- Camera services this car doesn't have are looked for less and less often, so the log stays short.

## 1.0.24

- Less CPU while the app is open but one of BMW's pop-ups covers it: its page is drawn once a second there, at once when
  it is in front again.

## 1.0.23

- The shared page code of Cluster functions 0.10.3 (the controller leaving a page's rows is reported to the page);
  nothing changes in Drive recorder.

## 1.0.22

- The head unit's settings screen gets the settings only while it is open: no brief black screen after a setting
  changed.

## 1.0.21

- The camera request as IterioDev's Drive Recorder 2.5.4: when the head unit's camera service (ICAM2Proxy) gives
  no camera and the camera unit is off, the camera unit is asked itself (XView3D changePerspective, DR_ACTIVE then
  DR_STANDBY, front then front + rear); the path that worked is kept in the settings, and the camera unit is put back
  off when recording stops. Never asked over a parking view, a crash recording or another app's camera view. Not yet
  tried on a car (as IterioDev says too).

## 1.0.20

- The kit's text: a font of an app's own that holds every letter of a line draws it (Cluster functions' fullscreen
  map); Drive Recorder's own text looks as before.

## 1.0.19

- The kit's car data can be read only while wanted (Cluster functions 0.9.100); Drive Recorder reads all of it, as
  before.

## 1.0.18

- The cameras asked of the car's camera unit are given back when the head unit shuts the app down (an update, the
  car switching off), before the app exits, so BMW's own camera views do not find the unit still in DR mode.

## 1.0.17

- The kit's demo car data runs only while demo is on (Cluster functions 0.9.77); nothing changes here.

## 1.0.16

- The kit's controller hook for lists (Cluster functions 0.9.75); nothing changes here.

## 1.0.15

- The kit's page scrolling, as in Cluster functions 0.9.67.

## 1.0.14

A new look: tabs and buttons in normal case ("Save clip"), the chosen tab lit from below with a glowing line, buttons
with smaller corners and thin edges, the chosen one lit in the theme's colour.
The Record and Settings pages' headings in normal case too ("Recording", "Clip length"), and a pressed button
lights up with a ring spreading from it.

## 1.0.13

The kit no longer looks up a component for each hidden setting (none has one): no warning for them in the log.

## 1.0.12

The app stays on the Store's renderer where idrive7-apps' own renderer runs too: its kit's spec is spec.json, so
mgu-render no longer takes it for an idrive7-apps app and sends it to that renderer.

## 1.0.11

Each tap and controller input is answered to the renderer, also one that leaves the page as it is (a greyed-out
button): mgu-render no longer takes the app for one not acting on input and hands the screen to the HMI for 10 s.

## 1.0.10

The kit's chips take a larger name where an app asks for one; nothing changes on this app's pages.

## 1.0.9

The kit's bars of choices show the ones not chosen as boxes with an edge.

## 1.0.8

The kit's new look: the selected tab has a short line under its name, buttons have rounded corners and are filled in
the theme's colour when chosen (dark words on Ice White and Night Amber), a pressed one lights up, and the iDrive
controller's mark is a white ring in a halo of the theme's colour.

## 1.0.7

- **The player answers this app** (Drive Recorder player 1.2.14): the player answers only the app in IterioDev's
  app record and runs as the uid it is given, so it refused this app and could not open its connection ("socket ...
  Permission denied"). It now runs as its own user with a record of this app that only it sees.

## 1.0.6

- **The player can open its connection again** (Drive Recorder player 1.2.13): before each start its folder in /run is
  made the player's own again and an old connection file removed ("socket ... Permission denied").

## 1.0.5

- **The player gets only clip folders it can open** (Drive Recorder player 1.2.12): one it cannot read (the
  `/var/opt/hdshare` one on some cars) made it stop at once ("no clip folders / bad uid").
- While the player restarts, the Record page says why it stopped (the player's own last words).

## 1.0.4

- **Clips where the car keeps them** (Drive Recorder player 1.2.11): a car whose recorder writes to
  `/var/opt/hdshare/ent/driverecorder` has its clips listed and played too.

## 1.0.3

- **The player starts on a car without a clip folder yet** (Drive Recorder player 1.2.10): the player waited for the
  folder the car's camera service makes, so Drive recorder said "player not running" although it was installed. The
  player's set-up now makes that folder as the car does. While the player waits or restarts, the Record page says why
  instead of asking to install it.

## 1.0.2

- **Installs in one go** (Drive Recorder player 1.2.8): the player, installed first, stopped while Drive recorder
  was not there yet, so the Store took the install back ("not healthy"). It now waits for the app and starts with it.

## 1.0.1

- **The player answers it** (Drive Recorder player 1.2.7): the player answered only IterioDev's own app, so Drive
  recorder said it was not installed. It now starts for Drive recorder (within 10 s of the app's install).

## 1.0.0

- **Drive recorder**: the car's cameras kept recording from the car's start, Save clip (the seconds before and after),
  the clips listed newest first, a clip watched while parked (its cameras, back and forward 10 s, speed and time),
  locked, deleted or copied to a USB stick (as recorded, or one camera as an MP4); the clip length and Start with the
  car. The recording and the clips are IterioDev's Drive Recorder player (`iteriodev-drplay`), installed with it.
