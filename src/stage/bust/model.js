import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  ShapeUtils,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEG } from '../../lib/math.js';
import { readNumbers, readSigned, smoothNormals, sumGrid, unpackMesh } from './unpack.js';

const attribute = (values, size) => new BufferAttribute(values, size);

function geometry(index, attributes) {
  const shape = new BufferGeometry();
  shape.setIndex(new BufferAttribute(index instanceof Uint16Array ? index : new Uint16Array(index), 1));
  Object.entries(attributes).forEach(([name, [values, size]]) => shape.setAttribute(name, attribute(values, size)));
  return shape;
}

const interleave = (columns, scale) => {
  const out = new Float32Array(columns[0].length * columns.length);
  columns.forEach((column, c) => {
    for (let i = 0; i < column.length; i += 1) out[i * columns.length + c] = column[i] * scale;
  });
  return out;
};

/** Head and neck. `care` holds: how open the place is to light, how far it follows the head, how dense the beard is. */
function skin({ skin: packed, lids, step, uvStep }) {
  const { index, columns } = unpackMesh(packed, 5);
  const position = interleave(columns.slice(0, 3), step);
  const uv = interleave(columns.slice(3, 5), uvStep);
  const care = new Float32Array(packed.vertices * 3);
  for (let i = 0; i < packed.vertices; i += 1) {
    care[i * 3] = columns[5][i] / 63;
    care[i * 3 + 1] = columns[6][i] / 63;
    care[i * 3 + 2] = columns[7][i] / 15;
  }
  const lid = new Float32Array(packed.vertices * 3);
  const at = readNumbers(lids.at, lids.count);
  const move = readSigned(lids.move, lids.count * 3);
  let vertex = 0;
  for (let i = 0; i < lids.count; i += 1) {
    vertex += at[i];
    for (let axis = 0; axis < 3; axis += 1) lid[vertex * 3 + axis] = move[axis * lids.count + i] * step * 8;
  }
  return geometry(index, {
    position: [position, 3],
    normal: [smoothNormals(position, index), 3],
    uv: [uv, 2],
    care: [care, 3],
    lid: [lid, 3],
  });
}

/** The front of the clothes. It was measured from the photo, so its place in the picture follows from its place in space. */
function chest({ front, frontMap, photo, step }) {
  const { index, columns } = unpackMesh(front, 3);
  const position = interleave(columns.slice(0, 3), step);
  const open = Float32Array.from(columns[3], (value) => value / 63);
  const uv = new Float32Array(front.vertices * 2);
  const { x0, y0, x1, y1, left, top, width, height } = frontMap;
  for (let i = 0; i < front.vertices; i += 1) {
    const x = position[i * 3] / photo.scale + photo.pivot[0];
    const y = position[i * 3 + 1] / photo.scale + photo.pivot[1];
    const z = position[i * 3 + 2] / photo.scale + photo.pivot[2];
    const px = 512 - (photo.focal * x) / z;
    const py = 512 + (photo.focal * y) / z;
    uv[i * 2] = left + ((px - x0) / (x1 - x0)) * width;
    uv[i * 2 + 1] = top - ((py - y0) / (y1 - y0)) * height;
  }
  return geometry(index, {
    position: [position, 3],
    normal: [smoothNormals(position, index), 3],
    uv: [uv, 2],
    open: [open, 1],
  });
}

/** The back of the clothes: arcs from one outline of the front to the other. */
function back({ back: { rows, columns, grid }, backMap, step }) {
  const count = rows * columns;
  const values = readSigned(grid, count * 3);
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  for (let axis = 0; axis < 3; axis += 1) {
    sumGrid(values, columns, axis * count, count);
    for (let i = 0; i < count; i += 1) position[i * 3 + axis] = values[axis * count + i] * step;
  }
  const index = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < columns; c += 1) {
      const i = r * columns + c;
      const across = c === 0 ? 0 : c === columns - 1 ? 1 : 0.04 + (0.92 * (c - 1)) / (columns - 3);
      uv.set([backMap.left + across * backMap.width, backMap.top - (r / (rows - 1)) * backMap.height], i * 2);
      if (r < rows - 1 && c < columns - 1) index.push(i, i + 1, i + columns + 1, i, i + columns + 1, i + columns);
    }
  }
  return geometry(index, {
    position: [position, 3],
    normal: [smoothNormals(position, index), 3],
    uv: [uv, 2],
    open: [new Float32Array(count).fill(0.95), 1],
  });
}

