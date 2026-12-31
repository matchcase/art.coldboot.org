/**
 * MIRROR: Real-Time WebGL2 Anisotropic EWA 3D Gaussian Splatting Pepper's Ghost Installation
 * Ported faithfully from github.com/matchcase/mirror (shaders.py + canonical_bust.py + gsplat_gl.py)
 * Runs 100% client-side in WebGL2 + MediaPipe FaceLandmarker WASM (no video leaves your browser).
 */

const MP_VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18';
const MP_WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const FACE_MODEL_URL = '../assets/models/face_landmarker.task';
const CANONICAL_OBJ_URL = '../assets/canonical_face_model.obj';

// ---------------------------------------------------------------------------
// 1. WebGL2 Shaders (Exact EWA 3DGS + 4-Side Pepper's Ghost Cross Composer)
// ---------------------------------------------------------------------------
const GAUSSIAN_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 in_quad;
layout(location = 1) in vec3 in_mean;
layout(location = 2) in vec3 in_scale;
layout(location = 3) in vec4 in_quat;    // (w, x, y, z)
layout(location = 4) in vec3 in_color;
layout(location = 5) in float in_opacity;
layout(location = 6) in vec3 in_normal;

uniform mat4 u_view;
uniform mat4 u_proj;
uniform vec2 u_viewport;
uniform vec2 u_focal;
uniform float u_rim_glow;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_diffusion_energy;

out vec2 v_local;
out vec3 v_color;
out float v_opacity;

mat3 quatToMat3(vec4 q) {
    float w = q.x, x = q.y, y = q.z, z = q.w;
    float xx = x * x, yy = y * y, zz = z * z;
    float xy = x * y, xz = x * z, yz = y * z;
    float wx = w * x, wy = w * y, wz = w * z;
    return mat3(
        1.0 - 2.0 * (yy + zz), 2.0 * (xy + wz),       2.0 * (xz - wy),
        2.0 * (xy - wz),       1.0 - 2.0 * (xx + zz), 2.0 * (yz + wx),
        2.0 * (xz + wy),       2.0 * (yz - wx),       1.0 - 2.0 * (xx + yy)
    );
}

void main() {
    if (in_opacity < 0.01) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        v_local = vec2(0.0);
        v_color = vec3(0.0);
        v_opacity = 0.0;
        return;
    }

    vec4 p_view = u_view * vec4(in_mean, 1.0);
    if (p_view.z > -0.15) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        v_local = vec2(0.0);
        v_color = vec3(0.0);
        v_opacity = 0.0;
        return;
    }

    mat3 R = quatToMat3(normalize(in_quat));
    mat3 M = mat3(
        R[0] * in_scale.x,
        R[1] * in_scale.y,
        R[2] * in_scale.z
    );
    mat3 Sigma = M * transpose(M);

    mat3 W = mat3(u_view);
    mat3 Sigma_v = W * Sigma * transpose(W);

    float z = -p_view.z;
    float inv_z = 1.0 / z;
    float inv_z2 = inv_z * inv_z;
    float tx = clamp(p_view.x * inv_z, -1.3, 1.3) * z;
    float ty = clamp(p_view.y * inv_z, -1.3, 1.3) * z;

    mat3 J = mat3(
        u_focal.x * inv_z, 0.0,               0.0,
        0.0,               u_focal.y * inv_z, 0.0,
        u_focal.x * tx * inv_z2, u_focal.y * ty * inv_z2, 0.0
    );
    mat3 T = J * Sigma_v * transpose(J);

    float cov_a = T[0][0] + 0.35;
    float cov_b = T[0][1];
    float cov_c = T[1][1] + 0.35;

    float mid = 0.5 * (cov_a + cov_c);
    float det = max(cov_a * cov_c - cov_b * cov_b, 1e-6);
    float disc = sqrt(max(mid * mid - det, 0.0));
    float lambda1 = max(mid + disc, 0.15);
    float lambda2 = max(mid - disc, 0.15);

    vec2 v1 = (abs(cov_b) > 1e-6)
        ? normalize(vec2(cov_b, lambda1 - cov_a))
        : ((cov_a >= cov_c) ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
    vec2 v2 = vec2(-v1.y, v1.x);

    float max_r = 0.28 * min(u_viewport.x, u_viewport.y);
    float r1 = min(3.0 * sqrt(lambda1), max_r);
    float r2 = min(3.0 * sqrt(lambda2), max_r);

    vec4 clip_center = u_proj * p_view;
    vec3 ndc_center = clip_center.xyz / max(clip_center.w, 1e-5);
    vec2 px_offset = in_quad.x * r1 * v1 + in_quad.y * r2 * v2;
    vec2 ndc_pos = ndc_center.xy + px_offset * (2.0 / u_viewport);

    gl_Position = vec4(ndc_pos, ndc_center.z, 1.0);
    v_local = in_quad * 3.0;

    vec3 n_view = normalize(W * normalize(in_normal));
    vec3 view_dir = normalize(-p_view.xyz);
    float ndotv = clamp(dot(n_view, view_dir), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.6);

    vec3 key_dir = normalize(vec3(0.32, 0.48, 0.82));
    vec3 fill_dir = normalize(vec3(-0.55, 0.10, 0.65));
    float shade = 0.56 + 0.38 * clamp(dot(n_view, key_dir), 0.0, 1.0) + 0.12 * clamp(dot(n_view, fill_dir), 0.0, 1.0);

    vec3 col = in_color * shade;
    col = clamp((col - 0.5) * u_contrast + 0.5, 0.0, 1.0) * u_brightness;
    vec3 rim_tint = mix(vec3(0.58, 0.86, 1.0), vec3(0.76, 0.95, 1.0), u_diffusion_energy);
    col += rim_tint * fresnel * (u_rim_glow + 0.24 * u_diffusion_energy);
    col = col / (1.0 + 0.28 * col) * 1.18;

    v_color = clamp(col, 0.0, 1.05);
    v_opacity = in_opacity;
}
`;

const GAUSSIAN_FRAG = `#version 300 es
precision highp float;

in vec2 v_local;
in vec3 v_color;
in float v_opacity;
out vec4 fragColor;

