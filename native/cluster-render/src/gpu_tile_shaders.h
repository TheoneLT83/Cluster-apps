/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* gpu_tiles.cpp's compute passes: a picture's video tiles (kit/video_tiles.h)
 * coded as crk::TileCoder codes them. Written for the head unit's Gen9 GPU
 * and its compiler (Mesa 19):
 * - an invocation has a whole 8x8 quarter or tile, so the lanes of a thread
 *   share nothing and wait for nothing;
 * - planes are read four bytes a texel;
 * - nothing is indexed by a variable but the buffers, which would become
 *   scratch memory, nor are the long loops' ends constants, which would be
 *   unrolled and run out of registers;
 * - the quarters to code are listed by kind, so a thread's lanes do the same. */
#ifndef CRS_GPU_TILE_SHADERS_H
#define CRS_GPU_TILE_SHADERS_H

namespace crs {

static const char *const kGpuHead = R"(precision highp float; precision highp int; precision highp sampler2D;
layout(binding = 0) uniform sampler2D u_y;       /* the picture: four pixels a texel */
layout(binding = 1) uniform sampler2D u_c;       /* its chroma: two U V pairs a texel */
layout(binding = 2) uniform sampler2D u_was_y;   /* the picture it is compared with */
layout(binding = 3) uniform sampler2D u_was_c;
layout(location = 0) uniform ivec2 u_tiles;
layout(location = 1) uniform float u_price;      /* the middle of the prices tried */
layout(location = 2) uniform int u_limit;        /* bytes */
layout(location = 3) uniform float u_step;       /* octaves from one price tried to the next */
layout(location = 4) uniform int u_parts;        /* 4, and */
layout(location = 5) uniform int u_rows;         /* 8: loops a compiler cannot unroll, which would spill */
layout(location = 6) uniform float u_least;      /* no price below this is tried: what only one would code is not measured */
layout(location = 7) uniform ivec2 u_size;       /* the picture's, in pixels */
layout(location = 8) uniform vec2 u_pair;        /* comparing: levels are rounded to steps of x, y half of one; counting: the two fair prices */
layout(location = 9) uniform float u_threshold;  /* tiles differ past this */
/* a quarter: e0 = error as flat, edge, line1, line2; e1 = line3, split, chroma1, chroma3; m = mean, edge, range */
struct Quarter { vec4 e0; vec4 e1; uvec4 m; };
layout(std430, binding = 0) buffer B0 { Quarter q[]; };
layout(std430, binding = 1) buffer B1 { int bytes[16]; int used; int pick; int pad[2]; int count[12]; };
layout(std430, binding = 2) buffer B2 { uint o[]; };
layout(std430, binding = 3) buffer B3 { uvec2 list[]; };
layout(std430, binding = 4) buffer B4 { uint marks[]; };   /* a bit a tile: coded; then, of a comparison: differs, and differs past the threshold */
bool marked(int t) { return (marks[t >> 5] >> uint(t & 31) & 1u) != 0u; }
const vec3 W = vec3(3.0, 3.258, 2.475);
const vec4 C0 = vec4(4.0, 8.0, 16.0, 24.0), C1 = vec4(32.0, 48.0, 44.0, 60.0);
/* bytes[] has what the tiles take at each price tried, none at the last; then at the two kinds of fair price (tile_upload.h) */
#define STEPS 12
float price_at(int i) { return i == STEPS - 1 ? 1e12 : max(8.0, u_price * exp2(float(i - 5) * u_step)); }
float sum4(vec4 v) { return v.x + v.y + v.z + v.w; }
#ifdef PADDED
/* past the picture its last column and row go on */
vec4 y_of(sampler2D s, ivec2 p) { ivec2 m = ivec2(u_size.x / 4, u_size.y) - 1; vec4 v = texelFetch(s, min(p, m), 0); return p.x > m.x ? v.wwww : v; }
vec4 c_of(sampler2D s, ivec2 p) { ivec2 m = u_size / ivec2(4, 2) - 1; vec4 v = texelFetch(s, min(p, m), 0); return p.x > m.x ? v.zwzw : v; }
#else
#define y_of(s, p) texelFetch(s, p, 0)
#define c_of(s, p) texelFetch(s, p, 0)
#endif
vec4 Y(ivec2 p) { return y_of(u_y, p) * 255.0; }
vec4 UV(ivec2 p) { return c_of(u_c, p) * 255.0; }
/* U and V a pixel in the 4x4 part at column j and chroma row r, four rows, upsampled inside the quarter as the cluster draws them */
void chroma_row(ivec2 ac, int j, int r, out vec4 u, out vec4 v)
{
    vec4 a = UV(ac + ivec2(j, r)), b = UV(ac + ivec2(1, r));
    vec2 next = j == 0 ? b.xy : a.zw;
    u = vec4(a.x, 0.5 * (a.x + a.z), a.z, 0.5 * (a.z + next.x));
    v = vec4(a.y, 0.5 * (a.y + a.w), a.w, 0.5 * (a.w + next.y));
}
/* the two pixel rows of one chroma row */
void upsampled2(ivec2 ac, int j, int r, out vec4 ua, out vec4 ub, out vec4 va, out vec4 vb)
{
    vec4 u0, v0, u1, v1;
    chroma_row(ac, j, r, u1, v1);
    chroma_row(ac, j, max(r - 1, 0), u0, v0);
    ua = u1 * 0.75 + u0 * 0.25; va = v1 * 0.75 + v0 * 0.25;
    chroma_row(ac, j, min(r + 1, 3), u0, v0);
    ub = u1 * 0.75 + u0 * 0.25; vb = v1 * 0.75 + v0 * 0.25;
}
void upsampled(ivec2 ac, int j, int r, out mat4 u, out mat4 v)
{
    vec4 u0, v0, u1, v1, u2, v2, u3, v3;
    chroma_row(ac, j, max(r - 1, 0), u0, v0); chroma_row(ac, j, r, u1, v1); chroma_row(ac, j, r + 1, u2, v2); chroma_row(ac, j, min(r + 2, 3), u3, v3);
    u = mat4(u1 * 0.75 + u0 * 0.25, u1 * 0.75 + u2 * 0.25, u2 * 0.75 + u1 * 0.25, u2 * 0.75 + u3 * 0.25);
    v = mat4(v1 * 0.75 + v0 * 0.25, v1 * 0.75 + v2 * 0.25, v2 * 0.75 + v1 * 0.25, v2 * 0.75 + v3 * 0.25);
}
const vec4 X0 = vec4(-7.0, -5.0, -3.0, -1.0), X1 = vec4(1.0, 3.0, 5.0, 7.0);
/* f over the quarter's eight 4x2 blocks: column j, row pair r */
#define BLOCKS(f) f(0, 0) f(1, 0) f(0, 1) f(1, 1) f(0, 2) f(1, 2) f(0, 3) f(1, 3)
)";

