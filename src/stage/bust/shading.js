import { Color, DoubleSide, FrontSide, Matrix4, ShaderMaterial, Vector3, Vector4 } from 'three';
import { DITHER } from '../paint.js';

/** The bust is cut into cubes of this many per unit of length. They are what it crumbles into. */
export const CELLS = 7.76;
const HEIGHT = 6.7;

/**
 * The lights of a portrait studio: one large key light, one cool light from behind that draws the outline,
 * a little light from everywhere, and the red bit, which shines on whatever it passes.
 */
export function studioUniforms() {
  return {
    uKey: { value: new Vector3(0.6, 0.45, 0.66).normalize() },
    uKeyColor: { value: new Color(1, 1, 1) },
    uSpot: { value: new Vector4(0, 0, 0, 0) },
    uRim: { value: new Vector3(-0.75, 0.3, -0.6).normalize() },
    uRimColor: { value: new Color(0, 0, 0) },
    uSky: { value: new Color(0.2, 0.2, 0.2) },
    uGround: { value: new Color(0.1, 0.1, 0.1) },
    uBitAt: { value: new Vector3(0, -100, 0) },
    uBitColor: { value: new Color(0, 0, 0) },
    uShadow: { value: null },
    uShadowMatrix: { value: new Matrix4() },
  };
}

/** What moves: the turn of the head, the eyelids, the breath, and how far the bust has crumbled. */
export function poseUniforms(dissolve = -1) {
  return {
    uHead: { value: new Matrix4() },
    uBlink: { value: 0 },
    uBreath: { value: 0 },
    uDissolve: { value: dissolve },
  };
}

export const CRUMBLE = /* glsl */ `
  uniform float uDissolve;

  float chance(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  // Just before a part leaves it turns into blocks: flat sides that face along the axes.
  vec3 blocky(vec3 n) {
    vec3 a = abs(n);
    if (a.x > max(a.y, a.z)) return vec3(sign(n.x), 0.0, 0.0);
    return a.y > a.z ? vec3(0.0, sign(n.y), 0.0) : vec3(0.0, 0.0, sign(n.z));
  }

  // The moment a cube lets go as uDissolve rises: from the bottom up, with a ragged front.
  float release(vec3 cell) {
    return 0.05 + 0.9 * (cell.y + 0.5) / ${(HEIGHT * CELLS).toFixed(2)} + (chance(cell) - 0.5) * 0.24;
  }
`;

