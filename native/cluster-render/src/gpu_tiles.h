/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* Video tiles (kit/video_tiles.h) coded on the head unit's own GPU, from
 * pictures in its memory: which tiles changed, then their data within a byte
 * limit, as crk::TileCoder would code them, in a few milliseconds of the GPU
 * and about one of the CPU. tile_upload.h places them in the cluster's
 * texture.
 *
 * It runs in a GLES 3.1 context of its own, of low priority, so the head
 * unit's screens go first. EGL, GBM and GLES are loaded when a client first
 * asks for it, on a thread of its own that also compiles the shaders (some
 * seconds without Mesa's cache); until it is ready its callers code on the
 * CPU. There is no way back to that from a failure, which would hide it: the
 * service logs why and ends, and systemd starts it again.
 *
 * TileGpu's other functions, and everything of a picture, are for one thread. */
#ifndef CRS_GPU_TILES_H
#define CRS_GPU_TILES_H

#include <stddef.h>
#include <stdint.h>

#include <atomic>
#include <memory>
#include <string>
#include <thread>
#include <vector>

namespace crs {

struct GlApi;

/* An NV12 picture's layout in a buffer: w x h even, w a multiple of 4. */
struct GpuLayout {
    uint32_t w = 0, h = 0;
    uint32_t pitch = 0, y_at = 0, uv_at = 0;   /* bytes; both planes have the pitch */
};

class TileGpu;

/* A picture's planes as the GPU reads them. */
class GpuPicture {
public:
    ~GpuPicture();
    GpuPicture(const GpuPicture &) = delete;
    GpuPicture &operator=(const GpuPicture &) = delete;
    uint32_t w() const { return w_; }
    uint32_t h() const { return h_; }

private:
    friend class TileGpu;
    GpuPicture() {}
    std::shared_ptr<GlApi> gl_;
    uint32_t w_ = 0, h_ = 0;
    unsigned tex_[2] = {0, 0};
    void *image_[2] = {nullptr, nullptr};
    std::shared_ptr<const uint8_t> file_;   /* TileGpu::changed()'s */
    GpuLayout at_;
};

class TileGpu {
public:
    TileGpu();
    virtual ~TileGpu();
    TileGpu(const TileGpu &) = delete;
    TileGpu &operator=(const TileGpu &) = delete;

    /* Loads and compiles what pictures of this size need, on its thread;
     * asked again it goes on from where it is. */
    void start(uint32_t w, uint32_t h);
    /* For pictures of this size: true once it can be used, or with *why once
     * it never will. */
    enum class State { Starting, Ready, Failed };
    State state(uint32_t w, uint32_t h, std::string *why);
    /* It could not be loaded, or a step failed: the service is to end. */
    bool failed() const { return failed_ || state_[0] == (int)State::Failed || state_[1] == (int)State::Failed; }

    /* The dma-buf fd (the caller's still) as a picture; null with *why. */
    std::shared_ptr<GpuPicture> import(int fd, const GpuLayout &at, std::string *why);
    /* The picture's buffer has another picture. A display of no device (the
     * host's tests) takes a file in memory for a dma-buf: a copy of it each
     * time. */
    void changed(GpuPicture *p);
    /* A copy of a 4:2:0 atlas (yuv_atlas.h). */
    std::shared_ptr<GpuPicture> upload(const uint8_t *atlas, uint32_t w, uint32_t h);
    /* The picture as an atlas; false when it failed. */
    bool read(const GpuPicture &p, uint8_t *atlas);

    /* What code() is asked for, but for its picture. */
    struct Job {
        std::vector<uint32_t> marks;
        size_t limit = 0;   /* data_limit()'s */
        float price = 0, fair_price = 0, least_price = 0;
    };
    /* limit as the coder keeps to it for a picture of w x h: whole texels, and
     * no more than it can fill. */
    static size_t data_limit(uint32_t w, uint32_t h, size_t limit);
    /* The tiles, a bit each from a word's lowest on, in which now differs
     * from was in some level rounded by level_bits (any), and by more than
     * threshold (past). With next, a price in it, now is coded in the same
     * turn of the GPU, next's marks with the tiles that differ at all: a
     * code() of those, whose limit comes to the same price, then has it
     * without another turn. */
    bool compare(const GpuPicture &now, const GpuPicture &was, unsigned level_bits, uint32_t threshold,
                 std::vector<uint32_t> *any, std::vector<uint32_t> *past, const Job *next = nullptr);

    struct Coded {
        const uint32_t *headers = nullptr;   /* by tile, as the coded ones' are; their data counted from texel 0 */
        const uint8_t *data = nullptr;
        size_t bytes = 0;
        float price = 0;               /* what they were coded at */
        size_t fair = 0, least = 0;        /* the bytes they take at the two prices code() was given */
    };
    /* Codes the marked tiles (bits as compare()'s) in at most limit bytes of
     * data. price: the last picture's, 0 for none like it. What *out points
     * at is good until the next call. */
    bool code(const GpuPicture &p, const Job &job, Coded *out);

    /* Pictures compared, coded (ahead: with their comparison, and wanted so),
     * and read back, since the start. */
    struct Stats {
        uint64_t compared = 0, coded = 0, ahead = 0, read = 0;
    };
    const Stats &stats() const { return stats_; }

protected:
    /* Waits for what was submitted (the tests': or fails). */
    virtual bool wait();
    bool fail(const std::string &why);   /* always false */

private:
    struct Programs {
        unsigned compare = 0, measure = 0, count = 0, choose = 0, code = 0, read = 0;
    };
    void load(bool padded);
    bool make_programs(bool padded, std::string *why);
    bool current();
    void storage(GpuPicture *p);
    void reserve(unsigned k, size_t bytes, unsigned usage);
    bool get(unsigned k, size_t bytes, void *out);
    void use(unsigned program, const GpuPicture &p, const GpuPicture *was);
    /* bytes[] and what follows it in the shaders. */
    static const int kSteps = 12;
    struct Counts {
        int32_t bytes[16];
        int32_t used, pick, pad[2];
        int32_t count[12];
    };
    /* Which of the prices tried a limit comes to; the last: none of them. */
    static int pick_for(const Counts &c, size_t limit);
    /* The prices tried: round middle, a step of octaves apart; and the least
     * the picture was measured for. */
    struct Prices {
        float middle, step, least;
    };
    void reserve_coder(const GpuPicture &p, const Job &job);
    void clear_counts();
    void pass(unsigned program, const GpuPicture &p, const Job &job, const Prices &at, uint32_t x, uint32_t y);
    void measure(const GpuPicture &p, const Job &job, float least);
    void count(const GpuPicture &p, const Job &job, const Prices &at);
    void code_at(const GpuPicture &p, const Job &job, const Prices &at);
    static bool far_from(const Counts &c, const Prices &at, size_t limit);
    bool take(const GpuPicture &p, const Job &job, const Prices &at, Coded *out, bool *far);

    std::shared_ptr<GlApi> gl_;
    /* By whether the picture's sides are multiples of 16 (0) or not. */
    std::atomic<int> state_[2];
    Programs programs_[2];
    std::string load_why_[2];        /* written before state_ says Failed */
    std::string why_;
    std::thread loader_;
    bool failed_ = false, current_ = false;
    Stats stats_;
    unsigned buffer_[6] = {0, 0, 0, 0, 0, 0};
    size_t size_[6] = {0, 0, 0, 0, 0, 0};
    std::vector<uint32_t> out_, sent_;
    /* What was coded with the last comparison; no picture: nothing. */
    const GpuPicture *ahead_ = nullptr;
    Job ahead_job_;
    Prices ahead_at_ = {0, 0, 0};
    Coded ahead_coded_;
    Counts counts_;   /* the last take()'s */
    std::vector<uint8_t> nv12_;
};

}  // namespace crs
#endif
