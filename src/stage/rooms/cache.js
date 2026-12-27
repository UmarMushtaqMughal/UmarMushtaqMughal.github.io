import { Color } from 'three';
import { hop, lerp, ramp, smooth } from '../../lib/math.js';
import { CachePair, EXCLUSIVE, INVALID, MODIFIED, SHARED } from '../../lib/mesi.js';
import { BEAT } from '../../lib/tempo.js';
import { commit, put } from '../kit.js';
import { Labels } from '../labels.js';
import { lettering } from '../lettering.js';
import { addTraces } from '../traces.js';

/** Two cores, each with 4 ways × 64 sets. One slab is one cache line, one tower is one way. */
const SETS = 64;
const WAYS = 4;
const PITCH = 0.11;
const SLAB = 0.086;
const TOWER = 1.44;
const BASE = 0.62;
/** Half the distance between the two caches, and between the towers of one cache. */
const APART = 3.4;
const BESIDE = 0.79;
/** How far a set opens for a lookup. */
const GAP = 0.98;
/** Seconds for one lookup on the bus. */
const LOOKUP = BEAT * 8;

export const cache = {
  id: 'cache',
  exit: 'left',
  size: { half: 13, height: 12.5, back: 8 },
  shift: [0, 0, -6],
  pool: [0, 6.5, -8, 12],
  sun: 0.5,
  lead: 1.3,
  tail: 1.5,
  opening: { half: 2, before: [1.15, 0.62] },

  camera(cue, shot, view) {
    const tall = view.mode === 'tall';
    const poses = [
      { focus: [0, 4.1, 0], size: tall ? [11.8, 9] : [12.6, 10.4], yaw: [-32, -20], pitch: [20, 14] },
      { focus: [0.5, 4, 0], size: tall ? [11, 8.6] : [12.4, 10.4], yaw: [14, 25], pitch: [23, 13] },
    ];
    return [
      shot(cue.in(0.36), { focus: [0, 4.6, 0], distance: 9.6, yaw: -24, pitch: 50 }),
      ...cue.holds(({ time, frame, beat, end }) => {
        const { focus, size, yaw, pitch } = poses[beat];
        return shot(time, { focus, size, yaw: yaw[end], pitch: pitch[end], frame });
      }),
      shot(cue.out(0.42), { focus: [-1, 4.3, 0], distance: 11, yaw: 88, pitch: 4 }),
      shot(cue.out(1), { focus: [-22, 4.2, 0], distance: 7.5, yaw: 90, pitch: 1 }),
    ];
  },

  build(kit) {
    kit.monument('MESI', { size: 7.4, depth: 0.9, tracking: 0.07 });
    const pulse = addTraces(kit, 'floor', [
      { points: [[-13, 4.6], [-6.6, 4.6], [-5, 3], [-5, 2.2]], lanes: 6 },
      { points: [[13, 4.6], [6.6, 4.6], [5, 3], [5, 2.2]], lanes: 6 },
      { points: [[0, 2.4], [0, 5], [2, 7], [2, 14]], lanes: 5 },
    ]);

    const white = new Color('#ffffff');
    const shades = [];
    shades[INVALID] = new Color('#eaf58c');
    shades[SHARED] = new Color('#0b8a90');
    shades[EXCLUSIVE] = white;
    shades[MODIFIED] = new Color('#1d2400');
    /** Lines that matter more stand out a little further. */
    const width = [];
    width[INVALID] = 0.88;
    width[SHARED] = 0.98;
    width[EXCLUSIVE] = 1;
    width[MODIFIED] = 1.08;

    const caches = new CachePair({ sets: SETS, ways: WAYS, seed: 9 });
    for (let i = 0; i < 6000; i += 1) caches.randomAccess();
    const count = 2 * SETS * WAYS;
    const shown = Uint8Array.from(caches.state);
    const wide = Float32Array.from(shown, (state) => width[state]);

    const lines = kit.swarm(kit.cube(), kit.paint({ gloss: 0.12, self: 0.42 }), count, { shadows: ['floor', 'back'] });
    // Drawn from the top front corner down, so hidden slabs never reach the GPU's shaders.
    const slotOf = (i) => count - 1 - i;
    for (let i = 0; i < count; i += 1) lines.setColorAt(slotOf(i), shades[shown[i]]);

    // Plinths in four halves, the bridge that carries the bus, and the posts it rides on.
    const frame = kit.swarm(kit.cube(), kit.paint({ gloss: 0.16, self: 0.25 }), 4 + 1 + 4, { shadows: ['floor', 'back'] });
    for (let i = 0; i < frame.count; i += 1) frame.setColorAt(i, i === 4 ? white : shades[MODIFIED]);
    const words = new Labels(kit, ['CORE 0', 'CORE 1'], 2, { color: '#ffffff' });
    const sign = kit.mesh(
      lettering('BUS', { size: 0.5, depth: 0.12, tracking: 0.08 }),
      kit.paint({ color: shades[MODIFIED], gloss: 0.1, self: 0.4 }),
      { shadows: [] },
    );

    const lookup = { index: -1, set: 30, last: 30, event: null, phase: 0 };
    const state = { y: 4, from: [0, 0, 0], street: 0 };

    const nextLookup = () => {
      // Both caches hold the line in a front tower, where the bit can be seen.
      let event;
      do event = caches.randomSnoop({ low: 16, high: 50 });
      while (event.way < 2 || event.theirs < 2 || Math.abs(event.set - lookup.set) < 9);
      lookup.last = lookup.set;
      lookup.set = event.set;
      lookup.event = event;
      const own = event.slot;
      const other = caches.slot(event.other, event.set, event.theirs);
      for (let i = 0; i < count; i += 1) if (i !== own && i !== other) shown[i] = caches.state[i];
    };

    const centre = (core) => (core ? APART : -APART);
    const towerX = (core, way) => centre(core) + (way & 1 ? BESIDE : -BESIDE);
    const towerZ = (way) => (way >> 1 ? BESIDE : -BESIDE);

    return {
      update({ clock, dt, lead, tail }) {
        const turn = Math.floor(clock / LOOKUP);
        if (turn !== lookup.index) {
          lookup.index = turn;
          nextLookup();
        }
        const { event, set } = lookup;
        const phase = clock / LOOKUP - turn;
        lookup.phase = phase;
        const other = caches.slot(event.other, set, event.theirs);
        if (phase > 0.5625) shown[other] = caches.state[other];
        if (phase > 0.75) shown[event.slot] = caches.state[event.slot];

        // Never quite flat: the slabs of a closed tower would otherwise share one plane.
        const grown = lerp(0.03, 1, smooth(0.12, 0.78, lead));
        const street = smooth(0.02, 0.4, tail) * 1.45;
        const calm = 1 - smooth(0, 0.16, tail);
        const open = smooth(0.14, 0.27, phase) * (1 - smooth(0.88, 0.99, phase)) * grown * calm;
        const slide = smooth(0.2, 0.34, phase) * (1 - smooth(0.82, 0.92, phase)) * calm;
        const ease = 1 - Math.exp(-7 * dt);
        const tint = lines.instanceColor.array;

        let i = 0;
        for (let core = 0; core < 2; core += 1) {
          for (let s = 0; s < SETS; s += 1) {
            const lift = s > set ? GAP * open : s === set ? GAP * 0.2 * open : 0;
            for (let way = 0; way < WAYS; way += 1) {
              const line = shown[i];
              const front = way >> 1 ? 1 : -1;
              const picked = s === set && way === (core === event.core ? event.way : event.theirs);
              wide[i] += (width[line] - wide[i]) * ease;
              const size = TOWER * wide[i];
              const out = picked ? slide * 0.62 : 0;
              put(
                lines,
                slotOf(i),
                towerX(core, way),
                BASE + (s + 0.5) * PITCH * grown + lift,
                towerZ(way) + front * (street + out),
                size,
                SLAB * grown,
                size,
              );
              const color = shades[line];
              const c = slotOf(i) * 3;
              tint[c] += (color.r - tint[c]) * ease;
              tint[c + 1] += (color.g - tint[c + 1]) * ease;
              tint[c + 2] += (color.b - tint[c + 2]) * ease;
              i += 1;
            }
          }
        }
        commit(lines, true);

        // The bridge travels to the set between two lookups, while the towers are closed.
        const travel = smooth(0, 0.13, phase);
        const at = lerp(lookup.last, set, travel);
        state.y = BASE + (at + 0.5) * PITCH * grown + GAP * 0.2 * open;
        state.street = street;
        const span = 2 * (APART - BESIDE - TOWER / 2) - 0.3;
        const here = (1 - smooth(0.02, 0.2, tail)) * smooth(0.5, 0.9, lead) + 1e-4;
        put(frame, 4, 0, state.y - 0.03, BESIDE, span * here, 0.14, 1.1 * here);
        for (let post = 0; post < 4; post += 1) {
          const x = (post & 1 ? 1 : -1) * (span / 2 - 0.1);
          const z = BESIDE + (post >> 1 ? 0.62 : -0.62);
          const height = (SETS * PITCH + GAP) * grown * here;
          put(frame, 5 + post, x, BASE * 0.2 + height / 2, z, 0.09, height, 0.09);
        }
        for (let half = 0; half < 4; half += 1) {
          const front = half >> 1 ? 1 : -1;
          put(frame, half, centre(half & 1), BASE / 2 - 0.02, front * (BESIDE + 0.02 + street), 3.5, BASE - 0.04, 1.72);
        }
        commit(frame);
        for (let core = 0; core < 2; core += 1) {
          words.set(core, core, centre(core), BASE / 2 - 0.03, BESIDE + 0.89 + street, 0.66);
        }
        words.commit();
        sign.position.set(0, state.y + 0.04, BESIDE - 0.4);
        sign.scale.setScalar(here);
        pulse(clock);
      },

      /** Over the bus to the line that is asked for, to the other core's copy, and back. */
      bit({ tail }, pose) {
        const { event, phase } = lookup;
        const { position } = pose;
        const mine = [towerX(event.core, event.way), BESIDE + 0.62];
        const theirs = [towerX(event.other, event.theirs), BESIDE + 0.62];
        const middle = [0, BESIDE];
        // It arrives after three, four and a half, six and seven of the eight beats.
        const legs = [
          [0.26, 0.375, middle, mine],
          [0.4475, 0.5625, mine, theirs],
          [0.635, 0.75, theirs, mine],
          [0.78, 0.875, mine, middle],
        ];
        let [x, z] = middle;
        let raised = 0;
        legs.forEach(([start, end, from, to]) => {
          if (phase < start) return;
          const f = smooth(start, end, phase);
          x = lerp(from[0], to[0], f);
          z = lerp(from[1], to[1], f);
          raised = hop(f) * 0.16;
        });
        const size = 0.46;
        position.set(x, state.y + 0.05 + size / 2 + raised, z);
        const ahead = smooth(0.02, 0.26, tail);
        position.x = lerp(position.x, lerp(3, -13, ramp(0.16, 0.82, tail)), ahead);
        position.y = lerp(position.y, 4.2, ahead);
        position.z = lerp(position.z, 0, ahead);
        pose.size = size;
      },
    };
  },
};
