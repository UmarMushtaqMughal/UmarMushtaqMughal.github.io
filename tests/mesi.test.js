import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CachePair, INVALID, SHARED } from '../src/lib/mesi.js';

const TAGS = 6;

test('a line that both caches hold is always in the shared state', () => {
  const pair = new CachePair({ sets: 64, ways: 4, seed: 9 });
  let snoops = 0;
  for (let step = 0; step < 100_000; step += 1) {
    const { set, onBus, theirs } = pair.randomAccess({ lines: TAGS });
    if (onBus && theirs >= 0) snoops += 1;
    for (let tag = 0; tag < TAGS; tag += 1) {
      const ways = [0, 1].map((core) => pair.find(core, set, tag));
      if (ways.includes(-1)) continue;
      const states = ways.map((way, core) => pair.state[pair.slot(core, set, way)]);
      assert.deepEqual(states, [SHARED, SHARED]);
    }
  }
  assert.ok(snoops > 10_000, 'the caches have to meet for this test to mean anything');
});

test('a cache never holds the same line twice', () => {
  const pair = new CachePair({ sets: 8, ways: 4, seed: 3 });
  for (let step = 0; step < 50_000; step += 1) {
    const { set } = pair.randomAccess({ lines: TAGS });
    for (const core of [0, 1]) {
      const tags = [0, 1, 2, 3]
        .map((way) => pair.slot(core, set, way))
        .filter((slot) => pair.state[slot] !== INVALID)
        .map((slot) => pair.tag[slot]);
      assert.equal(new Set(tags).size, tags.length);
    }
  }
});

test('tree pseudo-LRU never evicts the way that was used last', () => {
  const pair = new CachePair({ sets: 1, ways: 4, seed: 5 });
  for (let tag = 0; tag < 4; tag += 1) pair.access({ core: 0, set: 0, tag, write: false });
  for (let step = 0; step < 1000; step += 1) {
    const { core, way } = pair.randomAccess({ lines: 4, writes: 0 });
    if (core === 0) assert.notEqual(pair.victim(0, 0), way);
  }
});
