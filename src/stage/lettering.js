import { ExtrudeGeometry, Path, Shape, ShapeUtils } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import outlines from '../assets/glyphs.json';

const TOKEN = /([MLHVQZ])([^MLHVQZ]*)/g;

/** Turns one glyph outline into a filled shape. Its largest contour is the outside, the others are holes. */
function toShape(commands) {
  const contours = [];
  let path;
  let x = 0;
  let y = 0;
  for (const [, command, rest] of commands.matchAll(TOKEN)) {
    const n = rest.trim().split(/[ ,]+/).map(Number);
    if (command === 'M') {
      path = new Path();
      contours.push(path);
      [x, y] = n;
      path.moveTo(x, y);
    } else if (command === 'L') {
      for (let i = 0; i < n.length; i += 2) {
        [x, y] = [n[i], n[i + 1]];
        path.lineTo(x, y);
      }
    } else if (command === 'H') {
      x = n[n.length - 1];
      path.lineTo(x, y);
    } else if (command === 'V') {
      y = n[n.length - 1];
      path.lineTo(x, y);
    } else if (command === 'Q') {
      for (let i = 0; i < n.length; i += 4) {
        [x, y] = [n[i + 2], n[i + 3]];
        path.quadraticCurveTo(n[i], n[i + 1], x, y);
      }
    }
  }
  const areas = contours.map((contour) => Math.abs(ShapeUtils.area(contour.getPoints(4))));
  const outside = contours[areas.indexOf(Math.max(...areas))];
  const shape = new Shape();
  shape.curves = outside.curves;
  shape.holes = contours.filter((contour) => contour !== outside);
  return shape;
}

/**
 * A word as one extruded geometry, centred on x, standing on y = 0, front face at z = 0.
 *
 * size      cap height in world units
 * depth     thickness behind the front face
 * tracking  extra space between letters, as a share of the cap height
 */
export function lettering(text, { size = 1, depth = 0.1, tracking = 0.03, bevel = 0, curveSegments = 8 } = {}) {
  const scale = size / outlines.cap;
  const parts = [];
  let cursor = 0;
  for (const character of text) {
    const glyph = outlines.glyphs[character];
    if (!glyph) {
      cursor += outlines.cap * 0.3;
      continue;
    }
    const [advance, commands] = glyph;
    const geometry = new ExtrudeGeometry(toShape(commands), {
      depth: depth / scale,
      curveSegments,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel / scale,
      bevelSize: bevel / scale,
      bevelOffset: -bevel / scale,
      bevelSegments: 1,
    });
    geometry.deleteAttribute('uv');
    geometry.translate(cursor, 0, 0);
    parts.push(geometry);
    cursor += advance + tracking * outlines.cap;
  }
  const word = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  word.translate(-(cursor - tracking * outlines.cap) / 2, 0, -depth / scale);
  word.scale(scale, scale, scale);
  return word;
}
