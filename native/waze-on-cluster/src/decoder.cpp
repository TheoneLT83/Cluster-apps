// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "decoder.h"
#include "h264_refs.h"
#include "h264_slice.h"
#include "log.h"
#include "va_pictures.h"
#include "va_video.h"
#include "yuv_atlas.h"

#include <string.h>
#include <time.h>

#include <algorithm>
#include <map>
#include <memory>
#include <vector>
#if defined(__SSE2__)
#include <emmintrin.h>
#endif

namespace woc {

using crk::atlas_height;
using crk::pack_nv12_atlas;

namespace {

int64_t now_us()
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000000 + ts.tv_nsec / 1000;
}

bool same_plane_rounded(const uint8_t *pa, const uint8_t *pb, size_t pitch, uint32_t w, uint32_t h, unsigned bits)
{
    const unsigned half = 1u << (bits - 1);
    const unsigned keep = ~((1u << bits) - 1u);
#if defined(__SSE2__)
    const __m128i vhalf = _mm_set1_epi8((char)half);
    const __m128i vkeep = _mm_set1_epi8((char)keep);
    const __m128i vtop = _mm_set1_epi8((char)(256u - half));
    auto round16 = [&](__m128i v) {
        const __m128i over = _mm_cmpeq_epi8(_mm_max_epu8(v, vtop), v);
        return _mm_or_si128(_mm_and_si128(_mm_add_epi8(v, vhalf), vkeep), over);
    };
#endif
    for (uint32_t r = 0; r < h; r++) {
        const uint8_t *ra = pa + r * pitch;
        const uint8_t *rb = pb + r * pitch;
        uint32_t x = 0;
#if defined(__SSE2__)
        for (; x + 16 <= w; x += 16) {
            const __m128i va = _mm_loadu_si128(reinterpret_cast<const __m128i *>(ra + x));
            const __m128i vb = _mm_loadu_si128(reinterpret_cast<const __m128i *>(rb + x));
            if (_mm_movemask_epi8(_mm_cmpeq_epi8(va, vb)) == 0xffff)
                continue;
            if (_mm_movemask_epi8(_mm_cmpeq_epi8(round16(va), round16(vb))) != 0xffff)
                return false;
        }
#endif
        for (; x < w; x++) {
            if (ra[x] == rb[x])
                continue;
            const unsigned a = (ra[x] + half) & keep;
            const unsigned b = (rb[x] + half) & keep;
            if ((a > 255 ? 255u : a) != (b > 255 ? 255u : b))
                return false;
        }
    }
    return true;
}

/* Whether two surfaces of one size hold the same w x h picture after
 * level_bits rounding (matching crk::round_levels). */
bool same_picture(const CpuSurface &a, const CpuSurface &b, uint32_t w, uint32_t h, unsigned level_bits)
{
    const size_t pitch = a.pitch;
    if (level_bits == 0) {
        for (uint32_t r = 0; r < h; r++)
            if (memcmp(a.y + r * pitch, b.y + r * pitch, w) != 0)
                return false;
        for (uint32_t r = 0; r < h / 2; r++)
            if (memcmp(a.uv + r * pitch, b.uv + r * pitch, w) != 0)
                return false;
        return true;
    }
    return same_plane_rounded(a.y, b.y, pitch, w, h, level_bits) &&
           same_plane_rounded(a.uv, b.uv, pitch, w, h / 2, level_bits);
}

/* Calls f with each NAL unit of an access unit (nal_reader.h: each behind a
 * 00 00 00 01 start code), from its header byte. */
template <typename F>
void each_nal(const AccessUnit &au, const F &f)
{
    const uint8_t *const end = au.data + au.size;
    const uint8_t *nal = au.data + 4;
    while (nal < end) {
        const uint8_t *next = nal;   /* the next start code's 00 00 01 */
        while (end - next >= 3 && !(next[0] == 0 && next[1] == 0 && next[2] == 1))
            next++;
        const bool last = end - next < 3;
        const uint8_t *stop = last ? end : next;
        while (stop > nal && stop[-1] == 0)
            stop--;
        if (stop > nal)
            f(nal, (size_t)(stop - nal));
        nal = last ? end : next + 3;
    }
}

/* Whether an SEI NAL unit has a recovery point (D.1.7). */
bool recovery_point(const uint8_t *nal, size_t len)
{
    size_t i = 1;
    while (i + 1 < len) {
        unsigned type = 0, size = 0;
        for (; i < len && nal[i] == 0xff; i++)
            type += 255;
        type += i < len ? nal[i++] : 0;
        for (; i < len && nal[i] == 0xff; i++)
            size += 255;
        size += i < len ? nal[i++] : 0;
        if (type == 6)
            return true;
        i += size;
    }
    return false;
}

/* How many frames may have to wait for ones that come before them: what the
 * SPS says, else as many as its level's DPB takes (table A-1). */
size_t reorder_depth(const SpsInfo &s)
{
    if (s.poc_type == 2)
        return 0;
    if (s.vui == SpsInfo::Restriction)
        return s.max_num_reorder_frames;
    static const struct {
        uint32_t level, mbs;
    } dpb[] = {{10, 396},   {11, 900},   {12, 2376},  {13, 2376},  {20, 2376},  {21, 4752},   {22, 8100},   {30, 8100},
               {31, 18000}, {32, 20480}, {40, 32768}, {41, 32768}, {42, 34816}, {50, 110400}, {51, 184320}};
    for (const auto &d : dpb)
        if (s.level_idc <= d.level)
            return std::min(16u, d.mbs / (s.width_in_mbs * s.height_in_mbs));
    return 16;
}

/* Why part p of a fw x fh output made from a pw x ph picture is not made;
 * null: it is. */
const char *part_unfit(const OutputPart &p, uint32_t fw, uint32_t fh, uint32_t pw, uint32_t ph)
{
    if ((p.x | p.y | p.w | p.h | p.dw | p.dh) & 1)
        return "an odd edge";
    if (!p.w || !p.h || !p.dh || (uint64_t)p.x + p.w > fw || (uint64_t)p.y + p.h > fh)
        return "not inside the output";
    if (p.dw > p.w || p.dh > p.h)
        return "larger than its rect";
    /* scaled is the part's rect of the picture, not of the output */
    uint32_t x, y, w, h;
    part_rect(0, 0, pw, ph, fw, fh, p, &x, &y, &w, &h);
    if (w < kMinSize || h < kMinSize)
        return "less than 16x16 of the picture";
    if (w > (uint64_t)p.dw * Decoder::kMaxPartScale || h > (uint64_t)p.dh * Decoder::kMaxPartScale)
        return "more than 8 times smaller than its rect";
    return nullptr;
}

/* What a frame shows: the rect of the coded frame, and the size it is made
 * at. */
struct Output {
    uint32_t x = 0, y = 0, rw = 0, rh = 0, w = 0, h = 0;
    OutputPart part;
    bool layout = false;
    HudPart hud;

