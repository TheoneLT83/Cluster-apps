# Changelog

## 0.11.17

robertnisipeanu/idrive-apps' 0.11.15 to 0.11.17 (their numbering):
- A moving map takes less of the head unit's processor, and so does one that stands still (not yet the fullscreen map).
- A moving map keeps up with the phone's 30 pictures a second: one that comes a little early or late is shown too.
  Update Waze on cluster too.

The fullscreen map turns sharp within about a quarter of a second of coming to rest, also beside a head-up display that
has little to draw.

## 0.11.16

- A moving map that comes to rest turns sharp while a part of it still moves, such as the car's arrow. It could stay in
  plain blocks.
- The first picture after the map stood still is drawn in more detail.

## 0.11.15

robertnisipeanu/idrive-apps' 0.11.9 to 0.11.14 (their numbering), on iDrive 7:
- A moving map takes much less of the head unit's processor: the graphics chip prepares it for the cluster, in the
  fullscreen map with its rounded corners too. Maps on cluster needs its update too.
- A moving map is smoother and sharper: it is drawn in finer detail while it moves, and updates more often when little
  upload is to spare. Its colours are drawn as the phone sent them.
- The map takes its place on the cluster at once when BMW's own map is there, instead of sometimes needing a few tries.
- The cluster map no longer goes black when you start a route more than a minute after starting the car.

## 0.11.12

- Less processor time for the fullscreen map with every update packed (`always_packed`): only the parts that changed
  are prepared, and finding them is faster. The picture and its frame rate are the same.

## 0.11.11

- Less processor time for the fullscreen map with every update packed (`always_packed`): its parts hidden behind the
  rounded corners and the edges are not prepared or sent.

## 0.11.10

robertnisipeanu/idrive-apps' 0.11.7 and 0.11.8 (their numbering):
- With Hide BMW's turn box on, the box stays hidden when the renderer has to show the map again after the cluster hid it.
- On iDrive 8, the map returns to the HUD, or to the middle of the cluster, after a list or another display from the
  steering wheel buttons closes.

## 0.11.9

- Less processor time for the fullscreen map: while the map moves, its parts hidden behind the rounded corners and the
  edges are no longer prepared and sent.

## 0.11.8

- On iDrive 7, BMW's widgets on the cluster come back sooner (0.4 s, not 3 s) after the last app's layer over the
  whole cluster has gone, as when the fullscreen map is turned off.

## 0.11.7

robertnisipeanu/idrive-apps' 0.11.6 (their numbering):
- On iDrive 7, road and background colours stay steady as the cluster map moves. Fine detail returns when the map
  settles.

## 0.11.6

robertnisipeanu/idrive-apps' 0.11.4 and 0.11.5 (their numbering):
- Replacing a scene on iDrive 7 avoids an extra two-second pause on the cluster.
- Keep a single set of gauges when the example reconnects during startup.

## 0.11.4

robertnisipeanu/idrive-apps' 0.11.3 (their numbering):
- A failed overlay recovers, and the other layers stay visible when an app sends an invalid frame or display setting.

## 0.11.3

robertnisipeanu/idrive-apps' 0.11.2 (their numbering):
- The renderer releases its place on the instrument cluster and disconnects cleanly when it stops, also while its log
  is written to a file.

## 0.11.2

robertnisipeanu/idrive-apps' 0.11.1 (their numbering):
- On iDrive 7, the map can still appear when the instrument cluster refuses a different panel and a display reply is
  missing or delayed.

## 0.11.1

robertnisipeanu/idrive-apps' 0.11.0 (their numbering):
- An app that hosts the map can name the place for its turn card there, and the map's producer is told where.

## 0.10.1

robertnisipeanu/idrive-apps' 0.9.12 to 0.10.0 (their numbering):
- An app that hosts the map can name the map layout it wants there, and the map's producer is told which one.
- If the cluster stops responding while the map is moving, later drives use a lower upload limit even when the map
  was only on the HUD or had just stopped updating.
- On iDrive 8, a widget that opts in is shown again after a wake, a layout change or a cluster warning, until the
  driver picks another one.
- `/run/cluster-render/stages.txt`, collected with the saved logs, shows in 10-second windows how long each step of
  the map's upload takes, in wall and CPU time, and the frames and bytes each window carried.

## 0.9.16

