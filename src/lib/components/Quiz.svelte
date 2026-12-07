<script>
  // @ts-nocheck -- Existing JS file; tracked in the strict-lint issue.
  import { flushSync, onDestroy, untrack } from 'svelte';
  import { go } from '../router.svelte.js';
  import { clock, plural } from '../format.js';
  import { pressesControl } from '../keys.js';
  import { answerTest, finishTest, puzzlesFor, spendTime, store } from '../state.svelte.js';
  import Board from './Board.svelte';
  import { optionForKey } from './Choices.svelte';
  import Icon from './Icon.svelte';
  import PlayAd from './PlayAd.svelte';
  import Sheet from './Sheet.svelte';

  const test = $derived(store.test);
  const puzzles = $derived(puzzlesFor(test.seed));
  const last = $derived(puzzles.length - 1);

  const puzzle = $derived(puzzles[test.current]);
  const blanks = $derived(test.answers.filter((a) => a == null).length);
  let overview = $state(false);

  let now = $state(Date.now());
  $effect(() => {
    const id = setInterval(() => {
      now = Date.now();
      if (now >= test.deadline && !test.finished) finish();
    }, 250);
    return () => clearInterval(id);
  });

  // Time on each puzzle, added up over every visit to it, for the statistics.
  // Time in a hidden tab isn't time on the puzzle: counting restarts when the page is shown again.
  let hidden = document.visibilityState === 'hidden';
  let shownAt = performance.now();
  const seconds = () => (hidden ? 0 : (performance.now() - shownAt) / 1000);
  let stopTiming = () => {};
  $effect(() => {
    const session = test;
    const i = session.current;
    // Record the previous visit outside teardown, which reads pre-update state.
    untrack(() => stopTiming());
    shownAt = performance.now();
    stopTiming = () => spendTime(i, seconds(), session);
  });
  onDestroy(() => stopTiming());

  // A reload or a closed tab ends the page without the cleanup above, so the visit so far is saved as the page hides.
  function saveVisit() {
    if (hidden) return;
    stopTiming();
    shownAt = performance.now();
    flushSync();
  }
  function visibilitychange() {
    if (document.visibilityState === 'hidden') {
      saveVisit();
      hidden = true;
    } else {
      hidden = false;
      shownAt = performance.now();
    }
  }

  // After a pick, move on once the choice has had a moment to show,
  // unless you've already moved yourself. Past the deadline, the timer ends the test.
  let advance;

  // A puzzle reached by that advance ignores picks for a moment, so a double tap on the last one can't answer a puzzle that hasn't been seen.
  // The guard belongs to that puzzle only: moving by hand, or another tab changing the puzzle, ends it.
  const SETTLE_MS = 400;
  let settleAt = -1;
  let settleUntil = 0;

  const move = (i) => {
    const next = Math.max(0, Math.min(last, i));
    if (next === test.current) return;
    clearTimeout(advance);
    settleAt = -1;
    test.current = next;
  };
  const showOverview = () => {
    clearTimeout(advance);
    settleAt = -1;
    overview = true;
  };

  function choose(k) {
    if (test.current === settleAt && performance.now() < settleUntil) return;
    if (!answerTest(k)) return;
    const session = test;
    const at = test.current;
    clearTimeout(advance);
    advance = setTimeout(() => {
      if (test.seed !== session.seed || test.started !== session.started || test.current !== at) return;
      if (at === last) overview = true;
      else {
        move(at + 1);
        settleAt = at + 1;
        settleUntil = performance.now() + SETTLE_MS;
      }
    }, 280);
  }
  $effect(() => () => clearTimeout(advance));

  function finish() {
    const { seed } = test;
    spendTime(test.current, seconds());
    shownAt = performance.now();
    // Another tab may have cleared or replaced this test, and then there are no results to show.
    go(finishTest() ? `test/${seed}` : '');
  }

  function keydown(e) {
    if (overview || e.metaKey || e.ctrlKey || e.altKey || pressesControl(e)) return;
    const k = optionForKey(e.key);
    if (k >= 0) {
      // A held key repeats; only the first press is an answer.
      if (!e.repeat) choose(k);
    }
    else if (e.key === 'ArrowLeft') move(test.current - 1);
    else if (e.key === 'ArrowRight') move(test.current + 1);
    else if (e.key === 'Enter' && test.current === last) showOverview();
    else return;
    e.preventDefault();
  }
</script>

<svelte:window onkeydown={keydown} onpagehide={saveVisit} />
<svelte:document onvisibilitychange={visibilitychange} />

<PlayAd name="test">
  <main>
    <header>
      <button class="icon-btn" onclick={() => go()} aria-label="Home (the timer keeps running)"><Icon name="home" /></button>
      <button class="count btn tabular" onclick={showOverview} aria-label="All puzzles">
        <Icon name="grid" size={16} />
        {test.current + 1} / {puzzles.length}
      </button>
      <span class="timer tabular muted" role="timer" aria-label="Time left">{clock(test.deadline - now)}</span>
    </header>

    {#key test.current}
      <Board {puzzle} chosen={test.answers[test.current]} onchoose={choose} />
    {/key}

    <footer>
      <button class="btn" onclick={() => move(test.current - 1)} disabled={test.current === 0} aria-label="Previous puzzle">
        <Icon name="back" /> Back
      </button>
      {#if test.current === last}
        <button class="btn primary" onclick={showOverview}>Finish <Icon name="flag" /></button>
      {:else}
        <button class="btn" onclick={() => move(test.current + 1)} aria-label="Next puzzle">Next <Icon name="next" /></button>
      {/if}
    </footer>
  </main>
</PlayAd>

{#if overview}
  <Sheet title="All puzzles" onclose={() => (overview = false)}>
    <div class="chips">
      {#each puzzles as _, i (i)}
        <button
          class="chip tabular"
          class:done={test.answers[i] != null}
          class:here={i === test.current}
          onclick={() => {
            move(i);
            overview = false;
          }}
          aria-label="Puzzle {i + 1}{test.answers[i] == null ? ', blank' : ''}"
        >
          {i + 1}
        </button>
      {/each}
    </div>
    <p class="muted status">
      {blanks ? `${plural(blanks, 'puzzle')} still blank. Tap one to go back to it.` : 'Every puzzle has an answer.'}
    </p>
    <button class="btn big primary finish" onclick={finish}>{blanks ? 'Finish anyway' : 'Finish test'}</button>
  </Sheet>
{/if}

<style>
  main {
    height: 100%;
    display: flex;
    flex-direction: column;
    padding: 8px 12px 12px;
    max-width: 960px;
    margin: 0 auto;
  }

  header,
  footer {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 8px;
  }

  footer {
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    max-width: 420px;
    width: 100%;
    margin: 0 auto;
  }

  .count {
    min-height: 40px;
    padding: 0 14px;
    font-weight: 650;
  }

  .timer {
    justify-self: end;
    padding-right: 8px;
    font-weight: 600;
  }

  .chips {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 10px;
  }

  .chip {
    aspect-ratio: 1;
    border-radius: var(--radius-sm);
    box-shadow: var(--lift-sm);
    font-weight: 600;
    color: var(--muted);
    transition:
      box-shadow 140ms var(--ease-out),
      color 140ms;
  }

  .chip:active {
    box-shadow: var(--sink);
    transition-duration: 0ms;
  }

  .chip.done {
    box-shadow: var(--sink);
    color: var(--text);
  }

  .chip.here {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .status {
    margin: 16px 0 12px;
    text-align: center;
  }

  .finish {
    width: 100%;
  }
</style>