static const char *const kGpuCompare = R"(
/* Which tiles differ from the picture before, at all and past the threshold, levels rounded. */
layout(local_size_x = 8, local_size_y = 2) in;
vec4 level(vec4 v) { return min(floor((floor(v * 255.0 + 0.5) + u_pair.y) / u_pair.x) * u_pair.x, 255.0); }
#define DIFF(f, s, t, p) { vec4 d = abs(level(f(s, p)) - level(f(t, p))); most = max(most, max(max(d.x, d.y), max(d.z, d.w))); }
void main()
{
    ivec2 t = ivec2(gl_GlobalInvocationID.xy);
    if (t.x >= u_tiles.x || t.y >= u_tiles.y) return;
    ivec2 at = t * ivec2(4, 16), ac = t * ivec2(4, 8);
    float most = 0.0;
    for (int y = 0; y < u_rows && most <= u_threshold + 0.5; y++) {
        DIFF(y_of, u_y, u_was_y, at + ivec2(0, 2 * y)) DIFF(y_of, u_y, u_was_y, at + ivec2(1, 2 * y))
        DIFF(y_of, u_y, u_was_y, at + ivec2(2, 2 * y)) DIFF(y_of, u_y, u_was_y, at + ivec2(3, 2 * y))
        DIFF(y_of, u_y, u_was_y, at + ivec2(0, 2 * y + 1)) DIFF(y_of, u_y, u_was_y, at + ivec2(1, 2 * y + 1))
        DIFF(y_of, u_y, u_was_y, at + ivec2(2, 2 * y + 1)) DIFF(y_of, u_y, u_was_y, at + ivec2(3, 2 * y + 1))
        DIFF(c_of, u_c, u_was_c, ac + ivec2(0, y)) DIFF(c_of, u_c, u_was_c, ac + ivec2(1, y))
        DIFF(c_of, u_c, u_was_c, ac + ivec2(2, y)) DIFF(c_of, u_c, u_was_c, ac + ivec2(3, y))
    }
    int i = t.y * u_tiles.x + t.x, words = (u_tiles.x * u_tiles.y + 31) >> 5;
    uint bit = 1u << uint(i & 31);
    i >>= 5;
    if (most > 0.5) { atomicOr(marks[i], bit); atomicOr(marks[words + i], bit); }
    if (most > u_threshold + 0.5) atomicOr(marks[2 * words + i], bit);
}
)";