robertnisipeanu/idrive-apps' 0.9.8 to 0.9.11 (their numbering):
- When the cluster stops answering mid-drive while the map uploads, later drives upload a step slower, so a cluster
  that cannot keep up stops losing the map. A cluster that stops answering also lowers the upload for later drives
  when the head unit is restarted before it comes back.
- The log records, second by second, how the connection to the cluster keeps up with the map's upload and how fast
  the cluster answers.
- The map's upload slows down when the cluster answers late or stops taking data for a moment, and speeds up again
  once it keeps up.

## 0.9.15

robertnisipeanu/idrive-apps' 0.9.5 to 0.9.7 (their numbering):
- Maps on cluster can send just the changed parts of a moving map, share repeated colours and details within a frame,
  and restore the sharp picture in stages when bandwidth is tight.
- On iDrive 7, **Hide BMW's turn box** keeps working after repeated seat-belt warnings. BMW's warning display still
  takes priority.
- The renderer reports an invalid upload cap, floor or step at startup so a typo cannot silently disable the upload
  limit. An explicit cap of 0 still means no limit.
- `/run/cluster-render/counters.txt` holds what the layers have uploaded since the start, so Maps on cluster's Save
  logs can show the upload of each second.

## 0.9.14

- A layer field `under_host`: a client's layer it marks stays under the picture it hosts from its layers. Cluster functions' black round BMW's badge goes under the fullscreen map, so it no longer covers the map.

## 0.9.13

- A producer's images marked `hosted` go with its hosted video, just over it: waze-on-cluster's turn card shows over Cluster functions' fullscreen map instead of under its layers.

## 0.9.12

- As it starts, the service copies the head unit's own BMW font to `/var/opt/cluster-render/fonts/` for apps to draw in (README.md "The car's font"); it stays on the car.

## 0.9.11

robertnisipeanu/idrive-apps' 0.9.4 (their numbering):
- On iDrive 7, the cluster map no longer stays black after a head-unit restart: when BMW's navigation map fails to load into the map area, which makes the cluster hide that area, the map is mapped again and shows.

## 0.9.10

robertnisipeanu/idrive-apps' 0.9.3 (their numbering):
- On iDrive 7, the log keeps RAMSES's own lines (the connections to the instrument cluster, the resources it asks for, warnings), up to 60 a minute naming our scenes and 60 others, and the scenes' states once a minute, so a map the cluster stops drawing while it still lists it as shown can be traced.

## 0.9.9

robertnisipeanu/idrive-apps' 0.9.2 (their numbering):
- With a moving map on both the cluster and the HUD, the HUD's frames go as packed blocks while the cluster waits for upload, a third of the bytes, so the cluster map no longer drops to half its frame rate and the HUD keeps its own. Otherwise a HUD video goes exact, alone past the cap too.

## 0.9.8

robertnisipeanu/idrive-apps' 0.9.0 and 0.9.1 (their numbering):
- On iDrive 7, the instrument cluster gets new app shaders in bursts of up to 16 and the rest a few at a time, so a theme with many shaders, or the cluster coming back after a restart, no longer stalls it into another restart; an app with up to 16 shaders of its own shows at once.
- On iDrive 7, an app whose layers keep making the cluster and the HUD restart is kept off them until the next ignition cycle, and the other apps keep drawing; it gets a `quarantine` event with the reason.
- The log file on the head unit's flash takes at most 512 bytes a second (64 KB in reserve), so no run of repeated lines can wear it; the journal still gets every line. A display that keeps refusing writes or flushes is logged at most once every 10 s, and the RAMSES lines past 30 a minute are counted in one line with the next line kept.

## 0.9.7

robertnisipeanu/idrive-apps' 0.8.25 (their numbering):
- When the cluster keeps failing to load the map or HUD (as after the cluster restarts with the head unit), the renderer offers the picture again and reconnects to the cluster, instead of asking again forever with nothing on screen.

## 0.9.6

robertnisipeanu/idrive-apps' 0.8.24:
- The remembered upload ceiling is kept per head-unit software version only (one learned before the writes were held to the cap is still dropped).
- On head-unit software without vsomeip 3 (2019 software), the service stays idle and answers every app with Not supported, instead of failing at each start.

## 0.9.5

robertnisipeanu/idrive-apps' 0.8.23 (this renderer has given way to calls on the HUD since 0.4.3): `hud_yield_slots` ships
as `0x321,0x322`, and on the standard HUD `hud_yield_slots = 0x322` in the local conf gives way to the lists alone.

