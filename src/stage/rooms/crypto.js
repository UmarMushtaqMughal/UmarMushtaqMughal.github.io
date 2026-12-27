import { Color, Group, Vector3 } from 'three';
import { clamp, easeIn, easeOut, hop, lerp, ramp, random, smooth, TAU } from '../../lib/math.js';
import { ASCON_ROTATIONS, asconRound, avalanche, keccakRound, randomLane } from '../../lib/sponge.js';
import { BEAT } from '../../lib/tempo.js';
import { RED } from '../bit.js';
import { commit, putTurned } from '../kit.js';
import { lettering } from '../lettering.js';

/** Keccak keeps its state in 5 × 5 lanes of 64 bits. ASCON needs only five lanes, so one layer stays. */
const SIDE = 5;
const BITS = 64;
const MIDDLE = 2;
/** Layers from the middle outwards. The first one is all that ASCON needs. */
const LAYERS = [MIDDLE, 1, 3, 0, 4];
const CENTER = 4.5;
const PRISM = { pitch: 0.62, slice: 0.2 };
const WHEEL = { radius: 2.75, pitch: 1.12 };

const KECCAK = { lanes: 25, round: keccakRound, front: 24, spread: 14 };
const ASCON = { lanes: 5, round: asconRound, front: 4, spread: 5 };

/** One run of the experiment in seconds: one bit is flipped, then the rounds spread the difference. */
const FLIP = BEAT * 2;
const ROUND = BEAT * 2;
const ROUNDS = 5;
const CLEAR = FLIP + ROUND * (ROUNDS + 1) + BEAT;
const RUN = CLEAR + BEAT;

/** Any number of steps on a wheel, as the shorter way round. */
const nearest = (steps) => steps - BITS * Math.round(steps / BITS);
const TURNS = ASCON_ROTATIONS.map(([by]) => nearest(by));

