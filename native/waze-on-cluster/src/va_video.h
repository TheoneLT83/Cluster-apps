// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The video driver (libva, va_api.h) as the decoder uses it: H.264 pictures
 * decoded on the video engine, and a part of one scaled or copied into
 * another surface on the driver's fixed-function scaler.
 *
 * Every call is made as the unit's Media SDK makes it, so the driver sends
 * the engines the same commands (FIRMWARE: compared on the unit's driver).
 * One scaler buffer alone, without the output as a first layer, leaves
 * outputs whose sides are not multiples of 16 to the GPU's shader cores.
 *
 * The driver's surfaces are tiled and uncached. Pixels for the CPU are
 * copied into a CpuSurface: linear, in cached memory the GPU's writes are
 * coherent with (the unit's chip snoops; FIRMWARE: has_snoop of i915's
 * intel_broxton_info). The scaler writes one only unscaled: scaling into
 * linear memory is done by the shader cores, with other results.
 *
 * Thread: the decoder's. */
#ifndef WOC_VA_VIDEO_H
#define WOC_VA_VIDEO_H

#include <stdint.h>
#include <memory>
#include <string>
#include <vector>

#include "gem_memory.h"
#include "h264_refs.h"
#include "va_api.h"

namespace woc {

/* vaCreateSurfaces of libva 0.33 for n NV12 surfaces. */
bool create_surfaces(VADisplay va, uint32_t w, uint32_t h, VASurfaceID *ids, unsigned n, std::string *why,
                     VASurfaceAttribExternalBuffers *memory = nullptr);

struct CpuSurface : Surface {
    const uint8_t *y = nullptr, *uv = nullptr;
    size_t pitch = 0;
    uint32_t w = 0, h = 0;
};

/* A surface's size from a picture's: whole macroblocks. */
inline uint32_t align16(uint32_t v) { return (v + 15) & ~15u; }

class VaVideo {
public:
    VaVideo() {}
    ~VaVideo();
    VaVideo(const VaVideo &) = delete;
    VaVideo &operator=(const VaVideo &) = delete;

    /* dev: the render node. Every call returns false with *why. */
    bool open(const char *dev, std::string *why);
    VADisplay display() const { return va_; }

    /* Pictures of w x h, whole macroblocks, from now on. */
    bool set_up(uint32_t w, uint32_t h, std::string *why);
    /* No more pictures until set_up. */
    void close();
    std::shared_ptr<Surface> surface(uint32_t w, uint32_t h, std::string *why);
    /* One that pictures of its size, and no others, are copied into from now
     * on. */
    std::shared_ptr<CpuSurface> cpu_surface(uint32_t w, uint32_t h, std::string *why);

    /* Starts the decoding of a picture into `to`; the slices' offsets are
     * into data. */
    bool decode(const Surface &to, const VAPictureParameterBufferH264 &pic, const VAIQMatrixBufferH264 &lists,
                const std::vector<VASliceParameterBufferH264> &slices, const uint8_t *data, size_t size, std::string *why);
    /* Starts the scaling of from's part to the w x h at to's top left, after
     * what still writes `from` (the kernel orders the two). */
    bool scale(const Surface &from, const VARectangle &part, const Surface &to, uint32_t w, uint32_t h, std::string *why);
    /* Starts the copying of from's top left, as much as `to` takes. */
    bool copy(const Surface &from, const CpuSurface &to, std::string *why);
    /* Until what writes the surface is done; *damaged: the video engine
     * found errors in the picture decoded into it. */
    bool wait(const Surface &s, bool *damaged, std::string *why);

private:
    bool run(VAContextID context, VASurfaceID target, VABufferID *buffers, int n, std::string *why);
    bool scale(VAContextID context, const Surface &from, const VARectangle &part, const Surface &to, uint32_t w, uint32_t h,
               std::string *why);

    std::string dev_;
    int fd_ = -1;
    VADisplay va_ = nullptr;
    VAConfigID decode_config_ = kVaNone, scale_config_ = kVaNone;
    /* Copying into linear memory has a context of its own, made again for
     * each size: in one that has scaled a picture, or copied a larger one,
     * the driver leaves it to the shader cores. */
    VAContextID decode_ = kVaNone, scale_ = kVaNone, copy_ = kVaNone;
};

}  // namespace woc

#endif
