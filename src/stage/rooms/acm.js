import { Color, Vector3 } from 'three';
import { clamp, easeOut, hop, lerp, ramp, random, smooth, Spring, TAU } from '../../lib/math.js';
import { BEAT } from '../../lib/tempo.js';
import { balloonGeometry } from '../balloon.js';
import { blinking, bustFigure } from '../bust/bust.js';
import { commit, put, putTurned } from '../kit.js';
import { lettering } from '../lettering.js';
import { PAWN, pawnGeometry } from '../pawn.js';
import { addTraces } from '../traces.js';

/** The hall: people stand in arcs around the stage. */
const HALL = { rows: 10, first: 4.9, step: 1.12, spread: 1, gap: 0.98, center: -6.4 };
/** The classroom: eleven seats in each of ten rows. */
const SEATS = { columns: 11, rows: 10, x: 1.18, z: 1.24, front: -2.2 };
const DECK = { y: 0.8, z: -5.9, front: -3.8 };
/** How far a person sinks behind the desk when sitting down. */
const SITTING = 0.34;

/** One hop of the red bit, in seconds. */
const HOP = BEAT;
const WAVES = 5;
/** Balloons per team: thirteen problems, one balloon for each. */
const TEAMS = [3, 2, 1, 4, 3];

/** Overshoots its target a little, like a peg that pops up. */
const pop = (f) => 1 + 2.7 * (f - 1) ** 3 + 1.7 * (f - 1) ** 2;

/** Everyone in the hall, and where a part of them sits in the workshop. */
function gather() {
  const next = random(17);
  const people = [];
  for (let row = 0; row < HALL.rows; row += 1) {
    const radius = HALL.first + row * HALL.step;
    const count = Math.round((2 * HALL.spread * radius) / HALL.gap);
    for (let i = 0; i < count; i += 1) {
      const angle = lerp(-HALL.spread, HALL.spread, (i + 0.5) / count) + ((next() - 0.5) * 0.24) / radius;
      const r = radius + (next() - 0.5) * 0.22;
      people.push({
        x: Math.sin(angle) * r,
        z: HALL.center + Math.cos(angle) * r,
        phase: next() * TAU,
        size: 0.92 + next() * 0.16,
        color: Math.floor(next() * 10),
        seat: null,
      });
    }
  }

  // Those closest to the middle of the classroom take the seats, row by row.
  const middle = SEATS.front + ((SEATS.rows - 1) * SEATS.z) / 2;
  const students = [...people]
    .sort((a, b) => Math.hypot(a.x, a.z - middle) - Math.hypot(b.x, b.z - middle))
    .slice(0, SEATS.columns * SEATS.rows)
    .sort((a, b) => a.z - b.z);
  for (let row = 0; row < SEATS.rows; row += 1) {
    students
      .slice(row * SEATS.columns, (row + 1) * SEATS.columns)
      .sort((a, b) => a.x - b.x)
      .forEach((person, column) => {
        person.seat = { x: (column - (SEATS.columns - 1) / 2) * SEATS.x, z: SEATS.front + row * SEATS.z };
      });
  }
  return people;
}

/** A closed tour over people who stand within reach of each other. */
function tour(places, seed, [near, far], length) {
  const next = random(seed);
  const route = [Math.floor(next() * places.length)];
  const distance = (a, b) => Math.hypot(places[a].x - places[b].x, places[a].z - places[b].z);
  while (route.length < length) {
    const here = route[route.length - 1];
    // The last few hops have to lead home again.
    const leash = (length - route.length + 0.4) * far;
    const options = places
      .map((_, i) => i)
      .filter((i) => !route.includes(i) && distance(here, i) > near && distance(here, i) < far && distance(route[0], i) < leash);
    if (!options.length) break;
    route.push(options[Math.floor(next() * options.length)]);
  }
  return route.map((i) => places[i].index);
}

