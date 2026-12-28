/**
 * Fast, strict puzzle generator for Unravel (4x4, 5x5, 6x6+).
 *
 * Guarantees every generated puzzle satisfies:
 *  - All N*N cells are covered by >= 1 required common word
 *  - Active graph is a single connected component of 8-way adjacent edges
 *  - Every drawn edge belongs to >= 1 required common word (zero dead edges)
 *  - ZERO accidental obscure/excluded words traceable anywhere on the graph
 *  - Every required common word has a UNIQUE simple path on the graph
 *  - At least one starred long word (>= 7 for 4x4, >= 8 for 5x5, >= 9 for 6x6)
 *  - Healthy stem diversity (not dominated by inflections of one root)
 *  - Genuine interlocking web (words share letters and edges)
 */

import {
  MIN_WORD_LENGTH,
  edgeKey,
  normalizeEdge,
  getAllAdjacent8Neighbors,
  isGraphConnected,
  solveGraph,
} from './engine.js';
import { TIER_COMMON } from './trie.js';

export const GRID_PRESETS = {
  4: {
    size: 4,
    label: '4×4 Classic',
    minWords: 12,
    maxWords: 20,
    minLongest: 7,
    anchorMin: 7,
    anchorMax: 10,
    minInterlock: 1.30,
    minStemRatio: 0.55,
  },
  5: {
    size: 5,
    label: '5×5 Standard',
    minWords: 18,
    maxWords: 30,
    minLongest: 8,
    anchorMin: 8,
    anchorMax: 11,
    minInterlock: 1.32,
    minStemRatio: 0.55,
  },
  6: {
    size: 6,
    label: '6×6 Grand',
    minWords: 25,
    maxWords: 42,
    minLongest: 9,
    anchorMin: 9,
    anchorMax: 13,
    minInterlock: 1.32,
    minStemRatio: 0.55,
  },
};

export function createRng(seed) {
  let a = (seed >>> 0) || 0x6d2b79f5;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Generates a self-avoiding 8-way walk of `length` cells on an N x N grid,
 * biased slightly toward the center so subsequent words have rich overlap options.
 */
function randomSelfAvoidingWalk(size, adj8, length, rng, startCell = -1) {
  const count = size * size;
  const visited = new Uint8Array(count);
  const path = [];
  const center = (size - 1) / 2;

  function pickStart() {
    if (startCell >= 0) return startCell;
    // Slight preference for inner cells
    const candidates = [];
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / size);
      const c = i % size;
      const dist = Math.abs(r - center) + Math.abs(c - center);
      const weight = dist <= size * 0.5 ? 2 : 1;
      for (let w = 0; w < weight; w++) candidates.push(i);
    }
    return candidates[Math.floor(rng() * candidates.length)];
  }

  function dfs(u) {
    path.push(u);
    visited[u] = 1;
    if (path.length === length) return true;

    const neighbors = adj8[u].filter((v) => !visited[v]);
    shuffleInPlace(neighbors, rng);
    for (let i = 0; i < neighbors.length; i++) {
      if (dfs(neighbors[i])) return true;
    }
    visited[u] = 0;
    path.pop();
    return false;
  }

  for (let tries = 0; tries < 10; tries++) {
    visited.fill(0);
    path.length = 0;
    if (dfs(pickStart())) return path.slice();
  }
  return null;
}

/**
 * Trie-guided constrained walk that weaves a common word (length 4..maxLen)
 * across existing letters and at least one empty cell (`mustVisitCell`).
 */
