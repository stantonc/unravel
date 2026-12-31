#!/usr/bin/env node
/**
 * Audits all 120 pre-generated puzzles against the current common & obscure/offensive
 * dictionaries and replaces ONLY affected puzzles in-place (preserving all clean puzzles
 * and their IDs/numbers so existing player progress stays intact).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildTrie, parseWordList } from '../src/core/trie.js';
import { solveGraph, isGraphConnected, isSingleUnbranchedChain } from '../src/core/engine.js';
import { generatePuzzle, indexWordsByLength } from '../src/core/generator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data');

const commonWords = parseWordList(fs.readFileSync(path.join(dataDir, 'common-words.txt'), 'utf8'));
const obscureWords = parseWordList(fs.readFileSync(path.join(dataDir, 'obscure-words.txt'), 'utf8'));
const trie = buildTrie(commonWords, obscureWords);
const wordsByLen = indexWordsByLength(commonWords);

const BASE_SEEDS = { 4: 9104729, 5: 9224737, 6: 9350377 };

for (const size of [4, 5, 6]) {
  const packPath = path.join(dataDir, `pack-${size}x${size}.json`);
  const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  const usedAnchors = new Set();
  const toReplace = [];

  for (let i = 0; i < pack.puzzles.length; i++) {
    const p = pack.puzzles[i];
    const sol = solveGraph(p.letters, p.edges, trie);
    const clean =
      !sol.aborted &&
      sol.obscurePaths.length === 0 &&
      sol.duplicateCommonWords === 0 &&
      sol.commonByWord.size === p.words.length &&
      isGraphConnected(size * size, p.edges);

    if (clean) {
      usedAnchors.add(p.star);
    } else {
      toReplace.push({
        index: i,
        id: p.id,
        number: p.number,
        reasons: [...new Set(sol.obscurePaths.map((x) => x.word))],
      });
    }
  }

  console.log(`${size}x${size}: replacing ${toReplace.length}/${pack.puzzles.length} affected puzzles`);
  let seed = BASE_SEEDS[size];

  for (const item of toReplace) {
    let replacement = null;
    for (let retry = 0; retry < 8 && !replacement; retry++) {
      seed = (seed + 7919) >>> 0;
      replacement = generatePuzzle(size, trie, wordsByLen, {
        seed,
        bestOf: size === 6 ? 2 : 3,
        maxAttempts: size === 6 ? 900 : 500,
        usedAnchors,
      });
    }
    if (!replacement) {
      throw new Error(`Failed to generate clean replacement for ${item.id}`);
    }

    const starredWord = replacement.words[0].word;
    usedAnchors.add(starredWord);

    pack.puzzles[item.index] = {
      id: item.id,
      number: item.number,
      size,
      letters: replacement.letters,
      edges: replacement.edges,
      words: replacement.words.map((w) => [w.word, w.path]),
      star: starredWord,
      meta: replacement.meta,
    };
    console.log(
      `  Replaced ${item.id} (had: ${item.reasons.join(', ')}) -> ${replacement.words.length}w, ★ ${starredWord}`
    );
  }

  // Final exhaustive verification of every puzzle in this pack
  for (const p of pack.puzzles) {
    const sol = solveGraph(p.letters, p.edges, trie);
    if (
      sol.aborted ||
      sol.obscurePaths.length > 0 ||
      sol.duplicateCommonWords > 0 ||
      sol.commonByWord.size !== p.words.length ||
      !isGraphConnected(size * size, p.edges)
    ) {
      throw new Error(`Post-sanitize verification failed on ${p.id}`);
    }
    const hydrated = { ...p, words: p.words.map(([word, path]) => ({ word, path })) };
    const foundAllButLast = new Set(hydrated.words.slice(0, -1).map((w) => w.word));
    if (!isSingleUnbranchedChain(hydrated, foundAllButLast)) {
      throw new Error(`Final single-chain check failed on ${p.id}`);
    }
  }

  fs.writeFileSync(packPath, JSON.stringify(pack), 'utf8');
  console.log(`  Verified 40/40 clean in ${packPath}`);
}
