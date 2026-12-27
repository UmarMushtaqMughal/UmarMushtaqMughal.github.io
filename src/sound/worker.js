import { playSection } from './score.js';

/** Writes the music in the background, one section after the other, and sends each one off as soon as it is done. */
let task = { order: [] };
let busy = false;

onmessage = async ({ data }) => {
  // A new order replaces the old one: the visitor may have jumped to another room.
  task = data;
  if (busy) return;
  busy = true;
  while (task.order.length) {
    const { plan, sections, order } = task;
    const index = order.shift();
    const { left, right } = playSection(sections[index], index);
    postMessage({ plan, index, left, right }, [left.buffer, right.buffer]);
    // A new order may have come in meanwhile, which does not know yet that this section is done.
    await new Promise((resolve) => setTimeout(resolve));
    if (task.plan === plan) task.order = task.order.filter((other) => other !== index);
  }
  busy = false;
};
