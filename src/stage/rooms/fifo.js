import { Color, ExtrudeGeometry, Path, Shape } from 'three';
import { clamp, easeIn, hop, lerp, ramp, smooth, TAU } from '../../lib/math.js';
import { BEAT } from '../../lib/tempo.js';
import { commit, putTurned } from '../kit.js';
import { Labels } from '../labels.js';
import { lettering } from '../lettering.js';
import { addTraces } from '../traces.js';

/** A ring buffer with 16 places, standing upright like a clock. */
const DEPTH = 16;
const HUB = { x: 0, y: 5.3 };
const RING = { inner: 2.32, outer: 3.42, rim: 3.86 };
const SLOT = (RING.inner + RING.outer) / 2;
const CLOCK = BEAT / 2;
/** How far the waiting words reach to the left before they turn, and how many are visible. */
const QUEUE = { turn: 6, length: 17 };

/** What happens in each part of the show: [words written per clock, words read per clock, clocks]. */
const PROGRAM = [
  [1, 0, 16], // write until full
  [0, 0, 4],
  [0, 1, 16], // read until empty
  [0, 0, 4],
  [1, 0, 5],
  [1, 1, 22], // write and read in the same cycle
  [0, 0, 5], // reset with words still inside
];
const LENGTH = PROGRAM.reduce((sum, [, , clocks]) => sum + clocks, 0);
const WORDS = PROGRAM.reduce((sum, [write, , clocks]) => sum + write * clocks, 0);
const RESET = LENGTH - 3;
/** The two words of each round that are the red bit. */
const RED = [5, 27];

/** How many words have been written and read after `time` clocks, with a soft step inside every clock. */
function counters(time) {
  const written = { value: 0 };
  let read = 0;
  let start = 0;
  for (const [write, take, clocks] of PROGRAM) {
    const inside = clamp(time - start, 0, clocks);
    const whole = Math.floor(inside);
    const steps = whole + smooth(0, 0.8, inside - whole);
    written.value += write * steps;
    read += take * steps;
    start += clocks;
  }
  return [written.value, read];
}

const angleOf = (slot) => Math.PI / 2 - (slot / DEPTH) * TAU;

/** One place in the ring: a piece of a flat ring with a little air on both sides. */
function trayGeometry() {
  const half = Math.PI / DEPTH - 0.022;
  const shape = new Shape();
  shape.absarc(0, 0, RING.outer - 0.04, -half, half, false);
  shape.absarc(0, 0, RING.inner + 0.04, half, -half, true);
  shape.closePath();
  return new ExtrudeGeometry(shape, {
    depth: 0.42,
    curveSegments: 5,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 1,
  });
}

function rimGeometry() {
  const shape = new Shape();
  shape.absarc(0, 0, RING.rim, 0, TAU, false);
  const hole = new Path();
  hole.absarc(0, 0, RING.outer + 0.05, 0, TAU, true);
  shape.holes.push(hole);
  return new ExtrudeGeometry(shape, { depth: 0.66, curveSegments: 48, bevelEnabled: false });
}

/** A round marker with a tip that points along −x. */
function markerGeometry() {
  const shape = new Shape();
  shape.moveTo(-1.42, 0);
  shape.lineTo(-0.66, -0.75);
  shape.absarc(0, 0, 1, Math.PI * 1.27, Math.PI * 0.73 + TAU, false);
  shape.closePath();
  return new ExtrudeGeometry(shape, {
    depth: 0.6,
    curveSegments: 20,
    bevelThickness: 0.06,
    bevelSize: 0.06,
    bevelSegments: 1,
  });
}

