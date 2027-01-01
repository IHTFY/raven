/** The result as text to send, and the way it is sent. */

/** The answer chips on the results screen. */
const CHIPS = { right: '✅', wrong: '❌', blank: '➖' };
const PER_ROW = 7;

/** @typedef {keyof typeof CHIPS} Outcome */

/**
 * The result as text: the score, the answer chips from easiest to hardest, and the link to the same test. It names no picture, rule, or answer.
 * @param {Outcome[]} outcomes How each puzzle was answered, in test order
 * @param {string} link
 */
export function shareText(outcomes, link) {
  const chips = outcomes.map((outcome) => CHIPS[outcome]);
  const rows = Array.from({ length: Math.ceil(chips.length / PER_ROW) }, (_, row) =>
    chips.slice(row * PER_ROW, (row + 1) * PER_ROW).join(''),
  );
  const score = outcomes.filter((outcome) => outcome === 'right').length;
  return [`Raven · ${String(score)}/${String(outcomes.length)}`, ...rows, 'Can you beat it?', link].join('\n');
}

/** A sheet the player closed, or a second tap while one is open. */
const CLOSED = ['AbortError', 'InvalidStateError'];

/**
 * Opens the share sheet with `text`.
 * @param {string} text
 * @returns {Promise<'shared' | 'closed' | 'failed'>}
 */
const openSheet = (text) =>
  navigator.share({ text }).then(
    () => 'shared',
    (/** @type {unknown} */ error) => (error instanceof DOMException && CLOSED.includes(error.name) ? 'closed' : 'failed'),
  );

/**
 * @param {string} text
 * @returns {Promise<'copied' | 'failed'>}
 */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/**
 * Sends `text` with the share sheet on a touch device, and copies it anywhere else or when the sheet fails.
 * @param {string} text
 */
export async function share(text) {
  const sheet = typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches;
  const outcome = sheet ? await openSheet(text) : 'failed';
  return outcome === 'failed' ? copy(text) : outcome;
}
