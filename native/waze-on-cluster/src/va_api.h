// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The part of libva the decoder uses, as libva 0.39 (va/va.h, va/va_vpp.h)
 * declares it: the head units' libva.so.1 is 1.9900.0. Their driver copies
 * whole structures in and out, so the sizes are its own (checked in
 * iHD_drv_video.so, the same file on iDrive 7 and iDrive 8). */
#ifndef WOC_VA_API_H
#define WOC_VA_API_H

#include <stddef.h>
#include <stdint.h>

extern "C" {

typedef void *VADisplay;
typedef int VAStatus;
typedef unsigned VAConfigID, VAContextID, VASurfaceID, VABufferID, VAImageID;

const VAStatus kVaDecodingError = 0x17;   /* VA_STATUS_ERROR_DECODING_ERROR */
const unsigned kVaNone = 0xffffffff;      /* VA_INVALID_ID */

enum {
    kVaProfileNone = -1, kVaProfileHigh = 7,
    kVaVld = 1, kVaVideoProc = 10,                    /* entry points */
    kVaAttribRtFormat = 0, kVaAttribSliceMode = 6,    /* of a config */
    kVaYuv420 = 1, kVaSliceModeNormal = 1, kVaProgressive = 1,
    kVaPictureBuffer = 0, kVaIqBuffer = 1, kVaSliceBuffer = 4, kVaSliceDataBuffer = 5, kVaProcBuffer = 41,
    kVaPictureInvalid = 1, kVaPictureShortRef = 8, kVaPictureLongRef = 16,
    kVaSliceWhole = 0,
    kVaSurfacePixelFormat = 1, kVaSurfaceMemoryType = 6, kVaSurfaceExternal = 7, kVaSurfaceSettable = 2,
    kVaInteger = 1, kVaPointer = 3,
    kVaBt601 = 1,
};
const uint32_t kVaNv12 = 0x3231564e;
const uint32_t kVaDrmPrime = 0x20000000;

struct VAConfigAttrib {
    int type;
    uint32_t value;
};

struct VASurfaceAttrib {
    int type;
    uint32_t flags;
    int value_type;
    int pad;
    union {
        int i;
        void *p;
    } value;
};
static_assert(sizeof(VASurfaceAttrib) == 24, "VASurfaceAttrib as the unit's libva takes it");

struct VASurfaceAttribExternalBuffers {
    uint32_t pixel_format, width, height, data_size, num_planes, pitches[4], offsets[4];
    uintptr_t *buffers;
    uint32_t num_buffers, flags;
    void *private_data;
};
static_assert(sizeof(VASurfaceAttribExternalBuffers) == 80, "the driver copies 80 bytes of it");

struct VAImageFormat {
    uint32_t fourcc, byte_order, bits_per_pixel, depth, red_mask, green_mask, blue_mask, alpha_mask;
};
struct VAImage {
    VAImageID image_id;
    VAImageFormat format;
    VABufferID buf;
    uint16_t width, height;
    uint32_t data_size, num_planes, pitches[3], offsets[3];
    int32_t num_palette_entries, entry_bytes;
    int8_t component_order[4];
    uint32_t extra_pitch, extra_offset;   /* of a fourth plane */
};
static_assert(sizeof(VAImage) == 96, "VAImage as the unit's driver fills it");

struct VABufferInfo {
    uintptr_t handle;
    uint32_t type, mem_type;
    size_t mem_size;
};
static_assert(sizeof(VABufferInfo) == 24, "VABufferInfo as the unit's driver fills it");

struct VAPictureH264 {
    VASurfaceID picture_id;
    uint32_t frame_idx, flags;
    int32_t TopFieldOrderCnt, BottomFieldOrderCnt;
};
struct VAPictureParameterBufferH264 {
    VAPictureH264 CurrPic, ReferenceFrames[16];
    uint16_t picture_width_in_mbs_minus1, picture_height_in_mbs_minus1;
    uint8_t bit_depth_luma_minus8, bit_depth_chroma_minus8, num_ref_frames;
    struct {
        uint32_t chroma_format_idc : 2, residual_colour_transform_flag : 1, gaps_in_frame_num_value_allowed_flag : 1,
            frame_mbs_only_flag : 1, mb_adaptive_frame_field_flag : 1, direct_8x8_inference_flag : 1,
            MinLumaBiPredSize8x8 : 1, log2_max_frame_num_minus4 : 4, pic_order_cnt_type : 2,
            log2_max_pic_order_cnt_lsb_minus4 : 4, delta_pic_order_always_zero_flag : 1;
    } seq;
    uint8_t num_slice_groups_minus1, slice_group_map_type;
    uint16_t slice_group_change_rate_minus1;
    int8_t pic_init_qp_minus26, pic_init_qs_minus26, chroma_qp_index_offset, second_chroma_qp_index_offset;
    struct {
        uint32_t entropy_coding_mode_flag : 1, weighted_pred_flag : 1, weighted_bipred_idc : 2, transform_8x8_mode_flag : 1,
            field_pic_flag : 1, constrained_intra_pred_flag : 1, pic_order_present_flag : 1,
            deblocking_filter_control_present_flag : 1, redundant_pic_cnt_present_flag : 1, reference_pic_flag : 1;
    } pic;
    uint16_t frame_num;
    uint8_t num_ref_idx_default_active_minus1[2];
};
static_assert(sizeof(VAPictureParameterBufferH264) == 368, "as Media SDK hands it to the unit's driver");

struct VAIQMatrixBufferH264 {
    uint8_t ScalingList4x4[6][16], ScalingList8x8[2][64];   /* in raster order */
};

struct VASliceParameterBufferH264 {
    uint32_t slice_data_size, slice_data_offset, slice_data_flag;
    uint16_t slice_data_bit_offset, first_mb_in_slice;
    uint8_t slice_type, direct_spatial_mv_pred_flag, num_ref_idx_l0_active_minus1, num_ref_idx_l1_active_minus1;
    uint8_t cabac_init_idc;
    int8_t slice_qp_delta;
    uint8_t disable_deblocking_filter_idc;
    int8_t slice_alpha_c0_offset_div2, slice_beta_offset_div2;
    VAPictureH264 RefPicList[2][32];
    uint8_t luma_log2_weight_denom, chroma_log2_weight_denom;
    struct Weights {
        uint8_t luma_flag;
        int16_t luma_weight[32], luma_offset[32];
        uint8_t chroma_flag;
        int16_t chroma_weight[32][2], chroma_offset[32][2];
    } weights[2];
};
static_assert(sizeof(VASliceParameterBufferH264) == 2088 && offsetof(VASliceParameterBufferH264, RefPicList) == 28 &&
                  offsetof(VASliceParameterBufferH264, weights) == 1310,
              "as Media SDK hands it to the unit's driver");

struct VARectangle {
    int16_t x, y;
    uint16_t width, height;
};
struct VAProcPipelineParameterBuffer {
    VASurfaceID surface;
    const VARectangle *surface_region;
    uint32_t surface_color_standard;
    const VARectangle *output_region;
    uint32_t output_background_color, output_color_standard, pipeline_flags, filter_flags;
    VABufferID *filters;
    uint32_t num_filters;
    VASurfaceID *forward_references;
    uint32_t num_forward_references;
    VASurfaceID *backward_references;
    uint32_t num_backward_references;
    uint64_t more[5];   /* rotation, blending, mirroring, further outputs: none */
};
static_assert(sizeof(VAProcPipelineParameterBuffer) == 136, "as Media SDK hands it to the unit's driver");

VADisplay vaGetDisplayDRM(int fd);
VAStatus vaInitialize(VADisplay, int *major, int *minor);
VAStatus vaTerminate(VADisplay);
const char *vaErrorStr(VAStatus);
VAStatus vaCreateConfig(VADisplay, int profile, int entrypoint, VAConfigAttrib *, int n, VAConfigID *);
VAStatus vaDestroyConfig(VADisplay, VAConfigID);
VAStatus vaCreateContext(VADisplay, VAConfigID, int w, int h, int flag, VASurfaceID *targets, int n, VAContextID *);
VAStatus vaDestroyContext(VADisplay, VAContextID);
VAStatus vaDestroySurfaces(VADisplay, VASurfaceID *, int n);
VAStatus vaCreateBuffer(VADisplay, VAContextID, int type, unsigned size, unsigned n, void *data, VABufferID *);
VAStatus vaDestroyBuffer(VADisplay, VABufferID);
VAStatus vaMapBuffer(VADisplay, VABufferID, void **);
VAStatus vaUnmapBuffer(VADisplay, VABufferID);
VAStatus vaBeginPicture(VADisplay, VAContextID, VASurfaceID);
VAStatus vaRenderPicture(VADisplay, VAContextID, VABufferID *, int n);
VAStatus vaEndPicture(VADisplay, VAContextID);
VAStatus vaSyncSurface(VADisplay, VASurfaceID);
VAStatus vaDeriveImage(VADisplay, VASurfaceID, VAImage *);
VAStatus vaDestroyImage(VADisplay, VAImageID);
VAStatus vaAcquireBufferHandle(VADisplay, VABufferID, VABufferInfo *);
VAStatus vaReleaseBufferHandle(VADisplay, VABufferID);

}  // extern "C"

#endif
