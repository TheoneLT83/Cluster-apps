// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The decoder over a fake video driver (fake_va.h), on streams that are real
 * down to their slice headers. (Its references on real streams:
 * h264_refs_test.cpp.)
 *
 * What comes out: each picture in the rect and at the size asked for
 * (src_crop, parts, layouts), from the access unit it was asked for; the
 * scaler run only for what is not the decoded picture as it is; a picture
 * equal to the one before as the same, unpacked, and the others with their
 * exact levels. Pictures in the GPU's memory: decoded straight into it,
 * never over one that is held or referred to; scaled into it otherwise; a
 * frame that finds none free gets it later. A frame decoded without a
 * picture gets it late. What cannot go on: parameter sets and pictures the
 * engine does not take, damaged and lost ones, a driver that fails. */
#include <stdio.h>

#include <algorithm>
#include <string>
#include <vector>

#include "decoder.h"
#include "fake_va.h"
#include "log.h"

using fake_va::access_unit;
using fake_va::calls;
using fake_va::count;
using fake_va::count_prefix;
using fake_va::parameter_sets;
using fake_va::Writer;
using woc::Decoder;
using woc::LayoutCrop;
using woc::OutputPart;
using woc::SourceCrop;
using woc::VideoFrame;

static int failures = 0;

static void expect(bool ok, const char *what)
{
    if (!ok) {
        fprintf(stderr, "FAIL: %s\n", what);
        for (const std::string &c : calls)
            fprintf(stderr, "    %s\n", c.c_str());
        failures++;
    }
}

namespace {

const char *const kCarPlay = "1088x480", *const kAndroidAuto = "1280x720";
const char *const kAndroidAutoCrop = "1280x720:0,0,1280,564";

struct Run {
    Decoder dec;
    /* Each frame: its atlas's first byte, 0 for the same picture again, -1
     * for none. */
    std::vector<int> frames;
    std::vector<uint8_t> pictures;   /* the atlases' first bytes */
    bool whole = true;               /* every atlas one level throughout */
    std::vector<int> held, corrupted;
    uint32_t ow = 1088, oh = 480;    /* the size every frame comes at */
    OutputPart part;                 /* and the part it is (set_part) */
    std::string error;               /* the last feed's */

    explicit Run(const char *crop = "", unsigned level_bits = 0, uint32_t w = 1088, uint32_t h = 480) : ow(w), oh(h)
    {
        calls.clear();
        SourceCrop c;
        parse_source_crop(crop, &c);
        std::string err;
        if (!dec.init("/dev/null", w, h, level_bits, &err, c))
            fprintf(stderr, "init: %s\n", err.c_str());
    }
    Decoder::FrameSink sink()
    {
        return [this](const VideoFrame &f) {
            expect(f.w == ow && f.h == oh && f.part == part, "every frame of the output size, the part it is");
            expect(!(f.same && f.atlas), "the same picture has no atlas");
            held.push_back(f.held);
            corrupted.push_back(f.corrupted);
            frames.push_back(f.atlas ? (*f.atlas)[0] : f.same ? 0 : -1);
            if (!f.atlas)
                return;
            expect(f.atlas->size() == (size_t)f.w * (f.h + f.h / 2), "the atlas of the frame's size");
            pictures.push_back((*f.atlas)[0]);
            for (uint8_t b : *f.atlas)
                whole = whole && b == (*f.atlas)[0];
        };
    }
    void bytes(const std::string &au, bool picture = true)
    {
        error.clear();
        dec.feed((const uint8_t *)au.data(), au.size(), sink(), &error, true, picture);
        expect(count("overwritten") == 0, "no picture decoded over one it refers to");
    }
    void feed(const char *sps, bool idr, uint8_t content, bool picture = true) { bytes(access_unit(sps, idr, content), picture); }
    /* picture_skipped through this run's sink. */
    bool late()
    {
        std::string err;
        const bool ok = dec.picture_skipped(sink(), &err);
        expect(err.empty(), "a late picture without an error");
        return ok;
    }
    /* A sequence: its SPS with an IDR, then n - 1 P frames. */
    void sequence(const char *size, int n, uint8_t first)
    {
        feed(size, true, first);
        for (int i = 1; i < n; i++)
            feed(nullptr, false, (uint8_t)(first + i));
    }
};

typedef std::vector<uint8_t> Contents;

}  // namespace

/* Frames in the GPU's memory: only once a set is used, for its size, and
 * back at any time with the sequence going on. */