export const STUDIO = /* glsl */ `
  uniform vec3 uKey;
  uniform vec3 uKeyColor;
  uniform vec4 uSpot;
  uniform vec3 uRim;
  uniform vec3 uRimColor;
  uniform vec3 uSky;
  uniform vec3 uGround;
  uniform vec3 uBitAt;
  uniform vec3 uBitColor;

  #ifdef SHADOWS
    uniform highp sampler2DShadow uShadow;
    uniform mat4 uShadowMatrix;
    const vec2 TAPS[8] = vec2[8](
      vec2(-0.33, -0.39), vec2(0.85, -0.25), vec2(-0.09, 0.93), vec2(0.34, 0.29),
      vec2(-0.92, 0.29), vec2(0.20, -0.88), vec2(-0.62, -0.77), vec2(0.71, 0.66)
    );
  #endif

  // The key light is aimed: full strength within a radius around uSpot.xyz, fading out over twice that.
  float spot(vec3 world) {
    if (uSpot.w <= 0.0) return 1.0;
    vec3 d = world - uSpot.xyz;
    float off = length(d - uKey * dot(d, uKey));
    return mix(1.0, 0.14, smoothstep(uSpot.w * 0.7, uSpot.w * 2.4, off));
  }

  // Share of the key light that arrives: 0 in full shadow, 1 in the open, soft in between.
  float arriving(vec3 world, vec3 n) {
    #ifdef SHADOWS
      vec3 p = (uShadowMatrix * vec4(world + n * 0.055, 1.0)).xyz;
      if (min(min(p.x, p.y), p.z) < 0.0 || max(max(p.x, p.y), p.z) > 1.0) return spot(world);
      float light = 0.0;
      #pragma unroll_loop_start
      for (int i = 0; i < 8; i++) {
        light += textureLod(uShadow, vec3(p.xy + TAPS[ i ] * 0.0050, p.z - 0.0026), 0.0);
      }
      #pragma unroll_loop_end
      return light / 8.0 * spot(world);
    #else
      return spot(world);
    #endif
  }

  // The same for hairs, which are too thin to show how soft a shadow is.
  float arrivingRough(vec3 world, vec3 n) {
    #ifdef SHADOWS
      vec3 p = (uShadowMatrix * vec4(world + n * 0.06, 1.0)).xyz;
      return textureLod(uShadow, vec3(p.xy, p.z - 0.003), 0.0) * spot(world);
    #else
      return spot(world);
    #endif
  }

  vec3 around(vec3 n) { return mix(uGround, uSky, n.y * 0.5 + 0.5); }

  // What a mirror sees in this studio: the softbox, the strip behind, and dim walls.
  vec3 mirrored(vec3 world, vec3 r) {
    float box = smoothstep(0.82, 0.90, dot(r, uKey));
    float strip = smoothstep(0.80, 0.92, dot(r, uRim));
    float bit = smoothstep(0.95, 0.99, dot(r, normalize(uBitAt - world)));
    return uKeyColor * box * 1.5 + uRimColor * strip * 1.4 + around(r) * 0.55 + uBitColor * bit * 0.35;
  }

  // Light of the red bit on a surface.
  float glow(vec3 world, vec3 n, float wrap) {
    vec3 d = uBitAt - world;
    float r2 = dot(d, d);
    return max((dot(n, d) * inversesqrt(r2) + wrap) / (1.0 + wrap), 0.0) / (0.5 + r2);
  }

  float sheen(float nh, float rough) {
    float a = rough * rough;
    float d = nh * nh * (a - 1.0) + 1.0;
    return a / (3.1416 * d * d);
  }

  // Bright parts roll off the way they do on film instead of clipping.
  vec3 expose(vec3 c) { return 1.0 - exp(-c * 1.12); }
`;

const FINISH = /* glsl */ `
  #include <colorspace_fragment>
  gl_FragColor.rgb = dither(gl_FragColor.rgb);
`;

/** Every part of the bust moves in this one place, so that its shadow moves with it. */
const MOVE = /* glsl */ `
  uniform mat4 uHead;
  uniform float uBlink;
  uniform float uBreath;
  #ifdef SKIN
    attribute vec3 lid;
  #endif
  #ifdef WORN
    attribute float open;
  #else
    attribute vec3 care;
  #endif

  vec3 moved(vec3 p) {
    #ifdef SKIN
      p += lid * uBlink;
      p = mix(p, (uHead * vec4(p, 1.0)).xyz, care.y);
    #endif
    // Breathing lifts the shoulders a little and widens the chest.
    float chest = smoothstep(3.0, 1.6, p.y);
    p.y += uBreath * 0.022 * (1.0 - 0.6 * chest);
    p.z += uBreath * 0.03 * chest * step(0.0, p.z);
    return p;
  }
`;

const RELIEF = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uRelief;
  const vec3 LUMA = vec3(0.3, 0.59, 0.11);
  const vec2 TEXEL = vec2(1.0 / 1536.0, 1.0 / 1176.0);

  // Tilts the normal by the stored folds and by what the picture itself shows: pores, single hairs, threads.
  vec3 tilted(vec3 n, vec2 uv, vec3 texel, float folds, float fine) {
    vec2 at = vec2(uv.x * 0.5, uv.y);
    vec2 slope = (vec2(texture2D(uRelief, at).r, texture2D(uRelief, at + vec2(0.5, 0.0)).r) * 255.0 - 128.0) / 127.0 * folds;
    float here = dot(texel, LUMA);
    slope.x += (here - dot(texture2D(uMap, uv + vec2(TEXEL.x, 0.0)).rgb, LUMA)) * fine;
    slope.y += (here - dot(texture2D(uMap, uv + vec2(0.0, TEXEL.y)).rgb, LUMA)) * fine;
    vec3 px = dFdx(vWorld);
    vec3 py = dFdy(vWorld);
    vec2 ux = dFdx(uv);
    vec2 uy = dFdy(uv);
    vec3 a = cross(py, n);
    vec3 b = cross(n, px);
    vec3 along = a * ux.x + b * uy.x;
    vec3 up = a * ux.y + b * uy.y;
    float size = inversesqrt(max(max(dot(along, along), dot(up, up)), 1e-20));
    return normalize(n + (along * slope.x + up * slope.y) * size);
  }
