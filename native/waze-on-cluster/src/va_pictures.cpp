// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "va_pictures.h"

#include "va_video.h"

#include <fcntl.h>
#include <string.h>

#include <atomic>

namespace woc {

namespace {

struct Held : Surface {
    std::shared_ptr<cr::Picture> picture;
    std::shared_ptr<VaPictures> all;
};

}  // namespace

VaPictures::~VaPictures()
{
    for (const VAImage &i : images_)
        vaDestroyImage(va_, i.image_id);
    if (!ids_.empty())
        vaDestroySurfaces(va_, ids_.data(), (int)ids_.size());
}

bool VaPictures::open(uint32_t w, uint32_t h, std::string *why)
{
    auto fail = [&](const char *call, VAStatus s) {
        *why = std::string(call) + (s ? std::string(": ") + vaErrorStr(s) + " (" + std::to_string(s) + ")" : std::string());
        return false;
    };
    std::vector<VASurfaceID> ids(kCount, 0);
    if (!create_surfaces(va_, sw_, sh_, ids.data(), kCount, why))
        return false;
    ids_ = ids;
    auto set = std::make_shared<cr::PictureSet>();
    set->w = w;
    set->h = h;
    for (VASurfaceID id : ids_) {
        VAStatus s;
        VAImage i;
        memset(&i, 0, sizeof i);
        i.image_id = kVaNone;
        if ((s = vaDeriveImage(va_, id, &i)))
            return fail("vaDeriveImage", s);
        images_.push_back(i);
        if (i.format.fourcc != kVaNv12 || i.pitches[0] != i.pitches[1] ||
            (images_.size() > 1 && (i.pitches[0] != set->pitch || i.offsets[0] != set->y_at || i.offsets[1] != set->uv_at)))
            return fail("its surfaces are not NV12 laid out alike", 0);
        set->pitch = i.pitches[0];
        set->y_at = i.offsets[0];
        set->uv_at = i.offsets[1];
        VABufferInfo b;
        memset(&b, 0, sizeof b);
        b.mem_type = kVaDrmPrime;
        if ((s = vaAcquireBufferHandle(va_, i.buf, &b)))
            return fail("vaAcquireBufferHandle", s);
        /* The driver's own goes with the handle; while that is held the
         * buffer cannot be mapped (luma). */
        const int fd = fcntl((int)b.handle, F_DUPFD_CLOEXEC, 0);
        vaReleaseBufferHandle(va_, i.buf);
        if (fd < 0)
            return fail("a surface's descriptor", 0);
        set->fds.push_back(fd);
    }
    set_ = set;
    for (unsigned k = 0; k < kCount; k++) {
        pics_.push_back(std::make_shared<cr::Picture>());
        pics_.back()->set = set_;
        pics_.back()->index = k;
    }
    return true;
}

std::shared_ptr<VaPictures> VaPictures::make(VADisplay va, uint32_t w, uint32_t h, uint32_t sw, uint32_t sh, std::string *why)
{
    const std::shared_ptr<VaPictures> p(new VaPictures);
    p->va_ = va;
    p->sw_ = sw;
    p->sh_ = sh;
    return p->open(w, h, why) ? p : nullptr;
}

std::shared_ptr<cr::Picture> VaPictures::next()
{
    for (const auto &p : pics_)
        if (p.use_count() == 1) {
            /* What its last holder did to it was before it let go. */
            std::atomic_thread_fence(std::memory_order_acquire);
            return p;
        }
    return nullptr;
}

std::shared_ptr<Surface> VaPictures::surface(const std::shared_ptr<cr::Picture> &p)
{
    const auto s = std::make_shared<Held>();
    s->id = ids_[p->index];
    s->picture = p;
    s->all = shared_from_this();
    return s;
}

bool VaPictures::held_by_surface(const Surface &s) const
{
    const Held *h = dynamic_cast<const Held *>(&s);
    return h && h->all.get() == this && h->picture.use_count() == 2;   /* pics_' own and h's */
}

bool VaPictures::luma(unsigned k, uint32_t step, std::vector<uint8_t> *out)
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

}  // namespace woc