    /* The coded frame's top left as it is. */
    bool as_decoded() const { return x == 0 && y == 0 && rw == w && rh == h; }
    bool operator==(const Output &o) const
    {
        return x == o.x && y == o.y && rw == o.rw && rh == o.rh && w == o.w && h == o.h && part == o.part && layout == o.layout;
    }
};

/* A frame that is decoded, or being. */
struct Decoded {
    std::shared_ptr<Surface> surface;
    std::shared_ptr<cr::Picture> picture;   /* decoded straight into it */
    uint32_t n = 0;                         /* its access unit's number */
    uint16_t corrupted = 0;
    int32_t poc = 0;
};

}  // namespace

struct Decoder::State {
    /* A parameter set as it came; sent again unchanged, the same one stays. */
    template <typename Info>
    struct Set {
        std::vector<uint8_t> nal;
        Info info;
    };
    typedef Set<SpsInfo> Sps;
    typedef Set<PpsInfo> Pps;
    /* With the sets in force where it is in the access unit. */
    struct Slice {
        SliceHeader h;
        std::shared_ptr<const Pps> pps;
        std::shared_ptr<const Sps> sps;
        const uint8_t *nal;
        size_t len;
    };
    /* More in an access unit are left out: one for each macroblock of
     * 1920x1088, which the driver takes, and 32 MB here. */
    static const size_t kMaxSlices = 8192;

    VaVideo va;   /* first: what the others hold goes before it */
    uint32_t out_w = 0, out_h = 0;   /* requested; 0 = the stream's size */
    SourceCrop crop;
    unsigned level_bits = 0;
    const SpsSink *sps_sink = nullptr;
    const AuSink *au_sink = nullptr;

    NalReader nal;
    std::string error;               /* first hard error of the current call */
    std::string failure;
    bool picture = true;             /* this call's frames get a picture */
    bool reorder = false;            /* the stream has B slices: display order from the next SPS */
    bool display_order = false;
    bool switched = false;           /* to display order by this access unit */
    int failed = 0;                  /* access units in a row that failed to decode */
    int gpu_failed = 0;              /* pictures in a row that could not be made */
    uint32_t given = 0;              /* access units taken; each frame has its own's number */

    std::map<uint32_t, std::shared_ptr<const Sps>> sps;
    std::map<uint32_t, std::shared_ptr<const Pps>> pps;

    /* The sequence; valid while `running`. */
    bool running = false;
    std::shared_ptr<const Sps> active;
    uint32_t coded_w = 0, coded_h = 0;
    bool wait_key = false;           /* nothing to refer to yet */
    RefFrames refs;
    std::vector<std::shared_ptr<Surface>> pool;
    std::vector<Decoded> waiting;    /* in display order: decoded, not out yet */
    /* The newest frame that came out, when it came out without a picture or
     * with one in the GPU's memory. */
    Decoded late;

    /* One access unit's, kept for their memory. */
    std::vector<Slice> slices;
    bool recovery = false;           /* it has a recovery point */
    bool unreadable = false;         /* and slices that say nothing */
    std::vector<VASliceParameterBufferH264> params;
    std::vector<uint8_t> data;

