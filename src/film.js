import { Color, LinearMipmapLinearFilter, NoColorSpace, TextureLoader } from 'three';
import bustMapUrl from './assets/bust.webp';
import bustReliefUrl from './assets/bust-relief.webp';
import { Card } from './cards.js';
import { clamp, damp, lerp, smooth } from './lib/math.js';
import { Montage } from './lib/montage.js';
import { BEAT, DOWNBEAT } from './lib/tempo.js';
import { Soundtrack } from './sound/soundtrack.js';
import { ROOMS } from './stage/rooms/index.js';
import { Stage } from './stage/stage.js';

const root = document.documentElement;
const COLORS = ['wall', 'light', 'deep', 'letter', 'ink', 'plate'];

/** Length of one beat, and how much scrolling one unit of film time takes, as a share of the screen height. */
const PACE = {
  wide: { beat: 1, scroll: 0.66 },
  side: { beat: 0.95, scroll: 0.94 },
  tall: { beat: 0.92, scroll: 0.68 },
};

/** The stretch of a beat in which the camera rests, because there is something to read. */
const REST = [0.06, 0.76];

/**
 * With music, the clock of a room starts from here. It is a whole number of rounds for everything that repeats in any room,
 * so all of it starts from the beginning, and the clock does not have to run below zero before that.
 */
const ROUNDS = 720 * BEAT;
const BAR = 4 * BEAT;

const wordsIn = (text) => text.trim().split(/\s+/).length;
const asClock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** Timing of one room: the way in, a number of beats with cards, the way out. */
class Cue {
  constructor({ start, lead, tail, beats, beatLength, frames }) {
    Object.assign(this, { start, lead, tail, beats, beatLength, frames });
    this.end = start + lead + beats * beatLength + tail;
  }

  in(share) {
    return this.start + this.lead * share;
  }

  beat(index) {
    return this.start + this.lead + index * this.beatLength;
  }

  out(share) {
    return this.end - this.tail * (1 - share);
  }

  /** The part of the screen that cards leave free during a beat. */
  frame(index) {
    return this.frames[clamp(index, 0, this.frames.length - 1)];
  }

  /**
   * Two camera keys per beat, so the camera rests while the cards of that beat are up.
   * `end` is 0 for the first and 1 for the second, `through` runs 0..1 over all beats.
   */
  holds(key) {
    return Array.from({ length: this.beats }, (_, beat) =>
      REST.map((share, end) =>
        key({
          time: this.beat(beat) + share * this.beatLength,
          frame: this.frame(beat),
          through: (beat + share) / this.beats,
          beat,
          end,
        }),
      ),
    ).flat();
  }
}

class Film {
  constructor(assets) {
    this.canvas = document.getElementById('stage');
    this.main = document.getElementById('film');
    this.track = document.getElementById('track');
    this.cut = document.getElementById('cut');
    this.plan = document.getElementById('plan');
    this.planToggle = document.getElementById('plan-toggle');
    this.frame = [document.querySelector('.bar'), this.plan, this.planToggle];
    this.themeColor = document.querySelector('meta[name="theme-color"]');
    this.playButton = document.getElementById('play');
    this.runningTime = document.getElementById('running-time');
    this.soundButton = document.getElementById('sound');
    this.soundtrack = new Soundtrack(() => this.showSound());
    if (!Soundtrack.possible) this.soundButton.remove();
    this.playing = false;
    this.playhead = 0;
    this.lag = 0;
    this.running = new AbortController();
    this.sections = ROOMS.map(({ id }) => document.getElementById(id));
    this.palettes = this.sections.map((section) => {
      const style = getComputedStyle(section);
      return Object.fromEntries(
        COLORS.map((name) => [name, new Color(style.getPropertyValue(`--${name}`).trim())]),
      );
    });
    this.cards = this.sections.map((section, i) => {
      const targets = i === 0 ? '.hero [data-to]' : '.card';
      return [...section.querySelectorAll(targets)].map((element) => new Card(element, i));
    });
    this.titles = this.sections.map((section, i) => {
      const element = section.querySelector('.title');
      return element && new Card(element, i);
    });
    // In the film a card is a headline and one line. Cards without such a line stay away.
    this.cards.flat().forEach((card) => {
      card.line = card.element.querySelector('.card__line');
      card.element.classList.toggle('is-told', Boolean(card.line));
    });
    this.stage = new Stage(this.canvas, this.palettes, { ...assets, palette: this.palettes });
    this.pointer = { x: 0, y: 0 };
    this.clock = 0;
    this.clocks = ROOMS.map(() => 0);
    this.slips = ROOMS.map(() => ({ whole: 0, rest: 0 }));
    this.slow = 0;
    this.ratio = 1;
    this.layout();
    this.time = this.target;
    this.listen();
  }

