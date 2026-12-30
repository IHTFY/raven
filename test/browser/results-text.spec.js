import { expect, test } from '@playwright/test';
import { GENERATOR, TEST_LENGTH, generateTest } from '../../src/lib/engine/generate.js';

test.use({ serviceWorkers: 'block', viewport: { width: 360, height: 640 } });

// Every answer right gives the widest counts: 12/12, 12/12, 11/11.
const seed = 'abc';
const answers = generateTest(seed).map((p) => p.answer);
const now = Date.now();
const save = {
  generator: GENERATOR,
  test: { seed, answers, times: Array(TEST_LENGTH).fill(5), current: 0, started: now - 600_000, deadline: now + 900_000, finished: now - 1000 },
  history: [],
};

for (const px of [20, 24]) {
  test(`Results keeps Easy, Medium and Hard inside a 360 px phone with ${px} px text`, async ({ page }) => {
    // No ad loader: the layout is checked without ads.
    await page.route('https://ihtfy.com/**', (route) => route.abort());
    await page.addInitScript((value) => localStorage.setItem('raven', value), JSON.stringify(save));
    await page.goto(`/#/test/${seed}`);
    await expect(page.getByRole('heading', { name: 'Results' })).toBeAttached();
    // Larger browser text raises the root font size.
    await page.addStyleTag({ content: `html { font-size: ${px}px; }` });
    const overflow = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll('.part')].map((part) => {
        const box = part.getBoundingClientRect();
        const inner = [...part.children].map((c) => c.getBoundingClientRect());
        return Math.max(box.right - width, ...inner.map((r) => r.right - box.right), ...inner.map((r) => box.left - r.left));
      });
    });
    expect(overflow).toHaveLength(3);
    for (const over of overflow) expect(over).toBeLessThanOrEqual(0.5);
  });
}