static const char *const kGpuMeasure = R"(
layout(local_size_x = 8, local_size_y = 2) in;
/* the squared error a line over the weights leaves of a */
float taken(float cov, float ps, float w, float inv) { float c = cov - w * ps * (1.0 / 64.0); return c * c * inv; }
void main()
{
    ivec2 g = ivec2(gl_GlobalInvocationID.xy);
    if (g.x >= u_tiles.x * 2 || g.y >= u_tiles.y * 2 || !marked((g.y >> 1) * u_tiles.x + (g.x >> 1))) return;
    ivec2 at = g * ivec2(2, 8), ac = g * ivec2(2, 4);
    float sum = 0.0, sq = 0.0;
    vec2 cs = vec2(0.0), cq = vec2(0.0), gr = vec2(0.0);
    float lo = 255.0, hi = 0.0, ranges = 0.0;
    for (int p = 0; p < u_parts; p++) {   /* a uniform end: unrolled, every texel would be alive at once */
        int j = p & 1, r = p & 2;
        float below = float(p >> 1), right = float(j), l1 = 255.0, h1 = 0.0;
        ivec2 ay = at + ivec2(j, 2 * r), au = ac + ivec2(j, r);
#define LOOK(n) { vec4 a = Y(ay + ivec2(0, 2 * n)), b = Y(ay + ivec2(0, 2 * n + 1)), c = UV(au + ivec2(0, n)); \
        vec4 l = min(a, b), h = max(a, b); l1 = min(l1, min(min(l.x, l.y), min(l.z, l.w))); h1 = max(h1, max(max(h.x, h.y), max(h.z, h.w))); \
        float sa = sum4(a), sb = sum4(b); sum += sa + sb; sq += dot(a, a) + dot(b, b); \
        cs += c.xy + c.zw; cq += c.xy * c.xy + c.zw * c.zw; \
        gr.x += mix(-(a.x + b.x), a.w + b.w, right); gr.y += n == 0 ? sa * (below - 1.0) : sb * below; }
        LOOK(0) LOOK(1)
        lo = min(lo, l1); hi = max(hi, h1); ranges += (h1 - l1) * (h1 - l1);
    }
    float luma = W.x * max(0.0, sq - sum * sum * (1.0 / 64.0));
    vec2 chroma = W.yz * 4.0 * max(vec2(0.0), cq - cs * cs * (1.0 / 16.0));
    float own = chroma.x + chroma.y, total = luma + own;
    vec4 e0 = vec4(total), e1 = vec4(total);
    vec3 mean = floor(vec3(sum * (1.0 / 64.0), cs * (1.0 / 16.0)) + 0.5);
    float ea = -128.0, eo = 0.0, least = u_least;
    if (total > least * 4.0) {
        float size = abs(gr.x) + abs(gr.y), range = hi - lo;
        if (size > 0.0 && range > 0.0) {
            ea = floor(128.0 * gr.x / size + 0.5);
            float f = clamp((sum * (1.0 / 64.0) - lo) / range, 0.0, 1.0);
            if (gr.y < 0.0 ? ea != -128.0 : ea == 128.0) { ea = -ea; f = 1.0 - f; }
            /* the offset that puts a part f of the quarter past the edge: the area a line cuts off, inverted */
            float b = 128.0 - abs(ea), m = max(abs(ea), b) * 8.0, n = min(abs(ea), b) * 8.0, s = min(f, 1.0 - f);
            float r = s * 2.0 * m < n ? sqrt(2.0 * s * m * n) - 0.5 * (m + n) : (s - 0.5) * m;
            r *= 2.0;
            eo = clamp(floor((f < 0.5 ? r : -r) * 0.125 + 0.5), -127.0, 127.0);
        }
        float eb = 128.0 - abs(ea), ec = (8.0 * eo + 128.0) * (1.0 / 256.0);
        vec4 x0 = ea * (1.0 / 256.0) * X0;
        eb *= 1.0 / 256.0;
        float top = least < 60.0 ? 7.0 : 3.0, inv = top / max(range, 1.0), half_ = lo + range * 0.5;
        vec3 w = vec3(0.0), ww = vec3(0.0), cy = vec3(0.0), cu = vec3(0.0), cv = vec3(0.0);
        vec2 off = vec2(0.5 - lo * inv, 0.0);
#define FIT1(n, ka, kb) w.n += sum4(ka) + sum4(kb); cy.n += dot(ka, a) + dot(kb, b); cu.n += dot(ka, ua) + dot(kb, ub); cv.n += dot(ka, va) + dot(kb, vb);
#define FIT(n, ka, kb) FIT1(n, ka, kb) ww.n += dot(ka, ka) + dot(kb, kb);
        vec2 ps = vec2(0.0), pq = vec2(0.0);
        for (int k = 0; k < u_rows; k++) {
            int j = k & 1, r = k >> 1;
            vec4 a = Y(at + ivec2(j, 2 * r)), b = Y(at + ivec2(j, 2 * r + 1)), ua, ub, va, vb;
            upsampled2(ac, j, r, ua, ub, va, vb);
            ps += vec2(sum4(ua) + sum4(ub), sum4(va) + sum4(vb));
            pq += vec2(dot(ua, ua) + dot(ub, ub), dot(va, va) + dot(vb, vb));
            vec4 xs = x0 + (ea * (8.0 / 256.0) * float(j) + eb * float(4 * r - 7) + ec), ka = clamp(xs, 0.0, 1.0), kb = clamp(xs + eb * 2.0, 0.0, 1.0);
            FIT(x, ka, kb)
            ka = vec4(greaterThanEqual(a, vec4(half_))); kb = vec4(greaterThanEqual(b, vec4(half_)));
            FIT1(y, ka, kb)
            ka = floor(a * inv + off.x); kb = floor(b * inv + off.x);
            FIT(z, ka, kb)
        }
        ww.y = w.y;
        vec3 spread = ww - w * w * (1.0 / 64.0), one = mix(vec3(0.0), 1.0 / max(spread, vec3(1e-3)), greaterThan(spread, vec3(1e-3)));
        vec3 k = cy - w * sum * (1.0 / 64.0), ku = cu - w * ps.x * (1.0 / 64.0), kv = cv - w * ps.y * (1.0 / 64.0);
        vec3 eluma = max(vec3(0.0), vec3(luma) - W.x * k * k * one);
        vec3 echroma = max(vec3(0.0), vec3(dot(W.yz, pq - ps * ps * (1.0 / 64.0))) - (W.y * ku * ku + W.z * kv * kv) * one);
        vec3 e = eluma + echroma;
        e0.y = size > 0.0 && range > 0.0 ? e.x : total;
        e0.z = e.y;
        bool three = top > 5.0;
        e0.w = three ? e.z + 0.15 * max(0.0, e.y - e.z) : e.z;
        e1 = vec4(three ? e.z : e.z * 0.45, W.x * 0.025 * ranges + own * 0.12, eluma.y, three ? eluma.z : eluma.z * 0.45);
    }
    int i = g.y * u_tiles.x * 2 + g.x;
    q[i].e0 = e0;
    q[i].e1 = e1;
    q[i].m = uvec4(uint(mean.x) | uint(mean.y) << 8 | uint(mean.z) << 16, uint(ea + 128.0) | uint(eo + 128.0) << 8, uint(lo) | uint(hi) << 8, 0u);
}
)";

