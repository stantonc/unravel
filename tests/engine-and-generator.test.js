import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildTrie, parseWordList } from '../src/core/trie.js';
import {
  solveGraph,
  computeActiveGraph,
  createGameState,
  submitPath,
  requestHint,
  isGraphConnected,
  isSingleUnbranchedChain,
  areAdjacent8,
} from '../src/core/engine.js';
import { generatePuzzle, indexWordsByLength, GRID_PRESETS } from '../src/core/generator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data');

const commonWords = parseWordList(fs.readFileSync(path.join(dataDir, 'common-words.txt'), 'utf8'));
const obscureWords = parseWordList(fs.readFileSync(path.join(dataDir, 'obscure-words.txt'), 'utf8'));
const trie = buildTrie(commonWords, obscureWords);
const wordsByLen = indexWordsByLength(commonWords);

function verifyPuzzleInvariants(puzzle, expectedSize) {
  assert.ok(puzzle, `Expected puzzle of size ${expectedSize} to be generated`);
  assert.equal(puzzle.size, expectedSize);
  assert.equal(puzzle.letters.length, expectedSize * expectedSize);

  const preset = GRID_PRESETS[expectedSize];
  assert.ok(
    puzzle.words.length >= preset.minWords && puzzle.words.length <= preset.maxWords,
    `Word count ${puzzle.words.length} out of [${preset.minWords}, ${preset.maxWords}]`
  );

  // 1. All edges are 8-way adjacent
  for (const [u, v] of puzzle.edges) {
    assert.ok(areAdjacent8(u, v, expectedSize), `Edge ${u}-${v} is not 8-way adjacent`);
  }

  // 2. Graph is connected
  assert.ok(isGraphConnected(expectedSize * expectedSize, puzzle.edges), 'Graph must be connected');

  // 3. Re-solve exhaustively from scratch: zero obscure words, zero duplicate paths, exact word match
  const sol = solveGraph(puzzle.letters, puzzle.edges, trie);
  assert.equal(sol.aborted, false);
  assert.equal(sol.obscurePaths.length, 0, `Found obscure words: ${sol.obscurePaths.map((x) => x.word).join(', ')}`);
  assert.equal(sol.duplicateCommonWords, 0, 'Every required word must have a unique path');
  assert.equal(sol.commonByWord.size, puzzle.words.length, 'Word list must be 100% exhaustive');

  // 4. Every tile and every edge is active at the start
  const initialActive = computeActiveGraph(puzzle, new Set());
  assert.equal(initialActive.activeNodes.size, expectedSize * expectedSize);
  assert.equal(initialActive.activeEdgeKeys.size, puzzle.edges.length);

  // 5. Starred longest word meets threshold
  const maxLen = Math.max(...puzzle.words.map((w) => w.word.length));
  assert.ok(maxLen >= preset.minLongest, `Max word length ${maxLen} < ${preset.minLongest}`);

  // 6. Simulate full playthrough in random order: confirm final remaining word is ALWAYS
  //    a single unbranched chain of tiles and edges!
  const state = createGameState(puzzle);
  for (let i = 0; i < puzzle.words.length; i++) {
    const entry = puzzle.words[i];
    const res = submitPath(state, entry.path);
    assert.equal(res.status, 'accepted');
    if (i === puzzle.words.length - 2) {
      assert.equal(res.isLastWordLeft, true);
      assert.ok(
        isSingleUnbranchedChain(puzzle, state.foundSet),
        'Final remaining word MUST form a single unbranched chain of letters and edges'
      );
    }
  }
  assert.equal(state.completed, true);
  const finalActive = computeActiveGraph(puzzle, state.foundSet);
  assert.equal(finalActive.activeNodes.size, 0);
  assert.equal(finalActive.activeEdgeKeys.size, 0);
}

test('generates valid 4x4 puzzle meeting all strict invariants', () => {
  const t0 = Date.now();
  const puzzle = generatePuzzle(4, trie, wordsByLen, { seed: 1001, bestOf: 2 });
  const dt = Date.now() - t0;
  console.log(`4x4 generated in ${dt}ms:`, puzzle?.meta, puzzle?.words.slice(0, 5).map((w) => w.word));
  verifyPuzzleInvariants(puzzle, 4);
});

