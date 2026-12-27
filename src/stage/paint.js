import {
  BackSide,
  Color,
  DoubleSide,
  FrontSide,
  LessDepth,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three';

/** Direction towards the one light. Every object and every shadow on the floor agrees on it. */
const SUN = new Vector3(-0.5, 1, 0.62).normalize();

/**
 * Uniforms that describe a room. Everything standing in a room shares these objects,
 * so walls, shadows and objects always pick up the same colours.
 */
export function roomUniforms(colors) {
  return {
    uWall: { value: colors.wall.clone() },
    uLight: { value: colors.light.clone() },
    uDeep: { value: colors.deep.clone() },
    uMin: { value: new Vector3() },
    uMax: { value: new Vector3() },
    uPool: { value: new Vector4(0, 5, 0, 11) },
    uGlow: { value: [new Vector4(0, 0, 0, 0), new Vector4(0, 0, 0, 0)] },
    uGlowColor: { value: [new Color(), new Color()] },
    uHole: { value: new Vector2() },
    uSun: { value: SUN },
    uSunPower: { value: colors.sun ?? 0.62 },
  };
}

const ROOM = /* glsl */ `
  uniform vec3 uWall;
  uniform vec3 uLight;
  uniform vec3 uDeep;
  uniform vec3 uMin;
  uniform vec3 uMax;
  uniform vec4 uPool;
  uniform vec4 uGlow[2];
  uniform vec3 uGlowColor[2];

  uniform vec2 uHole;

  // True inside one of the two square openings, where the wall itself is gone.
  bool inOpening(vec3 p) {
    vec3 a = abs(p - uGlow[0].xyz);
    vec3 b = abs(p - uGlow[1].xyz);
    return max(a.x, max(a.y, a.z)) < uHole.x || max(b.x, max(b.y, b.z)) < uHole.y;
  }

  vec3 corner(vec3 gap) { return exp(-max(gap, 0.0) * 0.55); }

  // Colour of a wall, floor or ceiling at a point: soft corners, one pool of light,
  // and light spilling in from the neighbouring room through its opening.
  vec3 roomShade(vec3 p, vec3 n) {
    vec3 along = 1.0 - abs(n);
    vec3 low = along * corner(p - uMin);
    vec3 high = along * corner(uMax - p);
    high.z = 0.0;
    vec3 shade = (1.0 - 0.36 * low) * (1.0 - 0.36 * high);
    vec3 toPool = p - uPool.xyz;
    float pool = exp(-dot(toPool, toPool) / (uPool.w * uPool.w));
    vec3 color = mix(uWall, uLight, 0.9 * pool);
    color = mix(uDeep, color, shade.x * shade.y * shade.z);
    for (int i = 0; i < 2; i++) {
      float reach = length(p - uGlow[i].xyz);
      color = mix(color, uGlowColor[i], uGlow[i].w * exp(-reach * 0.34));
    }
    return color;
  }
`;

const PLACE = /* glsl */ `
  mat4 worldMatrix() {
    #ifdef USE_INSTANCING
      return modelMatrix * instanceMatrix;
    #else
      return modelMatrix;
    #endif
  }

  vec3 worldNormal(mat4 world, vec3 n) {
    mat3 basis = mat3(world);
    vec3 size = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
    return basis * (n / max(size, vec3(1e-7)));
  }
`;

export const DITHER = /* glsl */ `
  // Half a step of noise keeps the large, slow gradients free of visible bands.
  vec3 dither(vec3 color) {
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    return color + (noise - 0.5) / 255.0;
  }
`;

const FINISH = /* glsl */ `
  #include <colorspace_fragment>
  gl_FragColor.rgb = dither(gl_FragColor.rgb);
`;

/** Walls, floor and ceiling. */
export function wallMaterial(uniforms) {
  return new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vFace;
      void main() {
        vWorld = position;
        vFace = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vFace;
      ${ROOM}
      ${DITHER}
      void main() {
        gl_FragColor = vec4(roomShade(vWorld, vFace), 1.0);
        ${FINISH}
      }
    `,
  });
}

/**
 * Matte paint with a studio softbox reflection.
 *
 * color   base colour, multiplied with the instance colour if there is one
 * gloss   strength of the softbox reflection
 * metal   0..1, tints the reflection with the base colour
 * self    0..1, how far the surface ignores the lighting
 */
export function paint(uniforms, { color = '#ffffff', gloss = 0.14, metal = 0, self = 0, sides = false } = {}) {
  return new ShaderMaterial({
    side: sides ? DoubleSide : FrontSide,
    uniforms: {
      ...uniforms,
      uColor: { value: new Color(color) },
      uGloss: { value: gloss },
      uMetal: { value: metal },
      uSelf: { value: self },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vFace;
      varying vec3 vTint;
      ${PLACE}
      void main() {
        mat4 world = worldMatrix();
        vec4 p = world * vec4(position, 1.0);
        vWorld = p.xyz;
        vFace = worldNormal(world, normal);
        vTint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor.rgb;
        #endif
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vFace;
      varying vec3 vTint;
      uniform vec3 uColor;
      uniform float uGloss;
      uniform float uMetal;
      uniform float uSelf;
      uniform vec3 uSun;
      uniform float uSunPower;
      ${ROOM}
      ${DITHER}

      // One wide softbox overhead and one tall strip on the left, as in a product photo.
      float softbox(vec3 r) {
        float overhead = smoothstep(0.62, 0.8, r.y) * smoothstep(0.62, 0.42, abs(r.x));
        float strip = smoothstep(0.2, 0.08, abs(r.x + 0.62)) * smoothstep(-0.35, 0.0, r.y) * step(0.0, r.z);
        return overhead + strip * 0.85;
      }

      void main() {
        vec3 n = normalize(vFace);
        #ifdef DOUBLE_SIDED
          if (!gl_FrontFacing) n = -n;
        #endif
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 base = uColor * vTint;

        float up = n.y * 0.5 + 0.5;
        vec3 bounce = mix(mix(uDeep, uWall, 0.35), uLight, up);
        float floorGap = clamp((vWorld.y - uMin.y) * 0.4, 0.0, 1.0);
        bounce *= mix(0.72, 1.0, floorGap);
        float sun = smoothstep(-0.12, 1.0, dot(n, uSun));
        vec3 lit = base * (bounce * 0.62 + vec3(uSunPower * sun));

        vec3 r = reflect(-view, n);
        float rim = pow(1.0 - max(dot(n, view), 0.0), 4.0);
        vec3 mirror = mix(uLight, base * 1.6, uMetal);
        lit += mirror * (softbox(r) * uGloss + rim * uGloss * 1.4);

        gl_FragColor = vec4(mix(lit, base, uSelf), 1.0);
        ${FINISH}
      }
    `,
  });
}