static void pictures()
{
    calls.clear();
    Decoder dec;
    std::string err;
    dec.init("/dev/null", 1088, 480, 0, &err);
    std::vector<VideoFrame> got;
    std::vector<int> first;
    auto bytes = [&](const std::string &au, bool picture = true) {
        dec.feed((const uint8_t *)au.data(), au.size(), [&](const VideoFrame &f) {
            got.push_back(f);
            first.push_back(f.atlas ? (*f.atlas)[0] : -1);
        }, &err, true, picture);
        return got.empty() ? VideoFrame() : got.back();
    };
    auto feed = [&](const char *sps, bool idr, uint8_t content, bool picture = true) {
        return bytes(access_unit(sps, idr, content), picture);
    };
    auto free_all = [&] { got.clear(); };
    auto shows = [&](const VideoFrame &f, uint8_t content) {
        std::vector<uint8_t> luma;
        return f.picture && dec.picture_luma(*f.picture, 32, &luma) &&
               luma.size() == (size_t)((f.w + 31) / 32) * ((f.h + 31) / 32) &&
               std::count(luma.begin(), luma.end(), content) == (long)luma.size();
    };
    expect(feed(kCarPlay, true, 1).atlas && !dec.pictures(), "pictures: none unless wanted");
    dec.want_pictures(true);
    expect(feed(nullptr, false, 2).atlas && dec.pictures() && dec.pictures()->w == 1088, "pictures: a set, its frames not in it yet");
    dec.use_pictures(dec.pictures());
    const int made = count_prefix("copy") + count_prefix("scale");
    VideoFrame f = feed(nullptr, false, 3);
    expect(f.picture && !f.atlas && !f.same && f.picture->set == dec.pictures() && f.w == 1088 && f.h == 480 && f.held == 0,
           "pictures: the next frame in it");
    expect(shows(f, 3), "pictures: looked at");
    expect(feed(nullptr, false, 3).picture != nullptr, "pictures: the same picture again is a frame like any");
    expect(count_prefix("copy") + count_prefix("scale") == made, "pictures: decoded straight into it");
    expect(count("context 1088x480") == 1, "pictures: the sequence's decode left alone");
    /* All held: a frame without a picture, then again with one. */
    for (int i = 0; i < 5; i++)
        feed(nullptr, false, (uint8_t)(10 + i));
    bool kept = true;
    for (size_t i = got.size() - 5; i < got.size(); i++)
        kept = kept && shows(got[i], (uint8_t)(10 + i - (got.size() - 5)));
    expect(kept, "pictures: each held one kept as it came");
    f = feed(nullptr, false, 20);
    expect(f.missed && !f.picture && !f.atlas && !f.same && err.empty(), "pictures: with every one held, none");
    f = VideoFrame();
    free_all();
    expect(dec.picture_skipped([&](const VideoFrame &v) { f = v; }, &err) && !f.missed && shows(f, 20),
           "pictures: one free again, that frame gets it");
    f = VideoFrame();
    expect(shows(feed(nullptr, false, 21), 21), "pictures: let go of, one again");
    /* Back to system memory: the newest frame again, whole, without a new one. */
    free_all();
    dec.use_pictures(nullptr);
    first.clear();
    expect(dec.picture_skipped([&](const VideoFrame &v) { first.push_back(v.atlas ? (*v.atlas)[0] : -1); }, &err) && first.size() == 1 && first[0] == 21,
           "pictures: used no more, the newest frame comes again whole");
    expect(feed(nullptr, false, 22).atlas && first.back() == 22, "pictures: and the next as ever");
    /* Another size: another set, and its frames whole until that is used. */
    dec.use_pictures(dec.pictures());
    expect(feed(nullptr, false, 23).picture != nullptr, "pictures: used again");
    free_all();
    OutputPart p;
    p.x = 0; p.y = 0; p.w = 544; p.h = 480; p.dw = 272; p.dh = 240;
    dec.set_part(p);
    f = feed(nullptr, false, 24);
    expect(f.atlas && f.w == 272 && dec.pictures() && dec.pictures()->w == 272, "pictures: a part of the output whole first, and a set for it");
    dec.use_pictures(dec.pictures());
    f = feed(nullptr, false, 25);
    expect(shows(f, 25) && f.part == p && f.h == 240, "pictures: then in that, scaled into it");
    f = VideoFrame();
    free_all();
    dec.want_pictures(false);
    expect(feed(nullptr, false, 26).atlas && !dec.pictures(), "pictures: not wanted: none kept");
    /* A new sequence starts in system memory and goes on in a set. */
    dec.want_pictures(true);
    dec.set_part(OutputPart());
    feed("1280x720", true, 30);
    dec.use_pictures(dec.pictures());
    expect(shows(feed(nullptr, false, 31), 31), "pictures: in a new sequence too");
    free_all();
    /* A layout that is the stream's top left as it is: straight too, with
     * the references of the pictures before it. */
    dec.set_layout(LayoutCrop{SourceCrop{1920, 720, 0, 0, 1088, 480}, 1088, 480, {}});
    feed("1920x720", true, 32);
    dec.use_pictures(dec.pictures());
    const int scaled = count_prefix("scale");
    f = feed(nullptr, false, 33);
    expect(shows(f, 33) && f.layout && count_prefix("scale") == scaled, "pictures: a layout at the top left decoded straight into it");
    free_all();
    /* A stream with four references, as phones send, whose taker holds on to
     * three pictures: straight too, each of the newest frames kept whole. */
    bytes(parameter_sets("1088x480", 4) + access_unit(nullptr, true, 40));
    dec.use_pictures(dec.pictures());
    free_all();
    const int before = count_prefix("scale");
    bool all = true;
    for (int i = 0; i < 12; i++) {
        all = shows(bytes(access_unit(nullptr, false, (uint8_t)(41 + i))), (uint8_t)(41 + i)) && all;
        if (got.size() > 3)
            got.erase(got.begin());
    }
    expect(all && count_prefix("scale") == before, "pictures: with four references, decoded straight into it");
    /* The taker holds three old ones on: with the four references every one
     * is held, and the oldest reference moves out for the next. */
    for (int i = 0; i < 6; i++) {
        all = shows(bytes(access_unit(nullptr, false, (uint8_t)(60 + i))), (uint8_t)(60 + i)) && all;
        got.pop_back();
    }
    expect(all && count_prefix("scale") == before + 2,
           "pictures: none left for the references: one of them moves");
    expect(shows(got[0], 50) && shows(got[1], 51) && shows(got[2], 52), "pictures: the ones held kept as they came");
    /* Moving one fails, then scaling into the one that frame's marking freed:
     * two of the failures in a row that are the end. */
    fake_va::scale_fault = {0, 2};
    const size_t came = got.size();
    bytes(access_unit(nullptr, false, 70));
    expect(got.size() == came && !err.empty() && dec.failure().empty(), "pictures: a move that fails: that picture lost");
    fake_va::scale_fault = {0, 1};
    dec.picture_skipped([](const VideoFrame &) {}, &err);
    expect(!dec.failure().empty(), "pictures: and counted with the failure after it");
    err.clear();
    expect(count("overwritten") == 0 && err.empty(), "pictures: none decoded over one it refers to");
    free_all();
    /* What cannot be made is a failure, said once, and no picture is then
     * made another way. */
    fake_va::refuse_shared = true;
    Decoder bad;
    bad.init("/dev/null", 1088, 480, 0, &err);
    bad.want_pictures(true);
    const int errors = cld::log_errors;
    for (int i = 0; i < 4; i++) {
        const std::string au = access_unit(i ? nullptr : kCarPlay, !i, (uint8_t)(40 + i));
        bad.feed((const uint8_t *)au.data(), au.size(), [](const VideoFrame &) {}, &err, true);
    }
    expect(!bad.failure().empty() && !bad.pictures() && cld::log_errors - errors == 1, "pictures: a failure is told");
    fake_va::refuse_shared = false;
}

