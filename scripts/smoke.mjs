/**
 * Plays the built site in Chrome, without a graphics card, the way the CI machine has to:
 * every room on a desktop and on a phone, then the text version and the fallbacks.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const ROOMS = ['start', 'education', 'skills', 'riscv', 'npu', 'cache', 'fifo', 'crypto', 'acm', 'contact'];
const DESKTOP = { viewport: { width: 1280, height: 720 } };
const PHONE = { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true };

const server = await preview({ preview: { port: 4180, strictPort: true }, logLevel: 'error' });
const site = 'http://localhost:4180/';
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

/** Opens a page and collects everything that goes wrong on it. */
async function open(path, options = {}, prepare) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  if (prepare) await page.addInitScript(prepare);
  await page.goto(site + path);
  await page.evaluate(() => document.fonts.ready);
  return { page, problems, close: () => context.close() };
}

/** Moves the film to a beat and reports what the visitor sees there. */
function visit([room, beat]) {
  const { film } = window;
  const cue = film.cues[room];
  film.seek(cue.beat(beat) + 0.45 * cue.beatLength);
  for (let i = 0; i < 4; i += 1) film.step(1 / 30);

  const { width, height } = film.canvas;
  const gl = film.stage.renderer.getContext();
  const pixel = new Uint8Array(4);
  const colors = new Set();
  for (let i = 0; i < 400; i += 1) {
    const [x, y] = [((i % 20) + 0.5) / 20, (Math.floor(i / 20) + 0.5) / 20];
    gl.readPixels(Math.floor(x * width), Math.floor(y * height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    colors.add(pixel.join());
  }
  const cards = film.cards.flat().filter((card) => card.state === 'rest');
  return {
    room: film.room,
    colors: colors.size,
    cards: cards.map(({ element }) => {
      const box = element.getBoundingClientRect();
      const inside = box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
      return { title: element.querySelector('h3')?.textContent ?? 'Hero', inside };
    }),
  };
}

async function playFilm(name, options) {
  const { page, problems, close } = await open('?film&debug', options);
  await page.waitForFunction(() => window.film?.complete, null, { timeout: 180_000 });
  await page.evaluate(() => window.film.stage.renderer.setAnimationLoop(null));
  const beats = await page.evaluate(() => window.film.cues.map((cue) => cue.beats));
  const shown = new Set();
  for (const [room, count] of beats.entries()) {
    for (let beat = 0; beat < count; beat += 1) {
      const view = await page.evaluate(visit, [room, beat]);
      const place = `${name}, ${ROOMS[room]}, beat ${beat}`;
      assert.equal(view.room, room, `${place}: the film is in room ${view.room}`);
      assert.ok(view.colors > 12, `${place}: the picture is empty (${view.colors} colours)`);
      assert.ok(view.cards.length > 0, `${place}: no card is up`);
      view.cards.forEach(({ title, inside }) => {
        assert.ok(inside, `${place}: "${title}" is cut off by the edge of the screen`);
        shown.add(title);
      });
    }
  }
  const titles = await page.evaluate(() => [...document.querySelectorAll('.card h3')].map((h) => h.textContent));
  titles.forEach((title) => assert.ok(shown.has(title), `${name}: "${title}" never appears`));
  assert.deepEqual(problems, []);
  await close();
  console.log(`ok  film, ${name}: ${beats.length} rooms, ${titles.length} cards`);
}

/** Moves the playing film to a moment of its music and reports the cards that are up. */
function hear([room, beat]) {
  const { film } = window;
  film.soundtrack.play(film.montage.sections[room].start + (beat * 60) / 126);
  for (let i = 0; i < 4; i += 1) film.step(1 / 30);
  return film.cards
    .flat()
    .filter((card) => card.state === 'rest' && card.element.checkVisibility())
    .map(({ element }) => {
      const box = element.getBoundingClientRect();
      return {
        title: element.querySelector('h3').textContent,
        line: element.querySelector('.card__line')?.checkVisibility(),
        inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      };
    });
}

/** The film with music: every card that it shows is up on its beat, and all the music gets written. */
async function playMusic(name, options) {
  const { page, problems, close } = await open('?film&debug', options);
  await page.waitForFunction(() => window.film?.complete, null, { timeout: 180_000 });
  await page.evaluate(() => window.film.stage.renderer.setAnimationLoop(null));
  await page.click('#play');
  const length = await page.evaluate(() => window.film.montage.length);
  assert.ok(length > 60 && length < 95, `${name}: the film takes ${length} seconds`);
  const landings = await page.evaluate(() => window.film.montage.sections.map((section) => section.landings));
  let count = 0;
  for (const [room, beats] of landings.entries()) {
    for (const [beat] of beats) {
      const place = `${name}, ${ROOMS[room]}, beat ${beat}`;
      const cards = await page.evaluate(hear, [room, beat + 1]);
      assert.ok(cards.length > 0, `${place}: no card is up`);
      cards.forEach(({ title, line, inside }) => {
        assert.ok(line, `${place}: "${title}" has no line for the film`);
        assert.ok(inside, `${place}: "${title}" is cut off by the edge of the screen`);
      });
      count += cards.length;
    }
  }
  await page.evaluate(() => window.film.soundtrack.play(0));
  await page.waitForFunction((all) => window.film.soundtrack.sounds.filter(Boolean).length === all, ROOMS.length, { timeout: 120_000 });
  assert.deepEqual(problems, []);
  await close();
  console.log(`ok  film with music, ${name}: ${Math.round(length)} seconds, ${count} cards`);
}

/** Lets the film play by itself, then takes over with the mouse wheel. */
async function playByItself() {
  const { page, problems, close } = await open('?film&debug', DESKTOP);
  await page.waitForFunction(() => window.film?.complete, null, { timeout: 180_000 });
  const moment = () => page.evaluate(() => ({ playing: window.film.playing, time: window.film.playhead }));
  await page.click('#play');
  await page.waitForFunction(() => window.film.playhead > 0.2, null, { timeout: 60_000 });
  assert.equal((await moment()).playing, true, 'the film should be playing');
  await page.mouse.wheel(0, 40);
  await page.waitForFunction(() => !window.film.playing, null, { timeout: 30_000 });
  const { time } = await moment();
  await page.waitForTimeout(500);
  assert.equal((await moment()).time, time, 'the film should stand still after the visitor scrolled');
  assert.deepEqual(problems, []);
  await close();
  console.log('ok  film, playing by itself');
}

/** Where a browser cannot make sound, the film runs silently and does not offer any. */
async function playSilently() {
  const { page, problems, close } = await open('?film&debug', PHONE, () => delete window.AudioContext);
  await page.waitForFunction(() => window.film?.complete, null, { timeout: 180_000 });
  await page.click('.hero__cue button');
  await page.waitForFunction(() => window.film.playhead > 0.2, null, { timeout: 60_000 });
  assert.equal(await page.locator('#sound').count(), 0, 'there is a button for sound that does not exist');
  assert.deepEqual(problems, []);
  await close();
  console.log('ok  film, silent where there is no sound');
}

async function readText(name, path, options, prepare) {
  const { page, problems, close } = await open(path, options, prepare);
  const report = await page.evaluate((rooms) => {
    const visible = (element) => element.checkVisibility() && element.getBoundingClientRect().height > 0;
    return {
      film: document.documentElement.classList.contains('film'),
      hidden: [
        ...rooms.filter((id) => !visible(document.getElementById(id))),
        ...[...document.querySelectorAll('.card, h1, h2')].filter((e) => !visible(e)).map((e) => e.textContent),
      ],
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  }, ROOMS);
  assert.equal(report.film, false, `${name}: the film should not run here`);
  assert.deepEqual(report.hidden, [], `${name}: content is missing`);
  assert.ok(report.overflow <= 0, `${name}: the page scrolls sideways by ${report.overflow} px`);
  assert.deepEqual(problems, []);
  await close();
  console.log(`ok  text version, ${name}`);
}

try {
  await playFilm('desktop', DESKTOP);
  await playFilm('phone', PHONE);
  await playMusic('desktop', DESKTOP);
  await playMusic('phone', PHONE);
  await playByItself();
  await playSilently();
  await readText('desktop', '?text', DESKTOP);
  await readText('narrow phone', '?text', { ...PHONE, viewport: { width: 320, height: 568 } });
  await readText('reduced motion', '', { ...DESKTOP, reducedMotion: 'reduce' });
  await readText('no graphics card', '', DESKTOP);
  await readText('no WebGL', '?film', DESKTOP, () => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
} finally {
  await browser.close();
  await server.close();
}
