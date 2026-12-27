import { BoxGeometry, DynamicDrawUsage, Euler, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { lettering } from './lettering.js';
import { mark, mirrorMaterial, paint, shadowMaterial } from './paint.js';

const matrix = new Matrix4();
const position = new Vector3();
const scale = new Vector3();
const turn = new Quaternion();
const euler = new Euler();

/** Moves one instance without rotation. The fast path for thousands of cubes. */
export function put(mesh, index, x, y, z, sx, sy = sx, sz = sx) {
  const m = mesh.instanceMatrix.array;
  const o = index * 16;
  m[o] = sx;
  m[o + 1] = 0;
  m[o + 2] = 0;
  m[o + 3] = 0;
  m[o + 4] = 0;
  m[o + 5] = sy;
  m[o + 6] = 0;
  m[o + 7] = 0;
  m[o + 8] = 0;
  m[o + 9] = 0;
  m[o + 10] = sz;
  m[o + 11] = 0;
  m[o + 12] = x;
  m[o + 13] = y;
  m[o + 14] = z;
  m[o + 15] = 1;
}

/** Moves one instance with rotation, given as Euler angles in radians. */
export function putTurned(mesh, index, x, y, z, rx, ry, rz, sx, sy = sx, sz = sx) {
  position.set(x, y, z);
  scale.set(sx, sy, sz);
  turn.setFromEuler(euler.set(rx, ry, rz));
  matrix.compose(position, turn, scale);
  matrix.toArray(mesh.instanceMatrix.array, index * 16);
}

/** Tells the GPU that the instances (and optionally their colours) have changed. */
export function commit(mesh, colors = false) {
  mesh.instanceMatrix.needsUpdate = true;
  if (colors && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** Everything a room needs to build its objects in the room's own colours. */
export class Kit {
  constructor({ group, uniforms, colors, size, assets, view }) {
    this.group = group;
    this.uniforms = uniforms;
    this.colors = colors;
    this.size = size;
    this.assets = assets;
    this.view = view;
  }

  paint(options) {
    return paint(this.uniforms, options);
  }

  mark(options) {
    return mark(this.uniforms, options);
  }

  /** The same object drawn once more with another material. It follows every move of the original. */
  twin(object, material, geometry = object.geometry) {
    let twin;
    if (object.isInstancedMesh) {
      twin = new InstancedMesh(geometry, material, object.count);
      twin.instanceMatrix = object.instanceMatrix;
      twin.instanceColor = object.instanceColor;
    } else {
      twin = new Mesh(geometry, material);
    }
    twin.frustumCulled = false;
    object.add(twin);
    return twin;
  }

  /** Give an object hard shadows on the floor, on the back wall, or on both. A simpler shape can cast them. */
  shadow(object, surfaces = ['floor'], shape = object.geometry) {
    surfaces.forEach((surface) => this.twin(object, shadowMaterial(this.uniforms, surface), shape));
    return object;
  }

  /** Let the floor reflect an object. Call it after the object has got its colours. */
  mirror(object, options) {
    this.twin(object, mirrorMaterial(this.uniforms, options));
    return object;
  }

  mesh(geometry, material, { shadows = ['floor'], parent = this.group } = {}) {
    const mesh = new Mesh(geometry, material);
    this.shadow(mesh, shadows);
    parent.add(mesh);
    return mesh;
  }

  /** Many copies of one shape in a single draw call. */
  swarm(geometry, material, count, { shadows = ['floor'], parent = this.group } = {}) {
    const mesh = new InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.shadow(mesh, shadows);
    parent.add(mesh);
    return mesh;
  }

  cube() {
    return new BoxGeometry(1, 1, 1);
  }

  /** Letters as tall as a wall, standing just in front of it in almost the same colour. */
  monument(text, { size = 6, x = 0, y = 0, z = 0.9, depth = 0.8, tracking = 0.05, color = this.colors.letter } = {}) {
    const word = this.mesh(lettering(text, { size, depth, tracking }), this.paint({ color, gloss: 0.05 }), {
      shadows: ['back', 'floor'],
    });
    word.position.set(x, y, -this.size.back + z);
    return word;
  }
}