  /** Free area next to (or above) the given cards, as shares of the canvas. */
  frameBeside(cards, view) {
    const margin = view.width * 0.04;
    let left = margin;
    let right = view.width - margin;
    let top = view.mode === 'tall' ? 64 : 34;
    let bottom = view.safeHeight - (view.mode === 'tall' ? 0 : 34);
    cards.forEach((card) => {
      if (view.mode === 'tall') bottom = Math.min(bottom, card.top - 4);
      else if (card.side > 0) right = Math.min(right, card.left - 24);
      else left = Math.max(left, card.left + card.width + 24);
    });
    if (view.mode === 'tall') bottom = clamp(bottom, view.safeHeight * 0.4, view.safeHeight * 0.68);
    // Without a card on the right, the picture would run into the floorplan in the corner.
    if (view.mode === 'wide' && !cards.some((card) => card.side > 0)) bottom -= 76;
    return {
      width: (right - left) / view.width,
      height: (bottom - top) / view.height,
      x: (left + right) / view.width - 1,
      y: 1 - (top + bottom) / view.height,
    };
  }

  layout() {
    const mode = window.filmMode();
    root.dataset.mode = mode;
    // The camera makes room for the full cards, so it takes the same way with and without music.
    root.classList.remove('playing');
    const view = {
      mode,
      width: this.canvas.clientWidth,
      height: this.canvas.clientHeight,
      safeHeight: this.main.clientHeight,
    };
    this.view = view;
    const pace = PACE[mode];
    const screen = { width: view.width, height: view.safeHeight, focusX: view.width / 2, focusY: view.safeHeight / 2 };

    this.screen = screen;
    this.measure();

    let start = 0;
    this.groups = [];
    this.cues = ROOMS.map((definition, i) => {
      const cards = this.cards[i];
      const beatOf = (card, order) => (i === 0 ? 0 : mode === 'wide' ? Number(card.element.dataset.beat) : order);
      const beats = 1 + Math.max(...cards.map(beatOf));
      const groups = Array.from({ length: beats }, (_, beat) => cards.filter((card, n) => beatOf(card, n) === beat));
      const cue = new Cue({
        start,
        lead: definition.lead,
        tail: definition.tail,
        beats,
        beatLength: definition.beat ?? pace.beat,
        frames: groups.map((group) => this.frameBeside(group, view)),
      });
      groups.forEach((group, beat) => group.forEach((card, n) => card.schedule(cue, beat, n * 0.09)));
      this.groups.push(groups);
      start = cue.end;
      return cue;
    });

    this.length = start;
    this.unit = view.safeHeight * pace.scroll;
    this.stops = [
      0,
      ...this.cues.slice(1).flatMap((cue) =>
        Array.from({ length: cue.beats }, (_, beat) => cue.beat(beat) + 0.4 * cue.beatLength),
      ),
      this.length,
    ];
    this.track.style.height = `${Math.round(this.length * this.unit + view.safeHeight)}px`;
    this.setRatio();
    this.stage.layout(view, this.cues);
    this.titles.forEach((title, i) => title?.announce(this.stage.vias[i - 1].time, this.cues[i]));
    this.montage = new Montage(ROOMS.map((_, i) => this.scene(i)));
    this.playButton.title = `Plays the film with music, ${asClock(this.montage.length)}`;
    this.runningTime.textContent = asClock(this.montage.length) + (Soundtrack.possible ? ', with sound' : '');
    if (this.complete) this.soundtrack.load(this.montage.sections);
    this.dress();
    this.settled = false;
  }

  /** Where the cards are when they rest. */
  measure() {
    [...this.cards.flat(), ...this.titles].forEach((card) => card?.measure(this.screen));
  }

