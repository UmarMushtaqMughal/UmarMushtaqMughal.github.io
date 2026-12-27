import { Color } from 'three';
import { clamp, hop, lerp, random, smooth } from '../../lib/math.js';
import { BEAT } from '../../lib/tempo.js';
import { commit, put } from '../kit.js';
import { Labels } from '../labels.js';
import { lettering } from '../lettering.js';
import { addTraces } from '../traces.js';

/** The array multiplies an 8 × 8 matrix with a vector. */
const N = 8;
const PITCH = 0.82;
const ARRAY = { x: 1.7, top: 1.3 };
const CPU = { x: -5, top: 1.3, half: 1.5, pitch: 0.33 };
const TALLEST = 2.5;

/** One clock in seconds, and the length of one round: long enough for the CPU to do the same job alone. */
const STEP = BEAT / 4;
const ROUND = 80;
const PASSES = [12, 28, 44, 60];

const column = (j) => ARRAY.x + (j - (N - 1) / 2) * PITCH;
const row = (i) => (i - (N - 1) / 2) * PITCH;

/**
 * Running sums of a matrix-vector product, exactly as they pass through a weight-stationary array:
 * cell (i, j) adds weight(i, j) × x(j) to the sum that arrives from its left.
 */
function runningSums(vectors) {
  const next = random(17);
  const weights = Array.from({ length: N * N }, () => next() ** 1.6);
  const all = Array.from({ length: vectors }, () => {
    const x = Array.from({ length: N }, () => 0.15 + next() * 0.85);
    const sums = new Float32Array(N * N);
    for (let i = 0; i < N; i += 1) {
      let sum = 0;
      for (let j = 0; j < N; j += 1) {
        sum += weights[i * N + j] * x[j];
        sums[i * N + j] = sum;
      }
    }
    return sums;
  });
  const largest = Math.max(...all.map((sums) => Math.max(...sums)));
  return all.map((sums) => sums.map((sum) => sum / largest));
}

