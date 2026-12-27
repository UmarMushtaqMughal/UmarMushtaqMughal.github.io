import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holdFor, Montage } from '../src/lib/montage.js';
import { BEAT } from '../src/lib/tempo.js';

const room = (start, cards) => ({
  enter: start,
  exit: start + 5,
  title: { from: start + 0.3, to: start + 0.8 },
  cards: cards.map((words, i) => ({ from: start + 1.4 + i, to: start + 1.9 + i, words, side: i % 2 ? 1 : -1 })),
});
const rooms = [
  { exit: 5, title: { to: 1 } },
  room(5, [6]),
  room(10, [5, 12, 0]),
  room(15, [0, 9]),
  { enter: 20, exit: 25, bars: 3, hits: [[4, 22]] },
];
const montage = new Montage(rooms);

test('longer texts stay longer, and nothing flashes by', () => {
  assert.ok(holdFor(12) > holdFor(6));
  assert.ok(holdFor(0) * BEAT > 1);
});

test('every room takes whole bars, one after the other', () => {
  let start = 0;
  montage.sections.forEach((section) => {
    assert.ok(Number.isInteger(section.bars));
    assert.ok(Math.abs(section.start - start) < 1e-9);
    start += section.bars * 4 * BEAT;
  });
  assert.ok(Math.abs(montage.length - start) < 1e-9);
});

test('the camera passes through every wall on the first beat of a bar', () => {
  rooms.slice(1).forEach(({ enter }, i) => {
    assert.ok(Math.abs(montage.film(montage.sections[i + 1].start) - enter) < 1e-6);
  });
  assert.ok(Math.abs(montage.film(montage.length) - 25) < 1e-6);
});

test('cards with a text land on a beat and stay as long as it takes to read them', () => {
  [1, 2, 3].forEach((i) => {
    const { start, landings } = montage.sections[i];
    const told = rooms[i].cards.filter(({ words }) => words);
    assert.equal(landings.length, told.length);
    landings.forEach(([beat, side], n) => {
      const { from, to, words } = told[n];
      assert.ok(Number.isInteger(beat));
      assert.equal(side, told[n].side);
      assert.ok(Math.abs(montage.film(start + beat * BEAT) - from) < 1e-6);
      assert.ok(montage.film(start + (beat + holdFor(words)) * BEAT) <= to + 1e-6);
    });
  });
});

test('the film never stands still or runs backwards, and its two directions agree', () => {
  let last = -1;
  for (let seconds = 0; seconds <= montage.length; seconds += 0.05) {
    const time = montage.film(seconds);
    assert.ok(time > last, `at ${seconds.toFixed(2)} s`);
    assert.ok(Math.abs(montage.seconds(time) - seconds) < 0.01, `at ${seconds.toFixed(2)} s`);
    last = time;
  }
});