function findWeaveWord(cells, adj8, trie, mustVisitCell, rng, maxLen = 7) {
  const count = cells.length;
  const visited = new Uint8Array(count);
  const path = [];
  const letters = [];
  let nodesExplored = 0;
  const MAX_EXPLORE = 260;

  // Candidate starts: filled neighbors of mustVisitCell, or mustVisitCell itself
  const starts = adj8[mustVisitCell].filter((v) => cells[v] !== null);
  shuffleInPlace(starts, rng);
  starts.push(mustVisitCell);

  // Target length preference: 5-6 letters weave beautifully
  const preferredMin = rng() < 0.7 ? 5 : 4;

  let bestFallback = null;

  function dfs(u, trieNode, sawMust, sawFilled, newEmptyCount) {
    if (nodesExplored >= MAX_EXPLORE) return null;
    nodesExplored++;

    const isMust = u === mustVisitCell;
    const existing = cells[u];
    const nextSawMust = sawMust || isMust;
    const nextSawFilled = sawFilled || existing !== null;
    const nextNewEmpty = newEmptyCount + (existing === null ? 1 : 0);

    // Determine candidate letters for cell u
    let charChoices;
    if (existing !== null) {
      const code = existing.charCodeAt(0) - 65;
      const nextNode = trie.children[trieNode * 26 + code];
      if (nextNode === 0 || !trie.hasCommon[nextNode]) return null;
      charChoices = [code];
    } else {
      charChoices = trie.commonChildLetters(trieNode);
      if (charChoices.length === 0) return null;
      shuffleInPlace(charChoices, rng);
      if (charChoices.length > 6) charChoices.length = 6;
    }

    visited[u] = 1;
    path.push(u);

    for (let i = 0; i < charChoices.length; i++) {
      const c = charChoices[i];
      const nextNode = trie.children[trieNode * 26 + c];
      const ch = String.fromCharCode(65 + c);
      letters.push(ch);

      const len = path.length;
      if (len >= MIN_WORD_LENGTH && nextSawMust && nextSawFilled && trie.tier[nextNode] === TIER_COMMON) {
        const result = { path: path.slice(), letters: letters.slice() };
        if (len >= preferredMin) {
          visited[u] = 0;
          path.pop();
          letters.pop();
          return result;
        }
        if (!bestFallback) bestFallback = result;
      }

      if (len < maxLen && nextNewEmpty <= 4) {
        // Order neighbors: if we haven't hit mustVisitCell yet and it's adjacent, try it first!
        const neighbors = adj8[u].filter((v) => !visited[v]);
        shuffleInPlace(neighbors, rng);
        if (!nextSawMust) {
          const idx = neighbors.indexOf(mustVisitCell);
          if (idx > 0) {
            neighbors.splice(idx, 1);
            neighbors.unshift(mustVisitCell);
          }
        } else {
          // Prefer stepping onto filled cells occasionally to create intersections
          neighbors.sort((a, b) => {
            const af = cells[a] !== null ? 0 : 1;
            const bf = cells[b] !== null ? 0 : 1;
            return af - bf;
          });
        }

        const limit = Math.min(neighbors.length, 4);
        for (let k = 0; k < limit; k++) {
          const found = dfs(neighbors[k], nextNode, nextSawMust, nextSawFilled, nextNewEmpty);
          if (found) {
            visited[u] = 0;
            path.pop();
            letters.pop();
            return found;
          }
        }
      }

      letters.pop();
    }

    visited[u] = 0;
    path.pop();
    return null;
  }

  for (let s = 0; s < starts.length; s++) {
    nodesExplored = 0;
    const hit = dfs(starts[s], 0, false, false, 0);
    if (hit) return hit;
    if (bestFallback) return bestFallback;
  }
  return bestFallback;
}

/**
 * Extracts active edges, node coverage, and edge usage counts from commonByWord.
 */
function analyzeCommonSolution(nodeCount, commonByWord) {
  const nodeUsage = new Int32Array(nodeCount);
  const edgeUsage = new Map();
  const usedEdgePairs = [];

  for (const paths of commonByWord.values()) {
    const p = paths[0];
    for (let i = 0; i < p.length; i++) {
      nodeUsage[p[i]]++;
      if (i > 0) {
        const key = edgeKey(p[i - 1], p[i]);
        const prev = edgeUsage.get(key) || 0;
        edgeUsage.set(key, prev + 1);
        if (prev === 0) {
          usedEdgePairs.push(normalizeEdge(p[i - 1], p[i]));
        }
      }
    }
  }

  let coveredNodes = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (nodeUsage[i] > 0) coveredNodes++;
  }

  return { nodeUsage, edgeUsage, usedEdgePairs, coveredNodes };
}