`;

const VERTEX = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vRest;
  varying vec3 vFace;
  varying vec2 vUv;
  varying float vOpen;
  ${MOVE}
  void main() {
    vRest = position;
    vUv = uv;
    vec3 n = normal;
    #ifdef SKIN
      n = mix(n, mat3(uHead) * n, care.y);
    #endif
    #ifdef WORN
      vOpen = open;
    #else
      vOpen = care.x;
    #endif
    vFace = mat3(modelMatrix) * n;
    vec4 p = modelMatrix * vec4(moved(position), 1.0);
    vWorld = p.xyz;
    gl_Position = projectionMatrix * viewMatrix * p;
  }
`;

const HEAD = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vRest;
  varying vec3 vFace;
  varying vec2 vUv;
  varying float vOpen;
  ${DITHER}
  ${CRUMBLE}
  ${STUDIO}
  ${RELIEF}
`;

/** Skin: light enters it, spreads and comes out redder, so shadows have warm edges and the shine sits on top. */
export function skinMaterial(shared, { shadows = false } = {}) {
  return new ShaderMaterial({
    defines: { SKIN: 1, ...(shadows && { SHADOWS: 1 }) },
    uniforms: shared,
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `
      ${HEAD}
      void main() {
        float left = release(floor(vRest * ${CELLS})) - uDissolve;
        if (left < 0.0) discard;
        bool loose = left < 0.075;
        vec3 texel = loose ? textureLod(uMap, vUv, 3.5).rgb : texture2D(uMap, vUv).rgb;
        vec3 color = pow(texel, vec3(2.2));
        float hairy = smoothstep(0.42, 0.20, dot(texel, LUMA));
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 face = normalize(vFace);
        vec3 n = tilted(face, vUv, texel, 1.0, mix(2.6, 3.6, hairy));
        if (loose) n = blocky(face);
        vec3 below = normalize(mix(n, face, 0.7));

        float light = arriving(vWorld, face);
        vec3 spread = vec3(0.22, 0.11, 0.07);
        vec3 facing = vec3(dot(below, uKey), mix(dot(n, uKey), dot(below, uKey), 0.45), dot(n, uKey));
        vec3 key = clamp((facing + spread) / ((1.0 + spread) * (1.0 + 0.6 * spread)), 0.0, 1.0);
        key *= pow(vec3(light), vec3(0.84, 1.0, 1.05));
        vec3 open = pow(vec3(vOpen), vec3(0.95, 1.1, 1.15));

        vec3 lit = color * (uKeyColor * key + around(n) * open);
        float behind = clamp(dot(n, uRim) * 0.88 + 0.12, 0.0, 1.0);
        float edge = pow(1.0 - max(dot(n, view), 0.0), 3.0);
        lit += uRimColor * (color * behind + edge * behind * 0.6 * (1.0 - 0.4 * hairy)) * open;

        // Two layers of shine: a broad one from the skin, a tight one from the thin film of oil on it.
        vec3 h = normalize(view + uKey);
        float nh = max(dot(n, h), 0.0);
        float fresnel = 0.035 + 0.965 * pow(1.0 - max(dot(view, h), 0.0), 5.0);
        float shine = (sheen(nh, 0.50) * 0.6 + sheen(nh, 0.28) * 0.4) * fresnel;
        lit += uKeyColor * shine * max(dot(n, uKey), 0.0) * light * mix(3.0, 0.7, hairy) * vOpen;

        lit += uBitColor * (color + 0.05) * glow(vWorld, n, 0.2) * vOpen;
        gl_FragColor = vec4(expose(lit), 1.0);
        ${FINISH}
      }
    `,
  });
}

/** Shirt, waistcoat and tie. The tie is silk, which shines; everything else is matt with a soft bloom at the edges. */
export function clothMaterial(shared, { shadows = false } = {}) {
  return new ShaderMaterial({
    side: DoubleSide,
    defines: { WORN: 1, ...(shadows && { SHADOWS: 1 }) },
    uniforms: shared,
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `
      ${HEAD}
      void main() {
        float left = release(floor(vRest * ${CELLS})) - uDissolve;
        if (left < 0.0) discard;
        bool loose = left < 0.075;
        vec3 texel = loose ? textureLod(uMap, vUv, 3.5).rgb : texture2D(uMap, vUv).rgb;
        vec3 color = pow(texel, vec3(2.2));
        float silk = smoothstep(0.10, 0.24, texel.r - texel.g);
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 face = normalize(vFace) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 n = tilted(face, vUv, texel, 1.0, 2.2);
        if (loose) n = blocky(face);

        float light = arriving(vWorld, face);
        float key = clamp((dot(n, uKey) + 0.08) / 1.08, 0.0, 1.0) * light;
        float open = vOpen * (gl_FrontFacing ? 1.0 : 0.25);
        vec3 lit = color * (uKeyColor * key + around(n) * open);
        float behind = clamp(dot(n, uRim) * 0.8 + 0.2, 0.0, 1.0);
        float edge = pow(1.0 - max(dot(n, view), 0.0), 3.0);
        lit += uRimColor * (color * behind * 0.9 + edge * behind * 0.22) * open;
        lit += (color * 0.7 + 0.02) * uKeyColor * edge * key * 0.5;

        vec3 h = normalize(view + uKey);
        float shine = sheen(max(dot(n, h), 0.0), 0.42) * silk * 0.10;
        lit += uKeyColor * mix(vec3(1.0), color * 3.0, 0.6) * shine * key;
        lit += uBitColor * (color + 0.01) * glow(vWorld, n, 0.1);
        gl_FragColor = vec4(expose(lit), 1.0);
        ${FINISH}
      }
    `,
  });
}

/** One shared piece of lighting for hair: it shines in bands across its length instead of in spots. */
export const HAIR_LIGHT = /* glsl */ `
  float band(vec3 along, vec3 h, float power) {
    float c = dot(along, h);
    return smoothstep(-1.0, -0.2, c) * pow(sqrt(max(1.0 - c * c, 0.0)), power);
  }

  vec3 hairLight(vec3 color, vec3 along, vec3 n, vec3 view, float light, float open, float shift) {
    vec3 h = normalize(view + uKey);
    float wrap = clamp(dot(n, uKey) * 0.75 + 0.25, 0.0, 1.0);
    vec3 lit = color * (uKeyColor * wrap * light * 0.62 + around(n) * open);
    vec3 first = normalize(along + n * (shift - 0.12));
    vec3 second = normalize(along + n * (shift + 0.16));
    lit += uKeyColor * light * wrap * (band(first, h, 150.0) * vec3(0.040) + band(second, h, 34.0) * (color * 0.9 + 0.003));
    vec3 g = normalize(view + uRim);
    float behind = clamp(dot(n, uRim) * 0.7 + 0.3, 0.0, 1.0);
    float edge = pow(1.0 - max(dot(n, view), 0.0), 2.5);
    lit += uRimColor * behind * (band(first, g, 46.0) * 0.12 + edge * 0.16 + color) * open;
    return lit;
  }
