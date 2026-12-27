import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import { vertexColorMaterial, wallMaterial } from './paint.js';

/** Axis indices (fixed, u, v), which end of the box the face is on, and the direction it faces. */
const FACES = {
  bottom: { axes: [1, 0, 2], end: 'min', normal: [0, 1, 0] },
  top: { axes: [1, 0, 2], end: 'max', normal: [0, -1, 0] },
  left: { axes: [0, 2, 1], end: 'min', normal: [1, 0, 0] },
  right: { axes: [0, 2, 1], end: 'max', normal: [-1, 0, 0] },
  back: { axes: [2, 0, 1], end: 'min', normal: [0, 0, 1] },
};
const NAMES = Object.keys(FACES);
const CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/**
 * The inside of a box, seen from the front. Each face is a ring of four quads around a square
 * opening, so a hole in a wall is real geometry with clean, antialiased edges.
 */
export class Shell {
  constructor(uniforms) {
    this.uniforms = uniforms;
    this.positions = new BufferAttribute(new Float32Array(NAMES.length * 8 * 3), 3);
    const normals = new Float32Array(NAMES.length * 8 * 3);
    const index = [];

    NAMES.forEach((name, f) => {
      const { axes, normal } = FACES[name];
      const base = f * 8;
      for (let k = 0; k < 8; k += 1) normals.set(normal, (base + k) * 3);
      // The winding has to face into the room, whichever way the face's own axes run.
      const u = [0, 0, 0];
      const v = [0, 0, 0];
      u[axes[1]] = 1;
      v[axes[2]] = 1;
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const inward = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] > 0;
      for (let k = 0; k < 4; k += 1) {
        const next = (k + 1) % 4;
        const ring = [base + k, base + next, base + 4 + next, base + k, base + 4 + next, base + 4 + k];
        if (!inward) ring.reverse();
        index.push(...ring);
      }
    });

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('normal', new BufferAttribute(normals, 3));
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, wallMaterial(uniforms));
    // Walls come last, so only the parts that stay visible are painted.
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Fit the box to new corners. Every opening closes. */
  resize(min, max) {
    this.min = min;
    this.max = max;
    this.uniforms.uMin.value.fromArray(min);
    this.uniforms.uMax.value.fromArray(max);
    NAMES.forEach((name) => {
      const { axes, end } = FACES[name];
      const [fixed, u, v] = axes;
      const base = NAMES.indexOf(name) * 8;
      const plane = end === 'min' ? min[fixed] : max[fixed];
      CORNERS.forEach(([a, b], k) => {
        this.positions.setComponent(base + k, fixed, plane);
        this.positions.setComponent(base + k, u, a ? max[u] : min[u]);
        this.positions.setComponent(base + k, v, b ? max[v] : min[v]);
        this.positions.setComponent(base + 4 + k, fixed, plane);
      });
      this.open(name, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], 0);
    });
  }

  /** Cut a square opening into a face, centred on a world position. */
  open(name, center, half) {
    if (!FACES[name]) return;
    const [, u, v] = FACES[name].axes;
    const base = NAMES.indexOf(name) * 8;
    const fit = (axis, value) => Math.min(this.max[axis], Math.max(this.min[axis], value));
    CORNERS.forEach(([a, b], k) => {
      this.positions.setComponent(base + 4 + k, u, fit(u, center[u] + (a ? half : -half)));
      this.positions.setComponent(base + 4 + k, v, fit(v, center[v] + (b ? half : -half)));
    });
    this.positions.needsUpdate = true;
  }
}

/** The four short walls that join the opening in one room to the opening in the next. */
export class Sleeve {
  constructor(near, far) {
    this.positions = new BufferAttribute(new Float32Array(16 * 3), 3);
    const tints = new Float32Array(16 * 3);
    const index = [];
    for (let side = 0; side < 4; side += 1) {
      const base = side * 4;
      const light = [1, 0.93, 1.05, 0.93][side];
      for (let k = 0; k < 4; k += 1) {
        const color = k < 2 ? near : far;
        tints.set([color.r * light, color.g * light, color.b * light], (base + k) * 3);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('tint', new BufferAttribute(tints, 3));
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, vertexColorMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** `axis` is the direction of travel; `from` and `to` are the two wall planes on it. */
  place(axis, from, to, center, half) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (let side = 0; side < 4; side += 1) {
      const [a0, b0] = CORNERS[side];
      const [a1, b1] = CORNERS[(side + 1) % 4];
      const rows = [
        [from, a0, b0],
        [from, a1, b1],
        [to, a1, b1],
        [to, a0, b0],
      ];
      rows.forEach(([plane, a, b], k) => {
        const vertex = side * 4 + k;
        this.positions.setComponent(vertex, axis, plane);
        this.positions.setComponent(vertex, u, center[u] + (a ? half : -half));
        this.positions.setComponent(vertex, v, center[v] + (b ? half : -half));
      });
    }
    this.positions.needsUpdate = true;
  }
}
