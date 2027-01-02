// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The picture parameter set (ITU-T H.264 7.3.2.2) and the slice header
 * (7.3.3) of a progressive 4:2:0 8-bit stream, as the video driver wants
 * them (va_api.h). The bytes come from a phone: every read is
 * bounds-checked and every value that sizes or indexes anything is
 * range-checked. */
#ifndef WOC_H264_SLICE_H
#define WOC_H264_SLICE_H

#include <stddef.h>
#include <stdint.h>
#include <string>

#include "sps_info.h"
#include "va_api.h"

namespace woc {

/* The least the scaler takes of a picture in each direction (FIRMWARE: its
 * VASurfaceAttribMinWidth and MinHeight; the video engine and the copy take
 * one macroblock too, seen on the unit's driver). */
const uint32_t kMinSize = 16;

/* Why the unit's video engine cannot decode the sequence; empty: it can. */
std::string sps_unfit(const SpsInfo &sps);

struct PpsInfo {
    uint32_t id = 0, sps_id = 0;
    bool cabac = false, pic_order_present = false;
    uint32_t slice_groups = 1;
    uint32_t num_ref_default[2] = {1, 1};
    bool weighted_pred = false;
    uint32_t weighted_bipred_idc = 0;
    int32_t init_qp = 0, init_qs = 0;   /* _minus26 */
    int32_t chroma_qp_offset[2] = {0, 0};
    bool deblocking_control = false, constrained_intra = false, redundant_pic_cnt = false, transform_8x8 = false;
    ScalingLists scaling;
};

/* One PPS NAL unit, from its header byte, without a start code. False when
 * it is not one, or is cut short or out of range. */
bool parse_pps(const uint8_t *nal, size_t len, PpsInfo *out);

/* The scaling lists in force under both sets (7.4.2.1.1.1, 7.4.2.2). */
void scaling_matrices(const SpsInfo &sps, const PpsInfo &pps, VAIQMatrixBufferH264 *out);

struct SliceHeader {
    enum Type { P = 0, B = 1, I = 2 };
    /* More than a slice can carry (the lists' 32 entries; every frame's
     * marking and the rest). */
    static const unsigned kMaxChanges = 33, kMaxMarks = 35;

    unsigned nal_ref_idc = 0;
    bool idr = false;
    Type type = I;
    uint32_t first_mb = 0, pps_id = 0, frame_num = 0, idr_pic_id = 0, poc_lsb = 0;
    int32_t delta_poc_bottom = 0, delta_poc[2] = {0, 0};
    uint32_t redundant_pic_cnt = 0;
    bool direct_spatial = false;
    uint32_t num_ref[2] = {0, 0};
    /* ref_pic_list_modification: abs_diff_pic_num_minus1 or
     * long_term_pic_num by its modification_of_pic_nums_idc. */
    struct Change {
        uint32_t op, value;
    } change[2][kMaxChanges];
    unsigned changes[2] = {0, 0};
    uint8_t luma_log2_denom = 0, chroma_log2_denom = 0;
    VASliceParameterBufferH264::Weights weights[2] = {};
    /* dec_ref_pic_marking */
    bool long_term_reference = false, adaptive_marking = false;
    struct Mark {
        uint32_t op, a, b;
    } mark[kMaxMarks];
    unsigned marks = 0;
    uint32_t cabac_init_idc = 0;
    int32_t qp_delta = 0;
    uint32_t disable_deblocking = 0;
    int32_t alpha_div2 = 0, beta_div2 = 0;
    /* Where slice_data() starts: bits after the NAL unit's header byte
     * included, emulation prevention bytes not counted. */
    size_t data_bit = 0;

    bool has_mark(uint32_t op) const
    {
        for (unsigned i = 0; i < marks; i++)
            if (mark[i].op == op)
                return true;
        return false;
    }
};

/* The PPS a slice NAL unit (type 1 or 5) names; false: it is cut short. */
bool slice_pps_id(const uint8_t *nal, size_t len, uint32_t *id);

/* One slice NAL unit's header under its parameter sets, which sps_unfit
 * passed. False when it is cut short or out of range. */
bool parse_slice(const uint8_t *nal, size_t len, const SpsInfo &sps, const PpsInfo &pps, SliceHeader *out);

/* Whether slice b belongs to another picture than a (7.4.1.2.4). */
bool other_picture(const SliceHeader &a, const SliceHeader &b);

}  // namespace woc

#endif
