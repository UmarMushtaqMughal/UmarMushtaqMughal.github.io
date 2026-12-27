/**
 * Reads the compact file that holds the bust. `tools/bust/packing.py` writes it.
 * Numbers take seven bits per byte; signed ones alternate 0, -1, 1, -2, 2 …
 */
function reader(text) {
  const bytes = Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  let at = 0;
  const next = () => {
    let value = 0;
    for (let size = 1; ; size *= 128) {
      const byte = bytes[at];
      at += 1;
      value += (byte & 127) * size;
      if (byte < 128) return value;
    }
  };
  const signed = () => {
    const value = next();
    return value % 2 ? -(value + 1) / 2 : value / 2;
  };
  return { next, signed };
}

export function readSigned(text, count) {
  const { signed } = reader(text);
  return Int32Array.from({ length: count }, signed);
}

export function readNumbers(text, count) {
  const { next } = reader(text);
  return Int32Array.from({ length: count }, next);
}

/** Undoes the prediction of every value from its left, upper and upper left neighbours, in place. */
export function sumGrid(values, columns, start = 0, count = values.length) {
  for (let i = start + columns; i < start + count; i += 1) values[i] += values[i - columns];
  for (let i = start; i < start + count; i += 1) if ((i - start) % columns) values[i] += values[i - 1];
  return values;
}

/**
 * Walks the mesh from triangle to triangle across shared edges, exactly as it was written.
 * A new corner completes the parallelogram of the triangle before it; the file only holds the difference.
 * The first `predicted` columns are coded that way, the others against the mean of the shared edge.
 */
export function unpackMesh({ vertices, triangles, streams }, predicted) {
  const walk = reader(streams[0]);
  const index = new Uint16Array(triangles * 3);
  const parents = new Int32Array(vertices * 3);
  let known = 0;
  let filled = 0;

  const visit = (p, q, opposite) => {
    const symbol = walk.next();
    if (symbol === 0) return -1;
    if (symbol > 1) return known - symbol + 1;
    parents.set([p, q, opposite], known * 3);
    known += 1;
    return known - 1;
  };

  while (filled < index.length) {
    const a = visit(-1, -1, -1);
    const b = visit(a, a, a);
    const c = visit(a, b, b);
    index.set([a, b, c], filled);
    filled += 3;
    const edges = [b, a, c, c, b, a, a, c, b];
    for (let head = 0; head < edges.length; head += 3) {
      const p = edges[head];
      const q = edges[head + 1];
      const tip = visit(p, q, edges[head + 2]);
      if (tip < 0) continue;
      index.set([p, q, tip], filled);
      filled += 3;
      edges.push(p, tip, q, tip, q, p);
    }
  }

  const columns = streams.slice(1).map((text, column) => {
    const { signed } = reader(text);
    const out = new Int32Array(vertices);
    for (let i = 0; i < vertices; i += 1) {
      const p = parents[i * 3];
      let guess = 0;
      if (p >= 0) {
        const edge = out[p] + out[parents[i * 3 + 1]];
        guess = column < predicted ? edge - out[parents[i * 3 + 2]] : edge >> 1;
      }
      out[i] = guess + signed();
    }
    return out;
  });
  return { index, columns };
}

/**
 * Smooth normals. With `weld`, vertices in the same place share one, so a texture seam does not show up as an edge.
 */
export function smoothNormals(position, index, weld = true) {
  const count = position.length / 3;
  const same = Uint32Array.from({ length: count }, (_, i) => i);
  if (weld) {
    const places = new Map();
    for (let i = 0; i < count; i += 1) {
      const key = `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`;
      if (!places.has(key)) places.set(key, i);
      same[i] = places.get(key);
    }
  }
  const sum = new Float32Array(count * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = same[index[t]] * 3;
    const b = same[index[t + 1]] * 3;
    const c = same[index[t + 2]] * 3;
    const ux = position[b] - position[a];
    const uy = position[b + 1] - position[a + 1];
    const uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a];
    const vy = position[c + 1] - position[a + 1];
    const vz = position[c + 2] - position[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    sum[a] += nx;
    sum[a + 1] += ny;
    sum[a + 2] += nz;
    sum[b] += nx;
    sum[b + 1] += ny;
    sum[b + 2] += nz;
    sum[c] += nx;
    sum[c + 1] += ny;
    sum[c + 2] += nz;
  }
  const normal = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const at = same[i] * 3;
    const length = Math.hypot(sum[at], sum[at + 1], sum[at + 2]) || 1;
    normal[i * 3] = sum[at] / length;
    normal[i * 3 + 1] = sum[at + 1] / length;
    normal[i * 3 + 2] = sum[at + 2] / length;
  }
  return normal;
}
