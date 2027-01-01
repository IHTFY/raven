import { afterEach, expect, it, vi } from 'vitest';
import { share, shareText } from '../src/lib/share.js';

const LINK = 'https://iq.ihtfy.com/#/test/abc/8';
/** @typedef {import('../src/lib/share.js').Outcome} Outcome */

/** @param {Outcome} outcome @param {number} [count] @returns {Outcome[]} */
const run = (outcome, count = 35) => Array.from({ length: count }, () => outcome);
/** @param {Outcome} outcome */
const every = (outcome) => shareText(run(outcome), LINK);

/** The middling test: 24 right, 7 wrong, and the last four never reached. */
const MIDDLING = [...run('right', 31), ...run('blank', 4)];
for (const puzzle of [14, 21, 24, 26, 28, 30, 31]) MIDDLING[puzzle - 1] = 'wrong';

it('sends a perfect, a middling, and an empty test as expected', () => {
  expect(every('right')).toBe(`Raven · 35/35
✅✅✅✅✅✅✅
✅✅✅✅✅✅✅
✅✅✅✅✅✅✅
✅✅✅✅✅✅✅
✅✅✅✅✅✅✅
Can you beat it?
https://iq.ihtfy.com/#/test/abc/8`);
  expect(shareText(MIDDLING, LINK)).toBe(`Raven · 24/35
✅✅✅✅✅✅✅
✅✅✅✅✅✅❌
✅✅✅✅✅✅❌
✅✅❌✅❌✅❌
✅❌❌➖➖➖➖
Can you beat it?
https://iq.ihtfy.com/#/test/abc/8`);
  expect(every('blank')).toBe(`Raven · 0/35
➖➖➖➖➖➖➖
➖➖➖➖➖➖➖
➖➖➖➖➖➖➖
➖➖➖➖➖➖➖
➖➖➖➖➖➖➖
Can you beat it?
https://iq.ihtfy.com/#/test/abc/8`);
});

it('uses only emoji any phone draws in color, and fits one post', () => {
  for (const result of [every('right'), every('wrong'), every('blank'), shareText(MIDDLING, LINK)]) {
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