/**
 * Builds an index of common words grouped by length for fast anchor picking.
 */
export function indexWordsByLength(commonWords) {
  const byLen = new Map();
  for (let i = 0; i < commonWords.length; i++) {
    const w = commonWords[i];
    const len = w.length;
    let bucket = byLen.get(len);
    if (!bucket) {
      bucket = [];
      byLen.set(len, bucket);
    }
    bucket.push(w);
  }
  return byLen;
}

function pickAnchorWord(wordsByLen, minLen, maxLen, rng, usedAnchors) {
  const pool = [];
  for (let l = minLen; l <= maxLen; l++) {
    const bucket = wordsByLen.get(l);
    if (bucket) pool.push(...bucket);
  }
  if (pool.length === 0) return null;

  for (let tries = 0; tries < 40; tries++) {
    const w = pool[Math.floor(rng() * pool.length)];
    // Avoid using the same starred anchor twice in a pack, and avoid dull -NESS/-TION overload
    if (usedAnchors && usedAnchors.has(w)) continue;
    return w;
  }
  return pool[Math.floor(rng() * pool.length)];
}

/**
 * Computes quality score and validates all invariants for a candidate board.
 */
function evaluatePuzzle(size, letters, edges, commonByWord, preset) {
  const nodeCount = size * size;
  const wordCount = commonByWord.size;
  if (wordCount < preset.minWords || wordCount > preset.maxWords) return null;

  const { coveredNodes, edgeUsage, usedEdgePairs } = analyzeCommonSolution(nodeCount, commonByWord);
  if (coveredNodes !== nodeCount) return null;
  if (!isGraphConnected(nodeCount, usedEdgePairs)) return null;

  let maxLen = 0;
  let totalLen = 0;
  const stems = new Set();
  const words = [];

  for (const [word, paths] of commonByWord.entries()) {
    if (paths.length !== 1) return null;
    if (word.length > maxLen) maxLen = word.length;
    totalLen += word.length;
    stems.add(word.slice(0, 4));
    words.push({ word, path: paths[0] });
  }

  if (maxLen < preset.minLongest) return null;

  const stemRatio = stems.size / wordCount;
  if (stemRatio < preset.minStemRatio) return null;

  let totalEdgeUses = 0;
  for (const c of edgeUsage.values()) totalEdgeUses += c;
  const avgWordsPerEdge = totalEdgeUses / usedEdgePairs.length;
  if (avgWordsPerEdge < preset.minInterlock) return null;

  // Sort words: longest first, then alphabetical
  words.sort((a, b) => b.word.length - a.word.length || a.word.localeCompare(b.word));

  // Sort edges deterministically
  usedEdgePairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const avgWordLen = totalLen / wordCount;
  // Prefer sweet-spot word counts, long starred words, rich interlocking, and diverse stems
  const idealCount = (preset.minWords + preset.maxWords) / 2;
  const countPenalty = Math.abs(wordCount - idealCount) * 0.4;
  const score =
    maxLen * 3.0 +
    avgWordLen * 4.0 +
    avgWordsPerEdge * 5.0 +
    stemRatio * 8.0 -
    countPenalty;

  return {
    size,
    letters,
    edges: usedEdgePairs,
    words,
    meta: {
      wordCount,
      edgeCount: usedEdgePairs.length,
      maxWordLength: maxLen,
      avgWordLength: Number(avgWordLen.toFixed(2)),
      avgWordsPerEdge: Number(avgWordsPerEdge.toFixed(2)),
      stemRatio: Number(stemRatio.toFixed(2)),
      score: Number(score.toFixed(2)),
    },
  };
}

/**
 * Generates a single attempt for an N x N puzzle. Returns evaluated puzzle or null.
 */
