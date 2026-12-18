/** Hash routes like #/test/abc123, so links can be shared and Back works. */

// A full-screen ad adds #google_vignette to the address while it shows and steps Back off it as it closes.
export const AD_HASH = '#google_vignette';

// How long after replacing a lingering #google_vignette entry to absorb a late history.back() from the ad.
export const LATE_BACK_MS = 3000;

// A reload or restored tab can bring #google_vignette back with no ad up; strip it before routing.
if (location.hash === AD_HASH) {
  history.replaceState(history.state, '', location.pathname + location.search);
}

const parse = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
const samePath = (a, b) => a.length === b.length && a.every((part, i) => part === b[i]);

export const route = $state({ path: parse() });

const routeHash = () => (route.path.length ? `#/${route.path.join('/')}` : location.pathname + location.search);

let adBreakActive = false;
let vignetteWaiters = 0;
let inVignetteFallback = false;

/** Notes whether a full-screen ad break is active, so stale #google_vignette history entries can be stripped. */
export const setAdBreak = (active) => {
  adBreakActive = Boolean(active);
};

// If go() had to replace #google_vignette during an afterVignette timeout before Google's history.back() landed,
// that late programmatic Back would step onto the screen underneath. Watch history.back()/go(-1) while waiting
// in afterVignette and during the lateBack window so only a script Back is bounced forward once while a real
// user Back press navigates normally.
let lateBack = null;
let restoreHistory = null;
let pendingScriptBack = false;
let pendingScriptTimer = null;

const stopWatchingIfIdle = () => {
  if (!lateBack && !vignetteWaiters && !inVignetteFallback) {
    clearTimeout(pendingScriptTimer);
    pendingScriptTimer = null;
    pendingScriptBack = false;
    restoreHistory?.();
  }
};

const clearLateBack = () => {
  if (!lateBack) return;
  clearTimeout(lateBack.timer);
  clearTimeout(lateBack.scriptTimer);
  lateBack = null;
  stopWatchingIfIdle();
};

const watchScriptBack = () => {
  if (restoreHistory) return;
  const origBackDesc = Object.getOwnPropertyDescriptor(history, 'back');
  const origGoDesc = Object.getOwnPropertyDescriptor(history, 'go');
  const origBack = history.back;
  const origGo = history.go;
  const mark = () => {
    if (lateBack) {
      if (lateBack.restoring) return;
      lateBack.scriptBack = true;
      clearTimeout(lateBack.scriptTimer);
      lateBack.scriptTimer = setTimeout(() => {
        if (lateBack) lateBack.scriptBack = false;
      }, 1000);
      return;
    }
    if (!vignetteWaiters) return;
    pendingScriptBack = true;
    clearTimeout(pendingScriptTimer);
    pendingScriptTimer = setTimeout(() => {
      pendingScriptBack = false;
      pendingScriptTimer = null;
    }, 1000);
  };
  const wrappedBack = function back(...args) {
    mark();
    return origBack.apply(this, args);
  };
  const wrappedGo = function go(...args) {
    if (Math.trunc(Number(args[0])) === -1) mark();
    return origGo.apply(this, args);
  };
  const restore = () => {
    restoreHistory = null;
    if (history.back === wrappedBack) {
      if (origBackDesc) Object.defineProperty(history, 'back', origBackDesc);
      else delete history.back;
    }
    if (history.go === wrappedGo) {
      if (origGoDesc) Object.defineProperty(history, 'go', origGoDesc);
      else delete history.go;
    }
  };
  try {
    history.back = wrappedBack;
    history.go = wrappedGo;
    restoreHistory = restore;
  } catch {
    restore();
  }
};

const sync = () => {
  if (location.hash === AD_HASH) {
    if (!adBreakActive && !vignetteWaiters) {
      clearLateBack();
      history.replaceState(history.state, '', routeHash());
    }
    return;
  }
  const next = parse();
  if (lateBack) {
    if (samePath(next, lateBack.to)) {
      if (lateBack.restoring) clearLateBack();
      return;
    }
    if (samePath(next, lateBack.from) && lateBack.scriptBack) {
      if (!lateBack.restoring) {
        lateBack.restoring = true;
        clearTimeout(lateBack.timer);
        clearTimeout(lateBack.scriptTimer);
        lateBack.timer = setTimeout(clearLateBack, 1000);
        history.forward();
      }
      return;
    }
    clearLateBack();
  }
  if (!samePath(route.path, next)) route.path = next;
};

addEventListener('hashchange', sync);
addEventListener('popstate', sync);

// Set the route right away too, so a state change and its new route render together.
// `replace` swaps the current history entry, for a move the player didn't make (Back skips it).
// Navigating while #google_vignette is still in the address replaces it so Back never lands on it.
export const go = (path = '', { replace = false } = {}) => {
  clearLateBack();
  const from = [...route.path];
  const replacingVignette = location.hash === AD_HASH;
  if (replace || replacingVignette) history.replaceState(history.state, '', `#/${path}`);
  else location.hash = `/${path}`;
  const next = parse();
  if (!samePath(route.path, next)) route.path = next;
  if (inVignetteFallback && replacingVignette && !samePath(from, next)) {
    const hadScriptBack = pendingScriptBack;
    clearTimeout(pendingScriptTimer);
    pendingScriptTimer = null;
    pendingScriptBack = false;
    lateBack = {
      from,
      to: next,
      restoring: false,
      scriptBack: hadScriptBack,
      scriptTimer: hadScriptBack
        ? setTimeout(() => {
            if (lateBack) lateBack.scriptBack = false;
          }, 1000)
        : null,
      timer: setTimeout(clearLateBack, LATE_BACK_MS),
    };
    watchScriptBack();
  }
};

/**
 * Runs `fn` once any #google_vignette entry has been stepped off, or right away when none is active.
 * Gives up waiting after `timeoutMs` so the game never hangs if the ad does not call history.back().
 */
export function afterVignette(fn, timeoutMs = 500) {
  if (location.hash !== AD_HASH) return fn();
  let done = false;
  let settleTimer;
  vignetteWaiters += 1;
  watchScriptBack();
  const finish = (timedOut = false) => {
    if (done) return;
    done = true;
    vignetteWaiters -= 1;
    clearTimeout(timer);
    clearTimeout(settleTimer);
    removeEventListener('hashchange', onHash);
    removeEventListener('popstate', onPop);
    if (!timedOut) {
      stopWatchingIfIdle();
      return fn();
    }
    const prev = inVignetteFallback;
    inVignetteFallback = true;
    try {
      fn();
    } finally {
      inVignetteFallback = prev;
      stopWatchingIfIdle();
    }
  };
  const onHash = () => {
    if (location.hash !== AD_HASH) finish();
  };
  const onPop = () => {
    if (location.hash !== AD_HASH) settleTimer ??= setTimeout(() => finish(), 0);
  };
  const timer = setTimeout(() => finish(true), timeoutMs);
  addEventListener('hashchange', onHash);
  addEventListener('popstate', onPop);
}

export const shareUrl = (seed) => `${location.origin}${location.pathname}#/test/${seed}`;
