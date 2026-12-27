import { random } from '../lib/math.js';
import { RATE } from '../lib/tempo.js';

/**
 * The instruments. Each of them adds a sound to a track, which is a pair of channels: { left, right }.
 * Times are seconds, notes are numbered as on a MIDI keyboard: 69 is the A above middle C.
 * Loudness and filters move once every 32 samples. Nobody hears that, and it makes the music quick to write.
 */
const STEP = 32;
const TAU = Math.PI * 2;

/** Waves are read from tables. A phase is a whole number of 32 bits, and its upper 12 bits are the place in the table. */
const SIZE = 4096;
const SHIFT = 20;
const CIRCLE = 2 ** 32;
const SINE = Float32Array.from({ length: SIZE }, (_, i) => Math.sin((i / SIZE) * TAU));
const tables = new Map();

const hertz = (note) => 440 * 2 ** ((note - 69) / 12);
const stride = (frequency) => Math.round((frequency / RATE) * CIRCLE);

/** A sawtooth or, if hollow, a square wave, with only as many overtones as can be heard. More would whistle. */
function table(frequency, hollow) {
  let overtones = 256;
  while (overtones > 1 && overtones * frequency > 19000) overtones /= 2;
  const key = hollow ? -overtones : overtones;
  if (!tables.has(key)) {
    const wave = new Float32Array(SIZE);
    for (let n = 1; n <= overtones; n += hollow ? 2 : 1) {
      const share = ((hollow ? 4 : 2) / Math.PI / n) * Math.cos((n / (overtones + 1)) * (Math.PI / 2));
      for (let i = 0; i < SIZE; i += 1) wave[i] += SINE[(n * i) & (SIZE - 1)] * share;
    }
    tables.set(key, wave);
  }
  return tables.get(key);
}

/** White noise, always the same. */
const NOISE = (() => {
  const next = random(77);
  return Float32Array.from({ length: 1 << 17 }, () => next() * 2 - 1);
})();
const MASK = NOISE.length - 1;

/** Loudness of the two channels for a place between left (-1) and right (1). */
const sides = (pan) => {
  const angle = ((pan + 1) * Math.PI) / 4;
  return [Math.cos(angle) * Math.SQRT2, Math.sin(angle) * Math.SQRT2];
};

/** A filter that is low, band and high pass in one. Its frequency may move while it runs. */
export class Filter {
  constructor(frequency, q = 0.7) {
    this.k = 1 / q;
    this.s1 = 0;
    this.s2 = 0;
    this.tune(frequency);
  }

  tune(frequency) {
    const g = Math.tan((Math.PI * Math.min(frequency, RATE * 0.45)) / RATE);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }

  run(input) {
    const v3 = input - this.s2;
    this.band = this.a1 * this.s1 + this.a2 * v3;
    this.low = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.high = input - this.k * this.band - this.low;
    this.s1 = 2 * this.band - this.s1;
    this.s2 = 2 * this.low - this.s2;
  }
}

/**
 * One or more notes on a synthesizer: two waves for each note, and a filter that closes.
 * Basses, chords, plucked strings and pads are all made of this.
 *
 * low, open    the filter's frequency at rest and at the start of the note
 * fall         seconds the filter takes to close
 * detune       how far the waves are apart, in hundredths of a semitone. Each ear hears others, which makes it wide.
 */