function generateSingleAttempt(size, adj8, trie, wordsByLen, preset, rng, usedAnchors) {
  const nodeCount = size * size;
  const cells = new Array(nodeCount).fill(null);
  const edgeMap = new Map();

  function addEdge(u, v) {
    const [a, b] = normalizeEdge(u, v);
    edgeMap.set(`${a}-${b}`, [a, b]);
  }

  // 1. Place starred anchor word
  const anchor = pickAnchorWord(wordsByLen, preset.anchorMin, preset.anchorMax, rng, usedAnchors);
  if (!anchor) return null;
  const anchorWalk = randomSelfAvoidingWalk(size, adj8, anchor.length, rng);
  if (!anchorWalk) return null;

  for (let i = 0; i < anchor.length; i++) {
    cells[anchorWalk[i]] = anchor[i];
    if (i > 0) addEdge(anchorWalk[i - 1], anchorWalk[i]);
  }

  // 2. Fill remaining empty cells by weaving overlapping common words
  let guard = 0;
  while (guard++ < nodeCount * 3) {
    const frontier = [];
    for (let u = 0; u < nodeCount; u++) {
      if (cells[u] !== null) continue;
      if (adj8[u].some((v) => cells[v] !== null)) frontier.push(u);
    }
    if (frontier.length === 0) break;

    const targetEmpty = frontier[Math.floor(rng() * frontier.length)];
    const weave = findWeaveWord(cells, adj8, trie, targetEmpty, rng, size === 4 ? 7 : 8);
    if (!weave) return null;

    for (let i = 0; i < weave.path.length; i++) {
      cells[weave.path[i]] = weave.letters[i];
      if (i > 0) addEdge(weave.path[i - 1], weave.path[i]);
    }
  }

  if (cells.some((c) => c === null)) return null;
  const letters = cells.join('');
  let edges = Array.from(edgeMap.values());

  // 3. Initial solve
  let sol = solveGraph(letters, edges, trie);
  if (sol.aborted) return null;

  // 4. Repair loop: prune edges causing obscure words or duplicate-path common words
  let repairSteps = 0;
  while ((sol.obscurePaths.length > 0 || sol.duplicateCommonWords > 0) && repairSteps++ < 18) {
    const badCounts = new Map();
    const goodCounts = new Map();

    for (let i = 0; i < sol.obscurePaths.length; i++) {
      const p = sol.obscurePaths[i].path;
      for (let j = 1; j < p.length; j++) {
        const k = edgeKey(p[j - 1], p[j]);
        badCounts.set(k, (badCounts.get(k) || 0) + 3);
      }
    }

    for (const paths of sol.commonByWord.values()) {
      if (paths.length > 1) {
        for (let pi = 0; pi < paths.length; pi++) {
          const p = paths[pi];
          for (let j = 1; j < p.length; j++) {
            const k = edgeKey(p[j - 1], p[j]);
            badCounts.set(k, (badCounts.get(k) || 0) + 2);
          }
        }
      } else {
        const p = paths[0];
        for (let j = 1; j < p.length; j++) {
          const k = edgeKey(p[j - 1], p[j]);
          goodCounts.set(k, (goodCounts.get(k) || 0) + 1);
        }
      }
    }

    const candidates = edges
      .map((e, idx) => {
        const k = edgeKey(e[0], e[1]);
        return { idx, key: k, bad: badCounts.get(k) || 0, good: goodCounts.get(k) || 0 };
      })
      .filter((c) => c.bad > 0)
      .sort((a, b) => b.bad - a.bad || a.good - b.good);

    let removed = false;
    const tryLimit = Math.min(candidates.length, 5);
    for (let ci = 0; ci < tryLimit; ci++) {
      const nextEdges = edges.filter((_, idx) => idx !== candidates[ci].idx);
      const nextSol = solveGraph(letters, nextEdges, trie);
      if (nextSol.aborted) continue;
      const analysis = analyzeCommonSolution(nodeCount, nextSol.commonByWord);
      if (analysis.coveredNodes === nodeCount && isGraphConnected(nodeCount, analysis.usedEdgePairs)) {
        edges = analysis.usedEdgePairs;
        sol = nextSol;
        removed = true;
        break;
      }
    }
    if (!removed) return null;
  }

  if (sol.obscurePaths.length > 0 || sol.duplicateCommonWords > 0) return null;

  // Prune any dead edges
  let analysis = analyzeCommonSolution(nodeCount, sol.commonByWord);
  if (analysis.coveredNodes !== nodeCount) return null;
  edges = analysis.usedEdgePairs;
  if (!isGraphConnected(nodeCount, edges)) return null;

  // 5. Enrich edges to hit target word count and rich interlocking web
  const existingKeys = new Set(edges.map(([u, v]) => edgeKey(u, v)));
  const potentialEdges = [];
  for (let u = 0; u < nodeCount; u++) {
    for (let i = 0; i < adj8[u].length; i++) {
      const v = adj8[u][i];
      if (u < v && !existingKeys.has(`${u}-${v}`)) {
        potentialEdges.push([u, v]);
      }
    }
  }
  shuffleInPlace(potentialEdges, rng);

  const targetCount =
    preset.minWords + Math.floor(rng() * (preset.maxWords - preset.minWords - 1));
  const maxTryEdges = Math.min(potentialEdges.length, size * size * 2);

  for (let i = 0; i < maxTryEdges; i++) {
    if (sol.commonByWord.size >= targetCount) break;
    const cand = potentialEdges[i];
    const nextEdges = [...edges, cand];
    const nextSol = solveGraph(letters, nextEdges, trie);
    if (nextSol.aborted) continue;
    if (nextSol.obscurePaths.length > 0 || nextSol.duplicateCommonWords > 0) continue;
    if (nextSol.commonByWord.size <= sol.commonByWord.size) continue;
    if (nextSol.commonByWord.size > preset.maxWords) continue;

    // Confirm the newly added edge is actually used by at least one common word
    const nextAnalysis = analyzeCommonSolution(nodeCount, nextSol.commonByWord);
    const candKey = edgeKey(cand[0], cand[1]);
    if (!nextAnalysis.edgeUsage.has(candKey)) continue;

    edges = nextAnalysis.usedEdgePairs;
    sol = nextSol;
  }

  return evaluatePuzzle(size, letters, edges, sol.commonByWord, preset);
}

