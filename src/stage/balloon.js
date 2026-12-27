import { LatheGeometry, Vector2 } from 'three';

/** A balloon one unit wide and 1.24 high, with its knot at the origin. */
export function balloonGeometry(segments = 20, steps = 12) {
  const profile = [
    [0.075, -0.05],
    [0.022, 0.035],
  ];
  for (let i = 1; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI;
    const down = Math.cos(angle);
    // The lower half is longer and slimmer, down to the knot.
    profile.push([0.5 * Math.sin(angle) * (1 - 0.13 * Math.max(0, down)), 0.72 - down * (down > 0 ? 0.68 : 0.52)]);
  }
  return new LatheGeometry(
    profile.map(([x, y]) => new Vector2(Math.max(0, x), y)),
    segments,
  );
}
