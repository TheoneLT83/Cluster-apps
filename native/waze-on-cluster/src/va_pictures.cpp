// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "va_pictures.h"

#include <dlfcn.h>
#include <fcntl.h>
#include <string.h>
#include <unistd.h>

/* libva 0.39's, from va/va.h; the unit has libva.so.1 (1.9900.0). The driver
 * copies whole structures out, so their sizes are its own (checked in the
 * unit's iHD_drv_video.so: 96 bytes of an image, 24 of a buffer's handle). */
extern "C" {
typedef void *VADisplay;
typedef int VAStatus;
typedef unsigned VASurfaceID, VABufferID, VAImageID;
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
VAStatus vaDestroySurfaces(VADisplay, VASurfaceID *, int);
VAStatus vaDeriveImage(VADisplay, VASurfaceID, VAImage *);
VAStatus vaDestroyImage(VADisplay, VAImageID);
VAStatus vaMapBuffer(VADisplay, VABufferID, void **);
VAStatus vaUnmapBuffer(VADisplay, VABufferID);
VAStatus vaAcquireBufferHandle(VADisplay, VABufferID, VABufferInfo *);
VAStatus vaReleaseBufferHandle(VADisplay, VABufferID);
}

namespace woc {

namespace {

const unsigned kYuv420 = 1;                  /* VA_RT_FORMAT_YUV420 */
const uint32_t kNv12 = 0x3231564e;
const uint32_t kDrmPrime = 0x20000000;       /* VA_SURFACE_ATTRIB_MEM_TYPE_DRM_PRIME */
const VAImageID kNone = 0xffffffff;

class Surfaces : public VaPictures {
public:
    ~Surfaces() override
    {
        for (const VAImage &i : images_)
            vaDestroyImage(va_, i.image_id);
        if (!ids_.empty())
            vaDestroySurfaces(va_, ids_.data(), (int)ids_.size());
    }
    bool open(VADisplay va, uint32_t w, uint32_t h, std::string *why);
    void *handle(unsigned k) override { return &ids_[k]; }
    bool luma(unsigned k, uint32_t step, std::vector<uint8_t> *out) override
    {
        const VAImage &i = images_[k];
        void *m = nullptr;
        if (vaMapBuffer(va_, i.buf, &m) != 0 || !m)
            return false;
        const uint8_t *y = static_cast<const uint8_t *>(m) + i.offsets[0];
        out->clear();
        for (uint32_t r = 0; r < set_->h; r += step)
            for (uint32_t c = 0; c < set_->w; c += step)
                out->push_back(y[(size_t)r * i.pitches[0] + c]);
        vaUnmapBuffer(va_, i.buf);
        return true;
    }

private:
    VADisplay va_ = nullptr;
    std::vector<VASurfaceID> ids_;
    std::vector<VAImage> images_;
};

bool Surfaces::open(VADisplay va, uint32_t w, uint32_t h, std::string *why)
{
    /* A link without a version takes the call of libva 0.32, whose arguments
     * are others. */
    typedef VAStatus (*Create)(VADisplay, unsigned, unsigned, unsigned, VASurfaceID *, unsigned, void *, unsigned);
    const Create create = reinterpret_cast<Create>(dlvsym(RTLD_DEFAULT, "vaCreateSurfaces", "VA_API_0.33.0"));
    auto fail = [&](const char *call, VAStatus s) {
        *why = std::string(call) + ": " + std::to_string(s);
        return false;
    };
    if (!create)
        return fail("no vaCreateSurfaces of libva 0.33", 0);
    va_ = va;
    std::vector<VASurfaceID> ids(kCount, 0);
    VAStatus s = create(va, kYuv420, (w + 15) & ~15u, (h + 15) & ~15u, ids.data(), kCount, nullptr, 0);
    if (s)
        return fail("vaCreateSurfaces", s);
    ids_ = ids;
    auto set = std::make_shared<cr::PictureSet>();
    set->w = w;
    set->h = h;
    for (VASurfaceID id : ids_) {
        VAImage i;
        memset(&i, 0, sizeof i);
        i.image_id = kNone;
        if ((s = vaDeriveImage(va, id, &i)))
            return fail("vaDeriveImage", s);
        images_.push_back(i);
        if (i.format.fourcc != kNv12 || i.pitches[0] != i.pitches[1] ||
            (images_.size() > 1 && (i.pitches[0] != set->pitch || i.offsets[0] != set->y_at || i.offsets[1] != set->uv_at)))
            return fail("its surfaces are not NV12 laid out alike", 0);
        set->pitch = i.pitches[0];
        set->y_at = i.offsets[0];
        set->uv_at = i.offsets[1];
        VABufferInfo b;
        memset(&b, 0, sizeof b);
        b.mem_type = kDrmPrime;
        if ((s = vaAcquireBufferHandle(va, i.buf, &b)))
            return fail("vaAcquireBufferHandle", s);
        /* The driver's own goes with the handle; while that is held the
         * buffer cannot be mapped (luma). */
        const int fd = fcntl((int)b.handle, F_DUPFD_CLOEXEC, 0);
        vaReleaseBufferHandle(va, i.buf);
        if (fd < 0)
            return fail("a surface's descriptor", 0);
        set->fds.push_back(fd);
    }
    set_ = set;
    return true;
}

}  // namespace

std::shared_ptr<VaPictures> VaPictures::make(void *va, uint32_t w, uint32_t h, std::string *why)
{
    const std::shared_ptr<Surfaces> s = std::make_shared<Surfaces>();
    return s->open(va, w, h, why) ? s : nullptr;
}

}  // namespace woc
