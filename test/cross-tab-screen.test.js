// @vitest-environment happy-dom
// @ts-nocheck -- existing strict-lint exception, tracked in #99
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GENERATOR, TEST_LENGTH } from '../src/lib/engine/generate.js';
import { duration } from '../src/lib/format.js';

let app;
let svelte;
let state;
const listeners = [];
const aTest = () => ({ seed: 'abc', answers: Array(TEST_LENGTH).fill(null), times: Array(TEST_LENGTH).fill(0), current: 0, started: Date.now(), deadline: Date.now() + 60_000, finished: null });

// Bound once: a test that opens the app twice would otherwise wrap its own spy.
const add = window.addEventListener.bind(window);

async function open(hash, saved) {
  vi.resetModules();
  location.hash = hash;
  localStorage.setItem('raven', JSON.stringify({ generator: GENERATOR, history: [], log: [], ...saved }));
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type === 'storage') listeners.push(listener);
    return add(type, listener, options);
  });
  svelte = await import('svelte');
  const [{ default: Screens }, loaded] = await Promise.all([
    import('../src/lib/components/Screens.svelte'),
    import('../src/lib/state.svelte.js'),
  ]);
  state = loaded;
  app = svelte.mount(Screens, { target: document.body });
  svelte.flushSync();
}

function otherTabUpdates(update) {
  const saved = JSON.parse(localStorage.getItem('raven'));
  const newValue = JSON.stringify({ ...saved, ...update });
  const oldValue = localStorage.getItem('raven');
  localStorage.setItem('raven', newValue);
  window.dispatchEvent(new StorageEvent('storage', { key: 'raven', oldValue, newValue, storageArea: localStorage }));
  svelte.flushSync();
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    removeEventListener() {},
  }));
  // Keep external scripts out of component tests.
  vi.spyOn(document.head, 'appendChild').mockImplementation((el) => el);
});

afterEach(() => {
  if (app) svelte.unmount(app);
  app = null;
  for (const listener of listeners.splice(0)) window.removeEventListener('storage', listener);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('records a quiz answer on the puzzle currently shown after another tab moves forward', async () => {
  const test = aTest();
  await open('#/test/abc', { test });
  otherTabUpdates({ test: { ...test, current: 1 } });
  expect(state.store.test.current).toBe(1);
  document.querySelector('[aria-label="Option A"]').click();
  svelte.flushSync();
  expect(state.store.test.answers[1]).toBe(0);
  const displayed = Number(document.querySelector('[aria-label="All puzzles"]').textContent.match(/\d+/)[0]) - 1;
  expect(state.store.test.answers[displayed], 'the visible puzzle must receive the answer').toBe(0);
});

it('reveals a practice answer after another tab advances the same practice session', async () => {
  const practice = { seed: 'def', count: 0, target: 1, right: 0, done: 0, choice: null, group: null };
  await open('#/practice', { practice });
  const original = state.practicePuzzle(state.store.practice);
  otherTabUpdates({ practice: { ...practice, count: 1, target: 1.6, right: 1, done: 1, group: original.group } });
  const current = state.practicePuzzle(state.store.practice);
  document.querySelector('[aria-label="Option A"]').click();
  svelte.flushSync();
  expect(state.store.log[0].right).toBe(current.answer === 0);
  expect(state.store.practice.choice).toBe(0);
  expect(document.querySelector('[aria-label="Option A"]').disabled, 'answering must reveal the practice puzzle').toBe(true);
  const next = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Next');
  expect(next).toBeDefined();
  next.click();
  svelte.flushSync();
  expect(state.store.practice.count).toBe(2);
  expect(document.querySelector('[aria-label="Option A"]').disabled).toBe(false);
});

it('does not let a queued quiz advance override another tab moving to a different puzzle', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const test = aTest();
  await open('#/test/abc', { test });
  document.querySelector('[aria-label="Option A"]').click();
  otherTabUpdates({ test: { ...test, current: 3 } });
  vi.advanceTimersByTime(300);
  svelte.flushSync();
  expect(state.store.test.current).toBe(3);
  expect(document.querySelector('[aria-label="All puzzles"]').textContent).toContain('4 /');
});

it('records time on the previous puzzle when another tab advances the same test', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const test = aTest();
  await open('#/test/abc', { test });
  vi.advanceTimersByTime(2000);
  otherTabUpdates({ test: { ...test, current: 1 } });
  expect(state.store.test.times[0]).toBe(2);
  expect(state.store.test.times[1]).toBe(0);
  vi.advanceTimersByTime(3000);
  document.querySelector('[aria-label="Next puzzle"]').click();
  svelte.flushSync();
  expect(state.store.test.times[1]).toBe(3);
  vi.advanceTimersByTime(2000);
  document.querySelector('[aria-label="Home (the timer keeps running)"]').click();
  svelte.flushSync();
  expect(state.store.test.times[2]).toBe(2);
});

