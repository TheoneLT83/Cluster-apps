// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "h264_refs.h"

#include <algorithm>

namespace woc {

void RefFrames::clear()
{
    refs_.clear();
    cur_ = Frame();
    prev_ref_frame_num_ = prev_frame_num_ = 0;
    prev_poc_msb_ = prev_poc_lsb_ = prev_offset_ = 0;
}

const RefFrames::Frame *RefFrames::newest() const
{
    const Frame *n = nullptr;
    for (const Frame &f : refs_)
        if (f.surface && (!n || f.order > n->order))
            n = &f;
    return n;
}

std::shared_ptr<Surface> RefFrames::oldest(const std::function<bool(const Surface &)> &f) const
{
    const Frame *o = nullptr;
    for (const Frame &r : refs_)
        if (r.surface && (!o || r.order < o->order) && f(*r.surface))
            o = &r;
    return o ? o->surface : nullptr;
}

void RefFrames::move(const std::shared_ptr<Surface> &from, const std::shared_ptr<Surface> &to)
{
    for (Frame &r : refs_)
        if (r.surface == from)
            r.surface = to;
}

/* Room for one more short-term reference (8.2.5.3). */
void RefFrames::slide()
{
    while (refs_.size() >= max_refs_) {
        auto oldest = refs_.end();
        for (auto f = refs_.begin(); f != refs_.end(); ++f)
            if (!f->long_term && (oldest == refs_.end() || f->num < oldest->num))
                oldest = f;
        refs_.erase(oldest == refs_.end() ? refs_.begin() : oldest);
    }
}

/* PicNum and LongTermPicNum under the current picture's frame_num (8.2.4.1). */
void RefFrames::number()
{
    for (Frame &f : refs_)
        f.num = f.long_term                      ? (int32_t)f.long_idx
                : f.frame_num > cur_.frame_num ? (int32_t)f.frame_num - (int32_t)max_frame_num_
                                               : (int32_t)f.frame_num;
}

void RefFrames::poc(const SpsInfo &sps, const SliceHeader &s)
{
    int64_t top, bottom;
    if (sps.poc_type == 0) {
        const int64_t max = (int64_t)1 << sps.log2_max_poc_lsb, lsb = s.poc_lsb;
        poc_msb_ = prev_poc_msb_;
        if (lsb < prev_poc_lsb_ && prev_poc_lsb_ - lsb >= max / 2)
            poc_msb_ += max;
        else if (lsb > prev_poc_lsb_ && lsb - prev_poc_lsb_ > max / 2)
            poc_msb_ -= max;
        top = poc_msb_ + lsb;
        bottom = top + s.delta_poc_bottom;
    } else {
        offset_ = s.idr ? 0 : prev_offset_ + (prev_frame_num_ > s.frame_num ? (int64_t)max_frame_num_ : 0);
        int64_t n = offset_ + s.frame_num;
        if (sps.poc_type == 2) {
            top = bottom = 2 * n - (s.nal_ref_idc ? 0 : 1);
        } else {
            const int64_t cycle = (int64_t)sps.offset_for_ref_frame.size();
            n = cycle ? n : 0;
            if (!s.nal_ref_idc && n > 0)
                n--;
            int64_t expected = 0;
            if (n > 0) {
                int64_t whole = 0;
                for (const int32_t o : sps.offset_for_ref_frame)
                    whole += o;
                expected = (n - 1) / cycle * whole;
                for (int64_t i = 0; i <= (n - 1) % cycle; i++)
                    expected += sps.offset_for_ref_frame[(size_t)i];
            }
            if (!s.nal_ref_idc)
                expected += sps.offset_for_non_ref_pic;
            top = expected + s.delta_poc[0];
            bottom = top + sps.offset_for_top_to_bottom_field + s.delta_poc[1];
        }
    }
    cur_.top = (int32_t)(uint32_t)top;
    cur_.bottom = (int32_t)(uint32_t)bottom;
}

bool RefFrames::begin(const SpsInfo &sps, const SliceHeader &s, const std::shared_ptr<Surface> &surface)
{
    max_refs_ = std::max(sps.max_num_ref_frames, 1u);
    max_frame_num_ = 1u << sps.log2_max_frame_num;
    poc_type_0_ = sps.poc_type == 0;
    gaps_allowed_ = sps.gaps_allowed;
    if (s.idr)
        clear();
    bool gap = false;
    if (!s.idr && !refs_.empty() && s.frame_num != prev_ref_frame_num_ &&
        s.frame_num != (prev_ref_frame_num_ + 1) % max_frame_num_) {
        gap = !sps.gaps_allowed;
        /* Only the last max_refs_ of them stay. */
        uint32_t n = (s.frame_num - prev_ref_frame_num_ - 1) & (max_frame_num_ - 1);
        n = std::min(n, max_refs_);
        for (; n > 0; n--) {
            Frame f;
            f.missing = true;
            f.frame_num = (s.frame_num - n) & (max_frame_num_ - 1);
            if (const Frame *last = newest()) {
                f.surface = last->surface;
                f.top = last->top;
                f.bottom = last->bottom;
            }
            f.order = ++order_;
            cur_.frame_num = f.frame_num;
            number();
            slide();
            refs_.push_back(f);
        }
        prev_ref_frame_num_ = (s.frame_num - 1) & (max_frame_num_ - 1);
    }
    cur_ = Frame();
    cur_.surface = surface;
    cur_.frame_num = s.frame_num;
    cur_.order = ++order_;
    number();
    poc(sps, s);
    return gap;
}

VAPictureH264 RefFrames::entry(const Frame &f)
{
    VAPictureH264 p;
    p.picture_id = f.surface ? f.surface->id : kVaNone;
    p.frame_idx = f.long_term ? f.long_idx : f.frame_num;
    p.flags = !f.surface ? kVaPictureInvalid : f.long_term ? kVaPictureLongRef : kVaPictureShortRef;
    p.TopFieldOrderCnt = f.top;
    p.BottomFieldOrderCnt = f.bottom;
    return p;
}

/* The one frame the driver is told of for f's surface. */
const RefFrames::Frame *RefFrames::in_memory(const Frame &f) const
{
    const Frame *first = nullptr;
    for (const Frame &r : refs_)
        if (r.surface == f.surface && (!first || (first->missing && !r.missing)))
            first = &r;
    return first;
}

void RefFrames::fill(VAPictureParameterBufferH264 *pic) const
{
    pic->CurrPic = entry(cur_);
    pic->CurrPic.flags = 0;
    size_t n = 0;
    for (const Frame &f : refs_)
        if (f.surface && in_memory(f) == &f && n < 16)
            pic->ReferenceFrames[n++] = entry(f);
    for (; n < 16; n++)
        pic->ReferenceFrames[n] = entry(Frame());
}

bool RefFrames::lists(const SliceHeader &s, VASliceParameterBufferH264 *out) const
{
    bool whole = true;
    std::vector<const Frame *> init[2];
    const int n = s.type == SliceHeader::B ? 2 : s.type == SliceHeader::P ? 1 : 0;
    /* Short-term first, each kind in its own order (8.2.4.2.1, 8.2.4.2.3). */
    for (int l = 0; l < n; l++) {
        for (const Frame &f : refs_)
            if (s.type == SliceHeader::P || f.long_term || !f.missing || !poc_type_0_)
                init[l].push_back(&f);
        std::sort(init[l].begin(), init[l].end(), [&](const Frame *a, const Frame *b) {
            if (a->long_term != b->long_term)
                return b->long_term;
            if (a->long_term)
                return a->num < b->num;
            if (s.type == SliceHeader::P)
                return a->num > b->num;
            const int32_t at = cur_.poc(), pa = a->poc(), pb = b->poc();
            const bool after_a = pa > at, after_b = pb > at;
            if (after_a != after_b)
                return after_a == (l == 1);
            return after_a ? pa < pb : pa > pb;
        });
    }
    if (n == 2 && init[1].size() > 1 && init[0] == init[1])
        std::swap(init[1][0], init[1][1]);

    const Frame *stand_in = newest();
    for (int l = 0; l < 2; l++) {
        std::vector<const Frame *> list = l < n ? init[l] : std::vector<const Frame *>();
        const size_t active = l < n ? s.num_ref[l] : 0;
        list.resize(active, nullptr);
        /* 8.2.4.3 */
        int64_t pred = cur_.frame_num;
        for (unsigned k = 0; l < n && k < s.changes[l] && k < active; k++) {
            const SliceHeader::Change &c = s.change[l][k];
            const bool is_long = c.op == 2;
            int64_t num = c.value;
            if (!is_long) {
                const int64_t diff = (int64_t)c.value % max_frame_num_ + 1;
                pred += c.op == 0 ? -diff : diff;
                pred = (pred + max_frame_num_) % max_frame_num_;
                num = pred > cur_.frame_num ? pred - max_frame_num_ : pred;
            }
            const Frame *f = nullptr;
            for (const Frame &r : refs_)
                if (r.long_term == is_long && r.num == num)
                    f = &r;
            whole = whole && f;
            list.insert(list.begin() + k, f);
            /* The one moved there goes from its place after it. */
            for (size_t i = k + 1; f && i < list.size(); i++)
                if (list[i] == f) {
                    list.erase(list.begin() + (long)i);
                    break;
                }
            list.resize(active, nullptr);
        }
        for (size_t i = 0; i < 32; i++) {
            const Frame *f = i < active ? list[i] : nullptr;
            if (i < active && (!f || f->missing)) {
                /* With gaps allowed a missing frame is in the list but not
                 * referred to; nor is an entry past the frames there are. */
                whole = whole && (!f || gaps_allowed_);
                f = f ? f : stand_in;
                f = f ? in_memory(*f) : nullptr;
            }
            out->RefPicList[l][i] = entry(f ? *f : Frame());
        }
    }
    return whole;
}

void RefFrames::drop_long(uint32_t idx)
{
    refs_.erase(std::remove_if(refs_.begin(), refs_.end(),
                               [&](const Frame &f) { return f.long_term && f.long_idx == idx; }),
                refs_.end());
}

void RefFrames::end(const SliceHeader &s)
{
    bool reset = false;
    if (s.nal_ref_idc) {
        if (s.idr) {
            refs_.clear();
            cur_.long_term = s.long_term_reference;
        } else if (s.adaptive_marking) {
            for (unsigned k = 0; k < s.marks; k++) {
                const SliceHeader::Mark &m = s.mark[k];
                const int64_t num = (int64_t)cur_.frame_num - ((int64_t)m.a + 1);
                auto named = [&](bool is_long, int64_t n) {
                    return std::find_if(refs_.begin(), refs_.end(),
                                        [&](const Frame &f) { return f.long_term == is_long && f.num == n; });
                };
                if (m.op == 1 || m.op == 2) {
                    const auto f = named(m.op == 2, m.op == 2 ? (int64_t)m.a : num);
                    if (f != refs_.end())
                        refs_.erase(f);
                } else if (m.op == 3) {
                    /* Found again after the one that has the index is gone. */
                    if (named(false, num) != refs_.end()) {
                        drop_long(m.b);
                        const auto f = named(false, num);
                        f->long_term = true;
                        f->long_idx = m.b;
                        f->num = (int32_t)m.b;
                    }
                } else if (m.op == 4) {
                    refs_.erase(std::remove_if(refs_.begin(), refs_.end(),
                                               [&](const Frame &f) { return f.long_term && f.long_idx >= m.a; }),
                                refs_.end());
                } else if (m.op == 5) {
                    refs_.clear();
                    reset = true;
                } else if (m.op == 6) {
                    drop_long(m.a);
                    cur_.long_term = true;
                    cur_.long_idx = m.a;
                }
            }
        }
        if (reset) {
            const int64_t low = poc();
            cur_.top = (int32_t)(cur_.top - low);
            cur_.bottom = (int32_t)(cur_.bottom - low);
            cur_.frame_num = 0;
        }
        slide();   /* marking that leaves no room too: a loss ate its orders */
        refs_.push_back(cur_);
        prev_ref_frame_num_ = cur_.frame_num;
        prev_poc_msb_ = reset ? 0 : poc_msb_;
        prev_poc_lsb_ = reset ? cur_.top : s.poc_lsb;
    }
    prev_frame_num_ = reset ? 0 : s.frame_num;
    prev_offset_ = reset ? 0 : offset_;
}

}  // namespace woc