export const fifo = {
  id: 'fifo',
  exit: 'forward',
  size: { half: 13, height: 12.5, back: 8 },
  pool: [0, 5.6, -8, 11],
  sun: 0.55,
  lead: 1.3,
  tail: 1.35,
  opening: { half: 2.3, before: [1.05, 0.55] },

  camera(cue, shot, view) {
    const size = view.mode === 'wide' ? [8.9, 10.2] : [9.9, 9.9];
    const turns = view.mode === 'wide' ? [[26, 9]] : [[26, 12], [2, -12]];
    return [
      shot(cue.in(0.34), { focus: [-0.6, 4.7, 1], distance: 11.4, yaw: 62, pitch: 5 }),
      ...cue.holds(({ time, frame, beat, end }) => {
        const yaw = turns[Math.min(beat, turns.length - 1)][end];
        return shot(time, { focus: [0, HUB.y - 0.05, 0], size, yaw, pitch: lerp(5, 1, (beat + end) / 2), frame });
      }),
      shot(cue.out(0.5), { focus: [0, HUB.y, 0], distance: 8.6, roll: 14 }),
      shot(cue.out(1), { focus: [0, HUB.y, -16], distance: 7.4, roll: 0 }),
    ];
  },

  build(kit) {
    const { colors } = kit;
    kit.monument('FI', { size: 6.8, x: -8.1, tracking: 0.07 });
    kit.monument('FO', { size: 6.8, x: 8.3, tracking: 0.07 });
    const pulse = addTraces(kit, 'floor', [
      { points: [[-13, 0.8], [-4, 0.8], [-2.4, 2.4], [-2.4, 14]], lanes: 6 },
      { points: [[13, 0.8], [4, 0.8], [2.4, 2.4], [2.4, 14]], lanes: 6 },
    ]);

    const lime = new Color('#d9ee45');
    const white = new Color('#ffffff');
    const night = new Color('#07272b');
    const mix = new Color();

    const trays = kit.swarm(trayGeometry(), kit.paint({ gloss: 0.1, self: 0.3 }), DEPTH, { shadows: ['back', 'floor'] });
    for (let i = 0; i < DEPTH; i += 1) trays.setColorAt(i, colors.deep);
    const rim = kit.mesh(rimGeometry(), kit.paint({ color: night, gloss: 0.12, self: 0.3 }), { shadows: ['back', 'floor'] });
    const numbers = new Labels(kit, Array.from({ length: DEPTH }, (_, i) => String(i)), DEPTH, { color: '#d8fbfb' });

    // The words: waiting on the left, stored in the ring, leaving on the right.
    const words = kit.swarm(kit.cube(), kit.paint({ gloss: 0.14, self: 0.45 }), WORDS, { shadows: ['back', 'floor'] });
    for (let i = 0; i < WORDS; i += 1) words.setColorAt(i, lime);

    const markers = kit.swarm(markerGeometry(), kit.paint({ gloss: 0.12, self: 0.5 }), 2, { shadows: ['back'] });
    markers.setColorAt(0, white);
    markers.setColorAt(1, night);
    const writeName = new Labels(kit, ['WR'], 1, { color: '#07272b' });
    const readName = new Labels(kit, ['RD'], 1, { color: '#ffffff' });

    // The number in the middle is the count of words inside, or the flag that is raised.
    const faces = [];
    for (let i = 1; i < DEPTH; i += 1) faces[i] = lettering(String(i), { size: 1.3, depth: 0.3, tracking: 0.05 });
    faces[0] = lettering('EMPTY', { size: 0.6, depth: 0.3, tracking: 0.05 });
    faces[DEPTH] = lettering('FULL', { size: 0.86, depth: 0.3, tracking: 0.05 });
    const heights = faces.map((_, i) => (i === 0 ? 0.6 : i === DEPTH ? 0.86 : 1.3));
    const count = kit.mesh(faces[0], kit.paint({ color: white, gloss: 0.06, self: 0.65 }), { shadows: ['back'] });

    const place = { x: 0, y: 0, z: 0, turn: 0, long: 0, wide: 0, deep: 0 };
    const spare = { x: 0, y: 0, z: 0 };
    const state = { time: 0, written: 0, read: 0, spin: 0 };

    /** Where word `k` is, given how many words have been written and read. */
    const locate = (k, written, read, flush, spin, out) => {
      const angle = angleOf(k % DEPTH) + spin;
      const slotX = HUB.x + Math.cos(angle) * SLOT;
      const slotY = HUB.y + Math.sin(angle) * SLOT;
      const waiting = k - written;
      const gone = read - k;
      out.turn = 0;
      out.long = 0.66;
      out.wide = 0.66;
      out.deep = 0.66;
      if (waiting >= 0) {
        // The queue runs to the left wall and turns the corner towards the viewer.
        const along = waiting * 0.95;
        out.x = -5.35 - Math.min(along, QUEUE.turn);
        out.y = HUB.y;
        out.z = 0.9 + Math.max(0, along - QUEUE.turn);
        const far = smooth(QUEUE.length, QUEUE.length - 1.4, waiting);
        out.long *= far;
        out.wide *= far;
        out.deep *= far;
      } else if (gone <= 0) {
        const f = clamp(-waiting);
        out.x = lerp(-5.35, slotX, f);
        out.y = lerp(HUB.y, slotY, f);
        out.z = 0.9 + hop(f) * 1.5;
        out.turn = angle * f;
        out.long = lerp(0.66, 0.92, f);
        out.wide = lerp(0.66, 0.82, f);
        const keep = k >= WORDS - 5 ? 1 - flush : 1;
        out.long *= keep;
        out.wide *= keep;
        out.deep *= keep;
      } else {
        const f = clamp(gone);
        const queue = Math.max(0, gone - 1);
        out.x = lerp(slotX, 5.35, f) + queue * 0.95;
        out.y = lerp(slotY, HUB.y, f);
        out.z = 0.9 + hop(f) * 1.5;
        out.turn = angle * (1 - f);
        const far = smooth(8.2, 7, queue);
        out.long = lerp(0.92, 0.66, f) * far;
        out.wide = lerp(0.82, 0.66, f) * far;
        out.deep *= far;
      }
      return out;
    };

    return {
      update({ clock, lead, tail }) {
        const time = (clock / CLOCK) % LENGTH;
        const [written, read] = counters(time);
        const flush = smooth(RESET, RESET + 0.7, time);
        const spin = easeIn(tail, 1.7) * -3.4;
        const show = smooth(0.3, 0.95, lead);
        Object.assign(state, { time, written, read, flush, spin });

        const inside = Math.round(flush > 0.5 ? 0 : written - read);
        for (let i = 0; i < DEPTH; i += 1) {
          const angle = angleOf(i) + spin;
          const start = smooth(0.1 + i * 0.03, 0.42 + i * 0.03, lead);
          // Trays arrive one after the other and swing into the ring.
          const reach = 1 + (1 - start) * 1.6;
          const swing = (1 - start) * 1.2;
          putTurned(
            trays,
            i,
            HUB.x + Math.cos(angle) * (reach - 1) * SLOT,
            HUB.y + Math.sin(angle) * (reach - 1) * SLOT,
            (1 - start) * 3,
            0,
            0,
            angle + swing,
            start + 1e-4,
          );
          const nearWrite = Math.abs(((written - i + DEPTH * 3) % DEPTH) - 0.5) < 0.5 && inside > 0 ? 1 : 0;
          mix.copy(colors.deep).lerp(inside === DEPTH ? lime : colors.light, inside === DEPTH ? 0.35 : nearWrite * 0.5);
          mix.toArray(trays.instanceColor.array, i * 3);
          numbers.set(
            i,
            i,
            HUB.x + Math.cos(angle) * (RING.outer + RING.rim) * 0.5,
            HUB.y + Math.sin(angle) * (RING.outer + RING.rim) * 0.5,
            0.69,
            0.5 * show,
          );
        }
        commit(trays, true);
        numbers.commit();
        rim.position.set(HUB.x, HUB.y, 0);
        rim.scale.setScalar(Math.max(1e-3, show));

        // Words of the next round queue up while the last ones of this round are leaving.
        const quiet = show * (1 - smooth(0.02, 0.3, tail));
        for (let k = 0; k < WORDS; k += 1) {
          const later = read - k > 9 || (k >= WORDS - 5 && flush >= 1);
          const word = later ? k + WORDS : k;
          if (later) locate(word, written, read, 0, 0, place);
          else locate(word, written, read, flush, spin, place);
          // The queue is already there when the camera comes in, the ring is not.
          const present = word >= written ? 1 - smooth(0.02, 0.3, tail) : quiet;
          const own = RED.includes(k) ? 0 : present;
          putTurned(words, k, place.x, place.y, place.z, 0, 0, place.turn, place.long * own + 1e-4, place.wide * own + 1e-4, place.deep * own + 1e-4);
        }
        commit(words);

        // The write pointer runs outside the ring, the read pointer inside it.
        const rewind = smooth(RESET, RESET + 2.4, time);
        const home = Math.ceil(WORDS / DEPTH) * DEPTH;
        const aim = [lerp(written, home, rewind), lerp(read, home, rewind)];
        const size = [0.5, 0.4];
        const radius = [RING.rim + 0.72, RING.inner - 0.6];
        aim.forEach((slot, i) => {
          const angle = angleOf(slot) + spin;
          const x = HUB.x + Math.cos(angle) * radius[i];
          const y = HUB.y + Math.sin(angle) * radius[i];
          const s = size[i] * quiet + 1e-4;
          putTurned(markers, i, x, y, 0.1, 0, 0, i ? angle + Math.PI : angle, s, s, 0.9 * quiet + 1e-4);
          (i ? readName : writeName).set(0, 0, x, y, 0.1 + 0.6 * 0.9 + 0.08, s * 1.7);
        });
        commit(markers);
        writeName.commit();
        readName.commit();

        const face = faces[clamp(inside, 0, DEPTH)];
        if (count.geometry !== face) {
          count.geometry = face;
          count.children[0].geometry = face;
        }
        count.scale.setScalar(Math.max(1e-3, quiet));
        count.position.set(HUB.x, HUB.y - (heights[inside] / 2) * quiet, 0.4);
        pulse(clock);
      },

      /** The bit is one word among the others: it waits its turn, is stored, and is read again. */
      bit({ tail }, pose) {
        const { time, written, read, flush, spin } = state;
        const [first, second] = RED;
        locate(first, written, read, flush, spin, place);
        locate(second, written, read, flush, spin, spare);
        const back = smooth(27, 33, time);
        const { position } = pose;
        position.set(lerp(place.x, spare.x, back), lerp(place.y, spare.y, back) + hop(back) * 4.2, lerp(place.z, spare.z, back) + hop(back) * 1.4);
        pose.turn.z = lerp(place.turn, spare.turn, back);

        // After its second trip it flies back to the queue for the next round.
        const again = smooth(LENGTH - 9, LENGTH - 1.5, time);
        if (again > 0) {
          locate(first + WORDS, written, read, 0, 0, place);
          position.set(lerp(spare.x, place.x, again), lerp(spare.y, place.y, again) + hop(again) * 4.2, lerp(spare.z, place.z, again) + hop(again) * 1.4);
          pose.turn.z = lerp(spare.turn, 0, again);
        }
        pose.size = 0.78;
        const ahead = smooth(0, 0.3, tail);
        position.x = lerp(position.x, HUB.x, ahead);
        position.y = lerp(position.y, HUB.y, ahead);
        position.z = lerp(position.z, lerp(2.4, -7, ramp(0.24, 0.82, tail)), ahead);
        pose.turn.z *= 1 - ahead;
        pose.size = lerp(pose.size, 0.5, ahead);
      },
    };
  },
};
