import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bustGeometry } from '../src/stage/bust/model.js';
import { beardStrands, hairStrands } from '../src/stage/bust/strands.js';

const file = JSON.parse(readFileSync(new URL('../src/assets/bust.json', import.meta.url), 'utf8'));
const bust = bustGeometry(file);

/** Lowest and highest value of one axis. */
function range(geometry, axis) {
  const { array } = geometry.getAttribute('position');
  let [low, high] = [Infinity, -Infinity];
  for (let i = axis; i < array.length; i += 3) {
    low = Math.min(low, array[i]);
    high = Math.max(high, array[i]);
  }
  return [low, high];
}

test('every part of the bust unpacks into a sound mesh', () => {
  for (const name of ['skin', 'front', 'back', 'hair', 'frame', 'lenses', 'eye']) {
    const geometry = bust[name];
    const { count } = geometry.getAttribute('position');
    assert.ok(count > 100, name);
    Object.entries(geometry.attributes).forEach(([attribute, { array }]) => {
      assert.ok(array.every(Number.isFinite), `${name}: ${attribute} has gaps`);
    });
    const { array: index } = geometry.getIndex();
    assert.equal(index.length % 3, 0, name);
    assert.ok(
      index.every((vertex) => vertex < count),
      `${name}: a triangle points at a vertex that does not exist`,
    );
  }
});

test('the bust stands on the ground and is 6.7 units tall', () => {
  const [floor] = range(bust.front, 1);
  const [, top] = range(bust.hair, 1);
  assert.ok(Math.abs(floor) < 0.3, `the chest starts at ${floor}`);
  assert.ok(Math.abs(top - 6.7) < 0.2, `the hair ends at ${top}`);
});

test('textures are only read inside the picture', () => {
  for (const name of ['skin', 'front', 'back', 'hair']) {
    const { array } = bust[name].getAttribute('uv');
    assert.ok(
      array.every((value) => value > -0.02 && value < 1.02),
      name,
    );
  }
});

test('eyelids close downwards and nothing else moves with them', () => {
  const { array } = bust.skin.getAttribute('lid');
  let moving = 0;
  let down = 0;
  for (let i = 0; i < array.length; i += 3) {
    if (!array[i] && !array[i + 1] && !array[i + 2]) continue;
    moving += 1;
    if (array[i + 1] < 0) down += 1;
  }
  assert.ok(moving > 0.95 * file.lids.count && moving <= file.lids.count, `${moving} of ${file.lids.count}`);
  assert.ok(down / moving > 0.6, `${down} of ${moving} move down`);
});

test('hairs grow on the head, the beard on the lower face', () => {
  const hair = hairStrands(bust.scalp, 300);
  const beard = beardStrands(bust.skin, 300);
  assert.equal(hair.getAttribute('position').count, 300 * 8 * 2);
  assert.ok(range(hair, 1)[0] > range(beard, 1)[0]);
  assert.ok(range(beard, 1)[1] < 5.6, 'the sideburns end at the temples');
});
