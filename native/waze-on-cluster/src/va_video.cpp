// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "va_video.h"

#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <unistd.h>

namespace woc {

namespace {

bool failed(const char *call, VAStatus s, std::string *why)
{
    if (s)
        *why = std::string(call) + ": " + vaErrorStr(s) + " (" + std::to_string(s) + ")";
    return s != 0;
}

struct Owned : Surface {
    VADisplay va = nullptr;
    ~Owned() override
    {
        if (id != kVaNone)
            vaDestroySurfaces(va, &id, 1);
    }
};

struct Linear : CpuSurface {
    VADisplay va = nullptr;
    std::unique_ptr<GemMemory> memory;
    ~Linear() override
    {
        if (id != kVaNone)
            vaDestroySurfaces(va, &id, 1);
    }
};

}  // namespace

bool create_surfaces(VADisplay va, uint32_t w, uint32_t h, VASurfaceID *ids, unsigned n, std::string *why,
                     VASurfaceAttribExternalBuffers *memory)
{
    /* A link without a version takes the call of libva 0.32, whose arguments
     * are others. */
    typedef VAStatus (*Create)(VADisplay, unsigned, unsigned, unsigned, VASurfaceID *, unsigned, VASurfaceAttrib *, unsigned);
    static const Create create = reinterpret_cast<Create>(dlvsym(RTLD_DEFAULT, "vaCreateSurfaces", "VA_API_0.33.0"));
    if (!create) {
        *why = "no vaCreateSurfaces of libva 0.33";
        return false;
    }
    VASurfaceAttrib a[3];
    memset(a, 0, sizeof a);
    a[0].type = kVaSurfacePixelFormat;
    a[0].value.i = (int)kVaNv12;
    a[1].type = kVaSurfaceMemoryType;
    a[1].value.i = (int)kVaDrmPrime;
    a[2].type = kVaSurfaceExternal;
    a[2].value.p = memory;
    for (VASurfaceAttrib &at : a) {
        at.flags = kVaSurfaceSettable;
        at.value_type = at.type == kVaSurfaceExternal ? kVaPointer : kVaInteger;
    }
    return !failed("vaCreateSurfaces", create(va, kVaYuv420, w, h, ids, n, a, memory ? 3 : 1), why);
}

VaVideo::~VaVideo()
{
    for (const VAContextID c : {decode_, scale_, copy_})
        if (c != kVaNone)
            vaDestroyContext(va_, c);
    for (const VAConfigID c : {decode_config_, scale_config_})
        if (c != kVaNone)
            vaDestroyConfig(va_, c);
    if (va_)
        vaTerminate(va_);
    if (fd_ >= 0)
        ::close(fd_);
}

bool VaVideo::open(const char *dev, std::string *why)
{
    dev_ = dev;
    fd_ = ::open(dev, O_RDWR | O_CLOEXEC);
    if (fd_ < 0) {
        *why = std::string("open ") + dev + ": " + strerror(errno);
        return false;
    }
    va_ = vaGetDisplayDRM(fd_);
    if (!va_) {
        *why = "vaGetDisplayDRM failed";
        return false;
    }
    int major = 0, minor = 0;
    VAConfigAttrib a[] = {{kVaAttribRtFormat, kVaYuv420}, {kVaAttribSliceMode, kVaSliceModeNormal}};
    /* High for every stream: what Baseline (without slice groups) and Main
     * have is part of it. The scaler's contexts have no use for a size. */
    return !failed("vaInitialize", vaInitialize(va_, &major, &minor), why) &&
           !failed("vaCreateConfig for H.264", vaCreateConfig(va_, kVaProfileHigh, kVaVld, a, 2, &decode_config_), why) &&
           !failed("vaCreateConfig for scaling", vaCreateConfig(va_, kVaProfileNone, kVaVideoProc, nullptr, 0, &scale_config_),
                   why) &&
           !failed("vaCreateContext for scaling",
                   vaCreateContext(va_, scale_config_, 352, 288, kVaProgressive, nullptr, 0, &scale_), why);
}

void VaVideo::close()
{
    if (decode_ != kVaNone)
        vaDestroyContext(va_, decode_);
    decode_ = kVaNone;
}

bool VaVideo::set_up(uint32_t w, uint32_t h, std::string *why)
{
    close();
    return !failed("vaCreateContext for H.264",
                   vaCreateContext(va_, decode_config_, (int)w, (int)h, kVaProgressive, nullptr, 0, &decode_), why);
}

std::shared_ptr<Surface> VaVideo::surface(uint32_t w, uint32_t h, std::string *why)
{
    const auto s = std::make_shared<Owned>();
    s->va = va_;
    return create_surfaces(va_, w, h, &s->id, 1, why) ? s : nullptr;
}

std::shared_ptr<CpuSurface> VaVideo::cpu_surface(uint32_t w, uint32_t h, std::string *why)
{
    if (copy_ != kVaNone)
        vaDestroyContext(va_, copy_);
    copy_ = kVaNone;
    if (failed("vaCreateContext for copying",
               vaCreateContext(va_, scale_config_, (int)w, (int)h, kVaProgressive, nullptr, 0, &copy_), why))
        return nullptr;
    const auto s = std::make_shared<Linear>();
    s->va = va_;
    s->w = w;
    s->h = h;
    s->pitch = (w + 63u) & ~63u;
    const size_t luma = s->pitch * h;
    s->memory = GemMemory::make(dev_.c_str(), luma + luma / 2, why);
    if (!s->memory)
        return nullptr;
    s->y = s->memory->data();
    s->uv = s->y + luma;
    uintptr_t handle = (uintptr_t)s->memory->dma_buf();
    VASurfaceAttribExternalBuffers m;
    memset(&m, 0, sizeof m);
    m.pixel_format = kVaNv12;
    m.width = w;
    m.height = h;
    m.data_size = (uint32_t)(luma + luma / 2);
    m.num_planes = 2;
    m.pitches[0] = m.pitches[1] = (uint32_t)s->pitch;
    m.offsets[1] = (uint32_t)luma;
    m.buffers = &handle;
    m.num_buffers = 1;
    return create_surfaces(va_, w, h, &s->id, 1, why, &m) ? s : nullptr;
}

/* Hands the buffers to the driver for the target, and lets go of them. */
bool VaVideo::run(VAContextID context, VASurfaceID target, VABufferID *buffers, int n, std::string *why)
{
    bool ok = !failed("vaBeginPicture", vaBeginPicture(va_, context, target), why);
    if (ok) {
        ok = !failed("vaRenderPicture", vaRenderPicture(va_, context, buffers, n), why);
        std::string end;   /* ended even so: the next picture could not begin */
        if (failed("vaEndPicture", vaEndPicture(va_, context), &end) && ok) {
            *why = end;
            ok = false;
        }
    }
    for (int i = 0; i < n; i++)
        vaDestroyBuffer(va_, buffers[i]);
    return ok;
}

bool VaVideo::decode(const Surface &to, const VAPictureParameterBufferH264 &pic, const VAIQMatrixBufferH264 &lists,
                     const std::vector<VASliceParameterBufferH264> &slices, const uint8_t *data, size_t size, std::string *why)
{
    const struct {
        int type;
        size_t size, n;
        const void *data;
    } parts[] = {{kVaIqBuffer, sizeof lists, 1, &lists},
                 {kVaPictureBuffer, sizeof pic, 1, &pic},
                 {kVaSliceBuffer, sizeof slices[0], slices.size(), slices.data()},
                 {kVaSliceDataBuffer, size, 1, data}};
    VABufferID ids[4];
    int n = 0;
    for (const auto &p : parts) {
        if (failed("vaCreateBuffer", vaCreateBuffer(va_, decode_, p.type, (unsigned)p.size, (unsigned)p.n,
                                                    const_cast<void *>(p.data), &ids[n]), why)) {
            while (n > 0)
                vaDestroyBuffer(va_, ids[--n]);
            return false;
        }
        n++;
    }
    return run(decode_, to.id, ids, n, why);
}

bool VaVideo::scale(const Surface &from, const VARectangle &part, const Surface &to, uint32_t w, uint32_t h, std::string *why)
{
    return scale(scale_, from, part, to, w, h, why);
}

bool VaVideo::copy(const Surface &from, const CpuSurface &to, std::string *why)
{
    const VARectangle all = {0, 0, (uint16_t)to.w, (uint16_t)to.h};
    return scale(copy_, from, all, to, to.w, to.h, why);
}

bool VaVideo::scale(VAContextID context, const Surface &from, const VARectangle &part, const Surface &to, uint32_t w,
                    uint32_t h, std::string *why)
{
    const VARectangle out = {0, 0, (uint16_t)w, (uint16_t)h};
    VAProcPipelineParameterBuffer p[2];
    memset(p, 0, sizeof p);
    p[0].surface = to.id;
    p[0].surface_region = p[0].output_region = &out;
    p[1].surface = from.id;
    p[1].surface_region = &part;
    p[1].output_region = &out;
    p[1].surface_color_standard = p[1].output_color_standard = kVaBt601;
    p[1].output_background_color = 0xff000000;
    VABufferID ids[2];
    for (int i = 0; i < 2; i++)
        if (failed("vaCreateBuffer", vaCreateBuffer(va_, context, kVaProcBuffer, sizeof p[i], 1, &p[i], &ids[i]), why)) {
            if (i)
                vaDestroyBuffer(va_, ids[0]);
            return false;
        }
    return run(context, to.id, ids, 2, why);
}

bool VaVideo::wait(const Surface &s, bool *damaged, std::string *why)
{
    const VAStatus v = vaSyncSurface(va_, s.id);
    *damaged = v == kVaDecodingError;
    return *damaged || !failed("vaSyncSurface", v, why);
}

}  // namespace woc
