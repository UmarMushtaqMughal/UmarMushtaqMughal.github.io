import { random } from '../lib/math.js';
import { BEAT, DOWNBEAT } from '../lib/tempo.js';
import { Desk } from './desk.js';
import { bell, drumKit, hit, rush, slide, tone } from './voices.js';

/** The chords of the film, all from the scale of D minor. `root` is for the bass, `step` its place in the scale. */
const Dm = { root: 38, step: 0, notes: [62, 65, 69] };
const F = { root: 41, step: 2, notes: [60, 65, 69] };
const Gm = { root: 43, step: 3, notes: [58, 62, 67] };
const Am = { root: 45, step: 4, notes: [60, 64, 69] };
const Bb = { root: 34, step: 5, notes: [62, 65, 70] };
const C = { root: 36, step: 6, notes: [60, 64, 67] };
/** The film ends in a major key. */
const D = { root: 38, step: 0, notes: [62, 66, 69] };

const SCALE = [0, 2, 3, 5, 7, 8, 10];
/** A note of the scale, counted from the D above middle C. */
const degree = (step) => 62 + 12 * Math.floor(step / 7) + SCALE[((step % 7) + 7) % 7];
/** The five notes of it that go with every chord, counted from an octave below. */
const five = (step) => 50 + 12 * Math.floor(step / 5) + [0, 3, 5, 7, 10][step % 5];
/** The notes of a chord as a ladder that goes on through all octaves. */
const ladder = ({ notes }, step) => notes[((step % 3) + 3) % 3] + 12 * Math.floor(step / 3);

const DAY = [Dm, Bb, F, C];
const NIGHT = [Gm, Bb, Dm, C];

const PATCH = {
  bass: { level: 0.22, low: 190, open: 1900, fall: 0.09, q: 1.4, detune: 3, decay: 0.3, sustain: 0.4, release: 0.02 },
  pad: { level: 0.022, low: 700, open: 1100, fall: 1.4, q: 0.7, detune: 11, attack: 0.1, decay: 1.5, sustain: 0.85, release: 0.12 },
  stab: { level: 0.075, low: 480, open: 5200, fall: 0.13, q: 0.9, detune: 9, decay: 0.16, sustain: 0.12, release: 0.05 },
  pluck: { level: 0.17, low: 420, open: 4800, fall: 0.06, q: 1.3, detune: 5, decay: 0.13 },
  chip: { level: 0.085, low: 1800, open: 7600, fall: 0.08, q: 0.7, detune: 3, hollow: true, decay: 0.1 },
  lead: { level: 0.1, low: 1000, open: 5600, fall: 0.2, q: 1, detune: 8, decay: 0.32, sustain: 0.25, release: 0.07 },
};
const TRACK = { bass: 'bass', pad: 'pads', stab: 'keys', pluck: 'keys', chip: 'keys', lead: 'keys' };

/** Drums and bass lines, one letter per sixteenth. */
const DRUMS = {
  four: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.' },
  drive: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx', open: '..x...x...x...x.' },
  broken: { kick: 'x..x..x...x.....', clap: '....x.......x..x', hat: 'xxx.xxxxxxx.xxxx' },
  half: { kick: 'x.........x.....', clap: '........x.......', hat: '..x...x...x...xx' },
};
const BASS = {
  off: '..x...x...x...x.',
  roll: '.xxx.xxx.xxx.xxx',
  hop: 'x..x..x.x..x..x.',
  long: 'x.......x.......',
};

/** One section of the film, with everything the rooms have in common. Times are beats from its start. */
class Page {
  constructor({ bars, landings }, index, kit, { chords, drums = 'four', bass = 'off', stabs = '' }) {
    this.index = index;
    this.kit = kit;
    this.bars = bars;
    this.landings = landings;
    this.beats = bars * 4;
    this.chords = chords;
    this.drums = DRUMS[drums];
    this.bass = BASS[bass];
    this.long = bass === 'long';
    this.stabs = stabs;
    this.desk = new Desk(this.beats * BEAT);
    this.next = random(100 + index);
  }