`;

/** The volume of the hair. Single strands lie on top of it and hide its edge. */
export function hairMaterial(shared, { shadows = false } = {}) {
  return new ShaderMaterial({
    transparent: true,
    defines: shadows ? { SHADOWS: 1 } : {},
    uniforms: shared,
    vertexShader: /* glsl */ `
      attribute vec3 along;
      attribute float inside;
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      varying vec3 vAlong;
      varying vec2 vUv;
      varying float vInside;
      uniform float uBreath;
      void main() {
        vRest = position;
        vUv = uv;
        vInside = inside;
        vFace = mat3(modelMatrix) * normal;
        vAlong = mat3(modelMatrix) * along;
        vec4 p = modelMatrix * vec4(position + vec3(0.0, uBreath * 0.022, 0.0), 1.0);
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      varying vec3 vAlong;
      varying vec2 vUv;
      varying float vInside;
      ${DITHER}
      ${CRUMBLE}
      ${STUDIO}
      ${RELIEF}
      ${HAIR_LIGHT}
      void main() {
        float left = release(floor(vRest * ${CELLS})) - uDissolve;
        if (left < 0.0) discard;
        vec3 texel = texture2D(uMap, vUv).rgb;
        float tone = dot(texel, LUMA);
        // The edge of the hair is made of ends, not of a line.
        float cover = smoothstep(-0.10, 0.22, vInside + (tone - 0.14) * 1.6);
        if (cover < 0.02) discard;
        vec3 color = pow(texel, vec3(2.2));
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 face = normalize(vFace);
        vec3 n = tilted(face, vUv, texel, 1.0, 5.0);
        float light = arriving(vWorld, face);
        vec3 lit = hairLight(color, normalize(vAlong), n, view, light, 0.6 + 0.4 * smoothstep(0.0, 0.8, vInside), (tone - 0.14) * 1.6);
        lit += uBitColor * (color + 0.012) * glow(vWorld, n, 0.3);
        gl_FragColor = vec4(expose(lit), cover);
        ${FINISH}
      }
    `,
  });
}

/** Eyes: a white ball that is darker under the lids, a brown iris that lies a little behind the clear front, a sharp reflection. */
export function eyeMaterial(shared, { shadows = false } = {}) {
  return new ShaderMaterial({
    defines: shadows ? { SHADOWS: 1 } : {},
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vOut;
      varying vec3 vEye;
      varying vec3 vGaze;
      uniform float uBreath;
      void main() {
        vEye = position;
        vOut = mat3(modelMatrix) * normal;
        vGaze = mat3(modelMatrix) * vec3(0.0, 0.0, 1.0);
        vec4 p = modelMatrix * vec4(position, 1.0);
        p.y += uBreath * 0.022;
        vRest = vec3(0.0, 4.95, 0.0);
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vOut;
      varying vec3 vEye;
      varying vec3 vGaze;
      uniform mat4 uHead;
      ${DITHER}
      ${CRUMBLE}
      ${STUDIO}
      float streak(float x) {
        float i = floor(x);
        float f = fract(x);
        return mix(chance(vec3(i, 1.0, 7.0)), chance(vec3(i + 1.0, 1.0, 7.0)), f * f * (3.0 - 2.0 * f));
      }
      void main() {
        if (release(floor(vRest * ${CELLS})) - uDissolve < 0.0) discard;
        vec3 n = normalize(vOut);
        vec3 gaze = normalize(vGaze);
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 local = normalize(vEye);

        // The iris lies behind the cornea, so it shifts against its rim when seen from the side.
        vec3 sideways = view - gaze * dot(view, gaze);
        vec3 outward = n - gaze * dot(n, gaze);
        float disc = length(outward);
        vec2 flat2 = local.xy;
        float ring = length(outward - sideways * 0.055) / 0.385;
        float angle = atan(flat2.y, flat2.x);
        float fibres = streak(angle * 13.0 + 40.0) * 0.6 + streak(angle * 31.0 + 90.0) * 0.4;
        vec3 iris = mix(vec3(0.046, 0.021, 0.0095), vec3(0.013, 0.0065, 0.004), smoothstep(0.45, 1.0, ring));
        iris *= 0.62 + 0.75 * fibres;
        iris = mix(iris, vec3(0.062, 0.028, 0.011), smoothstep(0.62, 0.40, ring) * 0.5);
        iris = mix(vec3(0.002), iris, smoothstep(0.36, 0.42, ring));
        vec3 white = mix(vec3(0.40, 0.365, 0.345), vec3(0.33, 0.19, 0.165), smoothstep(0.42, 0.85, disc) * 0.8);
        float rim = smoothstep(0.90, 1.08, ring);
        vec3 color = mix(iris, white, rim);
        color *= 1.0 - 0.45 * smoothstep(0.16, 0.0, abs(ring - 0.98));

        // Shade from the lids, strongest under the upper one.
        vec3 up = normalize(mat3(uHead) * vec3(0.0, 1.0, 0.0));
        float height = dot(n, up);
        float lids = smoothstep(0.30, 0.02, height) * smoothstep(-0.46, -0.16, height);
        lids = mix(0.16, 1.0, lids) * smoothstep(0.80, 0.42, disc);

        float light = arriving(vWorld + n * 0.06, n);
        float key = clamp(dot(mix(n, gaze, 0.5 * (1.0 - rim)), uKey) * 0.8 + 0.2, 0.0, 1.0);
        vec3 lit = color * (uKeyColor * key * light + around(n) * 1.1 + uRimColor * 0.12) * lids;

        // The cornea bulges out and mirrors the lights.
        vec3 cornea = normalize(n + outward * 0.42 * smoothstep(1.15, 0.6, ring));
        vec3 r = reflect(-view, cornea);
        float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(cornea, view), 0.0), 5.0);
        float box = smoothstep(0.945, 0.965, dot(r, uKey));
        lit += (mirrored(vWorld, r) * fresnel * 0.9 + uKeyColor * box * 0.42 * light) * mix(0.35, 1.0, lids);
        // One small bright spot next to the pupil, on the side of the lamp: without it eyes look dead.
        vec3 lamp = uKey - view * dot(uKey, view);
        vec3 spark = normalize(view + 0.23 * normalize(lamp + up * 0.35));
        float awake = smoothstep(0.9958, 0.9976, dot(cornea, spark)) * smoothstep(-0.2, 0.3, dot(uKey, view));
        lit += uKeyColor * awake * (0.22 + 0.4 * light) * smoothstep(0.1, 0.4, lids);
        lit += uBitColor * color * glow(vWorld, n, 0.2) * lids;
        gl_FragColor = vec4(expose(lit), 1.0);
        ${FINISH}
      }
    `,
  });
}

