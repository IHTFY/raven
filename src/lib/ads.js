// @ts-nocheck -- existing strict-lint exception, tracked in #99
import { afterVignette, leaveAdBreak, setAdBreak } from './router.svelte.js';

// The ads on the Results and Home screens, beside the puzzles, and between tests come from the
// shared IHTFY loader, which ihtfy.com serves for all the games (its source is
// in the IHTFY/com.ihtfy repo). Nothing ad-related loads before the player's
// first tap or key press: the loader arrives when a test or practice starts or
// a game ends, and AdSense after it at browser idle. A visitor who may have
// bought ad-free gets the loader at startup instead (loadForBuyer), so it can
// hide the ads before they show. Until the loader has checked the token, no
// space is held for an ad; a token it rejects lets the ordinary placement apply.
const LOADER = import.meta.env.VITE_ADS_LOADER || 'https://ihtfy.com/ads/v1.js';

// The shared 300×250 display unit for game results ("games-results" in AdSense).
// The loader asks for test ads on any host but ihtfy.com, so previews and
// local builds never request live ones.
export const RESULTS_AD_SLOT = '6470163205';

// The games-play unit: 300×600 in AdSense; the 160×600 box uses it too.
export const PLAY_AD_SLOT = '7239875855';

// Whether this tab has shown a finished game. The Home screen gets an ad only
// after one, so a first visit opens on a page without it.
let gameFinished = false;

/** Notes that a finished game was shown in this tab, which lets the Home screen carry an ad. */
export const noteGameFinished = () => {
  gameFinished = true;
};

/**
 * The AdSense unit for the ad box on a screen, or null for no box. Only Results
 * and, once a game has finished in this tab, Home carry one; the test and
 * practice screens never do on a phone (the rail beside them is `PlayAd`'s). A
 * visitor who may have bought ad-free gets none, and no space is held for it,
 * until the loader has found the token invalid. Results also skips its box when
 * a full-screen ad may follow (`breakNext`): one ad at a time.
 */
export function screenAdSlot(screen, { breakNext = false } = {}) {
  if (holdsToken()) return null;
  if (screen === 'results' && !breakNext) return RESULTS_AD_SLOT;
  if (screen === 'home' && gameFinished) return RESULTS_AD_SLOT;
  return null;
}

// The boxes a screen may hold, largest first. The box takes the first size
// that leaves it, the links above it, and the screen's buttons all in the first
// screen (AdBox measures this once, when the screen opens), and the screen gets
// no box when even the smallest would end below the fold. A window under 352 px
// wide (the widest box plus the screen's side padding) gets none.
const TOO_NARROW = '(max-width: 351px)';
const BESIDE_RESULTS = '(min-width: 1000px) and (min-height: 500px)';

export const STACKED_AD_SIZES = ['300x250', '320x100', '320x50'];

/** The sizes the ad box on `screen` may take in this window, largest first; none in a window too narrow. */
export function adSizesFor(screen) {
  if (matchMedia(TOO_NARROW).matches) return [];
  // Beside the result on wide windows, where only the largest size is offered.
  if (screen === 'results' && matchMedia(BESIDE_RESULTS).matches) return STACKED_AD_SIZES.slice(0, 1);
  return STACKED_AD_SIZES;
}

// The size of the ad beside the puzzles during play, by window, first match
// wins. Narrower or shorter windows, phones included, get no ad during play.
export const PLAY_AD_SIZES = [
  { query: '(min-width: 1500px) and (min-height: 700px)', size: '300x600' },
  { query: '(min-width: 1200px) and (min-height: 700px)', size: '160x600' },
];

let loader = null;

const load = () =>
  (loader ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = LOADER;
    const fail = () => {
      script.remove();
      loader = null;
      reject(new Error('The ad loader did not load'));
    };
    script.addEventListener('load', () => {
      // A blocker can answer with an empty script.
      if (typeof window.ihtfyAds?.show !== 'function') {
        fail();
        return;
      }
      resolve();
    });
    script.addEventListener('error', fail);
    document.head.appendChild(script);
  }));