  chord(beat) {
    return this.chords[Math.min(Math.floor(beat / 4), this.bars - 1) % this.chords.length];
  }

  note(patch, beat, length, notes, change = {}) {
    tone(this.desk.tracks[TRACK[patch]], beat * BEAT, length * BEAT, notes, { ...PATCH[patch], ...change });
  }

  bell(beat, note, change = {}) {
    bell(this.desk.tracks.keys, beat * BEAT, note, { level: 0.06, ...change });
  }

  kick(beat, level = 0.8) {
    hit(this.desk.tracks.kick, beat * BEAT, this.kit.kick, level);
    this.desk.duck(beat * BEAT);
  }

  drum(name, beat, level, pan = 0) {
    hit(this.desk.tracks.drums, beat * BEAT, this.kit[name], level, pan);
  }

  knock(beat, level, pan = 0) {
    hit(this.desk.tracks.noises, beat * BEAT, this.kit.knock, level, pan);
  }

  rush(beat, length, change) {
    rush(this.desk.tracks.noises, beat * BEAT, length * BEAT, change);
  }

  slide(beat, change) {
    slide(this.desk.tracks.noises, beat * BEAT, change);
  }

  boom(beat, level) {
    this.slide(beat, { level, from: 120, to: 36, fall: 0.09, decay: 0.4 });
  }

  /** Calls `play` for every letter of a pattern between two beats. */
  every(pattern, from, to, play) {
    if (!pattern) return;
    for (let step = Math.ceil(from * 4 - 1e-6); step < to * 4 - 1e-6; step += 1) {
      if (pattern[step % pattern.length] !== '.') play(step / 4, step);
    }
  }

  /** Drums, bass and pads from the start to a beat. The last beat is a fill: it says that a wall is coming. */
  groove(to = this.beats) {
    const { drums } = this;
    const stop = to - 1;
    this.every(drums.kick, 0, stop, (beat) => this.kick(beat));
    this.every(drums.clap, 0, stop, (beat) => this.drum('clap', beat, 0.34, 0.05));
    this.every(drums.hat, 0, stop, (beat, step) => this.drum('hat', beat, step % 4 === 2 ? 0.22 : 0.12, step % 2 ? 0.35 : -0.2));
    this.every(drums.open, 0, stop, (beat) => this.drum('open', beat, 0.14, -0.3));
    [0, 0.25, 0.5, 0.75].forEach((late, i) => this.drum('clap', stop + late, 0.12 + i * 0.07, i * 0.2 - 0.3));
    this.every(this.bass, 0, to - 0.5, (beat, step) => {
      const up = !this.long && step % 16 === 14 ? 12 : 0;
      this.note('bass', beat, this.long ? 1.7 : 0.3, this.chord(beat).root + up);
    });
    for (let beat = 0; beat < to; beat += 4) {
      const { root, notes } = this.chord(beat);
      this.note('pad', beat, Math.min(4, to - beat) - 0.15, [root + 12, ...notes]);
    }
    this.every(this.stabs, 0, stop, (beat) => this.note('stab', beat, 0.2, this.chord(beat).notes));
  }

  /** The camera has flown through a wall: a blow, and air that calms down. */
  arrive() {
    this.boom(0, 0.45);
    this.drum('crash', 0, 0.24, 0.2);
    this.rush(0, 1.6, { level: 0.4, from: 2400, to: 500, pan: [-0.2, 0.6], peak: 0.03, sharp: 1.5, seed: this.index * 1999 });
  }

  /** The way to the next wall: air that gets louder and brighter. */
  leave(from = this.beats - 3) {
    this.rush(from, this.beats - from, {
      level: 0.42,
      from: 300,
      to: 6500,
      pan: [0.4, -0.3],
      peak: 0.98,
      sharp: 2.2,
      seed: 9000 + this.index * 733,
    });
  }