export const crypto = {
  id: 'crypto',
  exit: 'back',
  size: { half: 16, height: 13.5, back: 9 },
  pool: [0, 5, -9, 12],
  sun: 0.8,
  lead: 1.35,
  tail: 1.2,
  opening: { half: 3.4, rest: 2.9 },

  camera(cue, shot, view) {
    const poses =
      view.mode === 'tall'
        ? [
            { focus: [0, 3.2, 0], size: [8.6, 9], yaw: [-58, -64], pitch: [13, 11] },
            { focus: [0, 3.7, 0], size: [8.8, 10], yaw: [38, 26], pitch: [10, 8] },
          ]
        : [
            { focus: [0, 2.9, 0], size: [12, 9.4], yaw: [-32, -42], pitch: [13, 11] },
            { focus: [0, 3.6, 0], size: [9.6, 11], yaw: [40, 28], pitch: [10, 8] },
          ];
    const keys = [
      shot(cue.in(0.34), { focus: [0, CENTER - 0.3, 0], distance: 13, yaw: -8, pitch: 3 }),
      ...cue.holds(({ time, frame, beat, end }) => {
        const { focus, size, yaw, pitch } = poses[beat];
        return shot(time, { focus, size, yaw: yaw[end], pitch: pitch[end], frame });
      }),
    ];
    const reach = Math.max(...keys.map(({ pose: [, , z, yaw, pitch, distance] }) => z + Math.cos(yaw) * Math.cos(pitch) * distance));
    return [
      ...keys,
      shot(cue.out(0.36), { focus: [0, CENTER, 0], distance: reach * 0.86, yaw: 4, pitch: 2 }),
      shot(cue.out(1), { focus: [0, CENTER + 0.2, 0], distance: reach + 5 }),
    ];
  },

  build(kit) {
    const keccak = kit.monument('KECCAK', { size: 5.2, tracking: 0.07, color: '#3b3b47' });
    const ascon = kit.monument('ASCON', { size: 5.8, tracking: 0.07, color: '#3b3b47' });

    const ivory = new Color('#f3f1ec');
    const red = new Color(RED);
    const mix = new Color();

    const tiles = kit.swarm(kit.cube(), kit.paint({ gloss: 0.12, self: 0.3 }), SIDE * SIDE * BITS, { shadows: [] });
    for (let i = 0; i < tiles.count; i += 1) tiles.setColorAt(i, ivory);
    kit.mirror(tiles, { strength: 0.32 });

    // How many bits differ, standing on the floor and always facing the camera.
    const board = new Group();
    kit.group.add(board);
    const figures = Array.from({ length: 10 }, (_, i) => lettering(String(i), { size: 1.2, depth: 0.12 }));
    const digits = [0, 1, 2].map((place) => {
      const digit = kit.mesh(figures[0], kit.paint({ color: red, gloss: 0.2, self: 0.5 }), { shadows: [], parent: board });
      kit.mirror(digit, { color: red, strength: 0.3 });
      digit.position.x = -2.1 + place * 0.94;
      return digit;
    });
    const [changed, bits, bit] = ['CHANGED', 'BITS', 'BIT'].map((word) => {
      const geometry = lettering(word, { size: 0.5, depth: 0.05, tracking: 0.07 });
      geometry.computeBoundingBox();
      return geometry.translate(0.42 - geometry.boundingBox.min.x, 0, 0);
    });
    const [, unit] = [changed, bits].map((geometry, line) => {
      const text = kit.mesh(geometry, kit.paint({ color: ivory, gloss: 0.1, self: 0.5 }), { shadows: [], parent: board });
      kit.mirror(text, { color: ivory, strength: 0.24 });
      text.position.y = line * 0.7;
      return text;
    });
    /** Another word or digit in the same place, reflection included. */
    const swap = (object, geometry) => [object, ...object.children].forEach((part) => (part.geometry = geometry));

    const next = random(5);
    const run = { kind: null, start: 0, lane: 0, bit: 0, steps: null, from: new Vector3(-9, 7, 3), turned: TURNS.map(() => 0) };
    const slices = Array.from({ length: BITS }, () => ({ since: 0, now: null, before: null, turn: 0, fresh: 0 }));
    const wheels = TURNS.map(() => 0);
    const place = { x: 0, y: 0, z: 0, rx: 0, rz: 0, nx: 0, ny: 1 };
    const shape = { change: 0, gap: PRISM.slice };
    const hover = new Vector3(-9, 7, 3);

    /** Start a new run with a fresh random state and one flipped bit. */
    const begin = (kind, clock) => {
      if (run.kind === ASCON) TURNS.forEach((by, x) => (run.turned[x] = (run.turned[x] + by * ROUNDS) % BITS));
      run.kind = kind;
      run.start = clock;
      run.lane = kind.front;
      // Somewhere near the middle of the front lane, or near the top of the front wheel.
      const middle = BITS / 2 - (kind === ASCON ? nearest(run.turned[ASCON.front]) : 0);
      run.bit = (BITS + Math.round(middle + (next() * 2 - 1) * kind.spread)) % BITS;
      run.steps = avalanche(
        kind.round,
        Array.from({ length: kind.lanes }, () => randomLane(next)),
        { lane: run.lane, bit: run.bit, rounds: ROUNDS },
      );
      run.from.copy(hover);
    };

    /** Where a bit of the state is, in the prism, on a wheel, or on the way from one to the other. */
    const locate = (x, y, z, lift, roll) => {
      const { change, gap } = shape;
      const s = z - (BITS - 1) / 2;
      const { turn } = slices[z];
      const up = (y - MIDDLE) * PRISM.pitch;
      const out = (x - MIDDLE) * PRISM.pitch;
      if (change <= 0) {
        const c = Math.cos(turn);
        const n = Math.sin(turn);
        place.x = s * gap;
        place.y = CENTER + up * c - out * n + lift;
        place.z = up * n + out * c;
        place.rx = turn;
        place.rz = 0;
        place.nx = 0;
        place.ny = 1;
        return place;
      }
      const length = lerp(BITS * gap, WHEEL.radius * TAU, change);
      const bend = (change * TAU) / length;
      const angle = bend * ((s / BITS) * length + (roll / BITS) * WHEEL.radius * TAU * change);
      const radius = 1 / bend + lift;
      place.x = Math.sin(angle) * radius;
      place.y = CENTER + WHEEL.radius * change - 1 / bend + Math.cos(angle) * radius + (y - MIDDLE) * (PRISM.pitch + change * 2.6);
      place.z = (x - MIDDLE) * lerp(PRISM.pitch, WHEEL.pitch, change);
      place.rx = 0;
      place.rz = -angle;
      place.nx = Math.sin(angle);
      place.ny = Math.cos(angle);
      return place;
    };

    return {
      update({ clock, lead, beat, camera }) {
        // The hardware changes over from Keccak to ASCON between the two cards.
        const change = smooth(0.72, 1.14, beat);
        const kind = change > 0.5 ? ASCON : KECCAK;
        // Every run begins on a beat.
        const wait = kind === KECCAK ? RUN : BEAT;
        if (run.kind !== kind || clock < run.start || clock - run.start >= RUN) begin(kind, Math.floor(clock / wait) * wait);
        const time = clock - run.start;
        const flat = kind === ASCON;
        shape.change = change;
        shape.gap = lerp(1.35, PRISM.slice, easeOut(smooth(0.02, 0.92, lead), 1.6));
        const clear = Math.abs(change * 2 - 1);

        // Every round starts at the flipped bit and runs along the state.
        for (let z = 0; z < BITS; z += 1) {
          const slice = slices[z];
          const span = Math.abs(z - run.bit);
          const away = flat ? Math.min(span, BITS - span) * 0.012 : span * 0.009;
          const local = time - away;
          slice.now = null;
          slice.before = null;
          slice.since = 0;
          slice.turn = 0;
          if (local >= CLEAR) {
            slice.before = run.steps[ROUNDS].flips;
            slice.since = local - CLEAR;
          } else if (local >= FLIP) {
            const round = Math.min(ROUNDS, Math.floor((local - FLIP) / ROUND));
            slice.since = local - FLIP - round * ROUND;
            slice.now = run.steps[round].flips;
            if (round > 0) {
              slice.before = run.steps[round - 1].flips;
              // A quarter turn puts a square slice back onto itself, so it can start at once.
              if (!flat) slice.turn = -(TAU / 4) * (1 - easeOut(ramp(0, 0.72, slice.since), 3)) * (1 - ramp(0, 0.1, change));
            }
          }
        }
        TURNS.forEach((by, x) => {
          const rounds = flat ? clamp((time - FLIP) / ROUND, 0, ROUNDS + 0.999) : 0;
          const whole = Math.floor(rounds);
          const steps = whole === 0 ? 0 : whole - 1 + easeOut(ramp(0, 0.7, rounds - whole), 3);
          // Within half a turn either way, so the sheet rolls up from its middle.
          wheels[x] = nearest(run.turned[x] + by * steps);
        });

        let count = 0;
        let index = 0;
        const layers = change < 1 ? LAYERS : LAYERS.slice(0, 1);
        for (const y of layers) {
          for (let x = 0; x < SIDE; x += 1) {
            const lane = (flat ? x : x + y * SIDE) * BITS;
            for (let z = 0; z < BITS; z += 1) {
              const { since, now, before } = slices[z];
              const on = now && (!flat || y === MIDDLE) ? now[lane + z] : 0;
              const was = before && (!flat || y === MIDDLE) ? before[lane + z] : 0;
              count += since > 0.02 ? on : was;
              const heat = lerp(was, on, clamp(since / 0.14)) * clear;
              const pop = on > was ? Math.exp(-since * 6) * clear : 0;

              const { rx, rz } = locate(x, y, z, change * heat * 0.3, wheels[x]);
              // The other four layers dissolve from the ends towards the middle.
              const stay = y === MIDDLE ? 1 : 1 - smooth(0, 0.6, change * 1.6 - (1 - Math.abs(z / 31.5 - 1)) * 0.5);
              const grow = stay * (1 + heat * 0.1 + pop * 0.45);
              putTurned(
                tiles,
                index,
                place.x,
                place.y,
                place.z,
                rx,
                0,
                rz,
                lerp(0.14, 0.2, change) * stay + 1e-4,
                lerp(0.5, 0.56, change) * grow + 1e-4,
                lerp(0.5, 0.92, change) * grow + 1e-4,
              );
              mix.copy(ivory).lerp(red, heat).toArray(tiles.instanceColor.array, index * 3);
              index += 1;
            }
          }
        }
        tiles.count = index;
        tiles.children.forEach((twin) => (twin.count = index));
        commit(tiles, true);

        const yaw = camera.rotation.y;
        const show = smooth(0.62, 0.95, lead);
        board.position.set(Math.sin(yaw) * 3.4, 0, Math.cos(yaw) * 3.4);
        board.rotation.y = yaw;
        board.scale.set(1, Math.max(show, 1e-3), 1);
        const text = String(count).padStart(3, ' ');
        digits.forEach((digit, i) => {
          digit.visible = text[i] !== ' ';
          if (!digit.visible) return;
          swap(digit, figures[text[i]]);
        });
        swap(unit, count === 1 ? bit : bits);

        keccak.position.y = -5.4 * smooth(0.66, 0.96, beat);
        ascon.position.y = -6 + 6 * smooth(0.86, 1.2, beat);
        keccak.visible = keccak.position.y > -5.3;
        ascon.visible = ascon.position.y > -5.9;

        // The red bit jumps onto the bit it flips, then keeps watching from above.
        locate(run.lane % SIDE, flat ? MIDDLE : SIDE - 1, run.bit, 0, nearest(run.turned[run.lane % SIDE]));
        const rest = lerp(1.35, 0.95, change) + Math.sin(clock * 1.7) * 0.12;
        const land = 0.58;
        const fall = ramp(0.25, FLIP, time);
        const away = lerp(land, rest, easeOut(ramp(FLIP, FLIP + 0.6, time)));
        hover.set(place.x + place.nx * away, place.y + place.ny * away, place.z);
        if (time < FLIP) {
          hover.set(
            lerp(run.from.x, hover.x, smooth(0, 0.85, fall)),
            lerp(run.from.y, hover.y, easeIn(fall, 3)) + hop(clamp(fall * 1.15)) * 0.9,
            lerp(run.from.z, hover.z, smooth(0, 0.85, fall)),
          );
        }
      },

      bit({ clock }, pose) {
        pose.position.copy(hover);
        const time = clock - run.start;
        const spin = easeOut(ramp(0.25, FLIP, time)) * (TAU / 4);
        pose.turn.set(0, spin, spin);
        pose.size = 0.56;
      },
    };
  },
};