    /* Decoder::set_layout, each stream's: the layout of the frames from
     * access unit layout_from on (layout_next, while layout_due), and the
     * one before it (layout). */
    LayoutCrop layout[kLayouts], layout_next[kLayouts];
    bool layout_due[kLayouts] = {false, false};
    uint32_t layout_from[kLayouts] = {0, 0};
    OutputPart part_wanted, part_refused;
    Output logged;                   /* the last frame's */

    bool pics_wanted = false, none_free = false;
    std::shared_ptr<VaPictures> pics;
    std::shared_ptr<const cr::PictureSet> pics_used;

    /* For atlases: a picture that is not as decoded, and the pictures' pixels
     * by turns: pixels_of[last] has the last that came out, when have_last. */
    std::shared_ptr<Surface> scaled;
    std::shared_ptr<CpuSurface> pixels_of[2];
    uint32_t scaled_w = 0, scaled_h = 0, cpu_w = 0, cpu_h = 0;
    int last = 0;
    bool have_last = false;
    Output last_output;
    std::vector<uint8_t> pixels;     /* the atlas handed out */
    crk::Spread pack_us, wait_us;

    void access_unit(const AccessUnit &au, const FrameSink &cb);
    bool decode(const AccessUnit &au, size_t from, size_t to, const FrameSink &cb);
    bool start(const std::shared_ptr<const Sps> &s, bool b);
    template <typename Info>
    static void keep(std::map<uint32_t, std::shared_ptr<const Set<Info>>> *sets, const Info &info, const uint8_t *nal,
                     size_t len)
    {
        auto &known = (*sets)[info.id];
        if (known && known->nal.size() == len && memcmp(known->nal.data(), nal, len) == 0)
            return;
        const auto s = std::make_shared<Set<Info>>();
        s->nal.assign(nal, nal + len);
        s->info = info;
        known = s;
    }
    void stop();
    std::shared_ptr<Surface> free_surface();
    std::shared_ptr<cr::Picture> free_picture();
    void drain(size_t keep, const FrameSink &cb);
    bool out(Decoded d, const Output &o, const FrameSink &cb);
    bool make(const Decoded &d, const Output &o, const FrameSink &cb);
    bool make_atlas(const Decoded &d, const Output &o, const FrameSink &cb);
    Output output(uint32_t n);
    void follow_pictures(const Output &o);
    bool straight(const Output &o) const;
    VideoFrame frame(const Decoded &d, const Output &o) const
    {
        return VideoFrame{o.w, o.h, d.corrupted, false, nullptr, nullptr, false, (int32_t)(given - d.n), o.part, o.layout, o.hud};
    }
    bool wait(Decoded *d)
    {
        bool damaged = false;
        std::string why;
        if (!va.wait(*d->surface, &damaged, &why))
            return fail(why);
        if (damaged)
            d->corrupted |= VideoFrame::kDamaged;
        return true;
    }
    bool fail(const std::string &msg)
    {
        if (error.empty())
            error = msg;
        return false;
    }
    /* For good: the engine not set up, no memory for surfaces, or too many
     * pictures in a row that could not be made. */
    bool broken(const std::string &msg)
    {
        if (failure.empty()) {
            log_error("decoder: %s", msg.c_str());
            failure = msg;
        }
        return fail(msg);
    }
    /* A picture that could not be made is lost. */
    bool gpu_fail(const std::string &msg)
    {
        have_last = false;
        if (++gpu_failed >= kGpuFailLimit)
            return broken(std::to_string(kGpuFailLimit) + " pictures in a row could not be made (the last: " + msg + ")");
        return fail(msg);
    }
};

/* The sequence ends, and with it all it had of the driver: the next starts
 * in a context and surfaces of its own, in decoding order. */
void Decoder::State::stop()
{
    running = false;
    waiting.clear();
    late = Decoded();
    refs.clear();
    pool.clear();
    pics.reset();
    va.close();
    coded_w = coded_h = 0;
    reorder = display_order = false;
}