/* Streams that are not whole, and ones the engine does not decode. */
static void not_whole()
{
    {
        Run r;
        r.sequence(kCarPlay, 3, 1);
        fake_va::damaged = 4;
        for (uint8_t c = 4; c <= 5; c++)
            r.feed(nullptr, false, c);
        fake_va::damaged = 0;
        fake_va::lose_frame();
        r.feed(nullptr, false, 7);
        r.feed(nullptr, false, 8);
        expect(r.pictures == Contents({1, 2, 3, 4, 5, 7, 8}), "losses: every frame that came");
        expect(r.corrupted == std::vector<int>({0, 0, 0, VideoFrame::kDamaged, 0, VideoFrame::kMissingReference, 0}),
               "losses: a picture with errors, and the one after a lost frame, told");
    }
    {
        /* The first slice of a picture lost: its second, of other numbers,
         * comes with the picture before it. */
        Run r;
        r.feed(kCarPlay, true, 1);
        Writer second;
        second.ue(1000).ue(5).ue(0).u(4, 2).u(2, 0).u(1, 0).ue(0).se(0);
        r.bytes(access_unit(nullptr, false, 2) + second.slice(0x41, 3));
        expect(r.pictures == Contents({1, 2, 3}) && r.corrupted.back() == VideoFrame::kDamaged,
               "losses: two pictures of one access unit, the second told damaged");
    }
    {
        /* A slice header cut short: the picture without it. Alone: none. */
        Run r;
        r.feed(kCarPlay, true, 1);
        r.bytes(access_unit(nullptr, false, 2) + std::string("\0\0\0\1\x41\x04", 6));
        expect(r.pictures == Contents({1, 2}) && r.corrupted.back() == VideoFrame::kDamaged && r.error.empty(),
               "losses: a slice cut short");
        r.bytes(std::string("\0\0\0\1\x41\x9a", 6));
        expect(r.pictures.size() == 2 && !r.error.empty() && r.dec.decoding(), "losses: nothing left of a picture: an error");
        r.feed(nullptr, false, 3);
        expect(r.pictures.back() == 3, "losses: and on with the next");
    }
    {
        /* Nothing before an SPS; nothing but a keyframe after it. */
        Run r;
        r.feed(nullptr, true, 1);
        expect(r.frames.empty() && !r.dec.decoding() && r.error.empty(), "start: nothing before an SPS");
        r.bytes(parameter_sets(kCarPlay) + access_unit(nullptr, false, 2));
        expect(r.frames.empty() && r.dec.decoding() && r.error.empty(), "start: nothing before a keyframe");
        const std::string recovery("\0\0\0\1\x06\x06\x01\xc4\x80", 9);
        r.bytes(recovery + access_unit(nullptr, false, 3));
        r.feed(nullptr, false, 4);
        expect(r.pictures == Contents({3, 4}), "start: at a recovery point");
    }
    {
        /* kFailLimit access units in a row the driver refuses. */
        Run r;
        r.sequence(kCarPlay, 2, 1);
        fake_va::decode_fault.times = Decoder::kFailLimit;
        for (int i = 1; i < Decoder::kFailLimit; i++)
            r.feed(nullptr, false, 3);
        expect(r.dec.decoding() && !r.error.empty(), "driver errors: on with the next access unit");
        r.feed(nullptr, false, 3);
        expect(!r.dec.decoding() && r.pictures == Contents({1, 2}), "driver errors: as many in a row give the sequence up");
        expect(fake_va::tiled() == 0, "driver errors: and every surface it decoded into");
        r.feed(nullptr, false, 4);
        r.sequence(kCarPlay, 2, 5);
        expect(r.dec.decoding() && r.pictures == Contents({1, 2, 5, 6}), "driver errors: the next SPS starts again");
        expect(count("context 1088x480") == 2 && r.dec.failure().empty(), "driver errors: in a context of its own");
        fake_va::refuse_context = true;
        r.feed(kAndroidAuto, true, 7);
        fake_va::refuse_context = false;
        expect(r.dec.failure().find("1280x720") != std::string::npos, "the engine not set up for a size it takes: a failure");
    }
    {
        /* NAL units with others inside, as an RTP payload can hold: an SPS's
         * PPS replaced after a slice by one of an SPS that is not there. */
        Run r;
        const auto nal = [&](const std::string &s) {
            r.error.clear();
            r.dec.feed_nal((const uint8_t *)s.data(), s.size(), r.sink(), &r.error);
        };
        Writer lost;
        lost.ue(0).ue(9).u(1, 1).u(1, 0).ue(0).ue(0).ue(0).u(1, 0).u(2, 0).se(0).se(0).se(0).u(3, 0);
        const std::string pps = lost.nal(0x68);
        r.feed(kCarPlay, true, 1);
        nal((access_unit(nullptr, false, 2) + pps).substr(4));
        r.dec.feed_nal(nullptr, 0, r.sink(), &r.error, true);
        expect(r.pictures == Contents({1, 2}), "a PPS after a slice: the slice keeps the one before");
        nal(access_unit(nullptr, false, 3).substr(4));
        r.dec.feed_nal(nullptr, 0, r.sink(), &r.error, true);
        expect(r.pictures.size() == 2 && !r.error.empty(), "and the next slice has none");
        r.feed(kCarPlay, true, 4);
        nal((access_unit(nullptr, false, 5) + parameter_sets("64x64") + access_unit(nullptr, true, 6)).substr(4));
        r.dec.feed_nal(nullptr, 0, r.sink(), &r.error, true);
        expect(r.pictures == Contents({1, 2, 4, 5, 6}) && count("scale 0,0,64,64 1088x480") == 1 && r.error.empty(),
               "two sequences in one unit: each picture in its own");
    }
    {
        /* More slices than are taken: the picture of the others, told so. */
        Run r;
        r.feed(kCarPlay, true, 1);
        std::string au = access_unit(nullptr, false, 2);
        for (uint32_t i = 1; i < 9000; i++) {
            Writer s;
            s.ue(1 + i % 1999).ue(5).ue(0).u(4, 1).u(2, 0).u(1, 0).ue(0).se(0);
            au += s.slice(0x41, 2);
        }
        r.bytes(au);
        expect(r.pictures == Contents({1, 2}) && r.corrupted.back() == VideoFrame::kDamaged, "more slices than are taken");
    }
    {
        /* Values the driver is not to get: a QP past 51, long-term indexes
         * past the references there are. */
        Run r;
        r.feed(kCarPlay, true, 1);
        const auto slice = [](int32_t qp, unsigned op, uint32_t index) {
            Writer s;
            s.ue(0).ue(5).ue(0).u(4, 1).u(2, 0).u(1, op != 0);
            if (op)
                s.ue(op).ue(index).ue(0);
            return s.ue(0).se(qp).slice(0x41, 9);
        };
        for (const std::string &s : {slice(26, 0, 0), slice(-27, 0, 0), slice(0, 6, 1), slice(0, 2, 1), slice(0, 4, 2), slice(0, 1, 16)}) {
            r.bytes(s);
            expect(r.pictures.size() == 1 && !r.error.empty(), "a value out of range: no picture");
        }
        r.bytes(slice(25, 6, 0));
        expect(r.pictures == Contents({1, 9}) && r.error.empty(), "the largest in range");
    }
    {
        /* What the engine does not decode, with the reason. */
        Writer sps, groups;
        sps.u(8, 77).u(8, 0).u(8, 42).ue(0).ue(0).ue(2).ue(1).u(1, 0).ue(67).ue(14).u(1, 0).u(1, 0).u(1, 1).u(1, 0).u(1, 0);
        const std::string whole = parameter_sets(kCarPlay), pps = whole.substr(whole.find("\x68") - 4);
        Run r;
        r.bytes(sps.nal(0x67) + pps + access_unit(nullptr, true, 1));
        expect(r.frames.empty() && !r.dec.decoding() && r.error.find("interlaced") != std::string::npos, "refused: interlaced video");
        groups.ue(0).ue(0).u(1, 0).u(1, 0).ue(1).ue(0).ue(0).ue(0);
        r.bytes(whole + groups.nal(0x68) + access_unit(nullptr, true, 1));
        expect(r.frames.empty() && r.error.find("slice groups") != std::string::npos, "refused: slice groups");
        r.feed("16x14", true, 1);
        expect(r.frames.empty() && r.error.find("16x16 at least") != std::string::npos && r.dec.failure().empty(), "refused: too small");
        r.sequence(kCarPlay, 2, 3);
        expect(r.pictures == Contents({3, 4}) && r.error.empty(), "refused: and on with one it does");
        r.sequence("16x16", 2, 5);
        expect(r.pictures == Contents({3, 4, 5, 6}) && count("scale 0,0,16,16 1088x480") == 2, "the smallest");
        r.dec.set_part(OutputPart{0, 0, 544, 480, 272, 240});
        r.feed(nullptr, false, 7);
        r.dec.set_part(OutputPart());
        r.dec.set_layout(LayoutCrop{SourceCrop{16, 16, 0, 0, 16, 2}, 64, 32, {}});
        r.feed(nullptr, false, 8);
        expect(r.pictures == Contents({3, 4, 5, 6, 7, 8}) && count("scale 0,0,16,16 1088x480") == 4, "a part or a layout of less: whole");
    }
    {
        /* Parameter sets that did not arrive, and ones that change alone. */
        Run r;
        r.feed(kCarPlay, true, 1);
        Writer other;
        other.ue(0).ue(5).ue(3).u(4, 1).u(2, 0).u(1, 0).ue(0).se(0);
        r.bytes(other.slice(0x41, 2));
        expect(r.pictures.size() == 1 && !r.error.empty(), "a slice of a PPS that did not arrive: an error");
        r.bytes(parameter_sets(kCarPlay) + access_unit(nullptr, false, 3));
        expect(r.pictures == Contents({1, 3}) && count("context 1088x480") == 1, "the same parameter sets again: the sequence goes on");
    }
    {
        /* The scaler failing: once loses the picture, kGpuFailLimit times in
         * a row is the end, whatever works in between. */
        Run r;
        fake_va::scale_fault = {1, 1};
        r.sequence(kCarPlay, 4, 1);
        expect(r.pictures == Contents({1, 3, 4}) && r.dec.failure().empty(), "a scaler run failing alone: that picture lost");
        fake_va::scale_fault = {0, 2};
        for (uint8_t c = 5; c <= 7; c++)
            r.feed(nullptr, false, c);
        fake_va::scale_fault = {0, 2};
        for (uint8_t c = 8; c <= 10; c++)
            r.feed(nullptr, false, c);
        expect(r.pictures == Contents({1, 3, 4, 7, 10}) && r.dec.failure().empty(), "a good one between: counted again");
        fake_va::scale_fault = {0, 3};
        for (uint8_t c = 11; c <= 13; c++)
            r.feed(nullptr, false, c);
        expect(!r.dec.failure().empty(), "three in a row: a failure");
    }
    {
        Run r;
        fake_va::refuse_surfaces = true;
        r.feed(kCarPlay, true, 1);
        fake_va::refuse_surfaces = false;
        expect(r.frames.empty() && !r.dec.failure().empty(), "no memory for surfaces: a failure");
    }
}

