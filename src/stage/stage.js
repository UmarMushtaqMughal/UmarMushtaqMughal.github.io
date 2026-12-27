import { Color, Euler, Group, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { clamp, curve, damp, DEG, easeOut, lerp, ramp, smooth } from '../lib/math.js';
import { Bit } from './bit.js';
import { Kit } from './kit.js';
import { roomUniforms } from './paint.js';
import { ROOMS } from './rooms/index.js';
import { Shell, Sleeve } from './shell.js';

/** Thickness of the wall between two rooms. */
const WALL = 0.7;
const FIELD_OF_VIEW = { wide: 34, side: 34, tall: 46 };

/** How each exit moves through the world, and which faces it opens on the way. */
const EXITS = {
  forward: { axis: 2, sign: -1, leave: 'back', enter: null },
  back: { axis: 2, sign: 1, leave: null, enter: 'back' },
  up: { axis: 1, sign: 1, leave: 'top', enter: 'bottom' },
  down: { axis: 1, sign: -1, leave: 'bottom', enter: 'top' },
  right: { axis: 0, sign: 1, leave: 'right', enter: 'left' },
  left: { axis: 0, sign: -1, leave: 'left', enter: 'right' },
};

/** Camera position for a pose that orbits a focus point. */
function eye([fx, fy, fz, yaw, pitch, distance], out) {
  const flat = Math.cos(pitch) * distance;
  return out.set(fx + Math.sin(yaw) * flat, fy + Math.sin(pitch) * distance, fz + Math.cos(yaw) * flat);
}

export class Stage {
  constructor(canvas, palettes, assets) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.info.autoReset = true;
    this.camera = new PerspectiveCamera(34, 1, 0.12, 140);
    this.camera.rotation.order = 'YXZ';
    this.scene = new Scene();
    this.scene.matrixAutoUpdate = false;
    this.assets = assets;
    this.background = new Color();
    this.position = new Vector3();
    this.pointer = { x: 0, y: 0 };

    this.rooms = ROOMS.map((definition, index) => {
      const colors = palettes[index];
      const uniforms = roomUniforms({ ...colors, sun: definition.sun });
      const shell = new Shell(uniforms);
      const group = new Group();
      group.visible = false;
      shell.mesh.visible = false;
      this.scene.add(shell.mesh, group);
      return { definition, colors, uniforms, shell, group, content: null };
    });

    this.vias = this.rooms.slice(0, -1).map((room, index) => {
      const next = this.rooms[index + 1];
      const exit = EXITS[room.definition.exit];
      const sleeve = new Sleeve(
        room.colors.deep.clone().lerp(room.colors.wall, 0.5),
        next.colors.wall.clone().lerp(next.colors.light, 0.3),
      );
      sleeve.mesh.visible = false;
      this.scene.add(sleeve.mesh);
      return { exit, sleeve, center: new Vector3(), gate: new Vector3(), time: 0, half: -1 };
    });

    this.bit = new Bit(roomUniforms(this.rooms[0].colors));
    this.scene.add(this.bit.group);
    this.bitPose = { position: new Vector3(), size: 0.4, turn: new Euler(), balloon: 0 };
  }

  /** Fill a room with its objects. Rooms are empty boxes until this runs. */
  build(index) {
    const room = this.rooms[index];
    if (room.content) return room;
    room.content = room.definition.build(
      new Kit({ ...room, size: room.definition.size, assets: this.assets, view: this.view }),
    );
    return room;
  }

  /** Compile a room's shaders and upload its shapes ahead of time, so the first frame inside it does not stall. */
  async warm(index) {
    const { group } = this.build(index);
    const { renderer, camera, view } = this;
    const visible = group.visible;
    group.visible = true;
    const compiled = renderer.compileAsync(group, camera, this.scene);
    group.visible = visible;
    await compiled;

    // One invisible frame, squeezed into a single pixel. The next real frame paints over it.
    const culled = [];
    group.traverse((object) => {
      if (!object.frustumCulled) return;
      culled.push(object);
      object.frustumCulled = false;
    });
    const shown = group.visible;
    group.visible = true;
    this.rooms[index].content.prepare?.(renderer);
    renderer.autoClear = false;
    renderer.setViewport(0, 0, 1, 1);
    renderer.render(group, camera);
    renderer.setViewport(0, 0, view.width, view.height);
    renderer.autoClear = true;
    group.visible = shown;
    culled.forEach((object) => {
      object.frustumCulled = true;
    });
  }

  /** Work out where the rooms, the openings and the camera go for a screen shape and a timeline. */
  layout(view, cues) {
    this.view = view;
    this.cues = cues;
    this.renderer.setSize(view.width, view.height, false);
    this.camera.fov = FIELD_OF_VIEW[view.mode];
    this.camera.aspect = view.width / view.height;
    this.camera.updateProjectionMatrix();
    this.lens = [this.camera.projectionMatrix.elements[8], this.camera.projectionMatrix.elements[9]];

    const reach = 2 * Math.tan((this.camera.fov * DEG) / 2);
    this.reach = reach;
    const shot = (time, { focus, size, distance, yaw = 0, pitch = 0, roll = 0, frame, below = Infinity }) => {
      const area = frame ?? { width: 0.9, height: 0.84, x: 0, y: 0 };
      let fit = size
        ? Math.max(size[0] / (area.width * reach * this.camera.aspect), size[1] / (area.height * reach))
        : distance;
      // A narrow screen needs more distance. `below` keeps a camera that looks down under the ceiling.
      if (pitch > 0) fit = Math.min(fit, (below - focus[1]) / Math.sin(pitch * DEG));
      return { time, pose: [...focus, yaw * DEG, pitch * DEG, fit, area.x, area.y, roll * DEG] };
    };

    const shots = this.rooms.map(({ definition }, i) => definition.camera(cues[i], shot, view));
    const fronts = shots.map((keys, i) => {
      const inside = this.rooms[i].definition.exit === 'back' ? cues[i].out(0) + 1e-6 : Infinity;
      const margin = this.rooms[i].definition.exit === 'back' ? 2.5 : 4.4;
      const depths = keys.filter((key) => key.time <= inside).map((key) => eye(key.pose, this.position).z);
      return Math.max(...depths) + margin;
    });

    // Place the rooms next to each other, following the exits.
    const origin = [0, 0, 0];
    this.rooms.forEach((room, i) => {
      const { half, height, back } = room.definition.size;
      if (i > 0) {
        const { definition } = this.rooms[i - 1];
        const last = definition.size;
        const shift = definition.shift ?? [0, 0, 0];
        for (let axis = 0; axis < 3; axis += 1) origin[axis] += shift[axis];
        if (definition.exit === 'forward') origin[2] -= last.back + WALL + fronts[i];
        if (definition.exit === 'back') origin[2] += fronts[i - 1] + WALL + back;
        if (definition.exit === 'up') origin[1] += last.height + WALL;
        if (definition.exit === 'down') origin[1] -= WALL + height;
        if (definition.exit === 'right') origin[0] += last.half + WALL + half;
        if (definition.exit === 'left') origin[0] -= last.half + WALL + half;
      }
      room.origin = [...origin];
      room.group.position.fromArray(origin);
      room.group.updateMatrixWorld(true);
      room.shell.resize(
        [origin[0] - half, origin[1], origin[2] - back],
        [origin[0] + half, origin[1] + height, origin[2] + fronts[i]],
      );
      const [px, py, pz, radius] = room.definition.pool ?? [0, 5.5, -back, 11];
      room.uniforms.uPool.value.set(origin[0] + px, origin[1] + py, origin[2] + pz, radius);
    });

    // One smooth camera move through every room.
    const times = [];
    const rows = [];
    shots.forEach((keys, i) => {
      keys.forEach(({ time, pose }) => {
        if (times.length && time - times[times.length - 1] < 1e-3) return;
        times.push(time);
        rows.push(pose.map((value, c) => (c < 3 ? value + this.rooms[i].origin[c] : value)));
      });
    });
    this.path = curve(times, rows);

    this.vias.forEach((via, i) => this.placeVia(via, i));
  }

  /** Each opening goes exactly where the camera path meets the wall. */
  placeVia(via, i) {
    const { axis, sign } = via.exit;
    const here = this.rooms[i].shell;
    const next = this.rooms[i + 1].shell;
    via.from = sign > 0 ? here.max[axis] : here.min[axis];
    via.to = sign > 0 ? next.min[axis] : next.max[axis];
    const plane = (via.from + via.to) / 2;
    const passed = (time) => (eye(this.path(time), this.position).getComponent(axis) - plane) * sign;

    let high = this.cues[i].out(0);
    while (passed(high) < 0 && high < this.cues[i].end + 2) high += 0.02;
    let low = high - 0.02;
    for (let step = 0; step < 24; step += 1) {
      const middle = (low + high) / 2;
      if (passed(middle) < 0) low = middle;
      else high = middle;
    }
    via.time = high;
    eye(this.path(high), via.center);
    via.center.setComponent(axis, plane);
    via.half = -1;
    // Where the bit goes through. When the camera backs out of a room, the bit has to duck below it.
    via.gate.copy(via.center);
    if (via.exit.leave === null) via.gate.y -= 1.7;

    const near = this.rooms[i].uniforms;
    const far = this.rooms[i + 1].uniforms;
    near.uGlow.value[1].set(via.center.x, via.center.y, via.center.z, 0);
    near.uGlowColor.value[1].copy(this.rooms[i + 1].colors.light);
    far.uGlow.value[0].set(via.center.x, via.center.y, via.center.z, 0);
    far.uGlowColor.value[0].copy(this.rooms[i].colors.light);
  }

  /** How far an opening is open, in world units from its centre to its edge. */
  openVia(via, i, time) {
    const opening = this.rooms[i].definition.opening ?? {};
    const full = opening.half ?? (via.exit.axis === 2 ? 2.4 : 3.2);
    let half;
    if (via.exit.leave === null) {
      const rest = opening.rest ?? 2.4;
      half = lerp(full, rest, smooth(via.time + 0.05, via.time + 0.95, time));
      if (opening.closes) half *= 1 - smooth(via.time + opening.closes, via.time + opening.closes + 0.35, time);
    } else {
      const [start, end] = opening.before ?? [1, 0.42];
      half = full * smooth(via.time - start, via.time - end, time) * (1 - smooth(via.time + 0.3, via.time + 0.7, time));
    }
    if (half === via.half) return;
    via.half = half;
    const { center, exit, sleeve } = via;
    const point = center.toArray();
    this.rooms[i].shell.open(exit.leave, point, half);
    this.rooms[i + 1].shell.open(exit.enter, point, half);
    sleeve.place(exit.axis, via.from, via.to, point, half);
    const glow = 0.75 * ramp(0, 1.6, half);
    const near = this.rooms[i].uniforms;
    const far = this.rooms[i + 1].uniforms;
    near.uGlow.value[1].w = glow;
    near.uHole.value.y = half;
    far.uGlow.value[0].w = glow * 0.6;
    far.uHole.value.x = half;
  }

  /** What a room needs to know about the current moment. */
  moment(i, time, dt) {
    const cue = this.cues[i];
    return {
      clock: this.clocks[i],
      onBeat: this.onBeat,
      dt,
      view: this.view,
      lead: ramp(cue.start, cue.in(1), time),
      beat: (time - cue.beat(0)) / cue.beatLength,
      beats: cue.beats,
      through: ramp(cue.beat(0), cue.out(0), time),
      tail: ramp(cue.out(0), cue.end, time),
      time: time - cue.start,
      pointer: this.pointer,
      camera: this.camera,
      pixel: this.reach / this.renderer.domElement.height,
    };
  }

  /** The red bit follows each room's own choreography and flies through every opening just ahead of the camera. */
  moveBit(time, dt) {
    let i = 0;
    while (i < this.vias.length && time > this.vias[i].time - 0.14) i += 1;
    const room = this.build(i);
    const pose = this.bitPose;
    pose.size = 0.4;
    pose.balloon = 0;
    pose.turn.set(0, 0, 0);
    room.content.bit(this.moment(i, time, dt), pose);
    pose.position.x += room.origin[0];
    pose.position.y += room.origin[1];
    pose.position.z += room.origin[2];

    const next = this.vias[i];
    if (next) {
      const leave = ramp(next.time - 0.7, next.time - 0.14, time);
      pose.position.lerp(next.gate, leave * leave);
      pose.size = lerp(pose.size, 0.4, leave);
    }
    const last = this.vias[i - 1];
    if (last) {
      const arrive = ramp(last.time - 0.14, last.time + 0.42, time);
      pose.position.lerp(last.gate, 1 - easeOut(arrive));
      pose.size = lerp(0.4, pose.size, arrive);
    }
    if (this.bitRoom !== i) {
      const source = room.uniforms;
      const target = this.bit.uniforms;
      ['uWall', 'uLight', 'uDeep', 'uMin', 'uMax', 'uPool'].forEach((name) => {
        target[name].value.copy(source[name].value);
      });
      target.uSunPower.value = source.uSunPower.value;
      this.bitRoom = i;
    }
    this.bit.update(pose, dt);
  }

  /** Index of the room the camera is in. */
  roomAt(time) {
    let i = 0;
    while (i < this.vias.length && time > this.vias[i].time) i += 1;
    return i;
  }

  /** `clocks` holds the seconds that have passed in every room, `onBeat` tells whether they follow the music. */
  render({ time, clock, clocks, onBeat, dt, pointer }) {
    this.clocks = clocks;
    this.onBeat = onBeat;
    this.pointer.x = damp(this.pointer.x, pointer.x, 4, dt);
    this.pointer.y = damp(this.pointer.y, pointer.y, 4, dt);

    const current = this.roomAt(time);
    this.vias.forEach((via, i) => {
      if (Math.abs(i - current) <= 1) this.openVia(via, i, time);
      via.sleeve.mesh.visible = via.half > 0 && (i === current || i === current - 1);
    });

    this.rooms.forEach((room, i) => {
      const ahead = i === current + 1 && this.vias[current].half > 0 && this.vias[current].exit.leave !== null;
      const behind = i === current - 1 && this.vias[i].half > 0;
      const visible = i === current || ahead || behind;
      room.shell.mesh.visible = visible;
      room.group.visible = visible;
      if (!visible) return;
      this.build(i).content.update(this.moment(i, time, dt));
    });

    this.moveBit(time, dt);

    const pose = this.path(time);
    const calm = clamp(Math.min(...this.vias.map((via) => Math.abs(via.time - time))) * 2.5);
    pose[3] += (this.pointer.x * 3.4 * DEG + Math.sin(clock * 0.31) * 0.5 * DEG) * calm;
    pose[4] += (this.pointer.y * 2 * DEG + Math.sin(clock * 0.23) * 0.3 * DEG) * calm;
    eye(pose, this.camera.position);
    this.camera.rotation.set(-pose[4], pose[3], pose[8]);
    const lens = this.camera.projectionMatrix.elements;
    lens[8] = this.lens[0] - pose[6];
    lens[9] = this.lens[1] - pose[7];
    this.camera.updateMatrixWorld();

    this.background.copy(this.rooms[current].colors.wall);
    this.rooms.forEach(({ group, content }) => {
      if (group.visible) content.prepare?.(this.renderer);
    });
    this.renderer.setClearColor(this.background, 1);
    this.renderer.render(this.scene, this.camera);
    return current;
  }
}
