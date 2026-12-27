import { curve } from './math.js';
import { BEAT } from './tempo.js';

/** Beats the camera takes: from the wall to the title, from one card to the next, past a card, and out of the room. */
const MOVE = { title: 1, cards: 1.5, past: 1, leave: 3 };
/** Beats a title stays up. */
const TITLE = 4.5;
/** The beat of a room on which its first card lands. */
const FIRST = MOVE.title + TITLE + MOVE.cards;

/** Beats a card has to rest: a moment to find it, then five words a second. It can be read a little longer than it rests. */
export const holdFor = (words) => Math.max(2.5, (0.25 + words * 0.2) / BEAT);

/**
 * Cuts a room to whole bars. The camera comes in on the first beat of a bar, the title and every card land on a beat.
 *
 * enter, exit   film time at which the camera passes into and out of the room
 * title         { from, to }, the stretch of film time in which the title can be read
 * cards         [{ from, to, words, side }], one for each beat of the room; without words the camera only passes by
 * hits          [[beat, film time]], moments that have to fall on a certain beat
 */
function cutRoom({ enter, exit, title, cards, hits = [] }) {
  const slots = cards.map(({ words }) => (words ? Math.ceil(holdFor(words) + MOVE.cards) : MOVE.past));
  const taken = () => FIRST - 1 + MOVE.leave + slots.reduce((sum, slot) => sum + slot, 0);
  const bars = Math.ceil(taken() / 4);
  // Beats that are left over go to the card with the most to read.
  while (taken() < bars * 4) {
    const load = cards.map(({ words }, i) => words / slots[i]);
    slots[load.indexOf(Math.max(...load))] += 1;
  }

  const keys = [[0, enter], [MOVE.title, title.from], [MOVE.title + TITLE, title.to], ...hits];
  const landings = [];
  let at = FIRST;
  cards.forEach(({ from, to, words, side }, i) => {
    keys.push([at, from]);
    if (words) {
      keys.push([at + slots[i] - (i === cards.length - 1 ? 1 : MOVE.cards), to]);
      landings.push([at, side]);
    }
    at += slots[i];
  });
  keys.push([bars * 4, exit]);
  return { bars, keys, landings };
}

/** The visitor has already seen the first room, so the film leaves it soon. */
const cutOpening = ({ exit, title }) => ({ bars: 2, keys: [[0, 0], [3.5, title.to], [8, exit]], landings: [] });

/** The last room follows a plan of its own, beat by beat. */
const cutFinale = ({ enter, exit, hits, bars }) => ({ bars, keys: [[0, enter], ...hits, [bars * 4, exit]], landings: [] });

/** The cutting plan: which moment of the film is on screen at which second of the music. Every room is a section. */
export class Montage {
  constructor(rooms) {
    const times = [];
    const rows = [];
    let start = 0;
    this.sections = rooms.map((room, i) => {
      const cut = i === 0 ? cutOpening : i === rooms.length - 1 ? cutFinale : cutRoom;
      const { bars, keys, landings } = cut(room);
      keys.sort((a, b) => a[0] - b[0]);
      keys.forEach(([beat, time]) => {
        const at = start + beat * BEAT;
        if (times.length && at - times[times.length - 1] < 1e-6) return;
        times.push(at);
        rows.push([time]);
      });
      const section = { bars, landings, start };
      start += bars * 4 * BEAT;
      return section;
    });
    this.length = start;
    this.path = curve(times, rows);
  }

  /** The moment of the film at a second of the music. */
  film(seconds) {
    return this.path(seconds)[0];
  }

  /** The second of the music at a moment of the film. */
  seconds(time) {
    let low = 0;
    let high = this.length;
    for (let i = 0; i < 40; i += 1) {
      const middle = (low + high) / 2;
      if (this.film(middle) < time) low = middle;
      else high = middle;
    }
    return high;
  }
}