static const char *const kGpuPick = R"(
struct Tile { vec4 e[8]; vec3 mean; float flat_; };
#define LOAD(t) int first = (t.y * u_tiles.x * 2) * 2 + t.x * 2, next = first + u_tiles.x * 2; \
    Quarter q0 = q[first], q1 = q[first + 1], q2 = q[next], q3 = q[next + 1]; \
    vec4 e_0 = vec4(q0.e0.x, q1.e0.x, q2.e0.x, q3.e0.x), e_1 = vec4(q0.e0.y, q1.e0.y, q2.e0.y, q3.e0.y), \
         e_2 = vec4(q0.e0.z, q1.e0.z, q2.e0.z, q3.e0.z), e_3 = vec4(q0.e0.w, q1.e0.w, q2.e0.w, q3.e0.w), \
         e_4 = vec4(q0.e1.x, q1.e1.x, q2.e1.x, q3.e1.x), e_5 = vec4(q0.e1.y, q1.e1.y, q2.e1.y, q3.e1.y), \
         e_6 = vec4(q0.e1.z, q1.e1.z, q2.e1.z, q3.e1.z), e_7 = vec4(q0.e1.w, q1.e1.w, q2.e1.w, q3.e1.w); \
    vec3 m0 = bytes3(q0.m.x), m1 = bytes3(q1.m.x), m2 = bytes3(q2.m.x), m3 = bytes3(q3.m.x), mean = floor((m0 + m1 + m2 + m3) * 0.25 + 0.5); \
    float flat_error = sum4(e_0) + 64.0 * (dot(W, (m0 - mean) * (m0 - mean)) + dot(W, (m1 - mean) * (m1 - mean)) + dot(W, (m2 - mean) * (m2 - mean)) + dot(W, (m3 - mean) * (m3 - mean)));
