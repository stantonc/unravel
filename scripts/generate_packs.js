#!/usr/bin/env node
/**
 * Pre-generates curated puzzle packs for 4x4, 5x5, and 6x6 grids.
 * Usage:
 *   node scripts/generate_packs.js --size 4 --count 40
 *   node scripts/generate_packs.js --all
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildTrie, parseWordList } from '../src/core/trie.js';
import { generatePuzzle, indexWordsByLength } from '../src/core/generator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data');

const commonWords = parseWordList(fs.readFileSync(path.join(dataDir, 'common-words.txt'), 'utf8'));
const obscureWords = parseWordList(fs.readFileSync(path.join(dataDir, 'obscure-words.txt'), 'utf8'));
const trie = buildTrie(commonWords, obscureWords);
const wordsByLen = indexWordsByLength(commonWords);

function generatePack(size, count, baseSeed) {
  const puzzles = [];
  const usedAnchors = new Set();
  const t0 = Date.now();
  let seed = baseSeed;

  for (let i = 0; i < count; i++) {
    let puzzle = null;
    for (let retry = 0; retry < 5 && !puzzle; retry++) {
      seed = (seed + 7919) >>> 0;
      puzzle = generatePuzzle(size, trie, wordsByLen, {
        seed,
        bestOf: size === 6 ? 2 : 3,
        maxAttempts: size === 6 ? 800 : 500,
        usedAnchors,
      });
    }
    if (!puzzle) {
      throw new Error(`Failed to generate puzzle #${i + 1} for ${size}x${size}`);
    }

    const starredWord = puzzle.words[0].word;
    usedAnchors.add(starredWord);

    // Compact serialization: store [word, path] tuples to keep bundle super slim
    puzzles.push({
      id: `${size}x${size}-${String(i + 1).padStart(3, '0')}`,
      size,
      letters: puzzle.letters,
      edges: puzzle.edges,
      words: puzzle.words.map((w) => [w.word, w.path]),
      star: starredWord,
      meta: puzzle.meta,
    });
  }

  // Sort by gentle difficulty progression (fewer words & shorter first, then richer!)
  // Actually keep slight variety while ordering easier->harder within each tier
  puzzles.sort((a, b) => a.meta.wordCount - b.meta.wordCount || a.meta.maxWordLength - b.meta.maxWordLength);
  puzzles.forEach((p, idx) => {
    p.id = `${size}x${size}-${String(idx + 1).padStart(3, '0')}`;
    p.number = idx + 1;
  });

  const outPath = path.join(dataDir, `pack-${size}x${size}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ size, count: puzzles.length, puzzles }), 'utf8');
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(
    `Generated ${puzzles.length} ${size}x${size} puzzles in ${elapsed}s (${kb} KB) -> ${outPath}`
  );
  console.log(
    `  Sample starred words: ${puzzles.slice(0, 6).map((p) => p.star).join(', ')}`
  );
}

const args = process.argv.slice(2);
if (args.includes('--all')) {
  generatePack(4, 40, 104729);
  generatePack(5, 40, 224737);
  generatePack(6, 40, 350377);
} else {
  const sizeIdx = args.indexOf('--size');
  const countIdx = args.indexOf('--count');
  const size = sizeIdx >= 0 ? Number(args[sizeIdx + 1]) : 4;
  const count = countIdx >= 0 ? Number(args[countIdx + 1]) : 40;
  const seedMap = { 4: 104729, 5: 224737, 6: 350377 };
  generatePack(size, count, seedMap[size] || 104729);
}
