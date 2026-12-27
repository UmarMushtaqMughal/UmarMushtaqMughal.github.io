import { BoxGeometry, Color, CylinderGeometry } from 'three';
import { clamp, hop, random, smooth, TAU } from '../lib/math.js';
import { balloonGeometry } from './balloon.js';
import { RED } from './bit.js';
import { commit, putTurned } from './kit.js';
import { pawnGeometry } from './pawn.js';

const QUARTER = Math.PI / 2;

/** The shapes all miniatures are made of. Each one is drawn in a single call for the whole chip. */
const SHAPES = {
  cube: () => new BoxGeometry(1, 1, 1),
  round: () => new CylinderGeometry(0.5, 0.5, 1, 36),
  pawn: () => pawnGeometry(10),
  balloon: () => balloonGeometry(14, 9),
};

/*
 * One miniature per room, in film order. `needs` counts its parts by shape. `build` paints the parts once and
 * returns a function that places them for a moment in time. The origin is the middle of the top of its block.
 */

/** The wafer that stands behind the portrait. */
const start = {
  needs: { round: 1, cube: 45 },
  build(color) {
    const dies = [];
    for (let u = -3; u <= 3; u += 1) {
      for (let v = -3; v <= 3; v += 1) if (Math.hypot(u, v) < 3.7) dies.push([u, v]);
    }
    const next = random(4);
    const sheen = ['#a9b7c6', '#9fb8b4', '#b7a9cf', '#c3b3b0', '#93a7bd'];
    color.round(0, '#6d7a87');
    dies.forEach((_, i) => color.cube(i, sheen[Math.floor(next() * sheen.length)]));
    return (place) => {
      place.round(0, 0, 1.04, -0.62, 2.06, 0.08, 2.06, QUARTER);
      dies.forEach(([u, v], i) => place.cube(i, u * 0.255, 1.04 + v * 0.255, -0.575, 0.225, 0.225, 0.02));
    };
  },
};

/** The graduation cap with its tassel, and the diploma. */
const education = {
  needs: { round: 3, cube: 5 },
  build(color) {
    const cloth = '#15110d';
    const silk = '#b3122a';
    color.round(0, cloth);
    color.round(1, '#fff6df');
    color.round(2, silk);
    color.cube(0, cloth);
    for (let i = 1; i < 5; i += 1) color.cube(i, silk);
    return (place, clock) => {
      const y = 0.98 + Math.sin(clock * 1.3) * 0.07;
      const turn = clock * 0.35;
      const swing = Math.sin(clock * 1.7) * 0.18;
      const [cx, cz] = [Math.cos(turn), -Math.sin(turn)];
      place.round(0, 0, y - 0.2, -0.16, 0.98, 0.36, 0.98);
      place.cube(0, 0, y, -0.16, 1.45, 0.07, 1.45, 0, turn + QUARTER / 2);
      place.cube(1, 0, y + 0.06, -0.16, 0.13, 0.08, 0.13, 0, turn);
      place.cube(2, cx * 0.49, y + 0.05, -0.16 + cz * 0.49, 0.98, 0.035, 0.035, 0, turn);
      place.cube(3, cx * 0.99, y - 0.16, -0.16 + cz * 0.99, 0.035, 0.42, 0.035, 0, turn, swing);
      place.cube(4, cx * 0.99 + swing * 0.24, y - 0.47, -0.16 + cz * 0.99, 0.12, 0.28, 0.12, 0, turn, swing);
      place.round(1, -0.95, 0.13, 0.28, 0.24, 1.05, 0.24, QUARTER, 0, 0.5);
      place.round(2, -0.95, 0.13, 0.28, 0.26, 0.15, 0.26, QUARTER, 0, 0.5);
    };
  },
};

