// @ts-nocheck -- existing strict-lint exception, tracked in #99
/** Hash routes like #/test/abc123, so links can be shared and Back works. */

import { GENERATOR } from './engine/generate.js';

// A full-screen ad adds #google_vignette to the address while it shows and steps Back off it as it closes.
export const AD_HASH = '#google_vignette';

// How long after an ad break to drop a late history.back() from the ad, once its entry has been replaced.
export const LATE_BACK_MS = 3000;

// A Back on its way lands within moments. While a break is active, one that hasn't landed this long
// after its latest timing is taken as lost, even if the loader never answers.
export const LOST_BACK_MS = 10000;

// A reload or restored tab can bring #google_vignette back with no ad up; strip it before routing.
if (location.hash === AD_HASH) {
  history.replaceState(history.state, '', location.pathname + location.search);
}

const parse = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
const samePath = (a, b) => a.length === b.length && a.every((part, i) => part === b[i]);

export const route = $state({ path: parse() });

const routeHash = () => (route.path.length ? `#/${route.path.join('/')}` : location.pathname + location.search);

let adBreakActive = false;
// Whether the active break's ad has added its #google_vignette entry, and whether the player has
// since moved on from the ad, which makes that entry an old one though the loader hasn't answered yet.
let adEntrySeen = false;
let adEntryOld = false;
let vignetteWaiters = 0;

// Google's ad pushes #google_vignette and steps Back off it as it closes. Its Back can come late, after
// the game has already moved on, and would then undo the move. Two rules keep it from doing that:
// - While a script Back off #google_vignette is still on its way (`pendingBack`), afterVignette keeps
//   waiting for it. If go() has to replace the entry anyway, the Back lands on the screen underneath,
//   and the router steps Forward again at once (`bounce`). `pendingBack` lasts until its Back lands,
//   or LATE_BACK_MS after the latest of the call, the end of the break, the last afterVignette giving
//   up, and go() replacing the entry. While the break is active or an afterVignette waits, that becomes
//   LOST_BACK_MS, so a Back that never lands can't turn the player's own Back into Forward for good.
// - Once a #google_vignette entry has been replaced, by go() or while its ad may still be running, any
//   later script Back (history.back() or go(-1)) is dropped until LATE_BACK_MS after the break ends
//   (`guard`). The player's own Back presses don't call those functions, so they always work.
let pendingBack = null;
let bounce = null;
let guard = null;
let restoreHistory = null;

// Marks a history entry that was a stale #google_vignette, so the next go() reuses it instead of
// leaving two entries for the same screen.
const REUSE = 'ravenStaleAdEntry';

const stopWatchingIfIdle = () => {
  if (!adBreakActive && !vignetteWaiters && !pendingBack && !bounce && !guard) restoreHistory?.();
};

const clearPendingBack = () => {
  if (!pendingBack) return;
  clearTimeout(pendingBack.timer);
  pendingBack = null;
  stopWatchingIfIdle();
};

const expirePendingBackIn = (ms) => {
  clearTimeout(pendingBack.timer);
  pendingBack.due = performance.now() + ms;
  pendingBack.timer = setTimeout(clearPendingBack, ms);
};

const timePendingBack = () => {
  if (pendingBack) expirePendingBackIn(adBreakActive || vignetteWaiters ? LOST_BACK_MS : LATE_BACK_MS);
};

const clearBounce = () => {
  if (!bounce) return;
  clearTimeout(bounce.timer);
  bounce = null;
  stopWatchingIfIdle();
};

const clearGuard = () => {
  if (!guard) return;
  clearTimeout(guard.timer);
  guard = null;
  stopWatchingIfIdle();
};

// The guard lasts until LATE_BACK_MS after the later of its arming and the end of the break.
const timeGuard = () => {
  clearTimeout(guard.timer);
  guard.timer = adBreakActive ? null : setTimeout(clearGuard, LATE_BACK_MS);
};

const armGuard = () => {
  watchScriptBack();
  guard ??= { timer: null };
  timeGuard();
};