  /** The title and the cards come flying and land. */
  land() {
    [[1, -0.7], ...this.landings].forEach(([beat, side], i) => {
      const pan = side * 0.7;
      this.rush(beat - 0.8, 0.95, { level: 0.3, from: 700, to: 3800, pan: [pan, pan * 0.5], peak: 0.85, seed: i * 3571 });
      this.knock(beat, 0.5, pan * 0.6);
    });
  }
}

/** The studio: the light moves, a heart starts to beat, and he falls apart into bits that rain into the chip. */
function start(page) {
  const { next } = page;
  page.note('pad', 0, 7.8, [50, 57, ...Dm.notes, 72], { level: 0.034, low: 260, open: 2400, fall: 2.4, attack: 0.25 });
  page.note('bass', 0, 7.6, 26, { level: 0.16, low: 90, open: 300, fall: 2, attack: 0.3, decay: 3, sustain: 0.8 });
  [0, 2, 4, 5, 6, 6.5, 7, 7.25, 7.5, 7.75].forEach((beat, i) => page.kick(beat, 0.4 + i * 0.045));
  // More and more bits, until they rain.
  for (let i = 0; i < 80; i += 1) {
    const beat = Math.round(8 * (0.25 + 7.5 * (i / 80) ** 0.6)) / 8;
    page.bell(beat, ladder(Dm, 3 + Math.floor(next() * 7)), {
      level: 0.022 + 0.03 * (i / 80),
      pan: next() * 1.6 - 0.8,
      decay: 0.12,
      bite: 1.4,
    });
  }
  page.rush(4.5, 3.4, { level: 0.26, from: 5200, to: 900, pan: [-0.7, 0.5], peak: 0.8, seed: 500 });
}

/** Education: the cap pops up with a cheer and a tune. */
function education(page) {
  page.groove();
  page.drum('crash', 2, 0.26, -0.2);
  page.boom(2, 0.3);
  const tune = [[2, 7], [2.5, 9], [3, 11], [3.75, 10], [4.5, 9], [5.5, 7], [6, 9], [7, 11], [8, 12], [8.5, 11], [9, 9], [10, 7], [12, 8], [12.75, 10], [13.5, 12]];
  tune.forEach(([beat, step], i) => {
    page.note('lead', beat, i % 3 === 2 ? 0.7 : 0.35, degree(step), { pan: 0.1 });
    page.bell(beat, degree(step) + 12, { level: 0.028, pan: -0.3 });
  });
  // It flies on, up through the ceiling.
  for (let i = 0; i < 6; i += 1) page.bell(page.beats - 1.75 + i / 4, ladder(C, 3 + i), { level: 0.05, decay: 0.2 });
}

/** Skills: a square wave ticks on every edge of the clock, and data runs along below it. */
function skills(page) {
  page.groove();
  const values = [0, 3, 1, 4, 2, 5, 3, 1];
  page.every('xx.xx.xx.xx.xx.x', 1, page.beats - 1, (beat, step) => {
    page.note('chip', beat, 0.18, ladder(page.chord(beat), values[step % 8]) + 12, { pan: step % 2 ? 0.45 : -0.45 });
  });
  for (let beat = 0; beat < page.beats - 1; beat += 1) page.note('chip', beat, 0.3, beat % 2 ? 74 : 86, { level: 0.05, decay: 0.05 });
}

/** RISC-V: five stages are five steps up, and the instruction moves on with every second beat. */
function riscv(page) {
  page.groove();
  page.every('x.x.x.x.x.......', 0.5, page.beats - 1, (beat, step) => {
    const stage = (step % 16) / 2;
    page.note('pluck', beat, 0.2, degree(page.chord(beat).step + stage), { pan: stage * 0.35 - 0.7 });
  });
  for (let beat = DOWNBEAT.riscv + 0.5; beat < page.beats - 2; beat += 2) {
    page.knock(beat, 0.25);
    page.bell(beat, ladder(page.chord(beat), 5), { level: 0.08, decay: 0.24 });
  }
}

