# Video in motion

Lets passengers watch videos in motion, on iDrive 7.

![The app](docs/page.png)

- **Video in motion** is on once installed.
- **Other functions in motion** is off: keyboards, address entry,
  messages and the other functions BMW locks.

The choice is saved and applies at each start. The app need not be opened
for it: the [`video-in-motion`](../../native/video-in-motion) tool, installed
with the app, applies it. The tool first runs after a restart of the head
unit; until then the app shows **Restart pending** with **Restart now**.

For passengers only. Whether a screen the driver can see may show video in
motion depends on the country.

## Build and test

```sh
node tools/build.js            # the source package the head unit builds
node tools/test_page.js
```

`tools/make_icon.py` and `tools/make_previews.py` draw the pictures. The
texts are in `locales/`; `tools/gen_locales.js` writes
`src/locales.js`, `package/locales/` and the RHMI text files from them.
