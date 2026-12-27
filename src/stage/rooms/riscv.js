import { Color, ExtrudeGeometry, Path, Shape } from 'three';
import { hop, lerp, ramp, smooth } from '../../lib/math.js';
import { BEAT } from '../../lib/tempo.js';
import { commit, put, putTurned } from '../kit.js';
import { Labels } from '../labels.js';
import { lettering } from '../lettering.js';
import { addTraces } from '../traces.js';

const STAGES = ['IF', 'ID', 'EX', 'MEM', 'WB'];
const GATE = { outer: 2, inner: 1.5, y: 2.06 };
const RING = { x: 0, y: 5.15, radius: 3.5, scale: 0.56 };
/** The ALU inside the ring. The bit plugs into the notch between its two inputs, clear of the name. */
const ALU = { x: 0.2, notch: [-0.75, RING.y, 0.1] };
const TUNNEL = 1.3;
const PIPE = 2.85;

/** Seconds per clock: one long clock for a whole instruction, or short ones for one stage each. */
const LONG_CLOCK = BEAT * 8;
const SHORT_CLOCK = BEAT * 2;

/**
 * A loop of seven instructions. The branch at its end is taken, which costs one bubble.
 * `from` lists the stages that forward a result while the instruction is in EX.
 */
const LOOP = [
  { name: 'LW', from: [] },
  { name: 'ADD', from: [] },
  { name: 'SUB', from: [3, 4] },
  { name: 'XOR', from: [3, 4], red: true },
  { name: 'SW', from: [3] },
  { name: 'ADDI', from: [] },
  { name: 'BNE', from: [] },
  { name: '', from: [] },
];

/** A square frame with its opening along x. */
function gateGeometry() {
  const square = (path, half) => {
    path.moveTo(-half, -half);
    path.lineTo(half, -half);
    path.lineTo(half, half);
    path.lineTo(-half, half);
    path.closePath();
    return path;
  };
  const shape = square(new Shape(), GATE.outer - 0.04);
  shape.holes.push(square(new Path(), GATE.inner + 0.04));
  const geometry = new ExtrudeGeometry(shape, {
    depth: 0.92,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 1,
  });
  geometry.translate(0, 0, -0.46);
  geometry.rotateY(Math.PI / 2);
  return geometry;
}

/** The symbol for an arithmetic unit in every block diagram: a trapezoid with a notch between its two inputs. */
function aluGeometry() {
  const outline = [
    [-0.95, 1.4],
    [0.95, 0.72],
    [0.95, -0.72],
    [-0.95, -1.4],
    [-0.95, -0.46],
    [-0.42, 0],
    [-0.95, 0.46],
  ];
  const shape = new Shape();
  outline.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  const geometry = new ExtrudeGeometry(shape, { depth: 0.8, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 1 });
  geometry.translate(0, 0, -0.4);
  return geometry;
}

/** Evenly spaced points along a polyline. */
function spread(points, step) {
  const out = [];
  let left = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const length = Math.hypot(x1 - x0, y1 - y0);
    for (; left <= length; left += step) out.push([lerp(x0, x1, left / length), lerp(y0, y1, left / length)]);
    left -= length;
  }
  return out;
}

const inTunnel = (i) => (i - 2) * TUNNEL;
const inPipe = (i) => (i - 2) * PIPE;
const onRing = (i) => {
  const angle = Math.PI / 2 - (i * Math.PI * 2) / 5;
  return [RING.x + Math.cos(angle) * RING.radius, RING.y + Math.sin(angle) * RING.radius];
};

