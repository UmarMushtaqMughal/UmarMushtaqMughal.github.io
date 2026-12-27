import {
  CanvasTexture,
  ExtrudeGeometry,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  QuadraticBezierCurve3,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import etch from '../../assets/portrait-etch.json';
import { clamp, curve, easeIn, easeOut, hop, lerp, ramp, random, smooth, Spring, TAU } from '../../lib/math.js';
import { RED } from '../bit.js';
import { blinking, bustFigure } from '../bust/bust.js';
import { commit, put, putTurned } from '../kit.js';
import { Labels } from '../labels.js';
import { Miniatures } from '../miniatures.js';
import { DITHER } from '../paint.js';
import { addTraces } from '../traces.js';

/** The floorplan from the corner of the page, built in full. Its origin is the top of the base plate. */
const CHIP = { width: 11.2, depth: 7.6, columns: 7, gap: 0.14, block: 0.4, base: 0.34, rim: 0.42, ball: 0.15 };
const LID = { width: 11.5, depth: 7.9, height: 0.64 };
/** Height of the chip: overhead when the camera arrives, floating while it is built, then on the board. */
const HEIGHT = { overhead: 8.9, floating: 3.4, landed: CHIP.base + CHIP.ball };

/**
 * One block per room in story order, each arriving from its own one of ten directions.
 * `model` scales the models of a row: smaller in front, so the names behind them stay readable.
 */
const FLOORPLAN = [
  {
    depth: 1,
    model: 0.94,
    blocks: [
      { columns: 2, from: [0, 1, 0], word: 'UMAR' },
      { columns: 2, from: [-0.8, 0.1, -0.8], word: 'GIKI' },
      { columns: 3, from: [0.8, 0.1, -0.8], word: 'SKILLS' },
    ],
  },
  {
    depth: 1.25,
    model: 0.88,
    blocks: [
      { columns: 3, from: [-1, 0.1, 0], word: 'RISC-V' },
      { columns: 2, from: [0, 0.1, -1], word: 'NPU' },
      { columns: 2, from: [1, 0.1, 0], word: 'L2 CACHE' },
    ],
  },
  {
    depth: 1,
    model: 0.78,
    blocks: [
      { columns: 1, from: [-0.8, 0.1, 0.8], word: 'FIFO' },
      { columns: 3, from: [0, 0.2, 1], word: 'CRYPTO' },
      { columns: 2, from: [0.8, 0.1, 0.8], word: 'ACM' },
      { columns: 1, from: [0, -1, 0], word: 'YOU' },
    ],
  },
];

/** Shares of the lead. */
const POP = 0.3;
const ARRIVE = { first: 0.27, step: 0.05, length: 0.2 };
const LANDED = 0.92;
/** Share of the beat after which the wire is complete. */
const WIRED = 0.86;
/** Shares of the tail. */
const SHUT = 0.56;
const DROP = [0.68, 0.84];

const WIRE = { segments: 24, sides: 5 };

function placeBlocks() {
  const total = FLOORPLAN.reduce((sum, { depth }) => sum + depth, 0);
  const column = CHIP.width / CHIP.columns;
  const blocks = [];
  let z = -CHIP.depth / 2;
  FLOORPLAN.forEach((row) => {
    const depth = (CHIP.depth * row.depth) / total;
    let x = -CHIP.width / 2;
    row.blocks.forEach(({ columns, from, word }) => {
      const width = columns * column;
      blocks.push({
        x: x + width / 2,
        z: z + depth / 2,
        width: width - CHIP.gap,
        depth: depth - CHIP.gap,
        from: new Vector3(...from),
        model: row.model,
        word,
      });
      x += width;
    });
    z += depth;
  });
  return blocks;
}

/** A flat block with rounded corners and a small chamfer, standing on y = 0. */
function slab(width, depth, height, radius = 0.24, bevel = 0.05) {
  const [x, y, r] = [width / 2 - bevel, depth / 2 - bevel, radius];
  const shape = new Shape();
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  const geometry = new ExtrudeGeometry(shape, {
    depth: height - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  return geometry;
}

/** What the laser writes on the lid, white where it burns: the portrait in single dots, then the name. */
function engraving() {
  const unit = 128;
  const dot = 5;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(LID.width * unit);
  canvas.height = Math.round(LID.depth * unit);
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#fff';

  const left = 0.5 * unit;
  const tall = etch.height * dot;
  const top = (canvas.height - tall) / 2;
  const bits = Uint8Array.from(atob(etch.bits), (character) => character.charCodeAt(0));
  for (let i = 0; i < etch.width * etch.height; i += 1) {
    if (!((bits[i >> 3] >> (7 - (i & 7))) & 1)) continue;
    pen.fillRect(left + (i % etch.width) * dot, top + Math.floor(i / etch.width) * dot, dot, dot);
  }

  // Every line fills the same width, and together they are as tall as the portrait.
  const x = left + etch.width * dot + 0.4 * unit;
  const span = canvas.width - x - 0.6 * unit;
  const lines = ['UMAR', 'MUSHTAQ', 'MUGHAL', 'RTL DESIGN ENGINEER', 'LAHORE, PAKISTAN'].map((text) => {
    pen.font = '880 100px Anybody';
    const size = (100 * span) / pen.measureText(text).width;
    pen.font = `880 ${size}px Anybody`;
    return { text, font: pen.font, height: pen.measureText('H').actualBoundingBoxAscent };
  });
  const gap = (tall - lines.reduce((sum, { height }) => sum + height, 0)) / (lines.length - 1);
  let y = top;
  lines.forEach(({ text, font, height }) => {
    y += height;
    pen.font = font;
    pen.fillText(text, x, y);
    y += gap;
  });

  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  return texture;
}

/** Engraved metal: pale where the laser went, with a band of light that travels across. */
function engravingMaterial() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uMap: { value: engraving() }, uSweep: { value: -1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D uMap;
      uniform float uSweep;
      ${DITHER}
      void main() {
        float ink = texture2D(uMap, vUv).r;
        float band = smoothstep(0.16, 0.0, abs(vUv.x + (vUv.y - 0.5) * 0.35 - uSweep));
        gl_FragColor = vec4(mix(vec3(0.6, 0.63, 0.67), vec3(1.0), band), max(ink * 0.94, band * 0.13));
        #include <colorspace_fragment>
        gl_FragColor.rgb = dither(gl_FragColor.rgb);
      }
    `,
  });
}

/** The bond wire: one arc from each block to the next, as separate curves and as one mesh. */
function bondWire(pads) {
  const arcs = pads.slice(1).map((to, i) => {
    const from = pads[i];
    const middle = new Vector3().addVectors(from, to).multiplyScalar(0.5);
    middle.y += 1.3 + from.distanceTo(to) * 0.55;
    return new QuadraticBezierCurve3(from, middle, to);
  });
  const tubes = arcs.map((arc) => new TubeGeometry(arc, WIRE.segments, 0.045, WIRE.sides));
  return { arcs, geometry: mergeGeometries(tubes) };
}

export const contact = {
  id: 'contact',
  exit: 'forward',
  size: { half: 17, height: 24, back: 10 },
  pool: [0, 1, 1, 13],
  sun: 0.6,
  lead: 1.5,
  beat: 1.5,
  tail: 1.5,
  /**
   * In the film: the balloon pops, a block lands on every half beat, the wire goes on at the same speed, the lid closes
   * on the first beat of the last bar, and the chip lands two beats later.
   */
  bars: 5,
  hits(cue) {
    const blocks = Array.from({ length: 10 }, (_, i) => [3 + i / 2, cue.in(ARRIVE.first + ARRIVE.length + i * ARRIVE.step)]);
    // The bit needs most of a hop to land, so the wire starts a little before the half beat.
    const wires = Array.from({ length: 10 }, (_, i) => [8.07 + i / 2, cue.beat(0) + (i / 9) * WIRED * cue.beatLength]);
    return [[2, cue.in(POP)], ...blocks, ...wires, [16, cue.out(SHUT)], [18, cue.out(DROP[1])]];
  },

  camera(cue, shot, view) {
    const tall = view.mode === 'tall';
    const size = tall ? [13.8, 10] : [13.6, 10.2];
    const beside = {
      wide: { width: 0.8, height: 0.7, x: 0.12, y: 0.16 },
      side: { width: 0.56, height: 0.84, x: 0.42, y: 0 },
      tall: { width: 0.94, height: 0.56, x: 0, y: 0.26 },
    }[view.mode];
    return [
      shot(cue.in(0.42), { focus: [0, 5.6, 0], size: [12.4, 7], yaw: -36, pitch: 11, frame: beside }),
      ...cue.holds(({ time, frame, end }) =>
        shot(time, { focus: [0, 3.9, 0], size, yaw: [-27, -11][end], pitch: [42, 52][end], frame }),
      ),
      shot(cue.out(0.42), { focus: [0, 4, 0], size: [15, 11.6], yaw: -9, pitch: 52, frame: cue.frame(0) }),
      shot(cue.out(1), { focus: [0, 0.9, 0], size, yaw: -16, pitch: 52, frame: cue.frame(0) }),
    ];
  },

  build(kit) {
    const palette = kit.assets.palette;
    const blocks = placeBlocks();
    kit.monument('UMAR', { size: 7.4, depth: 0.9, tracking: 0.08 });

    // The board: ten buses leave the place where the chip will land.
    const pulse = addTraces(
      kit,
      'floor',
      [
        { points: [[0, -4.5], [0, -10]], lanes: 4 },
        { points: [[3.6, -4.5], [3.6, -6], [7.6, -10]], lanes: 5 },
        { points: [[-3.6, -4.5], [-3.6, -6], [-7.6, -10]], lanes: 5 },
        { points: [[6.3, -1.6], [9.4, -1.6], [12, -4.2], [17, -4.2]], lanes: 6 },
        { points: [[-6.3, -1.6], [-9.4, -1.6], [-12, -4.2], [-17, -4.2]], lanes: 6 },
        { points: [[6.3, 1.8], [8.6, 1.8], [11, 4.2], [17, 4.2]], lanes: 6 },
        { points: [[-6.3, 1.8], [-8.6, 1.8], [-11, 4.2], [-17, 4.2]], lanes: 6 },
        { points: [[4.2, 4.5], [4.2, 6.4], [8.6, 10.8], [17, 10.8]], lanes: 5 },
        { points: [[-4.2, 4.5], [-4.2, 6.4], [-8.6, 10.8], [-17, 10.8]], lanes: 5 },
        { points: [[0, 4.5], [0, 7], [2, 9], [2, 22]], lanes: 5 },
      ],
      { light: RED, speed: 7 },
    );

    const chip = new Group();
    kit.group.add(chip);
    const ink = '#14181d';
    const outer = [CHIP.width + 2 * CHIP.rim, CHIP.depth + 2 * CHIP.rim];
    const base = kit.mesh(slab(...outer, CHIP.base), kit.paint({ color: '#1b2027', gloss: 0.06 }), { parent: chip });
    base.position.y = -CHIP.base;

    // Gold contacts around the edge, and the solder balls the camera sees first, from below.
    const spots = [];
    const along = (count, length, put2) => {
      for (let i = 0; i < count; i += 1) put2(((i + 0.5) / count - 0.5) * length);
    };
    along(28, CHIP.width, (x) => spots.push([x, outer[1] / 2 - 0.15, 0.2, 0.17], [x, 0.15 - outer[1] / 2, 0.2, 0.17]));
    along(19, CHIP.depth, (z) => spots.push([outer[0] / 2 - 0.15, z, 0.17, 0.2], [0.15 - outer[0] / 2, z, 0.17, 0.2]));
    const gold = kit.paint({ color: '#d9a23a', gloss: 0.5, metal: 0.7, self: 0.25 });
    const contacts = kit.swarm(kit.cube(), gold, spots.length, { shadows: [], parent: chip });
    spots.forEach(([x, z, sx, sz], i) => put(contacts, i, x, 0.005, z, sx, 0.03, sz));
    const grid = [20, 13];
    const ball = new SphereGeometry(CHIP.ball, 10, 3, 0, TAU, Math.PI / 2, Math.PI / 2);
    const balls = kit.swarm(ball, gold, grid[0] * grid[1], { shadows: [], parent: chip });
    for (let i = 0; i < grid[0] * grid[1]; i += 1) {
      const x = ((i % grid[0]) - (grid[0] - 1) / 2) * 0.56;
      const z = (Math.floor(i / grid[0]) - (grid[1] - 1) / 2) * 0.58;
      put(balls, i, x, -CHIP.base, z, 1);
    }

    const floorplan = kit.swarm(kit.cube(), kit.paint({ gloss: 0.1, self: 0.25 }), blocks.length, { parent: chip });
    blocks.forEach((_, i) => floorplan.setColorAt(i, i === 7 ? palette[i].light : palette[i].wall));
    const labels = new Labels(kit, blocks.map(({ word }) => word), blocks.length, { parent: chip });
    blocks.forEach((_, i) => labels.mesh.setColorAt(i, palette[i].ink));

    const miniatures = new Miniatures(kit, chip);
    const { figure, bust } = bustFigure(kit, 1.72);
    chip.add(figure);
    const springs = blocks.map(() => new Spring({ stiffness: 150, damping: 10 }));

    // Where the red bit touches down on each block. The last one is the free place in the middle.
    const pads = blocks.map(({ x, z, width, depth, word }) =>
      word === 'YOU'
        ? new Vector3(x, CHIP.block, z - 0.12)
        : new Vector3(x + width / 2 - 0.34, CHIP.block, z + depth / 2 - 0.34),
    );
    const { arcs, geometry } = bondWire(pads);
    const wire = kit.mesh(geometry, kit.paint({ color: RED, gloss: 0.3, self: 0.4 }), { parent: chip });

    const lid = new Group();
    chip.add(lid);
    kit.mesh(slab(LID.width, LID.depth, LID.height, 0.2, 0.07), kit.paint({ color: ink, gloss: 0.035 }), { parent: lid });
    const marking = new Mesh(new PlaneGeometry(LID.width, LID.depth), engravingMaterial());
    marking.rotation.x = -Math.PI / 2;
    marking.position.y = LID.height + 0.004;
    lid.add(marking);
    const corner = new Vector3(LID.width / 2 - 0.62, LID.height, LID.depth / 2 - 0.6);

    // What is left of the balloon.
    const next = random(41);
    const shreds = Array.from({ length: 26 }, () => {
      const angle = next() * TAU;
      const height = next() * 2 - 0.7;
      const push = 2.5 + next() * 4;
      return {
        velocity: new Vector3(Math.cos(angle) * push, height * push * 0.7, Math.sin(angle) * push),
        spin: (next() - 0.5) * 20,
        size: 0.16 + next() * 0.2,
      };
    });
    const burst = kit.swarm(new PlaneGeometry(1, 1), kit.paint({ color: RED, self: 0.6, sides: true }), shreds.length);
    const burstAt = new Vector3(0, 7.1, 2.9);

    // The bit's way from below the chip, around its front edge, to the first block.
    const detour = curve(
      [0, POP, 0.44, 0.62, 0.8, 1],
      [
        [0, 1.6, 3.4],
        [0, HEIGHT.overhead - CHIP.base - CHIP.ball - 3.86, 2.9],
        [-1.4, 3.7, 6.4],
        [-4.6, 7.8, 6.6],
        [-5, 7.4, 1.6],
        [-5, 7, 0],
      ],
    );
    const way = new Vector3();
    const jump = new QuadraticBezierCurve3(new Vector3(), new Vector3(), new Vector3());
    let travel = 0;
    let since = 0;
    let running = 0;

    return {
      update({ clock, dt, lead, through, tail, pointer }) {
        since = lead > POP ? since + dt : 0;
        running = tail >= DROP[1] ? running + dt : 0;
        pulse(running, running > 0);

        const drop = easeIn(ramp(...DROP, tail), 2);
        const bounce = hop(ramp(DROP[1], 0.94, tail)) * 0.14;
        const overhead = lerp(HEIGHT.overhead, HEIGHT.floating, smooth(0.25, 0.95, lead));
        const press = hop(ramp(SHUT - 0.02, SHUT + 0.08, tail)) * 0.24;
        const calm = 1 - drop;
        chip.position.y = lerp(overhead, HEIGHT.landed, drop) + bounce - press + Math.sin(clock * 0.9) * 0.07 * calm;
        chip.rotation.set(Math.sin(clock * 0.6) * 0.012 * calm, Math.sin(clock * 0.27) * 0.05 * calm, 0);
        chip.updateMatrix();
        balls.visible = lead < 0.95;

        // The red bit wires the blocks together, one hop after the other.
        travel = (blocks.length - 1) * ramp(0, WIRED, through);

        const packed = tail >= SHUT;
        blocks.forEach((block, i) => {
          const start = ARRIVE.first + i * ARRIVE.step;
          const f = ramp(start, start + ARRIVE.length, lead);
          const away = 1 - easeOut(f, 2.6);
          const { x, z, width, depth, from, model } = block;
          const above = 0.9 * (1 - smooth(0.7, 1, f));
          const size = f > 0 ? 1 : 1e-4;
          const [bx, by, bz] = [x + from.x * away * 17, above + from.y * away * 17, z + from.z * away * 17];
          putTurned(
            floorplan,
            i,
            bx,
            by + CHIP.block / 2,
            bz,
            away * 5 * (from.z || 0.6),
            away * 3,
            away * -5 * from.x,
            width * size,
            CHIP.block * size,
            depth * size,
          );

          const visited = clamp((travel - i) / 0.55);
          const grown = springs[i].step(f >= 1 && tail < 0.14 + i * 0.012 ? 1 : 0, dt);
          const size2 = Math.max(0, grown) * (1 + 0.2 * hop(visited));
          miniatures.pose(i, bx, by + CHIP.block, bz - 0.2, packed ? 0 : size2 * model, clock);
          if (i === 0) {
            figure.position.set(bx, by + CHIP.block, bz - 0.6);
            figure.scale.setScalar(Math.max(packed ? 0 : size2 * model, 1e-4));
          }
          const wide = width > 2;
          const cell = wide ? 0.66 : 0.5;
          const printed = f >= 1 ? Math.min(1, Math.max(0, grown * 2)) : 0;
          labels.set(
            i,
            i,
            block.word === 'YOU' ? x : x - width / 2 + cell + (wide ? 0.02 : 0),
            CHIP.block + 0.012,
            z + depth / 2 - (wide ? 0.34 : 0.3),
            cell * printed,
            -Math.PI / 2,
          );
        });
        commit(floorplan);
        labels.commit();
        miniatures.commit();
        const look = Math.sin(clock * 0.45) * 16 + pointer.x * 18;
        bust.setPose({ yaw: look, pitch: 9, gaze: [look * 0.4, 5], blink: blinking(clock), breath: 0.5 + 0.5 * Math.sin(clock * 1.3) });

        const drawn = lead >= LANDED ? travel : 0;
        geometry.setDrawRange(0, Math.floor(drawn * WIRE.segments) * WIRE.sides * 6);
        wire.scale.y = lerp(1, 0.02, smooth(0.2, 0.36, tail));
        wire.position.y = CHIP.block * (1 - wire.scale.y);
        wire.visible = drawn > 0 && !packed;

        // The lid floats in from above, hesitates, and closes.
        const near = easeOut(ramp(0.02, 0.36, tail), 2.2);
        const shut = easeIn(ramp(0.44, SHUT, tail), 2.4);
        lid.visible = tail > 0.02;
        lid.position.set(0, lerp(16, 2.3, near) * (1 - shut), lerp(-3, 0.3, near) * (1 - shut));
        lid.rotation.set(lerp(1.15, 0.3, near) * (1 - shut), 0, 0);
        marking.material.uniforms.uSweep.value = running > 0 ? ((running * 0.42) % 2.4) - 0.4 : lerp(1.6, -0.4, near);

        burst.visible = since > 0 && since < 2;
        if (burst.visible) {
          const slow = (1 - Math.exp(-2.4 * since)) / 2.4;
          shreds.forEach(({ velocity, spin, size }, i) => {
            putTurned(
              burst,
              i,
              burstAt.x + velocity.x * slow,
              Math.max(0.03, burstAt.y + velocity.y * slow - 3.2 * since * since),
              burstAt.z + velocity.z * slow,
              spin * since,
              spin * 0.6 * since,
              i,
              size * smooth(2, 1.2, since) + 1e-4,
            );
          });
          commit(burst);
        }
      },

      bit({ lead, tail, clock }, pose) {
        const { position, turn } = pose;
        pose.balloon = lead < POP ? 1 : 0;
        const [x, y, z] = detour(lead);
        position.set(x + Math.sin(clock * 1.4) * 0.12 * (1 - lead), y, z);
        pose.size = lerp(0.42, 0.34, smooth(0.6, LANDED, lead));
        turn.set(0, 0, 0);

        const half = pose.size / 2;
        if (lead > 0.6) {
          const hop9 = Math.min(Math.floor(travel), arcs.length - 1);
          const share = smooth(0, 0.86, travel - hop9);
          arcs[hop9].getPointAt(share, way);
          way.y += half;
          way.applyMatrix4(chip.matrix);
          position.lerp(way, smooth(0.62, LANDED, lead));
          turn.set(share * Math.PI, chip.rotation.y, 0);
        }

        // The last jump: out of the package before it closes, and into its corner as the mark for pin 1.
        if (tail > 0.28) {
          const f = ramp(0.28, 0.6, tail);
          jump.v0.copy(pads[pads.length - 1]);
          jump.v0.y += half;
          jump.v1.set(corner.x + 1.6, 7.4, corner.z + 4.4);
          jump.v2.copy(corner);
          const sink = smooth(0.6, 0.66, tail);
          jump.v2.y += lerp(half, 0.02 - half, sink);
          jump.getPoint(f, way);
          position.copy(way.applyMatrix4(chip.matrix));
          turn.set(f * Math.PI * 2, chip.rotation.y, 0);
          pose.size = lerp(0.34, 0.5, f);
        }
      },
    };
  },
};