/** The clock signal and a data bus, scrolling towards the playhead. */
const skills = {
  needs: { cube: 31 },
  build(color) {
    const edge = 2.02;
    const half = 0.42;
    const waves = 12;
    for (let i = 0; i < waves * 2; i += 1) color.cube(i, '#e9fff5');
    for (let i = 24; i < 30; i += 1) color.cube(i, '#f2bb2e');
    color.cube(30, '#e9fff5');
    return (place, clock) => {
      const shift = (clock * 0.5) % (2 * half);
      const clip = (from, to) => [clamp(from, -edge, edge), clamp(to, -edge, edge)];
      for (let i = 0; i < waves; i += 1) {
        const at = -edge - 2 * half + shift + i * half;
        const [from, to] = clip(at, at + half);
        const high = i % 2 === 0;
        place.cube(i, (from + to) / 2, high ? 1.36 : 0.92, -0.42, to - from, 0.08, 0.2);
        place.cube(i + waves, at, 1.14, -0.42, 0.08, Math.abs(at) < edge ? 0.52 : 0, 0.2);
      }
      for (let i = 0; i < 6; i += 1) {
        const at = -edge - 2 * half + shift + i * 2 * half;
        const [from, to] = clip(at + 0.05, at + 2 * half - 0.05);
        place.cube(24 + i, (from + to) / 2, 0.42, -0.42, to - from, 0.36, 0.2);
      }
      place.cube(30, edge + 0.04, 0.82, -0.42, 0.045, 1.6, 0.26);
    };
  },
};

/** The five pipeline stages with their registers, and an instruction in each. */
const riscv = {
  needs: { cube: 42 },
  build(color) {
    const turn = 0.5;
    const pitch = 0.86;
    const [ux, uz] = [Math.cos(turn), -Math.sin(turn)];
    for (let i = 0; i < 20; i += 1) color.cube(i, '#f2f5ff');
    for (let i = 20; i < 36; i += 1) color.cube(i, '#ffd23d');
    for (let i = 36; i < 42; i += 1) color.cube(i, '#0b1650');
    const frame = (place, first, at, size, bar, depth) => {
      const [x, z] = [ux * at, uz * at];
      const reach = (size - bar) / 2;
      const y = 0.68;
      place.cube(first, x, y + reach, z, depth, bar, size, 0, turn);
      place.cube(first + 1, x, y - reach, z, depth, bar, size, 0, turn);
      const [sx, sz] = [-uz * reach, ux * reach];
      place.cube(first + 2, x + sx, y, z + sz, depth, size - 2 * bar, bar, 0, turn);
      place.cube(first + 3, x - sx, y, z - sz, depth, size - 2 * bar, bar, 0, turn);
    };
    return (place, clock) => {
      for (let i = 0; i < 5; i += 1) frame(place, i * 4, (i - 2) * pitch, 1.24, 0.17, 0.26);
      for (let i = 0; i < 4; i += 1) frame(place, 20 + i * 4, (i - 1.5) * pitch, 1.08, 0.1, 0.06);
      const step = smooth(0.3, 0.9, (clock / 1.1) % 1);
      for (let i = 0; i < 6; i += 1) {
        const at = i - 1 + step;
        const size = 0.42 * smooth(-0.9, -0.2, at) * smooth(4.9, 4.2, at);
        place.cube(36 + i, ux * (at - 2) * pitch, 0.68, uz * (at - 2) * pitch, size, size, size, 0, turn);
      }
    };
  },
};

/** The systolic array: work moves through it as a diagonal wave, results leave on the right. */
const npu = {
  needs: { cube: 37 },
  build(color) {
    const from = new Color('#6a4bd8');
    const to = new Color('#ffffff');
    color.cube(0, '#221048');
    for (let i = 0; i < 36; i += 1) {
      const column = i % 6;
      color.cube(i + 1, column === 5 ? '#b9d32c' : from.clone().lerp(to, column / 4.5));
    }
    return (place, clock) => {
      place.cube(0, 0, 0.06, -0.22, 2.72, 0.12, 2.3);
      for (let i = 0; i < 36; i += 1) {
        const column = i % 6;
        const row = Math.floor(i / 6);
        const lift = Math.max(0, Math.sin(clock * 2.2 - (column + row) * 0.62)) ** 2;
        const height = 0.2 + column * 0.05 + lift * 0.42;
        place.cube(i + 1, (column - 2.5) * 0.43, 0.12 + height / 2, -0.22 + (row - 2.5) * 0.36, 0.37, height, 0.3);
      }
    };
  },
};

