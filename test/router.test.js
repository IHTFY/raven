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

  it('replaces the current history entry when go() runs over #google_vignette without arming the late-Back guard', async () => {
    const { go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const replace = vi.spyOn(history, 'replaceState');
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    go('test/def');
    expect(replace).toHaveBeenCalledWith(history.state, '', '#/test/def');
    expect(location.hash).toBe('#/test/def');
    expect(route.path).toEqual(['test', 'def']);

    // Direct go() outside an afterVignette timeout never arms lateBack.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('absorbs a late history.back() onto the pre-ad route after an afterVignette timeout', async () => {
    vi.useFakeTimers();
    const { afterVignette, go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    const origBack = history.back;

    afterVignette(() => go('test/def'), 500);
    vi.advanceTimersByTime(500);
    expect(route.path).toEqual(['test', 'def']);

    // Late programmatic Back lands on #/test/abc: keep ['test', 'def'] and step forward once (ignoring queued hashchange).
    history.back();
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);

    // history.forward() lands back on #/test/def and clears the one-shot guard.
    history.replaceState(null, '', '/#/test/def');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(route.path).toEqual(['test', 'def']);
    expect(history.back).toBe(origBack);

    // The player's own Back immediately afterward is allowed through.
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('absorbs a late history.go(-1) onto the pre-ad route after an afterVignette timeout', async () => {
    vi.useFakeTimers();
    const { afterVignette, go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    const origGo = history.go;

    afterVignette(() => go('test/def'), 500);
    vi.advanceTimersByTime(500);
    expect(route.path).toEqual(['test', 'def']);

    history.go(-1);
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);

    history.replaceState(null, '', '/#/test/def');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(history.go).toBe(origGo);
  });

  it('lets a real user Back press through immediately after an afterVignette timeout', async () => {
    vi.useFakeTimers();
    const { afterVignette, go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    const origBack = history.back;

    afterVignette(() => go('test/def'), 500);
    vi.advanceTimersByTime(500);
    expect(route.path).toEqual(['test', 'def']);

    // Browser/phone Back fires popstate without invoking window.history.back().
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
    expect(history.back).toBe(origBack);
  });

  it('expires the late-Back guard after LATE_BACK_MS if no late Back arrives', async () => {
    vi.useFakeTimers();
    const { LATE_BACK_MS, afterVignette, go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    const origBack = history.back;

    afterVignette(() => go('test/def'), 500);
    vi.advanceTimersByTime(500);

    vi.advanceTimersByTime(LATE_BACK_MS);
    expect(history.back).toBe(origBack);
    history.back();
    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).not.toHaveBeenCalled();
    expect(route.path).toEqual(['test', 'abc']);
  });

  it('absorbs a history.back() called just before the afterVignette timeout whose popstate lands after it', async () => {
    vi.useFakeTimers();
    const { afterVignette, go, route } = await loadRouter('#/test/abc');
    history.replaceState(null, '', '/#google_vignette');
    const forward = vi.spyOn(history, 'forward').mockImplementation(() => {});
    const origBack = history.back;

    afterVignette(() => go('test/def'), 500);
    // Google calls history.back() at 490 ms, but the browser traversal lands after the 500 ms fallback.
    vi.advanceTimersByTime(490);
    history.back();
    vi.advanceTimersByTime(10);
    expect(route.path).toEqual(['test', 'def']);

    history.replaceState(null, '', '/#/test/abc');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(forward).toHaveBeenCalledTimes(1);
    expect(route.path).toEqual(['test', 'def']);

    history.replaceState(null, '', '/#/test/def');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(history.back).toBe(origBack);
  });

  it('restores history wrappers when afterVignette settles without arming lateBack', async () => {
    vi.useFakeTimers();
    const { afterVignette } = await loadRouter('#/test/abc');
    const origBack = history.back;
    const origGo = history.go;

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