void Decoder::State::access_unit(const AccessUnit &au, const FrameSink &cb)
{
    if (au_sink && *au_sink)
        (*au_sink)(au);
    /* Once a B slice shows that pictures are reordered, they come out in
     * display order from the next SPS on. Until then B frames come out in
     * decoding order. */
    if (au.b && !reorder)
        log_info("decoder: B slices in the stream: output in display order from the next SPS");
    reorder = reorder || au.b;
    given++;
    switched = au.sps && reorder && !display_order;
    if (switched) {
        display_order = true;
        log_info("decoder: output in display order from this sequence");
    }

    recovery = unreadable = false;
    slices.clear();
    each_nal(au, [&](const uint8_t *nal, size_t len) {
        switch (nal[0] & 0x1f) {
        case 6:
            recovery = recovery || recovery_point(nal, len);
            break;
        case 7: {
            if (sps_sink && *sps_sink)
                (*sps_sink)(nal, len);
            SpsInfo s;
            if (parse_sps(nal, len, &s))
                keep(&sps, s, nal, len);
            else
                fail("an SPS that cannot be read");
            break;
        }
        case 8: {
            PpsInfo p;
            if (parse_pps(nal, len, &p))
                keep(&pps, p, nal, len);
            else
                fail("a PPS that cannot be read");
            break;
        }
        case 1:
        case 5: {
            uint32_t id;
            const auto p = slice_pps_id(nal, len, &id) ? pps.find(id) : pps.end();
            const auto s = p != pps.end() ? sps.find(p->second->info.sps_id) : sps.end();
            if (s == sps.end() || slices.size() == kMaxSlices) {
                unreadable = true;
                break;
            }
            slices.emplace_back();
            Slice &n = slices.back();
            n.pps = p->second;
            n.sps = s->second;
            n.nal = nal;
            n.len = len;
            break;
        }
        }
    });
    if (!running && !au.sps)
        return;   /* nothing decodes before a sequence header */

    bool ok = true;
    size_t from = 0;
    for (size_t i = 0; i < slices.size(); i++) {
        Slice &s = slices[i];
        const PpsInfo &p = s.pps->info;
        const SpsInfo &sq = s.sps->info;
        std::string unfit = sps_unfit(sq);
        if (unfit.empty() && p.slice_groups > 1)
            unfit = std::to_string(p.slice_groups) + " slice groups";
        if (!unfit.empty()) {
            fail("the video engine does not decode " + unfit);
            if (running)
                drain(0, cb);
            stop();
            return;
        }
        if (!parse_slice(s.nal, s.len, sq, p, &s.h)) {
            s.len = 0;   /* as one that did not arrive */
            continue;
        }
        const Slice &f = slices[from];
        if (f.len && i > from && (f.sps != s.sps || f.pps != s.pps || other_picture(f.h, s.h))) {
            ok = decode(au, from, i, cb) && ok;
            from = i;
        } else if (!slices[from].len) {
            std::swap(slices[from], s);
        }
    }
    if (!slices.empty()) {
        if (slices[from].len)
            ok = decode(au, from, slices.size(), cb) && ok;
        else
            ok = fail("a slice header that cannot be read");
    } else if (unreadable && running) {
        ok = fail("only slices that cannot be read, or whose parameter sets did not arrive");
    }
    if (ok) {
        failed = 0;
    } else if (++failed >= kFailLimit) {
        failed = 0;
        drain(0, cb);
        stop();
        error += "; " + std::to_string(kFailLimit) + " access units in a row failed: waiting for an SPS";
    }
}

/* Pictures of s from now on; b: its first access unit has B slices. Another
 * size is another stream, in decoding order, unless this access unit's SPS is
 * the one that B slices before it waited for. */
bool Decoder::State::start(const std::shared_ptr<const Sps> &s, bool b)
{
    const SpsInfo &i = s->info;
    const uint32_t w = i.width_in_mbs * 16, h = i.height_in_mbs * 16;
    if (!running || w != coded_w || h != coded_h) {
        if (running) {
            const bool before = display_order;
            stop();
            reorder = display_order = b || switched;
            if (before != display_order)
                log_info("decoder: output in %s order from this sequence", display_order ? "display" : "decoding");
        }
        wait_key = true;
        std::string why;
        if (!va.set_up(w, h, &why))
            return broken("the video engine not set up for " + std::to_string(w) + "x" + std::to_string(h) + ": " + why);
        coded_w = w;
        coded_h = h;
    }
    running = true;
    active = s;
    late = Decoded();
    part_refused = OutputPart();
    return true;
}

/* A surface nobody holds: no reference, not waiting to come out, not the
 * newest frame's. */
std::shared_ptr<Surface> Decoder::State::free_surface()
{
    for (const auto &s : pool)
        if (s.use_count() == 1)
            return s;
    std::string why;
    const std::shared_ptr<Surface> s = va.surface(coded_w, coded_h, &why);
    if (s)
        pool.push_back(s);
    else
        broken("no surface to decode into: " + why);
    return s;
}

/* One of the set's nobody holds, or null. A reference in one that the taker
 * has let go of moves out for it. */
std::shared_ptr<cr::Picture> Decoder::State::free_picture()
{
    std::shared_ptr<cr::Picture> p = pics->next();
    if (p)
        return p;
    std::shared_ptr<Surface> from =
        refs.oldest([this](const Surface &s) { return &s != late.surface.get() && pics->held_by_surface(s); });
    const std::shared_ptr<Surface> to = from ? free_surface() : nullptr;
    if (!to)
        return nullptr;
    std::string why;
    if (!va.scale(*from, VARectangle{0, 0, (uint16_t)coded_w, (uint16_t)coded_h}, *to, coded_w, coded_h, &why)) {
        gpu_fail(why);
        return nullptr;
    }
    refs.move(from, to);
    from.reset();
    return pics->next();
}

