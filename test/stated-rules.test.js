// @ts-nocheck -- existing strict-lint exception, tracked in #99
/**
 * Checks each generated puzzle against the rules its explanation states, without the solver the generator
 * uses: every option is tried in the missing cell, and only the marked answer may keep every rule. Each check
 * is written from the rule's sentence, so a mistake shared by the generator and the solver shows up here.
 * It doesn't look for other rules, ones the app never states, that would point to a different option.
 */
import { describe, expect, it } from 'vitest';
import { FAMILIES } from '../src/lib/engine/families/index.js';
import { EASIEST, HARDEST, generatePuzzle } from '../src/lib/engine/generate.js';
import { RULES } from '../src/lib/engine/rules.js';

const ROWS = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];
const COLUMNS = [[0, 3, 6], [1, 4, 7], [2, 5, 8]];
// Diagonals wrap around the edges of the grid.
const FALLING = [[0, 4, 8], [1, 5, 6], [2, 3, 7]];
const RISING = [[2, 4, 6], [0, 5, 7], [1, 3, 8]];
const DIRECTIONS = { rows: ROWS, cols: COLUMNS, down: FALLING, up: RISING };

const isSame = (values) => values.every((v) => v === values[0]);
const eachLine = (lines, grid, test) => lines.every((line) => test(...line.map((i) => grid[i])));
const has = (picture, slot) => Math.floor(picture / 2 ** slot) % 2 === 1;
const slotsOf = (attr) => Array.from({ length: attr.size }, (_, slot) => slot);

const alongDiagonals = (diagonals) => (grid) =>
  eachLine(diagonals, grid, (...v) => isSame(v)) &&
  [...ROWS, ...COLUMNS].every((line) => new Set([...line.map((i) => grid[i]), grid[0], grid[1], grid[2]]).size === 3);

/** Turning past the last direction comes back to the first; amounts don't wrap. */
const isStep = (attr, from, to, step) =>
  attr.kind === 'cyclic' ? (((to - from - step) % attr.size) + attr.size) % attr.size === 0 : to - from === step;
const steps = (grid, attr, { s, t }) =>
  eachLine(ROWS, grid, (a, b, c) => isStep(attr, a, b, s) && isStep(attr, b, c, s)) &&
  eachLine(COLUMNS, grid, (a, b, c) => isStep(attr, a, b, t) && isStep(attr, b, c, t));

const amounts = (third) => (grid, attr, { dir }) => eachLine(DIRECTIONS[dir], grid, (a, b, c) => c === third(a, b));

/** The third picture has a slot exactly when `keeps` says so from the first two. */
const thirdPicture = (keeps) => (grid, attr, { dir }) =>
  eachLine(DIRECTIONS[dir], grid, (a, b, c) => slotsOf(attr).every((slot) => has(c, slot) === keeps(has(a, slot), has(b, slot))));

/** Every slot seen in the first line shows up `times` times in every line, and no others do. */
const shared = (times) => (grid, attr, { dir }) => {
  const lines = DIRECTIONS[dir];
  return slotsOf(attr).every((slot) => {
    const used = lines[0].some((i) => has(grid[i], slot));
    return lines.every((line) => line.filter((i) => has(grid[i], slot)).length === (used ? times : 0));
  });
};

/** Along each line, the slot is filled in all three pictures or in none. */
const uniform = (grid, slot, lines) => eachLine(lines, grid, (...v) => isSame(v.map((picture) => has(picture, slot))));

const CHECKS = {
  constant: (grid) => isSame(grid),
  rows: (grid) => eachLine(ROWS, grid, (...v) => isSame(v)),
  cols: (grid) => eachLine(COLUMNS, grid, (...v) => isSame(v)),
  latinDown: alongDiagonals(FALLING),
  latinUp: alongDiagonals(RISING),
  progression: steps,
  progressionWide: steps,
  sum: amounts((a, b) => a + b),
  difference: amounts((a, b) => a - b),
  xor: thirdPicture((a, b) => a !== b),
  or: thirdPicture((a, b) => a || b),
  and: thirdPicture((a, b) => a && b),
  minus: thirdPicture((a, b) => a && !b),
  rminus: thirdPicture((a, b) => b && !a),
  partition: shared(1),
  complement: shared(2),
  move(grid, attr, { rightName, downName }) {
    const move = (name) => attr.geometry.transforms.find((t) => t.name === name).apply;
    const right = move(rightName);
    const down = move(downName);
    return (
      eachLine(ROWS, grid, (a, b, c) => b === right(a) && c === right(b)) &&
      eachLine(COLUMNS, grid, (a, b, c) => b === down(a) && c === down(b))
    );
  },
  ownLines: (grid, attr) => slotsOf(attr).every((slot) => Object.values(DIRECTIONS).some((lines) => uniform(grid, slot, lines))),
  overlay: (grid, attr) => slotsOf(attr).every((slot) => [ROWS, COLUMNS].some((lines) => uniform(grid, slot, lines))),
};

const PUZZLES = Array.from({ length: 400 }, (_, i) =>
  generatePuzzle(`stated/${i}`, EASIEST + ((HARDEST - EASIEST) * (i % 20)) / 19),
);

/** Which of the six options keep every stated rule, and leave every other attribute unchanged. */
const fitting = (puzzle) => {
  const { attrs } = FAMILIES.find((f) => f.id === puzzle.family);
  return puzzle.options.flatMap((option, k) => {
    const cells = [...puzzle.cells.slice(0, 8), option];
    const fits = attrs.every((attr) => {
      const stated = puzzle.rules.find((r) => r.attr === attr.name) ?? { rule: 'constant' };
      return CHECKS[stated.rule](cells.map((cell) => cell[attr.name]), attr, stated.params);
    });
    return fits ? [k] : [];
  });
};

describe('stated rules', () => {
  it('leave exactly one option, the marked answer', () => {
    for (const puzzle of PUZZLES) expect(fitting(puzzle), puzzle.seed).toEqual([puzzle.answer]);
  });

  it('are all covered by these puzzles', () => {
    const used = new Set(PUZZLES.flatMap((p) => p.rules.map((r) => r.rule)));
    expect(RULES.map((r) => r.id).filter((id) => id !== 'constant' && !used.has(id))).toEqual([]);
  });
});