/** The two caches as towers of lines, in the colours of their states. */
const cache = {
  needs: { cube: 38 },
  build(color) {
    const states = ['#0b8a90', '#1d2400', '#ffffff', '#0b8a90', '#eaf58c', '#0b8a90'];
    const next = random(9);
    const phases = Array.from({ length: 36 }, () => next() * 20);
    color.cube(0, '#1d2400');
    color.cube(1, '#1d2400');
    const shown = phases.map(() => -1);
    return (place, clock) => {
      for (let tower = 0; tower < 2; tower += 1) {
        const x = tower ? 0.76 : -0.76;
        place.cube(tower, x, 0.05, -0.2, 1.24, 0.1, 1.5);
        for (let i = 0; i < 18; i += 1) {
          const line = tower * 18 + i;
          const beat = clock * 0.4 + phases[line];
          // Now and then a line slides out, changes its state and slides back.
          const out = hop(clamp((beat % 6) / 0.6));
          const state = Math.floor((beat + 5.7) / 6) * 5 + line * 7;
          if (state !== shown[line]) color.cube(line + 2, states[state % states.length]);
          shown[line] = state;
          const y = 0.17 + Math.floor(i / 2) * 0.128;
          place.cube(line + 2, x + (i % 2 ? 0.285 : -0.285), y, -0.2 + out * 0.4, 0.54, 0.088, 1.26);
        }
      }
    };
  },
};

/** The FIFO as a ring of slots. Writes fill it ahead, reads empty it behind. */
const fifo = {
  needs: { cube: 14 },
  build(color) {
    const slots = 14;
    const shown = new Array(slots).fill(-1);
    return (place, clock) => {
      const turn = -0.3;
      const tail = Math.floor(clock * 1.6);
      const level = 5 + Math.round(2.5 * Math.sin(clock * 0.7));
      for (let i = 0; i < slots; i += 1) {
        const taken = (((i - tail) % slots) + slots) % slots < level ? 1 : 0;
        if (taken !== shown[i]) color.cube(i, taken ? '#c9dc3c' : '#03363a');
        shown[i] = taken;
        const angle = QUARTER - (i / slots) * TAU;
        const radius = 0.5 + taken * 0.04;
        const out = Math.cos(angle) * radius;
        place.cube(
          i,
          out * Math.cos(turn),
          0.8 + Math.sin(angle) * radius,
          -0.2 - out * Math.sin(turn),
          0.3,
          0.19,
          0.3 + taken * 0.08,
          0,
          turn,
          angle,
        );
      }
    };
  },
};

/** Keccak's block of lanes, and ASCON's ring. */
const crypto = {
  needs: { cube: 144 },
  build(color) {
    const next = random(31);
    const phases = Array.from({ length: 144 }, () => next() * 40);
    const shown = phases.map(() => -1);
    const wheel = 24;
    const flip = (i, clock) => {
      const state = Math.sin(Math.floor(clock * 1.5 + phases[i]) * 12.9898 + i * 78.233) > 0.1 ? 1 : 0;
      if (state !== shown[i]) color.cube(i, state ? RED : '#f3f1ec');
      shown[i] = state;
    };
    return (place, clock) => {
      for (let i = 0; i < 120; i += 1) {
        const x = i % 15;
        const y = Math.floor(i / 15) % 4;
        const z = Math.floor(i / 60);
        flip(i, clock);
        place.cube(i, -2 + x * 0.165, 0.26 + y * 0.235, -0.62 + z * 0.4, 0.145, 0.21, 0.36);
      }
      for (let i = 0; i < wheel; i += 1) {
        const angle = (i / wheel) * TAU + clock * 0.35;
        flip(120 + i, clock);
        place.cube(
          120 + i,
          1.42 + Math.cos(angle) * 0.47,
          0.72 + Math.sin(angle) * 0.47,
          -0.35,
          0.32,
          0.09,
          0.42,
          0,
          0,
          angle,
        );
      }
    };
  },
};