/** The ad-free token this browser holds, stored and cookie copies together, or '' for none. The loader checks it. */
function heldToken() {
  let stored = null;
  try {
    stored = localStorage.getItem('ihtfy-ad-free');
  } catch {
    // Storage off: the cookie may still hold the token.
  }
  let cookie = '';
  try {
    cookie = document.cookie;
  } catch {
    // Cookies off too (a sandboxed frame): the app must still start.
  }
  // The loader tries every cookie of that name, so each one is part of what is held.
  const fromCookie = [...cookie.matchAll(/(?:^|;\s*)ihtfy-ad-free=([^;]*)/g)].map((m) => m[1]);
  return stored || fromCookie.length ? JSON.stringify([stored, ...fromCookie]) : '';
}

/** Whether this browser holds an ad-free token, unchecked; the loader checks it. */
export const mayBeAdFree = () => heldToken() !== '';

// The tokens the loader has found invalid, and the check under way or done for one token. A different token
// (a purchase restored in another tab) is checked afresh. Once confirmed, the loader's ad-free CSS rule lasts
// for the life of the page, so confirmedBuyer latches too.
const rejectedTokens = new Set();
let confirmedBuyer = false;
let purchaseCheck = null;
let checkedToken = null;

/** Whether the ad boxes must stay away: this browser holds a token and the loader hasn't found it invalid. */
export const holdsToken = () => {
  if (confirmedBuyer) return true;
  const token = heldToken();
  return token !== '' && !rejectedTokens.has(token);
};

/**
 * Has the loader check the token this browser holds. Resolves once the check is over, never rejecting:
 * `holdsToken()` is then false for a token the loader rejects and true for a buyer. If the loader can't
 * load or can't verify, the token stays unchecked and so keeps the boxes away; a later call tries again.
 */
export function checkPurchase() {
  if (confirmedBuyer) return Promise.resolve();
  const token = heldToken();
  if (token === '') return Promise.resolve();
  if (purchaseCheck && checkedToken === token) return purchaseCheck;
  checkedToken = token;
  const check = load()
    .then(() => {
      if (typeof window.ihtfyAds?.adFree !== 'function') throw new Error('The ad loader is missing adFree');
      const current = heldToken();
      return Promise.resolve(window.ihtfyAds.adFree()).then((valid) => ({ current, valid }));
    })
    .then(({ current, valid }) => {
      if (typeof valid !== 'boolean') throw new Error('The ad loader did not answer');
      if (valid) confirmedBuyer = true;
      else if (current) rejectedTokens.add(current);
    })
    .catch(() => {
      if (purchaseCheck === check) purchaseCheck = null;
    });
  purchaseCheck = check;
  return check;
}

/** Loads the loader now if this browser holds an ad-free token, so it can hide every ad box. */
export function loadForBuyer() {
  if (mayBeAdFree()) load().catch(() => {});
}

/** Fills `box` with an ad for the game over named `key`; offline or on failure it stays empty. */
export function showAd(box, key) {
  if (!navigator.onLine) return;
  load().then(
    () => {
      // A blocker can answer with an empty script.
      if (!window.ihtfyAds?.show) return;
      // First, since AdSense must load with what a full-screen ad needs. Raven has no sound.
      window.ihtfyAds.prepareBreaks?.({ sound: false });
      window.ihtfyAds.show(box, key);
    },
    () => {},
  );
}

/** Whether a full-screen ad may come before the next test. */
export const breakDue = () =>
  !holdsToken() && typeof window.ihtfyAds?.adBreak === 'function' && Boolean(window.ihtfyAds?.breakReady?.());

// An ad blocker can hide the ad once it has started, leaving the game in view and waiting.
// A press of a game button this long after the start shows that.
const AD_COVERS_MS = 2000;
// The loader answers within a second whether an ad will start; past this the game stops waiting,
// moves on without an ad, and refuses a late start.
const ASK_MS = 2000;
// The loader settles soon after afterAd(); past this the router stops treating the break as active.
const SETTLE_MS = 2000;
let onBreak = false;
let breakWaiters = [];
let breaks = 0;

const flushWaiters = () => {
  if (onBreak) return;
  const waiters = breakWaiters.splice(0);
  if (!waiters.length) return;
  afterVignette(() => {
    for (const fn of waiters) fn();
  });
};

