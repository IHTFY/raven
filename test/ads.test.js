// @vitest-environment happy-dom
// @ts-nocheck -- existing strict-lint exception, tracked in #99
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let added;
const add = window.addEventListener.bind(window);
const listeners = [];

async function loadAds() {
  for (const [type, listener, options] of listeners.splice(0)) window.removeEventListener(type, listener, options);
  vi.resetModules();
  return import('../src/lib/ads.js');
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  added = [];
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type === 'hashchange' || type === 'popstate' || type === 'click') listeners.push([type, listener, options]);
    return add(type, listener, options);
  });
  // Record script tags instead of fetching them.
  vi.spyOn(document.head, 'appendChild').mockImplementation((el) => {
    added.push(el);
    return el;
  });
  window.ihtfyAds = { show: vi.fn() };
});

afterEach(() => {
  for (const [type, listener, options] of listeners.splice(0)) window.removeEventListener(type, listener, options);
  vi.useRealTimers();
  vi.restoreAllMocks();
  // A break left unfinished keeps the router's history.back()/go() wrappers.
  delete history.back;
  delete history.go;
  delete window.ihtfyAds;
  localStorage.clear();
  history.replaceState(null, '', '/');
  // An expiry in the past; happy-dom sometimes keeps an empty cookie after Max-Age=0.
  document.cookie = 'ihtfy-ad-free=; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('showAd', () => {
  it('loads the shared loader once, then hands it each box', async () => {
    const { showAd } = await loadAds();
    const box = document.createElement('div');
    showAd(box, 'a');
    showAd(box, 'b');
    expect(added).toHaveLength(1);
    expect(added[0].src).toBe('https://ihtfy.com/ads/v1.js');
    added[0].dispatchEvent(new Event('load'));
    await tick();
    expect(window.ihtfyAds.show.mock.calls).toEqual([
      [box, 'a'],
      [box, 'b'],
    ]);
  });

  it('loads nothing offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { showAd } = await loadAds();
    showAd(document.createElement('div'), 'a');
    expect(added).toHaveLength(0);
  });

  it('stays quiet when the loader fails, and tries again on the next game over', async () => {
    const { showAd } = await loadAds();
    showAd(document.createElement('div'), 'a');
    added[0].dispatchEvent(new Event('error'));
    await tick();
    expect(window.ihtfyAds.show).not.toHaveBeenCalled();
    showAd(document.createElement('div'), 'b');
    expect(added).toHaveLength(2);
  });
});

describe('loadForBuyer', () => {
  it('loads nothing for a visitor without an ad-free token', async () => {
    const { loadForBuyer } = await loadAds();
    loadForBuyer();
    expect(added).toHaveLength(0);
  });

  it('loads the loader at startup when localStorage holds a token', async () => {
    localStorage.setItem('ihtfy-ad-free', 'token');
    const { loadForBuyer, showAd } = await loadAds();
    loadForBuyer();
    expect(added).toHaveLength(1);
    expect(added[0].src).toBe('https://ihtfy.com/ads/v1.js');
    showAd(document.createElement('div'), 'a');
    expect(added).toHaveLength(1);
  });

  it('loads the loader at startup when only the cookie holds a token', async () => {
    document.cookie = 'ihtfy-ad-free=token';
    const { loadForBuyer } = await loadAds();
    loadForBuyer();
    expect(added).toHaveLength(1);
  });

  it('starts quietly when storage and cookies both throw', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get() {
        throw new Error('denied');
      },
    });
    try {
      const { loadForBuyer } = await loadAds();
      expect(() => loadForBuyer()).not.toThrow();
      expect(added).toHaveLength(0);
    } finally {
      delete document.cookie;
    }
  });
});

