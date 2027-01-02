/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* Host test for the tiles coded on the GPU (gpu_tiles.h), on Mesa's software
 * renderer (skipped where there is none), each part by its name:
 * - coder, padded: the tiles that changed are those the CPU finds; the marked
 *   ones are coded within the limit, each picture about as well as
 *   crk::TileCoder codes it, at once and as the next of a movement; sides
 *   that are multiples of 16 and sides that are not; a picture read back. */
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <unistd.h>
#include <vector>

#include "../kit/block_pack.h"
#include "../kit/dirty_tiles.h"
#include "../kit/video_tiles.h"
#include "../kit/yuv_atlas.h"
#include "../src/gpu_tiles.h"
#include "tile_pictures.h"

using namespace crs;
typedef std::vector<uint8_t> Bytes;

static int failures;
static void ok(const char *name, bool cond)
{
    std::printf("%-4s %s\n", cond ? "ok" : "FAIL", name);
    if (!cond) failures++;
}

/* Ready for w x h; false when this host cannot. */
static bool ready(TileGpu &gpu, uint32_t w, uint32_t h)
{
    std::string why;
    TileGpu::State s;
    while ((s = gpu.state(w, h, &why)) == TileGpu::State::Starting)
        usleep(2000);
    if (s == TileGpu::State::Failed)
        std::printf("skip: %s\n", why.c_str());
    return s == TileGpu::State::Ready;
}

static Bytes exact_rgb(const Bytes &atlas, uint32_t w, uint32_t h)
{
    Bytes rgb((size_t)w * h * 3);
    crk::atlas_to_rgb(atlas.data(), w, h, rgb.data());
    return rgb;
}

/* What headers and data draw. */
static Bytes drawn(const uint32_t *head, const uint8_t *data, size_t bytes, uint32_t w, uint32_t h)
{
    const uint32_t across = crk::tiles_across(w), tiles = across * crk::tiles_down(h), pool = crk::tiles_down(h) * crk::kTileTexW;
    Bytes t((size_t)crk::kTileTexW * crk::tile_tex_h(w, h) * 4, 0), rgb((size_t)w * h * 3);
    std::memcpy(&t[(size_t)pool * 4], data, bytes);
    for (uint32_t i = 0; i < tiles; i++) {
        const uint32_t v = crk::tile_data_bytes(head[i]) ? head[i] + (pool << 13) : head[i];
        std::memcpy(&t[((size_t)(i / across) * crk::kTileTexW + i % across) * 4], &v, 4);
    }
    crk::tiles_to_rgb(t.data(), w, h, 0, rgb.data());
    return rgb;
}

static Bytes cpu_coded(const Bytes &a, uint32_t w, uint32_t h, size_t limit)
{
    crk::TileCoder k(w, h);
    const uint32_t tiles = crk::tiles_across(w) * crk::tiles_down(h);
    std::vector<uint32_t> head(tiles);
    Bytes data(limit + 400);
    size_t o = 0;
    k.clear(false);
    for (uint32_t t = 0; t < tiles; t++)
        k.add(a.data(), t);
    k.choose(limit);
    for (uint32_t t = 0; t < tiles; t++) {
        head[t] = k.encode(a.data(), t, (uint32_t)(o / 4), &data[o]);
        o += k.bytes(t);
    }
    return drawn(head.data(), data.data(), o, w, h);
}