const watchScriptBack = () => {
  if (restoreHistory) return;
  const origBackDesc = Object.getOwnPropertyDescriptor(history, 'back');
  const origGoDesc = Object.getOwnPropertyDescriptor(history, 'go');
  const origBack = history.back;
  const origGo = history.go;
  const scriptBack = (self, step, args) => {
    let record = null;
    const earlier = pendingBack;
    if (location.hash === AD_HASH) {
      clearTimeout(pendingBack?.timer);
      record = pendingBack = { to: null, timer: null, due: 0 };
      timePendingBack();
    } else if (guard) return;
    try {
      return step.apply(self, args);
    } catch (error) {
      // This Back never left, so only an earlier one can still be on its way, due when it was before.
      if (record && pendingBack === record) {
        clearTimeout(record.timer);
        pendingBack = earlier;
        const left = earlier ? earlier.due - performance.now() : 0;
        if (left > 0) expirePendingBackIn(left);
        else clearPendingBack();
      }
      throw error;
    }
  };
  const wrappedBack = function back(...args) {
    return scriptBack(this, origBack, args);
  };
  const wrappedGo = function go(...args) {
    if (Math.trunc(Number(args[0])) !== -1) return origGo.apply(this, args);
    return scriptBack(this, origGo, args);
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

/** Notes whether a full-screen ad break is active, from the request until the loader answers for good. */
export const setAdBreak = (active) => {
  adBreakActive = Boolean(active);
  adEntrySeen = false;
  adEntryOld = false;
  if (adBreakActive) watchScriptBack();
  if (guard) timeGuard();
  timePendingBack();
  stopWatchingIfIdle();
};

/** Notes that the player moved on from the ad. An entry it has yet to add is still the ad's own to step off. */
export const leaveAdBreak = () => {
  adEntryOld = adEntrySeen;
};

const sync = (event) => {
  if (location.hash === AD_HASH) {
    // Stepping Forward onto an old #google_vignette entry: show the screen it came from, and let
    // the next move reuse the entry.
    if ((!adBreakActive || adEntryOld) && !vignetteWaiters) {
      history.replaceState({ [REUSE]: true }, '', routeHash());
      if (adBreakActive) armGuard();
    } else adEntrySeen = true;
    return;
  }
  const next = parse();
  // Only a step through history can be the ad's Back landing, not go() setting the hash.
  if (pendingBack && event?.type === 'popstate') {
    const { to } = pendingBack;
    clearPendingBack();
    if (to && !samePath(next, to)) {
      // The ad's Back landed under the screen go() already put in its place: step back onto it.
      // If a press cancels that step, show the screen the address ended on.
      bounce = {
        to,
        timer: setTimeout(() => {
          clearBounce();
          sync();
        }, 1000),
      };
      history.forward();
      return;
    }
  }
  if (bounce) {
    if (samePath(next, bounce.to)) clearBounce();
    return;
  }
  if (!samePath(route.path, next)) route.path = next;
};

addEventListener('hashchange', sync);
addEventListener('popstate', sync);

// Set the route right away too, so a state change and its new route render together.
// `replace` swaps the current history entry, for a move the player didn't make (Back skips it).
// Navigating while #google_vignette is still in the address replaces it so Back never lands on it.
export const go = (path = '', { replace = false } = {}) => {
  const replacingVignette = location.hash === AD_HASH;
  if (replace || replacingVignette || history.state?.[REUSE]) {
    history.replaceState(history.state?.[REUSE] ? null : history.state, '', `#/${path}`);
  } else location.hash = `/${path}`;
  const next = parse();
  if (!samePath(route.path, next)) route.path = next;
  if (!replacingVignette) {
    // A new move supersedes any step back onto an earlier screen.
    clearPendingBack();
    clearBounce();
    return;
  }
  if (pendingBack) {
    pendingBack.to = next;
    timePendingBack();
  }
  armGuard();
};

/**
 * Runs `fn` once any #google_vignette entry has been stepped off, or right away when none is active.
 * Gives up waiting after `timeoutMs` so the game never hangs if the ad does not call history.back(),
 * or after LATE_BACK_MS when it did call it and the step is still on its way.
 */
export function afterVignette(fn, timeoutMs = 500) {
  if (location.hash !== AD_HASH) return fn();
  let done = false;
  let settleTimer;
  let timer;
  vignetteWaiters += 1;
  timePendingBack();
  watchScriptBack();
  const finish = () => {
    if (done) return;
    done = true;
    vignetteWaiters -= 1;
    clearTimeout(timer);
    clearTimeout(settleTimer);
    removeEventListener('hashchange', onHash);
    removeEventListener('popstate', onPop);
    try {
      fn();
    } finally {
      timePendingBack();
      stopWatchingIfIdle();
    }
  };
  const onHash = () => {
    if (location.hash !== AD_HASH) finish();
  };
  const onPop = () => {
    if (location.hash !== AD_HASH) settleTimer ??= setTimeout(finish, 0);
  };
  const giveUp = () => {
    if (pendingBack && timeoutMs < LATE_BACK_MS) timer = setTimeout(finish, LATE_BACK_MS - timeoutMs);
    else finish();
  };
  timer = setTimeout(giveUp, timeoutMs);
  addEventListener('hashchange', onHash);
  addEventListener('popstate', onPop);
}

/** Whether a test link's last part names another generator, whose test can't be built here. Older links name none. */
export const namesOther = (version) => /^\d+$/.test(version) && Number(version) !== GENERATOR;

/** Names the generator too, since another one builds different puzzles from the same seed. */
export const shareUrl = (seed) => `${location.origin}${location.pathname}#/test/${seed}/${GENERATOR}`;
