<script>
  import { GENERATOR } from '../engine/generate.js';
  import { isSeed } from '../engine/rng.js';
  import { rise } from '../motion.js';
  import { go, route } from '../router.svelte.js';
  import { begunAt, canReview, expireTest, pastTest, resultKey, store } from '../state.svelte.js';
  import History from './History.svelte';
  import Stats from './Stats.svelte';
  import Home from './Home.svelte';
  import Practice from './Practice.svelte';
  import Quiz from './Quiz.svelte';
  import Results from './Results.svelte';

  // A test left open in another visit may have run out of time meanwhile.
  expireTest();

  // Every seed made here is lower case, so capitals in a link are a retyping slip. A test already started under capitals keeps them.
  $effect.pre(() => {
    const [page, seed, ...rest] = route.path;
    if (page !== 'test' || !isSeed(seed) || seed === seed.toLowerCase()) return;
    if (![store.test, ...store.history, ...store.begun].some((x) => x?.seed === seed)) go(['test', seed.toLowerCase(), ...rest].join('/'), { replace: true });
  });

  const view = $derived.by(() => {
    const [page, seed, extra] = route.path;
    if (page === 'practice') return { screen: 'practice' };
    if (page === 'stats') return { screen: 'stats' };
    if (page === 'history') {
      // Only a saved test can be opened, so the date and seed in the link are looked up rather than trusted.
      const past = seed && pastTest(seed, extra);
      return past && canReview(past) ? { screen: 'past', key: resultKey(past), past } : { screen: 'history' };
    }
    if (page === 'test') {
      // A link naming another generator is to a test that can't be built here, even if the seed is one of yours. Older links name none.
      if (isSeed(seed) && /^\d+$/.test(extra) && Number(extra) !== GENERATOR) return { screen: 'home', shared: seed, otherVersion: true };
      const test = store.test;
      if (test && (!seed || seed === test.seed)) return { screen: test.finished ? 'results' : 'quiz', key: test.seed };
      // A seed already taken isn't a shared test, so an older entry (Back, a saved link) opens its result. Another generator built a different test from that seed.
      // Starting the test again makes an earlier attempt's result the wrong one here, so that opens only from the history. Old results without a start time are kept.
      const begun = isSeed(seed) ? begunAt(seed) : null;
      const taken = isSeed(seed) ? store.history.filter((h) => h.seed === seed && h.generator === GENERATOR && !(begun > h.started)) : [];
      const past = taken.find(canReview);
      if (past) return { screen: 'past', key: resultKey(past), past };
      if (taken.length) return { screen: 'home' };
      // A test of yours left unfinished, replaced by a newer one here or in another tab, isn't someone else's either.
      if (isSeed(seed)) return { screen: 'home', shared: seed, own: begun !== null };
    }
    return { screen: 'home' };
  });
</script>

{#key `${view.screen}/${view.key ?? view.shared ?? ''}`}
  <div class="screen" in:rise>
    {#if view.screen === 'quiz'}
      <Quiz />
    {:else if view.screen === 'results'}
      <Results />
    {:else if view.screen === 'past'}
      <Results past={view.past} />
    {:else if view.screen === 'stats'}
      <Stats />
    {:else if view.screen === 'history'}
      <History />
    {:else if view.screen === 'practice'}
      <Practice />
    {:else}
      <Home shared={view.shared} own={view.own} otherVersion={view.otherVersion} />
    {/if}
  </div>
{/key}

<style>
  .screen {
    height: 100%;
  }
</style>
