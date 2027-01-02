// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Hardware H.264 decoder: Annex-B byte stream in, pictures out, as 4:2:0
 * atlases (yuv_atlas.h) or in the GPU's memory (va_pictures.h).
 *
 * Runs on the head unit's video driver through libva (va_video.h), the same
 * driver on iDrive 7 and iDrive 8 (FIRMWARE: iHD_drv_video.so and libva are
 * the same files, both on Apollo Lake):
 *   - The bytes are framed into access units (nal_reader.h), and each is
 *     decoded as soon as it is complete. Parameter sets and slice headers
 *     are read here (sps_info.h, h264_slice.h), and so is which frames each
 *     slice refers to (h264_refs.h); the video engine does the rest.
 *   - Pictures are progressive 4:2:0 of 8 bits, Baseline without slice
 *     groups, Main or High, up to 4096x4096. A sequence or picture of
 *     another kind is refused with the reason.
 *   - A picture that is not the output as it is (another size, or not at the
 *     frame's top left) is scaled by the driver's fixed-function scaler.
 *   - For an atlas the scaler copies the picture into cached memory and the
 *     CPU packs it (pack_nv12_atlas). Nothing is converted to colour on MGU:
 *     the cluster's GPU does that (the map shader). A picture that turns out
 *     equal (after level_bits rounding) to the one before is not packed: it
 *     comes out with no atlas and `same` set. A still map whose phone repeats
 *     its picture costs no packing.
 * A frame fed without a picture (feed's picture false, to catch up with a
 * backlog) is decoded as every frame must be, for the frames that refer to
 * it, and waited for, but neither scaled nor packed: it comes out with no
 * atlas.
 *
 * Order. Frames come out in decoding order, each as soon as it is decoded. A
 * stream with B frames needs display order: the first B slice switches the
 * decoder to it at the next SPS, and B frames before that come out of order.
 * In display order a frame waits until as many frames as may come before it
 * (max_num_reorder_frames, else the level's DPB size) have been decoded. A
 * sequence of another size, or after one given up, starts in decoding order
 * again, unless its SPS is the one B slices wait for. The first B slice, and
 * each change of the order, are logged.
 *
 * Losses. Decoding starts at the first access unit that carries an SPS, with
 * its first IDR, intra or recovery point picture; anything before is
 * dropped. Damaged or incomplete access units (a lost packet) are decoded as
 * they are: the video engine conceals what is missing, a missing frame is
 * replaced by the one before it (h264_refs.h), and the picture is flagged
 * (VideoFrame::corrupted). Slices of two pictures in one access unit (the
 * first slice of the second was lost) are two pictures. An access unit that
 * fails to decode is skipped; only kFailLimit in a row give the sequence up,
 * and the decoder then waits for the next SPS (decoding() false).
 *
 * A new SPS takes effect with the first picture that uses it. With
 * out_w/out_h 0 the output is the size of the sequence.
 *
 * What the driver cannot do for a picture once (scaling or copying it)
 * loses that picture. kGpuFailLimit times in a row, the video engine not set
 * up for a sequence, or no memory for surfaces, is a failure (failure()):
 * the process is to end with it.
 *
 * Not thread-safe: call every method from one thread. Frames are delivered
 * synchronously from feed() and flush().
 *
 * Pictures in the GPU's memory (want_pictures): made for the output's size
 * once wanted, and frames come in them once their use begins
 * (use_pictures), `same` never set; any change of the output's size ends
 * it. A picture that is the output as it is is decoded straight into one,
 * in decoding order, and is a reference there as well. When that leaves none
 * for the next, the oldest that only the decoder still holds goes to
 * memory of its own. Any other picture is scaled into one. With every one
 * held by the taker a frame comes without a picture (VideoFrame::missed),
 * which picture_skipped then makes.
 *
 * What a frame shows is decided when it comes out:
 *   - A layout (set_layout, layout_state.h), for the pictures of its size
 *     (its crop's SW x SH, the phone's whole stream) from a given access
 *     unit on: its rect at its output size.
 *   - Else src_crop's rect for a picture of its size, else all of it, at
 *     out_w x out_h.
 *   - Of that, only the part asked for (set_part, hosted_vpp_scale), at its
 *     size, while the output is not a layout's of another size. A part that
 *     is odd, outside the output, larger than its rect, less than 16x16 of
 *     the picture or more than kMaxPartScale times smaller is logged once
 *     and its pictures come whole. */
#ifndef WOC_DECODER_H
#define WOC_DECODER_H

#include <stddef.h>
#include <stdint.h>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"
#include "frame_clock.h"
#include "map_rect.h"
#include "nal_reader.h"
#include "source_crop.h"

namespace woc {

struct VideoFrame {
    enum : uint16_t {
        kDamaged = 1,            /* parts of it did not arrive, or the video engine found errors */
        kMissingReference = 2,   /* it refers to a frame that did not arrive */
    };
    uint32_t w, h;        /* the picture's size */
    uint16_t corrupted;   /* kDamaged, kMissingReference; 0: decoded whole */
    /* The picture equals the last one that came out with a picture (an atlas
     * or same) after level_bits rounding; atlas is null. */
    bool same;
    /* Its atlas, w x atlas_height(h) bytes, the decoder's buffer. The sink
     * may change it in place, or swap it for another buffer (the decoder
     * sizes what it gets back for the next frame). Valid until the next
     * feed/flush/shutdown. Null for a frame decoded without a picture, and
     * for one the same as the last. */
    std::vector<uint8_t> *atlas;
    /* In its place, the picture in the GPU's memory (use_pictures). */
    std::shared_ptr<const cr::Picture> picture;
    /* Neither, though asked for: no picture in the GPU's memory was free. */
    bool missed;
    /* Access units the decoder took in after this frame's own before it
     * output this one: 0 when each comes out as it is decoded. */
    int32_t held;
    /* The part of the output it is (Decoder::set_part), w x h its size;
     * unset: the whole output. */
    OutputPart part;
    /* Made by a layout (Decoder::set_layout), w x h its output size. */
    bool layout;
    /* The layout's part for the HUD (LayoutCrop::hud); unset: all of it. */
    HudPart hud;
};

class Decoder {
public:
    using FrameSink = std::function<void(const VideoFrame &)>;
    /* An SPS NAL unit from its header byte, without a start code. */
    using SpsSink = std::function<void(const uint8_t *nal, size_t len)>;
    /* Each access unit, before the decoder takes it. */
    using AuSink = std::function<void(const AccessUnit &au)>;
    static const int kFailLimit = 30;
    static const int kGpuFailLimit = 3;
    /* A part's rect of the picture (part_rect, after src_crop) at most this
     * many times its size in each direction. */
    static const uint32_t kMaxPartScale = 8;

    Decoder();
    ~Decoder();
    Decoder(const Decoder &) = delete;
    Decoder &operator=(const Decoder &) = delete;

    /* dev: the render node, "/dev/dri/renderD128". out_w/out_h: output size,
     * even, or both 0 for the stream's own size (the crop's, when it applies).
     * level_bits: a picture is the same as the last when their levels are
     * once rounded to multiples of 2^level_bits (round_levels, yuv_atlas.h);
     * its atlas is exact.
     * crop: the part of a picture of its size that becomes the output
     * (source_crop.h). */
    bool init(const char *dev, uint32_t out_w, uint32_t out_h, unsigned level_bits, std::string *err,
              const SourceCrop &crop = SourceCrop());

    /* Feeds Annex-B bytes, split anywhere; cb gets each decoded frame.
     * end_of_au: the bytes end exactly at the end of an access unit (one
     * whole frame per call), so that frame is decoded now instead of when the
     * next one starts. picture false: the frames that come out of this call
     * have no atlas. Returns false, with *err, when an access unit failed
     * to decode or a sequence could not start, or before init(). */
    bool feed(const uint8_t *data, size_t len, const FrameSink &cb, std::string *err, bool end_of_au = false,
              bool picture = true);

    /* Feeds one already-framed NAL unit (without an Annex-B start code), or
     * len 0 with end_of_au true to complete the open access unit. */
    bool feed_nal(const uint8_t *nal, size_t len, const FrameSink &cb, std::string *err, bool end_of_au = false,
                  bool picture = true);

    /* The next picture comes with its atlas even when it is the last one
     * again. */
    void forget_last();

    /* From the next picture on, only part p of the output, at its size
     * (unset: the whole output); kept across init(). */
    void set_part(const OutputPart &p);

    /* Stream `stream`'s layout (one per projection, kLayouts of them) from
     * the access unit on_access_unit's sink is called with (called from
     * it), else from the next one the decoder takes, on (unset: none); kept
     * across init(). A picture takes the layout of the first stream whose
     * crop is of its sequence's size. */
    static const int kLayouts = 2;
    void set_layout(const LayoutCrop &l, int stream = 0);

    /* Pictures in the GPU's memory (the header's) wanted or not, from now
     * on; the set of them for the output's size, null while there is none;
     * and whether frames come in it, as far as it is still that set. */
    void want_pictures(bool on);
    std::shared_ptr<const cr::PictureSet> pictures() const;
    void use_pictures(const std::shared_ptr<const cr::PictureSet> &set);
    /* Every step-th luma sample of every step-th row of a frame's picture. */
    bool picture_luma(const cr::Picture &p, uint32_t step, std::vector<uint8_t> *out);

    /* Gives the newest frame that came out, when it came out without a
     * picture (feed's picture false) or with one in the GPU's memory that is
     * in use no more, its picture now, through cb as feed() would. False
     * when there is no such frame, or with *err set when it could not be
     * made. */
    bool picture_skipped(const FrameSink &cb, std::string *err);

    /* End of stream: decodes what is buffered and delivers every remaining
     * frame. The next feed() starts a new stream at its first SPS. */
    void flush(const FrameSink &cb);

    void shutdown();

    /* Initialised and holding a sequence: false before the first SPS and
     * after a sequence was given up, until the next SPS. */
    bool decoding() const;

    /* Why pictures can no longer be made at all; empty: they can. */
    std::string failure() const;

    /* What comparing each picture with the one before and packing it took,
     * in microseconds. */
    crk::Spread pack_us() const;
    /* The wait for each picture's decoding, scaling and copy to cached
     * memory, in microseconds. */
    crk::Spread wait_us() const;
    /* Whether frames come out in display order. */
    bool display_order() const;

    /* Called with each SPS of an access unit the decoder takes, from
     * feed() and flush(). */
    void on_sps(SpsSink sink) { sps_sink_ = std::move(sink); }
    /* Called with each access unit before the decoder takes it, from feed()
     * and flush(); it may call set_layout. */
    void on_access_unit(AuSink sink) { au_sink_ = std::move(sink); }

private:
    struct State;
    std::unique_ptr<State> s_;
    SpsSink sps_sink_;
    AuSink au_sink_;
    OutputPart part_;
    LayoutCrop layout_[kLayouts];
    bool want_pictures_ = false;
};

}  // namespace woc

#endif