/** NPU: a wave rolls through the array on every bar. For fifteen steps it grows, up to the longest diagonal, and shrinks again. */
function npu(page) {
  page.groove();
  // The handshake: one side offers, the other one is ready.
  page.bell(DOWNBEAT.npu + 0.75, 74, { level: 0.08, pan: -0.5 });
  page.bell(DOWNBEAT.npu + 1.75, 81, { level: 0.08, pan: 0.5 });
  for (let wave = DOWNBEAT.npu + 3; wave < page.beats - 3; wave += 4) {
    for (let step = 0; step < 15; step += 1) {
      const middle = 1 - Math.abs(step - 7) / 11;
      page.note('pluck', wave + step / 4, 0.16, ladder(page.chord(wave), 7 - Math.abs(step - 7)), { level: 0.08 + 0.09 * middle, pan: (step / 7 - 1) * 0.8 });
    }
  }
}

/** L2 cache: what one core asks, the other one answers. */
function cache(page) {
  page.groove();
  for (let turn = DOWNBEAT.cache; turn < page.beats; turn += 8) {
    [[3, 0, -0.75], [4.5, 2, 0.75], [6, 1, -0.75], [7, 3, 0]].forEach(([late, step, pan]) => {
      const beat = turn + late;
      if (beat > page.beats - 1) return;
      [0, 0.25, 0.5].forEach((again, i) => {
        page.note('pluck', beat + again, 0.2, ladder(page.chord(beat), step + i + 3), { pan: pan * 0.8, level: 0.22 - i * 0.05 });
      });
      page.knock(beat, 0.28, pan);
    });
  }
}

/** FIFO: every word that is stored is one step up the scale, every word that leaves is one step down. */
function fifo(page) {
  page.groove();
  const word = (beat, step) => {
    if (beat > page.beats - 0.4) return;
    const pan = Math.sin((step / 16) * Math.PI * 2) * 0.7;
    page.note('pluck', beat, 0.3, five(step), { level: 0.17, pan });
    page.bell(beat, five(step) + 12, { level: 0.05, decay: 0.22, pan });
  };
  const first = DOWNBEAT.fifo + 0.4;
  for (let i = 0; i < 16; i += 1) word(first + i / 2, i);
  page.bell(first + 7.5, 93, { level: 0.09, decay: 0.8 });
  for (let i = 0; i < 16; i += 1) word(first + 10 + i / 2, 15 - i);
}

/** Crypto: one bit is flipped, and every round twice as many bits have changed. */
function crypto(page) {
  const { next } = page;
  page.groove();
  const flip = DOWNBEAT.crypto + 2;
  page.boom(flip, 0.4);
  page.bell(flip, 86, { level: 0.12, decay: 0.7, bite: 4 });
  for (let round = 0; round < 6 && flip + round * 2 < page.beats - 1; round += 1) {
    const beat = flip + round * 2;
    const count = Math.min(26, 3 * 2 ** round);
    for (let i = 0; i < count; i += 1) {
      page.bell(beat + Math.floor((i / count) * 15) / 8, degree(7 + Math.floor(next() * 9)), {
        level: 0.05,
        pan: next() * 1.6 - 0.8,
        decay: 0.09,
        ratio: 2.41,
        bite: 3,
      });
    }
    page.slide(beat, { level: 0.24, from: 420, to: 90, fall: 0.05, decay: 0.12 });
  }
}

/** ACM: a tune to jump to, and a pop for every balloon. */
function acm(page) {
  page.groove();
  for (let bar = 4; bar < page.beats; bar += 4) {
    [[0, 5], [0.75, 4], [1.5, 3], [2, 4], [3, 5]].forEach(([late, step]) => {
      if (bar + late < page.beats - 1) page.note('lead', bar + late, 0.4, ladder(page.chord(bar), step), { pan: 0.12 });
    });
  }
  for (let i = 0; i < 13; i += 1) {
    const beat = 3 + i / 2;
    const pan = Math.sin(i * 2.4) * 0.8;
    page.bell(beat, ladder(page.chord(beat), 3 + (i % 6)), { level: 0.045, decay: 0.12, pan });
    page.slide(beat, { level: 0.14, from: 300, to: 900, fall: 0.05, decay: 0.04, pan });
  }
}

