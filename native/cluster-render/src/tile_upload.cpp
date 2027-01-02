/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "tile_upload.h"

#include <algorithm>
#include <cstring>

namespace crs {

using crk::kMostTileTexels;
using crk::kTileTexW;
using crk::kVideoTile;
using crk::PixelRect;

TileUpload::TileUpload(uint32_t w, uint32_t h)
    : w_(w), h_(h), across_(crk::tiles_across(w)), down_(crk::tiles_down(h)), pool_(down_ * kTileTexW),
      pool_texels_(kTileTexW * (crk::tile_tex_h(w, h) - down_)), coder_(w, h),
      changed_((size_t)across_ * down_, 0), near_(changed_.size(), 0), coarse_(changed_.size(), 0)
{
    for (auto &t : table_)
        t.assign(changed_.size(), 0);
}

void TileUpload::reset()
{
    filled_[0] = filled_[1] = false;
    bank_ = 0;
    cursor_ = runs_need_ = 0;
    gpu_price_ = 0;
    moves_whole_ = false;
    mark_all();
}

void TileUpload::mark_near()
{
    for (size_t t = 0; t < tiles(); t++)
        changed_[t] |= near_[t];
}

void TileUpload::mark_all() { std::fill(changed_.begin(), changed_.end(), 1); }

/* The atlas's luma, U and V rectangles of n tiles in a row from t on, as far
 * as the picture goes. */
static void tile_rects(uint32_t w, uint32_t h, uint32_t across, uint32_t t, uint32_t n, PixelRect r[3])
{
    const uint32_t x = t % across * kVideoTile, y = t / across * kVideoTile;
    const uint32_t tw = std::min(n * kVideoTile, w - x), th = std::min(kVideoTile, h - y);
    r[0] = PixelRect{x, y, tw, th};
    r[1] = PixelRect{x / 2, h + y / 2, tw / 2, th / 2};
    r[2] = PixelRect{w / 2 + x / 2, h + y / 2, tw / 2, th / 2};
}

size_t TileUpload::mark(const std::vector<PixelRect> &rects, const uint8_t *was, const uint8_t *now,
                        unsigned level_bits, uint32_t threshold)
{
    /* The tiles in the rectangles: luma and chroma ones name the same. */
    stale_.assign(tiles(), 0);
    auto picture = [&](uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1) {
        for (uint32_t ty = y0 / kVideoTile; ty < crk::tiles_down(y1); ty++)
            std::fill(&stale_[ty * across_ + x0 / kVideoTile], &stale_[ty * across_] + crk::tiles_across(x1), 1);
    };
    for (const PixelRect &r : rects) {
        if (r.y < h_)
            picture(r.x, r.y, r.x + r.w, std::min(r.y + r.h, h_));
        if (r.y + r.h > h_) {   /* chroma rows, U then V side by side: 2 pixels a sample */
            const uint32_t y0 = 2 * (std::max(r.y, h_) - h_), y1 = 2 * (r.y + r.h - h_), cw = w_ / 2;
            if (r.x < cw)
                picture(2 * r.x, y0, 2 * std::min(r.x + r.w, cw), y1);
            if (r.x + r.w > cw)
                picture(2 * (std::max(r.x, cw) - cw), y0, 2 * (r.x + r.w - cw), y1);
        }
    }
    near_.assign(tiles(), 0);
    for (uint32_t t = 0; t < tiles(); t++) {
        if (!stale_[t] || changed_[t])
            continue;
        PixelRect parts[3];
        tile_rects(w_, h_, across_, t, 1, parts);
        uint32_t most = 0;
        for (int p = 0; p < 3 && most <= threshold; p++)
            most = std::max<uint32_t>(most, crk::max_abs_diff(was, now, w_, parts[p], level_bits, threshold));
        changed_[t] = most > threshold;
        near_[t] = most != 0;
    }
    return marked();
}

size_t TileUpload::mark(const std::vector<uint32_t> &any, const std::vector<uint32_t> &past)
{
    size_t n = 0;
    for (uint32_t t = 0; t < tiles(); t++) {
        near_[t] = any[t / 32] >> t % 32 & 1;
        changed_[t] |= past[t / 32] >> t % 32 & 1;
        n += changed_[t];
    }
    return n;
}

bool TileUpload::any_marked() const { return std::memchr(changed_.data(), 1, tiles()) != nullptr; }

size_t TileUpload::near_marked() const
{
    size_t n = 0;
    for (size_t t = 0; t < tiles(); t++)
        n += near_[t] && !changed_[t];
    return n;
}

bool TileUpload::few_marked() const
{
    const uint32_t pw = (across_ + 3) / 4, ph = (down_ + 3) / 4;
    std::vector<uint8_t> part(pw * ph, 0);
    const uint8_t *changed = changed_.data();
    for (uint32_t y = 0; y < down_; y++)
        for (uint32_t x = 0; x < across_; x++)
            part[y / 4 * pw + x / 4] |= *changed++;
    return (size_t)std::count(part.begin(), part.end(), 1) * 12 <= part.size();
}

void TileUpload::copy_coded(uint8_t *dst, const uint8_t *src)
{
    stale_.assign(tiles(), 0);
    for (uint32_t t : coded_)
        stale_[t] = 1;
    copied_.clear();
    for (uint32_t t = 0; t < tiles(); t++) {
        uint32_t n = 0;
        while (stale_[t + n] && ++n < across_ - t % across_) {
        }
        if (!n)
            continue;
        copied_.resize(copied_.size() + 3);
        tile_rects(w_, h_, across_, t, n, &copied_[copied_.size() - 3]);
        t += n - 1;
    }
    crk::copy_rects(dst, src, w_, 1, copied_);
}

/* The rectangles of the headers in stale_, in the bank's tiles; their bytes. */
size_t TileUpload::cover_headers()
{
    /* Most of them: all, which covering them one by one comes to as well. */
    if ((size_t)std::count(stale_.begin(), stale_.end(), 1) * 4 >= tiles() * 3) {
        headers_.assign(1, PixelRect{0, 0, across_, down_});
        return tiles() * 4;
    }
    crk::cover_cells(&stale_, across_, down_, kMaxHeaderRects, &headers_);
    size_t n = 0;
    for (const PixelRect &r : headers_)
        n += (size_t)r.w * r.h * 4;
    return n;
}

size_t TileUpload::free_runs(uint32_t need)
{
    runs_need_ = 0;
    const uint32_t texels = pool_texels_;
    if (cursor_ + need > texels)
        cursor_ = 0;
    runs_.clear();
    /* Mostly what the ring comes to next is free: no map of the rest. */
    const uint32_t from = pool_ + cursor_;
    bool free = true;
    if (filled_[bank_])
        for (const uint32_t h : table_[bank_]) {
            const uint32_t at = crk::tile_data_at(h), n = crk::tile_data_bytes(h) / 4;
            free = free && (!n || at + n <= from || at >= from + need);
        }
    if (free) {
        runs_.push_back(Run{from, need});
        return (size_t)need * 4;
    }
    used_.assign(texels, 0);
    if (filled_[bank_])
        for (uint32_t h : table_[bank_])
            if (const uint32_t n = crk::tile_data_bytes(h) / 4)
                std::memset(&used_[crk::tile_data_at(h) - pool_], 1, n);
    for (uint32_t at = 0; at < texels;) {
        const void *end = std::memchr(&used_[at], !used_[at], texels - at);
        const uint32_t to = end ? (uint32_t)(static_cast<const uint8_t *>(end) - used_.data()) : texels;
        if (!used_[at])
            runs_.push_back(Run{pool_ + at, to - at});
        at = to;
    }
    std::sort(runs_.begin(), runs_.end(), [](const Run &a, const Run &b) { return a.n > b.n; });
    runs_.resize(std::min(runs_.size(), kMaxRuns));
    /* A run may end in a gap the next tile is too large for. */
    size_t fit = 0;
    for (const Run &r : runs_)
        fit += r.n > kMostTileTexels ? (r.n - kMostTileTexels) * 4 : 0;
    return fit;
}

bool TileUpload::in_way(uint32_t header, uint32_t from, uint32_t way) const
{
    const uint32_t at = crk::tile_data_at(header);
    return crk::tile_data_bytes(header) && (at < from ? at + pool_texels_ : at) - from < way;
}

size_t TileUpload::pick(size_t limit, bool any, bool finish)
{
    const std::vector<uint32_t> &shown = table_[bank_], &next = table_[next_bank()];
    const bool whole = !filled_[bank_];
    /* The most this write's data can take. */
    size_t need = whole || !any || finish ? tiles() : marked();
    need = std::min(std::min(limit, crk::tile_data_max(w_, h_)), need * kMostTileTexels * 4) / 4;
    const bool found = need && need == runs_need_;
    if (found)
        cursor_ = runs_cursor_;
    const size_t free = found ? runs_fit_ : free_runs((uint32_t)need);
    runs_need_ = 0;
    run_ = run_used_ = 0;
    /* Kept tiles in the way of this one and the next. */
    const uint32_t from = pool_ + cursor_, way = (uint32_t)(2 * need);
    size_t kept = 0;
    picked_.clear();
    stale_.resize(tiles());
    for (size_t t = 0; t < tiles(); t++) {
        bool c = whole || changed_[t];
        if (!c) {
            c = any && !finish && in_way(shown[t], from, way);
            kept += c ? 0 : crk::tile_data_bytes(shown[t]);
        }
        if (c)
            picked_.push_back((uint32_t)t);
        stale_[t] = c || !filled_[next_bank()] || next[t] != shown[t];
    }
    return std::min(free, crk::tile_data_max(w_, h_) - kept);
}

std::vector<uint32_t> &TileUpload::next_table()
{
    std::vector<uint32_t> &next = table_[next_bank()];
    if (filled_[bank_])
        next = table_[bank_];
    filled_[next_bank()] = false;
    coarse_next_ = coarse_;
    return next;
}

uint32_t TileUpload::place(uint32_t n)
{
    if (!n)
        return 0;
    if (run_used_ + n > runs_[run_].n) {
        runs_[run_++].n = run_used_;
        run_used_ = 0;
    }
    run_used_ += n;
    return runs_[run_].at + run_used_ - n;
}

void TileUpload::placed(size_t data, size_t head)
{
    runs_[run_].n = run_used_;
    next_cursor_ = runs_[run_].at + run_used_ - pool_;
    runs_.resize(run_ + 1);
    bytes_ = data + head;
}

bool TileUpload::plan(const uint8_t *atlas, size_t limit, bool finish)
{
    coded_.clear();
    bytes_ = 0;
    if (!behind_ && !any_marked())
        return false;
    const bool any = !filled_[bank_] || any_marked();
    const size_t room = pick(limit, any, finish);
    coder_.clear(any);
    for (uint32_t t : picked_)
        coder_.add(atlas, t);
    size_t head = cover_headers();
    size_t data = 0;
    if (any) {
        data = coder_.choose(std::min(limit - head, room));
        fair_bytes_ = head + coder_.bytes_at(kFairPrice);
        least_bytes_ = head + coder_.bytes_at(kLeastPrice);
    }
    const size_t first = coder_.count(), table = tiles() * 4;
    if (behind_ && coder_.price() <= crk::kBestTilePrice && data + table < limit) {
        const size_t most = std::min(limit - table, room);
        std::vector<uint8_t> &coded = coarse_next_;
        coded.assign(tiles(), 0);
        for (size_t i = 0; i < first; i++)
            coded[coder_.tile(i)] = 1;
        for (size_t t = 0; t < tiles(); t++) {
            if (!coarse_[t] || coded[t])
                continue;
            const size_t n = coder_.add_best(atlas, (uint32_t)t);
            if (data + n > most) {
                coder_.drop_last();
                break;
            }
            data += n;
            stale_[t] = 1;
        }
        if (coder_.count() > first)
            head = cover_headers();
    }
    if (!coder_.count())
        return false;
    std::vector<uint32_t> &next = next_table();
    data_.resize(data);
    px_ = data_.data();
    size_t out = 0;
    for (size_t i = 0; i < coder_.count(); i++) {
        const uint32_t t = coder_.tile(i), n = coder_.bytes(i);
        next[t] = coder_.encode(atlas, i, place(n / 4), data_.data() + out);
        coarse_next_[t] = !coder_.best(i);
        coded_.push_back(t);
        out += n;
    }
    placed(data, head);
    return true;
}

bool TileUpload::plan(TileGpu *gpu, const GpuPicture &picture, size_t limit)
{
    coded_.clear();
    bytes_ = 0;
    const size_t room = pick(limit, true);
    job_ = TileGpu::Job{std::vector<uint32_t>((tiles() + 31) / 32, 0), 0, gpu_price_, kFairPrice, kLeastPrice};
    for (uint32_t t : picked_)
        job_.marks[t / 32] |= 1u << t % 32;
    const size_t head = cover_headers();
    job_.limit = TileGpu::data_limit(w_, h_, std::min(limit - head, room));
    moves_whole_ = head >= tiles() * 3 && marked() * kMostTileTexels * 4 >= std::min(limit, crk::tile_data_max(w_, h_));
    TileGpu::Coded c;
    if (!gpu->code(picture, job_, &c))
        return false;
    gpu_price_ = c.price;
    fair_bytes_ = head + c.fair;
    least_bytes_ = head + c.least;
    std::vector<uint32_t> &next = next_table();
    size_t out = 0;
    /* In one run the data stay as the GPU put them, end to end. */
    const bool whole = c.bytes <= (size_t)runs_[0].n * 4;
    if (whole) {
        px_ = c.data;
        out = c.bytes;
        place((uint32_t)(c.bytes / 4));
    } else {
        data_.resize(c.bytes);
        px_ = data_.data();
    }
    const uint32_t moved = runs_[0].at << 13;
    for (uint32_t t : picked_) {
        const uint32_t header = c.headers[t], n = whole ? 0 : crk::tile_data_bytes(header);
        next[t] = whole && header >> 24 ? header + moved : header;
        if (n) {
            std::memcpy(&data_[out], c.data + (size_t)crk::tile_data_at(header) * 4, n);
            next[t] = (header & ((1u << 13) - 1)) | (place(n / 4) + crk::kTileDataBias) << 13;
            out += n;
        }
        /* A flat tile is not known to be best so: looked at again at rest. */
        coarse_next_[t] = c.price > crk::kBestTilePrice;
        coded_.push_back(t);
    }
    placed(out, head);
    return true;
}

bool TileUpload::foresee(size_t limit, TileGpu::Job *job)
{
    if (!moves_whole_ || gpu_price_ <= 0 || limit < least_limit())
        return false;
    /* As pick() goes about it, with every header to write. */
    const uint32_t need = (uint32_t)(std::min(limit, crk::tile_data_max(w_, h_)) / 4), cursor = cursor_;
    const size_t room = runs_fit_ = free_runs(need);
    const uint32_t from = pool_ + cursor_;
    runs_need_ = need;
    runs_cursor_ = cursor_;
    cursor_ = cursor;
    *job = TileGpu::Job{std::vector<uint32_t>((tiles() + 31) / 32, 0), 0, gpu_price_, kFairPrice, kLeastPrice};
    for (size_t t = 0; t < tiles(); t++)
        if (changed_[t] || in_way(table_[bank_][t], from, 2 * need))
            job->marks[t / 32] |= 1u << t % 32;
    job->limit = TileGpu::data_limit(w_, h_, std::min(limit - tiles() * 4, room));
    return true;
}

size_t TileUpload::write(Graph *g, int buffer, bool *all)
{
    size_t taken = 0;
    auto put = [&](uint32_t x, uint32_t y, uint32_t w, uint32_t h, const uint8_t *px) {
        *all = g->write(buffer, x, y, w, h, px);
        taken += *all ? (size_t)w * h * 4 : 0;
        return *all;
    };
    *all = true;
    const uint8_t *px = px_;
    /* A run is the end of a row, whole rows and the start of one. */
    for (const Run &r : runs_)
        for (uint32_t at = r.at, left = r.n; left;) {
            const uint32_t x = at % kTileTexW, rows = x ? 0 : left / kTileTexW;
            const uint32_t w = rows ? kTileTexW : std::min(left, kTileTexW - x), n = rows ? rows * w : w;
            if (!put(x, at / kTileTexW, w, rows ? rows : 1, px))
                return taken;
            at += n;
            left -= n;
            px += (size_t)n * 4;
        }
    const uint8_t *table = reinterpret_cast<const uint8_t *>(table_[next_bank()].data());
    for (const PixelRect &r : headers_)
        if (!put(r.x + next_bank() * across_, r.y, r.w, r.h, crk::pack_rect(table, across_, 4, r, &scratch_)))
            return taken;
    return taken;
}

void TileUpload::commit(bool ok)
{
    if (!ok || coded_.empty())
        return;   /* the bank it was for stays unfilled; or it was for none */
    bank_ = next_bank();
    filled_[bank_] = true;
    cursor_ = next_cursor_;
    for (uint32_t t : coded_)
        changed_[t] = 0;
    coarse_.swap(coarse_next_);
    behind_ = std::memchr(coarse_.data(), 1, tiles()) || std::memchr(changed_.data(), 1, tiles());
}

}  // namespace crs