/* One picture: slices [from, to), the first with its header read. */
bool Decoder::State::decode(const AccessUnit &au, size_t from, size_t to, const FrameSink &cb)
{
    const SliceHeader &first = slices[from].h;
    const PpsInfo &p = slices[from].pps->info;
    const std::shared_ptr<const Sps> &s = slices[from].sps;
    if (!running || s != active) {
        drain(0, cb);
        if (!start(s, au.b))
            return false;
    }
    bool intra = true;
    for (size_t i = from; i < to; i++)
        intra = intra && (!slices[i].len || slices[i].h.type == SliceHeader::I);
    if (wait_key && !intra && !recovery)
        return true;
    wait_key = false;

    Decoded d;
    d.n = given;
    if (unreadable)
        d.corrupted |= VideoFrame::kDamaged;
    Output o;
    if (!display_order) {
        o = output(d.n);
        if (picture) {
            follow_pictures(o);
            if (pics && pics_used == pics->set() && straight(o))
                d.picture = free_picture();
        }
    }
    d.surface = d.picture ? pics->surface(d.picture) : free_surface();
    if (!d.surface)
        return false;

    if (refs.begin(s->info, first, d.surface))
        d.corrupted |= VideoFrame::kMissingReference;
    d.poc = refs.poc();
    VAPictureParameterBufferH264 pic;
    memset(&pic, 0, sizeof pic);
    refs.fill(&pic);
    const SpsInfo &q = s->info;
    pic.picture_width_in_mbs_minus1 = (uint16_t)(q.width_in_mbs - 1);
    pic.picture_height_in_mbs_minus1 = (uint16_t)(q.height_in_mbs - 1);
    pic.num_ref_frames = (uint8_t)q.max_num_ref_frames;
    pic.seq.chroma_format_idc = 1;
    pic.seq.gaps_in_frame_num_value_allowed_flag = q.gaps_allowed;
    pic.seq.frame_mbs_only_flag = 1;
    pic.seq.direct_8x8_inference_flag = q.direct_8x8_inference;
    pic.seq.MinLumaBiPredSize8x8 = q.level_idc >= 31;   /* A.3.3.2 */
    pic.seq.log2_max_frame_num_minus4 = (q.log2_max_frame_num - 4) & 15;
    pic.seq.pic_order_cnt_type = q.poc_type & 3;
    pic.seq.log2_max_pic_order_cnt_lsb_minus4 = (q.log2_max_poc_lsb - 4) & 15;
    pic.seq.delta_pic_order_always_zero_flag = q.delta_pic_order_always_zero;
    pic.pic_init_qp_minus26 = (int8_t)p.init_qp;
    pic.pic_init_qs_minus26 = (int8_t)p.init_qs;
    pic.chroma_qp_index_offset = (int8_t)p.chroma_qp_offset[0];
    pic.second_chroma_qp_index_offset = (int8_t)p.chroma_qp_offset[1];
    pic.pic.entropy_coding_mode_flag = p.cabac;
    pic.pic.weighted_pred_flag = p.weighted_pred;
    pic.pic.weighted_bipred_idc = p.weighted_bipred_idc & 3;
    pic.pic.transform_8x8_mode_flag = p.transform_8x8;
    pic.pic.constrained_intra_pred_flag = p.constrained_intra;
    pic.pic.pic_order_present_flag = p.pic_order_present;
    pic.pic.deblocking_filter_control_present_flag = p.deblocking_control;
    pic.pic.redundant_pic_cnt_present_flag = p.redundant_pic_cnt;
    pic.pic.reference_pic_flag = first.nal_ref_idc != 0;
    pic.frame_num = (uint16_t)first.frame_num;
    for (int l = 0; l < 2; l++)
        pic.num_ref_idx_default_active_minus1[l] = (uint8_t)(p.num_ref_default[l] - 1);
    VAIQMatrixBufferH264 lists;
    scaling_matrices(q, p, &lists);

    params.clear();
    for (size_t i = from; i < to; i++) {
        const Slice &sl = slices[i];
        const SliceHeader &h = sl.h;
        if (!sl.len) {
            d.corrupted |= VideoFrame::kDamaged;
            continue;
        }
        if (h.redundant_pic_cnt)
            continue;
        params.emplace_back();
        VASliceParameterBufferH264 &v = params.back();
        memset(&v, 0, sizeof v);
        v.slice_data_size = (uint32_t)sl.len;
        v.slice_data_offset = (uint32_t)(sl.nal - au.data);
        v.slice_data_flag = kVaSliceWhole;
        v.slice_data_bit_offset = (uint16_t)h.data_bit;
        v.first_mb_in_slice = (uint16_t)h.first_mb;
        v.slice_type = (uint8_t)h.type;
        v.direct_spatial_mv_pred_flag = h.direct_spatial;
        v.num_ref_idx_l0_active_minus1 = (uint8_t)(h.num_ref[0] ? h.num_ref[0] - 1 : 0);
        v.num_ref_idx_l1_active_minus1 = (uint8_t)(h.num_ref[1] ? h.num_ref[1] - 1 : 0);
        v.cabac_init_idc = (uint8_t)h.cabac_init_idc;
        v.slice_qp_delta = (int8_t)h.qp_delta;
        v.disable_deblocking_filter_idc = (uint8_t)h.disable_deblocking;
        v.slice_alpha_c0_offset_div2 = (int8_t)h.alpha_div2;
        v.slice_beta_offset_div2 = (int8_t)h.beta_div2;
        v.luma_log2_weight_denom = h.luma_log2_denom;
        v.chroma_log2_weight_denom = h.chroma_log2_denom;
        v.weights[0] = h.weights[0];
        v.weights[1] = h.weights[1];
        if (!refs.lists(h, &v))
            d.corrupted |= VideoFrame::kMissingReference;
    }
    /* In the picture's order, each part once: Baseline may send them in any. */
    const auto before = [](const VASliceParameterBufferH264 &a, const VASliceParameterBufferH264 &b) {
        return a.first_mb_in_slice < b.first_mb_in_slice;
    };
    if (!std::is_sorted(params.begin(), params.end(), before))
        std::stable_sort(params.begin(), params.end(), before);
    params.erase(std::unique(params.begin(), params.end(),
                             [](const VASliceParameterBufferH264 &a, const VASliceParameterBufferH264 &b) {
                                 return a.first_mb_in_slice == b.first_mb_in_slice;
                             }),
                 params.end());
    bool ok = !params.empty() || fail("only redundant slices of a picture");
    if (ok) {
        if (params[0].first_mb_in_slice)
            d.corrupted |= VideoFrame::kDamaged;
        /* Nothing but the picture's slices, one after another: for a part
         * that did not arrive the driver decodes what is around it there. */
        data.clear();
        for (VASliceParameterBufferH264 &v : params) {
            const uint8_t *nal = au.data + v.slice_data_offset;
            v.slice_data_offset = (uint32_t)data.size();
            data.insert(data.end(), nal, nal + v.slice_data_size);
        }
        std::string why;
        ok = va.decode(*d.surface, pic, lists, params, data.data(), data.size(), &why) || fail(why);
    }
    refs.end(first);
    if (!ok)
        return false;
    if (!display_order)
        return out(d, o, cb);
    if (RefFrames::starts_order(first))
        drain(0, cb);
    if (first.has_mark(5))
        d.poc = 0;
    waiting.push_back(d);
    drain(reorder_depth(q), cb);
    return error.empty();
}

