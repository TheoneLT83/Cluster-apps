// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The decoded picture buffer of a progressive H.264 stream: picture order
 * counts (ITU-T H.264 8.2.1), the reference lists of each slice (8.2.4) and
 * which frames stay references after each picture (8.2.5).
 *
 * A stream with losses. Frames a gap in frame_num says are missing take
 * their place among the references as the standard has it for a stream
 * that allows gaps, so what comes after refers to the right ones of the
 * rest. A slice that refers to a missing frame gets the newest frame
 * before it in its place, and lists() says so. With no frame at all the
 * entries are invalid, which the driver takes. */
#ifndef WOC_H264_REFS_H
#define WOC_H264_REFS_H

#include <stdint.h>
#include <functional>
#include <memory>
#include <vector>

#include "h264_slice.h"
#include "va_api.h"

namespace woc {

/* A frame's memory. Whoever holds it keeps it from being decoded into. */
struct Surface {
    VASurfaceID id = kVaNone;
    virtual ~Surface() {}
};

class RefFrames {
public:
    /* A sequence starts: no references. */
    void clear();

    /* A picture starts, by its first slice, in surface. Returns whether
     * frames before it are missing. */
    bool begin(const SpsInfo &sps, const SliceHeader &s, const std::shared_ptr<Surface> &surface);
    /* The picture's own entry, and the frames it can refer to. */
    void fill(VAPictureParameterBufferH264 *pic) const;
    /* A slice's lists; whether every frame it can refer to is there. */
    bool lists(const SliceHeader &s, VASliceParameterBufferH264 *out) const;
    /* The picture is decoded: marking. */
    void end(const SliceHeader &s);

    /* The oldest reference's surface that `f` takes; null: none. And `to` in
     * place of `from`, with the same picture in it. */
    std::shared_ptr<Surface> oldest(const std::function<bool(const Surface &)> &f) const;
    void move(const std::shared_ptr<Surface> &from, const std::shared_ptr<Surface> &to);

    /* Of the picture begin() was last called with: where it comes in output
     * order, among those since the last picture that starts it afresh. */
    int32_t poc() const { return cur_.top < cur_.bottom ? cur_.top : cur_.bottom; }
    static bool starts_order(const SliceHeader &s) { return s.idr || s.has_mark(5); }

private:
    struct Frame {
        std::shared_ptr<Surface> surface;   /* a missing frame's: the one before it */
        bool missing = false, long_term = false;
        uint32_t frame_num = 0, long_idx = 0;
        int32_t num = 0;                    /* PicNum, or LongTermPicNum */
        int32_t top = 0, bottom = 0;
        uint64_t order = 0;                 /* decoding order */
        int32_t poc() const { return top < bottom ? top : bottom; }
    };

    void poc(const SpsInfo &sps, const SliceHeader &s);
    void number();
    void slide();
    void drop_long(uint32_t idx);
    const Frame *newest() const;
    const Frame *in_memory(const Frame &f) const;
    static VAPictureH264 entry(const Frame &f);

    std::vector<Frame> refs_;
    Frame cur_;
    uint64_t order_ = 0;
    uint32_t max_refs_ = 1, max_frame_num_ = 16;
    bool poc_type_0_ = true, gaps_allowed_ = false;
    uint32_t prev_ref_frame_num_ = 0;
    int64_t prev_poc_msb_ = 0, prev_poc_lsb_ = 0;       /* type 0 */
    uint32_t prev_frame_num_ = 0;                       /* types 1 and 2 */
    int64_t prev_offset_ = 0, poc_msb_ = 0, offset_ = 0;
};

}  // namespace woc

#endif
