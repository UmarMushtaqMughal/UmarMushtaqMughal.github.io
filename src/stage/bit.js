import { BoxGeometry, CylinderGeometry, DynamicDrawUsage, Group, InstancedMesh, Mesh, Vector3 } from 'three';
import { damp } from '../lib/math.js';
import { balloonGeometry } from './balloon.js';
import { commit, putTurned } from './kit.js';
import { paint, shadowMaterial } from './paint.js';

export const RED = '#e8132b';
const TRAIL = 9;
const BALLOON = { width: 1.9, string: 1.5 };
const UP = new Vector3(0, 1, 0);

/** The red bit that leads through every room, with a short tail that catches up when it stops. */
export class Bit {
  constructor(uniforms) {
    this.uniforms = uniforms;
    this.group = new Group();
    this.mesh = new InstancedMesh(
      new BoxGeometry(1, 1, 1),
      paint(uniforms, { color: RED, gloss: 0.35, self: 0.45 }),
      TRAIL + 1,
    );
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.shadow = new InstancedMesh(this.mesh.geometry, shadowMaterial(uniforms, 'floor'), TRAIL + 1);
    this.shadow.instanceMatrix = this.mesh.instanceMatrix;
    this.shadow.frustumCulled = false;
    this.mesh.add(this.shadow);
    this.tail = Array.from({ length: TRAIL }, () => new Vector3());
    this.started = false;
    this.group.add(this.mesh);
    this.addBalloon();
  }

  /** The balloon that lifts the bit out of a room when nothing else can. */
  addBalloon() {
    this.balloon = new Group();
    const skin = new Mesh(balloonGeometry(28, 16), paint(this.uniforms, { color: RED, gloss: 0.6, self: 0.25 }));
    const line = new Mesh(new CylinderGeometry(0.014, 0.014, 1, 5, 1, true), paint(this.uniforms, { color: '#4a0510' }));
    line.geometry.translate(0, -0.5, 0);
    [skin, line].forEach((part) => {
      part.add(new Mesh(part.geometry, shadowMaterial(this.uniforms, 'floor')));
      part.traverse((mesh) => (mesh.frustumCulled = false));
      this.balloon.add(part);
    });
    this.skin = skin;
    this.line = line;
    this.knot = new Vector3();
    this.lean = new Vector3();
    this.balloon.visible = false;
    this.group.add(this.balloon);
  }

  /** `pose` holds position, size, turn (Euler angles) and how far the balloon is blown up, in world space. */
  update(pose, dt) {
    const { position, size, turn } = pose;
    if (!this.started) {
      this.tail.forEach((point) => point.copy(position));
      this.started = true;
    }
    putTurned(this.mesh, 0, position.x, position.y, position.z, turn.x, turn.y, turn.z, size);

    let leader = position;
    this.tail.forEach((point, i) => {
      // A jump through the floorplan moves the bit a long way at once: no streak across the film.
      if (point.distanceToSquared(position) > 400) point.copy(position);
      const rate = 30 - i * 1.4;
      point.set(
        damp(point.x, leader.x, rate, dt),
        damp(point.y, leader.y, rate, dt),
        damp(point.z, leader.z, rate, dt),
      );
      const away = Math.min(1, point.distanceTo(position) / size);
      const grain = size * (0.62 - i * 0.055) * away;
      putTurned(this.mesh, i + 1, point.x, point.y, point.z, turn.x, turn.y, turn.z, Math.max(grain, 1e-4));
      leader = point;
    });
    commit(this.mesh);
    this.updateBalloon(pose, dt);
  }

  /** The balloon trails behind on its string, so it leans whenever the bit moves sideways. */
  updateBalloon({ position, balloon }, dt) {
    const { knot, lean } = this;
    this.balloon.visible = balloon > 0.01;
    if (!this.balloon.visible) {
      knot.copy(position).addScaledVector(UP, BALLOON.string);
      return;
    }
    const length = BALLOON.string * Math.min(1, 0.25 + balloon);
    knot.set(damp(knot.x, position.x, 5, dt), position.y + length, damp(knot.z, position.z, 5, dt));
    lean.subVectors(knot, position).normalize();
    knot.copy(position).addScaledVector(lean, length);
    this.skin.position.copy(knot);
    this.skin.quaternion.setFromUnitVectors(UP, lean);
    this.skin.scale.setScalar(balloon * BALLOON.width);
    this.line.position.copy(knot);
    this.line.quaternion.copy(this.skin.quaternion);
    this.line.scale.set(1, length, 1);
  }
}