vec3 bytes3(uint v) { return vec3(float(v & 255u), float(v >> 8 & 255u), float(v >> 16 & 255u)); }
#define TAKE(e, c) { vec4 v = (e) + p * (c); bvec4 b = lessThan(v, best); size = mix(size, vec4(c), b); best = min(best, v); }
#define BEST(p_) float p = p_; vec4 best = e_0 + p * 4.0, size = vec4(4.0); \
    TAKE(e_1, 8.0) TAKE(e_2, 16.0) TAKE(e_3, 24.0) TAKE(e_4, 32.0) TAKE(e_5, 48.0) TAKE(e_7, 60.0) \
    vec4 exact = min(best, vec4(p * 96.0)), exact_size = mix(size, vec4(96.0), lessThan(vec4(p * 96.0), best)); \
    TAKE(e_6, 44.0) \
    float cost = sum4(best), other = sum4(exact); \
    if (other < cost) { cost = other; size = exact_size; }
)";

static const char *const kGpuCount = R"(
layout(local_size_x = 8, local_size_y = 2) in;
void main()
{
    ivec2 t = ivec2(gl_GlobalInvocationID.xy);
    if (t.x >= u_tiles.x || t.y >= u_tiles.y || !marked(t.y * u_tiles.x + t.x)) return;
    LOAD(t)
    if (flat_error <= u_least * 16.0) return;
    for (int j = 0; j < STEPS - 1; j++) {
        BEST(price_at(j))
        if (flat_error <= cost) break;   /* and so at any higher price */
        atomicAdd(bytes[j], int(sum4(size)));
    }
    for (int j = 0; j < 2; j++) {
        BEST(j == 0 ? u_pair.x : u_pair.y)
        if (flat_error <= cost) break;
        atomicAdd(bytes[STEPS + j], int(sum4(size)));
    }
}
)";

static const char *const kGpuChoose = R"(
layout(local_size_x = 8, local_size_y = 2) in;
void main()
{
    ivec2 t = ivec2(gl_GlobalInvocationID.xy);
    if (t.x >= u_tiles.x || t.y >= u_tiles.y || !marked(t.y * u_tiles.x + t.x)) return;
    int tile = t.y * u_tiles.x + t.x, pick_ = STEPS - 1;
    for (int j = STEPS - 2; j >= 0 && bytes[j] <= u_limit; j--) pick_ = j;
    LOAD(t)
    pick = pick_;
    BEST(price_at(pick_))
    if (pick_ == STEPS - 1 || flat_error <= u_least * 16.0 || flat_error <= cost) {
        o[tile] = uint(mean.x) | uint(mean.y) << 8 | uint(mean.z) << 16;
        return;
    }
    ivec4 n = ivec4(size) >> 2;
    int at = atomicAdd(used, n.x + n.y + n.z + n.w), to = u_tiles.x * u_tiles.y + at, all = u_tiles.x * u_tiles.y * 4;
    /* size to kind: 4 8 16 24 32 48 44 60 96 -> 0 1 2 3 4 5 6 7 8 */
    uvec4 kind = uvec4(mix(mix(mix(size * 0.125, vec4(5.0), equal(size, vec4(48.0))), vec4(6.0), equal(size, vec4(44.0))), vec4(7.0), equal(size, vec4(60.0))));
    kind = uvec4(mix(vec4(kind), vec4(8.0), equal(size, vec4(96.0))));
    bvec4 is_exact = equal(kind, uvec4(8u));
    uvec4 number = uvec4(mix(vec4(kind), vec4(6.0), is_exact));
    o[tile] = uint(at + 2048) << 13 | (any(is_exact) ? 4096u : 0u) | number.x | number.y << 3 | number.z << 6 | number.w << 9;
#define PUT(c, i, at_) if (kind.c == 0u) o[to] = i.m.x; else list[int(kind.c - 1u) * all + atomicAdd(count[int(kind.c)], 1)] = uvec2(uint(at_), uint(to)); to += n.c;
    PUT(x, q0, first) PUT(y, q1, first + 1) PUT(z, q2, next) PUT(w, q3, next + 1)
}
)";

