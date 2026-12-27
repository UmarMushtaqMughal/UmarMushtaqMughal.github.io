import { start } from './start.js';
import { education } from './education.js';
import { skills } from './skills.js';
import { riscv } from './riscv.js';
import { npu } from './npu.js';
import { cache } from './cache.js';
import { fifo } from './fifo.js';
import { crypto } from './crypto.js';
import { acm } from './acm.js';
import { contact } from './contact.js';

/** The rooms in film order. Each one matches a section with the same id in index.html. */
export const ROOMS = [start, education, skills, riscv, npu, cache, fifo, crypto, acm, contact];
