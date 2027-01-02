// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "h264_slice.h"
#include "bit_reader.h"

#include <string.h>

namespace woc {

namespace {

/* Tables 6-2, 7-3 and 7-4: scans and default lists, in the order sent. */
const uint8_t kScan4[16] = {0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15};
const uint8_t kScan8[64] = {0,  1,  8,  16, 9,  2,  3,  10, 17, 24, 32, 25, 18, 11, 4,  5,  12, 19, 26, 33, 40, 48,
                            41, 34, 27, 20, 13, 6,  7,  14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23,
                            30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63};
const uint8_t kDefault4[2][16] = {{6, 13, 13, 20, 20, 20, 28, 28, 28, 28, 32, 32, 32, 37, 37, 42},
                                  {10, 14, 14, 20, 20, 20, 24, 24, 24, 24, 27, 27, 27, 30, 30, 34}};
const uint8_t kDefault8[2][64] = {
    {6,  10, 10, 13, 11, 13, 16, 16, 16, 16, 18, 18, 18, 18, 18, 23, 23, 23, 23, 23, 23, 25,
     25, 25, 25, 25, 25, 25, 27, 27, 27, 27, 27, 27, 27, 27, 29, 29, 29, 29, 29, 29, 29, 31,
     31, 31, 31, 31, 31, 33, 33, 33, 33, 33, 36, 36, 36, 36, 38, 38, 38, 40, 40, 42},
    {9,  13, 13, 15, 13, 15, 17, 17, 17, 17, 19, 19, 19, 19, 19, 21, 21, 21, 21, 21, 21, 22,
     22, 22, 22, 22, 22, 22, 24, 24, 24, 24, 24, 24, 24, 24, 25, 25, 25, 25, 25, 25, 25, 27,
     27, 27, 27, 27, 27, 28, 28, 28, 28, 28, 30, 30, 30, 30, 32, 32, 32, 33, 33, 35}};

const uint8_t *default_list(int i)
{
    return i < 6 ? kDefault4[i / 3] : kDefault8[i - 6];
}

bool flag(Bits &b, bool *v)
{
    const int x = b.bit();
    *v = x > 0;
    return x >= 0;
}

bool se_in(Bits &b, int32_t lo, int32_t hi, int32_t *v) { return b.se(v) && *v >= lo && *v <= hi; }

bool ue_to(Bits &b, uint32_t hi, uint32_t *v) { return b.ue(v) && *v <= hi; }

/* pred_weight_table() (7.3.3.2) of one list; what is not sent is 1 and 0. */
bool weights(Bits &b, const SliceHeader &s, int list, VASliceParameterBufferH264::Weights *w)
{
    for (uint32_t i = 0; i < s.num_ref[list]; i++) {
        bool sent;
        int32_t weight, offset;
        w->luma_weight[i] = (int16_t)(1 << s.luma_log2_denom);
        w->luma_offset[i] = 0;
        if (!flag(b, &sent))
            return false;
        if (sent) {
            if (!se_in(b, -128, 127, &weight) || !se_in(b, -128, 127, &offset))
                return false;
            w->luma_flag = 1;
            w->luma_weight[i] = (int16_t)weight;
            w->luma_offset[i] = (int16_t)offset;
        }
        if (!flag(b, &sent))
            return false;
        for (int c = 0; c < 2; c++) {
            w->chroma_weight[i][c] = (int16_t)(1 << s.chroma_log2_denom);
            w->chroma_offset[i][c] = 0;
            if (!sent)
                continue;
            if (!se_in(b, -128, 127, &weight) || !se_in(b, -128, 127, &offset))
                return false;
            w->chroma_flag = 1;
            w->chroma_weight[i][c] = (int16_t)weight;
            w->chroma_offset[i][c] = (int16_t)offset;
        }
    }
    return true;
}

}  // namespace

std::string sps_unfit(const SpsInfo &s)
{
    if (!s.frame_mbs_only)
        return "interlaced video";
    if (s.chroma_format_idc != 1)
        return "chroma_format_idc " + std::to_string(s.chroma_format_idc) + ", not 4:2:0";
    if (s.bit_depth_luma != 8 || s.bit_depth_chroma != 8)
        return std::to_string(s.bit_depth_luma) + " bits a sample";
    if (s.transform_bypass)
        return "lossless video";
    if (s.width_in_mbs > 256 || s.height_in_mbs > 256)
        return std::to_string(s.width) + "x" + std::to_string(s.height) + " pictures: 4096x4096 at most";
    if (s.width < kMinSize || s.height < kMinSize)
        return std::to_string(s.width) + "x" + std::to_string(s.height) + " pictures: 16x16 at least";
    return std::string();
}

bool parse_pps(const uint8_t *nal, size_t len, PpsInfo *out)
{
    while (len > 0 && nal[len - 1] == 0)
        len--;
    if (len < 2 || (nal[0] & 0x1f) != 8)
        return false;
    Bits b(nal + 1, len - 1);
    PpsInfo p;
    uint32_t groups;
    if (!ue_to(b, 255, &p.id) || !ue_to(b, 31, &p.sps_id) || !flag(b, &p.cabac) || !flag(b, &p.pic_order_present) ||
        !ue_to(b, 7, &groups))
        return false;
    p.slice_groups = groups + 1;
    if (groups > 0) {   /* their map is not read: no picture of them is decoded */
        *out = p;
        return true;
    }
    for (uint32_t &n : p.num_ref_default) {
        if (!ue_to(b, 31, &n))
            return false;
        n++;
    }
    if (!flag(b, &p.weighted_pred) || !b.u(2, &p.weighted_bipred_idc) || p.weighted_bipred_idc > 2 ||
        !se_in(b, -26, 25, &p.init_qp) || !se_in(b, -26, 25, &p.init_qs) || !se_in(b, -12, 12, &p.chroma_qp_offset[0]) ||
        !flag(b, &p.deblocking_control) || !flag(b, &p.constrained_intra) || !flag(b, &p.redundant_pic_cnt))
        return false;
    p.chroma_qp_offset[1] = p.chroma_qp_offset[0];
    if (b.more()) {
        bool scaling;
        if (!flag(b, &p.transform_8x8) || !flag(b, &scaling) ||
            (scaling && !read_scaling_lists(b, p.transform_8x8 ? 8 : 6, &p.scaling)) ||
            !se_in(b, -12, 12, &p.chroma_qp_offset[1]))
            return false;
    }
    *out = p;
    return true;
}

void scaling_matrices(const SpsInfo &sps, const PpsInfo &pps, VAIQMatrixBufferH264 *out)
{
    /* In the order sent: the SPS's (flat without), then the PPS's over it. */
    const uint8_t *in[8];
    static const struct Flat {
        uint8_t v[64];
        Flat() { memset(v, 16, sizeof v); }
    } flat;
    for (const uint8_t *&l : in)
        l = flat.v;
    for (const ScalingLists *s : {&sps.scaling, &pps.scaling}) {
        if (!s->present)
            continue;
        /* Fall-back rule set A, or B for a PPS under an SPS with lists. */
        const bool over = s == &pps.scaling && sps.scaling.present;
        for (int i = 0; i < 8; i++) {
            if (s->kind[i] == ScalingLists::Sent)
                in[i] = s->list[i];
            else if (s->kind[i] == ScalingLists::Default)
                in[i] = default_list(i);
            else if (i % 3 && i < 6)
                in[i] = in[i - 1];
            else if (!over)
                in[i] = default_list(i);
        }
    }
    for (int i = 0; i < 6; i++)
        for (int j = 0; j < 16; j++)
            out->ScalingList4x4[i][kScan4[j]] = in[i][j];
    for (int i = 0; i < 2; i++)
        for (int j = 0; j < 64; j++)
            out->ScalingList8x8[i][kScan8[j]] = in[6 + i][j];
}

bool slice_pps_id(const uint8_t *nal, size_t len, uint32_t *id)
{
    if (len < 2)
        return false;
    Bits b(nal + 1, len - 1);
    uint32_t v;
    return b.ue(&v) && b.ue(&v) && ue_to(b, 255, id);
}

bool parse_slice(const uint8_t *nal, size_t len, const SpsInfo &sps, const PpsInfo &pps, SliceHeader *out)
{
    if (len < 2)
        return false;
    Bits b(nal + 1, len - 1);
    *out = SliceHeader();
    SliceHeader &s = *out;
    s.nal_ref_idc = nal[0] >> 5 & 3;
    s.idr = (nal[0] & 0x1f) == 5;
    uint32_t type;
    if (!ue_to(b, sps.width_in_mbs * sps.height_in_mbs - 1, &s.first_mb) || !ue_to(b, 9, &type) || type % 5 > 2 ||
        !ue_to(b, 255, &s.pps_id) || !b.u((int)sps.log2_max_frame_num, &s.frame_num))
        return false;
    s.type = (SliceHeader::Type)(type % 5);
    if (s.idr && (s.type != SliceHeader::I || s.frame_num != 0 || s.nal_ref_idc == 0 || !ue_to(b, 65535, &s.idr_pic_id)))
        return false;
    if (sps.poc_type == 0) {
        if (!b.u((int)sps.log2_max_poc_lsb, &s.poc_lsb) || (pps.pic_order_present && !b.se(&s.delta_poc_bottom)))
            return false;
    } else if (sps.poc_type == 1 && !sps.delta_pic_order_always_zero) {
        if (!b.se(&s.delta_poc[0]) || (pps.pic_order_present && !b.se(&s.delta_poc[1])))
            return false;
    }
    if (pps.redundant_pic_cnt && !ue_to(b, 127, &s.redundant_pic_cnt))
        return false;
    const int lists = s.type == SliceHeader::B ? 2 : s.type == SliceHeader::P ? 1 : 0;
    if (lists == 2 && !flag(b, &s.direct_spatial))
        return false;
    if (lists) {
        bool given;
        if (!flag(b, &given))
            return false;
        for (int l = 0; l < lists; l++) {
            s.num_ref[l] = pps.num_ref_default[l];
            if (given) {
                if (!ue_to(b, 15, &s.num_ref[l]))
                    return false;
                s.num_ref[l]++;
            }
            if (s.num_ref[l] > 16)   /* 32 are fields' */
                return false;
        }
    }
    const uint32_t max_frame_num = 1u << sps.log2_max_frame_num;
    for (int l = 0; l < lists; l++) {
        bool modified;
        if (!flag(b, &modified))
            return false;
        while (modified) {
            SliceHeader::Change c;
            if (!ue_to(b, 3, &c.op))
                return false;
            if (c.op == 3)
                break;
            if (s.changes[l] == SliceHeader::kMaxChanges || !b.ue(&c.value) ||
                c.value >= (c.op == 2 ? sps.max_num_ref_frames : max_frame_num))
                return false;
            s.change[l][s.changes[l]++] = c;
        }
    }
    if ((pps.weighted_pred && s.type == SliceHeader::P) || (pps.weighted_bipred_idc == 1 && s.type == SliceHeader::B)) {
        uint32_t luma, chroma;
        if (!ue_to(b, 7, &luma) || !ue_to(b, 7, &chroma))
            return false;
        s.luma_log2_denom = (uint8_t)luma;
        s.chroma_log2_denom = (uint8_t)chroma;
        for (int l = 0; l < lists; l++)
            if (!weights(b, s, l, &s.weights[l]))
                return false;
    }
    if (s.nal_ref_idc) {
        if (s.idr) {
            bool no_output;   /* every picture before has come out */
            if (!flag(b, &no_output) || !flag(b, &s.long_term_reference))
                return false;
        } else {
            if (!flag(b, &s.adaptive_marking))
                return false;
            while (s.adaptive_marking) {
                SliceHeader::Mark m = {0, 0, 0};
                if (!ue_to(b, 6, &m.op))
                    return false;
                if (m.op == 0)
                    break;
                if (s.marks == SliceHeader::kMaxMarks || (m.op != 5 && !b.ue(&m.a)) || (m.op == 3 && !b.ue(&m.b)))
                    return false;
                /* A difference of picture numbers; else a long-term index,
                 * for 4 how many of them. */
                const uint32_t frames = sps.max_num_ref_frames;
                if (m.op == 1 || m.op == 3 ? m.a >= max_frame_num || (m.op == 3 && m.b >= frames)
                                           : m.op == 4 ? m.a > frames : m.op != 5 && m.a >= frames)
                    return false;
                s.mark[s.marks++] = m;
            }
        }
    }
    if (pps.cabac && lists && !ue_to(b, 2, &s.cabac_init_idc))
        return false;
    if (!se_in(b, -26 - pps.init_qp, 25 - pps.init_qp, &s.qp_delta))   /* a QP of 0 to 51 */
        return false;
    if (pps.deblocking_control) {
        if (!ue_to(b, 2, &s.disable_deblocking) ||
            (s.disable_deblocking != 1 && (!se_in(b, -6, 6, &s.alpha_div2) || !se_in(b, -6, 6, &s.beta_div2))))
            return false;
    }
    s.data_bit = 8 + b.pos();
    return true;
}

bool other_picture(const SliceHeader &a, const SliceHeader &b)
{
    return a.pps_id != b.pps_id || a.frame_num != b.frame_num || a.idr != b.idr || (a.idr && a.idr_pic_id != b.idr_pic_id) ||
           !a.nal_ref_idc != !b.nal_ref_idc || a.poc_lsb != b.poc_lsb || a.delta_poc_bottom != b.delta_poc_bottom ||
           a.delta_poc[0] != b.delta_poc[0] || a.delta_poc[1] != b.delta_poc[1];
}

}  // namespace woc
