/**
 * Persistent local storage for Unravel progress, stats, and preferences.
 */

const STORAGE_KEY = 'unravel_state_v1';

function defaultData() {
  return {
    prefs: {
      theme: 'system', // 'system' | 'light' | 'dark'
      sound: true,
    },
    currentPuzzleId: '4x4-001',
    currentSize: 4,
    // Saved in-progress sessions keyed by puzzle id: { foundWords, hintsUsed, elapsedMs, gaveUp, completed }
    progress: {},
    // Custom on-demand generated puzzles kept briefly in memory/storage so refresh preserves them
    customPuzzles: {},
    stats: {
      solvedCount: 0,
      solvedBySize: { 4: 0, 5: 0, 6: 0 },
      bestTimeBySize: { 4: null, 5: null, 6: null },
      totalWordsFound: 0,
      cleanSolves: 0, // solved with 0 hints
      currentStreak: 0,
      bestStreak: 0,
    },
  };
}

export function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultData();
    const parsed = JSON.parse(raw);
    const base = defaultData();
    return {
      ...base,
      ...parsed,
      prefs: { ...base.prefs, ...(parsed.prefs || {}) },
      stats: {
        ...base.stats,
        ...(parsed.stats || {}),
        solvedBySize: { ...base.stats.solvedBySize, ...(parsed.stats?.solvedBySize || {}) },
        bestTimeBySize: { ...base.stats.bestTimeBySize, ...(parsed.stats?.bestTimeBySize || {}) },
      },
      progress: parsed.progress || {},
      customPuzzles: parsed.customPuzzles || {},
    };
  } catch {
    return defaultData();
  }
}

export function saveStore(store) {
  try {
    // Keep customPuzzles bounded to the latest 12 so localStorage stays lean
    const customKeys = Object.keys(store.customPuzzles || {});
    if (customKeys.length > 12) {
      const keep = customKeys.slice(-12);
      const trimmed = {};
      for (const k of keep) trimmed[k] = store.customPuzzles[k];
      store.customPuzzles = trimmed;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota errors in private browsing
  }
}

export function recordPuzzleFinished(store, puzzle, gameState, wasCompleted) {
  const prev = store.progress[puzzle.id];
  const alreadyRecorded = Boolean(prev?.recordedFinish);

  store.progress[puzzle.id] = {
    foundWords: [...gameState.foundWords],
    hintsUsed: gameState.hintsUsed,
    elapsedMs: gameState.elapsedMs,
    gaveUp: gameState.gaveUp,
    completed: gameState.completed,
    recordedFinish: true,
  };

  if (!alreadyRecorded) {
    store.stats.totalWordsFound += gameState.foundWords.length;
    if (wasCompleted) {
      store.stats.solvedCount += 1;
      store.stats.solvedBySize[puzzle.size] = (store.stats.solvedBySize[puzzle.size] || 0) + 1;
      store.stats.currentStreak += 1;
      store.stats.bestStreak = Math.max(store.stats.bestStreak, store.stats.currentStreak);
      if (gameState.hintsUsed === 0) {
        store.stats.cleanSolves += 1;
      }
      const prevBest = store.stats.bestTimeBySize[puzzle.size];
      if (prevBest === null || gameState.elapsedMs < prevBest) {
        store.stats.bestTimeBySize[puzzle.size] = gameState.elapsedMs;
      }
    } else {
      store.stats.currentStreak = 0;
    }
  }

  saveStore(store);
}

export function savePuzzleProgress(store, puzzle, gameState) {
  const prev = store.progress[puzzle.id];
  store.progress[puzzle.id] = {
    foundWords: [...gameState.foundWords],
    hintsUsed: gameState.hintsUsed,
    elapsedMs: gameState.elapsedMs,
    gaveUp: gameState.gaveUp,
    completed: gameState.completed,
    recordedFinish: Boolean(prev?.recordedFinish),
  };
  saveStore(store);
}

export function restartPuzzleProgress(store, puzzleId) {
  const prev = store.progress[puzzleId];
  store.progress[puzzleId] = {
    foundWords: [],
    hintsUsed: 0,
    elapsedMs: 0,
    gaveUp: false,
    completed: false,
    recordedFinish: Boolean(prev?.recordedFinish),
  };
  saveStore(store);
}

export function resetStatsAndProgress(store) {
  const fresh = defaultData();
  store.progress = {};
  store.customPuzzles = {};
  store.stats = fresh.stats;
  saveStore(store);
}

