import { LatheGeometry, Vector2 } from 'three';

/** Height of a pawn, from its foot to the top of its head. */
export const PAWN = 1.17;

const FINE = [
  [0.31, 0],
  [0.33, 0.06],
  [0.26, 0.44],
  [0.18, 0.67],
  [0.12, 0.745],
  [0.2, 0.83],
  [0.232, 0.945],
  [0.2, 1.06],
  [0.11, 1.145],
  [0, PAWN],
];
const ROUGH = [
  [0.33, 0],
  [0.18, 0.67],
  [0.232, 0.945],
  [0, PAWN],
];

/** A person as a game piece, standing on the origin. The rough one is good enough to cast a shadow. */
export function pawnGeometry(segments = 12, rough = false) {
  return new LatheGeometry(
    (rough ? ROUGH : FINE).map(([x, y]) => new Vector2(x, y)),
    segments,
  );
}