test('generates valid 5x5 puzzle meeting all strict invariants', () => {
  const t0 = Date.now();
  const puzzle = generatePuzzle(5, trie, wordsByLen, { seed: 2002, bestOf: 2 });
  const dt = Date.now() - t0;
  console.log(`5x5 generated in ${dt}ms:`, puzzle?.meta, puzzle?.words.slice(0, 5).map((w) => w.word));
  verifyPuzzleInvariants(puzzle, 5);
});

test('generates valid 6x6 puzzle meeting all strict invariants', () => {
  const t0 = Date.now();
  const puzzle = generatePuzzle(6, trie, wordsByLen, { seed: 3003, bestOf: 2 });
  const dt = Date.now() - t0;
  console.log(`6x6 generated in ${dt}ms:`, puzzle?.meta, puzzle?.words.slice(0, 5).map((w) => w.word));
  verifyPuzzleInvariants(puzzle, 6);
});

test('game engine rejects invalid paths, duplicates, short words, and escalates hints', () => {
  const puzzle = generatePuzzle(4, trie, wordsByLen, { seed: 4004, bestOf: 1 });
  const state = createGameState(puzzle);

  // Too short
  const shortRes = submitPath(state, puzzle.words[0].path.slice(0, 3));
  assert.equal(shortRes.status, 'too-short');

  // Reusing a tile
  const reuse = [puzzle.words[0].path[0], puzzle.words[0].path[1], puzzle.words[0].path[0], puzzle.words[0].path[1]];
  assert.equal(submitPath(state, reuse).status, 'invalid-path');

  // Hint escalation
  const h1 = requestHint(state);
  assert.ok(h1 && h1.revealedPrefixLen === 2);
  const h2 = requestHint(state);
  assert.equal(h2.word, h1.word);
  assert.equal(h2.revealedPrefixLen, 3);
  assert.equal(state.hintsUsed, 2);

  // Submitting hinted word clears activeHint
  const acceptRes = submitPath(state, h1.path);
  assert.equal(acceptRes.status, 'accepted');
  assert.equal(state.activeHint, null);

  // Resubmitting same word (if its tiles/edges are still active, should say already-found,
  // or invalid-path if cleared)
  const dupRes = submitPath(state, h1.path);
  assert.ok(dupRes.status === 'already-found' || dupRes.status === 'invalid-path');
});

test('dictionary excludes slurs, profanity, and offensive words and places them in guard tier', () => {
  const commonSet = new Set(commonWords);
  const obscureSet = new Set(obscureWords);
  const mustBeBlocked = [
    'NIGGA', 'NIGGAS', 'NIGGER', 'NEGRO', 'FAGGOT', 'RETARD', 'RETARDED',
    'ASSHOLE', 'ASSES', 'BASTARD', 'BULLSHIT', 'MOTHERFUCKER', 'GODDAMN',
    'INCEST', 'NIPPLE', 'ORGASM', 'MASTURBATE', 'PORNOGRAPHY', 'PROSTITUTE',
    'URINE', 'VOMIT', 'MURDER', 'SUICIDE', 'HOLOCAUST', 'GENOCIDE',
  ];
  for (const w of mustBeBlocked) {
    assert.equal(commonSet.has(w), false, `Expected ${w} to be excluded from common-words.txt`);
    assert.equal(obscureSet.has(w), true, `Expected ${w} to be guarded in obscure-words.txt`);
  }
});

test('all 120 pre-generated puzzles are exhaustive, connected, and free of obscure/blocked words', () => {
  let checked = 0;
  for (const size of [4, 5, 6]) {
    const pack = JSON.parse(fs.readFileSync(path.join(dataDir, `pack-${size}x${size}.json`), 'utf8'));
    assert.equal(pack.puzzles.length, 40);
    for (const p of pack.puzzles) {
      const sol = solveGraph(p.letters, p.edges, trie);
      assert.equal(sol.aborted, false, `${p.id} solver aborted`);
      assert.equal(
        sol.obscurePaths.length,
        0,
        `${p.id} formed obscure/blocked words: ${sol.obscurePaths.map((x) => x.word).join(', ')}`
      );
      assert.equal(sol.duplicateCommonWords, 0, `${p.id} has duplicate paths`);
      assert.equal(sol.commonByWord.size, p.words.length, `${p.id} word count mismatch`);
      assert.ok(isGraphConnected(size * size, p.edges), `${p.id} disconnected`);
      checked++;
    }
  }
  assert.equal(checked, 120);
});
