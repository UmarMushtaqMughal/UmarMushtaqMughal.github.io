import { clamp } from '../lib/math.js';
import { RATE } from '../lib/tempo.js';

/** Loud enough to be heard next to other videos, with a little room below the ceiling. */
const LEVEL = 0.9;
/** Seconds the music takes to fade when the visitor stops the film. */
const FADE = 0.4;
/** When picture and sound are further apart than this, in seconds, the sound jumps to the picture. */
const APART = 0.3;

/**
 * The music of the film, and the clock the film runs on.
 *
 * There is no recording. A worker writes the music section by section, while the film is already running.
 * Browsers allow sound only after a click: without one the film runs silently, and the music joins in later.
 */
export class Soundtrack {
  /** Without this the film is a silent one. Every current browser has it. */
  static possible = 'AudioContext' in window;

  constructor(onChange) {
    this.onChange = onChange;
    this.plan = 0;
    this.sections = [];
    this.sounds = [];
    this.seconds = 0;
    this.running = false;
    this.muted = false;
    this.clicked = false;
  }

  /** True while there is something to hear. */
  get audible() {
    return this.running && !this.muted && this.context?.state === 'running';
  }

  /** True while the browser holds back the sound because nobody has clicked yet. */
  get waiting() {
    return this.running && !this.muted && !this.clicked && this.context?.state === 'suspended';
  }

  /** Takes over a cutting plan and has the first two sections written, so that the film can start at once. */
  load(sections) {
    if (JSON.stringify(sections) === JSON.stringify(this.sections)) return;
    this.plan += 1;
    this.sections = sections;
    this.sounds = [];
    this.order(0, 2);
  }

  /** Has the sections written that are still missing between two others. */
  order(from, until) {
    if (!Soundtrack.possible) return;
    const order = [];
    for (let index = from; index < until; index += 1) if (!this.sounds[index]) order.push(index);
    this.worker ??= this.hire();
    this.worker.postMessage({ plan: this.plan, sections: this.sections, order });
  }

  hire() {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { plan, index, left, right } }) => {
      if (plan !== this.plan) return;
      const sound = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: RATE });
      sound.copyToChannel(left, 0);
      sound.copyToChannel(right, 1);
      this.sounds[index] = sound;
      this.line(index);
    };
    return worker;
  }

  /** Opens the way to the speakers. Most browsers only allow it during a click, and wait for one otherwise. */
  unlock({ clicked = false } = {}) {
    this.clicked ||= clicked;
    if (Soundtrack.possible) this.context ??= this.connect();
    this.wake();
  }

  connect() {
    // Like any video, the film can be heard even if a phone's ringer is switched off.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    // Without a wish for a sample rate: iPhones have played distorted sound when a page asked for another one than theirs.
    const context = new AudioContext({ latencyHint: 'playback' });
    this.volume = new GainNode(context, { gain: LEVEL });
    this.volume.connect(context.destination);
    context.onstatechange = () => {
      this.cue();
      this.onChange();
    };
    return context;
  }

  wake() {
    this.context?.resume().catch(() => {});
  }

  play(seconds) {
    clearTimeout(this.rest);
    this.seconds = seconds;
    this.running = true;
    this.wake();
    const now = this.sections.filter(({ start }) => start <= seconds + 1e-6).length - 1;
    this.order(now, this.sections.length);
    this.cue();
    this.onChange();
  }

  /** Stops with a short fade, or lets the last chord ring out. */
  stop({ ring = false } = {}) {
    if (!this.running) return;
    this.running = false;
    if (!ring) this.drop(FADE);
    this.rest = setTimeout(() => this.context?.suspend(), ring ? 3500 : FADE * 2000);
    this.onChange();
  }

  /** Turns the sound off and on again, or on for the first time. */
  toggle() {
    this.muted = this.audible;
    if (!this.muted) this.unlock();
    this.volume?.gain.setTargetAtTime(this.muted ? 0 : LEVEL, this.context.currentTime, 0.03);
    this.onChange();
  }

  /** While nobody looks at the page, nobody wants to hear it. */
  hide(hidden) {
    if (!this.running) return;
    if (hidden) this.context?.suspend();
    else this.wake();
  }

  /** Seconds between the moment a sound is played and the moment it is heard. */
  get latency() {
    return this.context.outputLatency || this.context.baseLatency || 0;
  }

  /** The second of the music that is heard right now. */
  get heard() {
    return this.context.currentTime - this.latency - this.deck.zero;
  }

  /** Lines up all the music from this second on. */
  cue() {
    if (!this.running || this.context?.state !== 'running') return;
    this.drop(0.04);
    const out = new GainNode(this.context);
    out.connect(this.volume);
    this.deck = { out, zero: this.context.currentTime - this.latency - this.seconds, sources: [] };
    this.sections.forEach((_, index) => this.line(index));
  }

  /** Lines up one section, or what is left of it. */
  line(index) {
    const { deck, context } = this;
    const sound = this.sounds[index];
    if (!deck || !this.running || !sound) return;
    const start = deck.zero + this.sections[index].start;
    const from = Math.max(start, context.currentTime + 0.02);
    if (from - start >= sound.duration) return;
    const source = new AudioBufferSourceNode(context, { buffer: sound });
    const entry = new GainNode(context);
    if (from > start) {
      // Whoever joins in late does so gently.
      entry.gain.setValueAtTime(0, from);
      entry.gain.linearRampToValueAtTime(1, from + 0.06);
    }
    source.connect(entry).connect(deck.out);
    source.start(from, from - start);
    deck.sources.push(source);
  }

  /** Fades out what is playing and throws away what is lined up. */
  drop(fade) {
    const { deck, context } = this;
    if (!deck) return;
    this.deck = null;
    deck.out.gain.setTargetAtTime(0, context.currentTime, fade / 4);
    deck.sources.forEach((source) => source.stop(context.currentTime + fade * 2));
  }

  /** Moves on by the seconds that have passed, in step with what is heard. */
  advance(passed) {
    this.seconds += passed;
    if (this.deck && this.context.state === 'running') {
      const ahead = this.seconds - this.heard;
      // A sound card has its own idea of a second. The picture follows it, slowly enough for nobody to see it.
      if (Math.abs(ahead) < APART) this.seconds -= clamp(ahead * 2.5, -0.3, 0.3) * passed;
      else this.cue();
    }
    return this.seconds;
  }
}
