<script>
  // @ts-nocheck -- existing strict-lint exception, tracked in #99
  import { GENERATOR } from '../engine/generate.js';
  import { isSeed } from '../engine/rng.js';
  import { rise } from '../motion.js';
  import { go, namesOther, route } from '../router.svelte.js';
  import { begunAt, canReview, expireTest, pastTest, resultKey, store } from '../state.svelte.js';
  import History from './History.svelte';
  import Stats from './Stats.svelte';
  import Home from './Home.svelte';
  import Practice from './Practice.svelte';
  import Quiz from './Quiz.svelte';
  import Results from './Results.svelte';

  // A test left open in another visit may have run out of time meanwhile.
  expireTest();

  // Put a test link in the form the app itself uses, so starting its test doesn't add a second entry for Back to stop on.
  // Every seed made here is lower case, so capitals are a retyping slip, unless a test was already started under them
  // or the link names a generator, as shared links do. The version then stays until the test starts, to keep the capitals.
  $effect.pre(() => {
    const [page, seed, version] = route.path;
    if (page !== 'test' || !isSeed(seed)) return;
    const started = [store.test, ...[...store.history, ...store.begun].filter((x) => x.generator === GENERATOR)];
    const known = seed === seed.toLowerCase() || started.some((x) => x?.seed === seed);
    const versioned = /^\d+$/.test(version);
    const path = ['test', known || versioned ? seed : seed.toLowerCase()];
    if (namesOther(version) || (versioned && !known)) path.push(version);
    if (path.join('/') !== route.path.join('/')) go(path.join('/'), { replace: true });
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
      // Even when the seed is one of yours, a link to another generator's test isn't to that one.
      if (isSeed(seed) && namesOther(extra)) return { screen: 'home', shared: seed, otherVersion: true };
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