export function tone(track, at, length, notes, patch) {
  const { level, low, open = low, fall = 0.12, q = 0.8, pan = 0, detune = 6, hollow = false } = patch;
  const { attack = 0.003, decay = 0.2, sustain = 0, release = 0.03 } = patch;
  const start = Math.round(at * RATE);
  const rings = length + release * 6;
  const lasts = sustain > 0 ? rings : Math.min(rings, attack + decay * 6);
  const end = Math.min(track.left.length, start + Math.round(lasts * RATE));
  const steps = Math.ceil((end - start) / STEP);
  if (steps < 1) return;

  // Up, down to what is sustained, and away once the note is let go.
  const loud = new Float32Array(steps + 1);
  for (let k = 0; k < steps; k += 1) {
    const t = (k * STEP) / RATE;
    const body = t < attack ? t / attack : sustain + (1 - sustain) * Math.exp((attack - t) / decay);
    loud[k] = body * Math.exp(-Math.max(0, t - length) / release) * level;
  }

  const block = new Float32Array(STEP);
  const closing = Math.exp(-STEP / (fall * RATE));
  const gains = sides(pan);
  [track.left, track.right].forEach((out, ear) => {
    const away = ear ? -detune : detune;
    const waves = [notes].flat().flatMap((note, i) =>
      [away, -0.8 * away].map((cents, k) => {
        const frequency = hertz(note + cents / 100);
        return { wave: table(frequency, hollow), stride: stride(frequency), phase: ((i * 0.37 + k * 0.5 + ear * 0.23) * CIRCLE) | 0 };
      }),
    );
    let bright = 1;
    let s1 = 0;
    let s2 = 0;
    for (let from = start, k = 0; from < end; from += STEP, k += 1) {
      const count = Math.min(STEP, end - from);
      block.fill(0);
      for (const voice of waves) {
        const { wave, stride: by } = voice;
        let { phase } = voice;
        for (let i = 0; i < count; i += 1) {
          block[i] += wave[phase >>> SHIFT];
          phase = (phase + by) | 0;
        }
        voice.phase = phase;
      }

      const g = Math.tan((Math.PI * Math.min(low + (open - low) * bright, 19000)) / RATE);
      const a1 = 1 / (1 + g * (g + 1 / q));
      const a2 = g * a1;
      const a3 = g * a2;
      bright *= closing;
      let loudness = loud[k] * gains[ear];
      const change = (loud[k + 1] * gains[ear] - loudness) / STEP;
      for (let i = 0; i < count; i += 1) {
        const v3 = block[i] - s2;
        const v1 = a1 * s1 + a2 * v3;
        const v2 = s2 + a2 * s1 + a3 * v3;
        s1 = 2 * v1 - s1;
        s2 = 2 * v2 - s2;
        out[from + i] += v2 * loudness;
        loudness += change;
      }
    }
  });
}

/** A bell: one sine wave shakes another one. */
export function bell(track, at, note, { level, pan = 0, decay = 0.5, ratio = 3.01, bite = 2.2 }) {
  const start = Math.round(at * RATE);
  const end = Math.min(track.left.length, start + Math.round(decay * 6 * RATE));
  const { left, right } = track;
  const [gainLeft, gainRight] = sides(pan);
  const by = stride(hertz(note));
  const shakenBy = stride(hertz(note) * ratio);
  const fade = Math.exp(-1 / (decay * RATE));
  const dull = Math.exp(-1 / (decay * 0.28 * RATE));
  let phase = 0;
  let shaken = 0;
  let loud = level;
  let bright = (bite * CIRCLE) / TAU;
  for (let i = start; i < end; i += 1) {
    const value = SINE[((phase + bright * SINE[shaken >>> SHIFT]) | 0) >>> SHIFT] * loud * Math.min(1, (i - start) / 60);
    left[i] += value * gainLeft;
    right[i] += value * gainRight;
    phase = (phase + by) | 0;
    shaken = (shaken + shakenBy) | 0;
    loud *= fade;
    bright *= dull;
  }
}

/** Air that rushes past: noise through a filter that travels from one frequency to another, loudest at `peak`. */
export function rush(track, at, length, { level, from, to, q = 1.6, pan = [0, 0], peak = 0.5, sharp = 2, seed = 0 }) {
  const start = Math.round(at * RATE);
  const count = Math.min(Math.round(length * RATE), track.left.length - start);
  [track.left, track.right].forEach((out, ear) => {
    const filter = new Filter(from, q);
    const offset = Math.round(seed) + ear * 40961;
    let loudness = 0;
    for (let first = 0; first < count; first += STEP) {
      const share = Math.min(1, (first + STEP) / (length * RATE));
      const place = pan[0] + (pan[1] - pan[0]) * share;
      const aim = (share < peak ? share / peak : (1 - share) / (1 - peak)) ** sharp * level * sides(place)[ear];
      const change = (aim - loudness) / STEP;
      filter.tune(from * (to / from) ** share);
      for (let i = first; i < Math.min(count, first + STEP); i += 1) {
        filter.run(NOISE[(i + offset) & MASK]);
        out[start + i] += filter.band * loudness;
        loudness += change;
      }
    }
  });
}

