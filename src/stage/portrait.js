import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, Vector2, Vector3 } from 'three';
import { DITHER } from './paint.js';

/** The photo is cut into this many square cells. They are what it crumbles into. */
export const CELLS = new Vector2(56, 52);
/** Depth of the relief as a share of its height. */
const DEPTH = 0.224;

/** Rebuilds the height map from its second differences; the last bits mark which points belong to the figure. */
export function decodeRelief({ columns, rows, aspect, data }) {
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  const source = new DataView(bytes.buffer);
  const count = columns * rows;
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i += 1) heights[i] = source.getInt16(i * 2, true);
  for (let i = columns; i < count; i += 1) heights[i] += heights[i - columns];
  for (let i = 0; i < count; i += 1) if (i % columns) heights[i] += heights[i - 1];
  for (let i = 0; i < count; i += 1) heights[i] *= DEPTH / 1023;
  const inside = (i) => (bytes[count * 2 + (i >> 3)] >> (7 - (i & 7))) & 1;
  return { columns, rows, aspect, heights, inside };
}

/**
 * The relief as a mesh of the given height, standing on y = 0.
 * `step` leaves out rows and columns, for a portrait that is only seen from far away.
 */
export function reliefGeometry({ columns, rows, aspect, heights, inside }, height, step = 1) {
  const width = height * aspect;
  const pick = (count) => {
    const picked = [];
    for (let i = 0; i < count - 1; i += step) picked.push(i);
    picked.push(count - 1);
    return picked;
  };
  const across = pick(columns);
  const down = pick(rows);
  const at = (c, r) => heights[Math.min(rows - 1, Math.max(0, r)) * columns + Math.min(columns - 1, Math.max(0, c))];

  const count = across.length * down.length;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const normal = new Vector3();
  down.forEach((r, j) => {
    across.forEach((c, i) => {
      const n = j * across.length + i;
      const u = c / (columns - 1);
      const v = 1 - r / (rows - 1);
      positions.set([(u - 0.5) * width, v * height, at(c, r) * height], n * 3);
      uvs.set([u, v], n * 2);
      normal
        .set(
          ((at(c - 1, r) - at(c + 1, r)) * (columns - 1)) / (2 * aspect),
          ((at(c, r + 1) - at(c, r - 1)) * (rows - 1)) / 2,
          1,
        )
        .normalize();
      normals.set([normal.x, normal.y, normal.z], n * 3);
    });
  });

  // A quad stays when any point it covers belongs to the figure.
  const filled = (i, j) => {
    for (let r = down[j]; r <= down[j + 1]; r += 1) {
      for (let c = across[i]; c <= across[i + 1]; c += 1) if (inside(r * columns + c)) return true;
    }
    return false;
  };
  const index = [];
  for (let j = 0; j < down.length - 1; j += 1) {
    for (let i = 0; i < across.length - 1; i += 1) {
      if (!filled(i, j)) continue;
      const a = j * across.length + i;
      const b = a + across.length;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

export const PORTRAIT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uCells;
  uniform float uDissolve;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  // The moment a cell lets go as uDissolve rises: from the bottom up, with a ragged front.
  float release(vec2 cell) {
    return 0.05 + 0.9 * (cell.y + 0.5) / uCells.y + (hash(cell) - 0.5) * 0.24;
  }

  // The photo is stored premultiplied and gamma-encoded, which is what filters cleanly at the edges.
  vec4 photo(vec2 uv, float level) {
    vec4 texel = textureLod(uMap, uv, level);
    return vec4(pow(texel.rgb / max(texel.a, 0.004), vec3(2.2)), texel.a);
  }
`;

/** Uniforms the portrait shares with the squares it crumbles into. A `dissolve` below zero keeps it whole. */
export function portraitUniforms(photo, dissolve = -1) {
  return {
    uMap: { value: photo },
    uCells: { value: CELLS },
    uDissolve: { value: dissolve },
    uClock: { value: 0 },
  };
}

/** The photo as a relief. Cells near the dissolving edge turn into flat pixels just before they leave. */
export function portraitMaterial(shared, uniforms) {
  return new ShaderMaterial({
    transparent: true,
    uniforms: { ...shared, uSun: uniforms.uSun },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vFace;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vFace = mat3(modelMatrix) * normal;
        vec4 p = modelMatrix * vec4(position, 1.0);
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vFace;
      varying vec3 vWorld;
      uniform vec3 uSun;
      ${PORTRAIT}
      ${DITHER}
      void main() {
        vec2 cell = floor(vUv * uCells);
        float left = release(cell) - uDissolve;
        if (left < 0.0) discard;
        vec4 texel = texture2D(uMap, vUv);
        texel = vec4(pow(texel.rgb / max(texel.a, 0.004), vec3(2.2)), texel.a);
        if (left < 0.075) texel = photo((cell + 0.5) / uCells, 3.0);
        if (texel.a < 0.02) discard;

        // The photo already carries soft light. The relief adds the direction of this room's sun.
        vec3 n = normalize(vFace);
        float relight = 1.0 + 0.5 * (dot(n, uSun) - uSun.z);
        gl_FragColor = vec4(texel.rgb * relight, texel.a);
        #include <colorspace_fragment>
        gl_FragColor.rgb = dither(gl_FragColor.rgb);
      }
    `,
  });
}

/** The portrait as a small figure of the given height, for scenes that only show it from a distance. */
export function portraitFigure(kit, height, step = 3) {
  const geometry = reliefGeometry(decodeRelief(kit.assets.relief), height, step);
  return new Mesh(geometry, portraitMaterial(portraitUniforms(kit.assets.portrait), kit.uniforms));
}