void main() {
    float r2 = dot(v_local, v_local);
    if (r2 > 9.0) discard;
    float gauss = exp(-0.5 * r2);
    float alpha = min(0.99, v_opacity * gauss);
    if (alpha < 0.006) discard;
    fragColor = vec4(v_color * alpha, alpha);
}
`;

const COMPOSER_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 in_pos;
layout(location = 1) in vec2 in_uv;
out vec2 v_uv;
void main() {
    gl_Position = vec4(in_pos, 0.0, 1.0);
    v_uv = in_uv;
}
`;

const COMPOSER_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_views_tex;
uniform int u_mode;            // 0 = pyramid4, 1 = peppers_single, 2 = orbit3d
uniform vec2 u_window_size;
uniform int u_mirror_h;
uniform int u_invert_pyramid;
uniform float u_center_gap;
uniform float u_view_scale;
uniform float u_diffusion_energy;

vec4 sample_view(int view_id, vec2 local_uv) {
    vec2 centered = local_uv * 2.0 - 1.0;
    if (abs(centered.x) > 1.0 || abs(centered.y) > 1.0) return vec4(0.0);
    if (u_mirror_h == 1) local_uv.x = 1.0 - local_uv.x;

    vec2 tile_origin = vec2(float(view_id % 2) * 0.5, float(view_id / 2) * 0.5);
    vec2 uv_clamped = clamp(local_uv, vec2(0.004), vec2(0.996));
    vec4 tex = texture(u_views_tex, tile_origin + uv_clamped * 0.5);

    float edge = smoothstep(1.0, 0.88, abs(centered.x)) * smoothstep(1.0, 0.88, abs(centered.y));
    vec2 texel = 1.0 / vec2(textureSize(u_views_tex, 0));
    vec3 blur = (
        texture(u_views_tex, tile_origin + clamp(uv_clamped + vec2( 2.0,  0.0) * texel, 0.004, 0.996) * 0.5).rgb +
        texture(u_views_tex, tile_origin + clamp(uv_clamped + vec2(-2.0,  0.0) * texel, 0.004, 0.996) * 0.5).rgb +
        texture(u_views_tex, tile_origin + clamp(uv_clamped + vec2( 0.0,  2.0) * texel, 0.004, 0.996) * 0.5).rgb +
        texture(u_views_tex, tile_origin + clamp(uv_clamped + vec2( 0.0, -2.0) * texel, 0.004, 0.996) * 0.5).rgb
    ) * 0.25;
    float glow_amt = 0.09 + 0.16 * u_diffusion_energy;
    vec3 col = tex.rgb + max(blur - 0.24, vec3(0.0)) * glow_amt;
    return vec4(col * edge, tex.a * edge);
}

