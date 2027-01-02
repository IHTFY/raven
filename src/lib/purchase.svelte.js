import { checkPurchase, holdsToken } from './ads.js';

/**
 * Whether ad boxes are held back for a possible buyer. It starts as the stored token says, settles
 * when the loader has checked the token, and rechecks when returning from another tab or reconnecting
 * so mid-session ad-free purchases unmount ads cleanly.
 */
export function trackPurchase() {
  const purchase = $state({ held: holdsToken() });
  $effect(() => {
    let active = true;
    const recheck = () => {
      if (!holdsToken()) {
        purchase.held = false;
        return;
      }
      // Keep an already-shown ad mounted while verifying a newly detected token so a rejected
      // token does not unmount and immediately request another ad.
      checkPurchase().then(() => {
        if (active) purchase.held = holdsToken();
      });
    };
    recheck();
    const onReturn = () => {
      if (document.visibilityState === 'visible') recheck();
    };
    const onStorage = (/** @type {StorageEvent} */ event) => {
      if (event.key === 'ihtfy-ad-free' || event.key === null) recheck();
    };
    addEventListener('focus', recheck);
    addEventListener('online', recheck);
    addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      active = false;
      removeEventListener('focus', recheck);
      removeEventListener('online', recheck);
      removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onReturn);
    };
  });
  return purchase;
}