/* The frames waiting to come out, in display order, until `keep` are left. */
void Decoder::State::drain(size_t keep, const FrameSink &cb)
{
    while (waiting.size() > keep) {
        const auto next = std::min_element(waiting.begin(), waiting.end(),
                                           [](const Decoded &a, const Decoded &b) { return a.poc < b.poc; });
        const Decoded d = *next;
        waiting.erase(next);
        const Output o = output(d.n);
        if (picture)
            follow_pictures(o);
        out(d, o, cb);
    }
}

/* What the frame of access unit n shows. */
Output Decoder::State::output(uint32_t n)
{
    const SpsInfo &s = active->info;
    Output o;
    o.x = s.crop_x;
    o.y = s.crop_y;
    o.rw = s.width;
    o.rh = s.height;
    crop_picture(crop, &o.x, &o.y, &o.rw, &o.rh);
    o.w = out_w ? out_w : o.rw;
    o.h = out_h ? out_h : o.rh;
    const uint32_t whole_w = o.w, whole_h = o.h;
    for (int k = 0; k < kLayouts; k++) {
        if (layout_due[k] && n >= layout_from[k]) {
            layout[k] = layout_next[k];
            layout_due[k] = false;
        }
        const LayoutCrop &l = layout[k];
        if (!o.layout && l.set() && l.crop.applies(s.width, s.height) && l.crop.w >= kMinSize && l.crop.h >= kMinSize) {
            o.x = s.crop_x + l.crop.x;
            o.y = s.crop_y + l.crop.y;
            o.rw = l.crop.w;
            o.rh = l.crop.h;
            o.w = l.out_w;
            o.h = l.out_h;
            o.layout = true;
            o.hud = l.hud;
        }
    }
    /* a part is of the output without a layout, or of a layout's of its size */
    const OutputPart &p = part_wanted;
    if (p.set() && o.w == whole_w && o.h == whole_h) {
        if (const char *unfit = part_unfit(p, o.w, o.h, o.rw, o.rh)) {
            if (p != part_refused)
                log_warn("decoder: VPP cannot make the output's %ux%u at %u,%u as %ux%u (%s): whole pictures for this "
                         "stream, the part scaled on the CPU", p.w, p.h, p.x, p.y, p.dw, p.dh, unfit);
            part_refused = p;
        } else {
            part_rect(o.x, o.y, o.rw, o.rh, o.w, o.h, p, &o.x, &o.y, &o.rw, &o.rh);
            o.w = p.dw;
            o.h = p.dh;
            o.part = p;
        }
    }
    if (!(o == logged)) {
        logged = o;
        if (o.part.set())
            log_info("decoder: VPP makes the output's %ux%u at %u,%u as %ux%u (hosted_vpp_scale)", p.w, p.h, p.x, p.y, p.dw,
                     p.dh);
        else
            log_info("decoder: pictures %ux%u: %s%ux%u at %u,%u, to %ux%u", s.width, s.height, o.layout ? "the layout's " : "",
                     o.rw, o.rh, o.x - s.crop_x, o.y - s.crop_y, o.w, o.h);
    }
    return o;
}

