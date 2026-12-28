/**
 * Core graph word-finding engine for Unravel.
 *
 * Rules:
 * - Grid of size N x N (N >= 4), cells indexed 0 .. N*N - 1 (row-major).
 * - Undirected edges connect 8-way adjacent cells (including crossing X-diagonals).
 * - Words must be >= 4 letters, following active edges without reusing any tile.
 * - An edge remains active iff at least one unfound puzzle word uses it.
 * - A tile remains active iff at least one unfound puzzle word visits it.
 * - When only 1 word remains unfound, the active graph is guaranteed to be a single
 *   unbranched chain of tiles and edges.
 */

import { TIER_COMMON, TIER_OBSCURE } from './trie.js';

export const MIN_WORD_LENGTH = 4;

export function edgeKey(u, v) {
  return u < v ? `${u}-${v}` : `${v}-${u}`;
}

export function normalizeEdge(u, v) {
  return u < v ? [u, v] : [v, u];
}

export function areAdjacent8(u, v, size) {
  if (u === v) return false;
  const ur = Math.floor(u / size);
  const uc = u % size;
  const vr = Math.floor(v / size);
  const vc = v % size;
  return Math.abs(ur - vr) <= 1 && Math.abs(uc - vc) <= 1;
}

export function getAllAdjacent8Neighbors(size) {
  const count = size * size;
  const adj = Array.from({ length: count }, () => []);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const u = r * size + c;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
            adj[u].push(nr * size + nc);
          }
        }
      }
    }
  }
  return adj;
}

export function buildAdjacencyFromEdges(nodeCount, edges) {
  const adj = Array.from({ length: nodeCount }, () => []);
  for (let i = 0; i < edges.length; i++) {
    const [u, v] = edges[i];
    adj[u].push(v);
    adj[v].push(u);
  }
  return adj;
}

export function isGraphConnected(nodeCount, edges) {
  if (nodeCount === 0) return true;
  const adj = buildAdjacencyFromEdges(nodeCount, edges);
  const visited = new Uint8Array(nodeCount);
  const stack = [0];
  visited[0] = 1;
  let seen = 1;

  while (stack.length > 0) {
    const u = stack.pop();
    const neighbors = adj[u];
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      if (!visited[v]) {
        visited[v] = 1;
        seen++;
        stack.push(v);
      }
    }
  }
  return seen === nodeCount;
}

/**
 * Exhaustively enumerates every simple path (length >= 4) on the graph that spells
 * either a COMMON or OBSCURE word in `trie`.
 *
 * Returns:
 * - commonByWord: Map<string, number[][]>  (all simple paths per common word)
 * - obscurePaths: Array<{ word: string, path: number[] }>
 * - duplicateCommonWords: number (count of common words with > 1 distinct path)
 * - aborted: boolean (true if search exceeded safety cap on overly dense graphs)
 */
export function solveGraph(letters, edges, trie, options = {}) {
  const maxPaths = options.maxPaths ?? 6000;
  const maxWordLen = options.maxWordLen ?? 14;
  const nodeCount = letters.length;
  const adj = buildAdjacencyFromEdges(nodeCount, edges);
  const codes = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    codes[i] = letters.charCodeAt(i);
  }

  const commonByWord = new Map();
  const obscurePaths = [];
  const visited = new Uint8Array(nodeCount);
  const path = [];
  const chars = [];
  let totalFound = 0;
  let aborted = false;

  function dfs(u, trieNode) {
    if (aborted) return;
    const nextNode = trie.step(trieNode, codes[u]);
    if (nextNode === 0) return;

    visited[u] = 1;
    path.push(u);
    chars.push(letters[u]);

    if (path.length >= MIN_WORD_LENGTH) {
      const t = trie.tier[nextNode];
      if (t === TIER_COMMON) {
        const w = chars.join('');
        let list = commonByWord.get(w);
        if (!list) {
          list = [];
          commonByWord.set(w, list);
        }
        list.push(path.slice());
        totalFound++;
        if (totalFound >= maxPaths) {
          aborted = true;
        }
      } else if (t === TIER_OBSCURE) {
        obscurePaths.push({ word: chars.join(''), path: path.slice() });
        totalFound++;
        if (totalFound >= maxPaths) {
          aborted = true;
        }
      }
    }

    if (!aborted && path.length < maxWordLen) {
      const neighbors = adj[u];
      for (let i = 0; i < neighbors.length; i++) {
        const v = neighbors[i];
        if (!visited[v]) {
          dfs(v, nextNode);
          if (aborted) break;
        }
      }
    }

    visited[u] = 0;
    path.pop();
    chars.pop();
  }

  for (let start = 0; start < nodeCount; start++) {
    if (aborted) break;
    dfs(start, 0);
  }

  let duplicateCommonWords = 0;
  for (const paths of commonByWord.values()) {
    if (paths.length > 1) duplicateCommonWords++;
  }

  return { commonByWord, obscurePaths, duplicateCommonWords, aborted };
}