it('keeps timing cleanup and queued advancement out of a replacement test with the same seed', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const test = aTest();
  await open('#/test/abc', { test });
  vi.advanceTimersByTime(2000);
  document.querySelector('[aria-label="Option A"]').click();
  state.startTest('abc');
  svelte.flushSync();
  expect(state.store.test.times.every((seconds) => seconds === 0)).toBe(true);
  vi.advanceTimersByTime(300);
  svelte.flushSync();
  expect(state.store.test.current).toBe(0);
  expect(state.store.test.answers.every((answer) => answer === null)).toBe(true);
});

it('starts a new practice on the practice screen when another tab clears the session', async () => {
  await open('#/practice', { practice: { seed: 'def', count: 3, target: 2.2, right: 2, done: 3, choice: null, group: null } });
  otherTabUpdates({ practice: null });
  expect(state.store.practice).toMatchObject({ count: 0, done: 0 });
  expect(state.store.practice.seed).not.toBe('def');
  expect(document.querySelector('.score').getAttribute('aria-label')).toBe('0 right out of 0');
  expect(JSON.parse(localStorage.getItem('raven')).practice.seed).toBe(state.store.practice.seed);
});

it('closes the explanation when another tab clears the practice it explains', async () => {
  await open('#/practice', { practice: { seed: 'def', count: 0, target: 1, right: 0, done: 1, choice: 0, group: null } });
  const button = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
  button('Why?').click();
  svelte.flushSync();
  expect(button('Next puzzle')).toBeDefined();
  otherTabUpdates({ practice: null });
  expect(state.store.practice.done).toBe(0);
  expect(button('Next puzzle')).toBeUndefined();
});

it('leaves the test screen for home when another tab clears the test', async () => {
  await open('#/test/abc', { test: aTest() });
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
  otherTabUpdates({ test: null });
  expect(state.store.test).toBe(null);
  expect(document.querySelector('[aria-label="Option A"]')).toBe(null);
  expect(JSON.parse(localStorage.getItem('raven')).test).toBe(null);
});