static const char *const kGpuCode = R"(
layout(local_size_x = 16) in;
uint word(vec4 v) { uvec4 u = uvec4(v + 0.5); return u.x | u.y << 8 | u.z << 16 | u.w << 24; }
void ends(float n, vec3 sum, vec3 cov, float w, float ww, vec3 lo, vec3 hi, out vec3 a, out vec3 b)
{
    float spread = n * ww - w * w;
    vec3 slope = spread > 1e-3 ? (n * cov - w * sum) / spread : vec3(0.0);
    a = (sum - slope * w) / n;
    b = floor(clamp(a + slope, lo, hi) + 0.5);
    a = floor(clamp(a, lo, hi) + 0.5);
}
void main()
{
    int i = int(gl_GlobalInvocationID.x), all = u_tiles.x * u_tiles.y * 4, kind = 0;
    for (int k = 1; k < 9; k++) { int n = count[k]; if (i < n) { kind = k; break; } i -= n; }
    if (kind == 0) return;
    uvec2 job = list[(kind - 1) * all + i];
    int to = int(job.y), index = int(job.x), wide = u_tiles.x * 2;
    ivec2 g = ivec2(index % wide, index / wide), at = g * ivec2(2, 8), ac = g * ivec2(2, 4);
    uvec4 m = q[index].m;
    if (kind >= 6) {   /* every chroma sample */
        vec4 c0 = c_of(u_c, ac), c1 = c_of(u_c, ac + ivec2(1, 0)), c2 = c_of(u_c, ac + ivec2(0, 1)), c3 = c_of(u_c, ac + ivec2(1, 1));
        vec4 c4 = c_of(u_c, ac + ivec2(0, 2)), c5 = c_of(u_c, ac + ivec2(1, 2)), c6 = c_of(u_c, ac + ivec2(0, 3)), c7 = c_of(u_c, ac + ivec2(1, 3));
        o[to] = packUnorm4x8(vec4(c0.xz, c1.xz)); o[to + 1] = packUnorm4x8(vec4(c2.xz, c3.xz)); o[to + 2] = packUnorm4x8(vec4(c4.xz, c5.xz)); o[to + 3] = packUnorm4x8(vec4(c6.xz, c7.xz));
        o[to + 4] = packUnorm4x8(vec4(c0.yw, c1.yw)); o[to + 5] = packUnorm4x8(vec4(c2.yw, c3.yw)); o[to + 6] = packUnorm4x8(vec4(c4.yw, c5.yw)); o[to + 7] = packUnorm4x8(vec4(c6.yw, c7.yw));
        if (kind == 8) {
for (int y = 0; y < u_rows; y++) { o[to + 8 + 2 * y] = packUnorm4x8(y_of(u_y, at + ivec2(0, y))); o[to + 9 + 2 * y] = packUnorm4x8(y_of(u_y, at + ivec2(1, y))); }
            return;
        }
    }
    float lo = float(m.z & 255u), hi = float(m.z >> 8 & 255u);
    if (kind == 5) {   /* four parts of two colours and three bits a pixel */
for (int p = 0; p < u_parts; p++) { vec4 a = Y(at + ivec2(p & 1, 2 * (p & 2))), b = Y(at + ivec2(p & 1, 2 * (p & 2) + 1)), c = Y(at + ivec2(p & 1, 2 * (p & 2) + 2)), d = Y(at + ivec2(p & 1, 2 * (p & 2) + 3)); 
    mat4 u, v; upsampled(ac, p & 1, p & 2, u, v); vec4 s = UV(ac + ivec2(p & 1, (p & 2))), t = UV(ac + ivec2(p & 1, (p & 2) + 1)), l = min(min(a, b), min(c, d)), h = max(max(a, b), max(c, d)); 
    float l1 = min(min(l.x, l.y), min(l.z, l.w)), h1 = max(max(h.x, h.y), max(h.z, h.w)), inv = 7.0 / max(h1 - l1, 1.0), z = 0.5 - l1 * inv; 
    a = floor(a * inv + z); b = floor(b * inv + z); c = floor(c * inv + z); d = floor(d * inv + z); 
    float w = (sum4(a) + sum4(b) + sum4(c) + sum4(d)) * (1.0 / 7.0), ww = (dot(a, a) + dot(b, b) + dot(c, c) + dot(d, d)) * (1.0 / 49.0);
    vec2 sum = vec2(sum4(u[0]) + sum4(u[1]) + sum4(u[2]) + sum4(u[3]), sum4(v[0]) + sum4(v[1]) + sum4(v[2]) + sum4(v[3]));
    vec2 cov = vec2(dot(a, u[0]) + dot(b, u[1]) + dot(c, u[2]) + dot(d, u[3]), dot(a, v[0]) + dot(b, v[1]) + dot(c, v[2]) + dot(d, v[3])) * (1.0 / 7.0);
    vec2 cl = min(min(s.xy, s.zw), min(t.xy, t.zw)), ch = max(max(s.xy, s.zw), max(t.xy, t.zw)); vec3 e, g_; 
    ends(16.0, vec3(0.0, sum), vec3(0.0, cov), w, ww, vec3(0.0, cl), vec3(0.0, ch), e, g_); 
    vec4 eight = vec4(1.0, 8.0, 64.0, 512.0); 
    uint r0 = uint(dot(a, eight)) | uint(dot(b, eight)) << 12, r1 = uint(dot(c, eight)) | uint(dot(d, eight)) << 12; 
    o[to + 3 * p] = word(vec4(l1, e.yz, h1)); o[to + 3 * p + 1] = uint(g_.y) | uint(g_.z) << 8 | r0 << 16; o[to + 3 * p + 2] = r0 >> 16 | r1 << 8;
        }
        return;
    }
    /* chroma's range, and the sums over the weights the first fit takes: an edge's three offsets, or the lumas' places */
    int bits = kind == 6 ? 1 : kind == 7 ? 3 : kind - 1;
    bool edge = kind == 1;
    float top = float((1 << bits) - 1), inv = top / max(hi - lo, 1.0), z = 0.5 - lo * inv;
    float ea = float(m.y & 255u) - 128.0, eo = float(m.y >> 8 & 255u) - 128.0, eb = (128.0 - abs(ea)) * (1.0 / 256.0);
    vec2 cl = vec2(255.0), ch = vec2(0.0), cs = vec2(0.0);
    float sum = 0.0;
    vec3 a_, b_;
    if (edge) {
        vec3 offs = vec3(eo, max(-127.0, eo - 6.0), min(127.0, eo + 6.0)), ec = (8.0 * offs + 128.0) * (1.0 / 256.0);
        vec3 w = vec3(0.0), ww = vec3(0.0), cy = vec3(0.0), cu = vec3(0.0), cv = vec3(0.0);
        vec4 x0 = ea * (1.0 / 256.0) * X0;
#define AT(n, e) { vec4 ka = clamp(ta + e, 0.0, 1.0), kb = clamp(tb + e, 0.0, 1.0); w.n += sum4(ka) + sum4(kb); ww.n += dot(ka, ka) + dot(kb, kb); \
    cy.n += dot(ka, a) + dot(kb, b); cu.n += dot(ka, ua) + dot(kb, ub); cv.n += dot(ka, va) + dot(kb, vb); }
        for (int k = 0; k < u_rows; k++) {
            int j = k & 1, r = k >> 1;
            vec4 a = Y(at + ivec2(j, 2 * r)), b = Y(at + ivec2(j, 2 * r + 1)), c = UV(ac + ivec2(j, r)), ua, ub, va, vb;
            upsampled2(ac, j, r, ua, ub, va, vb);
            sum += sum4(a) + sum4(b); cs += vec2(sum4(ua) + sum4(ub), sum4(va) + sum4(vb));
            cl = min(cl, min(c.xy, c.zw)); ch = max(ch, max(c.xy, c.zw));
            vec4 ta = x0 + (ea * (8.0 / 256.0) * float(j) + eb * float(4 * r - 7)), tb = ta + eb * 2.0;
            AT(x, ec.x) AT(y, ec.y) AT(z, ec.z)
        }
        vec3 cov = 64.0 * cy - w * sum, spread = 64.0 * ww - w * w, fit = mix(vec3(0.0), cov * cov / max(spread, vec3(1e-2)), greaterThan(spread, vec3(1e-2)));
        vec3 c = vec3(cy.x, cu.x, cv.x); vec3 f = vec3(w.x, ww.x, offs.x);
        if (fit.y > fit.x) { fit.x = fit.y; c = vec3(cy.y, cu.y, cv.y); f = vec3(w.y, ww.y, offs.y); }
        if (fit.z > fit.x) { c = vec3(cy.z, cu.z, cv.z); f = vec3(w.z, ww.z, offs.z); }
        ends(64.0, vec3(sum, cs), c, f.x, f.y, vec3(0.0, cl), vec3(255.0, ch), a_, b_);
        o[to] = word(vec4(a_, b_.x)); o[to + 1] = word(vec4(b_.yz, ea + 128.0, f.z + 128.0));
        return;
    }
    float w = 0.0, ww = 0.0;
    vec3 cov = vec3(0.0);
