import {
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  PlaneGeometry,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { easeIn, lerp, random, ramp, smooth, Spring, TAU } from '../../lib/math.js';
import { commit, put, putTurned } from '../kit.js';
import { addTraces } from '../traces.js';

const BOARD = 4.7;
const ROPE = { points: 9, link: 0.17 };
const GRAVITY = -17;

function boardGeometry() {
  const half = BOARD / 2;
  const r = 0.14;
  const shape = new Shape();
  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r);
  shape.quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half);
  shape.quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r);
  shape.quadraticCurveTo(-half, -half, -half + r, -half);
  const geometry = new ExtrudeGeometry(shape, {
    depth: 0.1,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.rotateY(Math.PI / 4);
  return geometry;
}

function skullGeometry() {
  const outside = [
    [1.5, -1.42],
    [1.55, -1.4],
    [1.55, -1.18],
    [1.5, -1.15],
    [1.4, -0.2],
    [1.32, 0.02],
  ];
  const inside = [
    [1.28, -0.1],
    [1.38, -1.1],
    [1.5, -1.42],
  ];
  return mergeGeometries(
    [outside, inside].map((profile) => new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 48)),
  );
}

/** Loose threads below a bound neck, hanging down from the origin. */
function tasselGeometry() {
  const threads = [];
  const next = random(5);
  for (let i = 0; i < 30; i += 1) {
    const angle = (i / 30) * TAU + next() * 0.2;
    const ring = i % 3 === 0 ? 0.05 : 0.13;
    const length = 0.98 + next() * 0.12;
    const thread = new CylinderGeometry(0.03, 0.026, length, 5, 1);
    thread.translate(0, -length / 2 - 0.2, 0);
    thread.rotateX(ring * 0.75);
    thread.translate(0, 0, ring * 0.7);
    thread.rotateY(angle);
    threads.push(thread);
  }
  const neck = new CylinderGeometry(0.1, 0.16, 0.3, 14, 1);
  neck.translate(0, -0.15, 0);
  threads.push(neck);
  return mergeGeometries(threads);
}

/** A short rope that hangs from a moving point (Verlet integration). */
class Rope {
  constructor(count, link) {
    this.link = link;
    this.points = Array.from({ length: count }, () => new Vector3());
    this.previous = Array.from({ length: count }, () => new Vector3());
    this.step = new Vector3();
    this.ready = false;
  }

  update(anchor, dt) {
    if (!this.ready || this.points[0].distanceToSquared(anchor) > 9) {
      this.points.forEach((point, i) => point.copy(anchor).setY(anchor.y - i * this.link));
      this.previous.forEach((point, i) => point.copy(this.points[i]));
      this.ready = true;
    }
    const h = Math.min(dt, 0.034) / 2;
    if (h <= 0) return;
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 1; i < this.points.length; i += 1) {
        const point = this.points[i];
        this.step.subVectors(point, this.previous[i]).multiplyScalar(0.985);
        this.previous[i].copy(point);
        point.add(this.step);
        point.y += GRAVITY * h * h;
      }
      this.points[0].copy(anchor);
      for (let round = 0; round < 10; round += 1) {
        for (let i = 1; i < this.points.length; i += 1) {
          const a = this.points[i - 1];
          const b = this.points[i];
          this.step.subVectors(b, a);
          const error = (this.step.length() - this.link) / Math.max(this.step.length(), 1e-6);
          if (i === 1) {
            b.addScaledVector(this.step, -error);
          } else {
            a.addScaledVector(this.step, error / 2);
            b.addScaledVector(this.step, -error / 2);
          }
        }
      }
    }
  }
}

