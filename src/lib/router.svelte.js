/** Hash routes like #/test/abc123, so links can be shared and Back works. */

// A full-screen ad adds #google_vignette to the address while it shows and steps Back off it as it closes.
export const AD_HASH = '#google_vignette';

// A reload or restored tab can bring #google_vignette back with no ad up; strip it before routing.
if (location.hash === AD_HASH) {
  history.replaceState(history.state, '', location.pathname + location.search);
}

const parse = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
const samePath = (a, b) => a.length === b.length && a.every((part, i) => part === b[i]);

export const route = $state({ path: parse() });

const sync = () => {
  if (location.hash === AD_HASH) return;
  const next = parse();
  if (!samePath(route.path, next)) route.path = next;
};

addEventListener('hashchange', sync);
addEventListener('popstate', sync);

// Set the route right away too, so a state change and its new route render together.
// `replace` swaps the current history entry, for a move the player didn't make (Back skips it).
// Navigating while #google_vignette is still in the address replaces it so Back never lands on it.
export const go = (path = '', { replace = false } = {}) => {
  if (replace || location.hash === AD_HASH) history.replaceState(history.state, '', `#/${path}`);
  else location.hash = `/${path}`;
  sync();
};

/**
 * Runs `fn` once any #google_vignette entry has been stepped off, or right away when none is active.
 * Gives up waiting after `timeoutMs` so the game never hangs if the ad does not call history.back().
 */
export function afterVignette(fn, timeoutMs = 500) {
  if (location.hash !== AD_HASH) return fn();
  let done = false;
  let settleTimer;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    clearTimeout(settleTimer);
    removeEventListener('hashchange', onHash);
    removeEventListener('popstate', onPop);
    fn();
  };
  const onHash = () => {
    if (location.hash !== AD_HASH) finish();
  };
  const onPop = () => {
    if (location.hash !== AD_HASH) settleTimer ??= setTimeout(finish, 0);
  };
  const timer = setTimeout(finish, timeoutMs);
  addEventListener('hashchange', onHash);
  addEventListener('popstate', onPop);
}

export const shareUrl = (seed) => `${location.origin}${location.pathname}#/test/${seed}`;
