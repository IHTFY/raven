// @ts-nocheck -- existing strict-lint exception, tracked in #99
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const add = window.addEventListener.bind(window);
const listeners = [];

async function loadRouter(hash = '') {
  for (const [type, listener, options] of listeners.splice(0)) window.removeEventListener(type, listener, options);
  vi.resetModules();
  history.replaceState(null, '', hash ? `/${hash}` : '/');
  return import('../src/lib/router.svelte.js');
}

beforeEach(() => {
  history.replaceState(null, '', '/');
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type === 'hashchange' || type === 'popstate') listeners.push([type, listener, options]);
    return add(type, listener, options);
  });
});

afterEach(() => {
  for (const [type, listener, options] of listeners.splice(0)) window.removeEventListener(type, listener, options);
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Each test loads a fresh router; one left watching must not hand its wrappers to the next.
  delete history.back;
  delete history.go;
});

describe('router and #google_vignette', () => {
  it('strips a leftover #google_vignette at startup and opens Home', async () => {
    const { route } = await loadRouter('#google_vignette');
    expect(location.hash).toBe('');
    expect(route.path).toEqual([]);
  });

  it('keeps ordinary hash routes at startup', async () => {
    const { route } = await loadRouter('#/test/abc');
    expect(location.hash).toBe('#/test/abc');
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('ignores #google_vignette on hashchange and popstate while an ad break is active', async () => {
    const { route, setAdBreak } = await loadRouter('#/test/abc');
    setAdBreak(true);
    expect(route.path).toEqual(['test', 'abc']);
    location.hash = 'google_vignette';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(location.hash).toBe('#google_vignette');
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('replaces a stale #google_vignette on popstate and hashchange when no ad break is active', async () => {
    const { route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/?adtest=on#google_vignette');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(location.search).toBe('?adtest=on');
    expect(location.hash).toBe('#/test/abc');
    expect(route.path).toEqual(['test', 'abc']);

    const { route: homeRoute } = await loadRouter('');
    history.replaceState(null, '', '/?adtest=on#google_vignette');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(location.search).toBe('?adtest=on');
    expect(location.hash).toBe('');
    expect(homeRoute.path).toEqual([]);
  });

  it('updates route on popstate when stepping back to a real route', async () => {
    const { route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(route.path).toEqual([]);
  });

  it('reuses a stale #google_vignette entry for the next move, so Back shows each screen once', async () => {
    const { go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(location.hash).toBe('#/test/abc');
    const before = history.length;
    go('practice');
    expect(history.length).toBe(before);
    expect(location.hash).toBe('#/practice');
    expect(route.path).toEqual(['practice']);
    expect(history.state).toBeNull();
    // The entry is an ordinary one again: the next move adds an entry.
    go('test/def');
    expect(history.length).toBe(before + 1);
  });

  it('replaces the current history entry when go() runs over #google_vignette', async () => {
    const { go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const replace = vi.spyOn(history, 'replaceState');
    go('test/def');
    expect(replace).toHaveBeenCalledWith(history.state, '', '#/test/def');
    expect(location.hash).toBe('#/test/def');
    expect(route.path).toEqual(['test', 'def']);
  });

  // Sets up a screen that go() moved to over #google_vignette after afterVignette gave up waiting.
  async function afterTimeout(setUp = () => {}) {
    vi.useFakeTimers();
    const router = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const goSpy = vi.spyOn(history, 'go').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setUp(router);
    router.afterVignette(() => router.go('test/def'), 500);
    vi.advanceTimersByTime(500);
    expect(router.route.path).toEqual(['test', 'def']);
    return { ...router, back, goSpy, forward };
  }

  it('drops a late history.back() or go(-1) from the ad after go() replaced its entry', async () => {
    const { back, goSpy, forward, route } = await afterTimeout();
    history.back();
    history.go(-1);
    expect(back).not.toHaveBeenCalled();
    expect(goSpy).not.toHaveBeenCalled();
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'def']);
    // Other steps pass through.
    history.go(1);
    expect(goSpy).toHaveBeenCalledWith(1);
  });

  it('keeps dropping a late script Back after a real Back press', async () => {
    const { back, route } = await afterTimeout();
    // Browser or phone Back fires popstate without calling history.back().
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(route.path).toEqual(['test', 'abc']);
    history.back();
    expect(back).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('keeps dropping script Backs until LATE_BACK_MS after the break ends', async () => {
    const { LATE_BACK_MS, back, setAdBreak } = await afterTimeout(({ setAdBreak }) => setAdBreak(true));
    const wrapped = history.back;
    vi.advanceTimersByTime(LATE_BACK_MS * 2);
    history.back();
    expect(back).not.toHaveBeenCalled();
    setAdBreak(false);
    vi.advanceTimersByTime(LATE_BACK_MS - 1);
    history.back();
    expect(back).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(history.back).not.toBe(wrapped);
    history.back();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('arms the guard for any go() over #google_vignette, such as a button press while a hidden ad is up', async () => {
    vi.useFakeTimers();
    const { go, route, setAdBreak } = await loadRouter('#/test/abc');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    go('practice');
    history.back();
    expect(back).not.toHaveBeenCalled();
    expect(route.path).toEqual(['practice']);
  });

  it('waits for a script Back off #google_vignette that is still on its way, even one made before afterVignette', async () => {
    vi.useFakeTimers();
    const { LATE_BACK_MS, afterVignette, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    // Google steps Back before afterAd, and the browser takes a while to land.
    history.back();
    const fn = vi.fn(() => go('test/def'));
    afterVignette(fn, 500);
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);
    // Gives up waiting after LATE_BACK_MS when the step never lands.
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    const late = vi.fn();
    afterVignette(late, 500);
    vi.advanceTimersByTime(LATE_BACK_MS - 1);
    expect(late).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('keeps a Back made well before afterAd pending until afterVignette gives up and go() replaces the entry', async () => {
    vi.useFakeTimers();
    const { LATE_BACK_MS, afterVignette, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    // afterAd comes late, so afterVignette outlasts the Back's own expiry.
    vi.advanceTimersByTime(LATE_BACK_MS - 1000);
    afterVignette(() => go('test/def'), 500);
    vi.advanceTimersByTime(LATE_BACK_MS);
    expect(route.path).toEqual(['test', 'def']);
    // The Back lands at last, under the new test: step Forward onto it.
    vi.advanceTimersByTime(LATE_BACK_MS - 1);
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);
  });

  it('keeps a Back made long before afterAd pending while the break is active', async () => {
    vi.useFakeTimers();
    const { LATE_BACK_MS, afterVignette, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    // afterAd only comes after the Back's own expiry.
    vi.advanceTimersByTime(LATE_BACK_MS + 100);
    afterVignette(() => go('test/def'), 500);
    vi.advanceTimersByTime(LATE_BACK_MS);
    expect(route.path).toEqual(['test', 'def']);
    setAdBreak(false);
    vi.advanceTimersByTime(LATE_BACK_MS - 1);
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);
  });

  it('keeps a pending Back until LATE_BACK_MS after the break ends, even when go() timed it just before', async () => {
    vi.useFakeTimers();
    const { LATE_BACK_MS, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    // A button press over a hidden ad moves on while the break is still active.
    go('practice');
    vi.advanceTimersByTime(LATE_BACK_MS - 100);
    setAdBreak(false);
    vi.advanceTimersByTime(LATE_BACK_MS - 1);
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['practice']);
  });

  it('lets a pending Back expire LATE_BACK_MS after the break ends', async () => {
    vi.useFakeTimers();
    const { LATE_BACK_MS, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    go('practice');
    vi.advanceTimersByTime(LATE_BACK_MS * 2);
    setAdBreak(false);
    vi.advanceTimersByTime(LATE_BACK_MS);
    // A Back now is the player's own.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  for (const [name, step] of [
    ['back', () => history.back()],
    ['go', () => history.go(-1)],
  ]) {
    it(`forgets an ad Back whose history.${name}() threw`, async () => {
      vi.useFakeTimers();
      const { go, route, setAdBreak } = await loadRouter('#/test/abc');
      vi.spyOn(history, name).mockImplementation(() => {
        throw new Error('blocked');
      });
      const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
      setAdBreak(true);
      history.replaceState(null, '', '/#google_vignette');
      expect(step).toThrow('blocked');
      go('test/def');
      setAdBreak(false);
      // The player's own Back, soon after the new test starts.
      history.replaceState(null, '', '/#/test/abc');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(forward).not.toHaveBeenCalled();
      expect(route.path).toEqual(['test', 'abc']);
    });
  }

  it('keeps an earlier ad Back on its way when a second one throws', async () => {
    vi.useFakeTimers();
    const { go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back')
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('blocked');
      });
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    expect(() => history.back()).toThrow('blocked');
    go('test/def');
    setAdBreak(false);
    // The first Back lands under the new test: step Forward onto it.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);
  });

  it('keeps an earlier lost ad Back due when it was when a retry throws', async () => {
    vi.useFakeTimers();
    const { LOST_BACK_MS, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back')
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('blocked');
      });
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    vi.advanceTimersByTime(LOST_BACK_MS - 2000);
    expect(() => history.back()).toThrow('blocked');
    vi.advanceTimersByTime(3000);
    go('practice');
    // The first Back was lost, so this Back is the player's own.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('drops an earlier ad Back already past due, though its timer is late, when a retry throws', async () => {
    vi.useFakeTimers();
    const { LOST_BACK_MS, go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back')
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('blocked');
      });
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    // A busy tab: the deadline has passed but its timer hasn't run.
    const start = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(start + LOST_BACK_MS + 1);
    expect(() => history.back()).toThrow('blocked');
    go('practice');
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('steps Forward again when a Back on its way lands under a screen go() already moved to', async () => {
    vi.useFakeTimers();
    const { go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    // A press that moves on before the Back lands.
    go('practice');
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['practice']);
    history.replaceState(null, '', '/#/practice');
    window.dispatchEvent(new PopStateEvent('popstate'));
    // A real Back afterward works.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('takes a pushed move while the ad’s Back is on its way as the new screen, without stepping Forward', async () => {
    vi.useFakeTimers();
    const { go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    go('practice');
    // A second press pushes a new entry; its hashchange is not the ad's Back landing.
    go('test/xyz');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'xyz']);
    // A real Back afterward works.
    history.replaceState(null, '', '/#/practice');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['practice']);
  });

  it('drops a pending step Forward once a new move is pushed, so the next real Back works', async () => {
    vi.useFakeTimers();
    const { go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    go('practice');
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    // A press before the step Forward lands.
    go('test/xyz');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(route.path).toEqual(['test', 'xyz']);
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('shows the screen in the address when a Back press cancels the step Forward', async () => {
    vi.useFakeTimers();
    const { go, route, setAdBreak } = await loadRouter('#/test/abc');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    vi.spyOn(history, 'forward').mockImplementation(() => {});
    setAdBreak(true);
    history.replaceState(null, '', '/#google_vignette');
    history.back();
    go('practice');
    // The ad's Back lands and the router steps Forward, but the player's Back lands instead.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    history.replaceState(null, '', '/#/test/xyz');
    window.dispatchEvent(new PopStateEvent('popstate'));
    vi.advanceTimersByTime(1000);
    expect(location.hash).toBe('#/test/xyz');
    expect(route.path).toEqual(['test', 'xyz']);
  });

  it('watches script Backs from the start of a break and stops once nothing needs it', async () => {
    vi.useFakeTimers();
    const { afterVignette, setAdBreak } = await loadRouter('#/test/abc');
    const origBack = history.back;
    const origGo = history.go;
    setAdBreak(true);
    expect(history.back).not.toBe(origBack);
    setAdBreak(false);
    expect(history.back).toBe(origBack);
    expect(history.go).toBe(origGo);

    // Settled before timeout.
    history.replaceState(null, '', '/#google_vignette');
    afterVignette(() => {}, 500);
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(history.back).toBe(origBack);
    expect(history.go).toBe(origGo);

    // Timed out without calling go().
    history.replaceState(null, '', '/#google_vignette');
    afterVignette(() => {}, 500);
    vi.advanceTimersByTime(500);
    expect(history.back).toBe(origBack);
    expect(history.go).toBe(origGo);
  });
});

describe('afterVignette', () => {
  it('runs synchronously when no #google_vignette is active', async () => {
    const { afterVignette } = await loadRouter('#/test/abc');
    const fn = vi.fn();
    afterVignette(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits for hashchange off #google_vignette, then runs once', async () => {
    const { afterVignette } = await loadRouter('#/test/abc');
    location.hash = 'google_vignette';
    const fn = vi.fn();
    afterVignette(fn, 500);
    expect(fn).not.toHaveBeenCalled();

    // Another hashchange still on #google_vignette does not trigger it.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(fn).not.toHaveBeenCalled();

    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(fn).toHaveBeenCalledTimes(1);

    // Later events do not fire it again.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('settles on popstate off #google_vignette even if hashchange never follows', async () => {
    vi.useFakeTimers();
    const { afterVignette } = await loadRouter('#/test/abc');
    location.hash = 'google_vignette';
    const fn = vi.fn();
    afterVignette(fn, 500);
    expect(fn).not.toHaveBeenCalled();

    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('falls back after the timeout if #google_vignette never leaves', async () => {
    vi.useFakeTimers();
    const { afterVignette } = await loadRouter('#/test/abc');
    location.hash = 'google_vignette';
    const fn = vi.fn();
    afterVignette(fn, 500);
    vi.advanceTimersByTime(499);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
