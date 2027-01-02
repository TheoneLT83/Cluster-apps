// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "gem_memory.h"

#include <drm/drm.h>
#include <drm/i915_drm.h>
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <unistd.h>

namespace woc {

std::unique_ptr<GemMemory> GemMemory::make(const char *dev, size_t size, std::string *why)
{
    std::unique_ptr<GemMemory> m(new GemMemory);
    /* An open file of its own: the video driver closes the handle it gets
     * for the dma-buf, which in its file would be this one. The mapping and
     * the dma-buf keep the buffer once the file is closed. */
    const int fd = open(dev, O_RDWR | O_CLOEXEC);
    auto fail = [&](const char *call) -> std::unique_ptr<GemMemory> {
        *why = std::string(call) + ": " + strerror(errno);
        if (fd >= 0)
            close(fd);
        return nullptr;
    };
    if (fd < 0)
        return fail(dev);
    drm_i915_gem_create create;
    memset(&create, 0, sizeof create);
    create.size = (size + 4095) & ~(size_t)4095;
    if (ioctl(fd, DRM_IOCTL_I915_GEM_CREATE, &create) != 0)
        return fail("DRM_IOCTL_I915_GEM_CREATE");
    drm_i915_gem_caching caching;
    memset(&caching, 0, sizeof caching);
    caching.handle = create.handle;
    caching.caching = I915_CACHING_CACHED;
    if (ioctl(fd, DRM_IOCTL_I915_GEM_SET_CACHING, &caching) != 0)
        return fail("DRM_IOCTL_I915_GEM_SET_CACHING");
    drm_i915_gem_mmap map;
    memset(&map, 0, sizeof map);
    map.handle = create.handle;
    map.size = create.size;
    if (ioctl(fd, DRM_IOCTL_I915_GEM_MMAP, &map) != 0)
        return fail("DRM_IOCTL_I915_GEM_MMAP");
    m->data_ = reinterpret_cast<uint8_t *>(map.addr_ptr);
    m->size_ = create.size;
    drm_prime_handle prime;
    memset(&prime, 0, sizeof prime);
    prime.handle = create.handle;
    prime.flags = DRM_CLOEXEC;
    prime.fd = -1;
    if (ioctl(fd, DRM_IOCTL_PRIME_HANDLE_TO_FD, &prime) != 0)
        return fail("DRM_IOCTL_PRIME_HANDLE_TO_FD");
    m->dma_buf_ = prime.fd;
    close(fd);
    return m;
}

GemMemory::~GemMemory()
{
    if (data_)
        munmap(data_, size_);
    if (dma_buf_ >= 0)
        close(dma_buf_);
}

}  // namespace woc