it('goes home without a result when Finish is tapped on a test another tab has cleared', async () => {
  await open('#/test/abc', { test: aTest() });
  // The other tab's save has not been heard of yet.
  localStorage.setItem('raven', JSON.stringify({ ...JSON.parse(localStorage.getItem('raven')), test: null }));
  document.querySelector('[aria-label="All puzzles"]').click();
  svelte.flushSync();
  [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Finish anyway').click();
  svelte.flushSync();
  expect(state.store.test).toBe(null);
  expect(state.store.history).toEqual([]);
  expect(location.hash).toBe('#/');
  expect(document.querySelector('[aria-label="Option A"]')).toBe(null);
});

it('opens each of two past tests that ended in the same millisecond', async () => {
  const past = (seed, seconds) => ({ seed, score: 0, total: TEST_LENGTH, seconds, date: 10, answers: Array(TEST_LENGTH).fill(null), generator: GENERATOR });
  const history = [past('one', 61), past('two', 125)];
  for (const h of history) {
    await open(`#/history/10/${h.seed}`, { history });
    expect(document.querySelector('.score').textContent).toContain(duration(h.seconds));
    svelte.unmount(app);
    document.body.innerHTML = '';
  }
  // A link from before results had keys still opens a test with that date.
  await open('#/history/10', { history });
  expect(document.querySelector('.score').textContent).toContain(duration(61));
});

const resultOf = (seed, started, date) => ({ seed, score: 0, total: TEST_LENGTH, seconds: 4, date, started });

it('moves from the results of a finished test to the test another tab starts, not to a shared-test invitation', async () => {
  const finished = { ...aTest(), started: 1000, finished: 5000 };
  await open('#/test/abc', { test: finished, history: [resultOf('abc', 1000, 5000)] });
  expect(document.body.textContent).toContain('Results');
  const entries = history.length;
  otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 } });
  expect(history.length).toBe(entries); // Back doesn't return to the old seed, which would read as shared
  expect(state.store.test.seed).toBe('def');
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(location.hash).toBe('#/test/def');
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
});

it('moves from a test another tab has finished to the test that tab starts next', async () => {
  const running = { ...aTest(), started: 1000 };
  await open('#/test/abc', { test: running });
  otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 }, history: [resultOf('abc', 1000, 5000)] });
  expect(state.store.test.seed).toBe('def');
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(location.hash).toBe('#/test/def');
});

it('leaves another page alone when another tab starts a new test', async () => {
  await open('#/history', { test: { ...aTest(), started: 1000, finished: 5000 } });
  otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 } });
  expect(state.store.test.seed).toBe('def');
  expect(location.hash).toBe('#/history');
});

const reviewable = (seed, started, date) => ({ ...resultOf(seed, started, date), answers: Array(TEST_LENGTH).fill(null), generator: GENERATOR });
const goTo = (hash) => {
  location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  svelte.flushSync();
};

it('opens the saved results of an older test of yours when Back reaches its entry after another tab started a new test', async () => {
  const finished = { ...aTest(), started: 1000, finished: 5000 };
  await open('#/test/abc', { test: finished, history: [reviewable('abc', 1000, 5000)] });
  otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 } });
  goTo('#/test/abc');
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.querySelector('[aria-label="Past tests"]')).not.toBe(null);
  expect(document.querySelector('.score')).not.toBe(null);
});

it('hands the route over after a full-screen ad only from the entry it was on, not a later one for the same test', async () => {
  const waiting = [];
  vi.doMock('../src/lib/ads.js', async (original) => ({ ...(await original()), afterBreak: (fn) => waiting.push(fn) }));
  try {
    const finished = { ...aTest(), started: 1000, finished: 5000 };
    await open('#/test/abc', { test: finished, history: [reviewable('abc', 1000, 5000)] });
    otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 } });
    expect(waiting).toHaveLength(1);
    // While the ad shows, the player steps to Practice and back to this test by another entry.
    goTo('#/practice');
    goTo('#/test/abc');
    waiting[0]();
    svelte.flushSync();
    expect(location.hash).toBe('#/test/abc');
    expect(document.querySelector('.score')).not.toBe(null);

    // Left on the same entry, it hands over once the ad ends, after the ad's Back lands there.
    svelte.unmount(app);
    for (const listener of listeners.splice(0)) window.removeEventListener('storage', listener);
    await open('#/test/abc', { test: finished, history: [reviewable('abc', 1000, 5000)] });
    otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 } });
    expect(waiting).toHaveLength(2);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    waiting[1]();
    svelte.flushSync();
    expect(location.hash).toBe('#/test/def');
    expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
  } finally {
    vi.doUnmock('../src/lib/ads.js');
  }
});

it('opens the saved results of an older test of yours after you started another one in this tab', async () => {
  await open('#/test/abc', { history: [reviewable('abc', 1000, 5000)] });
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.querySelector('.score')).not.toBe(null);
  state.startTest('def');
  svelte.flushSync();
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
  goTo('#/test/abc');
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.querySelector('.score')).not.toBe(null);
});