/**
 * A flat mark on a wall or on the floor, drawn as the surface colour itself moved towards `color`.
 * Used for engraved traces, so they sit in the room rather than on top of it.
 */
export function mark(uniforms, { color, amount = 0.5, face = [0, 0, 1] }) {
  return new ShaderMaterial({
    uniforms: {
      ...uniforms,
      uColor: { value: new Color(color) },
      uAmount: { value: amount },
      uFace: { value: new Vector3(...face) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vStrength;
      ${PLACE}
      void main() {
        vec4 p = worldMatrix() * vec4(position, 1.0);
        vWorld = p.xyz;
        vStrength = 1.0;
        #ifdef USE_INSTANCING_COLOR
          vStrength = instanceColor.r;
        #endif
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vStrength;
      uniform vec3 uColor;
      uniform float uAmount;
      uniform vec3 uFace;
      ${ROOM}
      ${DITHER}
      void main() {
        if (inOpening(vWorld)) discard;
        vec3 surface = roomShade(vWorld, uFace);
        gl_FragColor = vec4(mix(surface, uColor, uAmount * vStrength), 1.0);
        ${FINISH}
      }
    `,
  });
}

const SHADOW_FACE = { floor: new Vector3(0, 1, 0), back: new Vector3(0, 0, 1) };

/**
 * Hard shadow made by flattening an object onto the floor or the back wall along the sun direction.
 * It repeats the colour of the surface below, only darker, so overlapping parts never darken twice.
 */
export function shadowMaterial(uniforms, onto) {
  return new ShaderMaterial({
    side: DoubleSide,
    // Where shadows of one object overlap, one layer is enough.
    depthFunc: LessDepth,
    defines: onto === 'back' ? { ON_BACK: 1 } : {},
    uniforms: { ...uniforms, uFace: { value: SHADOW_FACE[onto] }, uStrength: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vAbove;
      uniform vec3 uSun;
      uniform vec3 uMin;
      uniform vec3 uMax;
      ${PLACE}
      void main() {
        vec3 p = (worldMatrix() * vec4(position, 1.0)).xyz;
        vAbove = p.y - uMin.y;
        #ifdef ON_BACK
          p -= uSun * (max(p.z - uMin.z, 0.0) / uSun.z);
          p.z = uMin.z + 0.02;
          p.xy = clamp(p.xy, uMin.xy, uMax.xy);
        #else
          p -= uSun * (max(p.y - uMin.y, 0.0) / uSun.y);
          p.y = uMin.y + 0.02;
          p.xz = clamp(p.xz, uMin.xz, uMax.xz);
        #endif
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vAbove;
      uniform vec3 uFace;
      uniform float uStrength;
      ${ROOM}
      ${DITHER}
      void main() {
        // Whatever has sunk into the floor casts no shadow.
        if (vAbove < -0.02 || inOpening(vWorld)) discard;
        vec3 surface = roomShade(vWorld, uFace);
        vec3 shaded = surface * mix(vec3(1.0), uDeep / max(uWall, vec3(0.004)), 0.8);
        gl_FragColor = vec4(mix(surface, shaded, uStrength), 1.0);
        ${FINISH}
      }
    `,
  });
}

/**
 * Reflection in a polished floor, painted onto the floor itself, so it needs no second pass.
 * Every vertex goes where its mirror image appears on the screen, but takes the depth of the floor
 * in front of it. A small part of its own depth is kept, to sort the reflection within itself.
 */
export function mirrorMaterial(uniforms, { color = '#ffffff', strength = 0.4 } = {}) {
  return new ShaderMaterial({
    side: BackSide,
    uniforms: { ...uniforms, uColor: { value: new Color(color) }, uStrength: { value: strength } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vFloor;
      varying vec3 vFace;
      varying vec3 vTint;
      uniform vec3 uMin;
      ${PLACE}
      void main() {
        mat4 world = worldMatrix();
        vWorld = (world * vec4(position, 1.0)).xyz;
        vFace = worldNormal(world, normal);
        vTint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor.rgb;
        #endif
        vec3 image = vec3(vWorld.x, 2.0 * uMin.y - vWorld.y, vWorld.z);
        float share = (cameraPosition.y - uMin.y) / max(cameraPosition.y - image.y, 0.001);
        vFloor = mix(cameraPosition, image, share);
        gl_Position = projectionMatrix * viewMatrix * vec4(image, 1.0);
        vec4 surface = projectionMatrix * viewMatrix * vec4(vFloor, 1.0);
        float depth = surface.z / surface.w - 0.01 * (1.0 - gl_Position.z / gl_Position.w);
        gl_Position.z = depth * gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vFloor;
      varying vec3 vFace;
      varying vec3 vTint;
      uniform vec3 uColor;
      uniform float uStrength;
      uniform vec3 uSun;
      uniform float uSunPower;
      ${ROOM}
      ${DITHER}
      void main() {
        vec3 surface = roomShade(vFloor, vec3(0.0, 1.0, 0.0));
        float sun = smoothstep(-0.12, 1.0, dot(normalize(vFace), uSun));
        vec3 lit = uColor * vTint * (0.3 + uSunPower * sun);
        float height = max(vWorld.y - uMin.y, 0.0);
        gl_FragColor = vec4(mix(surface, lit, uStrength * exp(-height * 0.2)), 1.0);
        ${FINISH}
      }
    `,
  });
}

/** Plain vertex colours, for the short tunnels between rooms. */
export function vertexColorMaterial() {
  return new ShaderMaterial({
    side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 tint;
      varying vec3 vTint;
      void main() {
        vTint = tint;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vTint;
      ${DITHER}
      void main() {
        gl_FragColor = vec4(vTint, 1.0);
        ${FINISH}
      }
    `,
  });
}