export const npu = {
  id: 'npu',
  exit: 'down',
  size: { half: 12, height: 12.5, back: 8 },
  shift: [1.7, 0, 0],
  pool: [0, 6, -8, 11],
  sun: 0.5,
  lead: 1.3,
  tail: 1.15,
  opening: { half: 2.5, before: [0.95, 0.4] },

  camera(cue, shot, view) {
    const tall = view.mode === 'tall';
    const poses = [
      { focus: [-0.1, 1.5, 0], size: tall ? [12.6, 9] : [13.6, 9.6], yaw: [-30, -20], pitch: [31, 35] },
      { focus: [0.5, 0.7, 0.4], size: tall ? [12.8, 10] : [14.4, 11.2], yaw: [16, 6], pitch: [50, 58] },
    ];
    return [
      shot(cue.in(0.34), { focus: [0, 1.8, 0.4], distance: 10.5, yaw: -66, pitch: 15 }),
      ...cue.holds(({ time, frame, beat, end }) => {
        const { focus, size, yaw, pitch } = poses[beat];
        return shot(time, { focus, size, yaw: yaw[end], pitch: pitch[end], frame });
      }),
      shot(cue.out(0.42), { focus: [ARRAY.x, 0.4, 0], distance: 10.5, yaw: 2, pitch: 76 }),
      shot(cue.out(1), { focus: [ARRAY.x, -9.4, 0], distance: 8, pitch: 84 }),
    ];
  },

  build(kit) {
    const { colors } = kit;
    kit.monument('NPU', { size: 7.4, depth: 0.9, tracking: 0.07 });
    const pulse = addTraces(kit, 'floor', [
      { points: [[-12, 0], [-7.4, 0]], lanes: 8 },
      { points: [[6.6, 0], [8.4, 0], [10.4, -2], [12, -2]], lanes: 8 },
      { points: [[-3, 4.4], [-3, 6], [-5, 8], [-5, 14]], lanes: 5 },
    ]);
    const sums = runningSums(5);

    const violet = new Color('#7b5cf0');
    const pale = new Color('#ffffff');
    const lime = new Color('#d3ec1f');
    const dark = new Color('#2a1560');
    const blue = kit.assets.palette[3].wall.clone();
    const mix = new Color();

    // Fixed parts: two halves of the accelerator, the CPU tile, the bridge between them, pins and lamps.
    const pins = 11;
    const fixed = 2 + 2 + 2 + pins * 4;
    const parts = kit.swarm(kit.cube(), kit.paint({ gloss: 0.16, self: 0.3 }), fixed);
    for (let i = 0; i < fixed; i += 1) parts.setColorAt(i, i === 2 ? blue : i < 4 ? dark : i < 6 ? lime : pale);

    // 64 cells and 8 results on the array, 64 cells on the CPU that work one at a time.
    const cells = kit.swarm(kit.cube(), kit.paint({ gloss: 0.1, self: 0.45 }), N * N + N + N * N);
    for (let i = 0; i < cells.count; i += 1) cells.setColorAt(i, pale);

    const name = kit.mesh(lettering('CPU', { size: 0.62, depth: 0.08, tracking: 0.06 }), kit.paint({ self: 0.6 }), { shadows: [] });
    name.position.set(CPU.x, 0.38, CPU.half + 0.08);
    const words = new Labels(kit, ['VALID', 'READY'], 2, { color: '#ffffff' });

    const heights = new Float32Array(N * N);
    const state = { step: 0, split: 0 };

    /** The value a cell shows now, on its way from the previous vector to the current one. */
    const read = (step, round, i, j) => {
      const delay = i + j;
      let pass = PASSES.length - 1;
      while (pass >= 0 && step < PASSES[pass] + delay) pass -= 1;
      const since = pass >= 0 ? step - PASSES[pass] - delay : step + ROUND - PASSES[PASSES.length - 1] - delay;
      const id = round * PASSES.length + pass;
      const index = i * N + Math.min(j, N - 1);
      const vector = (k) => sums[((k % sums.length) + sums.length) % sums.length][index];
      return { value: lerp(vector(id - 1), vector(id), smooth(0, 1.4, since)), flash: Math.exp(-since * 0.75) };
    };

    return {
      update({ clock, lead, tail }) {
        const total = clock / STEP;
        const round = Math.floor(total / ROUND);
        const step = total - round * ROUND;
        state.step = step;

        // The array opens like a pair of doors for the way down.
        const split = smooth(0.06, 0.52, tail) * 4.3;
        state.split = split;
        const rise = smooth(0.1, 0.7, lead);
        const shift = (z) => z + (z < 0 ? -split : split);

        const board = N * PITCH + 0.7;
        [-1, 1].forEach((side, k) => {
          put(parts, k, ARRAY.x, ARRAY.top - 0.24, side * (board / 4 + split), board, 0.46, board / 2);
          for (let p = 0; p < pins; p += 1) {
            const x = ARRAY.x + (p - (pins - 1) / 2) * 0.62;
            put(parts, 6 + k * pins + p, x, ARRAY.top - 0.5, side * (board / 2 + 0.12 + split), 0.24, 0.34, 0.5);
          }
        });
        put(parts, 2, CPU.x, CPU.top / 2 + 0.06, 0, CPU.half * 2, CPU.top - 0.12, CPU.half * 2);
        for (let p = 0; p < pins * 2; p += 1) {
          const side = p < pins ? -1 : 1;
          const z = side * (CPU.half + 0.1);
          put(parts, 6 + pins * 2 + p, CPU.x + ((p % pins) - (pins - 1) / 2) * 0.26, 0.1, z, 0.12, 0.2, 0.34);
        }

        // Handshake: the CPU offers the work, the NPU says it is free, and only then does the bit cross.
        const bridge = 1 - smooth(0.02, 0.24, tail);
        const from = CPU.x + CPU.half;
        const to = ARRAY.x - board / 2;
        put(parts, 3, (from + to) / 2, ARRAY.top - 0.16, 0, (to - from) * bridge + 1e-4, 0.24 * bridge + 1e-4, 1.9 * bridge + 1e-4);
        const valid = step > 3 && step < 11 ? 1 : 0;
        const ready = step > 7 && step < 11 ? 1 : 0;
        [valid, ready].forEach((on, k) => {
          const size = (0.2 + on * 0.16) * bridge + 1e-4;
          put(parts, 4 + k, k ? to - 0.22 : from + 0.22, ARRAY.top + 0.1 + size / 2, k ? -0.7 : 0.7, size);
          mix.copy(on ? lime : violet).toArray(parts.instanceColor.array, (4 + k) * 3);
          words.set(k, k, (from + to) / 2, ARRAY.top - 0.03, k ? -0.62 : 0.68, 0.62 * bridge, -Math.PI / 2);
        });
        commit(parts, true);
        words.commit();

        let index = 0;
        for (let i = 0; i < N; i += 1) {
          for (let j = 0; j < N; j += 1) {
            const { value, flash } = read(step, round, i, j);
            const height = (0.12 + value * TALLEST) * rise;
            heights[i * N + j] = height;
            put(cells, index, column(j), ARRAY.top + height / 2, shift(row(i)), 0.64, height + 1e-4, 0.64);
            // From violet through white to lime, never through grey.
            mix.copy(violet).lerp(pale, Math.max(value * 0.95, clamp(flash * 2.2)));
            mix.lerp(lime, clamp(flash * 2.2 - 1)).toArray(cells.instanceColor.array, index * 3);
            index += 1;
          }
        }
        // Finished sums leave on the right.
        for (let i = 0; i < N; i += 1) {
          const { value } = read(step - 1, round, i, N - 1);
          const height = (0.12 + value * TALLEST) * rise;
          put(cells, index, column(N) + 0.42, ARRAY.top - 0.47 + height / 2, shift(row(i)), 0.5, height + 1e-4, 0.5);
          lime.toArray(cells.instanceColor.array, index * 3);
          index += 1;
        }
        // The CPU has one multiplier, so it needs a clock for every single cell.
        const done = step >= ROUND - 4 ? 0 : step;
        for (let k = 0; k < N * N; k += 1) {
          const filled = clamp(done - k);
          const x = CPU.x + ((k % N) - (N - 1) / 2) * CPU.pitch;
          const z = (Math.floor(k / N) - (N - 1) / 2) * CPU.pitch;
          put(cells, index, x, CPU.top + 0.03 + filled * 0.09, z, 0.24, 0.06 + filled * 0.18, 0.24);
          mix.copy(colors.deep).lerp(pale, filled).toArray(cells.instanceColor.array, index * 3);
          index += 1;
        }
        commit(cells, true);
        pulse(clock);
      },

      bit({ tail }, pose) {
        const { step } = state;
        const { position } = pose;
        const gate = CPU.x + CPU.half + 0.1;
        const top = ARRAY.top + 0.3;
        const last = N - 1;
        const onCell = (d) => {
          const f = clamp(d, 0, last);
          const low = Math.floor(f);
          const high = Math.min(last, low + 1);
          const height = lerp(heights[low * N + low], heights[high * N + high], f - low);
          position.set(column(f), top + height, row(f));
        };

        if (step < 9) {
          position.set(gate, top, 0);
        } else if (step < 12) {
          // Across the bridge and onto the first cell of the wave.
          const f = smooth(9, 12, step);
          onCell(0);
          position.set(lerp(gate, position.x, f), lerp(top, position.y, f) + hop(f) * 1.3, lerp(0, position.z, f));
        } else if (step < 27) {
          onCell((step - 12) / 2);
        } else if (step < 38) {
          const f = smooth(27, 38, step);
          onCell(last);
          position.set(lerp(position.x, CPU.x, f), lerp(position.y, CPU.top + 0.5, f) + hop(f) * 3.4, lerp(position.z, 0, f));
        } else {
          const k = Math.min(63, Math.floor(step));
          const x = CPU.x + ((k % N) - (N - 1) / 2) * CPU.pitch;
          const z = (Math.floor(k / N) - (N - 1) / 2) * CPU.pitch;
          const leave = smooth(65, 70, step);
          const settle = smooth(38, 40, step);
          position.set(
            lerp(lerp(CPU.x, x, settle), gate, leave),
            lerp(CPU.top + 0.5, top, leave),
            lerp(lerp(0, z, settle), 0, leave),
          );
        }
        pose.size = 0.44;
        const dive = smooth(0, 0.3, tail);
        position.set(lerp(position.x, ARRAY.x, dive), lerp(position.y, 2.6, dive), lerp(position.z, 0, dive));
      },
    };
  },
};
