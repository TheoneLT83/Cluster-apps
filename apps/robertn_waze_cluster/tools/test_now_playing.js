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
eq(fromCarPlay([{ key: 'ARTIST', value: 'Band' }, { key: { value: 3 }, value: 'Song 🎵' }, { key: 7, value: 'Album' }]), { title: 'Song', artist: 'Band', cover: '', carplay: true }, 'CarPlay keys');
eq(fromCarPlay(null), { title: '', artist: '', cover: '', carplay: true }, 'nothing');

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

// the radio: its lines UNDEFINED, the station first
eq(fromHmi({ firstLineText: 'LRT Radijas', firstLineType: 'UNDEFINED', secondLineText: 'Žinios', secondLineType: 'UNDEFINED' }),
    { title: 'LRT Radijas', artist: 'Žinios' }, 'radio: the station, then its text');
eq(fromHmi({ firstLineText: 'Song', firstLineType: 'TITLE', secondLineText: 'Album', secondLineType: 'ALBUM' }),
    { title: 'Song', artist: '' }, 'typed lines: by their types');

// the centre screen's picture: whole, in chunks, the rear screens' left out, none
// the radio: the HMI says it has no time; CarPlay's, still sent from the background, is left out until the HMI has one
const npr = new NowPlaying({ signals: {}, log: { info() {}, warn() {} }, now: () => t });
npr.gotTime({ elapsed: 30, total: 200 }, true);
eq(npr.progress(), { elapsed: 30, total: 200 }, 'CarPlay\'s time');
npr.gotTime({ elapsed: 0, total: 0, hasProgress: false });
eq(npr.progress(), null, 'the radio: none');
npr.gotTime({ elapsed: 31, total: 200 }, true);
eq(npr.progress(), null, 'the radio: CarPlay\'s time left out');
npr.gotTime({ elapsed: 40, total: 200, hasProgress: true });
npr.gotTime({ elapsed: 40, total: 200 }, true);
eq(npr.progress(), { elapsed: 40, total: 200 }, 'a song again: its time');