/** Contact: ten blocks land, ten wires go on, the lid closes, and the chip drops onto its board. */
function contact(page) {
  page.groove(13);
  // The balloon bursts.
  page.drum('clap', 2, 0.7);
  page.rush(2, 0.6, { level: 0.5, from: 5200, to: 900, peak: 0.03, seed: 123 });
  for (let i = 0; i < 10; i += 1) {
    const pan = Math.sin(i * 1.9) * 0.6;
    const block = 3 + i / 2;
    page.knock(block, 0.6, pan);
    page.note('stab', block, 0.2, ladder(page.chord(block), i - 2), { pan });
    const wire = 8.5 + i / 2;
    page.bell(wire, ladder(page.chord(wire), i), { level: 0.07, decay: 0.3, pan: i * 0.18 - 0.8 });
  }
  // The music holds its breath while the lid comes down.
  [Bb, C].forEach(({ root, notes }, i) => page.note('pad', 13 + i * 1.5, 1.4, [root + 12, ...notes], { level: 0.034, open: 3000 }));
  page.rush(13, 3, { level: 0.5, from: 300, to: 6400, pan: [-0.3, 0.3], peak: 0.98, sharp: 2.2, seed: 777 });
  page.knock(16, 1.4);
  page.slide(16, { level: 0.35, from: 260, to: 70, fall: 0.03, decay: 0.12 });
  page.rush(16.4, 1.6, { level: 0.24, from: 2600, to: 500, peak: 0.85, seed: 888 });
  // It lands, and the last chord rings out.
  page.boom(18, 0.8);
  page.kick(18, 0.9);
  page.drum('crash', 18, 0.36);
  page.note('bass', 18, 1.6, D.root, { decay: 1.2, sustain: 0.2, release: 0.4 });
  page.note('stab', 18, 1.6, [50, ...D.notes, 74, 78], { level: 0.07, decay: 1, fall: 0.6, sustain: 0.1, release: 0.4 });
  for (let i = 0; i < 4; i += 1) page.bell(18 + i / 4, ladder(D, 3 + i), { level: 0.08, decay: 1, pan: i * 0.4 - 0.6 });
}

/** Who plays in which room, and on what. */
const ROOMS = [
  [start, { chords: [Dm] }],
  [education, { chords: DAY, stabs: 'x..x..x.....x...' }],
  [skills, { chords: DAY }],
  [riscv, { chords: [Dm, F, Gm, Am], drums: 'drive', bass: 'roll' }],
  [npu, { chords: NIGHT, drums: 'drive', bass: 'hop' }],
  [cache, { chords: DAY, drums: 'broken', bass: 'hop' }],
  [fifo, { chords: [Dm, Dm, Gm, Am], drums: 'half', bass: 'long' }],
  [crypto, { chords: NIGHT, drums: 'broken', bass: 'hop' }],
  [acm, { chords: [F, C, Dm, Bb], drums: 'drive', stabs: 'x..x..x...x.x...' }],
  [contact, { chords: [Bb, C, Dm, Dm], drums: 'drive' }],
];

let kit;
/** Writes the music of one section and returns its two channels, which ring on a little past the end. */
export function playSection(section, index) {
  kit ??= drumKit();
  const [play, options] = ROOMS[index];
  const page = new Page(section, index, kit, options);
  const last = index === ROOMS.length - 1;
  if (index > 0) page.arrive();
  if (index > 0 && !last) page.land();
  if (!last) page.leave();
  play(page);
  return page.desk.mix();
}