  /** Changes between the full cards and those of the film. */
  dress() {
    root.classList.toggle('playing', this.playing);
    this.measure();
  }

  /** What the cutting plan has to know about a room: when the camera comes and goes, and what there is to read. */
  scene(i) {
    const { vias } = this.stage;
    const title = this.titles[i] ?? this.cards[i][0];
    return {
      enter: vias[i - 1]?.time ?? 0,
      exit: vias[i]?.time ?? this.length,
      title: { from: title.enter[1], to: title.leave[0] },
      cards: this.groups[i].map((group, beat) => {
        const told = group.filter((card) => card.line);
        if (!told.length) return { from: this.cues[i].beat(beat) + REST[0] * this.cues[i].beatLength, words: 0 };
        return {
          from: Math.max(...told.map((card) => card.enter[1])),
          to: Math.min(...told.map((card) => card.leave[0])),
          words: told.reduce((sum, { element, line }) => sum + wordsIn(element.querySelector('h3').textContent) + wordsIn(line.textContent), 0),
          side: told[0].side,
        };
      }),
      hits: ROOMS[i].hits?.(this.cues[i]),
      bars: ROOMS[i].bars,
    };
  }

  /** Render at the screen's own resolution within reason, and lower if the machine cannot keep up. */
  setRatio() {
    const limit = this.view.mode === 'wide' ? 1.5 : 1.75;
    this.stage.renderer.setPixelRatio(Math.min(window.devicePixelRatio, limit) * this.ratio);
  }

  /** Where the film wants to be: at the scroll position, or at the playhead while it plays by itself. */
  get target() {
    return this.playing ? this.playhead : clamp(window.scrollY / this.unit, 0, this.length);
  }

  /** Everything the film listens to, until it stops. */
  on(target, type, listener) {
    target.addEventListener(type, listener, { signal: this.running.signal });
  }

  listen() {
    this.on(window, 'pointermove', (event) => {
      if (event.pointerType !== 'mouse') return;
      this.pointer.x = (event.clientX / innerWidth) * 2 - 1;
      this.pointer.y = (event.clientY / innerHeight) * 2 - 1;
    });

    // Phones resize the window whenever the address bar slides away. Only a real change counts.
    let width = innerWidth;
    let height = innerHeight;
    this.on(window, 'resize', () => {
      const barOnly = innerWidth === width && Math.abs(innerHeight - height) < 140 && matchMedia('(pointer: coarse)').matches;
      if (barOnly) return;
      this.openPlan(false);
      width = innerWidth;
      height = innerHeight;
      const place = this.time / this.length;
      this.glide = null;
      this.layout();
      this.seek(place * this.length);
    });

    this.on(document, 'click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      const index = link ? this.find(link.hash) : -1;
      if (index < 0) return;
      event.preventDefault();
      this.openPlan(false);
      // Whoever has watched the film to its end wants to watch it again, not to scroll.
      const again = this.ended && index === 0;
      this.jump(index).then(() => again && this.playByItself(true));
    });
    this.on(window, 'hashchange', () => {
      const index = this.find(location.hash);
      if (index >= 0) this.jump(index);
    });

    // On phones the floorplan is a menu behind a button.
    this.on(this.planToggle, 'click', () => this.openPlan(!this.plan.classList.contains('is-open')));
    this.on(document, 'pointerdown', (event) => {
      if (!event.target.closest('#plan, #plan-toggle')) this.openPlan(false);
    });
    this.on(document, 'keydown', (event) => {
      if (event.key !== 'Escape' || !this.plan.classList.contains('is-open')) return;
      this.openPlan(false);
      this.planToggle.focus();
    });