/* Whether a picture can be decoded into the set's surfaces as it is shown. */
bool Decoder::State::straight(const Output &o) const
{
    return o.as_decoded() && !display_order;
}

/* The surfaces for o's size made, when they are wanted. */
void Decoder::State::follow_pictures(const Output &o)
{
    const uint32_t w = straight(o) ? coded_w : align16(o.w), h = straight(o) ? coded_h : align16(o.h);
    if (pics && (!pics_wanted || !pics->is(o.w, o.h, w, h)))
        pics.reset();
    if (pics || !pics_wanted || !failure.empty() || o.w % 4)
        return;
    std::string why;
    pics = VaPictures::make(va.display(), o.w, o.h, w, h, &why);
    if (pics)
        log_info("decoder: %u pictures of %ux%u in the GPU's memory, %s", (unsigned)pics->set()->fds.size(), o.w, o.h,
                 straight(o) ? "decoded into" : "scaled into");
    else
        broken("no pictures in the GPU's memory: " + why);
}

/* A frame comes out. */
bool Decoder::State::out(Decoded d, const Output &o, const FrameSink &cb)
{
    late = d;
    if (picture)
        return make(d, o, cb);
    const int64_t t0 = now_us();
    if (!wait(&d))
        return false;
    wait_us.add(now_us() - t0);
    late.corrupted = d.corrupted;
    cb(frame(d, o));
    return true;
}

/* A decoded frame's picture, to cb. */
bool Decoder::State::make(const Decoded &decoded, const Output &o, const FrameSink &cb)
{
    if (!pics || pics_used != pics->set())
        return make_atlas(decoded, o, cb);
    have_last = false;
    Decoded d = decoded;
    std::shared_ptr<cr::Picture> pic = d.picture && d.picture->set == pics->set() ? d.picture : pics->next();
    const int64_t t0 = now_us();
    std::string why;
    bool damaged;
    if (pic && pic != d.picture) {
        const VARectangle from = {(int16_t)o.x, (int16_t)o.y, (uint16_t)o.rw, (uint16_t)o.rh};
        const std::shared_ptr<Surface> to = pics->surface(pic);
        if (!va.scale(*d.surface, from, *to, o.w, o.h, &why) || !va.wait(*to, &damaged, &why))
            return gpu_fail(why);
    }
    if (!wait(&d))
        return false;
    wait_us.add(now_us() - t0);
    if (pic)
        gpu_failed = 0;
    VideoFrame f = frame(d, o);
    f.missed = !pic;
    f.picture = pic;
    if (!pic && !none_free)
        log_warn("decoder: every picture in the GPU's memory is held: frames wait for one");
    none_free = !pic;
    cb(f);
    return true;
}

bool Decoder::State::make_atlas(const Decoded &decoded, const Output &o, const FrameSink &cb)
{
    Decoded d = decoded;
    const uint32_t aw = align16(o.w), ah = align16(o.h);
    std::string why;
    bool damaged;
    if (!o.as_decoded() && (!scaled || scaled_w != aw || scaled_h != ah)) {
        scaled = va.surface(aw, ah, &why);
        scaled_w = aw;
        scaled_h = ah;
        if (!scaled)
            return broken("no surface to scale into: " + why);
    }
    if (!pixels_of[1] || cpu_w != aw || cpu_h != ah) {
        for (auto &p : pixels_of)
            p.reset();
        for (auto &p : pixels_of)
            if (!(p = va.cpu_surface(aw, ah, &why)))
                return broken("no memory for the pictures' pixels: " + why);
        cpu_w = aw;
        cpu_h = ah;
        have_last = false;
    }
    const CpuSurface &to = *pixels_of[1 - last];
    const int64_t t0 = now_us();
    const VARectangle part = {(int16_t)o.x, (int16_t)o.y, (uint16_t)o.rw, (uint16_t)o.rh};
    const Surface &from = o.as_decoded() ? *d.surface : *scaled;
    if ((!o.as_decoded() && !va.scale(*d.surface, part, *scaled, o.w, o.h, &why)) ||
        !va.copy(from, to, &why) || !va.wait(to, &damaged, &why))
        return gpu_fail(why);
    if (!wait(&d))
        return false;
    const int64_t t1 = now_us();
    wait_us.add(t1 - t0);
    gpu_failed = 0;
    late = Decoded();

    VideoFrame f = frame(d, o);
    f.same = have_last && o == last_output && same_picture(to, *pixels_of[last], o.w, o.h, level_bits);
    if (!f.same) {
        const size_t n = (size_t)o.w * atlas_height(o.h);
        if (pixels.size() != n)
            pixels.assign(n, 0);
        pack_nv12_atlas(to.y, to.pitch, to.uv, to.pitch, o.w, o.h, pixels.data(), 0);
        last = 1 - last;
        f.atlas = &pixels;
    }
    pack_us.add(now_us() - t1);
    have_last = true;
    last_output = o;
    cb(f);
    return true;
}