for (int k = 0; k < u_rows; k++) {
        int j = k & 1, r = k >> 1;
        vec4 a = Y(at + ivec2(j, 2 * r)), b = Y(at + ivec2(j, 2 * r + 1)), c = UV(ac + ivec2(j, r)), ua, ub, va, vb;
        upsampled2(ac, j, r, ua, ub, va, vb);
        sum += sum4(a) + sum4(b); cs += vec2(sum4(ua) + sum4(ub), sum4(va) + sum4(vb));
        cl = min(cl, min(c.xy, c.zw)); ch = max(ch, max(c.xy, c.zw));
        vec4 ka = floor(a * inv + z), kb = floor(b * inv + z);
        w += sum4(ka) + sum4(kb); ww += dot(ka, ka) + dot(kb, kb);
        cov += vec3(dot(ka, a) + dot(kb, b), dot(ka, ua) + dot(kb, ub), dot(ka, va) + dot(kb, vb));
    }
    float over = 1.0 / top;
    ends(64.0, vec3(sum, cs), cov * over, w * over, ww * over * over, vec3(0.0, cl), vec3(255.0, ch), a_, b_);
    if (bits < 3) { lo = a_.x; hi = max(a_.x, b_.x); inv = top / max(hi - lo, 1.0); }
    uint word_;
    if (kind >= 6) { to += 8; word_ = uint(lo) | uint(hi) << 8; }
    else { o[to] = word(vec4(lo, a_.yz, hi)); to += 1; word_ = uint(b_.y) | uint(b_.z) << 8; }
    /* each row's places as one number, end to end from bit 16 */
    float n = top + 1.0, n2 = n * n, n4 = n2 * n2;
    vec4 places = vec4(1.0, n, n2, n2 * n);
    z = 0.5 - lo * inv;
    int fill = 16, wide_ = 8 * bits;
    for (int y = 0; y < u_rows; y++) {
        vec4 a = clamp(floor(Y(at + ivec2(0, y)) * inv + z), 0.0, top), b = clamp(floor(Y(at + ivec2(1, y)) * inv + z), 0.0, top);
        uint v = uint(dot(a, places) + n4 * dot(b, places));
        word_ |= v << fill;
        fill += wide_;
        if (fill >= 32) { o[to] = word_; to += 1; fill -= 32; word_ = fill > 0 ? v >> (wide_ - fill) : 0u; }
    }
    if (fill > 0) o[to] = word_;
}
)";

static const char *const kGpuRead = R"(
/* The picture's bytes as NV12: its luma rows, then its chroma rows. */
layout(local_size_x = 8, local_size_y = 2) in;
void main()
{
    ivec2 p = ivec2(gl_GlobalInvocationID.xy);
    int wide = u_size.x / 4;
    if (p.x >= wide || p.y >= u_size.y * 3 / 2) return;
    o[p.y * wide + p.x] = packUnorm4x8(p.y < u_size.y ? texelFetch(u_y, p, 0) : texelFetch(u_c, p - ivec2(0, u_size.y), 0));
}
)";

}  // namespace crs
#endif
