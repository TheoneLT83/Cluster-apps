# Turn View in Cluster functions

Turn View is IterioDev's (github.com/IterioDev/car-apps, `tools/iteriodev-turnview` at commit 2e353a0, tool 0.7.0, and
the camera request of its app `iteriodev_turnview` 1.5.0, `src/camreq.js`; the turn sign's distance as tool 0.9.1 sends it, commit f9ca32b), under the PolyForm Strict License 1.0.0
in `LICENSE.md`. TheoneLT83 has IterioDev's permission to ship it in Cluster-apps and to change it for Cluster functions, the camera
binary `mgu-camcluster` included.
IterioDev's credits and notices are kept.

Changed here: the tool's id, service, data folder and control socket (`turn-view`, `/var/opt/turn-view`,
`/run/turn-view/ctl.sock`), so it never clashes with IterioDev's own Turn View; the app it starts is Cluster functions
(`robertn_waze_cluster`), which also keeps the driver's on / off over a start of the car; iDrive 7 only.

The cluster-design centre-widget support (IterioDev tool 0.11.0, commit f6e2b75) is ported into `scene.js`,
`cluster_render_client.js` and `turnview.js` here: Turn View can draw in the IterioDev cluster design's hosted map
slot (`panel`) when its slot file says `turnview`, the camera's middle part filling the slot (`--crop`, as 0.11.0).
`mgu-camcluster` is IterioDev's build of tool 0.11.1 (commit ffc5569: also the DR_STANDBY picture); its head-unit picture (`--hu`) and Night Vision
(`--nv`) are not used here.

`mgu-camcluster` is IterioDev's build, shipped here unchanged with their permission. It is GPL-3.0-or-later as a whole
(`LICENSE.camcluster`: parts of it come from Robert Nisipeanu's waze-on-cluster and cluster-render) and links FFmpeg's
libraries (LGPL-2.1-or-later, `LICENSE.ffmpeg`); its source is IterioDev's, to be had from them.
