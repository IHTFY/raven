// @vitest-environment happy-dom
// @ts-nocheck -- Existing JS file; tracked in the strict-lint issue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let added;

async function loadAds() {
  vi.resetModules();
  return import('../src/lib/ads.js');
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  added = [];
  // Record script tags instead of fetching them.
  vi.spyOn(document.head, 'appendChild').mockImplementation((el) => {
    added.push(el);
    return el;
  });
  window.ihtfyAds = { show: vi.fn() };
});

afterEach(() => {
  vi.restoreAllMocks();
  delete window.ihtfyAds;
  localStorage.clear();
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
