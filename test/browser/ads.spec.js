// @ts-nocheck -- existing strict-lint exception, tracked in #99
import { expect, test } from '@playwright/test';

// Stand-in for https://ihtfy.com/ads/v1.js: records calls, fills boxes locally, and simulates
// full-screen ad breaks including Google's #google_vignette hash lifecycle.
const loader = (adFree = 'async () => false') => `window.ihtfyAds = {
  show(box, key) {
    (window.__calls ??= []).push(['show', key]);
    const [w, h] = (box.dataset.adSize || '300x250').split('x');
    const ins = document.createElement('ins');
    ins.className = 'adsbygoogle';
    ins.style.cssText = 'display:inline-block;width:' + w + 'px;height:' + h + 'px';
    box.append(ins);
  },
  adFree: ${adFree},
  prepareBreaks(options) {
    (window.__calls ??= []).push(['prepareBreaks', options]);
  },
  breakReady: () => !!window.__ready,
  adBreak(options) {
    window.__ready = false;
    window.__asked = (window.__asked ?? 0) + 1;
    window.__lastBreak = { type: options.type, name: options.name };
    return new Promise((resolve) => {
      window.__break = {
        start: () => options.beforeAd?.(),
        end() {
          options.afterAd?.();
          resolve(true);
        },
        none: () => resolve(false),
        // A real Google interstitial sets location.hash = 'google_vignette' as it shows and
        // calls history.back() as it closes, which may land before or after afterAd().
        vignette() {
          location.hash = 'google_vignette';
        },
        async closeVignette(backFirst) {
          if (backFirst) {
            const landed = new Promise((done) => addEventListener('popstate', done, { once: true }));
            history.back();
            await landed;
            options.afterAd?.();
            resolve(true);
          } else {
            options.afterAd?.();
            resolve(true);
            await new Promise((done) => setTimeout(done, 40));
            const landed = new Promise((done) => addEventListener('popstate', done, { once: true }));
            history.back();
            await landed;
          }
        },
      };
    });
  },
};`;

test.use({ serviceWorkers: 'block' });

const withBreaks = (page, adFree) =>
  page.route('https://ihtfy.com/ads/v1.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: loader(adFree) }),
  );

const breakDue = (page, ready = true) =>
  page.evaluate((value) => {
    window.__ready = value;
  }, ready);

const breakCall = (page, step, ...args) =>
  page.evaluate(([name, rest]) => window.__break[name](...rest), [step, args]);

const currentHash = (page) => page.evaluate(() => location.hash);

async function finishRunningTest(page) {
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  await page.getByRole('button', { name: 'All puzzles' }).click();
  await page.getByRole('button', { name: /Finish/ }).click();
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
}