// album pictures (cover_art.js): PNGs of the kinds players send, 2 x 2, one row filtered
{
    const zlib = require('zlib'), { decodePng } = require('../app/cover_art.js');
    const chunk = (kind, body) => { const n = Buffer.alloc(4); n.writeUInt32BE(body.length); return Buffer.concat([n, Buffer.from(kind), body, Buffer.alloc(4)]); };
    const png = (depth, type, rows, extra) => {
        const head = Buffer.alloc(13); head.writeUInt32BE(2, 0); head.writeUInt32BE(2, 4); head[8] = depth; head[9] = type;
        return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head)].concat(extra || [], [chunk('IDAT', zlib.deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]));
    };
    const px = (b) => { const p = decodePng(b); return p && Array.from(p.data); };
    eq(px(png(8, 0, [0, 10, 20, 2, 5, 5])), [10, 10, 10, 255, 20, 20, 20, 255, 15, 15, 15, 255, 25, 25, 25, 255], 'grey, its second row on the first');
    eq(px(png(1, 3, [0, 0x40, 0, 0x80], [chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6])), chunk('tRNS', Buffer.from([0]))])),
        [1, 2, 3, 0, 4, 5, 6, 255, 4, 5, 6, 255, 1, 2, 3, 0], 'a palette of 1 bit, one colour clear');
    eq(px(png(8, 4, [0, 10, 255, 20, 128, 0, 1, 2, 3, 4])), [10, 10, 10, 255, 20, 20, 20, 128, 1, 1, 1, 2, 3, 3, 3, 4], 'grey with alpha');
    eq(px(png(8, 2, [1, 1, 2, 3, 1, 1, 1, 0, 9, 9, 9, 8, 8, 8])), [1, 2, 3, 255, 2, 3, 4, 255, 9, 9, 9, 255, 8, 8, 8, 255], 'RGB');
    eq(decodePng(png(8, 0, [7, 1, 2, 0, 1, 2])), null, 'an unknown filter: refused');
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const np3 = new NowPlaying({ signals: {}, log: { info() {}, warn() {} }, now: () => t });
np3.gotPicture({ coverArt: PNG, coverArtId: 7, trackId: 1, offset: 0, totalSize: PNG.length, sink: 'FRONT' });
eq(np3.picture() && np3.picture().bytes, PNG, 'picture: whole');
const k1 = np3.picture().key;
np3.gotPicture({ coverArt: PNG.slice(0, 4), coverArtId: 8, trackId: 1, offset: 0, totalSize: PNG.length, sink: 'FRONT' });
eq(np3.picture().key, k1, 'picture: half of the next one keeps the last');
np3.gotPicture({ coverArt: PNG.slice(4), coverArtId: 8, trackId: 1, offset: 4, totalSize: PNG.length, sink: 'FRONT' });
eq(np3.picture().key, k1, 'picture: the same bytes again, the same key');
const PNG2 = Buffer.concat([PNG, Buffer.from([9])]);
np3.gotPicture({ coverArt: PNG2.slice(0, 6), coverArtId: 9, trackId: 2, offset: 0, totalSize: PNG2.length, sink: 'FRONT' });
np3.gotPicture({ coverArt: PNG2.slice(6), coverArtId: 9, trackId: 2, offset: 6, totalSize: PNG2.length, sink: 'FRONT' });
eq(np3.picture().bytes, PNG2, 'picture: from its chunks');
np3.gotPicture({ coverArt: PNG, coverArtId: 3, trackId: 3, offset: 0, totalSize: PNG.length, sink: 'FOND_LEFT' });
eq(np3.picture().bytes, PNG2, 'picture: a rear screen\'s left out');
np3.gotPicture({ coverArt: Buffer.alloc(20, 7), coverArtId: 4, trackId: 4, offset: 0, totalSize: 20, sink: 'FRONT' });
eq(np3.picture().bytes, PNG2, 'picture: bytes of no image left out');
np3.gotPicture({ coverArt: PNG.slice(4), coverArtId: 5, trackId: 5, offset: 4, totalSize: PNG.length, sink: 'FRONT' });
eq(np3.picture().bytes, PNG2, 'picture: a chunk of a transfer that never started left out');
np3.gotPicture({ coverArt: [], totalSize: 0, sink: 'FRONT' });
eq(np3.picture().bytes, PNG2, 'picture: none during the song keeps it');

// a new song: asks again until its picture comes; the HMI's none then clears the old one CLEAR_MS on
const due = [], asked = [];
np3.later = (ms, fn) => due.push([ms, fn]);
np3.picSub = { proxy: { getValue: (f) => { asked.push(f); return Promise.resolve({ coverArt: [], totalSize: 0 }); } } };
t += 10000;
np3.take({ title: 'Next', artist: 'Band' });
eq(due.map((d) => d[0]), [1200, 1800], 'new song: asks again at 1.2 s and 1.8 s');
due.splice(0).forEach((d) => d[1]());
eq(asked, ['coverArt', 'coverArt'], 'new song: asked for its picture');
np3.gotPicture({ coverArt: [], totalSize: 0, sink: 'FRONT' });
eq(due.map((d) => d[0]), [5000], 'new song, none: the old picture goes later');
eq(np3.picture().bytes, PNG2, 'new song, none: kept meanwhile');
due.splice(0).forEach((d) => d[1]());
eq(np3.picture(), null, 'new song, none: then gone');
np3.take({ title: 'Third', artist: 'Band' });
due.length = 0;
np3.gotPicture({ coverArt: PNG, coverArtId: 6, trackId: 6, offset: 0, totalSize: PNG.length, sink: 'FRONT' });
np3.gotPicture({ coverArt: [], totalSize: 0, sink: 'FRONT' });
eq(due.length, 0, 'new song with its picture: none after it keeps it');
np3.later = NowPlaying.prototype.later;

// CarPlay's cover only while its song plays
np3.got({ title: 'Dreamer', artist: 'Sako', cover: '/tmp/a.jpg', carplay: true });
np3.first = false;
np3.got({ title: 'Dreamer • Lossless', artist: 'Sako' });
eq(np3.cover(), '/tmp/a.jpg', 'cover: the centre screen\'s name for CarPlay\'s song');
np3.got({ title: 'LRT Radijas', artist: 'Žinios' });
eq(np3.cover(), '', 'cover: none over the radio');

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