/**
 * Computes which edges and tiles remain active given the puzzle's words and the set
 * of already-found word strings.
 */
export function computeActiveGraph(puzzle, foundWordsSet) {
  const nodeCount = puzzle.size * puzzle.size;
  const activeNodes = new Set();
  const activeEdgeKeys = new Set();
  const nodeWordCounts = new Int32Array(nodeCount);
  const edgeWordCounts = new Map();

  for (let i = 0; i < puzzle.words.length; i++) {
    const entry = puzzle.words[i];
    if (foundWordsSet.has(entry.word)) continue;
    const p = entry.path;
    for (let j = 0; j < p.length; j++) {
      const u = p[j];
      activeNodes.add(u);
      nodeWordCounts[u]++;
      if (j > 0) {
        const key = edgeKey(p[j - 1], u);
        activeEdgeKeys.add(key);
        edgeWordCounts.set(key, (edgeWordCounts.get(key) || 0) + 1);
      }
    }
  }

  return {
    activeNodes,
    activeEdgeKeys,
    nodeWordCounts,
    edgeWordCounts,
  };
}

/**
 * Creates a clean, inspectable game session state for a puzzle.
 */
export function createGameState(puzzle) {
  const maxLen = puzzle.words.reduce((m, w) => Math.max(m, w.word.length), 0);
  const starredWords = new Set(
    puzzle.words.filter((w) => w.word.length === maxLen).map((w) => w.word)
  );
  const wordMap = new Map(puzzle.words.map((w) => [w.word, w]));

  return {
    puzzle,
    wordMap,
    starredWords,
    maxWordLength: maxLen,
    foundWords: [], // ordered as discovered
    foundSet: new Set(),
    hintsUsed: 0,
    activeHint: null, // { word, revealedPrefixLen, path }
    gaveUp: false,
    completed: false,
    startedAt: null,
    elapsedMs: 0,
  };
}

/**
 * Validates whether a traced path is legal on the currently active graph and submits it.
 */
export function submitPath(state, path) {
  if (state.completed || state.gaveUp) {
    return { status: 'finished' };
  }
  if (!path || path.length < MIN_WORD_LENGTH) {
    return { status: 'too-short', word: path ? path.map((i) => state.puzzle.letters[i]).join('') : '' };
  }

  const { activeNodes, activeEdgeKeys } = computeActiveGraph(state.puzzle, state.foundSet);
  const seen = new Set();

  for (let i = 0; i < path.length; i++) {
    const u = path[i];
    if (!activeNodes.has(u) || seen.has(u)) {
      return { status: 'invalid-path' };
    }
    seen.add(u);
    if (i > 0) {
      const key = edgeKey(path[i - 1], u);
      if (!activeEdgeKeys.has(key)) {
        return { status: 'invalid-path' };
      }
    }
  }

  const word = path.map((i) => state.puzzle.letters[i]).join('');

  if (state.foundSet.has(word)) {
    return { status: 'already-found', word };
  }

  const entry = state.wordMap.get(word);
  if (!entry) {
    return { status: 'not-a-word', word };
  }

  // Record before state to compute exact newly cleared nodes & edges for animations!
  const before = { activeNodes, activeEdgeKeys };
  state.foundSet.add(word);
  state.foundWords.push(word);

  if (state.activeHint && state.activeHint.word === word) {
    state.activeHint = null;
  }

  const after = computeActiveGraph(state.puzzle, state.foundSet);

  const removedNodes = [];
  for (const u of before.activeNodes) {
    if (!after.activeNodes.has(u)) removedNodes.push(u);
  }
  const removedEdges = [];
  for (const k of before.activeEdgeKeys) {
    if (!after.activeEdgeKeys.has(k)) removedEdges.push(k);
  }

  const remainingCount = state.puzzle.words.length - state.foundSet.size;
  if (remainingCount === 0) {
    state.completed = true;
  }

  return {
    status: 'accepted',
    word,
    isStarred: state.starredWords.has(word),
    removedNodes,
    removedEdges,
    remainingCount,
    isLastWordLeft: remainingCount === 1,
    completed: state.completed,
  };
}