void main() {
    float min_dim = min(u_window_size.x, u_window_size.y);
    vec2 px = v_uv * u_window_size - 0.5 * u_window_size;
    vec2 p = px / (0.5 * min_dim);

    if (u_mode == 1 || u_mode == 2) {
        vec2 local = p / max(u_view_scale * 1.12, 0.1) * 0.5 + 0.5;
        vec4 c = sample_view(0, local);
        fragColor = vec4(c.rgb, 1.0);
        return;
    }

    float gap = clamp(u_center_gap, 0.04, 0.36);
    float quad_half = 0.5 * (1.0 - gap) * u_view_scale;
    float center_dist = gap + quad_half;
    float ax = abs(p.x), ay = abs(p.y);
    vec4 out_col = vec4(0.0);

    if (p.y < -ax) {
        vec2 rel = (p - vec2(0.0, -center_dist)) / max(quad_half, 0.05);
        vec2 uv_q = (u_invert_pyramid == 0)
            ? vec2(rel.x * 0.5 + 0.5, -rel.y * 0.5 + 0.5)
            : vec2(-rel.x * 0.5 + 0.5, rel.y * 0.5 + 0.5);
        out_col = sample_view(0, uv_q);
    } else if (p.y > ax) {
        vec2 rel = (p - vec2(0.0, center_dist)) / max(quad_half, 0.05);
        vec2 uv_q = (u_invert_pyramid == 0)
            ? vec2(-rel.x * 0.5 + 0.5, rel.y * 0.5 + 0.5)
            : vec2(rel.x * 0.5 + 0.5, -rel.y * 0.5 + 0.5);
        out_col = sample_view(2, uv_q);
    } else if (p.x > ay) {
        vec2 rel = (p - vec2(center_dist, 0.0)) / max(quad_half, 0.05);
        vec2 uv_q = (u_invert_pyramid == 0)
            ? vec2(rel.y * 0.5 + 0.5, rel.x * 0.5 + 0.5)
            : vec2(-rel.y * 0.5 + 0.5, -rel.x * 0.5 + 0.5);
        out_col = sample_view(1, uv_q);
    } else if (p.x < -ay) {
        vec2 rel = (p - vec2(-center_dist, 0.0)) / max(quad_half, 0.05);
        vec2 uv_q = (u_invert_pyramid == 0)
            ? vec2(-rel.y * 0.5 + 0.5, -rel.x * 0.5 + 0.5)
            : vec2(rel.y * 0.5 + 0.5, rel.x * 0.5 + 0.5);
        out_col = sample_view(3, uv_q);
    }

    float diag_fade = smoothstep(0.0, 0.055, abs(ay - ax));
    fragColor = vec4(out_col.rgb * diag_fade, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 2. Minimal 3D Math Helpers (column-major mat4, quaternions, normals)
// ---------------------------------------------------------------------------
function mat4Perspective(fovYRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, (2 * far * near) * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function normalToQuat(nx, ny, nz) {
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  // Build tangent frame (t1, t2, n) and convert to unit quaternion (w, x, y, z)
  const up = Math.abs(ny) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let tx = up[1] * nz - up[2] * ny;
  let ty = up[2] * nx - up[0] * nz;
  let tz = up[0] * ny - up[1] * nx;
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl; ty /= tl; tz /= tl;
  const bx = ny * tz - nz * ty;
  const by = nz * tx - nx * tz;
  const bz = nx * ty - ny * tx;

  const m00 = tx, m01 = bx, m02 = nx;
  const m10 = ty, m11 = by, m12 = ny;
  const m20 = tz, m21 = bz, m22 = nz;
  const tr = m00 + m11 + m22;
  let w, x, y, z;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2.0;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2.0;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2.0;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2.0;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const ql = Math.hypot(w, x, y, z) || 1;
  return [w / ql, x / ql, y / ql, z / ql];
}

// ---------------------------------------------------------------------------
// 3. Canonical 360-Degree Bust + 468-Vertex MediaPipe Face Gaussian Builder
// ---------------------------------------------------------------------------
function parseOBJ(text) {
  const verts = [];
  const tris = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      verts.push([parseFloat(p[1]) / 10.0, parseFloat(p[2]) / 10.0, parseFloat(p[3]) / 10.0]);
    } else if (line.startsWith('f ')) {
      const p = line.trim().split(/\s+/).slice(1, 4).map(t => parseInt(t.split('/')[0], 10) - 1);
      if (p.length === 3) tris.push(p);
    }
  }
  // Center & normalize canonical face
  let cx = 0, cy = 0, cz = 0;
  for (const v of verts) { cx += v[0]; cy += v[1]; cz += v[2]; }
  cx /= verts.length; cy /= verts.length; cz /= verts.length;
  for (const v of verts) { v[0] = (v[0] - cx) * 1.15; v[1] = (v[1] - cy) * 1.15 + 0.14; v[2] = (v[2] - cz) * 1.15 + 0.24; }
  return { verts, tris };
}

function buildCanonicalGaussians(obj) {
  const faceSamples = []; // bound to 3 canonical face vertices with barycentric weights
  const shellPts = [];    // cranium, neck, shoulders
  const auraPts = [];     // orbiting light particles

  // A. Face splats: vertices + 3 barycentric sub-samples per triangle (~3,100 dense facial splats)
  for (let i = 0; i < obj.verts.length; i++) {
    faceSamples.push({ tri: [i, i, i], b: [1, 0, 0], scale: 0.036, region: 0 });
  }
  const barys = [
    [0.333, 0.333, 0.334],
    [0.62, 0.19, 0.19],
    [0.19, 0.62, 0.19],
    [0.19, 0.19, 0.62],
  ];
  for (const tri of obj.tris) {
    for (const b of barys) {
      faceSamples.push({ tri, b, scale: 0.031, region: 0 });
    }
  }

  // B. 360-degree sculptural cranium & hair shell (~1,500 splats)
  const rng = (() => { let s = 1337; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; })();
  for (let i = 0; i < 1450; i++) {
    const phi = Math.acos(1 - 2 * ((i + 0.5) / 1450));
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const x = Math.sin(phi) * Math.sin(theta);
    const y = Math.cos(phi);
    const z = Math.sin(phi) * Math.cos(theta);
    // Keep front-face opening clean so face mesh isn't occluded
    if (z > 0.35 && y > -0.65 && y < 0.58 && Math.abs(x) < 0.72) continue;
    const rx = 0.82 * (1.0 - 0.12 * Math.max(0, -y));
    const ry = 1.02;
    const rz = 0.94;
    const px = x * rx;
    const py = y * ry + 0.16;
    const pz = z * rz - 0.18;
    const isHair = y > 0.08 || z < -0.15;
    shellPts.push({
      pos: [px, py, pz],
      norm: [x, y, z],
      scale: isHair ? [0.072, 0.072, 0.026] : [0.062, 0.062, 0.024],
      opacity: isHair ? 0.78 : 0.74,
      region: isHair ? 1 : 2,
      seed: rng(),
    });
  }

  // C. Neck & floating sculptural shoulders (~850 splats)
  for (let i = 0; i < 420; i++) {
    const t = i / 420;
    const ang = t * Math.PI * 2 * 13.0;
    const v = t; // 0 top neck -> 1 collarbone
    const r = 0.36 + 0.14 * v * v;
    const px = Math.sin(ang) * r;
    const pz = Math.cos(ang) * r * 0.95 - 0.22;
    const py = -0.64 - v * 0.46;
    shellPts.push({
      pos: [px, py, pz],
      norm: [Math.sin(ang), 0.15, Math.cos(ang)],
      scale: [0.068, 0.068, 0.026],
      opacity: 0.72 * (1.0 - 0.25 * v),
      region: 2,
      seed: rng(),
    });
  }
  for (let i = 0; i < 520; i++) {
    const u = (rng() - 0.5) * 2.0;
    const v = rng();
    const ang = u * Math.PI;
    const rx = 0.45 + v * 0.98;
    const rz = 0.36 + v * 0.34;
    const px = Math.sin(ang) * rx;
    const pz = Math.cos(ang) * rz - 0.24;
    const py = -1.04 - v * 0.38 - Math.abs(Math.sin(ang)) * 0.14 * v;
    const fade = Math.max(0.08, 1.0 - v * 0.92);
    shellPts.push({
      pos: [px, py, pz],
      norm: [Math.sin(ang) * 0.55, 0.75, Math.cos(ang) * 0.55],
      scale: [0.085, 0.085, 0.03],
      opacity: 0.65 * fade,
      region: 3,
      seed: rng(),
    });
  }

  // D. Orbiting holographic aura Gaussians (~950 translucent drifting particles)
  for (let i = 0; i < 950; i++) {
    const phi = Math.acos(1 - 2 * rng());
    const theta = rng() * Math.PI * 2;
    const rad = 1.15 + rng() * 0.85;
    auraPts.push({
      base: [Math.sin(phi) * Math.cos(theta) * rad * 0.95, Math.cos(phi) * rad * 1.12 - 0.05, Math.sin(phi) * Math.sin(theta) * rad * 0.95 - 0.1],
      phase: rng() * Math.PI * 2,
      speed: 0.35 + rng() * 0.9,
      size: 0.025 + rng() * 0.05,
      opacity: 0.12 + rng() * 0.22,
      seed: rng(),
    });
  }

  const total = faceSamples.length + shellPts.length + auraPts.length;
  return { faceSamples, shellPts, auraPts, total };
}

// Pre-seeded gallery memory archetypes (visitor portraits blend with these + captured visitors)
function makeArchetype(name, skin, hair, shoulder, rim, scaleMul) {
  return { name, skin, hair, shoulder, rim, scaleMul, faceColors: null, faceOffsets: null };
}

const ARCHETYPES = [
  makeArchetype('Pearl Hologram', [0.76, 0.86, 0.96], [0.24, 0.38, 0.56], [0.20, 0.32, 0.48], [0.60, 0.88, 1.0], 1.0),
  makeArchetype('Amber Terracotta', [0.88, 0.72, 0.58], [0.26, 0.19, 0.16], [0.34, 0.26, 0.24], [1.0, 0.82, 0.62], 1.03),
  makeArchetype('Indigo Glass', [0.66, 0.72, 0.94], [0.16, 0.20, 0.42], [0.22, 0.20, 0.40], [0.74, 0.70, 1.0], 0.97),
];

// ---------------------------------------------------------------------------
// 4. WebGL2 Renderer + Application Controller
// ---------------------------------------------------------------------------
class MirrorApp {
  constructor() {
    this.canvas = document.getElementById('gl');
    this.video = document.getElementById('webcam');
    this.statusEl = document.getElementById('status');
    this.camPreview = document.getElementById('cam-preview');
    this.camOverlay = document.getElementById('cam-overlay');
    this.camSampleCanvas = document.createElement('canvas');
    this.camSampleCanvas.width = 160;
    this.camSampleCanvas.height = 120;
    this.camSampleCtx = this.camSampleCanvas.getContext('2d', { willReadFrequently: true });

    const params = new URLSearchParams(location.search);
    this.mode = ['orbit3d', 'pyramid4', 'peppers_single'].includes(params.get('mode'))
      ? params.get('mode')
      : 'orbit3d';
    this.invertPyramid = false;
    this.autoMorph = true;
    this.showHud = params.get('hud') === '1';

    this.yaw = 0.0;
    this.pitch = 0.05;
    this.dist = 3.7;
    this.dragging = false;
    this.lastPtr = [0, 0];

    this.landmarker = null;
    this.camReady = false;
    this.lastVideoTime = -1;
    this.liveFaceVerts = null;
    this.liveFaceColors = null;
    this.liveHeadRot = [0, 0, 0];
    this.liveBlendshapes = {};
    this.liveAvgSkin = [0.80, 0.76, 0.74];
    this.liveAvgHair = [0.22, 0.26, 0.36];
    this.liveLandmarks2D = null;

    this.memories = ARCHETYPES.map(a => ({ ...a }));
    this.activeMemIdx = 0;
    this.targetMemIdx = 1;
    this.morphPhase = 0;      // 0 = idle, >0 = dissolving -> reforming
    this.morphTimer = 0;
    this.morphDuration = 4.6;
    this.idleSinceMorph = 0;

    this.fps = 60;
    this.lastFrame = performance.now();
  }

  setStatus(msg) {
    this.statusEl.textContent = msg;
  }

  async init() {
    this.initGL();
    this.bindUI();
    if (this.showHud) document.getElementById('hud').classList.add('open');
    document.getElementById('mode-select').value = this.mode;

    const resp = await fetch(CANONICAL_OBJ_URL);
    const objText = await resp.text();
    this.obj = parseOBJ(objText);
    this.cloud = buildCanonicalGaussians(this.obj);
    this.allocateBuffers(this.cloud.total);

    document.getElementById('hud-splats').textContent = this.cloud.total.toLocaleString();
    this.setStatus(`Ready · ${this.cloud.total.toLocaleString()} anisotropic 3D Gaussians · Click "Enable Webcam" or drag to orbit.`);
    this.loop(performance.now());
  }

  compileShader(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
    }
    return sh;
  }

  createProgram(vs, fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    gl.attachShader(p, this.compileShader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this.compileShader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) || 'Program link error');
    }
    return p;
  }

  initGL() {
    const gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) {
      this.setStatus('WebGL2 is required for 3D Gaussian Splatting.');
      throw new Error('WebGL2 unavailable');
    }
    this.gl = gl;

    this.gsProg = this.createProgram(GAUSSIAN_VERT, GAUSSIAN_FRAG);
    this.compProg = this.createProgram(COMPOSER_VERT, COMPOSER_FRAG);

    // 2x2 offscreen views atlas FBO (1024x1024 -> 512x512 per view)
    this.atlasSize = 1024;
    this.atlasTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.atlasSize, this.atlasSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.atlasTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Fullscreen composer quad VAO
    this.compVao = gl.createVertexArray();
    gl.bindVertexArray(this.compVao);
    const compBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, compBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
       1,  1, 1, 1,
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  allocateBuffers(N) {
    const gl = this.gl;
    this.N = N;
    // Interleaved per-instance float stride = 17 floats (68 bytes):
    // mean(3), scale(3), quat(4), color(3), opacity(1), normal(3)
    this.rawData = new Float32Array(N * 17);
    this.sortedData = new Float32Array(N * 17);
    this.depthKeys = new Float32Array(N);
    this.order = new Int32Array(N);
    for (let i = 0; i < N; i++) this.order[i] = i;

    this.gsVao = gl.createVertexArray();
    gl.bindVertexArray(this.gsVao);

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.sortedData.byteLength, gl.DYNAMIC_DRAW);

    const stride = 17 * 4;
    const attrs = [
      [1, 3, 0],
      [2, 3, 3 * 4],
      [3, 4, 6 * 4],
      [4, 3, 10 * 4],
      [5, 1, 13 * 4],
      [6, 3, 14 * 4],
    ];
    for (const [loc, size, off] of attrs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(2, Math.floor(window.innerWidth * dpr));
    this.canvas.height = Math.max(2, Math.floor(window.innerHeight * dpr));
  }

  bindUI() {
    const hideWelcome = () => { const w = document.getElementById('welcome'); if (w) w.style.display = 'none'; };
    document.getElementById('welcome-demo').addEventListener('click', hideWelcome);
    document.getElementById('welcome-cam').addEventListener('click', () => { hideWelcome(); this.enableWebcam(); });
    document.getElementById('btn-cam').addEventListener('click', () => { hideWelcome(); this.enableWebcam(); });
    document.getElementById('btn-capture').addEventListener('click', () => this.triggerMorph(true));
    document.getElementById('btn-ply').addEventListener('click', () => this.exportPLY());
    document.getElementById('mode-select').addEventListener('change', e => {
      this.mode = e.target.value;
      this.setStatus(`Projection mode: ${this.mode}`);
    });
    document.getElementById('btn-invert').addEventListener('click', e => {
      this.invertPyramid = !this.invertPyramid;
      e.target.classList.toggle('active', this.invertPyramid);
    });
    document.getElementById('btn-hud').addEventListener('click', () => this.toggleHud());
    document.getElementById('btn-clean').addEventListener('click', () => document.body.classList.toggle('pure-black'));
    document.getElementById('btn-automorph').addEventListener('click', e => {
      this.autoMorph = !this.autoMorph;
      e.target.classList.toggle('active', this.autoMorph);
      e.target.textContent = `Auto-Morph: ${this.autoMorph ? 'ON' : 'OFF'}`;
    });
    document.getElementById('btn-fs').addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    // Pointer orbit + wheel zoom
    this.canvas.addEventListener('pointerdown', e => {
      if (document.body.classList.contains('pure-black')) {
        document.body.classList.remove('pure-black');
        return;
      }
      this.dragging = true;
      this.lastPtr = [e.clientX, e.clientY];
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPtr[0];
      const dy = e.clientY - this.lastPtr[1];
      this.lastPtr = [e.clientX, e.clientY];
      this.yaw -= dx * 0.008;
      this.pitch = Math.max(-0.85, Math.min(0.85, this.pitch + dy * 0.006));
    });
    this.canvas.addEventListener('pointerup', () => { this.dragging = false; });
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.dist = Math.max(2.3, Math.min(6.2, this.dist + e.deltaY * 0.002));
    }, { passive: false });

    window.addEventListener('keydown', e => {
      if (e.key === 'Tab') { e.preventDefault(); this.toggleHud(); }
      else if (e.key === ' ') { e.preventDefault(); this.triggerMorph(true); }
      else if (e.key === 's' || e.key === 'S') { this.exportPLY(); }
      else if (e.key === 'h' || e.key === 'H') { document.body.classList.toggle('pure-black'); }
    });
  }

  toggleHud() {
    this.showHud = !this.showHud;
    document.getElementById('hud').classList.toggle('open', this.showHud);
    document.getElementById('btn-hud').classList.toggle('active', this.showHud);
  }

  async enableWebcam() {
    if (this.camReady) return;
    this.setStatus('Requesting webcam permission & loading MediaPipe 468-landmark tracker…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      this.video.srcObject = stream;
      await this.video.play();

      const vision = await import(MP_VISION_CDN);
      const fileset = await vision.FilesetResolver.forVisionTasks(MP_WASM_CDN);
      this.landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      this.camReady = true;
      document.getElementById('btn-cam').textContent = 'Webcam Active';
      document.getElementById('btn-cam').classList.remove('primary');
      document.getElementById('btn-cam').classList.add('active');
      document.getElementById('hud-track').textContent = 'Live 468-LM Webcam';
      this.setStatus('Live webcam tracking active · 468 3D landmarks puppeteering Gaussian bust.');
    } catch (err) {
      console.error(err);
      this.setStatus(`Camera unavailable (${err.message || err}); running synthetic gallery portrait.`);
    }
  }

  sampleWebcamFace(nowMs) {
    if (!this.camReady || !this.landmarker || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;

    const res = this.landmarker.detectForVideo(this.video, nowMs);
    if (!res.faceLandmarks || !res.faceLandmarks.length) return;

    const lms = res.faceLandmarks[0];
    this.liveLandmarks2D = lms;

    // Sample RGB video frame for authentic visitor lighting & skin/eye/lip colors
    const sw = this.camSampleCanvas.width, sh = this.camSampleCanvas.height;
    this.camSampleCtx.drawImage(this.video, 0, 0, sw, sh);
    const img = this.camSampleCtx.getImageData(0, 0, sw, sh).data;

    // Normalize 468 face landmarks into canonical bust space
    if (!this.liveFaceVerts) {
      this.liveFaceVerts = new Array(468);
      this.liveFaceColors = new Array(468);
    }
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < 468; i++) { cx += lms[i].x; cy += lms[i].y; cz += lms[i].z; }
    cx /= 468; cy /= 468; cz /= 468;

    // Measure inter-ocular distance for scale invariance
    const iod = Math.hypot(lms[263].x - lms[33].x, lms[263].y - lms[33].y) || 0.16;
    const sc = 0.62 / iod;

    let sr = 0, sg = 0, sb = 0, scnt = 0;
    for (let i = 0; i < 468; i++) {
      const p = lms[i];
      // Mirror horizontally for intuitive living-mirror reflection
      const nx = -(p.x - cx) * sc;
      const ny = -(p.y - cy) * sc * 0.92 + 0.14;
      const nz = -(p.z - cz) * sc * 1.15 + 0.30;
      const prev = this.liveFaceVerts[i];
      if (prev) {
        prev[0] = prev[0] * 0.55 + nx * 0.45;
        prev[1] = prev[1] * 0.55 + ny * 0.45;
        prev[2] = prev[2] * 0.55 + nz * 0.45;
      } else {
        this.liveFaceVerts[i] = [nx, ny, nz];
      }

      const px = Math.max(0, Math.min(sw - 1, Math.floor(p.x * sw)));
      const py = Math.max(0, Math.min(sh - 1, Math.floor(p.y * sh)));
      const idx = (py * sw + px) * 4;
      const r = img[idx] / 255, g = img[idx + 1] / 255, b = img[idx + 2] / 255;
      const prevC = this.liveFaceColors[i];
      if (prevC) {
        prevC[0] = prevC[0] * 0.7 + r * 0.3;
        prevC[1] = prevC[1] * 0.7 + g * 0.3;
        prevC[2] = prevC[2] * 0.7 + b * 0.3;
      } else {
        this.liveFaceColors[i] = [r, g, b];
      }
      if (i % 7 === 0) { sr += r; sg += g; sb += b; scnt++; }
    }
    if (scnt > 0) {
      this.liveAvgSkin = [sr / scnt, sg / scnt, sb / scnt];
      // Sample forehead/top hair tone above landmark 10
      const hx = Math.max(0, Math.min(sw - 1, Math.floor(lms[10].x * sw)));
      const hy = Math.max(0, Math.min(sh - 1, Math.floor(Math.max(0, lms[10].y - 0.12) * sh)));
      const hi = (hy * sw + hx) * 4;
      this.liveAvgHair = [
        Math.max(0.10, img[hi] / 255 * 0.85),
        Math.max(0.12, img[hi + 1] / 255 * 0.85),
        Math.max(0.16, img[hi + 2] / 255 * 0.92),
      ];
    }

    if (res.facialTransformationMatrixes && res.facialTransformationMatrixes.length) {
      const m = res.facialTransformationMatrixes[0].data;
      const sy = Math.hypot(m[0], m[1]);
      const pitch = Math.atan2(m[6], m[10]);
      const yaw = Math.atan2(-m[2], sy);
      this.liveHeadRot[0] = this.liveHeadRot[0] * 0.7 + yaw * 0.3;
      this.liveHeadRot[1] = this.liveHeadRot[1] * 0.7 + pitch * 0.3;
    }

    if (this.showHud) this.drawHudWebcam(lms);
  }

  drawHudWebcam(lms) {
    const pctx = this.camPreview.getContext('2d');
    const octx = this.camOverlay.getContext('2d');
    const w = this.camPreview.width, h = this.camPreview.height;
    pctx.drawImage(this.video, 0, 0, w, h);
    octx.clearRect(0, 0, w, h);
    octx.fillStyle = 'rgba(126, 203, 255, 0.85)';
    for (let i = 0; i < lms.length; i += 4) {
      const x = (1 - lms[i].x) * w;
      const y = lms[i].y * h;
      octx.fillRect(x - 1, y - 1, 2, 2);
    }
  }

  triggerMorph(captureLive) {
    if (captureLive && this.liveFaceColors) {
      const snap = {
        name: `Visitor #${this.memories.length - ARCHETYPES.length + 1}`,
        skin: [...this.liveAvgSkin],
        hair: [...this.liveAvgHair],
        shoulder: [this.liveAvgHair[0] * 0.7 + 0.08, this.liveAvgHair[1] * 0.7 + 0.12, this.liveAvgHair[2] * 0.7 + 0.18],
        rim: [0.65, 0.90, 1.0],
        scaleMul: 1.0,
        faceColors: this.liveFaceColors.map(c => [...c]),
        faceOffsets: this.liveFaceVerts.map((v, i) => [
          v[0] - this.obj.verts[i][0],
          v[1] - this.obj.verts[i][1],
          v[2] - this.obj.verts[i][2],
        ]),
      };
      this.memories.push(snap);
      if (this.memories.length > 8) this.memories.splice(ARCHETYPES.length, 1);
      document.getElementById('hud-mem').textContent = String(this.memories.length);
    }
    this.targetMemIdx = (this.activeMemIdx + 1) % this.memories.length;
    this.morphPhase = 1;
    this.morphTimer = 0;
    this.idleSinceMorph = 0;
  }

  updateCloud(t, dt) {
    if (this.morphPhase > 0) {
      this.morphTimer += dt;
      if (this.morphTimer >= this.morphDuration) {
        this.morphPhase = 0;
        this.morphTimer = 0;
        this.activeMemIdx = this.targetMemIdx;
      }
    } else if (this.autoMorph) {
      this.idleSinceMorph += dt;
      if (this.idleSinceMorph > 13.5) {
        this.triggerMorph(Boolean(this.liveFaceColors));
      }
    }

    const u = this.morphPhase > 0 ? Math.min(1, this.morphTimer / this.morphDuration) : 0;
    // Smooth bell-shaped reverse-diffusion energy peaking at u = 0.45
    const energy = this.morphPhase > 0 ? Math.pow(Math.sin(u * Math.PI), 1.45) : 0.0;
    const blend = this.morphPhase > 0 ? (u * u * (3 - 2 * u)) : 0.0;
    this.diffusionEnergy = energy;

    if (this.showHud) {
      document.getElementById('hud-diff').textContent =
        this.morphPhase > 0 ? `REVERSE ${(u * 100).toFixed(0)}%` : 'TRACKING';
    }

    const memA = this.memories[this.activeMemIdx];
    const memB = this.memories[this.targetMemIdx];
    const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

    const skinCol = this.camReady && this.liveFaceColors
      ? lerp3(this.liveAvgSkin, lerp3(memA.skin, memB.skin, blend), 0.35 + 0.55 * energy)
      : lerp3(memA.skin, memB.skin, blend);
    const hairCol = this.camReady && this.liveFaceColors
      ? lerp3(this.liveAvgHair, lerp3(memA.hair, memB.hair, blend), 0.4 + 0.5 * energy)
      : lerp3(memA.hair, memB.hair, blend);
    const shCol = lerp3(memA.shoulder, memB.shoulder, blend);

    // Subtle breathing + live head pose rotation
    const headYaw = this.camReady ? this.liveHeadRot[0] * 0.65 : Math.sin(t * 0.42) * 0.24;
    const headPitch = this.camReady ? -this.liveHeadRot[1] * 0.45 : Math.sin(t * 0.31) * 0.07;
    const cy = Math.cos(headYaw), sy = Math.sin(headYaw);
    const cp = Math.cos(headPitch), sp = Math.sin(headPitch);
    const breath = Math.sin(t * 1.45) * 0.014;

    const rotPt = (x, y, z) => {
      const y1 = y * cp - z * sp;
      const z1 = y * sp + z * cp;
      return [x * cy + z1 * sy, y1 + breath, -x * sy + z1 * cy];
    };

    const data = this.rawData;
    const verts = this.obj.verts;
    let ptr = 0;

    // 1. Face mesh Gaussians (live 468 landmarks + visitor-memory morphing)
    for (let i = 0; i < this.cloud.faceSamples.length; i++) {
      const fs = this.cloud.faceSamples[i];
      const [i0, i1, i2] = fs.tri;
      const [b0, b1, b2] = fs.b;
      const v0 = this.liveFaceVerts ? this.liveFaceVerts[i0] : verts[i0];
      const v1 = this.liveFaceVerts ? this.liveFaceVerts[i1] : verts[i1];
      const v2 = this.liveFaceVerts ? this.liveFaceVerts[i2] : verts[i2];

      let x = v0[0] * b0 + v1[0] * b1 + v2[0] * b2;
      let y = v0[1] * b0 + v1[1] * b1 + v2[1] * b2;
      let z = v0[2] * b0 + v1[2] * b1 + v2[2] * b2;

      // Mix geometry offsets from stored gallery visitor during morph
      if (memB.faceOffsets && blend > 0.01) {
        const o0 = memB.faceOffsets[i0];
        const mMix = blend * 0.45;
        x += o0[0] * mMix; y += o0[1] * mMix; z += o0[2] * mMix;
      }

      // Compute triangle normal
      let nx = 0, ny = 0, nz = 1;
      if (i0 !== i1) {
        const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
        const wx = v2[0] - v0[0], wy = v2[1] - v0[1], wz = v2[2] - v0[2];
        nx = uy * wz - uz * wy; ny = uz * wx - ux * wz; nz = ux * wy - uy * wx;
        if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      } else {
        nx = x * 0.6; ny = (y - 0.14) * 0.5; nz = 0.85;
      }

      // Stochastic cloud-of-light explosion during reverse diffusion
      const swirl = energy * (0.28 + 0.42 * Math.sin(i * 0.37 + t * 2.1));
      x += Math.sin(i * 1.7 + t * 2.4) * swirl;
      y += Math.cos(i * 1.3 + t * 1.9) * swirl * 0.85;
      z += Math.sin(i * 2.1 - t * 2.0) * swirl;

      const [rx, ry, rz] = rotPt(x, y, z);
      const [rnx, rny, rnz] = rotPt(nx, ny, nz);
      const q = normalToQuat(rnx, rny, rnz);

      let cr, cg, cb;
      if (this.liveFaceColors) {
        const c0 = this.liveFaceColors[i0], c1 = this.liveFaceColors[i1], c2 = this.liveFaceColors[i2];
        cr = c0[0] * b0 + c1[0] * b1 + c2[0] * b2;
        cg = c0[1] * b0 + c1[1] * b1 + c2[1] * b2;
        cb = c0[2] * b0 + c1[2] * b1 + c2[2] * b2;
        if (memB.faceColors) {
          const m0 = memB.faceColors[i0];
          const k = blend * 0.55;
          cr = cr * (1 - k) + m0[0] * k;
          cg = cg * (1 - k) + m0[1] * k;
          cb = cb * (1 - k) + m0[2] * k;
        }
      } else {
        // Sculptural tonal variation across face landmarks
        const tint = 0.88 + 0.14 * Math.sin(y * 3.8) + 0.08 * Math.cos(x * 4.5);
        cr = skinCol[0] * tint; cg = skinCol[1] * tint; cb = skinCol[2] * tint;
      }

      const sc = fs.scale * (1.0 + 0.75 * energy);
      data[ptr] = rx; data[ptr + 1] = ry; data[ptr + 2] = rz;
      data[ptr + 3] = sc; data[ptr + 4] = sc; data[ptr + 5] = sc * 0.38;
      data[ptr + 6] = q[0]; data[ptr + 7] = q[1]; data[ptr + 8] = q[2]; data[ptr + 9] = q[3];
      data[ptr + 10] = cr; data[ptr + 11] = cg; data[ptr + 12] = cb;
      data[ptr + 13] = 0.88 * (1.0 - 0.32 * energy);
      data[ptr + 14] = rnx; data[ptr + 15] = rny; data[ptr + 16] = rnz;
      ptr += 17;
    }

    // 2. Cranium, hair, neck, shoulders
    for (let i = 0; i < this.cloud.shellPts.length; i++) {
      const sp = this.cloud.shellPts[i];
      const swirl = energy * (0.35 + 0.55 * sp.seed);
      const px = sp.pos[0] + Math.sin(t * 2.2 + sp.seed * 25.0) * swirl;
      const py = sp.pos[1] + Math.cos(t * 1.7 + sp.seed * 19.0) * swirl;
      const pz = sp.pos[2] + Math.sin(t * 1.9 - sp.seed * 31.0) * swirl;

      // Neck & shoulders rotate slightly less than head for natural posture
      const follow = sp.region === 3 ? 0.25 : (sp.region === 2 ? 0.55 : 1.0);
      const rx = sp.pos[0] * (1 - follow) + rotPt(px, py, pz)[0] * follow;
      const ry = sp.pos[1] * (1 - follow) + rotPt(px, py, pz)[1] * follow;
      const rz = sp.pos[2] * (1 - follow) + rotPt(px, py, pz)[2] * follow;

      const q = normalToQuat(sp.norm[0], sp.norm[1], sp.norm[2]);
      const baseC = sp.region === 1 ? hairCol : (sp.region === 3 ? shCol : skinCol);
      const shadeVar = 0.88 + 0.24 * sp.seed;
      const sMul = 1.0 + 0.65 * energy;

      data[ptr] = rx; data[ptr + 1] = ry; data[ptr + 2] = rz;
      data[ptr + 3] = sp.scale[0] * sMul; data[ptr + 4] = sp.scale[1] * sMul; data[ptr + 5] = sp.scale[2] * sMul;
      data[ptr + 6] = q[0]; data[ptr + 7] = q[1]; data[ptr + 8] = q[2]; data[ptr + 9] = q[3];
      data[ptr + 10] = baseC[0] * shadeVar; data[ptr + 11] = baseC[1] * shadeVar; data[ptr + 12] = baseC[2] * shadeVar;
      data[ptr + 13] = sp.opacity * (1.0 - 0.38 * energy);
      data[ptr + 14] = sp.norm[0]; data[ptr + 15] = sp.norm[1]; data[ptr + 16] = sp.norm[2];
      ptr += 17;
    }

    // 3. Orbiting holographic aura Gaussians
    const auraTint = lerp3(memA.rim, memB.rim, blend);
    for (let i = 0; i < this.cloud.auraPts.length; i++) {
      const ap = this.cloud.auraPts[i];
      const ang = t * 0.22 * ap.speed + ap.phase;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const expand = 1.0 + 0.55 * energy;
      const px = (ap.base[0] * ca - ap.base[2] * sa) * expand;
      const py = ap.base[1] + Math.sin(t * ap.speed + ap.phase) * 0.14;
      const pz = (ap.base[0] * sa + ap.base[2] * ca) * expand;
      const sz = ap.size * (1.0 + 0.9 * energy);

      data[ptr] = px; data[ptr + 1] = py; data[ptr + 2] = pz;
      data[ptr + 3] = sz; data[ptr + 4] = sz; data[ptr + 5] = sz;
      data[ptr + 6] = 1; data[ptr + 7] = 0; data[ptr + 8] = 0; data[ptr + 9] = 0;
      data[ptr + 10] = auraTint[0]; data[ptr + 11] = auraTint[1]; data[ptr + 12] = auraTint[2];
      data[ptr + 13] = ap.opacity * (0.65 + 1.15 * energy);
      data[ptr + 14] = 0; data[ptr + 15] = 0; data[ptr + 16] = 1;
      ptr += 17;
    }
  }

  renderViewIntoAtlas(tileIdx, eye, target) {
    const gl = this.gl;
    const half = this.atlasSize / 2;
    const vx = (tileIdx % 2) * half;
    const vy = Math.floor(tileIdx / 2) * half;

    const view = mat4LookAt(eye, target, [0, 1, 0]);
    const fov = 36 * Math.PI / 180;
    const proj = mat4Perspective(fov, 1.0, 0.1, 20.0);
    const fy = (0.5 * half) / Math.tan(fov * 0.5);

    // Back-to-front depth sort in view space
    const raw = this.rawData;
    const keys = this.depthKeys;
    const ord = this.order;
    const v2 = view[2], v6 = view[6], v10 = view[10], v14 = view[14];
    for (let i = 0; i < this.N; i++) {
      const o = i * 17;
      keys[i] = raw[o] * v2 + raw[o + 1] * v6 + raw[o + 2] * v10 + v14;
      ord[i] = i;
    }
    ord.sort((a, b) => keys[a] - keys[b]);

    const sorted = this.sortedData;
    for (let i = 0; i < this.N; i++) {
      const src = ord[i] * 17;
      const dst = i * 17;
      for (let k = 0; k < 17; k++) sorted[dst + k] = raw[src + k];
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sorted);

    gl.viewport(vx, vy, half, half);
    gl.scissor(vx, vy, half, half);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.gsProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.gsProg, 'u_view'), false, view);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.gsProg, 'u_proj'), false, proj);
    gl.uniform2f(gl.getUniformLocation(this.gsProg, 'u_viewport'), half, half);
    gl.uniform2f(gl.getUniformLocation(this.gsProg, 'u_focal'), fy, fy);
    gl.uniform1f(gl.getUniformLocation(this.gsProg, 'u_rim_glow'), 0.42);
    gl.uniform1f(gl.getUniformLocation(this.gsProg, 'u_brightness'), 1.12);
    gl.uniform1f(gl.getUniformLocation(this.gsProg, 'u_contrast'), 1.14);
    gl.uniform1f(gl.getUniformLocation(this.gsProg, 'u_diffusion_energy'), this.diffusionEnergy || 0);

    gl.bindVertexArray(this.gsVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.N);
  }

  render() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.enable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);

    const target = [0, -0.08, -0.1];
    if (this.mode === 'pyramid4') {
      const r = this.dist;
      const views = [
        [0, -0.04, r],
        [r, -0.04, 0],
        [0, -0.04, -r],
        [-r, -0.04, 0],
      ];
      for (let i = 0; i < 4; i++) this.renderViewIntoAtlas(i, views[i], target);
    } else {
      const r = this.dist;
      const eye = [
        Math.sin(this.yaw) * Math.cos(this.pitch) * r,
        Math.sin(this.pitch) * r - 0.04,
        Math.cos(this.yaw) * Math.cos(this.pitch) * r,
      ];
      this.renderViewIntoAtlas(0, eye, target);
    }

    // Pass 2: Composite hologram onto fullscreen canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.compProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg, 'u_views_tex'), 0);
    gl.uniform1i(gl.getUniformLocation(this.compProg, 'u_mode'), this.mode === 'pyramid4' ? 0 : (this.mode === 'peppers_single' ? 1 : 2));
    gl.uniform2f(gl.getUniformLocation(this.compProg, 'u_window_size'), this.canvas.width, this.canvas.height);
    gl.uniform1i(gl.getUniformLocation(this.compProg, 'u_mirror_h'), this.mode === 'orbit3d' ? 0 : 1);
    gl.uniform1i(gl.getUniformLocation(this.compProg, 'u_invert_pyramid'), this.invertPyramid ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.compProg, 'u_center_gap'), 0.12);
    gl.uniform1f(gl.getUniformLocation(this.compProg, 'u_view_scale'), 0.96);
    gl.uniform1f(gl.getUniformLocation(this.compProg, 'u_diffusion_energy'), this.diffusionEnergy || 0);

    gl.bindVertexArray(this.compVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  exportPLY() {
    const N = this.N;
    const d = this.rawData;
    const SH_C0 = 0.28209479177387814;
    const lines = [
      'ply',
      'format ascii 1.0',
      `element vertex ${N}`,
      'property float x', 'property float y', 'property float z',
      'property float nx', 'property float ny', 'property float nz',
      'property float f_dc_0', 'property float f_dc_1', 'property float f_dc_2',
      'property float opacity',
      'property float scale_0', 'property float scale_1', 'property float scale_2',
      'property float rot_0', 'property float rot_1', 'property float rot_2', 'property float rot_3',
      'end_header',
    ];
    for (let i = 0; i < N; i++) {
      const o = i * 17;
      const op = Math.max(1e-4, Math.min(0.9999, d[o + 13]));
      const logitOp = Math.log(op / (1 - op));
      lines.push([
        d[o], d[o + 1], d[o + 2],
        d[o + 14], d[o + 15], d[o + 16],
        (d[o + 10] - 0.5) / SH_C0, (d[o + 11] - 0.5) / SH_C0, (d[o + 12] - 0.5) / SH_C0,
        logitOp,
        Math.log(Math.max(1e-4, d[o + 3])), Math.log(Math.max(1e-4, d[o + 4])), Math.log(Math.max(1e-4, d[o + 5])),
        d[o + 6], d[o + 7], d[o + 8], d[o + 9],
      ].map(v => v.toFixed(5)).join(' '));
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mirror-3dgs-${Date.now()}.ply`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    this.setStatus(`Exported ${N.toLocaleString()} 3D Gaussians to .PLY.`);
  }

  loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.fps = this.fps * 0.9 + (1 / dt) * 0.1;
    if (this.showHud) document.getElementById('hud-fps').textContent = this.fps.toFixed(1);

    this.sampleWebcamFace(now);
    this.updateCloud(now * 0.001, dt);
    this.render();
    requestAnimationFrame(ts => this.loop(ts));
  }
}

new MirrorApp().init().catch(err => {
  console.error(err);
  document.getElementById('status').textContent = `Initialization error: ${err.message || err}`;
});