/** Opens test abc after its later attempt was replaced by def, with these results of abc saved. */
const openAfterRetake = (results) =>
  open('#/test/abc', {
    test: { ...aTest(), seed: 'def', started: 9000 },
    history: results,
    begun: [{ seed: 'def', date: 9000, generator: GENERATOR }, { seed: 'abc', date: 3000, generator: GENERATOR }],
  });

it('does not show an older attempt’s result for a retake of the same test that was replaced before it was finished', async () => {
  // The older attempt ran on in another tab and finished after the retake began.
  await openAfterRetake([reviewable('abc', 1000, 5000)]);
  expect(document.querySelector('.score')).toBe(null);
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.body.textContent).toContain('Start it again');
  // The finished attempt still opens from its own dated link.
  goTo('#/history/5000/abc');
  expect(document.querySelector('.score')).not.toBe(null);
});

it('shows the result of the retake when that is the attempt that was finished', async () => {
  await openAfterRetake([{ ...reviewable('abc', 3000, 5000), seconds: 77 }]);
  expect(document.querySelector('.score').textContent).toContain(duration(77));
});

it('shows the retake’s result when the older attempt finished after it', async () => {
  await openAfterRetake([{ ...reviewable('abc', 1000, 6000), seconds: 55 }, { ...reviewable('abc', 3000, 5000), seconds: 77 }]);
  expect(document.querySelector('.score').textContent).toContain(duration(77));
});

it('still opens a result saved before results kept their start time', async () => {
  const { started, ...old } = reviewable('abc', 1000, 5000);
  await openAfterRetake([old]);
  expect(document.querySelector('.score')).not.toBe(null);
});

it('goes home, without a shared-test invitation, for an older test of yours that cannot be reviewed', async () => {
  await open('#/test/abc', { history: [{ ...resultOf('abc', 1000, 5000), generator: GENERATOR }] });
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.querySelector('.score')).toBe(null);
  expect(document.body.textContent).toContain('Take the test');
});

it('still shows the shared-test invitation for a seed that is not in your history', async () => {
  await open('#/test/xyz', { history: [reviewable('abc', 1000, 5000)] });
  expect(document.body.textContent).toContain('Someone shared test');
});

it('still shows the shared-test invitation for a seed you took with an older generator, which built a different test', async () => {
  await open('#/test/abc', { history: [{ ...reviewable('abc', 1000, 5000), generator: GENERATOR - 1 }, resultOf('abc', 500, 800)] });
  expect(document.body.textContent).toContain('Someone shared test');
});

const tapButton = (name) => {
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes(name)).click();
  svelte.flushSync();
};

it('calls a test of yours replaced before you finished it your own when Back reaches its entry, and starts it again', async () => {
  await open('#/');
  state.startTest('abc');
  svelte.flushSync();
  document.querySelector('[aria-label="Option A"]').click();
  svelte.flushSync();
  state.startTest('def');
  svelte.flushSync();
  goTo('#/test/abc');
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.body.textContent).toContain('You started test abc before');
  // Starting it again replaces the test now running, so that takes a second tap.
  tapButton('Start it again');
  expect(state.store.test.seed).toBe('def');
  tapButton('Tap again to replace your test');
  expect(state.store.test.seed).toBe('abc');
  expect(state.store.test.answers.every((a) => a === null)).toBe(true);
});

it('calls your own test replaced by another tab your own after this tab reloads', async () => {
  await open('#/');
  state.startTest('abc');
  svelte.flushSync();
  otherTabUpdates({ test: { ...aTest(), seed: 'def', started: Date.now() + 1000 }, begun: [{ seed: 'def', date: Date.now() + 1000, generator: GENERATOR }] });
  // The test plays on here until the tab reloads, and storage holds the other tab's.
  expect(state.store.test.seed).toBe('abc');
  const saved = JSON.parse(localStorage.getItem('raven'));
  expect(saved.test.seed).toBe('def');
  svelte.unmount(app);
  for (const listener of listeners.splice(0)) window.removeEventListener('storage', listener);
  document.body.innerHTML = '';
  await open('#/test/abc', saved);
  expect(state.store.test.seed).toBe('def');
  expect(document.body.textContent).not.toContain('Someone shared test');
  expect(document.body.textContent).toContain('You started test abc before');
  // The test running now is a tap away.
  tapButton('Resume your test');
  expect(location.hash).toBe('#/test/def');
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
});

