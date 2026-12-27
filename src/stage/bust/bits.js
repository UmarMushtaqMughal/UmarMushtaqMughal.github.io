import { BoxGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';
import { clamp } from '../../lib/math.js';
import { DITHER } from '../paint.js';
import { CELLS, CRUMBLE, STUDIO } from './shading.js';

/** Numbers for the cubes of the grid. The bust fits into 128 cubes along every axis, counted from its middle. */
const SIDE = 128;

/**
 * Finds every cube of the grid that the surface passes through, sorted from the bottom up.
 * Each one is a row of five numbers: its place in the grid, and a place in the texture for its colour.
 */
function surfaceCells(shapes) {
  const seen = new Uint8Array(SIDE ** 3);
  const cells = [];
  shapes.forEach((shape) => {
    const position = shape.getAttribute('position').array;
    const uv = shape.getAttribute('uv').array;
    const index = shape.getIndex().array;
    const visit = (x, y, z, u, v) => {
      const cx = Math.floor(x * CELLS);
      const cy = Math.floor(y * CELLS);
      const cz = Math.floor(z * CELLS);
      const key = ((cz + SIDE / 2) * SIDE + cy + SIDE / 4) * SIDE + cx + SIDE / 2;
      if (seen[key]) return;
      seen[key] = 1;
      cells.push([cx, cy, cz, u, v]);
    };
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
      const ax = position[a * 3];
      const ay = position[a * 3 + 1];
      const az = position[a * 3 + 2];
      const px = position[b * 3] - ax;
      const py = position[b * 3 + 1] - ay;
      const pz = position[b * 3 + 2] - az;
      const qx = position[c * 3] - ax;
      const qy = position[c * 3 + 1] - ay;
      const qz = position[c * 3 + 2] - az;
      const longest = Math.max(Math.abs(px), Math.abs(py), Math.abs(pz), Math.abs(qx), Math.abs(qy), Math.abs(qz));
      const steps = Math.min(16, Math.ceil(longest * CELLS * 2));
      for (let i = 0; i < steps; i += 1) {
        for (let j = 0; j < steps - i; j += 1) {
          const f = i / steps;
          const g = j / steps;
          visit(
            ax + px * f + qx * g,
            ay + py * f + qy * g,
            az + pz * f + qz * g,
            uv[a * 2] + (uv[b * 2] - uv[a * 2]) * f + (uv[c * 2] - uv[a * 2]) * g,
            uv[a * 2 + 1] + (uv[b * 2 + 1] - uv[a * 2 + 1]) * f + (uv[c * 2 + 1] - uv[a * 2 + 1]) * g,
          );
        }
      }
    }
  });
  return cells.sort((one, other) => one[1] - other[1]);
}

/**
 * One little cube per cell of the bust. They trickle off its lower edge, then spiral into the open die.
 * `rest` is how far the bust has crumbled while nothing moves, `target` where the cubes disappear.
 */
export class Bits {
  constructor(bust, { rest, target }) {
    const { skin, front, hair } = bust.model;
    const cells = surfaceCells([skin, front, hair]);
    this.rows = cells.map((cell) => cell[1]);
    const box = new BoxGeometry(1, 1, 1);
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setAttribute('position', box.getAttribute('position'));
    this.geometry.setAttribute('normal', box.getAttribute('normal'));
    this.geometry.setIndex(box.getIndex());
    this.geometry.setAttribute('cell', new InstancedBufferAttribute(new Float32Array(cells.flatMap((cell) => cell.slice(0, 3))), 3));
    this.geometry.setAttribute('spot', new InstancedBufferAttribute(new Float32Array(cells.flatMap((cell) => cell.slice(3))), 2));
    this.clock = { value: 0 };
    this.uniforms = bust.uniforms;
    this.mesh = new Mesh(
      this.geometry,
      new ShaderMaterial({
        uniforms: { ...bust.uniforms, uClock: this.clock, uTarget: { value: target } },
        vertexShader: /* glsl */ `
          attribute vec3 cell;
          attribute vec2 spot;
          varying vec3 vColor;
          varying vec3 vFace;
          varying vec3 vWorld;
          uniform sampler2D uMap;
          uniform vec3 uTarget;
          uniform float uClock;
          ${CRUMBLE}

          mat2 spin(float angle) {
            float c = cos(angle);
            float s = sin(angle);
            return mat2(c, s, -s, c);
          }

          void main() {
            vColor = pow(textureLod(uMap, spot, 3.5).rgb, vec3(2.2));
            float luck = chance(cell + 7.0);
            float moment = release(cell);
            float gone = uDissolve - moment;
            vec3 p = (cell + 0.5) / ${CELLS};

            // Resting: cubes at the lower edge fall slowly, over and over.
            float idle = 1.0 - smoothstep(${rest.toFixed(3)}, ${(rest + 0.05).toFixed(3)}, uDissolve);
            float loop = fract(uClock * (0.07 + 0.06 * luck) + luck * 7.0);
            p.y -= loop * loop * (0.8 + 1.6 * luck) * idle;
            p += vec3(luck - 0.5, 0.0, 0.5) * loop * 0.5 * idle;
            float size = mix(1.0, (1.0 - loop) * step(0.35, luck), idle);

            // Leaving: a spiral into the wafer.
            float flight = clamp((uDissolve - max(moment, ${rest.toFixed(3)})) / 0.42, 0.0, 1.0);
            float pull = pow(flight, 1.7);
            vec2 swirl = spin(pull * (2.4 + 2.0 * luck)) * (p.xy - uTarget.xy) * (1.0 - pull);
            p = vec3(uTarget.xy + swirl, mix(p.z + flight * (1.0 - flight) * (2.0 + 5.0 * luck), uTarget.z, pull));
            size *= mix(1.0, 0.45, flight) * (1.0 - step(0.999, flight)) * step(0.0, gone);

            float turn = (flight * 9.0 + loop * 3.0 * idle) * (luck - 0.5);
            vec3 q = position;
            vec3 n = normal;
            q.xy = spin(turn) * q.xy;
            n.xy = spin(turn) * n.xy;
            q.yz = spin(turn * 1.7) * q.yz;
            n.yz = spin(turn * 1.7) * n.yz;
            vFace = mat3(modelMatrix) * n;
            vec4 world = modelMatrix * vec4(p + q * size / ${CELLS}, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying vec3 vFace;
          varying vec3 vWorld;
          ${DITHER}
          ${STUDIO}
          void main() {
            vec3 n = normalize(vFace);
            float key = clamp((dot(n, uKey) + 0.15) / 1.15, 0.0, 1.0);
            vec3 lit = vColor * (uKeyColor * key * spot(vWorld) + around(n) * 1.4 + uRimColor * max(dot(n, uRim), 0.0) * 1.5);
            lit += uBitColor * (vColor + 0.03) * glow(vWorld, n, 0.3);
            gl_FragColor = vec4(expose(lit), 1.0);
            #include <colorspace_fragment>
            gl_FragColor.rgb = dither(gl_FragColor.rgb);
          }
        `,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  /** Only cubes that may have let go are drawn: they are sorted from the bottom up. */
  update(clock) {
    this.clock.value = clock;
    const highest = ((this.uniforms.uDissolve.value - 0.05 + 0.13) / 0.9) * 6.7 * CELLS;
    let low = 0;
    let high = this.rows.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.rows[middle] < highest) low = middle + 1;
      else high = middle;
    }
    this.geometry.instanceCount = clamp(low, 0, this.rows.length);
    this.mesh.visible = low > 0;
  }
}