describe('showAdAfterInput', () => {
  it('loads nothing until the first tap or key press', async () => {
    const { showAdAfterInput } = await loadAds();
    const box = document.body.appendChild(document.createElement('div'));
    showAdAfterInput(box, 'test/1');
    await tick();
    expect(added).toHaveLength(0);
    dispatchEvent(new Event('pointerdown'));
    await tick();
    expect(added).toHaveLength(1);
    added[0].dispatchEvent(new Event('load'));
    await tick();
    expect(window.ihtfyAds.show.mock.calls).toEqual([[box, 'test/1']]);
    box.remove();
  });

  it('starts at once after an earlier key press', async () => {
    const { showAdAfterInput } = await loadAds();
    dispatchEvent(new Event('keydown'));
    const box = document.body.appendChild(document.createElement('div'));
    showAdAfterInput(box, 'practice/1');
    await tick();
    expect(added).toHaveLength(1);
    box.remove();
  });

  it('skips a box that left the page before the first tap', async () => {
    const { showAdAfterInput } = await loadAds();
    const box = document.body.appendChild(document.createElement('div'));
    showAdAfterInput(box, 'test/1');
    box.remove();
    dispatchEvent(new Event('pointerdown'));
    await tick();
    expect(added).toHaveLength(0);
  });
});

describe('mayBeAdFree', () => {
  it('tells whether this browser holds a token', async () => {
    const { mayBeAdFree } = await loadAds();
    expect(mayBeAdFree()).toBe(false);
    localStorage.setItem('ihtfy-ad-free', 'token');
    expect(mayBeAdFree()).toBe(true);
  });
});

describe('checkPurchase', () => {
  it('resolves at once, loading nothing, for a visitor without a token', async () => {
    const { checkPurchase, holdsToken } = await loadAds();
    await checkPurchase();
    expect(added).toHaveLength(0);
    expect(holdsToken()).toBe(false);
  });

  it('keeps holding the token until the loader rejects it, then stops', async () => {
    localStorage.setItem('ihtfy-ad-free', 'token');
    let answer;
    window.ihtfyAds.adFree = () => new Promise((resolve) => (answer = resolve));
    const { checkPurchase, holdsToken } = await loadAds();
    const done = checkPurchase();
    expect(holdsToken()).toBe(true);
    added[0].dispatchEvent(new Event('load'));
    await tick();
    expect(holdsToken()).toBe(true);
    answer(false);
    await done;
    expect(holdsToken()).toBe(false);
  });

  it('keeps holding the token of a buyer the loader confirms', async () => {
    localStorage.setItem('ihtfy-ad-free', 'token');
    window.ihtfyAds.adFree = async () => true;
    const { checkPurchase, holdsToken } = await loadAds();
    const done = checkPurchase();
    added[0].dispatchEvent(new Event('load'));
    await done;
    expect(holdsToken()).toBe(true);
  });

  it('keeps holding the token when the loader cannot load, and checks again next time', async () => {
    localStorage.setItem('ihtfy-ad-free', 'token');
    const { checkPurchase, holdsToken } = await loadAds();
    const done = checkPurchase();
    added[0].dispatchEvent(new Event('error'));
    await done;
    expect(holdsToken()).toBe(true);
    checkPurchase();
    expect(added).toHaveLength(2);
  });

  it('checks a token restored after the loader rejected the old one', async () => {
    localStorage.setItem('ihtfy-ad-free', 'old');
    window.ihtfyAds.adFree = async () => false;
    const { checkPurchase, holdsToken } = await loadAds();
    const first = checkPurchase();
    added[0].dispatchEvent(new Event('load'));
    await first;
    expect(holdsToken()).toBe(false);
    localStorage.setItem('ihtfy-ad-free', 'restored');
    expect(holdsToken()).toBe(true);
    window.ihtfyAds.adFree = async () => true;
    await checkPurchase();
    expect(holdsToken()).toBe(true);
  });

  it('keeps holding the token when the loader fails to verify it, and checks again next time', async () => {
    localStorage.setItem('ihtfy-ad-free', 'token');
    window.ihtfyAds.adFree = async () => {
      throw new Error('verification failed');
    };
    const { checkPurchase, holdsToken } = await loadAds();
    const done = checkPurchase();
    added[0].dispatchEvent(new Event('load'));
    await expect(done).resolves.toBeUndefined();
    expect(holdsToken()).toBe(true);
    window.ihtfyAds.adFree = async () => false;
    await checkPurchase();
    expect(holdsToken()).toBe(false);
  });

  it('counts every cookie of that name, as the loader does', async () => {
    document.cookie = 'ihtfy-ad-free=stale';
    window.ihtfyAds.adFree = async () => false;
    const { checkPurchase, holdsToken } = await loadAds();
    const first = checkPurchase();
    added[0].dispatchEvent(new Event('load'));
    await first;
    expect(holdsToken()).toBe(false);
    // A second cookie of the same name (another path) now backs the first.
    vi.spyOn(document, 'cookie', 'get').mockReturnValue('ihtfy-ad-free=stale; ihtfy-ad-free=valid');
    expect(holdsToken()).toBe(true);
  });

  it('keeps a newer rejection when an older check settles after it', async () => {
    localStorage.setItem('ihtfy-ad-free', 'one');
    const answers = [];
    window.ihtfyAds.adFree = () => new Promise((resolve) => answers.push(resolve));
    const { checkPurchase, holdsToken } = await loadAds();
    const older = checkPurchase();
    added[0].dispatchEvent(new Event('load'));
    await tick();
    localStorage.setItem('ihtfy-ad-free', 'two');
    const newer = checkPurchase();
    await tick();
    answers[1](false);
    await newer;
    answers[0](false);
    await older;
    expect(holdsToken()).toBe(false);
  });
});

