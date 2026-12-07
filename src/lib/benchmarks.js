// @ts-nocheck -- Existing JS file; tracked in the strict-lint issue.
/**
 * Benchmark tests: fixed seeds that everyone takes, so scores compare
 * across people rather than across random tests. A seed only builds the
 * same puzzles under the generator it was published with, so each
 * benchmark names its generator and a fingerprint of its puzzles; a test
 * fails if a change alters them without a new generator version.
 */

import { GENERATOR } from './engine/generate.js';

export const BENCHMARKS = [
  { id: 'a', name: 'Benchmark A', seed: 'benchmarka', generator: 4, fingerprint: '5949b11c' },
  { id: 'b', name: 'Benchmark B', seed: 'benchmarkb', generator: 4, fingerprint: '2d4bfde0' },
  { id: 'c', name: 'Benchmark C', seed: 'benchmarkc', generator: 4, fingerprint: '9196df75' },
  { id: 'a5', name: 'Benchmark A', seed: 'benchmarka', generator: 5, fingerprint: 'c97447b7' },
  { id: 'b5', name: 'Benchmark B', seed: 'benchmarkb', generator: 5, fingerprint: '6775c4b8' },
  { id: 'c5', name: 'Benchmark C', seed: 'benchmarkc', generator: 5, fingerprint: '71a6215f' },
  { id: 'a6', name: 'Benchmark A', seed: 'benchmarka', generator: 6, fingerprint: 'eff8d1d0' },
  { id: 'b6', name: 'Benchmark B', seed: 'benchmarkb', generator: 6, fingerprint: '3d1b7c87' },
  { id: 'c6', name: 'Benchmark C', seed: 'benchmarkc', generator: 6, fingerprint: '55dd248d' },
  { id: 'a7', name: 'Benchmark A', seed: 'benchmarka', generator: 7, fingerprint: '34800f7b' },
  { id: 'b7', name: 'Benchmark B', seed: 'benchmarkb', generator: 7, fingerprint: '928f537e' },
  { id: 'c7', name: 'Benchmark C', seed: 'benchmarkc', generator: 7, fingerprint: '4efc7510' },
];

/** Benchmarks this version of the app can build. */
export const currentBenchmarks = () => BENCHMARKS.filter((b) => b.generator === GENERATOR);

/** Your first finished try at a benchmark: the one that compares fairly with other people's. */
export const firstTry = (benchmark, history) =>
  history.findLast((h) => h.seed === benchmark.seed && h.generator === benchmark.generator) ?? null;

export const benchmarkOf = (seed, generator = GENERATOR) => BENCHMARKS.find((b) => b.seed === seed && b.generator === generator) ?? null;

/** A short hash of a test's puzzles: their pictures, options, and answers. */
export function fingerprint(puzzles) {
  const text = JSON.stringify(puzzles.map((p) => [p.cells, p.options, p.answer]));
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
}
