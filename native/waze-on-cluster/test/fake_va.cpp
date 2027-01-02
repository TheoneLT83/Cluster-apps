// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "fake_va.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>

#include <algorithm>
#include <map>

#include "gem_memory.h"
#include "va_api.h"

namespace fake_va {

std::vector<std::string> calls, refs;
bool keep_refs = false, refuse_context = false, refuse_surfaces = false, refuse_shared = false, blind = false, patterned = false;
Fault scale_fault, decode_fault;
uint8_t damaged = 0;

int count(const std::string &s) { return (int)std::count(calls.begin(), calls.end(), s); }
int count_prefix(const std::string &s)
{
    return (int)std::count_if(calls.begin(), calls.end(), [&](const std::string &c) { return c.compare(0, s.size(), s) == 0; });
}

namespace {

struct Picture {
    uint32_t w = 0, h = 0, pitch = 0, uv_at = 0;
    int fd = -1;
    uint8_t *px = nullptr;
    size_t bytes = 0;
    bool linear = false, bad = false;
    int poc = 0;
};
struct Buffer {
    int type = 0;
    size_t size = 0, n = 0;
    std::vector<uint8_t> data;
};
std::map<VASurfaceID, Picture> surfaces;
std::map<VABufferID, Buffer> buffers;
std::map<VAImageID, VASurfaceID> images;
unsigned next_id = 1;
VASurfaceID target = kVaNone;

bool due(Fault *f)
{
    if (f->times <= 0)
        return false;
    if (f->after > 0) {
        f->after--;
        return false;
    }
    f->times--;
    return true;
}

std::string size(uint32_t w, uint32_t h) { return std::to_string(w) + "x" + std::to_string(h); }

[[noreturn]] void misuse(const char *what)
{
    fprintf(stderr, "fake_va: %s\n", what);
    abort();
}

Picture &surface(VASurfaceID id)
{
    const auto s = surfaces.find(id);
    if (s == surfaces.end())
        misuse("no such surface");
    return s->second;
}

/* The byte a slice's data starts with, past its header. */
uint8_t content(const VASliceParameterBufferH264 &s, const std::vector<uint8_t> &data)
{
    std::vector<uint8_t> raw;
    int zeros = 0;
    for (size_t i = s.slice_data_offset; i < (size_t)s.slice_data_offset + s.slice_data_size; i++) {
        if (i >= data.size())
            misuse("a slice past its data");
        if (zeros >= 2 && data[i] == 3) {
            zeros = 0;
            continue;
        }
        zeros = data[i] ? 0 : zeros + 1;
        raw.push_back(data[i]);
    }
    const size_t at = (s.slice_data_bit_offset + 7u) / 8;
    return at < raw.size() ? raw[at] : 0;
}

std::string list(const VAPictureH264 *r, int n)
{
    std::string s;
    for (int i = 0; i < n; i++)
        s += r[i].flags & kVaPictureInvalid ? std::string(" x") : " " + std::to_string(surface(r[i].picture_id).poc);
    return s;
}

VAStatus decode(const std::vector<const Buffer *> &in)
{
    const VAPictureParameterBufferH264 *pic = nullptr;
    const Buffer *slices = nullptr, *data = nullptr;
    for (const Buffer *b : in) {
        if (b->type == kVaPictureBuffer)
            pic = reinterpret_cast<const VAPictureParameterBufferH264 *>(b->data.data());
        if (b->type == kVaSliceBuffer)
            slices = b;
        if (b->type == kVaSliceDataBuffer)
            data = b;
    }
    if (!pic || !slices || !slices->n || !data)
        misuse("a decode without its buffers");
    const auto *s = reinterpret_cast<const VASliceParameterBufferH264 *>(slices->data.data());
    Picture &to = surface(target);
    if (to.w != (pic->picture_width_in_mbs_minus1 + 1) * 16u || to.h != (pic->picture_height_in_mbs_minus1 + 1) * 16u)
        misuse("a decode into a surface of another size");
    for (const VAPictureH264 &r : pic->ReferenceFrames)
        if (!(r.flags & kVaPictureInvalid) && r.picture_id == target)
            calls.push_back("overwritten");
    to.poc = std::min(pic->CurrPic.TopFieldOrderCnt, pic->CurrPic.BottomFieldOrderCnt);
    if (keep_refs) {
        refs.push_back("pic " + std::to_string(to.poc) + " " + std::to_string(pic->frame_num));
        for (size_t i = 0; i < slices->n; i++) {
            std::string l = std::to_string(s[i].first_mb_in_slice) + " " + "PBI"[s[i].slice_type];
            if (s[i].slice_type != 2)
                l += " L0" + list(s[i].RefPicList[0], s[i].num_ref_idx_l0_active_minus1 + 1);
            if (s[i].slice_type == 1)
                l += " L1" + list(s[i].RefPicList[1], s[i].num_ref_idx_l1_active_minus1 + 1);
            refs.push_back(l);
        }
    }
    const uint8_t c = content(s[0], data->data);
    calls.push_back("decode " + std::to_string(c));
    if (due(&decode_fault))
        return 1;
    to.bad = damaged && c == damaged;
    for (uint32_t r = 0; r < to.h; r++)
        memset(to.px + (size_t)r * to.pitch, c, to.w);
    for (uint32_t r = 0; r < to.h / 2; r++) {
        memset(to.px + to.uv_at + (size_t)r * to.pitch, c, to.w);
        if (patterned && c != 127)
            memset(to.px + (size_t)r * to.pitch, 200, to.w / 2);
    }
    return 0;
}

VAStatus scale(const std::vector<const Buffer *> &in)
{
    if (in.size() != 2 || in[0]->type != kVaProcBuffer || in[1]->type != kVaProcBuffer)
        misuse("a scaler run without its two layers");
    const auto &p = *reinterpret_cast<const VAProcPipelineParameterBuffer *>(in[1]->data.data());
    const Picture &from = surface(p.surface);
    Picture &to = surface(target);
    const VARectangle a = *p.surface_region, o = *p.output_region;
    if ((uint32_t)a.x + a.width > from.w || (uint32_t)a.y + a.height > from.h || o.x || o.y || o.width > to.w ||
        o.height > to.h)
        misuse("a scaler rect outside its surface");
    if (to.linear && (a.width != o.width || a.height != o.height))
        misuse("scaling into linear memory");
    calls.push_back(to.linear ? "copy " + size(o.width, o.height)
                              : "scale " + std::to_string(a.x) + "," + std::to_string(a.y) + "," + std::to_string(a.width) + "," +
                                    std::to_string(a.height) + " " + size(o.width, o.height));
    if (due(&scale_fault))
        return 1;
    to.bad = false;
    for (uint32_t y = 0; y < o.height; y++) {
        const uint8_t *s = from.px + (size_t)(a.y + y * a.height / o.height) * from.pitch + a.x;
        uint8_t *d = to.px + (size_t)y * to.pitch;
        for (uint32_t x = 0; x < o.width; x++)
            d[x] = s[x * a.width / o.width];
    }
    for (uint32_t y = 0; y < o.height / 2u; y++) {
        const uint8_t *s = from.px + from.uv_at + (size_t)(a.y / 2 + y * a.height / o.height) * from.pitch + a.x / 2 * 2;
        uint8_t *d = to.px + to.uv_at + (size_t)y * to.pitch;
        for (uint32_t x = 0; x < o.width / 2u; x++) {
            d[2 * x] = s[x * a.width / o.width * 2];
            d[2 * x + 1] = s[x * a.width / o.width * 2 + 1];
        }
    }
    return 0;
}

VAStatus create_surfaces(VADisplay, unsigned, unsigned w, unsigned h, VASurfaceID *ids, unsigned n, VASurfaceAttrib *a,
                         unsigned attribs)
{
    if (refuse_surfaces)
        return 2;
    const VASurfaceAttribExternalBuffers *m = nullptr;
    for (unsigned i = 0; i < attribs; i++)
        if (a[i].type == kVaSurfaceExternal)
            m = static_cast<const VASurfaceAttribExternalBuffers *>(a[i].value.p);
    for (unsigned i = 0; i < n; i++) {
        Picture p;
        p.w = w;
        p.h = h;
        p.linear = m != nullptr;
        p.pitch = m ? m->pitches[0] : w + 32;
        p.uv_at = m ? m->offsets[1] : p.pitch * h;
        p.bytes = p.uv_at + (size_t)p.pitch * h / 2;
        p.fd = m ? dup((int)m->buffers[0]) : memfd_create("surface", MFD_CLOEXEC);
        if (!m && ftruncate(p.fd, (off_t)p.bytes) != 0)
            misuse("no memory");
        p.px = static_cast<uint8_t *>(mmap(nullptr, p.bytes, PROT_READ | PROT_WRITE, MAP_SHARED, p.fd, 0));
        ids[i] = next_id++;
        surfaces[ids[i]] = p;
    }
    calls.push_back("surfaces " + std::to_string(n) + " " + size(w, h) + (m ? " linear" : ""));
    return 0;
}

unsigned frame_num;

}  // namespace

Writer &Writer::u(int n, uint32_t v)
{
    while (n-- > 0) {
        if (bits_ % 8 == 0)
            bytes_ += '\0';
        if (v >> n & 1)
            bytes_.back() = (char)(bytes_.back() | 0x80 >> bits_ % 8);
        bits_++;
    }
    return *this;
}

Writer &Writer::ue(uint32_t v)
{
    int n = 0;
    while ((v + 1) >> (n + 1))
        n++;
    return u(n, 0).u(n + 1, v + 1);
}

Writer &Writer::se(int32_t v) { return ue(v > 0 ? 2 * (uint32_t)v - 1 : 2 * (uint32_t)-v); }

static std::string escaped(uint8_t header, const std::string &bytes)
{
    std::string s("\0\0\0\1", 4);
    s += (char)header;
    int zeros = 0;
    for (const char c : bytes) {
        if (zeros >= 2 && (uint8_t)c <= 3) {
            s += '\3';
            zeros = 0;
        }
        zeros = c ? 0 : zeros + 1;
        s += c;
    }
    return s;
}

std::string Writer::nal(uint8_t header)
{
    u(1, 1);
    return escaped(header, bytes_);
}

std::string Writer::slice(uint8_t header, uint8_t content)
{
    while (bits_ % 8)
        u(1, 1);
    return escaped(header, bytes_ + (char)content + '\x80');
}

std::string parameter_sets(const char *text, unsigned refs, unsigned poc_type)
{
    unsigned w = 0, h = 0;
    sscanf(text, "%ux%u", &w, &h);
    const unsigned mw = (w + 15) / 16, mh = (h + 15) / 16;
    Writer sps, pps;
    sps.u(8, 77).u(8, 0).u(8, 42).ue(0).ue(0).ue(poc_type);   /* Main, level 4.2; frame_num of 4 bits */
    if (poc_type == 0)
        sps.ue(4);   /* pic_order_cnt_lsb of 8 bits */
    sps.ue(refs).u(1, 0).ue(mw - 1).ue(mh - 1).u(1, 1).u(1, 1);
    const unsigned cut_w = (mw * 16 - w) / 2, cut_h = (mh * 16 - h) / 2;
    sps.u(1, cut_w || cut_h);
    if (cut_w || cut_h)
        sps.ue(0).ue(cut_w).ue(0).ue(cut_h);
    sps.u(1, 0);
    pps.ue(0).ue(0).u(1, 1).u(1, 0).ue(0).ue(refs - 1).ue(0).u(1, 0).u(2, 0).se(0).se(0).se(0).u(3, 0);
    return sps.nal(0x67) + pps.nal(0x68);
}

std::string access_unit(const char *sps, bool idr, uint8_t content)
{
    frame_num = idr ? 0 : (frame_num + 1) % 16;
    Writer s;
    s.ue(0).ue(idr ? 7 : 5).ue(0).u(4, frame_num);
    if (idr)
        s.ue(0);
    else
        s.u(2, 0);   /* the default number of references, in their own order */
    s.u(idr ? 2 : 1, 0);
    if (!idr)
        s.ue(0);
    s.se(0);
    return (sps ? parameter_sets(sps) : std::string()) + s.slice(idr ? 0x65 : 0x41, content);
}

int tiled()
{
    return (int)std::count_if(surfaces.begin(), surfaces.end(),
                              [](const std::pair<const VASurfaceID, Picture> &s) { return !s.second.linear; });
}

void lose_frame() { frame_num = (frame_num + 1) % 16; }

}  // namespace fake_va