/** A small audience in front of a screen, with three contest balloons. */
const acm = {
  needs: { pawn: 13, balloon: 3, cube: 5 },
  build(color, palette) {
    const people = [];
    [3, 4, 6].forEach((count, row) => {
      for (let i = 0; i < count; i += 1) {
        const angle = ((i - (count - 1) / 2) * 0.42) / (0.8 + row * 0.42);
        const radius = 0.75 + row * 0.44;
        people.push([Math.sin(angle) * radius * 1.12, -0.95 + Math.cos(angle) * radius]);
      }
    });
    const clothes = [1, 2, 3, 4, 5, 6, 0, 3, 1, 5, 2, 4, 6];
    people.forEach((_, i) => color.pawn(i, palette[clothes[i]].wall));
    const balloons = [
      [-1.12, 0.2, 1.3, RED],
      [1.18, 0.1, 1.42, palette[1].wall],
      [1.3, 0.36, 1.08, palette[3].wall],
    ];
    balloons.forEach(([, , , tint], i) => {
      color.balloon(i, tint);
      color.cube(i + 2, '#3d0718');
    });
    color.cube(0, '#1c0710');
    color.cube(1, '#fff0f4');
    return (place, clock) => {
      place.cube(0, 0, 0.72, -0.98, 1.9, 1.12, 0.1);
      place.cube(1, 0, 0.74, -0.92, 1.68, 0.9, 0.02);
      people.forEach(([x, z], i) => {
        const jump = Math.abs(Math.sin(clock * 2.4 + i * 1.7)) * 0.07;
        place.pawn(i, x, jump, z, 0.48);
      });
      balloons.forEach(([x, z, y], i) => {
        const lean = Math.sin(clock * 0.9 + i * 2) * 0.06;
        place.cube(i + 2, x + lean / 2, y / 2, z, 0.02, y, 0.02, 0, 0, -lean / y);
        place.balloon(i, x + lean, y, z, 0.38);
      });
    };
  },
};

/** The free place at the end: four corners around the spot where the bit lands. */
const contact = {
  needs: { cube: 8 },
  build(color) {
    for (let i = 0; i < 8; i += 1) color.cube(i, '#14181d');
    return (place, clock) => {
      const reach = 0.46 + Math.sin(clock * 2.4) * 0.035;
      for (let i = 0; i < 4; i += 1) {
        const [sx, sz] = [i % 2 ? 1 : -1, i < 2 ? -1 : 1];
        place.cube(i * 2, sx * (reach - 0.1), 0.02, -0.12 + sz * reach, 0.27, 0.04, 0.07);
        place.cube(i * 2 + 1, sx * reach, 0.02, -0.12 + sz * (reach - 0.1), 0.07, 0.04, 0.27);
      }
    };
  },
};

const MODELS = [start, education, skills, riscv, npu, cache, fifo, crypto, acm, contact];

/** Every room once more, small enough to stand on its own block of the chip. */
export class Miniatures {
  constructor(kit, parent) {
    this.swarms = {};
    const first = MODELS.map(() => ({}));
    Object.entries(SHAPES).forEach(([shape, geometry]) => {
      let count = 0;
      MODELS.forEach(({ needs }, i) => {
        first[i][shape] = count;
        count += needs[shape] ?? 0;
      });
      const swarm = kit.swarm(geometry(), kit.paint({ gloss: 0.16, self: 0.2 }), count, { shadows: [], parent });
      const blank = new Color('#ffffff');
      for (let i = 0; i < count; i += 1) swarm.setColorAt(i, blank);
      this.swarms[shape] = swarm;
    });

    const tint = new Color();
    this.models = MODELS.map(({ build }, i) => {
      const spot = { x: 0, y: 0, z: 0, size: 0 };
      const place = {};
      const color = {};
      Object.entries(this.swarms).forEach(([shape, swarm]) => {
        const offset = first[i][shape];
        place[shape] = (part, x, y, z, sx, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) => {
          const { size } = spot;
          putTurned(
            swarm,
            offset + part,
            spot.x + x * size,
            spot.y + y * size,
            spot.z + z * size,
            rx,
            ry,
            rz,
            Math.max(sx * size, 1e-5),
            Math.max(sy * size, 1e-5),
            Math.max(sz * size, 1e-5),
          );
        };
        color[shape] = (part, value) => {
          tint.set(value).toArray(swarm.instanceColor.array, (offset + part) * 3);
          swarm.instanceColor.needsUpdate = true;
        };
      });
      return { spot, place, pose: build(color, kit.assets.palette) };
    });
  }

  /** Stand a miniature on a point, grown to a share of its full size. */
  pose(index, x, y, z, size, clock) {
    const { spot, place, pose } = this.models[index];
    Object.assign(spot, { x, y, z, size: Math.max(size, 1e-4) });
    pose(place, clock);
  }

  commit() {
    Object.values(this.swarms).forEach((swarm) => commit(swarm));
  }
}
