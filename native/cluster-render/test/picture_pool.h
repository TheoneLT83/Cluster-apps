/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* Pictures as a client makes them in the GPU's memory (PROTOCOL.md
 * "Pictures"), here files in memory, which gpu_tiles.cpp takes for them on a
 * display of no device. Linux only. */
#ifndef CRS_TEST_PICTURE_POOL_H
#define CRS_TEST_PICTURE_POOL_H

#include <fcntl.h>
#include <sys/mman.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

#include "cluster_render/client.h"

struct PicturePool {
    std::shared_ptr<cr::PictureSet> set = std::make_shared<cr::PictureSet>();
    std::vector<std::shared_ptr<cr::Picture>> pics;
    std::vector<uint8_t *> px;
    size_t bytes;
    PicturePool(uint32_t w, uint32_t h, unsigned n)
    {
        set->w = w;
        set->h = h;
        set->pitch = w + 64;
        set->y_at = 128;
        set->uv_at = 128 + set->pitch * (h + 16);
        bytes = set->uv_at + (size_t)set->pitch * h / 2;
        for (unsigned k = 0; k < n; k++) {
            const int fd = memfd_create("picture", MFD_CLOEXEC);
            if (ftruncate(fd, (off_t)bytes) != 0)
                std::printf("no memory for a picture\n");
            px.push_back(static_cast<uint8_t *>(mmap(nullptr, bytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0)));
            set->fds.push_back(fd);
            pics.push_back(std::make_shared<cr::Picture>());
            pics[k]->index = k;
            pics[k]->set = set;
        }
    }
    ~PicturePool()
    {
        for (uint8_t *p : px)
            munmap(p, bytes);
    }
    /* One nobody holds, with the atlas in it; null: none is free. */
    std::shared_ptr<cr::Picture> next(const std::vector<uint8_t> &atlas)
    {
        const uint32_t w = set->w, h = set->h;
        for (size_t k = 0; k < pics.size(); k++) {
            if (pics[k].use_count() > 1)
                continue;
            for (uint32_t y = 0; y < h; y++)
                std::memcpy(px[k] + set->y_at + (size_t)y * set->pitch, &atlas[(size_t)y * w], w);
            for (uint32_t y = 0; y < h / 2; y++)
                for (uint32_t x = 0; x < w / 2; x++)
                    for (int c = 0; c < 2; c++)
                        px[k][set->uv_at + (size_t)y * set->pitch + 2 * x + c] = atlas[(size_t)(h + y) * w + c * (w / 2) + x];
            return pics[k];
        }
        return nullptr;
    }
    size_t free() const
    {
        size_t n = 0;
        for (const auto &p : pics)
            n += p.use_count() == 1;
        return n;
    }
};

#endif
