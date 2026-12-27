import { Color, ExtrudeGeometry, Group, Shape } from 'three';
import { clamp, lerp, random, ramp, smooth } from '../../lib/math.js';
import { BEAT } from '../../lib/tempo.js';
import { commit, put, putTurned } from '../kit.js';
import { Labels } from '../labels.js';
import { lettering } from '../lettering.js';

const LANES = { clk: 9.35, valid: 7.25, ready: 5.15, data: 2.9 };
/** World units per clock cycle, height of a signal, and how fast the recording runs without music. */
const CYCLE = 2.3;
const SWING = 1.1;
const SPEED = 1.35;
const LINE = { solid: 0.2, ghost: 0.07, depth: 0.62 };
const COUNT = 48;
/** The recording ends just before the wall. */
const EDGE = 26.4;
const REACH = 17;
const VALUES = ['3F', 'A0', '7C', '15', 'C4', '0B', 'E9', '52'];

/**
 * Traffic on a valid/ready interface. A value is held until the cycle in which both signals are high,
 * exactly as the protocol demands.
 */
function traffic() {
  const next = random(29);
  const cycles = [];
  let valid = false;
  let moved = false;
  let value = -1;
  for (let i = 0; i < COUNT; i += 1) {
    const fresh = !valid || moved;
    if (fresh) {
      valid = i < COUNT - 1 && next() < 0.72;
      if (valid) value += 1;
    }
    const ready = i === COUNT - 2 || next() < 0.6;
    moved = valid && ready;
    cycles.push({ valid, ready, moved, starts: valid && fresh, value: value % VALUES.length });
  }
  return cycles;
}

/** Triangular prism, pointing along +x: the ends of a bus value in a waveform viewer. */
function tipGeometry() {
  const shape = new Shape();
  shape.moveTo(0, -0.5);
  shape.lineTo(1, 0);
  shape.lineTo(0, 0.5);
  const geometry = new ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geometry.translate(0, 0, -0.5);
  return geometry;
}