using namespace fake_va;

namespace woc {

std::unique_ptr<GemMemory> GemMemory::make(const char *, size_t size, std::string *)
{
    std::unique_ptr<GemMemory> m(new GemMemory);
    m->size_ = size;
    m->dma_buf_ = memfd_create("gem", MFD_CLOEXEC);
    if (ftruncate(m->dma_buf_, (off_t)size) != 0)
        misuse("no memory");
    m->data_ = static_cast<uint8_t *>(mmap(nullptr, size, PROT_READ, MAP_SHARED, m->dma_buf_, 0));
    return m;
}

GemMemory::~GemMemory()
{
    munmap(data_, size_);
    close(dma_buf_);
}

}  // namespace woc

extern "C" {

void *dlvsym(void *, const char *, const char *) noexcept { return reinterpret_cast<void *>(&create_surfaces); }

VADisplay vaGetDisplayDRM(int) { return &next_id; }
VAStatus vaInitialize(VADisplay, int *, int *) { return 0; }
VAStatus vaTerminate(VADisplay) { return 0; }
const char *vaErrorStr(VAStatus) { return "fake"; }
VAStatus vaCreateConfig(VADisplay, int, int entry, VAConfigAttrib *, int, VAConfigID *id)
{
    *id = (unsigned)entry;
    return 0;
}
VAStatus vaDestroyConfig(VADisplay, VAConfigID) { return 0; }
VAStatus vaCreateContext(VADisplay, VAConfigID config, int w, int h, int, VASurfaceID *, int, VAContextID *id)
{
    *id = config;
    if (config != kVaVld)
        return 0;
    calls.push_back("context " + size((uint32_t)w, (uint32_t)h));
    return refuse_context;
}
VAStatus vaDestroyContext(VADisplay, VAContextID) { return 0; }

VAStatus vaDestroySurfaces(VADisplay, VASurfaceID *ids, int n)
{
    for (int i = 0; i < n; i++) {
        const Picture p = surface(ids[i]);
        munmap(p.px, p.bytes);
        close(p.fd);
        surfaces.erase(ids[i]);
    }
    return 0;
}

VAStatus vaCreateBuffer(VADisplay, VAContextID, int type, unsigned bytes, unsigned n, void *data, VABufferID *id)
{
    Buffer b;
    b.type = type;
    b.size = bytes;
    b.n = n;
    b.data.assign(static_cast<uint8_t *>(data), static_cast<uint8_t *>(data) + (size_t)bytes * n);
    *id = next_id++;
    buffers[*id] = b;
    return 0;
}
VAStatus vaDestroyBuffer(VADisplay, VABufferID id)
{
    if (!buffers.erase(id))
        misuse("no such buffer");
    return 0;
}

VAStatus vaBeginPicture(VADisplay, VAContextID, VASurfaceID id)
{
    surface(id);
    target = id;
    return 0;
}
VAStatus vaRenderPicture(VADisplay, VAContextID context, VABufferID *ids, int n)
{
    std::vector<const Buffer *> in;
    for (int i = 0; i < n; i++)
        in.push_back(&buffers.at(ids[i]));
    return context == kVaVld ? decode(in) : scale(in);
}
VAStatus vaEndPicture(VADisplay, VAContextID) { return 0; }
VAStatus vaSyncSurface(VADisplay, VASurfaceID id) { return surface(id).bad ? kVaDecodingError : 0; }

VAStatus vaDeriveImage(VADisplay, VASurfaceID id, VAImage *i)
{
    const Picture &p = surface(id);
    memset(i, 0, sizeof *i);
    i->image_id = i->buf = next_id++;
    images[i->buf] = id;
    i->format.fourcc = kVaNv12;
    i->width = (uint16_t)p.w;
    i->height = (uint16_t)p.h;
    i->num_planes = 2;
    i->pitches[0] = i->pitches[1] = p.pitch;
    i->offsets[1] = p.uv_at;
    return 0;
}
VAStatus vaDestroyImage(VADisplay, VAImageID id)
{
    images.erase(id);
    return 0;
}
VAStatus vaMapBuffer(VADisplay, VABufferID id, void **p)
{
    *p = surface(images.at(id)).px;
    return blind;
}
VAStatus vaUnmapBuffer(VADisplay, VABufferID) { return 0; }
VAStatus vaAcquireBufferHandle(VADisplay, VABufferID id, VABufferInfo *b)
{
    b->handle = (uintptr_t)surface(images.at(id)).fd;
    return refuse_shared;
}
VAStatus vaReleaseBufferHandle(VADisplay, VABufferID) { return 0; }

}  // extern "C"