it('says only that a test was started when a fresh tab opens the link of one another tab can still play', async () => {
  // The other tab holds abc in memory and plays on; storage holds the test that replaced it.
  const began = Date.now() - 5000;
  await open('#/test/abc', {
    test: { ...aTest(), seed: 'def', started: began + 1000 },
    begun: [{ seed: 'def', date: began + 1000, generator: GENERATOR }, { seed: 'abc', date: began, generator: GENERATOR }],
  });
  expect(document.body.textContent).toContain('You started test abc before');
  expect(document.body.textContent).not.toContain('You didn’t finish');
});

it('still shows the shared-test invitation for a seed you started with an older generator, which builds a different test', async () => {
  await open('#/test/abc', { begun: [{ seed: 'abc', date: 1000, generator: GENERATOR - 1 }] });
  expect(document.body.textContent).toContain('Someone shared test');
});

it('opens the same test from a link retyped with capital letters', async () => {
  await open('#/test/AbC', {});
  expect(location.hash).toBe('#/test/abc');
  expect(document.body.textContent).toContain('Someone shared test abc');
  tapButton('Take this test');
  expect(state.store.test.seed).toBe('abc');
  // A link opened while the app is up goes the same way, here to the test now running.
  goTo('#/test/ABC');
  expect(location.hash).toBe('#/test/abc');
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
});

it('keeps a test you already took under capital letters', async () => {
  await open('#/test/AbC', { history: [reviewable('AbC', 1000, 5000)] });
  expect(location.hash).toBe('#/test/AbC');
  expect(document.querySelector('.score')).not.toBe(null);
  svelte.unmount(app);
  for (const listener of listeners.splice(0)) window.removeEventListener('storage', listener);
  document.body.innerHTML = '';
  await open('#/test/AbC', { test: { ...aTest(), seed: 'AbC' } });
  expect(location.hash).toBe('#/test/AbC');
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
});

it('asks again on Home when another tab finished the warned test and started a new one before the second tap', async () => {
  const test = aTest();
  await open('#/', { test });
  tapButton('Start a new test');
  expect(document.body.textContent).toContain('Tap again to start over');
  const ghi = { ...aTest(), seed: 'ghi', started: Date.now() + 1000 };
  otherTabUpdates({ test: ghi, history: [resultOf('abc', test.started, Date.now() + 500)] });
  expect(state.store.test.seed).toBe('ghi');
  expect(document.body.textContent).not.toContain('Tap again');
  tapButton('Start a new test');
  expect(state.store.test).toEqual(ghi);
  expect(document.body.textContent).toContain('Tap again to start over');
});

it('asks again before Start it again replaces a newer test another tab started after the first tap', async () => {
  const test = aTest();
  await open('#/test/def', { test, begun: [{ seed: 'def', date: 500, generator: GENERATOR }] });
  tapButton('Start it again');
  expect(document.body.textContent).toContain('Tap again to replace your test');
  const ghi = { ...aTest(), seed: 'ghi', started: Date.now() + 1000 };
  otherTabUpdates({ test: ghi, history: [resultOf('abc', test.started, Date.now() + 500)] });
  expect(state.store.test.seed).toBe('ghi');
  expect(document.body.textContent).not.toContain('Tap again');
  tapButton('Start it again');
  expect(state.store.test).toEqual(ghi);
  expect(document.body.textContent).toContain('Tap again to replace your test');
});

