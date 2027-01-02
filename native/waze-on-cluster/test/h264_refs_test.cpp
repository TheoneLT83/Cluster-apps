// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The references of every slice and the order frames come out in, on real
 * streams, against ffmpeg's (test/data/refs_*.h264, x264's encoding of
 * ffmpeg's testsrc2, and refs_*.txt, what ffmpeg's VA-API decoder hands a
 * driver for them, in fake_va.h's form, and the order it outputs the frames
 * in by their place in the stream):
 *   refs_multi     4 references, weighted and reordered lists, 2 slices
 *   refs_b         B frames as references, weighted, 4 references
 *   refs_temporal  B frames with temporal prediction, several IDRs
 * and how the lists stand after frames are lost.
 *
 *   h264_refs_test [STREAM]   STREAM: prints its references instead */
#include <stdio.h>

#include <algorithm>
#include <fstream>
#include <iterator>
#include <sstream>
#include <string>
#include <vector>

#include "check.h"
#include "decoder.h"
#include "fake_va.h"

static std::string read(const std::string &path)
{
    std::ifstream f(path, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}

/* The stream's references, then a line "out" with each frame's place. It
 * runs twice, and this is the second: a decoder that has seen B frames is in
 * display order from its first SPS. */
static std::string decode(const std::string &stream, std::string *err)
{
    fake_va::keep_refs = true;
    woc::Decoder d;
    d.init("/dev/null", 0, 0, 0, err);
    int au = -1;
    std::string order;
    d.on_access_unit([&](const woc::AccessUnit &) { au++; });
    const auto sink = [&](const woc::VideoFrame &f) {
        if (au >= f.held)   /* else the run's before */
            order += " " + std::to_string(au - f.held);
    };
    for (int run = 0; run < 2; run++) {
        fake_va::refs.clear();
        order = "out";
        au = -1;
        d.feed(reinterpret_cast<const uint8_t *>(stream.data()), stream.size(), sink, err, true);
    }
    d.flush(sink);
    std::string s;
    for (const std::string &l : fake_va::refs)
        s += l + "\n";
    return s + order + "\n";
}

static std::string lists_of_last()
{
    return fake_va::refs.back();
}

static void losses()
{
    fake_va::keep_refs = true;
    fake_va::refs.clear();
    woc::Decoder d;
    std::string err;
    std::vector<uint16_t> corrupted;
    d.init("/dev/null", 0, 0, 0, &err);
    const auto feed = [&](const std::string &au) {
        d.feed(reinterpret_cast<const uint8_t *>(au.data()), au.size(),
               [&](const woc::VideoFrame &f) { corrupted.push_back(f.corrupted); }, &err, true);
    };
    /* three references, in the order of the newest first */
    feed(fake_va::parameter_sets("64x64", 3) + fake_va::access_unit(nullptr, true, 1));
    for (uint8_t c = 2; c <= 5; c++)
        feed(fake_va::access_unit(nullptr, false, c));
    ok("lists: the newest first", lists_of_last() == "0 P L0 6 4 2");
    fake_va::lose_frame();
    feed(fake_va::access_unit(nullptr, false, 6));
    ok("a frame lost: the one before it in its place, the rest in theirs", lists_of_last() == "0 P L0 8 8 6");
    ok("a frame lost: told", corrupted == std::vector<uint16_t>({0, 0, 0, 0, 0, woc::VideoFrame::kMissingReference}));
    for (uint8_t c = 7; c <= 9; c++)
        feed(fake_va::access_unit(nullptr, false, c));
    ok("a frame lost: gone from the lists after as many more", lists_of_last() == "0 P L0 16 14 12" && corrupted.back() == 0);
    for (int i = 0; i < 9; i++)
        fake_va::lose_frame();
    feed(fake_va::access_unit(nullptr, false, 10));
    ok("more lost than are kept: the newest for each", lists_of_last() == "0 P L0 18 18 18");
    feed(fake_va::access_unit(nullptr, true, 11));
    feed(fake_va::access_unit(nullptr, false, 12));
    ok("an IDR starts afresh", lists_of_last() == "0 P L0 0 0 0");
    ok("no error", err.empty());
}

int main(int argc, char **argv)
{
    std::string err;
    if (argc > 1) {
        fputs(decode(read(argv[1]), &err).c_str(), stdout);
        if (!err.empty())
            printf("error %s\n", err.c_str());
        return 0;
    }
    for (const char *name : {"multi", "b", "temporal"}) {
        const std::string path = std::string("test/data/refs_") + name, want = read(path + ".txt");
        std::istringstream a(decode(read(path + ".h264"), &err)), b(want);
        std::string x, y;
        int line = 0;
        while (std::getline(a, x) && std::getline(b, y) && x == y)
            line++;
        const bool same = line > 20 && line == std::count(want.begin(), want.end(), '\n');
        ok((std::string(name) + ": every slice's references and the order as ffmpeg's").c_str(), same && err.empty());
        if (!same)
            printf("     line %d: %s\n     ffmpeg:  %s\n", line + 1, x.c_str(), y.c_str());
    }
    losses();
    return failures ? 1 : 0;
}