/** The four stored points around a place, and how much each of them counts. */
const around = { i: 0, a: 0, b: 0, c: 0, d: 0 };

/**
 * The hair is stored on a disc: its middle is straight up, the distance from the middle is the angle away from up,
 * and the forehead is at the bottom. Every point holds how far the hair stands from the middle of the skull.
 */
export class Scalp {
  constructor({ hair, hairMap, step }) {
    const { size, reach, centre, flowSize } = hair;
    this.size = size;
    this.reach = reach * DEG;
    this.centre = new Vector3(...centre);
    this.map = hairMap;
    // How deep inside the hair every point lies: 0 is bare skin, 6 the hairline, 15 well inside.
    let depth = 0;
    this.depth = Float32Array.from(readSigned(hair.edge, size * size), (change) => (depth += change));
    const radius = sumGrid(readSigned(hair.radius, size * size), size);
    this.radius = Float32Array.from(radius, (value) => value * step);
    this.flowSize = flowSize;
    this.flowX = new Float32Array(flowSize * flowSize);
    this.flowY = new Float32Array(flowSize * flowSize);
    let angle = 0;
    readSigned(hair.flow, flowSize * flowSize).forEach((turn, i) => {
      angle += turn;
      this.flowX[i] = Math.cos((angle / 256) * 360 * DEG);
      this.flowY[i] = Math.sin((angle / 256) * 360 * DEG);
    });
  }

  locate(size, u, v) {
    const x = Math.min(size - 1.001, Math.max(0, ((u + 1) / 2) * (size - 1)));
    const y = Math.min(size - 1.001, Math.max(0, ((1 - v) / 2) * (size - 1)));
    const column = Math.floor(x);
    const row = Math.floor(y);
    const fx = x - column;
    const fy = y - row;
    around.i = row * size + column;
    around.a = (1 - fx) * (1 - fy);
    around.b = fx * (1 - fy);
    around.c = (1 - fx) * fy;
    around.d = fx * fy;
  }

  blend(table, size) {
    const { i, a, b, c, d } = around;
    return table[i] * a + table[i + 1] * b + table[i + size] * c + table[i + size + 1] * d;
  }

  /** Direction from the middle of the skull for a place on the disc. */
  direction(u, v, out) {
    const r = Math.hypot(u, v);
    const polar = r * this.reach;
    const ring = r < 1e-6 ? this.reach : Math.sin(polar) / r;
    return out.set(u * ring, Math.cos(polar), -v * ring);
  }

  /** A point of the hair's surface, raised by `lift`. */
  point(u, v, lift, out) {
    this.locate(this.size, u, v);
    const radius = this.blend(this.radius, this.size);
    return this.direction(u, v, out)
      .multiplyScalar(radius + lift)
      .add(this.centre);
  }

  /** The direction in which the hair grows, on the disc. */
  growth(u, v, out) {
    this.locate(this.flowSize, u, v);
    const x = this.blend(this.flowX, this.flowSize);
    const y = this.blend(this.flowY, this.flowSize);
    const length = Math.hypot(x, y) || 1;
    out[0] = x / length;
    out[1] = y / length;
    return out;
  }

  depthAt(u, v) {
    this.locate(this.size, u, v);
    return this.blend(this.depth, this.size);
  }