/** Thin gold wire. Almost everything it shows is a reflection of the lights. */
export function metalMaterial(shared, { shadows = false } = {}) {
  return new ShaderMaterial({
    defines: shadows ? { SHADOWS: 1 } : {},
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      uniform float uBreath;
      void main() {
        vRest = position;
        vFace = mat3(modelMatrix) * normal;
        vec4 p = modelMatrix * vec4(position + vec3(0.0, uBreath * 0.022, 0.0), 1.0);
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      ${DITHER}
      ${CRUMBLE}
      ${STUDIO}
      void main() {
        if (release(floor(vRest * ${CELLS})) - uDissolve < 0.0) discard;
        vec3 n = normalize(vFace);
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 gold = vec3(0.92, 0.66, 0.46);
        float light = arriving(vWorld, n);
        vec3 r = reflect(-view, n);
        float broad = pow(max(dot(r, uKey), 0.0), 5.0);
        vec3 lit = gold * (mirrored(vWorld, r) * 0.8 + uKeyColor * (broad * 0.9 + 0.18 * max(dot(n, uKey), 0.0)) * light + uRimColor * 0.5 * max(dot(n, uRim), 0.0));
        lit += uBitColor * gold * glow(vWorld, n, 0.4) * 1.5;
        gl_FragColor = vec4(expose(lit), 1.0);
        ${FINISH}
      }
    `,
  });
}

/** Lenses add reflections and take a trace of light away. Their coating gives the reflections a green and violet tinge. */
export function lensMaterial(shared) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: FrontSide,
    premultipliedAlpha: true,
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      uniform float uBreath;
      void main() {
        vRest = position;
        vFace = mat3(modelMatrix) * normal;
        vec4 p = modelMatrix * vec4(position + vec3(0.0, uBreath * 0.022, 0.0), 1.0);
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      ${CRUMBLE}
      ${STUDIO}
      void main() {
        if (release(floor(vRest * ${CELLS})) - uDissolve < 0.0) discard;
        vec3 n = normalize(vFace);
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 r = reflect(-view, n);
        float fresnel = 0.035 + 0.965 * pow(1.0 - max(dot(n, view), 0.0), 5.0);
        vec3 coat = mix(vec3(0.55, 0.95, 0.72), vec3(0.78, 0.62, 1.0), smoothstep(0.75, 1.0, dot(n, view)));
        vec3 seen = mirrored(vWorld, r) * coat * fresnel * 0.6;
        float veil = 0.045 + fresnel * 0.4;
        gl_FragColor = vec4(expose(seen), veil);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= 0.9;
      }
    `,
  });
}

/** Draws a part as the key light sees it. Only the depth is kept. */
export function shadowCasterMaterial(shared, defines) {
  return new ShaderMaterial({
    side: DoubleSide,
    colorWrite: false,
    defines,
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vRest;
      ${MOVE}
      void main() {
        vRest = position;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(moved(position), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRest;
      ${CRUMBLE}
      void main() {
        if (release(floor(vRest * ${CELLS})) - uDissolve < 0.0) discard;
        gl_FragColor = vec4(1.0);
      }
    `,
  });
}