int main()
{
    pictures();
    not_whole();
    {
        /* Each SPS to the SPS sink, from its header byte to the next start
         * code. */
        Run r;
        std::vector<std::string> sps;
        r.dec.on_sps([&](const uint8_t *nal, size_t len) { sps.emplace_back((const char *)nal, len); });
        r.sequence(kCarPlay, 3, 10);
        r.sequence(kAndroidAuto, 2, 20);
        const auto nal = [](const char *size) {
            const std::string s = parameter_sets(size).substr(4);
            return s.substr(0, s.find(std::string("\0\0\0\1", 4)));
        };
        expect(sps == std::vector<std::string>({nal(kCarPlay), nal(kAndroidAuto)}), "each SPS to the SPS sink");
        expect(r.pictures.size() == 5, "each SPS's sequence decoded");
    }
    {
        /* held: a frame out as it is decoded holds none, and an access unit
         * without a frame (a damaged one) is not held. */
        Run r;
        r.sequence(kCarPlay, 2, 10);
        r.bytes(std::string("\0\0\0\1\x41\x9a", 6));
        r.feed(nullptr, false, 13);
        r.feed(nullptr, false, 14);
        expect(r.pictures == Contents({10, 11, 13, 14}), "an access unit without a frame: the others out");
        expect(r.held == std::vector<int>({0, 0, 0, 0}), "an access unit without a frame: none held after it");
    }
    {
        /* Display order without a word of it in the SPS: each frame waits
         * for as many as the level's DPB takes, 16 of this size. */
        Run r("", 0, 640, 352);
        const auto slice = [](uint32_t type, unsigned frame_num, unsigned lsb, uint8_t content) {
            Writer s;
            s.ue(0).ue(type).ue(0).u(4, frame_num);
            if (type == 7)
                s.ue(0);
            s.u(8, lsb);
            if (type == 6)
                s.u(1, 0);
            if (type != 7)
                s.u(1, 0).u(1, 0);   /* the default number of references, in their own order */
            if (type == 6)
                s.u(1, 0);
            if (type != 6)
                s.u(type == 7 ? 2 : 1, 0);
            if (type != 7)
                s.ue(0);
            s.se(0);
            return s.slice(type == 7 ? 0x65 : type == 6 ? 0x01 : 0x41, content);
        };
        const std::string sets = parameter_sets("640x352", 2, 0);
        r.bytes(sets + slice(7, 0, 0, 1));
        r.bytes(slice(5, 1, 4, 2));
        r.bytes(slice(6, 2, 2, 3));
        expect(r.pictures == Contents({1, 2, 3}) && !r.dec.display_order(), "B frames before the next SPS: in decoding order");
        r.bytes(sets + slice(7, 0, 0, 11));
        expect(r.dec.display_order() && r.pictures.size() == 3, "B frames: display order from the next SPS, frames held");
        for (unsigned i = 0; i < 9; i++) {
            r.bytes(slice(5, (2 * i + 1) % 16 - i % 16 + (i > 15 ? 16 : 0), 4 * (i + 1), (uint8_t)(13 + 2 * i)));
            r.bytes(slice(6, (2 * i + 2) % 16 - i % 16 + (i > 15 ? 16 : 0), 4 * (i + 1) - 2, (uint8_t)(12 + 2 * i)));
        }
        expect(r.pictures == Contents({1, 2, 3, 11, 12, 13}) && r.held.back() == 17, "display order: in order, each after as many");
        {
            /* Another size without B slices: decoding order again; so is
             * what comes after a sequence given up. */
            Run other("", 0, 640, 352);
            other.bytes(sets + slice(7, 0, 0, 1));
            other.bytes(slice(6, 1, 2, 2));
            other.bytes(sets + slice(7, 0, 0, 3));
            expect(other.dec.display_order(), "display order again");
            other.feed(kCarPlay, true, 4);
            other.feed(nullptr, false, 5);
            expect(!other.dec.display_order() && other.pictures == Contents({1, 2, 3, 4, 5}) && other.held.back() == 0,
                   "another size without B frames: decoding order");
            other.bytes(sets + slice(7, 0, 0, 6));
            other.bytes(slice(6, 1, 2, 7));
            other.bytes(sets + slice(7, 0, 0, 8));
            expect(other.dec.display_order(), "display order once more");
            fake_va::decode_fault.times = Decoder::kFailLimit;
            for (int i = 0; i < Decoder::kFailLimit; i++)
                other.bytes(slice(5, 1, 4, 9));
            expect(!other.dec.decoding() && !other.dec.display_order(), "a sequence given up: decoding order");
        }
        {
            /* The SPS the first B slice waits for is of another size. */
            Run other("", 0, 640, 352);
            other.bytes(sets + slice(7, 0, 0, 1));
            other.bytes(slice(6, 1, 2, 2));
            other.bytes(parameter_sets("320x176", 2, 0) + slice(7, 0, 0, 3));
            other.bytes(slice(5, 1, 4, 5));
            other.bytes(slice(6, 2, 2, 4));
            expect(other.dec.display_order(), "display order from an SPS of another size");
            other.dec.flush(other.sink());
            expect(other.pictures == Contents({1, 2, 3, 4, 5}), "its B frames in order");
        }
        r.dec.flush(r.sink());
        expect(r.pictures.size() == 22 && std::is_sorted(r.pictures.begin(), r.pictures.end()), "display order: the rest at the end");
        expect(!r.dec.display_order(), "display order: a new stream starts in decoding order");
    }
    {
        Run r(kAndroidAutoCrop);
        r.sequence(kCarPlay, 5, 10);
        expect(r.pictures == Contents({10, 11, 12, 13, 14}), "carplay with a crop: every picture");
        expect(r.held == std::vector<int>(5, 0), "carplay: each frame out as it is decoded");
        expect(count("copy 1088x480") == 5 && count_prefix("scale") == 0, "carplay with a crop: the whole picture, not scaled");
        expect(count("context 1088x480") == 1, "carplay with a crop: one sequence");
    }
    {
        Run r(kAndroidAutoCrop);
        r.sequence(kAndroidAuto, 5, 20);
        expect(r.pictures == Contents({20, 21, 22, 23, 24}), "android auto: every picture");
        expect(count("scale 0,0,1280,564 1088x480") == 5, "android auto: each picture cropped");
    }
    {
        /* One session: Android Auto, then CarPlay's smaller sequence, then
         * Android Auto's again. */
        Run r(kAndroidAutoCrop);
        r.sequence(kAndroidAuto, 3, 30);
        r.sequence(kCarPlay, 3, 40);
        const size_t carplay_from = calls.size();
        r.feed(nullptr, false, 50);
        r.feed(nullptr, false, 51);
        const std::vector<std::string> carplay(calls.begin() + (long)carplay_from, calls.end());
        r.sequence(kAndroidAuto, 3, 60);
        expect(r.pictures == Contents({30, 31, 32, 40, 41, 42, 50, 51, 60, 61, 62}),
               "android auto, carplay, android auto: every picture");
        expect(count("context 1280x720") == 2 && count("context 1088x480") == 1, "a sequence set up for each change");
        expect(count_prefix("scale") == count("scale 0,0,1280,564 1088x480") && count_prefix("scale") == 6, "each picture in its own rect");
        expect(carplay == std::vector<std::string>({"decode 50", "copy 1088x480", "decode 51", "copy 1088x480"}),
               "carplay after android auto: nothing but the decode and the copy");
    }
    {
        /* iDrive 8: the high display's 1920x900 stream whole, then the mid
         * display's layout, then high again. */
        Run r("", 0, 1024, 480);
        r.dec.set_layout(LayoutCrop{SourceCrop{1920, 720, 560, 150, 800, 460}, 612, 352, {}});
        r.sequence("1920x900", 3, 10);
        r.ow = 612;
        r.oh = 352;
        r.sequence("1920x720", 2, 20);
        r.ow = 1024;
        r.oh = 480;
        r.sequence("1920x900", 2, 30);
        expect(r.pictures == Contents({10, 11, 12, 20, 21, 30, 31}), "iDrive 8: every picture of each size");
        expect(count("scale 0,0,1920,900 1024x480") == 5 && count("scale 560,150,800,460 612x352") == 2,
               "iDrive 8: high whole, mid cropped");
    }
    {
        /* A larger stream, then Android Auto's. */
        Run r(kAndroidAutoCrop);
        r.sequence("1920x1080", 2, 70);
        r.sequence(kAndroidAuto, 2, 80);
        expect(r.pictures == Contents({70, 71, 80, 81}), "1920x1080 then android auto: every picture");
        expect(count("scale 0,0,1920,1080 1088x480") == 2 && count("scale 0,0,1280,564 1088x480") == 2,
               "the larger whole, android auto cropped");
    }
    {
        /* The stream's own size, a picture whose sides are not whole
         * macroblocks: as it is. */
        Run r("", 0, 0, 0);
        r.ow = 1920;
        r.oh = 1080;
        r.sequence("1920x1080", 2, 5);
        expect(r.pictures == Contents({5, 6}) && count_prefix("scale") == 0 && count("copy 1920x1088") == 2, "the stream's own size");
    }
    {
        /* Pictures equal to the one before: the last one that came with a
         * picture is what they are compared with, an SPS that keeps the
         * sequence keeps it, and another rect starts afresh. */
        Run r("", 2);
        r.feed(kCarPlay, true, 5);
        r.feed(nullptr, false, 5);
        r.feed(nullptr, false, 5);
        r.feed(nullptr, false, 6);
        r.feed(nullptr, false, 6);
        r.feed(nullptr, false, 9, false);
        r.feed(nullptr, false, 6);
        r.feed(nullptr, false, 5);
        r.feed(kCarPlay, true, 5);
        r.feed(kAndroidAuto, true, 5);
        expect(r.frames == std::vector<int>({5, 0, 0, 6, 0, -1, 0, 5, 0, 5}),
               "the same pictures, the others with their exact levels");
        expect(r.whole, "each atlas packed whole");
        expect(count_prefix("copy") == 9, "every frame with a picture looked at");
        expect(r.dec.pack_us().n == 9, "each compared or packed");
        expect(r.dec.wait_us().n == 10, "the wait for each frame timed");
        /* forgotten, the same picture again comes with its atlas, once */
        r.dec.forget_last();
        r.feed(nullptr, false, 5);
        r.feed(nullptr, false, 5);
        expect(r.frames.size() == 12 && r.frames[10] == 5 && r.frames[11] == 0,
               "after forget_last the last picture again is packed, then the same");
        /* Pictures differing only within level_bits rounding (4 vs 5, 125 vs
         * 126) come out as same without repacking; crossing a rounding
         * boundary packs. */
        for (const uint8_t c : {4, 5, 125, 124, 121})
            r.feed(nullptr, false, c);
        expect(r.frames.size() == 17 && r.frames[12] == 0 && r.frames[13] == 0 && r.frames[14] == 125 &&
                   r.frames[15] == 0 && r.frames[16] == 121,
               "rounded-level same_picture absorbs sub-rounding LSB noise");
    }
    {
        /* A frame decoded without a picture gets it late (picture_skipped):
         * once, never an older one than the newest, and nothing when the last
         * frame had its picture. */
        Run r;
        r.feed(kCarPlay, true, 10);
        expect(!r.late(), "late: nothing when the last frame had its picture");
        r.feed(nullptr, false, 11, false);
        expect(r.late(), "late: the skipped frame's picture");
        expect(!r.late(), "late: only once");
        r.feed(nullptr, false, 12, false);
        r.feed(nullptr, false, 13);
        expect(!r.late(), "late: nothing once a later frame had its picture");
        r.feed(nullptr, false, 14, false);
        r.feed(nullptr, false, 15, false);
        expect(r.late(), "late: the newest of two skipped frames");
        expect(r.pictures == Contents({10, 11, 13, 15}), "late: each picture the newest frame's");
        expect(r.frames == std::vector<int>({10, -1, 11, -1, 13, -1, -1, 15}), "late: frames in order");
    }
    {
        /* The late picture is cropped as any other. */
        Run r(kAndroidAutoCrop);
        r.feed(kAndroidAuto, true, 20);
        r.feed(nullptr, false, 21, false);
        expect(r.late(), "late: a cropped sequence");
        expect(count("scale 0,0,1280,564 1088x480") == 2, "late: cropped");
        expect(r.pictures == Contents({20, 21}), "late: the cropped sequence's pictures");
    }
    {
        /* An access unit without a frame leaves the skipped frame alone: its
         * late picture still comes. */
        Run r;
        r.feed(kCarPlay, true, 30);
        r.feed(nullptr, false, 31, false);
        r.bytes(std::string("\0\0\0\1\x41\x9a", 6));
        expect(r.late() && r.pictures == Contents({30, 31}), "late: after an access unit without a frame");
    }
    const OutputPart host{24, 0, 1040, 480, 936, 432};   /* a host's 1040x480 of the map, shown at 936x432 */
    {
        /* A part asked for before the stream: each picture the part's rect at
         * the part's size. Unset at a picture: whole again. Another
         * mid-sequence: at the next picture, the first never the same as one
         * before; a late picture as any other. */
        Run r;
        r.dec.set_part(host);
        r.part = host;
        r.ow = 936;
        r.oh = 432;
        r.sequence(kCarPlay, 3, 1);
        expect(count("scale 24,0,1040,480 936x432") == 3, "part: each picture in its rect");
        expect(r.pictures == Contents({1, 2, 3}) && r.whole, "part: every picture");
        r.dec.set_part(OutputPart());
        r.part = OutputPart();
        r.ow = 1088;
        r.oh = 480;
        r.feed(nullptr, false, 3);
        expect(count_prefix("scale") == 3 && count("copy 1088x480") == 1, "part unset: the picture whole");
        expect(r.frames.back() == 3, "part unset: the first picture packed, not the same as the part's");
        const OutputPart q{100, 40, 600, 400, 300, 200}, moved{200, 40, 600, 400, 300, 200};
        r.dec.set_part(q);
        r.part = q;
        r.ow = 300;
        r.oh = 200;
        r.feed(nullptr, false, 5);
        r.feed(nullptr, false, 5);
        expect(count("scale 100,40,600,400 300x200") == 2, "a part mid-sequence: from the next picture");
        expect(r.frames.size() == 6 && r.frames[4] == 5 && r.frames[5] == 0, "a part's pictures compared as any");
        r.dec.set_part(moved);
        r.part = moved;
        r.feed(nullptr, false, 5);
        expect(r.frames.back() == 5, "another part of the same size: its first picture never the same");
        r.feed(nullptr, false, 6, false);
        expect(r.late() && r.pictures.back() == 6 && count("scale 200,40,600,400 300x200") == 2, "a part's late picture");
    }
    {
        /* With src_crop: the part of the crop of each picture. 24..1064 of
         * 1088 is 28.2..1251.8 of 1280: 28..1252, all of its 564 rows. */
        Run r(kAndroidAutoCrop);
        r.dec.set_part(host);
        r.part = host;
        r.ow = 936;
        r.oh = 432;
        r.sequence(kAndroidAuto, 2, 10);
        expect(count("scale 28,0,1224,564 936x432") == 2 && r.pictures == Contents({10, 11}),
               "part with src_crop: each picture in the part's rect of its crop");
    }
    auto warnings_in = [](const std::vector<std::string> &lines) {
        int n = 0;
        for (const std::string &l : lines)
            n += l.find("VPP cannot make the output's") != std::string::npos;
        return n;
    };
    {
        /* A part that is not made (more than 8 times smaller): every picture
         * whole, one warning in a sequence. */
        uint64_t seq = 0;
        std::vector<std::string> lines;
        cld::log_lines_since(&seq, &lines);
        lines.clear();
        Run r;
        r.dec.set_part(OutputPart{0, 0, 1088, 480, 128, 32});
        r.sequence(kCarPlay, 3, 1);
        cld::log_lines_since(&seq, &lines);
        expect(count_prefix("scale") == 0 && count("copy 1088x480") == 3 && warnings_in(lines) == 1,
               "a part too small: whole pictures, one warning");
    }
    {
        /* With src_crop the limit is the scaler's: 1088x480 of the output at
         * 136x60 is 8 times, but it would scale 1280x564 of its input, 9.4
         * times: every picture whole (the CPU scales it). */
        Run r(kAndroidAutoCrop);
        r.dec.set_part(OutputPart{0, 0, 1088, 480, 136, 60});
        r.sequence(kAndroidAuto, 2, 1);
        expect(count("scale 0,0,1280,564 1088x480") == 2 && count_prefix("scale") == 2,
               "a part 8 times smaller in the output, more in src_crop's input: whole pictures");
    }
    /* Layouts (decoder.h) of a 1920x720 stream. */
    auto layout = [](uint32_t x, uint32_t y, uint32_t w, uint32_t h, uint32_t ow, uint32_t oh) {
        return LayoutCrop{woc::SourceCrop{1920, 720, x, y, w, h}, ow, oh, {}};
    };
    const LayoutCrop map = layout(416, 120, 1088, 480, 1088, 480), panel = layout(0, 0, 1920, 720, 1920, 720);
    {
        /* Asked for before the stream: each picture the layout's rect. */
        Run r;
        r.dec.set_layout(map);
        r.sequence("1920x720", 3, 1);
        expect(count("context 1920x720") == 1 && count("scale 416,120,1088,480 1088x480") == 3 && r.pictures == Contents({1, 2, 3}),
               "layout: each picture in the layout's rect");
    }
    {
        /* Switched from the access-unit sink: from that access unit's
         * picture on, in place (one sequence, no keyframe), the first
         * picture after it never the same as the one before. */
        Run r;
        r.dec.set_layout(map);
        int au_n = 0;
        r.dec.on_access_unit([&](const woc::AccessUnit &) {
            au_n++;
            if (au_n == 3 || au_n == 5) {
                r.dec.set_layout(au_n == 3 ? panel : map);
                r.ow = au_n == 3 ? 1920 : 1088;
                r.oh = au_n == 3 ? 720 : 480;
            }
        });
        r.feed("1920x720", true, 7);
        for (int i = 0; i < 5; i++)
            r.feed(nullptr, false, 7);
        expect(r.frames == std::vector<int>({7, 0, 7, 0, 7, 0}), "a switch: its first picture packed, the next the same");
        expect(count("context 1920x720") == 1, "a switch: one sequence");
        expect(count("scale 416,120,1088,480 1088x480") == 4 && count("copy 1920x720") == 2,
               "a switch: at the access unit's picture");
    }
    {
        /* A part (hosted_vpp_scale) while a layout makes another size: none,
         * the layout's pictures whole; back at the output size, the part. */
        Run r;
        r.dec.set_part(host);
        r.dec.set_layout(panel);
        r.ow = 1920;
        r.oh = 720;
        r.sequence("1920x720", 2, 1);
        expect(count_prefix("scale") == 0 && count("copy 1920x720") == 2, "a part while a layout makes another size: none");
        r.dec.set_layout(map);
        r.part = host;
        r.ow = 936;
        r.oh = 432;
        r.feed(nullptr, false, 3);
        expect(count("scale 440,120,1040,480 936x432") == 1 && r.pictures.back() == 3, "back at the output size: the part of the layout's");
    }
    {
        /* Asked for between access units: from the next one; a frame without
         * a picture before it gets its late one in the layout before. */
        Run r;
        r.dec.set_layout(map);
        r.sequence("1920x720", 2, 1);
        r.feed(nullptr, false, 3, false);
        r.dec.set_layout(panel);
        expect(r.late() && r.pictures.back() == 3, "between access units: a late picture in the layout of its access unit");
        r.ow = 1920;
        r.oh = 720;
        r.feed(nullptr, false, 4);
        expect(count("scale 416,120,1088,480 1088x480") == 3 && count("copy 1920x720") == 1 && r.pictures.back() == 4,
               "between access units: from the next one");
    }
    {
        /* An SPS without its PPS in its access unit: the one before serves,
         * the layout still applies. */
        Run r;
        r.dec.set_layout(map);
        r.sequence("1920x720", 2, 1);
        const std::string sets = parameter_sets("1920x720");
        r.bytes(sets.substr(0, sets.find("\x68") - 4) + access_unit(nullptr, false, 3));
        expect(count("scale 416,120,1088,480 1088x480") == 3 && r.pictures.back() == 3 && r.error.empty(),
               "an SPS without its PPS: the layout kept");
    }
    {
        /* A stream of another size (an older preload's 1088x480): exactly as
         * without a layout. */
        Run r;
        r.dec.set_layout(map);
        r.sequence(kCarPlay, 3, 1);
        expect(count_prefix("scale") == 0 && count("copy 1088x480") == 3, "a stream of another size: as without a layout");
    }
    if (failures) {
        fprintf(stderr, "decoder_test: %d failures\n", failures);
        return 1;
    }
    printf("decoder_test: ok\n");
    return 0;
}