  /** The volume of the hair as a mesh. */
  shell() {
    const { size, map, depth } = this;
    const index = [];
    const number = new Int32Array(size * size).fill(-1);
    const used = [];
    const vertex = (i) => {
      if (number[i] < 0) number[i] = used.push(i) - 1;
      return number[i];
    };
    for (let r = 0; r < size - 1; r += 1) {
      for (let c = 0; c < size - 1; c += 1) {
        const i = r * size + c;
        if (Math.max(depth[i], depth[i + 1], depth[i + size], depth[i + size + 1]) <= 3) continue;
        const [a, b, d, e] = [vertex(i), vertex(i + size), vertex(i + size + 1), vertex(i + 1)];
        index.push(a, b, d, a, d, e);
      }
    }
    const count = used.length;
    const position = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const along = new Float32Array(count * 3);
    const inside = new Float32Array(count);
    const p = new Vector3();
    const q = new Vector3();
    const flow = [0, 0];
    used.forEach((i, k) => {
      const u = ((i % size) / (size - 1)) * 2 - 1;
      const v = 1 - (Math.floor(i / size) / (size - 1)) * 2;
      this.direction(u, v, p).multiplyScalar(this.radius[i]).add(this.centre).toArray(position, k * 3);
      this.growth(u, v, flow);
      this.point(u + flow[0] * 0.02, v + flow[1] * 0.02, 0, q)
        .sub(p)
        .normalize()
        .toArray(along, k * 3);
      uv[k * 2] = map.left + ((u + 1) / 2) * map.width;
      uv[k * 2 + 1] = map.top - ((1 - v) / 2) * map.height;
      inside[k] = (depth[i] - 6) / 9;
    });
    return geometry(index, {
      position: [position, 3],
      normal: [smoothNormals(position, index, false), 3],
      uv: [uv, 2],
      along: [along, 3],
      inside: [inside, 1],
    });
  }
}

const points = (flat) => Array.from({ length: flat.length / 3 }, (_, i) => new Vector3().fromArray(flat, i * 3));

/** The frame of the glasses as one mesh of bent wire. */
function frame({ glasses }) {
  const wire = (path, radius, segments, closed = false) => {
    const tube = new TubeGeometry(new CatmullRomCurve3(points(path), closed), segments, radius, 6, closed);
    tube.deleteAttribute('uv');
    return tube;
  };
  const parts = [
    ...glasses.rims.map((rim) => wire(rim, 0.0098, 72, true)),
    wire(glasses.bar, 0.0155, 16),
    wire(glasses.bridge, 0.0098, 16),
    ...glasses.arms.map((arm) => wire(arm, 0.0115, 26)),
    ...glasses.pads.map((pad) => {
      const drop = new SphereGeometry(0.03, 8, 6);
      drop.deleteAttribute('uv');
      return drop.scale(0.5, 1.25, 0.9).translate(...pad);
    }),
  ];
  const merged = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  return merged;
}

/** Two gently curved lenses that fill the rims. */
function lenses({ glasses }) {
  const AROUND = 56;
  const RINGS = 4;
  const position = [];
  const normal = [];
  const index = [];
  glasses.rims.forEach((rim) => {
    const outline = new CatmullRomCurve3(points(rim), true).getPoints(AROUND).slice(0, AROUND);
    if (ShapeUtils.area(outline) < 0) outline.reverse();
    const middle = outline.reduce((sum, p) => sum.add(p), new Vector3()).multiplyScalar(1 / AROUND);
    const start = position.length / 3;
    const p = new Vector3();
    for (let ring = 0; ring <= RINGS; ring += 1) {
      const share = ring / RINGS;
      outline.forEach((edge) => {
        p.copy(middle).lerp(edge, share);
        position.push(p.x, p.y, p.z + 0.03 * (1 - share * share));
        p.set((edge.x - middle.x) * share * 0.42, (edge.y - middle.y) * share * 0.42, 1).normalize();
        normal.push(p.x, p.y, p.z);
      });
    }
    for (let ring = 0; ring < RINGS; ring += 1) {
      for (let i = 0; i < AROUND; i += 1) {
        const a = start + ring * AROUND + i;
        const b = start + ring * AROUND + ((i + 1) % AROUND);
        index.push(a, b + AROUND, b, a, a + AROUND, b + AROUND);
      }
    }
  });
  return geometry(index, { position: [new Float32Array(position), 3], normal: [new Float32Array(normal), 3] });
}

/** Everything the bust is made of, built once from the file and shared by every scene that shows it. */
export function bustGeometry(file) {
  const scalp = new Scalp(file);
  return {
    file,
    scalp,
    skin: skin(file),
    front: chest(file),
    back: back(file),
    hair: scalp.shell(),
    frame: frame(file),
    lenses: lenses(file),
    eye: new SphereGeometry(1, 28, 18, 0, Math.PI, 0.45, Math.PI - 0.9),
    joint: new Vector3(...file.joint),
  };
}