    // The film can play by itself. Whoever scrolls, taps or presses a key takes over again.
    this.on(document, 'click', (event) => {
      if (event.target.closest('[data-play]')) this.playByItself(!this.playing);
    });
    this.on(this.soundButton, 'click', (event) => {
      this.soundtrack.toggle();
      // After a click with the mouse, the space bar should pause the film, not press this button again.
      if (event.detail > 0) this.soundButton.blur();
    });
    this.on(document, 'visibilitychange', () => {
      this.soundtrack.hide(document.hidden);
      this.last = undefined;
    });
    ['wheel', 'touchmove'].forEach((type) => this.on(window, type, () => this.takeOver()));
    ['touchstart', 'pointerdown'].forEach((type) => {
      this.on(window, type, (event) => {
        this.glide = null;
        // A film that is silent only because nobody has clicked yet does not stop at the first click: it gets its sound.
        if (this.soundtrack.waiting) return;
        if (!event.target.closest?.('[data-play], #sound, .plan, .plan-toggle')) this.takeOver();
      });
    });
    this.on(document, 'click', (event) => {
      if (this.soundtrack.waiting && !event.target.closest('a, button')) this.soundtrack.unlock({ clicked: true });
    });

    this.on(document, 'keydown', (event) => {
      const space = event.key === ' ';
      if (space && event.target.closest('button')) return;
      // During the film the space bar is for pause, and for going on after it.
      if (space && (this.playing || this.paused)) {
        event.preventDefault();
        this.paused = this.playing;
        this.playByItself(!this.playing);
        return;
      }
      // Otherwise it goes from card to card, like the page keys and presenter remotes.
      const direction = { PageDown: 1, PageUp: -1, ' ': event.shiftKey ? -1 : 1 }[event.key];
      if (direction) {
        event.preventDefault();
        const { glide } = this;
        this.takeOver();
        this.glide = glide;
        this.turn(direction);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        this.takeOver();
      }
    });