export const acm = {
  id: 'acm',
  exit: 'up',
  size: { half: 15, height: 16, back: 8 },
  pool: [0, 5.5, -8, 11],
  sun: 0.55,
  lead: 1.35,
  tail: 1.35,
  /** The balloons start to rise on the fourth beat. */
  hits: (cue) => [[3, cue.in(0.62)]],
  opening: { half: 3, before: [0.95, 0.5] },

  camera(cue, shot, view) {
    const tall = view.mode === 'tall';
    const hall = tall
      ? { focus: [0, 4.6, -5], size: [9.6, 10.6], yaw: [-9, 6], pitch: [13, 14] }
      : { focus: [0, 4.3, -4], size: [8.6, 11.6], yaw: [-9, 9], pitch: [13, 15] };
    const contest = tall
      ? { focus: [0, 3.4, -2], size: [9.6, 9.6], yaw: [16, 24], pitch: [16, 18] }
      : { focus: [0, 3.6, -3], size: [10, 11], yaw: [16, 24], pitch: [14, 16] };
    const lesson = tall
      ? { focus: [0, 0.4, 3], size: [10.4, 9.4], yaw: [-22, -32], pitch: [37, 35] }
      : { focus: [0, 0.5, 3.2], size: [15.6, 11.8], yaw: [-24, -34], pitch: [37, 35] };
    const poses = view.mode === 'wide' ? [hall, lesson] : [hall, contest, lesson];
    // The stage appears beside the title, not behind it.
    const beside = {
      wide: { width: 0.9, height: 0.84, x: 0.3, y: 0.04 },
      side: { width: 0.9, height: 0.84, x: 0.46, y: 0.06 },
      tall: { width: 0.9, height: 0.6, x: 0, y: 0.34 },
    }[view.mode];
    return [
      shot(cue.in(0.34), {
        focus: [0, 4.4, -8],
        distance: 9.5,
        pitch: 4,
        frame: beside,
      }),
      ...cue.holds(({ time, frame, beat, end }) => {
        const { focus, size, yaw, pitch } = poses[beat];
        return shot(time, { focus, size, yaw: yaw[end], pitch: pitch[end], frame, below: 14.4 });
      }),
      shot(cue.out(0.5), { focus: [0, 9.6, 1.2], distance: 13, yaw: -8, pitch: 4 }),
      shot(cue.out(1), { focus: [0, 25.4, 0.6], distance: 9.4, pitch: -68 }),
    ];
  },

  build(kit) {
    const { colors } = kit;
    const palette = kit.assets.palette;
    const pulse = addTraces(kit, 'back', [
      { points: [[-15, 11.6], [-10.4, 11.6], [-7.4, 8.6], [-3.6, 8.6]], lanes: 6 },
      { points: [[15, 11.6], [10.4, 11.6], [7.4, 8.6], [3.6, 8.6]], lanes: 6 },
      { points: [[-15, 3.4], [-11, 3.4], [-9.4, 1.8], [-9.4, 0]], lanes: 5 },
      { points: [[15, 3.4], [11, 3.4], [9.4, 1.8], [9.4, 0]], lanes: 5 },
    ]);

    // The opening to the last room becomes the screen above the stage. Everything on stage is made of boxes.
    const dark = new Color('#1c0710');
    const white = new Color(colors.plate);
    const boxes = [];
    const box = (color, x, y, z, sx, sy, sz, tilt = 0) => boxes.push({ color: new Color(color), at: [x, y, z, tilt, 0, 0, sx, sy, sz] });
    box(white, 0, DECK.y / 2, DECK.z, 12.4, DECK.y, 4.2);
    box(colors.light, 0, DECK.y / 4, DECK.front + 0.3, 13.4, DECK.y / 2, 0.7);
    // The speaker's desk with a microphone.
    box(dark, 0, DECK.y + 0.47, -4.75, 3.5, 0.94, 0.62);
    box(white, 0, DECK.y + 0.97, -4.72, 3.7, 0.08, 0.8);
    box(dark, 0.62, DECK.y + 1.24, -4.72, 0.035, 0.5, 0.035, 0.12);
    box(dark, 0.62, DECK.y + 1.52, -4.68, 0.11, 0.2, 0.11, 0.12);
    [-1, 1].forEach((side) => {
      [0, 1].forEach((level) => {
        const y = DECK.y + 0.86 + level * 1.72;
        box(dark, side * 5, y, -6.1, 1.5, 1.66, 1.3);
        box('#4a1424', side * 5, y - 0.22, -5.44, 1.04, 0.94, 0.04);
        box(colors.deep, side * 5, y - 0.22, -5.41, 0.4, 0.4, 0.04);
        box('#4a1424', side * 5, y + 0.52, -5.44, 0.44, 0.34, 0.04);
      });
    });
    const fixed = boxes.length;
    const lamps = 13;
    for (let i = 0; i < lamps; i += 1) box(palette[i % 10].wall, (i - (lamps - 1) / 2) * 0.96, DECK.y + 0.06, DECK.front - 0.14, 0.42, 0.12, 0.16);
    const frame = boxes.length;
    for (let i = 0; i < 4; i += 1) box(dark, 0, 0, 0, 1, 1, 1);
    const stage = kit.swarm(kit.cube(), kit.paint({ gloss: 0.12 }), boxes.length, { shadows: ['floor', 'back'] });
    boxes.forEach(({ color, at }, i) => {
      stage.setColorAt(i, color);
      putTurned(stage, i, ...at);
    });
    const lampColors = Array.from({ length: lamps }, (_, i) => stage.instanceColor.array.slice((fixed + i) * 3, (fixed + i) * 3 + 3));

    const name = kit.mesh(lettering('GIKI', { size: 0.52, depth: 0.05, tracking: 0.12 }), kit.paint({ color: white, self: 0.5 }), {
      shadows: [],
    });
    name.position.set(0, DECK.y + 0.2, -4.38);

    const sign = kit.monument('ACM', { size: 2.9, depth: 0.6, tracking: 0.09, z: 0.75, color: colors.plate });

    const { figure: speaker, bust } = bustFigure(kit, 2.5);
    speaker.position.set(0, DECK.y + 0.62, -5.3);
    kit.group.add(speaker);

    // The crowd, in the colours of all ten rooms.
    const people = gather();
    people.forEach((person, i) => {
      person.index = i;
    });
    const crowd = kit.swarm(pawnGeometry(), kit.paint({ gloss: 0.16 }), people.length, { shadows: [] });
    const clothes = palette.map(({ wall }) => wall.clone());
    clothes[8].set('#a3123f');
    clothes[9].set('#ffffff');
    people.forEach((person, i) => crowd.setColorAt(i, clothes[person.color]));
    kit.shadow(crowd, ['floor'], pawnGeometry(6, true));

    // ICPC tradition: a team gets a balloon for every problem it solves.
    const next = random(23);
    const hosts = [
      [-3.4, 0.6],
      [3.1, 2.4],
      [-2.7, 4.4],
      [4, -0.4],
      [-6.6, 2.4],
    ].map(([x, z]) => people.reduce((best, person) => (Math.hypot(person.x - x, person.z - z) < Math.hypot(best.x - x, best.z - z) ? person : best)));
    const balloons = TEAMS.flatMap((count, team) =>
      Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * TAU + team;
        const reach = count > 1 ? 0.62 : 0;
        return {
          host: hosts[team],
          x: Math.cos(angle) * reach,
          z: Math.sin(angle) * reach,
          y: 2.1 + next() * 0.7 + (i % 2) * 0.55,
          size: 0.95 + next() * 0.15,
          phase: next() * TAU,
          order: 0,
          spring: new Spring({ stiffness: 90, damping: 9 }),
        };
      }),
    );
    // The problems are solved in no particular order.
    const draws = balloons.map(() => next());
    balloons.forEach((balloon, i) => {
      balloon.order = draws.filter((draw) => draw < draws[i]).length;
    });
    const skins = kit.swarm(balloonGeometry(16, 10), kit.paint({ gloss: 0.55, self: 0.1 }), balloons.length);
    const strings = kit.swarm(kit.cube(), kit.paint({ color: dark, gloss: 0 }), balloons.length, { shadows: [] });
    const balloonColors = [0, 1, 2, 3, 4, 5, 6, 9, 1, 3, 5, 2, 4];
    balloons.forEach((_, i) => skins.setColorAt(i, clothes[balloonColors[i]]));

    // Workshop: a small FPGA board with four LEDs for everyone who sits.
    const students = people.filter((person) => person.seat);
    const benches = kit.swarm(kit.cube(), kit.paint({ gloss: 0.12 }), students.length * 3);
    const leds = kit.swarm(kit.cube(), kit.paint({ gloss: 0, self: 1 }), students.length * 4, { shadows: [] });
    const board = new Color('#0f7d56');
    const chip = new Color('#14181d');
    const on = new Color('#fff27a');
    const off = new Color('#0a4d36');
    students.forEach((_, i) => {
      benches.setColorAt(i * 3, white);
      benches.setColorAt(i * 3 + 1, board);
      benches.setColorAt(i * 3 + 2, chip);
      for (let k = 0; k < 4; k += 1) leds.setColorAt(i * 4 + k, off);
    });

    const inReach = people.filter(({ x, z }) => Math.abs(x) < 3.3 && z > -1.7 && z < 4.6);
    const overHeads = tour(inReach, 3, [1.2, 3.2], 16);
    const overBoards = tour(
      students.map(({ seat, index }) => ({ ...seat, index })).filter(({ x, z }) => Math.abs(x) < 5 && z > -2 && z < 8),
      8,
      [1.3, 3.8],
      18,
    );
    const seatOf = new Map(students.map((person, i) => [person.index, i]));

    const now = people.map(() => new Vector3());
    const landings = Array.from({ length: WAVES }, () => ({ time: -9, x: 0, z: 0, person: -1 }));
    const ride = { from: overHeads[0], to: overHeads[1], step: 1, start: -9, share: 0, teaching: false };
    const a = new Vector3();
    const b = new Vector3();
    const flight = new Vector3();
    let teach = 0;
    let age = 0;

    /** Where the bit touches down on a person: on the head, or on the board during the workshop. */
    const spot = (index, out) => {
      const { x, y, z } = now[index];
      const bench = teach > 0.5 && people[index].seat;
      out.set(x, bench ? 0.72 : y + PAWN * people[index].size, bench ? z - 0.66 : z);
      return out;
    };

    return {
      update({ clock, dt, lead, beat, beats, tail, camera, pointer }) {
        pulse(clock);
        teach = smooth(beats - 1.46, beats - 0.94, beat);
        age = lead > 0.62 ? age + dt : 0;

        // The red bit hops from head to head. Every landing sends a wave through the crowd.
        const since = clock - ride.start;
        if (since > HOP || since < 0) {
          const teaching = teach > 0.5;
          const goesOn = since > 0 && since < HOP * 2;
          if (goesOn) {
            const landing = landings.pop();
            spot(ride.to, a);
            Object.assign(landing, { time: ride.start + HOP, x: a.x, z: a.z, person: ride.to });
            landings.unshift(landing);
          }
          const route = teaching ? overBoards : overHeads;
          ride.step = teaching === ride.teaching ? ride.step + 1 : 0;
          ride.teaching = teaching;
          ride.from = ride.to;
          ride.to = route[ride.step % route.length];
          ride.start = goesOn ? ride.start + HOP : Math.floor(clock / HOP) * HOP;
          // When the film starts over, landings of the last time would lie in the future.
          if (!goesOn) landings.forEach((landing) => (landing.time = -9));
        }
        ride.share = ramp(0, HOP, clock - ride.start);

        const eyeZ = camera.position.z - kit.group.position.z;
        for (let i = 0; i < people.length; i += 1) {
          const person = people[i];
          const move = smooth(0, 1, clamp(teach * 1.6 - (0.6 * Math.abs(person.x)) / 13));
          // People pop up as the camera backs away over them.
          const shown = lead >= 1 ? 1 : pop(ramp(person.z + 2.2, person.z + 5.4, eyeZ));
          // Everybody bounces to the music, some a little early, some a little late.
          let jump = Math.abs(Math.sin((clock / BEAT) * Math.PI + (person.phase - Math.PI) * 0.16)) * 0.12;
          let squash = 1;
          for (let k = 0; k < WAVES; k += 1) {
            const { time, x, z, person: hit } = landings[k];
            const away = Math.hypot(now[i].x - x, now[i].z - z);
            const t = clock - time;
            const local = t - away / 9;
            if (hit === i) squash -= 0.3 * Math.exp(-6 * t) * Math.cos(17 * t);
            else if (local > 0 && local < 0.44) jump += hop(local / 0.44) * 0.62 * Math.exp(-away * 0.2) * (1 - teach);
          }
          let { x, z } = person;
          let y = jump * (1 - 0.8 * move);
          let scale = person.size * shown;
          if (person.seat) {
            x = lerp(x, person.seat.x, move);
            z = lerp(z, person.seat.z, move);
            y += hop(move) * 0.9 - SITTING * move;
          } else {
            y -= 1.4 * move;
            if (move >= 1) scale = 0;
          }
          now[i].set(x, y, z);
          const sway = Math.sin(clock * 1.6 + person.phase) * 0.045;
          putTurned(crowd, i, x, y, z, 0, 0, sway, scale * (2 - squash) + 1e-4, scale * squash + 1e-4, scale * (2 - squash) + 1e-4);
        }
        commit(crowd);

        // One problem after the other gets solved.
        balloons.forEach((balloon, i) => {
          const { host, spring, phase } = balloon;
          const grown = spring.step(age > (balloon.order * BEAT) / 2 && teach < 0.35 ? 1 : 0, dt);
          const at = now[host.index];
          if (grown < 0.004) {
            put(skins, i, 0, -9, 0, 1e-4);
            put(strings, i, 0, -9, 0, 1e-4);
            return;
          }
          const height = balloon.y * grown;
          const dx = balloon.x * grown + Math.sin(clock * 0.9 + phase) * 0.12;
          const dz = balloon.z * grown + Math.cos(clock * 0.7 + phase) * 0.12;
          const hand = at.y + 0.9;
          const length = Math.hypot(dx, height, dz);
          const rx = Math.atan2(dz, height);
          const rz = -Math.asin(dx / length);
          putTurned(skins, i, at.x + dx, hand + height, at.z + dz, rx * 0.5, 0, rz * 0.5, Math.max(grown * balloon.size, 1e-4));
          putTurned(strings, i, at.x + dx / 2, hand + height / 2, at.z + dz / 2, rx, 0, rz, 0.025, length, 0.025);
        });
        commit(skins);
        commit(strings);

        benches.visible = teach > 0;
        leds.visible = teach > 0;
        if (teach > 0) {
          students.forEach((person, i) => {
            const { x, z } = person.seat;
            const rise = pop(clamp(teach * 2.4 - 0.9 - ((x + 7) / 14) * 0.5));
            const y = -0.8 + rise * 0.8;
            const near = z - 0.66;
            put(benches, i * 3, x, y + 0.52, near, 0.98, 0.07, 0.62);
            put(benches, i * 3 + 1, x, y + 0.585, near, 0.66, 0.05, 0.44);
            put(benches, i * 3 + 2, x - 0.08, y + 0.635, near, 0.2, 0.06, 0.2);
            // The first program on every board: a binary counter. The bit's landing makes a wave run through it.
            let value = Math.floor(clock * 2.6 + (x + z) * 0.55) & 15;
            landings.forEach(({ time, x: lx, z: lz, person: hit }) => {
              const away = Math.hypot(x - lx, near - lz);
              const local = clock - time - away / 7;
              if (seatOf.has(hit) && local > 0 && local < 0.2) value = 15;
            });
            for (let k = 0; k < 4; k += 1) {
              put(leds, i * 4 + k, x + 0.23 - k * 0.105, y + 0.63, near + 0.15, 0.07, 0.05, 0.07);
              (value >> k & 1 ? on : off).toArray(leds.instanceColor.array, (i * 4 + k) * 3);
            }
          });
          commit(benches);
          commit(leds, true);
        }

        // Footlights run along the stage, and the frame follows the opening it surrounds.
        for (let i = 0; i < lamps; i += 1) {
          const glow = 0.55 + 0.75 * Math.max(0, Math.sin((clock / BEAT) * (Math.PI / 2) - i * 0.7)) ** 3;
          for (let c = 0; c < 3; c += 1) stage.instanceColor.array[(fixed + i) * 3 + c] = lampColors[i][c] * glow;
        }
        const gap = kit.uniforms.uGlow.value[0];
        const cx = gap.x - kit.group.position.x;
        const cy = gap.y - kit.group.position.y;
        const half = kit.uniforms.uHole.value.x;
        const rim = 0.34;
        const wall = -kit.size.back + 0.16;
        const long = half * 2 + rim * 2;
        put(stage, frame, cx, cy + half + rim / 2, wall, long, rim, 0.4);
        put(stage, frame + 1, cx, cy - half - rim / 2, wall, long, rim, 0.4);
        put(stage, frame + 2, cx - half - rim / 2, cy, wall, rim, half * 2, 0.4);
        put(stage, frame + 3, cx + half + rim / 2, cy, wall, rim, half * 2, 0.4);
        commit(stage, true);
        sign.position.set(cx, cy + half + rim, sign.position.z);

        // He looks after the bit as it is handed through the crowd.
        const look = clamp(flight.x * 3.2 + pointer.x * 6, -26, 26);
        speaker.rotation.y = look * 0.012;
        bust.setPose({
          yaw: look,
          pitch: -5 + Math.sin(clock * 0.9) * 2.5,
          roll: Math.sin(clock * 0.7) * 1.5,
          gaze: [look * 0.4, -4],
          blink: blinking(clock),
          breath: 0.5 + 0.5 * Math.sin(clock * 1.3),
        });

        spot(ride.from, a);
        spot(ride.to, b);
        flight.lerpVectors(a, b, ride.share);
        flight.y += hop(ride.share) * (1.05 + 0.18 * a.distanceTo(b)) + 0.21;

        // On the way out a balloon takes the bit off the crowd and up through the ceiling.
        const lift = ramp(0.14, 0.62, tail);
        flight.x = lerp(flight.x, Math.sin(clock * 1.4) * 0.3, smooth(0, 0.5, lift));
        flight.z = lerp(flight.z, 3, smooth(0, 0.6, lift));
        flight.y = lerp(flight.y, 9.5, lift * lift);
      },

      bit({ tail }, pose) {
        pose.position.copy(flight);
        const angle = smooth(0, 1, ride.share) * Math.PI * (1 - ramp(0, 0.12, tail));
        const towards = Math.atan2(b.x - a.x, b.z - a.z);
        pose.turn.set(angle * Math.cos(towards), 0, -angle * Math.sin(towards));
        pose.size = 0.42;
        pose.balloon = easeOut(ramp(0.02, 0.24, tail), 3);
      },
    };
  },
};