/** A sine wave that slides from one pitch to another: booms, drops and pops. */
export function slide(track, at, { level, from, to, fall, decay, pan = 0 }) {
  const start = Math.round(at * RATE);
  const end = Math.min(track.left.length, start + Math.round(decay * 6 * RATE));
  const [gainLeft, gainRight] = sides(pan);
  const quick = Math.exp(-1 / (fall * RATE));
  const fade = Math.exp(-1 / (decay * RATE));
  let away = stride(from) - stride(to);
  let phase = 0;
  let loud = level;
  for (let i = start; i < end; i += 1) {
    const value = SINE[phase >>> SHIFT] * loud * Math.min(1, (i - start) / 50);
    track.left[i] += value * gainLeft;
    track.right[i] += value * gainRight;
    phase = (phase + stride(to) + away) | 0;
    away *= quick;
    loud *= fade;
  }
}

/** A short sound that is worked out once and then used again and again. */
function record(seconds, player) {
  const [left, right] = [0, 1].map((ear) => {
    const play = player(ear);
    return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => play(i / RATE, i) * Math.min(1, (seconds - i / RATE) * 60));
  });
  return { left, right };
}

/** The drums, and the knock of everything that lands. */
export function drumKit() {
  const cymbal = (seconds, decay, seed) =>
    record(seconds, (ear) => {
      const filter = new Filter(7800, 0.9);
      return (t, i) => {
        filter.run(NOISE[(i + ear * 30011 + seed) & MASK]);
        return filter.high * Math.exp(-t / decay) * Math.min(1, t * 1500);
      };
    });
  return {
    kick: record(0.42, () => {
      const snap = new Filter(3000, 0.7);
      let phase = 0;
      return (t, i) => {
        phase += (TAU * (48 + 130 * Math.exp(-t / 0.024) + 420 * Math.exp(-t / 0.0035))) / RATE;
        snap.run(NOISE[i]);
        // Driven hard, so that small speakers have something of it as well.
        return Math.tanh(Math.sin(phase) * Math.exp(-t / 0.1) * 3) * 0.56 + snap.band * Math.exp(-t / 0.005) * 0.8;
      };
    }),
    clap: record(0.4, (ear) => {
      const body = new Filter(ear ? 1500 : 1650, 1.5);
      const top = new Filter(5200, 0.7);
      return (t, i) => {
        const input = NOISE[(i + ear * 30011 + 900) & MASK];
        body.run(input);
        top.run(input);
        // Many hands: a few bursts close together, then the room.
        const burst = [0, 0.011, 0.021].reduce((sum, start) => sum + (t >= start ? Math.exp((start - t) / 0.004) : 0), 0);
        const room = t > 0.028 ? Math.exp((0.028 - t) / 0.075) : 0;
        return (body.band * 1.5 + top.high * 0.22) * (burst * 0.7 + room) * Math.min(1, t * 4000);
      };
    }),
    hat: cymbal(0.12, 0.022, 0),
    open: cymbal(0.4, 0.085, 5000),
    crash: cymbal(2.2, 0.5, 21000),
    knock: record(0.18, () => {
      const wood = new Filter(860, 4);
      return (t, i) => {
        wood.run(NOISE[i + 3000] * Math.exp(-t / 0.003));
        return (wood.band * 3 + Math.sin(TAU * (150 * t - 160 * t * t)) * Math.exp(-t / 0.03) * 0.7) * Math.min(1, t * 3000);
      };
    }),
  };
}

/** Plays a recorded sound. */
export function hit(track, at, sound, level, pan = 0) {
  const start = Math.round(at * RATE);
  const gains = sides(pan);
  const count = Math.min(sound.left.length, track.left.length - start);
  ['left', 'right'].forEach((side, ear) => {
    const from = sound[side];
    const out = track[side];
    const gain = level * gains[ear];
    for (let i = 0; i < count; i += 1) out[start + i] += from[i] * gain;
  });
}