describe('full-screen ad breaks', () => {
  function breakLoader({ ready = true } = {}) {
    const ads = { calls: [], ready, ask: null, finish: null };
    window.ihtfyAds = {
      show: (_, key) => ads.calls.push(key),
      prepareBreaks: (options) => ads.calls.push(options),
      breakReady: () => ads.ready,
      adBreak: (options) => {
        ads.ask = options;
        return new Promise((resolve) => (ads.finish = resolve));
      },
    };
    return ads;
  }

  function game(here = () => true) {
    const log = [];
    return {
      log,
      here,
      pause: () => log.push('pause'),
      resume: () => log.push('resume'),
      go: () => log.push('go'),
    };
  }

  function clickInApp(button = true) {
    const event = new Event('click', { cancelable: true });
    const target = { closest: (selector) => (selector === '#app' || button ? {} : null) };
    Object.defineProperty(event, 'target', { value: target });
    let received = true;
    event.stopPropagation = () => (received = false);
    dispatchEvent(event);
    expect(event.defaultPrevented).toBe(!received);
    return received;
  }

  it('prepares muted full-screen ads before showing the first box', async () => {
    const ads = breakLoader();
    const { showAd } = await loadAds();
    showAd(document.createElement('div'), 'a');
    added[0].dispatchEvent(new Event('load'));
    await tick();
    expect(ads.calls).toEqual([{ sound: false }, 'a']);
  });

  it('stays quiet when a blocker serves an empty loader script and retries on the next request', async () => {
    const { showAd } = await loadAds();
    delete window.ihtfyAds;
    const firstBox = document.createElement('div');
    showAd(firstBox, 'a');
    const removeSpy = vi.spyOn(added[0], 'remove');
    added[0].dispatchEvent(new Event('load'));
    await tick();
    expect(removeSpy).toHaveBeenCalledTimes(1);

    const secondBox = document.createElement('div');
    const show = vi.fn();
    showAd(secondBox, 'b');
    expect(added).toHaveLength(2);
    window.ihtfyAds = { show };
    added[1].dispatchEvent(new Event('load'));
    await tick();
    expect(show.mock.calls).toEqual([[secondBox, 'b']]);
  });

  it("never prepares full-screen ads during a buyer's startup load", async () => {
    const ads = breakLoader();
    localStorage.setItem('ihtfy-ad-free', 'token');
    const { loadForBuyer } = await loadAds();
    loadForBuyer();
    added[0].dispatchEvent(new Event('load'));
    await tick();
    expect(ads.calls).toEqual([]);
  });

  it('starts the next test at once with no loader, an older one, or no ad ready', async () => {
    const { breakDue, breakThen } = await loadAds();
    for (const loader of [undefined, { show() {} }, { breakReady: () => false, adBreak: () => Promise.resolve(false) }]) {
      window.ihtfyAds = loader;
      const g = game();
      breakThen(g);
      expect(breakDue()).toBe(false);
      expect(g.log).toEqual(['go']);
    }
  });

  it('never asks for a break when the browser holds an ad-free token', async () => {
    const ads = breakLoader({ ready: true });
    const { breakDue, breakThen } = await loadAds();
    expect(breakDue()).toBe(true);
    localStorage.setItem('ihtfy-ad-free', 'token');
    expect(breakDue()).toBe(false);
    const g = game();
    breakThen(g);
    expect(ads.ask).toBeNull();
    expect(g.log).toEqual(['go']);
  });

  it('requests a next-test break, pauses, resumes, and moves on once', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    breakThen(g);
    expect(ads.ask.type).toBe('next');
    expect(ads.ask.name).toBe('next-test');
    expect(g.log).toEqual([]);
    ads.ask.beforeAd();
    expect(g.log).toEqual(['pause']);
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    expect(g.log).toEqual(['pause', 'resume', 'go']);
  });

  it('moves on without pausing when no ad shows', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    ads.finish(false);
    await tick();
    expect(g.log).toEqual(['go']);
  });

  it('lets a later button press take over if the ad does not cover the game', async () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    expect(clickInApp()).toBe(false);
    ads.ask.beforeAd();
    now = 6900;
    expect(clickInApp()).toBe(false);
    now = 7000;
    clickInApp(false);
    expect(g.log).toEqual(['pause']);
    expect(clickInApp(true)).toBe(true);
    expect(g.log).toEqual(['pause', 'resume']);
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    expect(g.log).toEqual(['pause', 'resume']);
    ads.ready = false;
    breakThen(g);
    expect(g.log).toEqual(['pause', 'resume', 'go']);
  });

  it('refuses the ad when the player left before beforeAd', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const g = game(() => false);
    breakThen(g);
    expect(clickInApp()).toBe(true);
    expect(ads.ask.beforeAd()).toBe(false);
    ads.finish(false);
    await tick();
    expect(g.log).toEqual([]);
    expect(clickInApp()).toBe(true);
  });

  it('waits for #google_vignette to step back after afterAd before calling go', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    history.replaceState(null, '', '/#/test/abc');
    const g = game();
    breakThen(g);
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    expect(g.log).toEqual(['pause', 'resume']);
    // Stray clicks inside #app stay blocked while waiting for history.back() to land.
    expect(clickInApp()).toBe(false);

    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(g.log).toEqual(['pause', 'resume', 'go']);
    expect(clickInApp()).toBe(true);
  });

  it('skips go if the player navigated away when #google_vignette steps back', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    onResults = false;
    history.replaceState(null, '', '/');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(g.log).toEqual(['pause', 'resume']);
  });

  it('still moves on after timeout if #google_vignette never steps back', async () => {
    vi.useFakeTimers();
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    ads.ask.afterAd();
    ads.finish(true);
    expect(g.log).toEqual(['pause', 'resume']);
    vi.advanceTimersByTime(500);
    expect(g.log).toEqual(['pause', 'resume', 'go']);
  });

  it('lets clicks on the destination screen through at once after leaving Results mid-ad', async () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    ads.ask.beforeAd();
    expect(clickInApp()).toBe(false);

    // Player leaves Results before AD_COVERS_MS has passed; clicks on the new screen work at once.
    onResults = false;
    now = 5100;
    expect(clickInApp()).toBe(true);
    expect(g.log).toEqual(['pause', 'resume']);
    // Another click immediately afterward also passes through, and late afterAd does not call go().
    expect(clickInApp()).toBe(true);
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    expect(g.log).toEqual(['pause', 'resume']);
  });

  it('runs afterBreak right away when idle, or waits for break and #google_vignette to clear', async () => {
    const ads = breakLoader();
    const { afterBreak, breakThen } = await loadAds();
    history.replaceState(null, '', '/#/test/abc');

    const immediate = vi.fn();
    afterBreak(immediate);
    expect(immediate).toHaveBeenCalledTimes(1);

    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    ads.ask.beforeAd();
    location.hash = 'google_vignette';

    const deferred = vi.fn();
    afterBreak(deferred);
    expect(deferred).not.toHaveBeenCalled();

    // Another tab replaces the test (so here() turns false) while the ad is still showing.
    onResults = false;
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    expect(deferred).not.toHaveBeenCalled();

    // Once Google steps Back off #google_vignette, the deferred handoff runs.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(deferred).toHaveBeenCalledTimes(1);
    expect(g.log).toEqual(['pause', 'resume']);
  });

  it('moves on when the loader throws instead of answering', async () => {
    const ads = breakLoader();
    window.ihtfyAds.adBreak = () => {
      throw new Error('broken loader');
    };
    const { afterBreak, breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    await tick();
    expect(g.log).toEqual(['go']);
    expect(clickInApp()).toBe(true);
    const fn = vi.fn();
    afterBreak(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(ads.ask).toBeNull();
  });

  it('moves on without the ad when the loader never answers, and refuses a late start', async () => {
    vi.useFakeTimers();
    const ads = breakLoader();
    const { afterBreak, breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    expect(clickInApp()).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(g.log).toEqual(['go']);
    expect(clickInApp()).toBe(true);
    const fn = vi.fn();
    afterBreak(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(ads.ask.beforeAd()).toBe(false);
    ads.ask.afterAd();
    ads.finish(false);
    await vi.runAllTimersAsync();
    expect(g.log).toEqual(['go']);
  });

  it('skips the move when the player left before the loader gave up answering', async () => {
    vi.useFakeTimers();
    breakLoader();
    const { breakThen } = await loadAds();
    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    onResults = false;
    vi.advanceTimersByTime(2000);
    expect(g.log).toEqual([]);
  });

  it('stops blocking script Backs soon after the ad ends, even if the loader never settles', async () => {
    vi.useFakeTimers();
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { go, LATE_BACK_MS } = await import('../src/lib/router.svelte.js');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    history.replaceState(null, '', '/#/test/abc');
    breakThen(game());
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    now = 7000;
    go('practice');
    ads.ask.afterAd();
    await vi.advanceTimersByTimeAsync(0);
    history.back();
    expect(back).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000 + LATE_BACK_MS);
    history.back();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('refuses the ad when the player buys ad-free before it starts', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const g = game();
    breakThen(g);
    localStorage.setItem('ihtfy-ad-free', 'token');
    expect(ads.ask.beforeAd()).toBe(false);
    ads.finish(false);
    await tick();
    expect(g.log).toEqual(['go']);
    expect(clickInApp()).toBe(true);
  });

  it('releases waiting handoffs when the player leaves with Back before the ad starts', async () => {
    const ads = breakLoader();
    const { afterBreak, breakThen } = await loadAds();
    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    const fn = vi.fn();
    afterBreak(fn);
    expect(Object.hasOwn(history, 'back')).toBe(true);
    onResults = false;
    window.dispatchEvent(new PopStateEvent('popstate'));
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
    // The loader has not answered, but no ad can come now: the router stops watching for its Back.
    expect(Object.hasOwn(history, 'back')).toBe(false);
    expect(ads.ask.beforeAd()).toBe(false);
    ads.finish(false);
    await tick();
    expect(g.log).toEqual([]);
  });

  it('keeps blocking clicks when another tab replaces the test during the ad, then hands over once it ends', async () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { afterBreak, breakThen } = await loadAds();
    let current = true;
    const g = { ...game(() => current), onScreen: () => true };
    breakThen(g);
    ads.ask.beforeAd();
    const handoff = vi.fn();
    afterBreak(handoff);
    // Another tab's new test: Results stays on screen as a past result.
    current = false;
    now = 6000;
    expect(clickInApp(false)).toBe(false);
    expect(clickInApp(true)).toBe(false);
    // Past the time an ad covers the page, a tap off a button goes through and ends nothing.
    now = 8000;
    expect(clickInApp(false)).toBe(true);
    expect(handoff).not.toHaveBeenCalled();
    ads.ask.afterAd();
    ads.finish(true);
    await tick();
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(g.log).toEqual(['pause', 'resume']);
  });

  it('lets the player’s Back work once a hidden ad’s lost Back has had time, even if the loader never answers', async () => {
    vi.useFakeTimers();
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { go, route } = await import('../src/lib/router.svelte.js');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    history.replaceState(null, '', '/#/test/abc');
    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    // The ad steps Back, but that Back never lands; then the ad hides and the player opens Practice.
    history.back();
    now = 7000;
    clickInApp(true);
    onResults = false;
    go('practice');
    vi.advanceTimersByTime(60000);
    // The player's own Back.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('still drops a hidden ad’s late Back when the loader finishes long after the player moved on', async () => {
    vi.useFakeTimers();
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { go } = await import('../src/lib/router.svelte.js');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    history.replaceState(null, '', '/#/test/abc');
    let onResults = true;
    breakThen(game(() => onResults));
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    now = 7000;
    clickInApp(true);
    onResults = false;
    go('practice');
    vi.advanceTimersByTime(12000);
    ads.ask.afterAd();
    ads.finish(true);
    await vi.advanceTimersByTimeAsync(2000);
    history.back();
    expect(back).not.toHaveBeenCalled();
    expect(location.hash).toBe('#/practice');
  });

  it('drops the ad’s late Back after a button press over its entry until the ad has finished', async () => {
    vi.useFakeTimers();
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { go, LATE_BACK_MS } = await import('../src/lib/router.svelte.js');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    history.replaceState(null, '', '/#/test/abc');
    let onResults = true;
    const g = game(() => onResults);
    breakThen(g);
    ads.ask.beforeAd();
    location.hash = 'google_vignette';
    // The ad hid; the player opens Practice.
    now = 7000;
    clickInApp(true);
    onResults = false;
    go('practice');
    vi.advanceTimersByTime(LATE_BACK_MS * 2);
    history.back();
    expect(back).not.toHaveBeenCalled();
    ads.ask.afterAd();
    ads.finish(true);
    await vi.advanceTimersByTimeAsync(0);
    history.back();
    expect(back).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LATE_BACK_MS);
    history.back();
    expect(back).toHaveBeenCalledTimes(1);
    expect(location.hash).toBe('#/practice');
  });

  it('replaces the ad’s old entry when the player returns to it after leaving, and still drops its late Back', async () => {
    vi.useFakeTimers();
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { LATE_BACK_MS, route } = await import('../src/lib/router.svelte.js');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const step = (hash) => {
      history.replaceState(null, '', `/${hash}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    step('#/test/abc');
    breakThen(game(() => route.path[0] === 'test'));
    ads.ask.beforeAd();
    step('#google_vignette');
    // Back twice, then Forward twice, before the loader answers.
    step('#/test/abc');
    step('#/practice');
    step('#/test/abc');
    step('#google_vignette');
    expect(location.hash).toBe('#/test/abc');
    expect(route.path).toEqual(['test', 'abc']);
    // However long the loader takes, the ad's Back must not undo a move.
    vi.advanceTimersByTime(LATE_BACK_MS * 2);
    history.back();
    expect(back).not.toHaveBeenCalled();
    ads.ask.afterAd();
    ads.finish(true);
    await vi.advanceTimersByTimeAsync(LATE_BACK_MS);
    history.back();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('keeps the entry of the next ad after the player left an earlier one', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { route } = await import('../src/lib/router.svelte.js');
    const step = (hash) => {
      history.replaceState(null, '', `/${hash}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    step('#/test/abc');
    breakThen(game(() => route.path[0] === 'test'));
    ads.ask.beforeAd();
    step('#google_vignette');
    step('#/practice');
    step('#/test/abc');
    breakThen(game(() => route.path[0] === 'test'));
    ads.ask.beforeAd();
    step('#google_vignette');
    expect(location.hash).toBe('#google_vignette');
    // End the second ad so its click blocker does not outlive this test.
    step('#/practice');
  });

  it('leaves an entry the ad adds after the player left for the ad to step off', async () => {
    const ads = breakLoader();
    const { breakThen } = await loadAds();
    const { route } = await import('../src/lib/router.svelte.js');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const step = (hash) => {
      history.replaceState(null, '', `/${hash}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    step('#/test/abc');
    breakThen(game(() => route.path[0] === 'test'));
    ads.ask.beforeAd();
    step('#/practice');
    step('#google_vignette');
    expect(location.hash).toBe('#google_vignette');
    history.back();
    expect(back).toHaveBeenCalledTimes(1);
  });
});