export const education = {
  id: 'education',
  exit: 'up',
  size: { half: 13, height: 12.5, back: 8 },
  shift: [17, 0, 0],
  pool: [0, 6, -8, 11],
  sun: 0.55,
  lead: 1.2,
  tail: 1.05,
  /** The cap pops up on the third beat. */
  hits: (cue) => [[2, cue.in(0.45)]],

  camera(cue, shot, view) {
    const cap = { focus: [0, view.mode === 'tall' ? 4.6 : 4.35, 0], size: view.mode === 'tall' ? [6, 6] : [7.3, 7.6] };
    return [
      ...cue.holds(({ time, frame, through }) =>
        shot(time, { ...cap, yaw: lerp(-15, 14, through), pitch: lerp(10, 5, through), frame }),
      ),
      shot(cue.out(0.5), { focus: [0, 10.4, 0.8], distance: 12, pitch: -48 }),
      shot(cue.out(1), { focus: [0, 21.2, 0.2], distance: 9, pitch: -70 }),
    ];
  },

  build(kit) {
    kit.monument('GIKI', { size: 6.6, depth: 0.9, tracking: 0.08 });
    const pulse = addTraces(kit, 'back', [
      { points: [[-13, 9.4], [-7.5, 9.4], [-5.4, 11.5], [-5.4, 12.5]], lanes: 6 },
      { points: [[13, 2.2], [9.6, 2.2], [7.9, 0.5], [7.9, 0]], lanes: 5 },
      { points: [[5, 12.5], [5, 10.6], [6.4, 9.2], [13, 9.2]], lanes: 4 },
    ]);

    const cloth = kit.paint({ color: '#15110d', gloss: 0.07 });
    const cap = new Group();
    kit.group.add(cap);
    kit.mesh(boardGeometry(), cloth, { parent: cap });
    kit.mesh(skullGeometry(), kit.paint({ color: '#15110d', gloss: 0.1, sides: true }), { parent: cap });

    const silk = kit.paint({ color: '#b3122a', gloss: 0.3 });
    const cordOnTop = kit.mesh(new CylinderGeometry(0.045, 0.045, 1, 8), silk, { parent: cap });
    const edge = new Vector3(BOARD * 0.5, 0.17, 0).applyAxisAngle(new Vector3(0, 1, 0), -Math.PI / 4);
    cordOnTop.scale.y = edge.length();
    cordOnTop.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), edge.clone().setY(0).normalize());
    cordOnTop.position.copy(edge).multiplyScalar(0.5).setY(0.19);
    const cord = kit.swarm(new CylinderGeometry(0.045, 0.045, 1, 8), silk, ROPE.points - 1);
    const tassel = kit.mesh(tasselGeometry(), silk);
    const rope = new Rope(ROPE.points, ROPE.link);

    // Diploma: a rolled sheet with a ribbon, circling the cap.
    const diploma = new Group();
    kit.group.add(diploma);
    const paper = kit.paint({ color: '#fff6df', gloss: 0.08, sides: true });
    const roll = mergeGeometries([
      new CylinderGeometry(0.34, 0.34, 2.9, 32, 1, true),
      new CylinderGeometry(0.2, 0.2, 2.9, 24, 1, true),
      new CylinderGeometry(0.1, 0.1, 2.9, 16, 1, true),
    ]);
    kit.mesh(roll, paper, { parent: diploma });
    kit.mesh(new CylinderGeometry(0.365, 0.365, 0.34, 32, 1, true), silk, { parent: diploma });

    // Confetti in the colours of the ten rooms.
    const next = random(11);
    const pieces = Array.from({ length: 150 }, () => {
      const angle = next() * TAU;
      const push = 2 + next() * 7;
      return {
        vx: Math.cos(angle) * push,
        vz: Math.sin(angle) * push * 0.8,
        vy: 7 + next() * 13,
        spin: (next() - 0.5) * 14,
        size: 0.13 + next() * 0.13,
        delay: next() * 0.12,
      };
    });
    const confetti = kit.swarm(new PlaneGeometry(1, 1), kit.paint({ gloss: 0.1, self: 0.7, sides: true }), pieces.length);
    pieces.forEach((_, i) => {
      confetti.setColorAt(i, new Color(kit.assets.palette[i % kit.assets.palette.length].wall));
    });

    const pop = new Spring({ stiffness: 120, damping: 10.5 });
    const anchor = new Vector3();
    const button = new Vector3();
    const down = new Vector3(0, -1, 0);
    const direction = new Vector3();
    const facing = new Quaternion();
    const up = new Vector3(0, 1, 0);
    let age = 0;

    return {
      update({ lead, through, tail, clock, dt }) {
        const open = lead > 0.45;
        const s = pop.step(open ? 1 : 0, dt);
        age = open ? age + dt : 0;

        const toss = easeIn(tail, 2.1);
        const height = lerp(0.5, 4.75, s) + Math.sin(clock * 1.1) * 0.1 * s + toss * 17;
        cap.position.set(0, height, toss * 1.6);
        cap.scale.setScalar(Math.max(0.001, s * (1 - smooth(0.86, 1, tail))));
        cap.rotation.set(
          0.42 + Math.sin(clock * 0.8) * 0.05 - toss * 1.1,
          -0.35 + (1 - s) * -4.5 + through * 0.9 + Math.sin(clock * 0.33) * 0.16 + toss * 5,
          Math.sin(clock * 0.6) * 0.05 + toss * 0.8,
        );
        cap.updateMatrixWorld();

        const { matrix } = cap;
        anchor.copy(edge).applyMatrix4(matrix);
        rope.update(anchor, dt);
        const thickness = cap.scale.x;
        for (let i = 0; i < ROPE.points - 1; i += 1) {
          const a = rope.points[i];
          const b = rope.points[i + 1];
          direction.subVectors(b, a);
          const length = direction.length();
          facing.setFromUnitVectors(up, direction.divideScalar(length || 1));
          const o = i * 16;
          const array = cord.instanceMatrix.array;
          direction.set(thickness, 0, 0).applyQuaternion(facing).toArray(array, o);
          direction.set(0, length * 1.04, 0).applyQuaternion(facing).toArray(array, o + 4);
          direction.set(0, 0, thickness).applyQuaternion(facing).toArray(array, o + 8);
          direction.addVectors(a, b).multiplyScalar(0.5).toArray(array, o + 12);
          array[o + 3] = 0;
          array[o + 7] = 0;
          array[o + 11] = 0;
          array[o + 15] = 1;
        }
        commit(cord);
        const end = rope.points[ROPE.points - 1];
        direction.subVectors(end, rope.points[ROPE.points - 3]).normalize();
        tassel.quaternion.setFromUnitVectors(down, direction);
        tassel.position.copy(end);
        tassel.scale.setScalar(thickness);

        const angle = 2.5 + through * 2.6 + clock * 0.22;
        const show = smooth(0.55, 1, lead) * (1 - smooth(0.1, 0.5, tail));
        diploma.position.set(Math.sin(angle) * 3.9, 4 + Math.sin(angle * 2 + 1) * 1.1, Math.cos(angle) * 2.6 - 0.3);
        diploma.rotation.set(0.35, -angle * 0.8, 1.05 + Math.sin(clock * 0.5) * 0.1);
        diploma.scale.setScalar(Math.max(0.001, show));

        const drag = 1.7;
        pieces.forEach((piece, i) => {
          const t = Math.max(0, age - piece.delay);
          if (t <= 0) {
            put(confetti, i, 0, 0.1, 0, 1e-4);
            return;
          }
          const ease = (1 - Math.exp(-drag * t)) / drag;
          const y = 1.5 + (piece.vy + 5 / drag) * ease - (5 / drag) * t;
          const resting = y < 0.05;
          const turnBy = resting ? 0 : piece.spin * t;
          putTurned(
            confetti,
            i,
            piece.vx * ease,
            Math.max(0.05, y),
            piece.vz * ease,
            resting ? -Math.PI / 2 : turnBy,
            resting ? 0 : turnBy * 0.7,
            i,
            piece.size,
          );
        });
        commit(confetti);
        pulse(clock);
      },

      /** Lands on the floor, then rides up as the button on top of the cap. */
      bit({ lead }, pose) {
        const s = Math.max(0, pop.value);
        button.set(0, 0.32, 0).applyMatrix4(cap.matrix);
        const landed = 0.26 + Math.abs(Math.cos(ramp(0.05, 0.42, lead) * Math.PI * 1.5)) * 1.6 * (1 - ramp(0.05, 0.42, lead));
        pose.position.set(0, landed, 0).lerp(button, smooth(0, 0.35, s));
        pose.size = lerp(0.46, 0.36, smooth(0, 1, s));
        pose.turn.copy(cap.rotation);
        if (s < 0.02) pose.turn.set(0, 0, 0);
      },
    };
  },
};
