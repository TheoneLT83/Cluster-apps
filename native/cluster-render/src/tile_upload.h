/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* A video layer's tiles in their texture (video_tiles.h): what each write
 * codes, where its data go in the pool, and the header bank it fills.
 *
 * A write touches nothing the bank shown points at: its data go to texels
 * that bank does not use, its headers to the other bank, and u_bank then
 * turns to that bank in the same flush. So a write or flush that fails leaves
 * the picture shown whole, and the next write starts over from it. Tiles that
 * did not change keep their data; only their headers go to a bank that has
 * others.
 *
 * Data go round the pool as in a ring, so that a write finds one free
 * stretch: tiles that keep their data where this write or the next would go
 * are coded again with this one. */
#ifndef CRS_TILE_UPLOAD_H
#define CRS_TILE_UPLOAD_H

#include <algorithm>
#include <vector>

#include "dirty_tiles.h"
#include "gpu_tiles.h"
#include "graph.h"
#include "video_tiles.h"

namespace crs {

class TileUpload {
public:
    /* The highest prices (crk::TileCoder) of a picture worth showing at the
     * full rate, and at 15 a second: coded at them, moving maps look at least
     * about as good as in 4x4 blocks. */
    static constexpr float kFairPrice = 650, kLeastPrice = 850;

    TileUpload(uint32_t w, uint32_t h);

    size_t tiles() const { return changed_.size(); }
    /* Marks the tiles of the atlas rectangles whose picture differs between
     * the atlases by more than threshold in some level, rounded by level_bits.
     * mark_all() marks every tile, as a new scene's texture needs. How many
     * are marked. */
    size_t mark(const std::vector<crk::PixelRect> &rects, const uint8_t *was, const uint8_t *now, unsigned level_bits,
              uint32_t threshold);
    /* The same over the whole picture, with what TileGpu::compare() found. */
    size_t mark(const std::vector<uint32_t> &any, const std::vector<uint32_t> &past);
    /* Marks those the last mark() found to differ, but by no more. */
    void mark_near();
    void mark_all();
    /* The marked tiles lie in at most a twelfth of the picture's 64x64
     * parts: a marker moves, not the map. */
    bool few_marked() const;

    /* The least limit plan() takes: twice every header. */
    size_t least_limit() const { return tiles() * 8; }
    /* Codes the marked tiles from the atlas, and with bytes to spare ones
     * coded coarser before, in at most limit bytes; false when there is
     * nothing to write. finish: few are marked, and room is made for the
     * coarse ones. */
    bool plan(const uint8_t *atlas, size_t limit, bool finish = false);
    /* The marked tiles coded from the picture on the GPU; false when it could
     * not, and nothing is planned. Some tile must be marked. */
    bool plan(TileGpu *gpu, const GpuPicture &picture, size_t limit);
    /* What that plan will ask of the GPU when the next picture differs from
     * the last in most of its tiles and all of those go, for the GPU to do
     * with their comparison; false while the last one's was not such. */
    bool foresee(size_t limit, TileGpu::Job *job);
    bool any_marked() const;
    size_t marked() const { return (size_t)std::count(changed_.begin(), changed_.end(), 1); }
    /* Those mark_near() would mark besides. */
    size_t near_marked() const;
    size_t bytes() const { return bytes_; }
    /* The tiles the plan codes. */
    const std::vector<uint32_t> &coded() const { return coded_; }
    /* Hands the plan to the texture, before gpu codes anything else; the
     * bytes it took. *all: all of it. */
    size_t write(Graph *g, int buffer, bool *all);
    /* The bank to draw once the plan is written, and the one drawn now. */
    unsigned next_bank() const { return 1 - bank_; }
    unsigned bank() const { return bank_; }
    /* The flush carrying the plan, or none, went or did not. */
    void commit(bool ok);
    /* A new texture, which holds nothing. */
    void reset();

    /* Some tile is marked still, or could be coded better. */
    bool behind() const { return behind_; }
    /* The bytes the last picture's changed tiles take at those prices. */
    size_t fair_bytes() const { return fair_bytes_; }
    size_t least_bytes() const { return least_bytes_; }

    /* Copies the coded tiles' parts of an atlas. */
    void copy_coded(uint8_t *dst, const uint8_t *src);

private:
    /* Most runs of texels a write's data take, and rectangles its headers. */
    static constexpr size_t kMaxRuns = 16, kMaxHeaderRects = 16;
    struct Run {
        uint32_t at, n;
    };
    size_t cover_headers();
    /* Free texels for need of them, from cursor_ on when they are free there;
     * returns the data bytes that surely fit. */
    size_t free_runs(uint32_t need);
    /* What foresee() found runs_ for, for pick() to take (0: nothing), where
     * the ring then goes on, and the bytes that fit. */
    uint32_t runs_need_ = 0, runs_cursor_ = 0;
    size_t runs_fit_ = 0;
    /* The tiles a plan codes (picked_): the marked ones, or all, and kept
     * ones in its way; stale_ then has the headers to write. Returns the most
     * bytes their data may take. */
    size_t pick(size_t limit, bool any, bool finish = false);
    /* The header's tile keeps data in the way texels of the ring from from on. */
    bool in_way(uint32_t header, uint32_t from, uint32_t way) const;
    bool moves_whole_ = false;         /* the last plan on the GPU was what foresee() takes the next for */
    /* The next bank's headers, from the shown ones'. */
    std::vector<uint32_t> &next_table();
    /* Texels for a tile's data of n, in the plan's runs one after another. */
    uint32_t place(uint32_t n);
    void placed(size_t data, size_t head);

    uint32_t w_, h_, across_, down_, pool_, pool_texels_;   /* pool_: its first texel, past the headers */
    crk::TileCoder coder_;
    std::vector<uint32_t> table_[2];   /* each bank's headers */
    bool filled_[2] = {false, false};
    unsigned bank_ = 0;
    std::vector<uint8_t> changed_, near_, coarse_, coarse_next_;
    bool behind_ = false;

    std::vector<uint8_t> stale_;       /* tiles whose header the next bank needs */
    std::vector<uint8_t> used_;        /* texels the bank shown points at */
    uint32_t cursor_ = 0, next_cursor_ = 0;   /* past the last write's data, in the pool; past the plan's */
    std::vector<Run> runs_;            /* the plan's data, one after another in data_ */
    size_t run_ = 0;                   /* the one place() fills, and how far */
    uint32_t run_used_ = 0;
    std::vector<uint32_t> picked_;
    TileGpu::Job job_;
    float gpu_price_ = 0;              /* the last picture's on the GPU; 0: none like the next */
    std::vector<uint8_t> data_, scratch_;
    const uint8_t *px_ = nullptr;      /* the plan's data: data_, or where the GPU coder put them */
    std::vector<crk::PixelRect> headers_, copied_;
    std::vector<uint32_t> coded_;
    size_t bytes_ = 0, fair_bytes_ = 0, least_bytes_ = 0;
};

}  // namespace crs
#endif
