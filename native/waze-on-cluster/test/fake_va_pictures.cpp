// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* The video driver's surfaces (va_pictures.h) as files in memory, for the
 * tests on the host (fake_msdk.h). */
#include <sys/mman.h>
#include <unistd.h>

#include "fake_msdk.h"
#include "va_pictures.h"

namespace fake_msdk {
bool refuse_pictures = false, blind = false, refuse_video_out = false;
int picture_sets = 0;
bool patterned = false;
int picture_content(const Plane &p) { return p.px[(size_t)(p.h - 1) * p.pitch + p.w - 1]; }
}  // namespace fake_msdk

namespace woc {

namespace {
struct Files : VaPictures {
    std::vector<fake_msdk::Plane> planes;
    ~Files() override
    {
        for (const auto &p : planes)
            munmap(p.px, p.uv_at + (size_t)p.pitch * p.h / 2);
    }
    void *handle(unsigned k) override { return &planes[k]; }
    bool luma(unsigned k, uint32_t step, std::vector<uint8_t> *out) override
    {
        out->clear();
        for (uint32_t y = 0; y < set_->h; y += step)
            for (uint32_t x = 0; x < set_->w; x += step)
                out->push_back(planes[k].px[(size_t)y * set_->pitch + x]);
        return !fake_msdk::blind;
    }
    void open(uint32_t w, uint32_t h)
    {
        auto set = std::make_shared<cr::PictureSet>();
        set->w = w;
        set->h = h;
        set->pitch = w + 32;
        set->uv_at = set->pitch * h;
        const size_t bytes = set->uv_at + (size_t)set->pitch * h / 2;
        for (unsigned k = 0; k < kCount; k++) {
            const int fd = memfd_create("picture", MFD_CLOEXEC);
            if (ftruncate(fd, (off_t)bytes) != 0)
                _exit(2);
            void *m = mmap(nullptr, bytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
            planes.push_back(fake_msdk::Plane{static_cast<uint8_t *>(m), w, h, set->pitch, set->uv_at});
            set->fds.push_back(fd);
        }
        set_ = set;
    }
};
}  // namespace

std::shared_ptr<VaPictures> VaPictures::make(void *, uint32_t w, uint32_t h, std::string *why)
{
    if (fake_msdk::refuse_pictures) {
        *why = "the test refuses";
        return nullptr;
    }
    fake_msdk::picture_sets++;
    const auto f = std::make_shared<Files>();
    f->open(w, h);
    return f;
}

}  // namespace woc