it('asks again on Home when another tab started a new test after the first tap while this tab plays on the old one', async () => {
  const test = aTest();
  await open('#/', { test });
  tapButton('Start a new test');
  const ghi = { ...aTest(), seed: 'ghi', started: Date.now() + 1000 };
  otherTabUpdates({ test: ghi });
  // The old test plays on here, as #71 keeps it, and storage holds the new one.
  expect(state.store.test.seed).toBe('abc');
  expect(document.body.textContent).not.toContain('Tap again');
  tapButton('Start a new test');
  expect(JSON.parse(localStorage.getItem('raven')).test).toEqual(ghi);
  expect(document.body.textContent).toContain('Tap again to start over');
});

it('asks again on Home when another tab saved a new test that this tab has not heard about yet', async () => {
  const test = aTest();
  await open('#/', { test });
  tapButton('Start a new test');
  const ghi = { ...aTest(), seed: 'ghi', started: Date.now() + 1000 };
  // Saved, with the storage event still on its way.
  localStorage.setItem('raven', JSON.stringify({ ...JSON.parse(localStorage.getItem('raven')), test: ghi }));
  tapButton('Tap again to start over');
  expect(JSON.parse(localStorage.getItem('raven')).test).toEqual(ghi);
  expect(document.body.textContent).toContain('Tap again to start over');
  tapButton('Tap again to start over');
  expect(state.store.test.seed).not.toBe('ghi');
  expect(JSON.parse(localStorage.getItem('raven')).test.seed).toBe(state.store.test.seed);
});

/** Home with no test running here while storage holds `ghi`, which another tab started while this one played on. */
async function homeWhileAnotherTabRuns(hash) {
  await open('#/', { test: aTest() });
  const ghi = { ...aTest(), seed: 'ghi', started: Date.now() + 1000 };
  otherTabUpdates({ test: ghi });
  state.finishTest();
  svelte.flushSync();
  location.hash = hash;
  await new Promise((r) => setTimeout(r));
  svelte.flushSync();
  return ghi;
}

it('asks again when a benchmark is tapped after Take the test warned about the test another tab started', async () => {
  const ghi = await homeWhileAnotherTabRuns('#/');
  tapButton('Take the test');
  expect(document.body.textContent).toContain('Tap again to replace your test');
  document.querySelector('[aria-label^="Benchmark A"]').click();
  svelte.flushSync();
  expect(JSON.parse(localStorage.getItem('raven')).test).toEqual(ghi);
  expect(document.querySelector('[aria-label^="Benchmark A"]').getAttribute('aria-label')).toContain('tap again');
});

it('starts a new test at once after a newer version saved without a running test', async () => {
  const test = aTest();
  await open('#/', { test });
  otherTabUpdates({ generator: GENERATOR + 1, test: null });
  state.finishTest();
  svelte.flushSync();
  location.hash = '#/';
  await new Promise((r) => setTimeout(r));
  svelte.flushSync();
  tapButton('Take the test');
  expect(state.store.test?.finished).toBe(null);
});

it('asks again on a benchmark after the shared-test button for the same seed warned', async () => {
  const ghi = await homeWhileAnotherTabRuns('#/test/benchmarka');
  tapButton('Take this test');
  expect(document.body.textContent).toContain('Tap again to replace your test');
  document.querySelector('[aria-label^="Benchmark A"]').click();
  svelte.flushSync();
  expect(JSON.parse(localStorage.getItem('raven')).test).toEqual(ghi);
});

it('drops the warning on a benchmark once another tab saved a result it opens instead', async () => {
  const ghi = await homeWhileAnotherTabRuns('#/');
  document.querySelector('[aria-label^="Benchmark A"]').click();
  svelte.flushSync();
  expect(document.querySelector('[aria-label^="Benchmark A"]').getAttribute('aria-label')).toContain('tap again');
  const saved = JSON.parse(localStorage.getItem('raven'));
  otherTabUpdates({ test: ghi, history: [reviewable('benchmarka', ghi.started - 500, ghi.started - 100), ...saved.history] });
  expect(document.querySelector('[aria-label^="Benchmark A"]').getAttribute('aria-label')).toContain('you scored');
});

