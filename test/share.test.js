import { afterEach, expect, it, vi } from 'vitest';
import { generateTest } from '../src/lib/engine/generate.js';
import { share, shareText } from '../src/lib/share.js';

const LINK = 'https://iq.ihtfy.com/#/test/abc/8';
/** @param {number[]} missed Puzzles missed, counted from 1 */
const text = (...missed) => shareText(Array.from({ length: 35 }, (_, i) => !missed.includes(i + 1)), LINK);
const NONE = shareText(Array.from({ length: 35 }, () => false), LINK);

it('sends a perfect, a middling, and an empty test as expected', () => {
  expect(text()).toBe(`Raven · 35/35
🟩🟩🟩🟩🟩🟩🟩
🟩🟩🟩🟩🟩🟩🟩
🟩🟩🟩🟩🟩🟩🟩
🟩🟩🟩🟩🟩🟩🟩
🟩🟩🟩🟩🟩🟩🟩
Can you beat it?
https://iq.ihtfy.com/#/test/abc/8`);
  expect(text(13, 19, 24, 27, 30, 32, 34)).toBe(`Raven · 28/35
🟩🟩🟩🟩🟩🟩🟩
🟩🟩🟩🟩🟩⬛🟩
🟩🟩🟩🟩⬛🟩🟩
🟩🟩⬛🟩🟩⬛🟩
🟩⬛🟩⬛🟩⬛🟩
Can you beat it?
https://iq.ihtfy.com/#/test/abc/8`);
  expect(NONE).toBe(`Raven · 0/35
⬛⬛⬛⬛⬛⬛⬛
⬛⬛⬛⬛⬛⬛⬛
⬛⬛⬛⬛⬛⬛⬛
⬛⬛⬛⬛⬛⬛⬛
⬛⬛⬛⬛⬛⬛⬛
Can you beat it?
https://iq.ihtfy.com/#/test/abc/8`);
});

it('sends the same text for two sets of answers that got the same puzzles right', () => {
  const puzzles = /** @type {{ answer: number, options: unknown[] }[]} */ (generateTest('abc'));
  // One player picks the next option on every other puzzle, the other leaves those blank.
  const guessed = puzzles.map((p, i) => (i % 2 ? (p.answer + 1) % p.options.length : p.answer));
  const blank = puzzles.map((p, i) => (i % 2 ? null : p.answer));
  const [one, two] = [guessed, blank].map((answers) => shareText(puzzles.map((p, i) => p.answer === answers[i]), LINK));
  expect(one).toBe(two);
});

it('uses only emoji any phone draws in color, and fits one post', () => {
  for (const result of [text(), text(1, 35), NONE]) {
    const symbols = result.match(/[^\x20-\x7e\n·]/gu) ?? [];
    expect(symbols).toHaveLength(35);
    for (const symbol of symbols) expect(symbol).toMatch(/^\p{Emoji_Presentation}$/u);
    // A post counts an emoji as 2 characters and a link as 23. `length` counts 1 or 2 per emoji.
    expect(result.replace(LINK, '').length + symbols.length + 23).toBeLessThan(280);
  }
});

/**
 * @param {boolean} touch
 * @param {(() => Promise<void>) | undefined} sheet
 */
function device(touch, sheet) {
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { share: sheet, clipboard: { writeText } });
  vi.stubGlobal('matchMedia', () => ({ matches: touch }));
  return writeText;
}
/** @param {string} name */
const failing = (name) => vi.fn(() => Promise.reject(new DOMException('', name)));
afterEach(() => vi.unstubAllGlobals());

it('opens the share sheet on a touch screen with the text alone', async () => {
  const sheet = vi.fn(() => Promise.resolve());
  const writeText = device(true, sheet);
  expect(await share('hi')).toBe('shared');
  expect(sheet).toHaveBeenCalledWith({ text: 'hi' });
  expect(writeText).not.toHaveBeenCalled();
});

it('copies with a mouse, without a sheet, and when the sheet fails', async () => {
  const unused = vi.fn(() => Promise.resolve());
  for (const [touch, sheet] of /** @type {const} */ ([[false, unused], [true, undefined], [true, failing('NotAllowedError')]])) {
    const writeText = device(touch, sheet);
    expect(await share('hi')).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('hi');
  }
  expect(unused).not.toHaveBeenCalled();
});

it('does nothing when the sheet is closed or already open', async () => {
  for (const name of ['AbortError', 'InvalidStateError']) {
    const writeText = device(true, failing(name));
    expect(await share('hi')).toBe('closed');
    expect(writeText).not.toHaveBeenCalled();
  }
});
