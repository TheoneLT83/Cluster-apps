/* SPDX-License-Identifier: MPL-2.0
 * Copyright (C) 2026 Robert Nisipeanu */
/* edge_fade(), GLSL for the packed video's shaders (block_pack.cpp, video_tiles.cpp): the share of its opacity a
 * picture keeps at v_uv, by the layer's feather and its host's shape. A shader declares v_uv and the uniforms before
 * it. */
#ifndef CRK_EDGE_FADE_H
#define CRK_EDGE_FADE_H

namespace crk {

const char *const kEdgeFadeUniforms = R"(uniform vec2 u_feather;
uniform float u_feather_bottom;
uniform vec4 u_rect;
uniform vec4 u_shape;
uniform vec4 u_shape_r;
uniform vec4 u_bites[6];
uniform float u_bite_r[6];
uniform vec3 u_shape_b;
uniform vec2 u_shape_tr;
)";
const char *const kEdgeFadeLibrary = R"(/* A rounded box's signed distance (px, negative inside): centre c, half size h, elliptic corners of radii r (x,
 * y; the ellipse's distance taken to first order, exact along the sides). */
float round_box(vec2 p, vec2 c, vec2 h, vec2 r) {
    r = max(r, vec2(0.5));
    vec2 q = abs(p - c) - h + r;
    if (q.x > 0.0 && q.y > 0.0) {
        vec2 k = q / r;
        float l = length(k);
        return (l - 1.0) * l / length(k / r);
    }
    return max(q.x - r.x, q.y - r.y);
}
/* A host's shape (u_shape_r.y > 0: its feather in px): the hosted picture shown in the rounded box u_shape (x, y, w,
 * h in the target's pixels, corners u_shape_r.x across and u_shape_r.z down), less the boxes u_bites (w or h 0:
 * none; corners u_bite_r), faded over the feather at every edge (from the bites over u_shape_b.z); the bottom
 * corners u_shape_b (across, down) and the top right one u_shape_tr where set, else as the top's. u_rect is the
 * layer's own rect there. */
float shape_fade() {
    vec2 p = u_rect.xy + v_uv * u_rect.zw;
    vec2 h = u_shape.zw * 0.5;
    vec2 r = vec2(u_shape_r.x, u_shape_r.z > 0.0 ? u_shape_r.z : u_shape_r.x);
    if (u_shape_b.x > 0.0 && p.y > u_shape.y + h.y)
        r = vec2(u_shape_b.x, u_shape_b.y > 0.0 ? u_shape_b.y : u_shape_b.x);
    else if (u_shape_tr.x > 0.0 && p.y <= u_shape.y + h.y && p.x > u_shape.x + h.x)
        r = vec2(u_shape_tr.x, u_shape_tr.y > 0.0 ? u_shape_tr.y : u_shape_tr.x);
    r = min(r, h);
    float a = smoothstep(0.0, u_shape_r.y, -round_box(p, u_shape.xy + h, h, r));
    /* the bites together: the distance to the nearer */
    bool bit = false;
    float d = 0.0;
    for (int i = 0; i < 6; i++) {
        vec4 b = u_bites[i];
        if (b.z > 0.0 && b.w > 0.0) {
            vec2 bh = b.zw * 0.5;
            float di = round_box(p, b.xy + bh, bh, min(vec2(u_bite_r[i]), bh));
            d = bit ? min(d, di) : di;
            bit = true;
        }
    }
    if (bit)
        a *= smoothstep(0.0, u_shape_b.z, d);
    return a;
}
/* The edges faded out: the sides over u_feather.x, the top over u_feather.y, the bottom over u_feather_bottom (a
 * share of the width or height; 0: none). Row 0 is the top. */
float edge_fade() {
    if (u_shape_r.y > 0.0)
        return shape_fade();
    float dx = min(v_uv.x, 1.0 - v_uv.x);
    float ex = u_feather.x > 0.0 ? smoothstep(0.0, u_feather.x, dx) : 1.0;
    float et = u_feather.y > 0.0 ? smoothstep(0.0, u_feather.y, v_uv.y) : 1.0;
    float eb = u_feather_bottom > 0.0 ? smoothstep(0.0, u_feather_bottom, 1.0 - v_uv.y) : 1.0;
    return ex * et * eb;
}
)";

}  // namespace crk
#endif