it('shares a link that names the generator, and opens it as the same test', async () => {
  const saved = { history: [reviewable('abc', 1000, 5000)] };
  await open('#/test/abc', saved);
  const share = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { share });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  try {
    document.querySelector('[aria-label="Share this test"]').click();
  } finally {
    vi.unstubAllGlobals();
  }
  // Everything goes in the text, the link last.
  expect(Object.keys(share.mock.calls[0][0])).toEqual(['text']);
  const { hash } = new URL(share.mock.calls[0][0].text.split('\n').at(-1));
  expect(hash).toBe(`#/test/abc/${GENERATOR}`);
  // The player's own link opens their result; someone else is invited to the same test.
  goTo(hash);
  expect(document.querySelector('.score')).not.toBe(null);
  goTo(`#/test/xyz/${GENERATOR}`);
  expect(document.body.textContent).toContain('Someone shared test xyz with you');
  expect(document.body.textContent).not.toContain('different version');
  tapButton('Take this test');
  expect(state.store.test.seed).toBe('xyz');
});

it.each([GENERATOR - 1, GENERATOR + 1])('says so when a shared link names generator %i, which built other puzzles', async (generator) => {
  // Neither a result nor a running test from this generator is the one the sender took.
  await open(`#/test/abc/${generator}`, { history: [reviewable('abc', 1000, 5000)], test: { ...aTest(), seed: 'abc' } });
  expect(document.body.textContent).toContain('Someone shared test abc with you');
  expect(document.body.textContent).toContain('different version');
});

it('opens a link without a generator, or with something else in its place, as before', async () => {
  for (const hash of ['#/test/xyz', '#/test/xyz/', '#/test/xyz/nope']) {
    if (app) goTo(hash);
    else await open(hash, {});
    expect(document.body.textContent, hash).toContain('Someone shared test xyz with you');
    expect(document.body.textContent, hash).not.toContain('different version');
  }
});

it('adds no second entry for Back to stop on when you take the test from a shared link', async () => {
  await open(`#/test/xyz/${GENERATOR}`);
  const entries = history.length;
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Take this test')).click();
  svelte.flushSync();
  expect(document.querySelector('[aria-label="Option A"]')).not.toBe(null);
  expect(location.hash).toBe('#/test/xyz');
  expect(history.length).toBe(entries);
});

it('reads capitals in a link as a slip when only an older generator’s test was started under them', async () => {
  await open('#/test/XyZ', { begun: [{ seed: 'XyZ', date: 1000, generator: GENERATOR - 1 }] });
  expect(location.hash).toBe('#/test/xyz');
});

it('keeps the capitals of a link that names a generator, since a retyped link would not', async () => {
  await open(`#/test/AbC/${GENERATOR}`);
  expect(document.body.textContent).toContain('Someone shared test AbC with you');
  const entries = history.length;
  tapButton('Take this test');
  expect(state.store.test.seed).toBe('AbC');
  expect(location.hash).toBe('#/test/AbC');
  expect(history.length).toBe(entries); // Back doesn't stop on the same test twice
});

it('keeps the capitals of a link to another generator’s test', async () => {
  await open(`#/test/AbC/${GENERATOR - 1}`);
  expect(location.hash).toBe(`#/test/AbC/${GENERATOR - 1}`);
  expect(document.body.textContent).toContain('Someone shared test AbC with you');
});

it('keeps an invitation to another generator’s test open when another tab replaces your test with the same seed', async () => {
  const finished = { ...aTest(), started: 1000, finished: 5000 };
  const hash = `#/test/abc/${GENERATOR - 1}`;
  await open(hash, { test: finished, history: [reviewable('abc', 1000, 5000)] });
  otherTabUpdates({ test: { ...aTest(), seed: 'def', started: 9000 } });
  expect(state.store.test.seed).toBe('def');
  expect(location.hash).toBe(hash);
  expect(document.body.textContent).toContain('different version');
});