/**
 * Progressive gentle hint system:
 * - First tap picks an unfound word (preferring shorter/easier words first so clearing
 *   edges opens up the board naturally, unless only starred words remain) and reveals
 *   the first 2 tiles + direction edge + letter pattern.
 * - Subsequent taps on the same unfound word reveal one more tile along the path.
 */
export function requestHint(state) {
  if (state.completed || state.gaveUp) return null;

  const remaining = state.puzzle.words.filter((w) => !state.foundSet.has(w.word));
  if (remaining.length === 0) return null;

  // Continue escalating existing hint if that word is still unfound
  if (state.activeHint && !state.foundSet.has(state.activeHint.word)) {
    const nextLen = Math.min(state.activeHint.path.length, state.activeHint.revealedPrefixLen + 1);
    state.activeHint = {
      ...state.activeHint,
      revealedPrefixLen: nextLen,
    };
    state.hintsUsed++;
    return state.activeHint;
  }

  // Otherwise choose the shortest remaining word (tie-break: highest edge-clearing impact)
  const { edgeWordCounts } = computeActiveGraph(state.puzzle, state.foundSet);
  const scored = remaining.map((entry) => {
    let uniqueEdges = 0;
    for (let i = 1; i < entry.path.length; i++) {
      if (edgeWordCounts.get(edgeKey(entry.path[i - 1], entry.path[i])) === 1) {
        uniqueEdges++;
      }
    }
    return { entry, uniqueEdges };
  });

  scored.sort((a, b) => {
    if (a.entry.word.length !== b.entry.word.length) {
      return a.entry.word.length - b.entry.word.length;
    }
    return b.uniqueEdges - a.uniqueEdges;
  });

  const target = scored[0].entry;
  state.activeHint = {
    word: target.word,
    path: target.path,
    revealedPrefixLen: Math.min(2, target.path.length),
  };
  state.hintsUsed++;
  return state.activeHint;
}

/**
 * Checks whether the active graph when 1 word remains is strictly a single unbranched
 * simple path (every internal node degree 2, exactly two endpoints degree 1).
 */
export function isSingleUnbranchedChain(puzzle, foundWordsSet) {
  const { activeNodes, activeEdgeKeys } = computeActiveGraph(puzzle, foundWordsSet);
  const n = activeNodes.size;
  if (n < MIN_WORD_LENGTH) return false;
  if (activeEdgeKeys.size !== n - 1) return false;

  const deg = new Map();
  for (const u of activeNodes) deg.set(u, 0);
  for (const key of activeEdgeKeys) {
    const [a, b] = key.split('-').map(Number);
    deg.set(a, (deg.get(a) || 0) + 1);
    deg.set(b, (deg.get(b) || 0) + 1);
  }

  let deg1 = 0;
  let deg2 = 0;
  for (const d of deg.values()) {
    if (d === 1) deg1++;
    else if (d === 2) deg2++;
    else return false;
  }
  return deg1 === 2 && deg2 === n - 2;
}
