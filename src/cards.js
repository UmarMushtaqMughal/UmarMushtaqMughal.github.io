import { easeIn, easeOut, ramp } from './lib/math.js';

/**
 * The ten directions a card can arrive from and leave to:
 * eight around the screen, one out of the depth, one past the viewer.
 */
export const DIRECTIONS = {
  n: [0, -1, 0],
  ne: [1, -1, 0],
  e: [1, 0, 0],
  se: [1, 1, 0],
  s: [0, 1, 0],
  sw: [-1, 1, 0],
  w: [-1, 0, 0],
  nw: [-1, -1, 0],
  far: [0, 0, -1],
  near: [0, 0, 1],
};

const PERSPECTIVE = 1300;
/** When a card moves, measured in beats around the start of its own beat. */
const ENTER = [-0.36, 0.12];
const LEAVE = [0.7, 1.04];

/** Where a card is when it has `away` (0..1) of its journey left. */
function journey(card, direction, away, side) {
  const [x, y, z] = DIRECTIONS[direction];
  const { left, top, width, height, screen } = card;
  const clear = 90;
  let dx = 0;
  let dy = 0;
  let dz = 0;
  let turnX = 0;
  let turnY = 0;
  let turnZ = 0;
  let opacity = 1;

  if (z === 0) {
    if (x < 0) dx = -(left + width + clear);
    if (x > 0) dx = screen.width - left + clear;
    if (y < 0) dy = -(top + height + clear);
    if (y > 0) dy = screen.height - top + clear;
    // The path bends around the scene instead of running in a straight line.
    const bend = away * 0.55 * side;
    [dx, dy] = [dx * Math.cos(bend) - dy * Math.sin(bend), dx * Math.sin(bend) + dy * Math.cos(bend)];
    dx *= away;
    dy *= away;
    dz = Math.sin(Math.PI * away) * 160;
    turnX = -y * 62 * away;
    turnY = x * 68 * away;
    turnZ = (x * y || -side * 0.5) * 26 * away;
  } else if (z < 0) {
    dx = (screen.focusX - (left + width / 2)) * away;
    dy = (screen.focusY - (top + height / 2)) * away;
    dz = -7600 * away;
    turnX = 40 * away;
    turnY = -75 * away * side;
    turnZ = 150 * away * side;
    opacity = ramp(1, 0.86, away);
  } else {
    dx = side * width * 0.5 * away;
    dy = -height * 0.35 * away;
    dz = PERSPECTIVE * 0.86 * easeIn(away, 1.4);
    turnX = -38 * away;
    turnY = side * 34 * away;
    turnZ = side * -12 * away;
    opacity = ramp(1, 0.55, away);
  }
  return {
    transform:
      `perspective(${PERSPECTIVE}px) translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, ${dz.toFixed(1)}px) ` +
      `rotateZ(${turnZ.toFixed(2)}deg) rotateY(${turnY.toFixed(2)}deg) rotateX(${turnX.toFixed(2)}deg)`,
    opacity,
  };
}

/** One element that flies in and out as the film plays. */
export class Card {
  constructor(element, room) {
    this.element = element;
    this.room = room;
    this.from = element.dataset.from;
    this.to = element.dataset.to;
    this.slot = element.dataset.slot;
    this.state = '';
    if (element.matches('.card, .title')) {
      for (const edge of ['top', 'right', 'bottom', 'left']) {
        const strip = document.createElement('i');
        strip.className = `edge edge--${edge}`;
        strip.setAttribute('aria-hidden', 'true');
        element.append(strip);
      }
    }
  }

  measure(screen) {
    this.left = 0;
    this.top = 0;
    for (let node = this.element; node && node.id !== 'film'; node = node.offsetParent) {
      this.left += node.offsetLeft;
      this.top += node.offsetTop;
    }
    this.width = this.element.offsetWidth;
    this.height = this.element.offsetHeight;
    this.screen = screen;
    this.side = this.slot === 'right' ? 1 : -1;
  }

  /** `cue` is the room's timing, `delay` staggers cards that share a beat. */
  schedule(cue, beat, delay = 0) {
    this.at = cue.beat(beat);
    this.enter = ENTER.map((part) => this.at + (part + delay) * cue.beatLength);
    this.leave = LEAVE.map((part) => this.at + (part + delay * 0.6) * cue.beatLength);
  }

  /** Titles arrive as the camera enters the room and make way for the first cards. */
  announce(entered, cue) {
    const first = cue.beat(0) + ENTER[0] * cue.beatLength;
    this.at = entered;
    this.enter = [entered - 0.06, entered + 0.34];
    this.leave = [first - 0.04, first + 0.36];
  }

  update(time) {
    const { style } = this.element;
    const arriving = this.from ? 1 - easeOut(ramp(this.enter[0], this.enter[1], time), 2.6) : 0;
    const leaving = this.to ? easeIn(ramp(this.leave[0], this.leave[1], time), 2) : 0;
    const gone = arriving >= 1 || leaving >= 1;
    const resting = arriving <= 0.0005 && leaving <= 0.0005;
    const state = gone ? 'gone' : resting ? 'rest' : 'move';

    if (state === 'move') {
      const { transform, opacity } =
        leaving > 0
          ? journey(this, this.to, leaving, -this.side)
          : journey(this, this.from, arriving, this.side);
      style.transform = transform;
      style.opacity = opacity.toFixed(3);
    }
    if (state === this.state) return;
    this.state = state;
    this.element.dataset.state = state;
    if (state === 'rest') {
      style.transform = 'none';
      style.opacity = '1';
    } else if (state === 'gone') {
      style.transform = 'none';
      style.opacity = '0';
    }
  }
}