/**
 * Generates a high-quality puzzle for `size` (4, 5, or 6).
 *
 * Options:
 * - seed: numeric seed (default: Date.now() ^ random)
 * - maxAttempts: max generation attempts before returning best found (default: 400)
 * - bestOf: number of valid puzzles to compare and return the highest-scored (default: 3)
 * - usedAnchors: optional Set<string> of anchor words to avoid repeating across a pack
 * - timeBudgetMs: optional soft wall-clock cap for interactive browser responsiveness
 */
export function generatePuzzle(size, trie, wordsByLen, options = {}) {
  const preset = GRID_PRESETS[size] || GRID_PRESETS[4];
  const seed = options.seed ?? ((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
  const rng = createRng(seed);
  const adj8 = getAllAdjacent8Neighbors(size);
  const maxAttempts = options.maxAttempts ?? (size === 6 ? 700 : 450);
  const bestOf = options.bestOf ?? 3;
  const usedAnchors = options.usedAnchors ?? null;
  const timeBudgetMs = options.timeBudgetMs ?? Infinity;
  const startTime = Date.now();

  let best = null;
  let validFound = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (validFound > 0 && Date.now() - startTime >= timeBudgetMs) break;
    const candidate = generateSingleAttempt(
      size,
      adj8,
      trie,
      wordsByLen,
      preset,
      rng,
      usedAnchors
    );
    if (candidate) {
      validFound++;
      if (!best || candidate.meta.score > best.meta.score) {
        best = candidate;
      }
      if (validFound >= bestOf) break;
    }
  }

  return best;
}