/** Runs `fn` once no full-screen ad break or #google_vignette entry is active, or right away when neither is. */
export function afterBreak(fn) {
  if (!onBreak) return afterVignette(fn);
  breakWaiters.push(fn);
}

/**
 * Shows a full-screen ad, if one is ready, and then calls `go`; with none it calls it at once.
 * `pause` runs as the ad starts and `resume` as it ends. `onScreen` says whether the player is still
 * on the screen that asked; `here` adds whether `go` still makes sense there (it defaults to
 * `onScreen`). If the player has left by the time the ad would start, or the loader takes too long
 * to answer, the ad is refused; if `here` is false when the wait ends, `go` is skipped. Until the ad covers
 * the game, the game takes no clicks. If it turns out not to cover it, the next button pressed ends
 * the wait and does its own work instead of `go`. Waits for a #google_vignette hash entry to step
 * back before calling `go`, so Google's late history.back() cannot undo the new route.
 */
export function breakThen({ here, onScreen = here, pause = () => {}, resume = () => {}, go }) {
  if (onBreak) return;
  if (!breakDue()) return go();
  onBreak = true;
  // The router watches for the ad's history.back() until the loader has answered for good.
  const id = ++breaks;
  let released = false;
  // Once only: a second setAdBreak(false) would restart the router's late-Back guard.
  const release = () => {
    if (released) return;
    released = true;
    if (breaks === id) setAdBreak(false);
  };
  setAdBreak(true);
  let over = false;
  let started;
  let asking;
  const cleanup = (deferWaiters = false) => {
    onBreak = false;
    clearTimeout(asking);
    removeEventListener('click', onClick, { capture: true });
    removeEventListener('hashchange', onMove);
    removeEventListener('popstate', onMove);
    if (deferWaiters) setTimeout(flushWaiters, 0);
    else flushWaiters();
  };
  const end = (moveOn = true) => {
    if (over) return;
    over = true;
    if (started !== undefined) resume();
    // Ended before the ad started: a late beforeAd() refuses it, so no ad can come.
    else release();
    if (!moveOn) leaveAdBreak();
    if (!moveOn || !here()) return cleanup(!moveOn);
    afterVignette(() => {
      cleanup();
      if (here()) go();
    });
  };
  // No answer yet: move on without the ad, and a late beforeAd() refuses it.
  asking = setTimeout(() => {
    if (started === undefined) end();
  }, ASK_MS);
  // The player left with Back, or a link, before the ad started or while it hid.
  const onMove = () => {
    if (!onScreen()) end(false);
  };
  const onClick = (event) => {
    const target = event.target;
    if (!target?.closest?.('#app')) return;
    // The player left the screen while Google was answering, while the ad was up, or while waiting
    // for vignette cleanup. Another tab replacing the test leaves the player on it, so clicks stay blocked.
    if (!onScreen()) {
      end(false);
      return;
    }
    if (over || started === undefined || performance.now() - started < AD_COVERS_MS) {
      event.stopPropagation();
      event.preventDefault();
    } else if (target.closest('button')) end(false);
  };
  addEventListener('click', onClick, { capture: true });
  addEventListener('hashchange', onMove);
  addEventListener('popstate', onMove);
  const settle = () => {
    end();
    release();
  };
  // A loader that throws instead of answering counts as no ad.
  new Promise((resolve) => {
    resolve(
      window.ihtfyAds.adBreak({
        type: 'next',
        name: 'next-test',
        beforeAd() {
          if (over || !here() || holdsToken()) return false;
          started = performance.now();
          pause();
        },
        afterAd() {
          end();
          // A loader that never settles must not leave the router blocking script Backs for good.
          setTimeout(release, SETTLE_MS);
        },
      }),
    );
  }).then(settle, settle);
}

// The player's first tap or key press. A link straight to a test or practice,
// or a reload on the results, opens a screen with an ad, and the ad code waits
// for this, not for the page load.
const firstInput = new Promise((resolve) => {
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, resolve, { once: true, capture: true });
});

/** Fills `box` with an ad once the player has tapped or pressed a key, if the box is still on the page. */
export function showAdAfterInput(box, key) {
  firstInput.then(() => {
    if (box.isConnected) showAd(box, key);
  });
}