    // Keyboard and screen reader users can reach cards that are off screen: bring the film to them.
    this.on(this.main, 'focusin', (event) => {
      const card = this.cards.flat().find((candidate) => candidate.element.contains(event.target));
      if (card && card.state !== 'rest') this.seek(card.at + 0.3);
    });
  }

  /** The room an address like #npu points at, or -1. */
  find(hash) {
    return this.sections.findIndex((section) => section.id === hash.slice(1));
  }

  openPlan(open) {
    this.plan.classList.toggle('is-open', open);
    this.planToggle.setAttribute('aria-expanded', String(open));
  }

  seek(time) {
    this.glide = null;
    this.playhead = time;
    this.lag = 0;
    if (this.playing) this.soundtrack.play(this.montage.seconds(time));
    this.scrollTo(time);
    this.time = this.target;
  }

  scrollTo(time) {
    window.scrollTo({ top: time * this.unit, behavior: 'instant' });
    this.placed = window.scrollY;
  }

  /** The visitor scrolls, taps or presses a key: from here on he sets the pace. */
  takeOver() {
    this.glide = null;
    this.paused = false;
    this.playByItself(false);
  }

  /** Starts or stops the film playing by itself. At the end it starts over. */
  async playByItself(playing) {
    if (playing) this.soundtrack.unlock();
    if (playing && this.target > this.length - 0.3) await this.jump(0);
    if (playing === this.playing) return;
    this.playing = playing;
    this.glide = null;
    this.dress();
    this.playButton.classList.toggle('is-playing', playing);
    this.playButton.querySelector('span').textContent = playing ? 'Pause' : 'Play';
    if (!playing) {
      this.soundtrack.stop({ ring: this.ended });
      this.awake?.then((lock) => lock?.release());
      this.awake = null;
      return;
    }
    this.ended = false;
    // Phones switch their screen off when nobody touches it. Not during the film.
    this.awake = navigator.wakeLock?.request('screen').catch(() => null);
    this.openPlan(false);
    this.placed = window.scrollY;
    this.playhead = clamp(window.scrollY / this.unit, 0, this.length);
    this.lag = this.time - this.playhead;
    this.soundtrack.load(this.montage.sections);
    this.soundtrack.play(this.montage.seconds(this.playhead));
    // The room on screen must not jump. It slips onto the nearest bar and stays there.
    this.slips.forEach((slip, i) => {
      const off = i === this.room ? this.clocks[i] - this.clockOf(i) : 0;
      slip.whole = Math.round(off / BAR) * BAR;
      slip.rest = off - slip.whole;
    });
  }

  playAlong(passed) {
    // Someone moved the page in another way, with the scroll bar for example.
    if (Math.abs(window.scrollY - this.placed) > 4) {
      this.playByItself(false);
      return;
    }
    const seconds = this.soundtrack.advance(passed);
    this.playhead = this.montage.film(seconds);
    this.scrollTo(this.playhead);
    if (seconds < this.montage.length) return;
    this.ended = true;
    this.playByItself(false);
  }

  /** What the clock of a room should show at this second of the music. */
  clockOf(i) {
    return ROUNDS + this.soundtrack.seconds - this.montage.sections[i].start - (DOWNBEAT[ROOMS[i].id] ?? 0) * BEAT;
  }

  /** Every room has its own clock. With music it follows the beat, so whatever repeats in the room repeats on the beat. */
  moveClocks(dt) {
    this.clock += dt;
    this.slips.forEach((slip, i) => {
      if (!this.playing) {
        this.clocks[i] += dt;
        return;
      }
      if (Math.abs(i - this.room) > 1) slip.whole = 0;
      // Slow enough for the clock never to run backwards.
      slip.rest = damp(slip.rest, 0, 0.9, dt);
      this.clocks[i] = this.clockOf(i) + slip.whole + slip.rest;
    });
  }

  /** The button for the sound says what a click on it will do, and calls for one if the browser waits for it. */
  showSound() {
    const { audible, muted, running } = this.soundtrack;
    this.soundButton.classList.toggle('is-muted', !audible);
    this.soundButton.classList.remove('is-asking');
    this.soundButton.querySelector('span').textContent = audible ? 'Mute' : 'Unmute';
    clearTimeout(this.asking);
    if (audible || muted || !running) return;
    this.asking = setTimeout(() => this.soundButton.classList.add('is-asking'), 600);
  }

  /** Plays on to the next stop, or back to the previous one. */
  turn(direction) {
    const start = this.glide?.to ?? this.target;
    const stops = direction > 0 ? this.stops : [...this.stops].reverse();
    const to = stops.find((stop) => (stop - start) * direction > 0.05);
    if (to === undefined) return;
    const from = this.target;
    this.glide = { from, to, begin: this.clock, end: this.clock + 0.6 + 0.5 * Math.abs(to - from) };
  }

  /** The scroll position belongs to the visitor, except while the film plays to a stop. */
  playOn() {
    const { from, to, begin, end } = this.glide;
    const time = lerp(from, to, smooth(begin, end, this.clock));
    this.scrollTo(time);
    if (this.clock >= end) this.glide = null;
  }

  /** Cut to a room: a square of its colour opens over the picture, then clears. */
  async jump(index) {
    const cue = this.cues[index];
    this.cut.style.background = `#${this.palettes[index].wall.getHexString()}`;
    this.cut.hidden = false;
    await this.cut.animate([{ clipPath: 'inset(50%)' }, { clipPath: 'inset(0)' }], {
      duration: 300,
      easing: 'cubic-bezier(0.7, 0, 0.2, 1)',
      fill: 'forwards',
    }).finished;
    this.stage.build(index);
    this.settled = false;
    // The film goes on with the first beat of a room. Whoever scrolls sees its first card right away.
    if (this.playing) this.seek(this.montage.film(this.montage.sections[index].start));
    else this.seek(index === 0 ? 0 : cue.beat(0) + 0.28 * cue.beatLength);
    history.replaceState(null, '', index === 0 ? location.pathname : `#${this.sections[index].id}`);
    await new Promise((resolve) => setTimeout(resolve, 90));
    const clear = this.cut.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, fill: 'forwards' });
    await clear.finished;
    this.cut.getAnimations().forEach((animation) => animation.cancel());
    this.cut.hidden = true;
  }

  enterRoom(index) {
    const wall = `#${this.palettes[index].wall.getHexString()}`;
    // The portrait asks more of a computer than any other room. What it could not do there, it may well do here.
    if (this.room === 0 && this.ratio < 1) {
      this.ratio = 1;
      this.frames = 0;
      this.slow = 0;
      this.setRatio();
    }
    this.room = index;
    // Only what stands outside the rooms takes on their colours. Restyling the whole page would cost a frame.
    this.frame.forEach((element) => {
      element.dataset.room = ROOMS[index].id;
    });
    root.style.backgroundColor = wall;
    this.themeColor.content = wall;
    document.querySelectorAll('.plan a').forEach((link, i) => {
      link.classList.toggle('is-done', i < index);
      if (i === index) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  }

  tick(now) {
    const elapsed = now - (this.last ?? now);
    this.last = now;
    // Movements stay calm when a frame is late. The music does not wait, so the film has to keep up with it.
    this.step(Math.min(elapsed / 1000, 0.05), Math.min(elapsed / 1000, 0.5));
    this.watch(elapsed);
  }

  step(dt, passed = dt) {
    if (this.playing) this.playAlong(passed);
    else if (this.glide) this.playOn();
    this.moveClocks(dt);
    const { target } = this;
    if (this.playing) {
      // What the picture is behind at the start it makes up for. After that it keeps exact time.
      this.lag = damp(this.lag, 0, 7.5, dt);
      this.time = target + this.lag;
    } else {
      this.time = Math.abs(target - this.time) < 0.0004 ? target : damp(this.time, target, 7.5, dt);
    }
    const room = this.stage.render({
      time: this.time,
      clock: this.clock,
      clocks: this.clocks,
      onBeat: this.playing,
      dt,
      pointer: this.pointer,
    });
    if (room !== this.room) {
      this.enterRoom(room);
      this.settled = false;
    }
    // Only the neighbourhood moves, except right after a change of rooms: a fast scroll can skip several.
    this.cards.forEach((cards, i) => {
      if (Math.abs(i - room) > 1 && this.settled) return;
      cards.forEach((card) => card.update(this.time));
      this.titles[i]?.update(this.time);
    });
    this.settled = true;
  }

  /** Lower the resolution when frames keep arriving late. */
  watch(elapsed) {
    if (elapsed <= 0 || elapsed > 200) return;
    this.slow = this.slow * 0.95 + elapsed * 0.05;
    this.frames = (this.frames ?? 0) + 1;
    if (this.frames < 90 || this.slow < 20 || this.ratio <= 0.6) return;
    this.ratio *= 0.85;
    this.frames = 0;
    this.setRatio();
  }

  async play() {
    await this.stage.warm(0);
    this.stage.build(1);
    root.classList.add('ready');
    this.stage.renderer.setAnimationLoop((now) => this.tick(now));
    // The other rooms are built in the pauses between frames, long before anyone scrolls there.
    for (let i = 1; i < ROOMS.length; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      await this.stage.warm(i);
    }
    this.complete = true;
    this.soundtrack.load(this.montage.sections);
  }

  /** Ends the film and hands the page back as plain, readable text. */
  stop() {
    this.stage.renderer.setAnimationLoop(null);
    this.playByItself(false);
    this.running.abort();
    this.openPlan(false);
    this.cut.hidden = true;
    this.frame.forEach((element) => delete element.dataset.room);
    [...this.cards.flat(), ...this.titles].forEach((card) => card?.element.removeAttribute('style'));
    root.removeAttribute('style');
  }
}

/** `bustOnItsWay` is the download of the bust's geometry, which starts before this file has arrived. */
async function loadAssets(bustOnItsWay) {
  const loader = new TextureLoader();
  const [bust, bustMap, bustRelief] = await Promise.all([
    bustOnItsWay,
    loader.loadAsync(bustMapUrl),
    loader.loadAsync(bustReliefUrl),
    document.fonts.ready,
  ]);
  [bustMap, bustRelief].forEach((texture) => {
    texture.colorSpace = NoColorSpace;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.anisotropy = 4;
  });
  return { bust, bustMap, bustRelief };
}

export async function startFilm({ bust, onFailure }) {
  history.scrollRestoration = 'manual';
  const film = new Film(await loadAssets(bust));
  film.canvas.addEventListener('webglcontextlost', () => {
    film.stop();
    onFailure();
  });
  const opening = film.find(location.hash);
  if (opening > 0) film.seek(film.cues[opening].beat(0) + 0.28);
  const asked = new URLSearchParams(location.search);
  if (asked.has('debug')) window.film = film;
  const complete = film.play();
  // An address with ?play starts the film right away, for a screen at a stand or a link in a message.
  if (asked.has('play')) setTimeout(() => film.playByItself(true), 3200);
  await complete;
}