## 0.9.4

- Shaped hosts: up to six bites (`bite3_x` ... `bite6_h`), each with its own corners (`bite2_radius` ...
  `bite6_radius`, 0: `bite_radius`), so a host can follow a stepped outline and round one bite softly, and the top
  right corner on its own (`radius_right`, `radius_right_y`); the hello says `host_shape` 4.

## 0.9.3

- Shaped hosts: `bite_feather`, the fade from the bites on its own (0: `feather`), so a bite can end close to its
  edge while the rest of the shape fades softly; the hello says `host_shape` 3.

## 0.9.2

- Shaped hosts: a second bite (`bite2_x`, `bite2_y`, `bite2_w`, `bite2_h`, with the first's corners), so the hosted
  picture can leave out a stepped shape; the hello says `host_shape` 2.

## 0.9.1

robertnisipeanu/idrive-apps' 0.8.22: on iDrive 7, the map on the cluster steps aside while the cluster shows BMW's assisted driving view (cruise control, Driving Assistant), as BMW's own map does, and comes back 1.5 s after the view goes. Numbered above his 0.8.22, so the Store installs this repository's renderer over his.

## 0.9.0

Numbered above robertnisipeanu/idrive-apps' 0.8.21, so the Store installs this repository's renderer (shaped, faded hosts) over his on every car.

robertnisipeanu/idrive-apps' 0.8.19, 0.8.20 and 0.8.21 (its `cutout` op is in 0.6.26 already):
- On iDrive 7, the HUD map works with the F Series HUD (seen on a 1 Series F40) without any setting. With the new default `hud_slot = auto`, the HUD starts on slot 0x323 and moves to 0x373 (480x240, giving way to 0x371 and 0x372) when the cluster reports 0x373 in use and 0x323 not for 10 s. Cars with the standard HUD stay on 0x323 as before. The move is logged once and shown in the status. The HUD's clients reconnect once and get the new size. The three lines `hud_slot = 0x373`, `hud_size = 480x240` and `hud_yield_slots = 0x371,0x372` in the local conf still force it, and `hud_slot = 0x323` forces the standard HUD.
- When the cluster's display service goes away while the map or another app's layers are shown, the log keeps the 30 s before it second by second, as it does for a removal.
- Build checks guard against timed-wait clock mismatches on iDrive 7.

## 0.6.28

- A host with a `feather` can show the hosted picture in a shape: rounded corners (their own at the bottom) less a rounded bite, faded at every edge (PROTOCOL.md "Shaped hosts", hello `host_shape` 1).
- cluster-render.conf sets `panel_yield_slots = 0x202`: the cluster's media and call pop-ups (slot 0x202) push the layers on `panel` away while they show and for 1.5 s after, as `hud_yield_slots` does on the HUD, so a layout over the panel (the fullscreen map) no longer hides them.

## 0.6.27

A host can fade the hosted picture's edges (`feather`), so a map laid over the cluster blends into the dials instead of ending in hard lines.

## 0.6.26

On iDrive 7, apps can open windows through every layer on the cluster with the new `cutout` op (robertnisipeanu/idrive-apps' #307), so the cluster's own pop-ups (Check Control messages) show through a layout that covers the panel.

## 0.6.25

robertnisipeanu/idrive-apps' 0.8.16, 0.8.17 and 0.8.18 with this repository's 0.6.24:
- The cluster keeps every app's layers on screen again on iDrive 7, instead of dropping them about 10 seconds after they appear and showing them again 30 seconds later.
- Cluster video, text, and scene rendering use less CPU, GPU, and memory while drawing and idling, with smaller installed binaries and fixes for animation cleanup on iDrive 7 and logging/shutdown races.
- A drive that starts at an upload ceiling remembered from earlier drives writes within that ceiling from the first frame, which keeps the cluster from dropping the map every minute or so.

## 0.6.24

robertnisipeanu/idrive-apps' 0.8.15 with this repository's 0.6.23:

The cluster renderer uses less CPU and memory while drawing and idling, writes logs without stalling frames, and installs a smaller package.

## 0.6.23

robertnisipeanu/idrive-apps' 0.8.14 with this repository's 0.6.22:

A host from layers sent with `hide` and `shown` 0 hides the hosted picture
while its target is on screen with a layer of the app drawn there, rather
than putting it back on its own slot under the app's layers: a cluster
theme on a page without the map widget then has the map shown nowhere,
and Maps on cluster sends no frames for it. Any app's shown host of the
same picture wins over it, on any target. It goes back to its own slot, as
without `hide`, when that target leaves the screen, the app's layers there
all hide, or the host ends. The hello's `host_hide` 1 says the service
takes it.

A video layer's `fresh_ms`: when its target is written again after it was
not, a frame that came before waits up to that long for a newer one, so a
map shown again is drawn with its newest picture first; the target's
other layers are written meanwhile. The hello's
`fresh_ms` 1 says the service takes it.

## 0.6.22

A remembered upload ceiling learned before 0.6.20 is dropped once: the writes went at `upload_kb_per_s` then, so
each removal was put down to a cap they did not keep to, and cars' ceilings ended at the floor (2000 KB/s, about 4
map frames a second with 0.6.20). The ceiling is learned again from `upload_kb_per_s`, the writes held to it.

## 0.6.21

robertnisipeanu/idrive-apps' 0.8.13 with this repository's 0.6.20: the service runs in the head unit's slice
for standard services, level with the HMI.

## 0.6.20

The upload goes at the remembered ceiling from the start. The writes started
at `upload_kb_per_s` and took the governor's cap only when it next changed
it, which a ceiling remembered at the floor never does: the cluster got
5.5 MB/s through a whole drive and dropped the map every 20 to 60 s (KOMBI
removal), BMW's own content with it.

## 0.6.19

robertnisipeanu/idrive-apps' 0.8.12 with this repository's 0.6.18:

`--skip` shows a scene file's animation sequence at its end on iDrive 7: at
once in an animation system without a clock of its own, also when nothing
plays in it, and within 250 ms in a real-time one (its last 250 ms play; one
already in its last 250 ms, or ended, is left as it is).

## 0.6.18

robertnisipeanu/idrive-apps' 0.8.9 to 0.8.11 with this repository's 0.6.17:

(0.8.11)

Text layers: an app sends a font once (an `r8` atlas and its glyph table)
and then only its strings; the service lays each line out (advances,
kerning, alignment, UTF-8) and draws each glyph as two triangles, so a
line holds up to 256 glyphs (64 by default) instead of 14, a change sends
the string alone, and a frame samples the atlas once for each pixel a
glyph covers. Fonts may be distance fields, sharp at any size. The text
helpers of both clients use them; the hello's `text` 1 says the service
takes them.

(0.8.10)

A scene file's layers can have a band of their own above the file: the
`scene` field `over_order` draws the `overlay` and `alert` layers in passes
from that render order up, while `ambient` and `content` layers stay at
`layers_order`. A file can then draw its own artwork between hosted content
and an overlay. Without the field nothing changes; the hello's `over_order` 1
says the service takes it.

(0.8.9)

On iDrive 7, the service keeps seeing which of its scenes the cluster draws
while the car's DLT logging is off, so a map the cluster stops drawing at a
route's start is asked for again within about 2 seconds instead of staying
black.

A scene file's own animations can be played: the edit line `--play NAME`
starts the animation sequence `NAME` the file was saved with and `--skip
NAME` shows its end at once. In an animation system without a clock of its
own, the service sets its time once a tick, so the play never depends on the
display's clock. These lines are applied once and never kept; the hello's
`scene_anim` 1 says the display can play them.

## 0.6.17

robertnisipeanu/idrive-apps' 0.8.8 and its unreleased scene animations with this repository's 0.6.16:

A video layer's frames go to the service through memory both share instead
of through its socket, which takes less CPU for each frame. Clients and
services without it keep sending and taking whole frames on the socket.

With nothing shown, requested or due, the service wakes less often, and on
iDrive 8 it dispatches the cluster's events less often while it offers
nothing. The status file is written only when its text changes.

A scene file's own animations can be played: the edit line `--play NAME`
starts the animation sequence `NAME` the file was saved with and `--skip
NAME` shows its end at once. In an animation system without a clock of its
own, the service sets its time once a tick, so the play never depends on the
display's clock. These lines are applied once and never kept; the hello's
`scene_anim` 1 says the display can play them.

## 0.6.16

robertnisipeanu/idrive-apps' 0.8.4 to 0.8.7 with this repository's 0.6.15:

(0.8.7)

On iDrive 7, a cluster app's finished animations no longer stay in memory
after its session ends: they used to pile up across sessions, a few hundred
KB each, until a later app animated enough to replace them. Once the cluster
has nothing of an app's to show, the service also gives the memory it freed
back to the system, about 1.5 MB after a session.

(0.8.6)

Mesh parts can draw instances on iDrive 7 as shipped: the cluster draws
GLSL ES 3.00 and instanced draws. `instancing = 0` in `cluster-render.conf`
turns them off. On iDrive 8 they stay off unless `id8_instancing = 1`.

(0.8.5)

A text helper for both client libraries: an app sends a font once (from
glyph bitmaps, a monospace grid or a BMFont) and draws strings from it in
effect layers, laid out with the font's advances and kerning, each change
of string under 700 bytes.

Shared values: an app's float or vector that uniforms of several of its
layers and mesh parts follow, set or animated once for all of them, so a
glow, a colour or a level drawn in many places stays in step.

Cube maps: an asset of six square faces that effect layers and mesh parts
sample by direction, for reflections and environment lighting, sent once.

A mesh part can draw lines, a line loop, points or a triangle strip as well
as triangles, and draw its geometry up to 256 times at once (instances),
for gauge ticks, star fields or rows of identical shapes sent once. What
the mesh layers on a target draw is bounded: a part's indices times its
instances, a layer's parts together and every mesh layer on the target.
Effect layers and mesh parts take GLSL ES 3.00 shaders.

Animations can be eased (`ease_in`, `ease_out`, `ease_in_out`) or follow a
smooth curve through their keys, played by the cluster with nothing sent
per frame. A mesh part can follow another part or a pivot that draws
nothing, so one animation moves everything attached to it. On iDrive 7,
replacing or stopping an animation (a needle sent a new value) no longer
makes every animation on the cluster again each time: a replacement sends
its own keys, and only once the replaced and stopped ones' keys outnumber
the live ones' are the live ones made again, a few at a time. Animation keys
go within a share of the upload cap of their own, split between the
targets, so animations and writes never wait on each other, and together
stay within the cap.

(0.8.4)

The cluster map no longer keeps disappearing about 2 seconds after it shows,
which could go on for minutes after a head-unit restart with a cluster theme
installed. The service no longer takes the map down as not drawn while the
car's logging has RAMSES's messages turned off, since it cannot see then
whether the cluster draws it.

The C++ client library sends every repeated map frame to a service without
repeats, also one that comes while the frame before is still being sent;
it used to drop it.

## 0.6.15

robertnisipeanu/idrive-apps' 0.8.3 with this repository's 0.6.14:

Canvases: an app's effect and mesh layers can draw into an off-screen
picture of its own, which its layers on screen then show like an asset.
A canvas can have its own depth and stencil buffer, for masks and depth
tests that never touch the display's, and can be drawn once and kept until
something it shows or samples changes. A canvas drawn every frame is
skipped while nothing shown samples it. The client libraries send canvases
only to a service that takes them.

## 0.6.14

robertnisipeanu/idrive-apps' 0.8.1 and 0.8.2 with this repository's 0.6.13:

An app that draws the cluster with layers only, such as a cluster theme,
can show another app's picture (Waze's map) inside it with no scene file:
`host` with `into`. The picture is drawn under the app's layers, and goes
back to its own place when the app hides its layers, ends the host
(`unhost`) or exits, or the panel is taken. Of several such apps the one
drawn highest over the picture wins, and an app showing a scene file that
hosts the picture wins over them; the `hosting` event tells each app why it
waits.

Effect layers and mesh parts choose how they blend (presets such as
`premultiplied`, `max` and `subtract`, or their own factors and
operations) and which colour channels they write, and a part its depth
test. Assets can be sampled with mipmaps (the service makes the levels of
`rgba8` and `r8` assets; a compressed one brings its own), mirrored, with
each axis wrapped its own way and anisotropically. A shader is at most
64 KB.

## 0.6.13

robertnisipeanu/idrive-apps' 0.7.0 and 0.8.0 with this repository's 0.6.12:

- A layer can ask for its target's scene to stay loaded on the cluster while
  nothing shows it, so the target appears without loading again when a layer
  wants it (`preload`).
- A layer can ask for upload bandwidth while it is shown (`others_fps`): the
  other apps' videos are then written at most that many times a second, 15
  at the least, until the layer is hidden or goes or its app exits. The apps
  held are told (`fps_cap`).