static void test_coder(uint32_t w, uint32_t h)
{
    TileGpu gpu;
    if (!ready(gpu, w, h))
        return;
    const uint32_t across = crk::tiles_across(w), tiles = across * crk::tiles_down(h);
    std::vector<Bytes> frames;
    std::vector<std::shared_ptr<GpuPicture>> pics;
    std::srand((int)w);
    for (int i = 0; i < 4; i++) {
        frames.push_back(map_picture(w, h, i));
        if (i == 3)   /* noise the filter drops, and some it does not */
            for (size_t b = 0; b < frames[3].size(); b += 97)
                frames[3][b] = (uint8_t)std::min(255, std::max(0, frames[2][b] + std::rand() % 25 - 12));
        pics.push_back(gpu.upload(frames.back().data(), w, h));
    }
    Bytes back(frames[1].size());
    char b[200];
    std::snprintf(b, sizeof b, "%ux%u: a picture read back is the one it was", w, h);
    ok(b, gpu.read(*pics[1], back.data()) && back == frames[1]);

    std::vector<uint32_t> any, past;
    bool same_marks = true;
    for (unsigned bits : {0u, 2u})
        for (int i = 1; i < 4; i++) {
            same_marks = same_marks && gpu.compare(*pics[(size_t)i], *pics[(size_t)i - 1], bits, 8, &any, &past);
            for (uint32_t t = 0; t < tiles && same_marks; t++) {
                const uint32_t x = t % across * 16, y = t / across * 16, tw = std::min(16u, w - x), th = std::min(16u, h - y);
                uint32_t most = 0;
                for (const crk::PixelRect &r : {crk::PixelRect{x, y, tw, th}, crk::PixelRect{x / 2, h + y / 2, tw / 2, th / 2},
                                                crk::PixelRect{w / 2 + x / 2, h + y / 2, tw / 2, th / 2}})
                    most = std::max<uint32_t>(most, crk::max_abs_diff(frames[(size_t)i - 1].data(), frames[(size_t)i].data(), w, r, bits, 255));
                same_marks = (any[t / 32] >> t % 32 & 1) == (most != 0) && (past[t / 32] >> t % 32 & 1) == (most > 8);
            }
        }
    ok("  the tiles that differ, and past the threshold, are the CPU's", same_marks);

    std::vector<uint32_t> all((tiles + 31) / 32, 0);
    for (uint32_t t = 0; t < tiles; t++)
        all[t / 32] |= 1u << t % 32;
    const size_t most = crk::tile_data_max(w, h);
    auto job = [&](const std::vector<uint32_t> &marks, size_t limit, float price) {
        return TileGpu::Job{marks, TileGpu::data_limit(w, h, limit), price, 650, 850};
    };
    for (size_t limit : {(size_t)w * h / 30, (size_t)w * h / 12, crk::tile_data_max(w, h)}) {
        float price = 0;
        bool fits = true;
        double worst = 99, used = 0;
        for (int i = 0; i < 4; i++) {
            TileGpu::Coded c;
            fits = fits && gpu.code(*pics[(size_t)i], job(all, limit, price), &c) && c.bytes <= limit &&
                   c.least <= c.fair && c.price >= crk::kBestTilePrice;
            if (!fits)
                break;
            price = c.price;
            used += (double)c.bytes / (double)limit / 4;
            const Bytes want = exact_rgb(frames[(size_t)i], w, h);
            worst = std::min(worst, psnr(drawn(c.headers, c.data, c.bytes, w, h), want) - psnr(cpu_coded(frames[(size_t)i], w, h, limit), want));
        }
        std::snprintf(b, sizeof b, "  %zu KB: %.0f %% of it used, at worst %+.2f dB against the CPU's", limit / 1000, used * 100, worst);
        ok(b, fits && worst > -0.6);
    }

    /* Only the marked tiles. */
    std::vector<uint32_t> few((tiles + 31) / 32, 0);
    for (uint32_t t = 0; t < tiles; t += 7)
        few[t / 32] |= 1u << t % 32;
    TileGpu::Coded c;
    bool good = gpu.code(*pics[0], job(all, most, 0), &c);
    const Bytes whole = good ? drawn(c.headers, c.data, c.bytes, w, h) : Bytes();
    good = good && gpu.code(*pics[0], job(few, most, 0), &c);
    std::vector<uint32_t> taken;
    size_t sum = 0;
    for (uint32_t t = 0; t < tiles && good; t += 7)
        if (const uint32_t n = crk::tile_data_bytes(c.headers[t])) {
            good = good && crk::tile_data_at(c.headers[t]) * 4 + n <= c.bytes;
            sum += n;
        }
    ok("  of a few tiles marked only their data come, end to end", good && sum == c.bytes && whole.size());
    ok("  and nothing failed", !gpu.failed());
}

int main(int argc, char **argv)
{
    const std::string part = argc > 1 ? argv[1] : "";
    setenv("MESA_SHADER_CACHE_DISABLE", "true", 0);
    if (part.empty() || part == "coder")
        test_coder(1088, 480);
    if (part.empty() || part == "padded") {
        test_coder(452, 334);
        test_coder(64, 32);
    }
    return failures ? 1 : 0;
}
