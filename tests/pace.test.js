import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pace, readingTime } from '../src/lib/pace.js';

const stops = [
  { from: 1, to: 1.6, seconds: 5 },
  { from: 3, to: 3.5, seconds: 8 },
];

test('longer texts get more time, empty ones none', () => {
  assert.equal(readingTime('  '), 0);
  assert.ok(readingTime('one two three') < readingTime('one two three four five six'));
  assert.ok(readingTime('word '.repeat(500)) <= 11);
});

test('playing the film takes as long as its running time says', () => {
  const pace = new Pace(stops, 1.35);
  const total = pace.duration(0, 5);
  assert.ok(Math.abs(total - (5 * 1.35 + 5 + 8)) < 1e-9);
  let time = 0;
  let seconds = 0;
  while (time < 5) {
    time = pace.advance(time, 1 / 60);
    seconds += 1 / 60;
  }
  assert.ok(Math.abs(seconds - total) < 0.2, `${seconds} against ${total}`);
});

test('the film always moves forward, slowly where there is something to read', () => {
  const pace = new Pace(stops, 1.35);
  assert.equal(pace.at(0.5), 1.35);
  assert.ok(pace.at(1.3) > 10);
  for (let time = 0; time < 5; time += 0.05) assert.ok(pace.advance(time, 1 / 60) > time);
});
