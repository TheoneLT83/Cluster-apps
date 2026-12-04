// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Offline check of app/now_playing.js: the HMI's media lines and CarPlay's metadata read, the song at start not a
 * change, a new one is, an untitled item waits for a titled one and is ignored after one.
 *
 *   node tools/test_now_playing.js
 */
const assert = require('assert');
const path = require('path');
const { NowPlaying, fromHmi, fromCarPlay, UNTITLED_MS } = require(path.join(__dirname, '..', 'app', 'now_playing.js'));

let checks = 0;
const eq = (a, b, m) => { checks += 1; assert.deepStrictEqual(a, b, m); };

eq(fromHmi({ firstLineText: 'Song', firstLineType: 'TITLE', secondLineText: 'Band', secondLineType: 'ARTIST' }), { title: 'Song', artist: 'Band' }, 'typed lines');
eq(fromHmi({ firstLineText: 'Band', firstLineType: 'LINE_TYPE_ARTIST', secondLineText: 'Album', secondLineType: 'ALBUM' }), { title: '', artist: 'Band' }, 'artist and album');
eq(fromHmi({ firstLineText: { value: 'A  b' }, secondLineText: 'C' }), { title: 'A b', artist: 'C' }, 'untyped lines');
eq(fromCarPlay([{ key: 'ARTIST', value: 'Band' }, { key: { value: 3 }, value: 'Song 🎵' }, { key: 7, value: 'Album' }]), { title: 'Song', artist: 'Band', cover: '' }, 'CarPlay keys');
eq(fromCarPlay(null), { title: '', artist: '', cover: '' }, 'nothing');

let t = 1000;
const np = new NowPlaying({ signals: {}, log: { info() {}, warn() {} }, now: () => t });
const seen = [];
np.on('song', (s) => seen.push(s.title));
np.got({ title: 'First', artist: 'A' });
eq(seen, [], 'the song at start is not a change');
np.got({ title: 'First', artist: 'A' });
np.got({ title: 'Second', artist: 'B' });
eq(seen, ['Second'], 'a new song');
t += 5000;
np.got({ title: '', artist: 'Only artist' });
eq(seen, ['Second'], 'untitled soon after a titled one: ignored');

// the song's progress: counts on while playing, holds while paused; ms when over 6 h; gone with the song
np.gotTime({ elapsed: 65, total: 200, hasProgress: true });
eq(np.progress(), { elapsed: 65, total: 200 }, 'where the song is');
t += 3000;
eq(np.progress(), { elapsed: 68, total: 200 }, 'playing: counts on');
np.gotTime({ elapsed: 67.6, total: 200 });
eq(np.progress(), { elapsed: 68, total: 200 }, 'playing: a time near the one counted keeps it');
t += 400;
np.gotTime({ elapsed: 68, total: 200 });
eq(Math.floor(np.progress().elapsed), 68, 'the second shown does not go back');
np.gotTime({ elapsed: 120, total: 200 });
eq(np.progress(), { elapsed: 120, total: 200 }, 'a jump: taken');
np.gotTime({ elapsed: 68, total: 200 });
eq(np.progress(), { elapsed: 68, total: 200 }, 'back: taken');
np.gotState('PAUSE');
t += 5000;
eq(np.progress(), { elapsed: 68, total: 200 }, 'paused: holds');
np.gotTime({ elapsed: 90000, total: 240000 });
eq(np.progress(), { elapsed: 90, total: 240 }, 'in ms: seconds');
np.gotTime({ hasProgress: false });
eq(np.progress(), null, 'no progress: none');
np.gotTime({ elapsed: 5, total: 100 });
np.got({ title: 'Third', artist: 'C' });
eq(np.progress(), null, 'another song: none until it says');

const np2 = new NowPlaying({ signals: {}, log: { info() {}, warn() {} }, now: () => t });
const seen2 = [];
np2.on('song', (s) => seen2.push(s.artist));
np2.got({ title: 'X', artist: 'Y' });
np2.titledAt = -Infinity;
np2.got({ title: '', artist: 'Radio' });
setTimeout(() => {
    eq(seen2, ['Radio'], 'untitled item after its wait');
    console.log('now playing: ' + checks + ' checks pass');
}, UNTITLED_MS + 50);