async function finishTwoTestsReadyForBreak(page) {
  await withBreaks(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  const seed1 = (await currentHash(page)).replace('#/test/', '');
  await expect(page.locator('.ad-box ins.adsbygoogle')).toHaveCount(1);

  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  await breakDue(page);
  await finishRunningTest(page);
  const seed2 = (await currentHash(page)).replace('#/test/', '');
  expect(seed2).not.toBe(seed1);
  await expect(page.locator('.ad-box')).toHaveCount(0);
  return { seed1, seed2 };
}

test('a full-screen ad may come between two tests, never on top of a results ad', async ({ page }) => {
  await withBreaks(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  await expect(page.locator('.ad-box ins.adsbygoogle')).toHaveCount(1);

  // prepareBreaks runs with sound off before the first display box.
  const calls = await page.evaluate(() => window.__calls);
  const prepIndex = calls.findIndex(([name]) => name === 'prepareBreaks');
  const showIndex = calls.findIndex(([name]) => name === 'show');
  expect(prepIndex).toBeGreaterThanOrEqual(0);
  expect(prepIndex).toBeLessThan(showIndex);
  expect(calls[prepIndex][1]).toEqual({ sound: false });

  // A break that comes due while this screen's own ad is up waits for a later test.
  await breakDue(page);
  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  expect(await page.evaluate(() => window.__asked)).toBeUndefined();

  await finishRunningTest(page);
  const seed2 = (await currentHash(page)).replace('#/test/', '');
  await expect(page.locator('.ad-box')).toHaveCount(0);

  const next = page.getByRole('button', { name: 'New test' });
  await next.click();
  await breakCall(page, 'start');
  await expect(next).not.toBeFocused();
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
  // No test timer or quiz is running while the ad is up.
  await expect(page.getByRole('timer')).toHaveCount(0);

  await breakCall(page, 'end');
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  const seed3 = (await currentHash(page)).replace('#/test/', '');
  expect(seed3).not.toBe(seed2);
  expect(await page.evaluate(() => window.__asked)).toBe(1);
  expect(await page.evaluate(() => window.__lastBreak)).toEqual({ type: 'next', name: 'next-test' });
});

for (const backFirst of [false, true]) {
  test(`closing a #google_vignette ad starts the new test and keeps Back working (${backFirst ? 'Back lands first' : 'Back lands last'})`, async ({
    page,
  }) => {
    const { seed1, seed2 } = await finishTwoTestsReadyForBreak(page);

    // Remember the exact Results DOM node to prove Screens never swaps to Home behind the ad.
    await page.evaluate(() => {
      window.__resultsScore = document.querySelector('.score');
    });

    await page.getByRole('button', { name: 'New test' }).click();
    await breakCall(page, 'start');
    await breakCall(page, 'vignette');
    await expect(page).toHaveURL(/#google_vignette$/);
    await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('.score') === window.__resultsScore)).toBe(true);

    await breakCall(page, 'closeVignette', backFirst);
    await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();

    const hashAfter = await currentHash(page);
    expect(hashAfter).toMatch(/^#\/test\/[a-z0-9]+$/i);
    expect(hashAfter).not.toBe(`#/test/${seed2}`);

    // A late Back must not undo the new test route.
    await page.waitForTimeout(300);
    await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
    expect(await currentHash(page)).toBe(hashAfter);

    // Back behaves as it does today: previous test's saved results, then test 1, then Home.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
    await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Past tests' })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));
    await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Raven' })).toBeVisible();
  });
}

test('closing a #google_vignette ad with Back starts the new test and keeps history clean', async ({ page }) => {
  const { seed2 } = await finishTwoTestsReadyForBreak(page);

  await page.evaluate(() => {
    window.__resultsScore = document.querySelector('.score');
  });

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await breakCall(page, 'vignette');
  await expect(page).toHaveURL(/#google_vignette$/);

  // Phone Back steps off #google_vignette onto Results; the ad then closes and calls afterAd.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  expect(await page.evaluate(() => document.querySelector('.score') === window.__resultsScore)).toBe(true);
  await breakCall(page, 'end');

  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  const hashAfter = await currentHash(page);
  expect(hashAfter).toMatch(/^#\/test\/[a-z0-9]+$/i);
  expect(hashAfter).not.toBe(`#/test/${seed2}`);

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
});

test('still starts the new test cleanly if #google_vignette never calls history.back()', async ({ page }) => {
  const { seed2 } = await finishTwoTestsReadyForBreak(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await breakCall(page, 'vignette');
  await expect(page).toHaveURL(/#google_vignette$/);

  // Ad ends without calling history.back(); timeout fallback must replace #google_vignette.
  await breakCall(page, 'end');
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  const hashAfter = await currentHash(page);
  expect(hashAfter).toMatch(/^#\/test\/[a-z0-9]+$/i);
  expect(hashAfter).not.toBe(`#/test/${seed2}`);

  // Once the late-Back guard window passes, Back skips the replaced #google_vignette entry
  // and goes straight to test 2's results.
  await page.waitForTimeout(3200);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
});

test('drops a late history.back() arriving after the #google_vignette timeout', async ({ page }) => {
  const { seed1, seed2 } = await finishTwoTestsReadyForBreak(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await breakCall(page, 'vignette');
  await expect(page).toHaveURL(/#google_vignette$/);

  // Ad ends, timeout fires at 500 ms and starts the new test over #google_vignette.
  await breakCall(page, 'end');
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  const hashAfter = await currentHash(page);
  expect(hashAfter).toMatch(/^#\/test\/[a-z0-9]+$/i);
  expect(hashAfter).not.toBe(`#/test/${seed2}`);

  // Remember the exact Quiz DOM node to prove the late Back never flashes Results or remounts Quiz.
  await page.evaluate(() => {
    window.__quizGrid = document.querySelector('[aria-label="All puzzles"]');
  });

  // Google's history.back() arrives late (~250 ms after the fallback replaced the vignette entry).
  // The router drops it: no step happens at all.
  await page.waitForTimeout(250);
  const moves = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const seen = [];
        const onPop = () => seen.push(location.hash);
        addEventListener('popstate', onPop);
        history.back();
        setTimeout(() => {
          removeEventListener('popstate', onPop);
          resolve(seen);
        }, 400);
      }),
  );
  expect(moves).toEqual([]);

  // Quiz stayed mounted on the new test's route without flashing Results.
  await expect(page).toHaveURL(new RegExp(`${hashAfter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('[aria-label="All puzzles"]') === window.__quizGrid)).toBe(true);

  // The player's own Back still works right away, and Back skips the replaced entry.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));
});

test('lets a real Back press return to Results immediately after the #google_vignette timeout', async ({ page }) => {
  const { seed2 } = await finishTwoTestsReadyForBreak(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await breakCall(page, 'vignette');
  await expect(page).toHaveURL(/#google_vignette$/);

  // Ad ends without calling history.back(); timeout fallback starts the new test over #google_vignette.
  await breakCall(page, 'end');
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  const hashAfter = await currentHash(page);
  expect(hashAfter).toMatch(/^#\/test\/[a-z0-9]+$/i);
  expect(hashAfter).not.toBe(`#/test/${seed2}`);

  // A real user Back press right away (within the 3 s late-Back window) returns straight to Results.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
});

test('stepping Forward onto a stale #google_vignette strips it and does not swallow the next Back press', async ({ page }) => {
  const { seed1, seed2 } = await finishTwoTestsReadyForBreak(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await breakCall(page, 'vignette');
  await expect(page).toHaveURL(/#google_vignette$/);

  // Leave Results under #google_vignette via Back twice so #google_vignette stays in forward history.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));
  await expect(page.getByRole('button', { name: 'Past tests' })).toBeVisible();

  // Ad finishes while off Results, ending the ad break without overwriting forward history.
  await breakCall(page, 'end');

  // Step Forward onto Results, then onto the stale #google_vignette entry: router strips the stale hash.
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();

  // Tapping Practice and immediately pressing Back returns to Results without bouncing forward.
  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(page).toHaveURL(/#\/practice$/);
  await expect(page.getByRole('button', { name: 'Option A' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(new RegExp(`#/test/${seed2}$`));

  // Practice reused the stale entry, so the next Back reaches the test before, not these Results again.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));
  await expect(page.getByRole('button', { name: 'Past tests' })).toBeVisible();
});

test('leaving Results under a full-screen ad starts no new test when the ad ends', async ({ page }) => {
  const { seed1 } = await finishTwoTestsReadyForBreak(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  // Without a vignette entry (or after stepping past it), Back leaves Results for the earlier entry.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));
  await expect(page.getByRole('button', { name: 'Past tests' })).toBeVisible();

  await breakCall(page, 'end');
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));
  await expect(page.getByRole('button', { name: 'All puzzles' })).toHaveCount(0);
});

test('reloading with a leftover #google_vignette strips it and leaves Back working', async ({ page }) => {
  await withBreaks(page);
  await page.goto('/');
  await page.evaluate(() => {
    history.replaceState(null, '', '/#google_vignette');
  });
  await page.reload();
  await expect(page).not.toHaveURL(/#/);
  await expect(page.getByRole('heading', { name: 'Raven' })).toBeVisible();

  await page.getByRole('button', { name: 'Take the test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Raven' })).toBeVisible();
});

test('an ad-free buyer gets no display ads and no break requests, from load or mid-session', async ({ page }) => {
  // Buyer from startup: no display ads, no prepareBreaks, no adBreak.
  await withBreaks(page, 'async () => true');
  await page.addInitScript(() => {
    localStorage.setItem('ihtfy-ad-free', 'buyer-token');
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  await expect(page.locator('.ad-box')).toHaveCount(0);
  await breakDue(page);
  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  expect(await page.evaluate(() => window.__asked)).toBeUndefined();
  expect(await page.evaluate(() => window.__calls)).toBeUndefined();
});

test('a mid-session ad-free purchase stops breaks and display ads immediately', async ({ page }) => {
  await withBreaks(page, 'async () => true');
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  await expect(page.locator('.ad-box ins.adsbygoogle')).toHaveCount(1);

  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();

  // Player buys ad-free in another tab while a break would otherwise be due.
  await page.evaluate(() => {
    localStorage.setItem('ihtfy-ad-free', 'buyer-token');
    window.__ready = true;
  });

  await finishRunningTest(page);
  await expect(page.locator('.ad-box')).toHaveCount(0);
  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  expect(await page.evaluate(() => window.__asked)).toBeUndefined();
});

test('Practice never triggers a full-screen ad break', async ({ page }) => {
  await withBreaks(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  await expect(page.locator('.ad-box ins.adsbygoogle')).toHaveCount(1);
  await breakDue(page);

  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(page.getByRole('button', { name: 'Option A' })).toBeVisible();
  await page.getByRole('button', { name: 'Option A' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Option A' })).toBeEnabled();
  expect(await page.evaluate(() => window.__asked)).toBeUndefined();
});

test('leaving Results via Back after beforeAd() does not swallow clicks on the destination screen', async ({ page }) => {
  await withBreaks(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  const seed1 = page.url().match(/#\/test\/([^/]+)$/)?.[1];
  expect(seed1).toBeTruthy();
  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  await breakDue(page);
  await finishRunningTest(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/test/${seed1}$`));

  // Immediately click Practice on the destination screen (well within AD_COVERS_MS).
  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(page).toHaveURL(/#\/practice$/);
  await expect(page.getByRole('button', { name: 'Option A' })).toBeVisible();
});

test('Back from an ad to an invitation for the same test by another generator leaves its buttons working', async ({ page }) => {
  await withBreaks(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  // The first results load the ad code, which a break needs.
  await expect(page.locator('.ad-box ins.adsbygoogle')).toHaveCount(1);

  await page.goto('/#/test/abc/6');
  await page.getByRole('button', { name: 'Take this test' }).click();
  await breakDue(page);
  await finishRunningTest(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await breakCall(page, 'start');
  await breakCall(page, 'vignette');
  await expect(page).toHaveURL(/#google_vignette$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/test\/abc$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/test\/abc\/6$/);

  await page.getByRole('button', { name: 'Practice' }).click();
  await expect(page).toHaveURL(/#\/practice$/);
});

test('another tab starting a new test during a >3 s full-screen ad stays on the new test when the ad closes', async ({ page, context }) => {
  await withBreaks(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  await page.getByRole('button', { name: 'New test' }).click();
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  await breakDue(page);
  await finishRunningTest(page);

  await page.getByRole('button', { name: 'New test' }).click();
  await page.evaluate(() => {
    location.hash = 'google_vignette';
  });
  await breakCall(page, 'start');

  // Tab B starts a new test while Tab A's full-screen ad is showing.
  const tabB = await context.newPage();
  await withBreaks(tabB);
  await tabB.goto('/');
  await tabB.getByRole('button', { name: 'Take the test' }).click();
  await expect(tabB.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  const seed3 = tabB.url().match(/#\/test\/([^/]+)$/)?.[1];
  expect(seed3).toBeTruthy();

  // Wait > 3 s (past LATE_BACK_MS) while the ad is still showing, then close with afterAd + history.back().
  await page.waitForTimeout(3200);
  await breakCall(page, 'end');
  await page.evaluate(() => history.back());

  await expect(page).toHaveURL(new RegExp(`#/test/${seed3}$`));
  await expect(page.getByRole('button', { name: 'All puzzles' })).toBeVisible();
  await tabB.close();
});

test('mid-session ad-free hiding the play rail does not collapse desktop Sheets off-screen', async ({ page }) => {
  await withBreaks(page, 'async () => true');
  await page.setViewportSize({ width: 1550, height: 800 });
  await page.goto('/#/practice');
  await expect(page.locator('aside.ad [data-ad-size="300x600"]')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--play-ad-right')))
    .not.toBe('');

  // Simulate the shared loader hiding the rail mid-session via display: none !important.
  await page.evaluate(() => {
    const aside = document.querySelector('aside.ad');
    aside?.style.setProperty('display', 'none', 'important');
  });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--play-ad-right')))
    .toBe('');

  // Opening the Practice sheet must stay on-screen with full width, not collapse to 0px off-screen.
  await page.getByRole('button', { name: 'Option A' }).click();
  await page.getByRole('button', { name: 'Why?' }).click();
  const sheet = page.locator('[role="dialog"]');
  await expect(sheet).toBeVisible();
  const bounds = await sheet.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds.width).toBeGreaterThan(200);
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(Math.abs(bounds.x + bounds.width / 2 - 775)).toBeLessThan(30);
  await page.keyboard.press('Escape');

  // Returning to the tab with a newly stored ad-free token unmounts the rail cleanly.
  await page.evaluate(() => {
    localStorage.setItem('ihtfy-ad-free', 'token');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.locator('aside.ad')).toHaveCount(0);
});

test('Results ad box stays visible during entry animation when the viewport has only a few pixels to spare', async ({ page }) => {
  await withBreaks(page);
  // Start slightly taller to measure the exact resting height of Results + its ad box, then re-open
  // Results at a tight viewport height (~4 px to spare) with motion enabled so in:rise shifts by 12 px.
  await page.setViewportSize({ width: 412, height: 920 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  const aside = page.locator('aside.ad');
  await expect(aside).toBeVisible();
  const needed = await page.evaluate(() => {
    const main = document.querySelector('main')?.getBoundingClientRect();
    const ad = document.querySelector('aside.ad')?.getBoundingClientRect();
    if (!main || !ad) throw new Error('missing layout');
    return Math.ceil(ad.bottom - main.top);
  });

  // Navigate to Home, tighten the viewport so only ~4 px of vertical slack remains, then finish a new test.
  await page.getByRole('button', { name: 'Home' }).click();
  await page.setViewportSize({ width: 412, height: needed + 4 });
  await page.getByRole('button', { name: 'Take the test' }).click();
  await finishRunningTest(page);
  // Wait past the 180 ms in:rise transition; the observer must not hide the ad box.
  await page.waitForTimeout(300);
  await expect(page.locator('aside.ad')).toBeVisible();
  await expect(page.locator('.ad-box ins.adsbygoogle')).toHaveCount(1);
});