export const skills = {
  id: 'skills',
  exit: 'right',
  size: { half: 27, height: 12.5, back: 6 },
  pool: [0, 7, -6, 24],
  sun: 0.55,
  lead: 1.3,
  tail: 1.05,

  camera(cue, shot, view) {
    const size = view.mode === 'tall' ? [8.6, 9.6] : [8.8, 11.4];
    return [
      shot(cue.in(0.3), { focus: [-17, 6.2, -1], distance: 11, pitch: -22 }),
      ...cue.holds(({ time, frame, through }) =>
        shot(time, {
          focus: [lerp(-15, 15, through), 5.9, 0],
          size,
          yaw: lerp(13, -15, through),
          pitch: 4,
          frame,
        }),
      ),
      shot(cue.out(0.45), { focus: [20, 4.6, -1], distance: 11, yaw: -50, pitch: 2 }),
      shot(cue.out(1), { focus: [34, 2.4, -1.2], distance: 8, yaw: -88 }),
    ];
  },

  build(kit) {
    const { colors } = kit;
    const cycles = traffic();
    kit.monument('SYSTEMVERILOG', { size: 5.3, depth: 0.7, z: 0.8 });

    const mint = new Color('#e4fff2');
    const gold = new Color('#ffd23d');
    const quiet = new Color('#7fd6ae');
    const signalPaint = kit.paint({ gloss: 0.08, self: 0.45 });
    const solid = kit.swarm(kit.cube(), signalPaint, 260, { shadows: ['floor', 'back'] });
    const tips = kit.swarm(tipGeometry(), signalPaint, 60, { shadows: ['back'] });
    const ghost = kit.swarm(kit.cube(), kit.paint({ color: colors.deep, gloss: 0.02 }), 260, { shadows: [] });
    for (let i = 0; i < solid.count; i += 1) solid.setColorAt(i, mint);
    for (let i = 0; i < tips.count; i += 1) tips.setColorAt(i, mint);
    const values = new Labels(kit, VALUES, 24, { color: '#063525' });

    // The recording head: a cursor with the name of each signal on its right.
    const head = new Group();
    kit.group.add(head);
    const names = kit.paint({ color: mint, gloss: 0.06, self: 0.45 });
    const cursor = kit.mesh(kit.cube(), names, { parent: head, shadows: ['back'] });
    cursor.scale.set(0.07, 9.7, 0.07);
    cursor.position.set(0, 5.95, -0.42);
    [
      ['CLK', LANES.clk],
      ['VALID', LANES.valid],
      ['READY', LANES.ready],
      ['DATA', LANES.data],
    ].forEach(([word, y]) => {
      const geometry = lettering(word, { size: 0.74, depth: 0.22, tracking: 0.06 });
      geometry.computeBoundingBox();
      const name = kit.mesh(geometry, names, { parent: head, shadows: ['back'] });
      name.position.set(0.75 - geometry.boundingBox.min.x, y - 0.37, 0.35);
    });

    let used = 0;
    let faint = 0;
    let points = 0;
    let headX = 0;

    /** One piece of a line, recorded up to the head and faint beyond it. */
    const bar = (x0, x1, y, height, color) => {
      const recorded = Math.min(x1, headX, EDGE);
      if (recorded - x0 > 0.001 && used < solid.count) {
        put(solid, used, (x0 + recorded) / 2, y, 0, recorded - x0, height, LINE.depth);
        color.toArray(solid.instanceColor.array, used * 3);
        used += 1;
      }
      const start = Math.max(x0, headX + 4.6);
      const end = Math.min(x1, EDGE);
      if (end - start > 0.001 && faint < ghost.count) {
        put(ghost, faint, (start + end) / 2, y, 0, end - start, LINE.ghost, 0.1);
        faint += 1;
      }
    };
    const rise = (x, y, color) => {
      if (x > EDGE) return;
      if (x < headX) {
        // Slightly larger than the ends of the lines it connects, because the two may differ in colour.
        put(solid, used, x, y, 0, LINE.solid, SWING + LINE.solid + 0.03, LINE.depth + 0.03);
        color.toArray(solid.instanceColor.array, used * 3);
        used += 1;
      } else if (x > headX + 4.6) {
        put(ghost, faint, x, y, 0, LINE.ghost, SWING + LINE.ghost, 0.1);
        faint += 1;
      }
    };
    const tip = (x, y, turn, color) => {
      if (x > Math.min(headX, EDGE) || points >= tips.count) return;
      putTurned(tips, points, x, y, 0, 0, 0, turn, 0.24, SWING, LINE.depth);
      color.toArray(tips.instanceColor.array, points * 3);
      points += 1;
    };
    const signal = (lane, x, on, before) => {
      const color = on ? mint : quiet;
      const lag = CYCLE * 0.07;
      bar(x + lag, x + CYCLE + lag, lane + (on ? SWING / 2 : -SWING / 2), LINE.solid, color);
      if (on !== before) rise(x + lag, lane, mint);
    };

    const state = { cycle: 0, flow: 0, onBeat: false, whole: 0, slip: 0 };

    return {
      update({ through, lead, tail, clock, onBeat, dt }) {
        headX = lerp(-15, 15, through) - (1 - lead) * 3 + tail * 6;
        if (onBeat) {
          // An edge of the clock passes the recording head on every beat, however fast the head itself travels.
          const aim = (clock / BEAT) * (CYCLE / 2) - headX;
          if (!state.onBeat) {
            state.whole = Math.round((state.flow - aim) / CYCLE) * CYCLE;
            state.slip = state.flow - aim - state.whole;
          }
          state.slip *= Math.exp(-4 * dt);
          state.flow = aim + state.whole + state.slip;
        } else {
          state.flow += dt * SPEED;
        }
        state.onBeat = onBeat;
        const { flow } = state;
        const first = Math.floor((headX - REACH + flow) / CYCLE);
        const last = Math.ceil((headX + REACH + flow) / CYCLE);
        used = 0;
        faint = 0;
        points = 0;
        let printed = 0;

        for (let k = first; k <= last; k += 1) {
          const index = ((k % COUNT) + COUNT) % COUNT;
          const cycle = cycles[index];
          const before = cycles[(index + COUNT - 1) % COUNT];
          const x = k * CYCLE - flow;

          bar(x, x + CYCLE / 2, LANES.clk + SWING / 2, LINE.solid, mint);
          bar(x + CYCLE / 2, x + CYCLE, LANES.clk - SWING / 2, LINE.solid, mint);
          rise(x, LANES.clk, mint);
          rise(x + CYCLE / 2, LANES.clk, mint);
          signal(LANES.valid, x, cycle.valid, before.valid);
          signal(LANES.ready, x, cycle.ready, before.ready);

          const lag = CYCLE * 0.07;
          if (!cycle.valid) {
            bar(x + lag, x + CYCLE + lag, LANES.data, LINE.solid * 0.7, quiet);
          } else if (cycle.starts) {
            // A value stays on the bus until it has been taken.
            let length = 1;
            while (length < 12 && !cycles[(index + length - 1) % COUNT].moved) length += 1;
            const from = x + lag;
            const to = from + length * CYCLE;
            const taken = to - CYCLE;
            const middle = Math.max(from + 0.24, taken);
            bar(from + 0.24, middle, LANES.data, SWING, mint);
            bar(middle, to - 0.24, LANES.data, SWING, gold);
            tip(from + 0.24, LANES.data, Math.PI, length > 1 ? mint : gold);
            tip(to - 0.24, LANES.data, 0, gold);
            if (from + 1.5 < headX && printed < 24) {
              values.set(printed, cycle.value, from + 1.02, LANES.data, LINE.depth / 2 + 0.012, 0.98);
              printed += 1;
            }
          }
        }
        for (let i = used; i < solid.count; i += 1) put(solid, i, 0, -5, 0, 1e-5);
        for (let i = faint; i < ghost.count; i += 1) put(ghost, i, 0, -5, 0, 1e-5);
        for (let i = points; i < tips.count; i += 1) put(tips, i, 0, -5, 0, 1e-5);
        for (let i = printed; i < 24; i += 1) values.set(i, 0, 0, -5, 0, 1e-5);
        commit(solid, true);
        commit(tips, true);
        commit(ghost);
        values.commit();

        head.position.x = headX;
        state.cycle = (headX + flow) / CYCLE;
      },

      /** Rides on the clock at the recording head and jumps on every edge. */
      bit(_, pose) {
        const phase = state.cycle - Math.floor(state.cycle);
        const up = LANES.clk + SWING / 2 + 0.34;
        const down = LANES.clk - SWING / 2 + 0.34;
        const rising = smooth(0.86, 1, phase);
        const falling = smooth(0.38, 0.5, phase);
        const level = phase < 0.6 ? lerp(up, down, falling) : lerp(down, up, rising);
        const jump = Math.sin(Math.PI * clamp(ramp(0.86, 1, phase))) * 0.7;
        pose.position.set(headX, level + jump, 0.45);
        pose.turn.set(0, 0, -rising * Math.PI * 0.5);
        pose.size = 0.46;
      },
    };
  },
};
