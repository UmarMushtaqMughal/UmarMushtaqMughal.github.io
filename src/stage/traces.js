import { InstancedMesh, PlaneGeometry } from 'three';
import { commit, putTurned } from './kit.js';

/** Moves a polyline sideways so that parallel tracks keep their spacing around bends. */
function offsetLine(points, distance) {
  const normals = points.slice(1).map(([x, y], i) => {
    const dx = x - points[i][0];
    const dy = y - points[i][1];
    const length = Math.hypot(dx, dy);
    return [-dy / length, dx / length];
  });
  return points.map(([x, y], i) => {
    const a = normals[Math.max(0, i - 1)];
    const b = normals[Math.min(normals.length - 1, i)];
    const share = distance / (1 + a[0] * b[0] + a[1] * b[1]);
    return [x + (a[0] + b[0]) * share, y + (a[1] + b[1]) * share];
  });
}

/**
 * Buses routed across a wall or the floor: parallel tracks with 45° bends and a pad at each end,
 * engraved in the colour of the room, with small pulses of light running along them.
 *
 * routes  [{ points: [[u, v], ...], lanes, pitch }] in the plane of the surface
 */
export function addTraces(
  kit,
  surface,
  routes,
  { width = 0.075, speed = 5, color = kit.colors.deep, amount = 0.3, light = kit.colors.light } = {},
) {
  const lines = [];
  routes.forEach(({ points, lanes = 6, pitch = 0.32 }) => {
    for (let lane = 0; lane < lanes; lane += 1) {
      lines.push(offsetLine(points, (lane - (lanes - 1) / 2) * pitch));
    }
  });

  const face = surface === 'back' ? [0, 0, 1] : [0, 1, 0];
  const lift = 0.012;
  const place = (mesh, index, u, v, angle, length, thickness, raise) => {
    if (surface === 'back') {
      putTurned(mesh, index, u, v, -kit.size.back + raise, 0, 0, angle, length, thickness, 1);
    } else {
      putTurned(mesh, index, u, raise, v, -Math.PI / 2, 0, -angle, length, thickness, 1);
    }
  };

  const count = lines.reduce((sum, line) => sum + line.length - 1 + 2, 0);
  const plane = new PlaneGeometry(1, 1);
  const tracks = new InstancedMesh(plane, kit.mark({ color, amount, face }), count);
  let index = 0;
  const paths = lines.map((line) => {
    const legs = [];
    let total = 0;
    for (let i = 1; i < line.length; i += 1) {
      const [x0, y0] = line[i - 1];
      const [x1, y1] = line[i];
      const length = Math.hypot(x1 - x0, y1 - y0);
      const angle = Math.atan2(y1 - y0, x1 - x0);
      place(tracks, index, (x0 + x1) / 2, (y0 + y1) / 2, angle, length + width * 0.41, width, lift);
      index += 1;
      legs.push({ x0, y0, angle, length, from: total });
      total += length;
    }
    [line[0], line[line.length - 1]].forEach(([x, y]) => {
      place(tracks, index, x, y, 0, width * 2.6, width * 2.6, lift);
      index += 1;
    });
    return { legs, total };
  });
  commit(tracks);
  tracks.frustumCulled = false;
  kit.group.add(tracks);

  const pulses = new InstancedMesh(plane, kit.mark({ color: light, amount: 0.95, face }), paths.length);
  pulses.frustumCulled = false;
  kit.group.add(pulses);

  return (time, running = true) => {
    paths.forEach(({ legs, total }, i) => {
      const run = total * 2.4 + 6;
      const at = running ? (time * speed + ((i * 0.618) % 1) * run) % run : run;
      const leg = at < total ? legs.find((part) => at <= part.from + part.length) : undefined;
      if (!leg) {
        place(pulses, i, 0, 0, 0, 1e-4, 1e-4, lift);
        return;
      }
      const along = at - leg.from;
      const u = leg.x0 + Math.cos(leg.angle) * along;
      const v = leg.y0 + Math.sin(leg.angle) * along;
      place(pulses, i, u, v, leg.angle, 0.42, width * 1.25, lift * 2);
    });
    commit(pulses);
  };
}