export const riscv = {
  id: 'riscv',
  exit: 'right',
  size: { half: 14, height: 12.5, back: 9 },
  pool: [2, 6.5, -9, 13],
  sun: 0.6,
  lead: 1.3,
  tail: 1.5,
  opening: { half: 1.9, before: [1.35, 0.75] },

  camera(cue, shot, view) {
    const tall = view.mode === 'tall';
    const single = { focus: [0, 2.5, 0], size: tall ? [7.6, 6.2] : [8.6, 7.4], yaw: [-54, -46], pitch: [17, 14] };
    const multi = { focus: [0, 5.45, 0], size: tall ? [9.3, 11] : [9.6, 11.8], yaw: [16, 5], pitch: [5, 4] };
    const pipe = { focus: [-0.4, 2.7, 0.6], size: tall ? [12.4, 7] : [14, 8.4], yaw: [-32, -40], pitch: [22, 17] };
    const poses = [single, multi, pipe];
    return [
      shot(cue.in(0.32), { focus: [-2, 2.3, 0], distance: 9.6, yaw: -87, pitch: 1 }),
      ...cue.holds(({ time, frame, beat, end }) => {
        const { focus, size, yaw, pitch } = poses[beat];
        return shot(time, { focus, size, yaw: yaw[end], pitch: pitch[end], frame });
      }),
      shot(cue.out(0.36), { focus: [-3.4, 2.1, 0], distance: 9.4, yaw: -86, pitch: 3 }),
      shot(cue.out(1), { focus: [20, 2.1, 0], distance: 7, yaw: -89 }),
    ];
  },

  build(kit) {
    const { colors } = kit;
    kit.monument('RISC-V', { size: 6.2, depth: 0.8, tracking: 0.06 });
    const pulse = addTraces(kit, 'floor', [
      { points: [[-14, 5.6], [-8, 5.6], [-6, 7.6], [14, 7.6]], lanes: 5 },
      { points: [[-14, -4.6], [6, -4.6], [8, -6.6], [14, -6.6]], lanes: 6 },
    ]);

    const white = new Color('#f2f5ff');
    const yellow = new Color('#ffd23d');
    const faint = colors.light.clone();
    const mix = new Color();

    // Five stages, and the four registers that separate them in the pipeline.
    const gates = kit.swarm(gateGeometry(), kit.paint({ gloss: 0.12, self: 0.62 }), 9, { shadows: ['floor', 'back'] });
    for (let i = 0; i < 9; i += 1) gates.setColorAt(i, i < 5 ? white : yellow);
    const signPaint = kit.paint({ color: white, gloss: 0.05, self: 0.68 });
    const signs = STAGES.map((word) =>
      kit.mesh(lettering(word, { size: 0.86, depth: 0.24, tracking: 0.05 }), signPaint, { shadows: [] }),
    );

    const gold = kit.paint({ color: yellow, gloss: 0.1, self: 0.5 });
    const alu = kit.mesh(aluGeometry(), gold, { shadows: ['floor', 'back'] });
    const aluName = kit.mesh(lettering('ALU', { size: 0.52, depth: 0.05 }), kit.paint({ color: colors.deep, self: 0.6 }), {
      parent: alu,
      shadows: [],
    });
    aluName.position.set(0.22, -0.26, 0.5);

    // Clock bars on the floor: one long period, five short ones, or five short ones at the same time.
    const clocks = kit.swarm(kit.cube(), kit.paint({ gloss: 0.03, self: 0.55 }), 10, { shadows: [] });
    for (let i = 0; i < 10; i += 1) clocks.setColorAt(i, i < 5 ? colors.deep : yellow);

    const tokens = kit.swarm(kit.cube(), kit.paint({ color: '#0a1448', gloss: 0.22 }), LOOP.length);
    const names = new Labels(kit, LOOP.map(({ name }) => name), LOOP.length * 2, { color: '#ffffff' });

    // Forwarding paths on the floor: results that go back to EX before they are written.
    const bridges = [
      { stage: 3, points: [[inPipe(3), 2.2], [inPipe(3), 2.72], [inPipe(2) - 0.3, 2.72], [inPipe(2) - 0.3, 2.2]] },
      { stage: 4, points: [[inPipe(4), 2.2], [inPipe(4), 3.2], [inPipe(2) + 0.3, 3.2], [inPipe(2) + 0.3, 2.2]] },
    ].map(({ stage, points }) => ({ stage, dots: spread(points, 0.36) }));
    const dotCount = bridges.reduce((sum, { dots }) => sum + dots.length, 0);
    const forward = kit.swarm(kit.cube(), kit.paint({ gloss: 0.05, self: 0.65 }), dotCount, { shadows: [] });
    for (let i = 0; i < dotCount; i += 1) forward.setColorAt(i, faint);

    const gateAt = STAGES.map(() => [0, 0, 0]);
    const place = [0, 0, 0];
    const visit = [0, 0, 0];

    /** One instruction walks through the whole tunnel within a single clock, then the next one starts. */
    const singlePath = (clock) => {
      const phase = (clock / LONG_CLOCK) % 1;
      const run = smooth(0.02, 0.74, phase) * 0.55 + ramp(0.02, 0.74, phase) * 0.45;
      const back = smooth(0.76, 1, phase);
      const x = lerp(lerp(-5, 5, run), -5, back);
      return { x, y: GATE.y + hop(back) * 4.4, z: hop(back) * 0.6, run };
    };

    /** The shared ALU is used in the first three clocks, so the bit keeps coming back to it. */
    const multiPath = (clock) => {
      const step = clock / (SHORT_CLOCK / 2);
      const half = Math.floor(step) % 10;
      const phase = step - Math.floor(step);
      const stop = (index) => {
        const h = (index + 10) % 10;
        return h < 6 && h % 2 ? null : Math.floor(h / 2);
      };
      const before = stop(half - 1);
      const now = stop(half);
      const from = before === null ? ALU.notch : gateAt[before];
      const to = now === null ? ALU.notch : gateAt[now];
      const move = before === now ? 1 : smooth(0, 0.5, phase);
      for (let axis = 0; axis < 3; axis += 1) place[axis] = lerp(from[axis], to[axis], move);
      place[2] += hop(move) * 1.7;
      return { stage: Math.floor(half / 2), inAlu: now === null, clockPhase: (half % 2) / 2 + phase / 2 };
    };

    return {
      update({ beat, tail, clock }) {
        const curl = (i) => smooth(0.6 + i * 0.05, 0.92 + i * 0.05, beat);
        const unroll = (i) => smooth(1.6 + i * 0.05, 1.92 + i * 0.05, beat);
        const ringing = curl(2) * (1 - unroll(2));
        const piping = unroll(2);
        const single = singlePath(clock);

        STAGES.forEach((_, i) => {
          const a = curl(i);
          const b = unroll(i);
          const [ringX, ringY] = onRing(i);
          const x = lerp(lerp(inTunnel(i), ringX, a), inPipe(i), b);
          const y = lerp(lerp(GATE.y, ringY, a), GATE.y, b);
          const z = (hop(a) + hop(b)) * 1.6;
          const scale = lerp(lerp(1, RING.scale, a), 1, b);
          const depth = lerp(lerp(1.05, 0.9, a), 0.86, b);
          const turn = (a + b) * (Math.PI / 2);
          gateAt[i][0] = x;
          gateAt[i][1] = y;
          gateAt[i][2] = z;
          putTurned(gates, i, x, y, z, 0, turn, 0, depth * scale, scale, scale);

          const sign = signs[i];
          sign.position.set(x, y + GATE.outer * scale + 0.02, z);
          sign.rotation.y = lerp(-1.5 * (1 - a), -0.78, b);
          const shown = smooth(0.45, 1, a);
          sign.scale.setScalar(Math.max(1e-3, shown * lerp(0.76, 1, b)));
        });
        for (let i = 0; i < 4; i += 1) {
          const grown = smooth(0.55, 1, unroll(i + 0.5));
          const x = (inPipe(i) + inPipe(i + 1)) / 2;
          put(gates, 5 + i, x, GATE.y, 0, 0.16 * grown + 1e-4, 0.9 * grown + 1e-4, 0.9 * grown + 1e-4);
        }

        // The stage that is working right now lights up.
        const multi = multiPath(clock);
        for (let i = 0; i < 5; i += 1) {
          const passing = Math.max(0, 1 - Math.abs(single.x - inTunnel(i)) / 1.1) * (single.run < 1 ? 1 : 0);
          const active = Math.max(passing * (1 - curl(i)), (multi.stage === i ? 1 : 0) * ringing);
          mix.copy(white).lerp(yellow, active).toArray(gates.instanceColor.array, i * 3);
        }
        commit(gates, true);

        const aluSize = smooth(0.7, 1, beat) * (1 - smooth(1.62, 1.85, beat));
        alu.position.set(lerp(inTunnel(2), ALU.x, curl(2)), lerp(GATE.y, RING.y, curl(2)), 0);
        alu.scale.setScalar(Math.max(1e-3, aluSize * (multi.inAlu ? 1.08 : 1)));

        // Clock bars.
        const cycle = clock / SHORT_CLOCK;
        const edge = cycle - Math.floor(cycle);
        for (let i = 0; i < 5; i += 1) {
          const a = curl(i);
          const b = unroll(i);
          const pitch = lerp(lerp(TUNNEL, 1.9, a), PIPE, b);
          const gap = lerp(lerp(0, 0.2, a), 0.35, b);
          const x = (i - 2) * pitch;
          const length = pitch - gap;
          const alone = Math.min(1, Math.max(0, single.run * 5 - i));
          const stepwise = multi.stage > i ? 1 : multi.stage === i ? multi.clockPhase : 0;
          const fill = lerp(lerp(alone, stepwise, a), edge, b);
          put(clocks, i, x, 0.05, 4, length, 0.1, 0.5);
          // A touch larger than the bar below, so that their faces never coincide.
          const on = fill > 0 ? 1 : 1e-4;
          put(clocks, 5 + i, x - (length * (1 - fill)) / 2, 0.08, 4, (length * fill + 0.03) * on, 0.12 * on, 0.53 * on);
        }
        commit(clocks);

        // Instructions in flight, one stage per clock.
        const tick = Math.floor(cycle);
        const move = smooth(0, 0.25, edge);
        const alive = smooth(0.75, 1, piping) * (1 - smooth(0.02, 0.3, tail));
        LOOP.forEach(({ name, red }, k) => {
          const stage = (((tick - k) % LOOP.length) + LOOP.length) % LOOP.length;
          const x = inPipe(stage - 1 + move);
          const inside = stage <= 5 && name && !red;
          const size = inside ? alive * (stage === 0 ? move : stage === 5 ? 1 - move : 1) : 0;
          put(tokens, k, x, GATE.y, 0, 1.55 * size + 1e-4, 1 * size + 1e-4, 1.55 * size + 1e-4);
          names.set(k * 2, k, x, GATE.y - 0.02, 0.785 * size, 0.8 * size);
          names.set(k * 2 + 1, k, x - 0.785 * size, GATE.y - 0.02, 0, 0.8 * size, 0, -Math.PI / 2);
        });
        commit(tokens);
        names.commit();

        const executing = LOOP[(((tick - 2) % LOOP.length) + LOOP.length) % LOOP.length];
        let dot = 0;
        bridges.forEach(({ stage, dots }) => {
          const busy = executing.from.includes(stage);
          dots.forEach(([x, z], i) => {
            const near = busy ? Math.max(0, 1 - Math.abs(i / (dots.length - 1) - (edge - 0.1) * 1.5) * 5) : 0;
            const size = alive * (busy ? 0.2 + near * 0.22 : 0.13);
            put(forward, dot, x, 0.05 + size / 2, z, size + 1e-4);
            mix.copy(busy ? yellow : faint).toArray(forward.instanceColor.array, dot * 3);
            dot += 1;
          });
        });
        commit(forward, true);
        pulse(clock);
      },

      bit({ beat, tail, clock }, pose) {
        const single = singlePath(clock);
        multiPath(clock);
        const toRing = smooth(0.66, 1, beat);
        const toPipe = smooth(1.68, 2, beat);

        // In the pipeline it is one instruction among seven: five clocks inside, three on the way back.
        const cycle = clock / SHORT_CLOCK;
        const tick = Math.floor(cycle);
        const edge = cycle - tick;
        const slot = LOOP.findIndex(({ red }) => red);
        const stage = (((tick - slot) % LOOP.length) + LOOP.length) % LOOP.length;
        const move = smooth(0, 0.25, edge);
        visit[2] = 0;
        if (stage < 5) {
          visit[0] = inPipe(stage - 1 + move);
          visit[1] = GATE.y;
        } else {
          const back = smooth(0, 1, (stage - 5 + edge) / 3);
          visit[0] = lerp(inPipe(4), inPipe(-1), back);
          visit[1] = GATE.y + hop(back) * 6;
          visit[2] = hop(back) * 0.8;
        }

        const ahead = smooth(0.02, 0.24, tail);
        pose.position.set(
          lerp(lerp(lerp(single.x, place[0], toRing), visit[0], toPipe), lerp(-7, 12, ramp(0.2, 0.85, tail)), ahead),
          lerp(lerp(lerp(single.y, place[1], toRing), visit[1], toPipe), GATE.y, ahead),
          lerp(lerp(lerp(single.z, place[2], toRing), visit[2], toPipe), 0, ahead),
        );
        pose.size = lerp(lerp(0.62, 0.62, toRing), 0.92, toPipe * (1 - ahead));
      },
    };
  },
};
