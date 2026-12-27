import { BufferAttribute, BufferGeometry, DoubleSide, ShaderMaterial, Vector3 } from 'three';
import { random, smooth } from '../../lib/math.js';
import { DITHER } from '../paint.js';
import { CELLS, CRUMBLE, HAIR_LIGHT, STUDIO } from './shading.js';

/** Collects curved ribbons, two vertices per point of the curve. */
class Ribbons {
  constructor(count, segments) {
    this.segments = segments;
    const vertices = count * (segments + 1) * 2;
    this.position = new Float32Array(vertices * 3);
    this.along = new Float32Array(vertices * 3);
    this.strand = new Float32Array(vertices * 3);
    this.index = [];
    this.used = 0;
  }

  /** `curve` is a list of points, `width` half of the widest place, `tone` how light the hair is. */
  add(curve, width, tone) {
    const direction = new Vector3();
    const first = this.used;
    curve.forEach((point, i) => {
      const before = curve[Math.max(0, i - 1)];
      const after = curve[Math.min(curve.length - 1, i + 1)];
      direction.subVectors(after, before).normalize();
      const t = i / (curve.length - 1);
      const taper = Math.min(1, 0.35 + t * 4) * (1 - t ** 2.6);
      for (const side of [-1, 1]) {
        point.toArray(this.position, this.used * 3);
        direction.toArray(this.along, this.used * 3);
        this.strand.set([side * width * taper, t, tone], this.used * 3);
        this.used += 1;
      }
      if (i > 0) {
        const a = first + (i - 1) * 2;
        this.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
  }

  finish() {
    const shape = new BufferGeometry();
    shape.setIndex(new BufferAttribute(new Uint32Array(this.index), 1));
    shape.setAttribute('position', new BufferAttribute(this.position.subarray(0, this.used * 3), 3));
    shape.setAttribute('along', new BufferAttribute(this.along.subarray(0, this.used * 3), 3));
    shape.setAttribute('strand', new BufferAttribute(this.strand.subarray(0, this.used * 3), 3));
    return shape;
  }
}

/** Hairs on the head. Each one starts somewhere on the scalp and follows the direction of growth. */
export function hairStrands(scalp, count) {
  const SEGMENTS = 7;
  const next = random(41);
  const ribbons = new Ribbons(count, SEGMENTS);
  const flow = [0, 0];
  for (let made = 0, tries = 0; made < count && tries < count * 40; tries += 1) {
    // Equal areas of the head get equal numbers of hairs. Every fourth one grows at the hairline around the face.
    const fringe = made % 4 === 0;
    const polar = Math.acos(1 - next() * 1.72);
    const turn = (fringe ? next() - 0.5 : next() * 2) * Math.PI;
    let u = (Math.sin(turn) * polar) / scalp.reach;
    let v = (-Math.cos(turn) * polar) / scalp.reach;
    const depth = scalp.depthAt(u, v);
    if (depth <= 6 || (fringe && depth > 9.5)) continue;
    const angle = (polar * 180) / Math.PI;
    const behind = v > 0 ? 1 : 0;
    const long = 0.92 - 0.62 * smooth(42, 82, angle) - 0.16 * smooth(88, 112, angle);
    const length = long * (0.55 + 0.6 * next()) * (1 - 0.35 * behind * smooth(60, 110, angle));
    const lift = (fringe ? 0.004 : -0.012) + 0.045 * next() * next();
    const stray = next() < 0.05 ? 0.05 + 0.10 * next() : 0.028 * next();
    const drift = (next() - 0.5) * 0.7;
    const curl = (next() - 0.5) * 0.5;
    const step = length / SEGMENTS / 3.35;
    const curve = [];
    for (let s = 0; s <= SEGMENTS; s += 1) {
      const t = s / SEGMENTS;
      const lifted = lift + stray * t * t - 0.02 * (1 - smooth(0, 0.18, t));
      curve.push(scalp.point(u, v, lifted, new Vector3()));
      scalp.growth(u, v, flow);
      const bend = (drift * (0.35 + t * 0.4) + curl * Math.sin(t * 5 + made)) * 0.6;
      const cos = Math.cos(bend);
      const sin = Math.sin(bend);
      u += (flow[0] * cos - flow[1] * sin) * step;
      v += (flow[0] * sin + flow[1] * cos) * step;
    }
    ribbons.add(curve, 0.0042 + 0.0036 * next(), 0.55 + next() * next() * 1.4);
    made += 1;
  }
  return ribbons.finish();
}

/** Hairs of the beard. They grow out of the skin wherever the photo shows a beard, denser where it is darker. */
export function beardStrands(skin, count) {
  const SEGMENTS = 3;
  const next = random(17);
  const position = skin.getAttribute('position').array;
  const normal = skin.getAttribute('normal').array;
  const care = skin.getAttribute('care').array;
  const index = skin.getIndex().array;
  const total = index.length / 3;
  const sums = new Float32Array(total);
  const [a, b, c, n, down, p] = Array.from({ length: 6 }, () => new Vector3());
  let sum = 0;
  for (let t = 0; t < total; t += 1) {
    const [i, j, k] = [index[t * 3], index[t * 3 + 1], index[t * 3 + 2]];
    const beard = (care[i * 3 + 2] + care[j * 3 + 2] + care[k * 3 + 2]) / 3;
    a.fromArray(position, i * 3);
    b.fromArray(position, j * 3).sub(a);
    c.fromArray(position, k * 3).sub(a);
    sum += b.cross(c).length() * Math.max(0, beard - 0.30) ** 1.4;
    sums[t] = sum;
  }
  const ribbons = new Ribbons(count, SEGMENTS);
  for (let made = 0; made < count; made += 1) {
    const aim = next() * sum;
    let low = 0;
    let high = total - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sums[middle] < aim) low = middle + 1;
      else high = middle;
    }
    let r = next();
    let s = next();
    if (r + s > 1) [r, s] = [1 - r, 1 - s];
    const weights = [1 - r - s, r, s];
    p.set(0, 0, 0);
    n.set(0, 0, 0);
    weights.forEach((weight, corner) => {
      const i = index[low * 3 + corner] * 3;
      p.addScaledVector(a.fromArray(position, i), weight);
      n.addScaledVector(a.fromArray(normal, i), weight);
    });
    n.normalize();
    // Beards grow downwards and a little forward, lying close to the skin. The moustache is combed to the sides.
    const lip = smooth(0.62, 0.46, Math.abs(p.x)) * smooth(4.02, 4.10, p.y) * smooth(4.42, 4.32, p.y);
    down.set((next() - 0.5) * 0.7 + Math.sign(p.x) * (lip * 1.5 - 0.12), -1 + 0.35 * lip, 0.35 + (next() - 0.5) * 0.4);
    down.addScaledVector(n, -down.dot(n)).normalize();
    const length = (0.045 + 0.07 * next()) * (1 - 0.45 * lip);
    const rise = 0.30 + 0.35 * next();
    const curve = Array.from({ length: SEGMENTS + 1 }, (_, i) => {
      const t = i / SEGMENTS;
      return p
        .clone()
        .addScaledVector(down, length * t)
        .addScaledVector(n, length * rise * (t - 0.62 * t * t) - 0.004);
    });
    ribbons.add(curve, 0.0026 + 0.0016 * next(), 0.55 + next() * next() * 1.1);
  }
  return ribbons.finish();
}

/** Ribbons that always turn their flat side to the camera and never get thinner than a pixel. */
export function strandMaterial(shared, { shadows = false } = {}) {
  return new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    defines: shadows ? { SHADOWS: 1 } : {},
    uniforms: shared,
    vertexShader: /* glsl */ `
      attribute vec3 along;
      attribute vec3 strand;
      uniform vec3 uCentre;
      uniform float uPixel;
      uniform float uBreath;
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      varying vec3 vAlong;
      varying vec3 vStrand;
      void main() {
        vRest = position;
        vec4 p = modelMatrix * vec4(position + vec3(0.0, uBreath * 0.022, 0.0), 1.0);
        vAlong = normalize(mat3(modelMatrix) * along);
        vec3 out_ = normalize(position - uCentre);
        vFace = mat3(modelMatrix) * normalize(out_ - along * dot(out_, along));
        vec3 view = cameraPosition - p.xyz;
        float away = length(view);
        float thin = uPixel * away * 0.62;
        float size = abs(strand.x);
        float drawn = max(size, thin * step(0.0001, size));
        p.xyz += normalize(cross(vAlong, view)) * sign(strand.x) * drawn;
        vStrand = vec3(strand.y, strand.z, clamp(size / max(drawn, 1e-5), 0.0, 1.0));
        vWorld = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vRest;
      varying vec3 vFace;
      varying vec3 vAlong;
      varying vec3 vStrand;
      ${DITHER}
      ${CRUMBLE}
      ${STUDIO}
      ${HAIR_LIGHT}
      void main() {
        if (release(floor(vRest * ${CELLS})) - uDissolve < 0.0) discard;
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 n = normalize(vFace);
        vec3 color = vec3(0.0205, 0.0160, 0.0140) * vStrand.y;
        float light = arrivingRough(vWorld, n);
        vec3 lit = hairLight(color, normalize(vAlong), n, view, light, 0.85, (vStrand.y - 1.0) * 0.12);
        lit += uBitColor * (color + 0.012) * glow(vWorld, n, 0.3);
        gl_FragColor = vec4(expose(lit), vStrand.z * smoothstep(0.0, 0.08, vStrand.x));
        #include <colorspace_fragment>
        gl_FragColor.rgb = dither(gl_FragColor.rgb);
      }
    `,
  });
}