Decoder::Decoder() {}

Decoder::~Decoder() { shutdown(); }

bool Decoder::init(const char *dev, uint32_t out_w, uint32_t out_h, unsigned level_bits, std::string *err,
                   const SourceCrop &crop)
{
    shutdown();
    if ((out_w == 0) != (out_h == 0)) {
        *err = "out_w and out_h must both be 0 or both be set";
        return false;
    }
    if (out_w % 2 || out_h % 2) {
        *err = "the 4:2:0 atlas needs an even out_w and out_h";
        return false;
    }
    std::unique_ptr<State> s(new State);
    s->out_w = out_w;
    s->out_h = out_h;
    s->level_bits = level_bits;
    s->crop = crop;
    s->part_wanted = part_;
    s->pics_wanted = want_pictures_;
    for (int k = 0; k < kLayouts; k++)
        s->layout[k] = layout_[k];
    s->sps_sink = &sps_sink_;
    s->au_sink = &au_sink_;
    if (!s->va.open(dev, err))
        return false;
    s_ = std::move(s);
    return true;
}

bool Decoder::feed(const uint8_t *data, size_t len, const FrameSink &cb, std::string *err, bool end_of_au,
                   bool picture)
{
    if (!s_) {
        *err = "decoder not initialised";
        return false;
    }
    State &s = *s_;
    s.error.clear();
    s.picture = picture;
    s.nal.push(data, len, end_of_au, [&](const AccessUnit &au) { s.access_unit(au, cb); });
    if (!s.error.empty()) {
        *err = s.error;
        return false;
    }
    return true;
}

bool Decoder::feed_nal(const uint8_t *nal, size_t len, const FrameSink &cb, std::string *err, bool end_of_au,
                       bool picture)
{
    if (!s_) {
        *err = "decoder not initialised";
        return false;
    }
    State &s = *s_;
    s.error.clear();
    s.picture = picture;
    auto sink = [&](const AccessUnit &au) { s.access_unit(au, cb); };
    if (len > 0)
        s.nal.push_nal(nal, len, sink);
    if (end_of_au)
        s.nal.end_au(sink);
    if (!s.error.empty()) {
        *err = s.error;
        return false;
    }
    return true;
}

void Decoder::flush(const FrameSink &cb)
{
    if (!s_)
        return;
    State &s = *s_;
    s.picture = true;
    s.nal.flush([&](const AccessUnit &au) { s.access_unit(au, cb); });
    s.drain(0, cb);
    s.stop();
    s.sps.clear();
    s.pps.clear();
    s.error.clear();
}

void Decoder::want_pictures(bool on)
{
    want_pictures_ = on;
    if (s_)
        s_->pics_wanted = on;
}

std::string Decoder::failure() const { return s_ ? s_->failure : std::string(); }

std::shared_ptr<const cr::PictureSet> Decoder::pictures() const
{
    return s_ && s_->pics ? s_->pics->set() : nullptr;
}

void Decoder::use_pictures(const std::shared_ptr<const cr::PictureSet> &set)
{
    if (s_)
        s_->pics_used = set;
}

bool Decoder::picture_luma(const cr::Picture &p, uint32_t step, std::vector<uint8_t> *out)
{
    return s_ && s_->pics && s_->pics->set() == p.set && s_->pics->luma(p.index, step, out);
}

void Decoder::forget_last()
{
    if (s_)
        s_->have_last = false;
}

void Decoder::set_part(const OutputPart &p)
{
    part_ = p;
    if (s_)
        s_->part_wanted = p;
}

void Decoder::set_layout(const LayoutCrop &l, int stream)
{
    if (stream < 0 || stream >= kLayouts)
        return;
    layout_[stream] = l;
    if (!s_)
        return;
    /* each access unit gets ++given as its number */
    s_->layout_next[stream] = l;
    s_->layout_from[stream] = s_->given + 1;
    s_->layout_due[stream] = true;
}

bool Decoder::picture_skipped(const FrameSink &cb, std::string *err)
{
    if (!s_ || !s_->running || !s_->late.surface)
        return false;
    State &s = *s_;
    const Decoded d = s.late;
    s.error.clear();
    const Output o = s.output(d.n);
    s.follow_pictures(o);
    if (!s.make(d, o, cb) || !s.error.empty()) {
        *err = s.error;
        return false;
    }
    return true;
}

void Decoder::shutdown() { s_.reset(); }

bool Decoder::decoding() const { return s_ && s_->running; }

crk::Spread Decoder::pack_us() const { return s_ ? s_->pack_us : crk::Spread(); }

crk::Spread Decoder::wait_us() const { return s_ ? s_->wait_us : crk::Spread(); }

bool Decoder::display_order() const { return s_ && s_->display_order; }

}  // namespace woc
