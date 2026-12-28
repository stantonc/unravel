/**
 * Puzzle library loader and offline client-side fresh puzzle generator.
 */

import { buildTrie, parseWordList } from '../core/trie.js';
import { generatePuzzle, indexWordsByLength } from '../core/generator.js';

const packCache = new Map();
let dictPromise = null;

function hydratePuzzle(raw) {
  return {
    id: raw.id,
    number: raw.number ?? null,
    isCustom: Boolean(raw.isCustom),
    size: raw.size,
    letters: raw.letters,
    edges: raw.edges,
    words: raw.words.map((entry) =>
      Array.isArray(entry) ? { word: entry[0], path: entry[1] } : entry
    ),
    star: raw.star || (Array.isArray(raw.words[0]) ? raw.words[0][0] : raw.words[0]?.word || ''),
    meta: raw.meta || {
      wordCount: raw.words.length,
      maxWordLength: Math.max(...raw.words.map((w) => (Array.isArray(w) ? w[0].length : w.word.length))),
    },
  };
}

export function serializeCustomPuzzle(puzzle) {
  return {
    id: puzzle.id,
    isCustom: true,
    size: puzzle.size,
    letters: puzzle.letters,
    edges: puzzle.edges,
    words: puzzle.words.map((w) => [w.word, w.path]),
    star: puzzle.star,
    meta: puzzle.meta,
  };
}

export async function loadPack(size) {
  if (packCache.has(size)) return packCache.get(size);
  const res = await fetch(`./data/pack-${size}x${size}.json`);
  if (!res.ok) throw new Error(`Could not load ${size}x${size} puzzle pack`);
  const data = await res.json();
  const puzzles = data.puzzles.map(hydratePuzzle);
  packCache.set(size, puzzles);
  return puzzles;
}

export async function findPuzzleById(id, customPuzzles = {}) {
  if (customPuzzles[id]) {
    return hydratePuzzle(customPuzzles[id]);
  }
  const match = /^(\d+)x\d+-/.exec(id);
  const size = match ? Number(match[1]) : 4;
  const pack = await loadPack(size);
  return pack.find((p) => p.id === id) || pack[0];
}

async function ensureDictionary() {
  if (!dictPromise) {
    dictPromise = (async () => {
      const [commonRes, obscureRes] = await Promise.all([
        fetch('./data/common-words.txt'),
        fetch('./data/obscure-words.txt'),
      ]);
      const [commonText, obscureText] = await Promise.all([
        commonRes.text(),
        obscureRes.text(),
      ]);
      const commonWords = parseWordList(commonText);
      const obscureWords = parseWordList(obscureText);
      const trie = buildTrie(commonWords, obscureWords);
      const wordsByLen = indexWordsByLength(commonWords);
      return { trie, wordsByLen };
    })();
  }
  return dictPromise;
}

/**
 * Generates a brand-new verified puzzle right on the user's device.
 */
export async function generateFreshPuzzle(size) {
  const { trie, wordsByLen } = await ensureDictionary();
  // Yield a frame so UI shows loading feedback smoothly
  await new Promise((r) => setTimeout(r, 16));

  let generated = null;
  for (let retry = 0; retry < 4 && !generated; retry++) {
    generated = generatePuzzle(size, trie, wordsByLen, {
      bestOf: size === 6 ? 1 : 2,
      maxAttempts: size === 6 ? 650 : 420,
      timeBudgetMs: size === 6 ? 1800 : 600,
    });
  }
  if (!generated) {
    throw new Error('Could not generate a puzzle within time budget; please try again.');
  }

  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  return {
    id: `custom-${size}x${size}-${stamp}`,
    number: null,
    isCustom: true,
    size,
    letters: generated.letters,
    edges: generated.edges,
    words: generated.words,
    star: generated.words[0].word,
    meta: generated.meta,
  };
}
