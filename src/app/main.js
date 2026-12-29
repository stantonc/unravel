/**
 * Main application controller for Unravel PWA.
 */

import {
  createGameState,
  submitPath,
  requestHint,
  MIN_WORD_LENGTH,
} from '../core/engine.js';
import {
  loadStore,
  saveStore,
  savePuzzleProgress,
  recordPuzzleFinished,
  restartPuzzleProgress,
  resetStatsAndProgress,
} from './storage.js?v=13';
import {
  setSoundEnabled,
  playWordAccepted,
  playWordRejected,
  playPuzzleComplete,
  playHintSound,
} from './audio.js';
import {
  loadPack,
  findPuzzleById,
  generateFreshPuzzle,
  serializeCustomPuzzle,
} from './library.js';
import { BoardController } from './board.js';

const $ = (id) => document.getElementById(id);

const els = {
  puzzleSelectorBtn: $('puzzleSelectorBtn'),
  puzzleBadgeLabel: $('puzzleBadgeLabel'),
  timerDisplay: $('timerDisplay'),
  soundBtn: $('soundBtn'),
  soundIconOn: $('soundIconOn'),
  soundIconOff: $('soundIconOff'),
  statsBtn: $('statsBtn'),
  themeBtn: $('themeBtn'),
  helpBtn: $('helpBtn'),

  foundCount: $('foundCount'),
  totalCount: $('totalCount'),
  starStatus: $('starStatus'),
  starLabel: $('starLabel'),
  progressTrack: $('progressTrack'),
  progressFill: $('progressFill'),
  traceBar: $('traceBar'),
  traceText: $('traceText'),
  finalStrandBanner: $('finalStrandBanner'),

  board: $('board'),
  edgesLayer: $('edgesLayer'),
  hintEdgesLayer: $('hintEdgesLayer'),
  traceLayer: $('traceLayer'),
  tilesLayer: $('tilesLayer'),
  boardEmptyHint: $('boardEmptyHint'),

  playControls: $('playControls'),
  clearBtn: $('clearBtn'),
  submitBtn: $('submitBtn'),
  hintBtn: $('hintBtn'),
  giveUpBtn: $('giveUpBtn'),

  postGameControls: $('postGameControls'),
  replayPuzzleBtn: $('replayPuzzleBtn'),
  viewSummaryBtn: $('viewSummaryBtn'),
  postNextPuzzleBtn: $('postNextPuzzleBtn'),

  wordsTrayHint: $('wordsTrayHint'),
  expandWordsBtn: $('expandWordsBtn'),
  foundWordsList: $('foundWordsList'),

  libraryDialog: $('libraryDialog'),
  generateFreshBtn: $('generateFreshBtn'),
  generateFreshLabel: $('generateFreshLabel'),
  libraryGrid: $('libraryGrid'),

  resultDialog: $('resultDialog'),
  resultDialogTitle: $('resultDialogTitle'),
  resultSubtitle: $('resultSubtitle'),
  resWords: $('resWords'),
  resTime: $('resTime'),
  resHints: $('resHints'),
  resultWordsList: $('resultWordsList'),
  shareResultBtn: $('shareResultBtn'),
  nextPuzzleBtn: $('nextPuzzleBtn'),

  statsDialog: $('statsDialog'),
  statSolved: $('statSolved'),
  statStreak: $('statStreak'),
  statTotalWords: $('statTotalWords'),
  statCleanSolves: $('statCleanSolves'),
  bestTimesList: $('bestTimesList'),
  resetStatsBtn: $('resetStatsBtn'),

  helpDialog: $('helpDialog'),
  giveUpDialog: $('giveUpDialog'),
  resetStatsDialog: $('resetStatsDialog'),
};

let store = loadStore();
let gameState = null;
let currentLibrarySize = store.currentSize || 4;
let activePreviewWord = null;
let feedbackTimer = null;
let timerInterval = null;
let lastTickMs = null;

function formatTime(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const darkMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

function syncThemeColorMeta(theme) {
  const isDark = theme === 'dark' || (theme === 'system' && darkMediaQuery.matches);
  const color = isDark ? '#151412' : '#F6F3EC';
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute('content', color);
  }
}

function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
  syncThemeColorMeta(theme);
}

darkMediaQuery.addEventListener('change', () => {
  if (store.prefs.theme === 'system') syncThemeColorMeta('system');
});

function applySoundUI(enabled) {
  setSoundEnabled(enabled);
  els.soundIconOn.toggleAttribute('hidden', !enabled);
  els.soundIconOff.toggleAttribute('hidden', enabled);
  els.soundBtn.setAttribute('aria-pressed', String(!enabled));
}

function anyModalOpen() {
  return Boolean(document.querySelector('dialog[open]'));
}

function startTimerLoop() {
  if (timerInterval) return;
  lastTickMs = Date.now();
  timerInterval = setInterval(() => {
    const now = Date.now();
    const dt = now - lastTickMs;
    lastTickMs = now;
    if (
      gameState &&
      gameState.startedAt &&
      !gameState.completed &&
      !gameState.gaveUp &&
      !document.hidden &&
      !anyModalOpen()
    ) {
      gameState.elapsedMs += Math.min(dt, 2000);
      els.timerDisplay.textContent = formatTime(gameState.elapsedMs);
    }
  }, 250);
}

function showFeedback(message, kind = 'info', durationMs = 1500) {
  if (feedbackTimer) clearTimeout(feedbackTimer);
  els.traceBar.className = 'trace-bar';
  if (kind === 'accepted') els.traceBar.classList.add('is-accepted');
  if (kind === 'starred') els.traceBar.classList.add('is-starred');
  if (kind === 'error') els.traceBar.classList.add('is-error', 'is-shake');
  if (kind === 'hint') els.traceBar.classList.add('is-hint');

  els.traceText.className = kind === 'accepted' || kind === 'starred' ? 'trace-word' : 'trace-placeholder';
  els.traceText.textContent = message;

  if (durationMs > 0) {
    feedbackTimer = setTimeout(() => {
      feedbackTimer = null;
      if (board.path.length === 0) {
        renderIdleTraceBar();
      }
    }, durationMs);
  }
}

function renderIdleTraceBar() {
  els.traceBar.className = 'trace-bar';
  if (!gameState) return;
  if (gameState.completed) {
    els.traceBar.classList.add('is-accepted');
    els.traceText.className = 'trace-placeholder';
    els.traceText.textContent = 'Grid unraveled! Tap a word to inspect or load next.';
    return;
  }
  if (gameState.gaveUp) {
    els.traceText.className = 'trace-placeholder';
    els.traceText.textContent = 'Puzzle revealed — tap any word below to view its path.';
    return;
  }
  if (gameState.activeHint) {
    const { word, revealedPrefixLen } = gameState.activeHint;
    const masked = word
      .split('')
      .map((ch, idx) => (idx < revealedPrefixLen ? ch : '·'))
      .join(' ');
    els.traceBar.classList.add('is-hint');
    els.traceText.className = 'trace-word';
    els.traceText.textContent = `HINT: ${masked}`;
    return;
  }
  els.traceText.className = 'trace-placeholder';
  els.traceText.textContent = 'Trace or tap connected letters';
}

const board = new BoardController(
  {
    board: els.board,
    edgesLayer: els.edgesLayer,
    hintEdgesLayer: els.hintEdgesLayer,
    traceLayer: els.traceLayer,
    tilesLayer: els.tilesLayer,
  },
  {
    onFirstInteraction() {
      if (gameState && !gameState.startedAt && !gameState.completed && !gameState.gaveUp) {
        gameState.startedAt = Date.now();
      }
    },
    onPathChange(path) {
      if (feedbackTimer) {
        clearTimeout(feedbackTimer);
        feedbackTimer = null;
      }
      if (!gameState) return;

      if (path.length === 0) {
        renderIdleTraceBar();
      } else {
        const word = path.map((i) => gameState.puzzle.letters[i]).join('');
        els.traceBar.className = 'trace-bar is-tracing';
        els.traceText.className = 'trace-word';
        els.traceText.textContent = word;
      }

      els.clearBtn.disabled = path.length === 0;
      els.submitBtn.disabled = path.length < MIN_WORD_LENGTH;
    },
    onSubmitPath(path) {
      handleWordSubmit(path);
    },
  }
);

function handleWordSubmit(path) {
  if (!gameState) return;
  const result = submitPath(gameState, path);

  els.clearBtn.disabled = true;
  els.submitBtn.disabled = true;

  if (result.status === 'accepted') {
    board.flashAccepted(path);
    board.sync();
    renderHud();
    renderFoundWords();

    if (result.completed) {
      playPuzzleComplete();
      recordPuzzleFinished(store, gameState.puzzle, gameState, true);
      const finishLabel = result.isStarred
        ? `★ ${result.word} — UNRAVELED!`
        : `${result.word} — UNRAVELED!`;
      showFeedback(finishLabel, result.isStarred ? 'starred' : 'accepted', 0);
      setTimeout(() => openResultDialog(true), 420);
    } else {
      playWordAccepted(result.isStarred);
      savePuzzleProgress(store, gameState.puzzle, gameState);
      if (result.isStarred) {
        showFeedback(`★ ${result.word}`, 'starred', 1700);
      } else if (result.isLastWordLeft) {
        showFeedback(`${result.word} · Final strand left!`, 'starred', 2000);
      } else {
        showFeedback(result.word, 'accepted', 1200);
      }
    }
    return;
  }

  playWordRejected();
  if (result.status === 'already-found') {
    showFeedback(`Already found "${result.word}"`, 'error', 1400);
  } else if (result.status === 'too-short') {
    showFeedback('Words must be at least 4 letters', 'error', 1400);
  } else if (result.status === 'not-a-word') {
    showFeedback(`"${result.word}" is not a valid word`, 'error', 1400);
  } else {
    showFeedback('Follow active connecting lines', 'error', 1400);
  }
}

function syncBoardEmptyHint() {
  if (!gameState) {
    els.boardEmptyHint.hidden = true;
    return;
  }
  els.boardEmptyHint.hidden = !(gameState.completed && !activePreviewWord);
}

function previewWord(word, path, isFound) {
  if (activePreviewWord === word) {
    activePreviewWord = null;
    board.setPreviewPath(null);
    renderIdleTraceBar();
  } else {
    activePreviewWord = word;
    board.setPreviewPath(path);
    showFeedback(`Path: ${word}`, isFound ? 'accepted' : 'error', 0);
  }
  syncBoardEmptyHint();
  renderFoundWords();
}

function renderHud() {
  if (!gameState) return;
  const { puzzle, foundSet, starredWords, completed, gaveUp } = gameState;
  const total = puzzle.words.length;
  const found = foundSet.size;
  const pct = total > 0 ? Math.round((found / total) * 100) : 0;

  els.puzzleBadgeLabel.textContent = puzzle.isCustom
    ? `${puzzle.size}×${puzzle.size} · Fresh`
    : `${puzzle.size}×${puzzle.size} · #${puzzle.number || 1}`;

  els.foundCount.textContent = String(found);
  els.totalCount.textContent = String(total);
  els.progressFill.style.width = `${pct}%`;
  els.progressFill.classList.toggle('is-complete', completed);
  els.progressTrack.setAttribute('aria-valuenow', String(pct));

  let starsFound = 0;
  for (const sw of starredWords) {
    if (foundSet.has(sw)) starsFound++;
  }
  els.starLabel.textContent = `${starsFound}/${starredWords.size}`;
  els.starStatus.classList.toggle('is-earned', starsFound === starredWords.size && starredWords.size > 0);

  const isFinished = completed || gaveUp;
  els.finalStrandBanner.hidden = isFinished || total - found !== 1;
  els.playControls.hidden = isFinished;
  els.postGameControls.hidden = !isFinished;
  els.wordsTrayHint.hidden = !isFinished;
  syncBoardEmptyHint();
  if (isFinished) {
    syncNextPuzzleButtons();
  }

  els.hintBtn.disabled = isFinished;
  els.giveUpBtn.disabled = isFinished;
  els.timerDisplay.textContent = formatTime(gameState.elapsedMs);
}

function renderFoundWords() {
  if (!gameState) return;
  const { puzzle, foundWords, foundSet, starredWords, completed, gaveUp } = gameState;
  const isFinished = completed || gaveUp;
  els.foundWordsList.innerHTML = '';

  if (foundWords.length === 0 && !isFinished) {
    const note = document.createElement('span');
    note.className = 'empty-words-note';
    note.textContent = 'Found words appear here. Edges vanish once no remaining word needs them.';
    els.foundWordsList.appendChild(note);
    return;
  }

  // During play show most recently found first; after finish show all words interactive!
  const items = isFinished
    ? puzzle.words.map((w) => ({
        word: w.word,
        path: w.path,
        found: foundSet.has(w.word),
        starred: starredWords.has(w.word),
      }))
    : [...foundWords].reverse().map((word) => ({
        word,
        path: gameState.wordMap.get(word)?.path,
        found: true,
        starred: starredWords.has(word),
      }));

  for (const item of items) {
    const chip = document.createElement(isFinished ? 'button' : 'span');
    if (isFinished) chip.type = 'button';
    chip.className = 'word-chip';
    if (item.starred) chip.classList.add('is-starred');
    if (!item.found) chip.classList.add('is-missed');
    if (isFinished) {
      chip.classList.add('is-interactive');
      if (activePreviewWord === item.word) {
        chip.classList.add('is-active-preview');
        chip.setAttribute('aria-pressed', 'true');
      }
      chip.addEventListener('click', () => {
        previewWord(item.word, item.path, item.found);
      });
    }
    chip.textContent = item.starred ? `★ ${item.word}` : item.word;
    els.foundWordsList.appendChild(chip);
  }

  requestAnimationFrame(syncExpandWordsBtn);
}

function syncExpandWordsBtn() {
  const expanded = els.foundWordsList.classList.contains('is-expanded');
  const overflows = els.foundWordsList.scrollHeight > els.foundWordsList.clientHeight + 2;
  els.expandWordsBtn.hidden = !expanded && !overflows;
  els.expandWordsBtn.setAttribute('aria-expanded', String(expanded));
  els.expandWordsBtn.textContent = expanded ? 'Collapse' : 'Show all';
}

async function loadPuzzle(puzzle) {
  gameState = createGameState(puzzle);
  activePreviewWord = null;
  els.foundWordsList.classList.remove('is-expanded');
  store.currentPuzzleId = puzzle.id;
  store.currentSize = puzzle.size;
  if (puzzle.isCustom) {
    store.customPuzzles[puzzle.id] = serializeCustomPuzzle(puzzle);
  }

  // Hydrate saved progress if present
  const saved = store.progress[puzzle.id];
  if (saved) {
    for (const w of saved.foundWords || []) {
      if (gameState.wordMap.has(w)) {
        gameState.foundSet.add(w);
        gameState.foundWords.push(w);
      }
    }
    gameState.hintsUsed = saved.hintsUsed || 0;
    gameState.elapsedMs = saved.elapsedMs || 0;
    gameState.gaveUp = Boolean(saved.gaveUp);
    gameState.completed = Boolean(saved.completed || gameState.foundSet.size === puzzle.words.length);
    if (gameState.foundWords.length > 0 && !gameState.completed && !gameState.gaveUp) {
      gameState.startedAt = Date.now();
    }
  }

  saveStore(store);
  board.mount(gameState);
  renderHud();
  renderFoundWords();
  renderIdleTraceBar();
}

/* ==========================================================================
   Modals: Library, Results, Stats, Help, Give Up
   ========================================================================== */

async function renderLibrary(size) {
  currentLibrarySize = size;
  els.generateFreshLabel.textContent = `New ${size}×${size}`;

  document.querySelectorAll('.size-tab').forEach((tab) => {
    tab.setAttribute('aria-selected', String(Number(tab.dataset.size) === size));
  });

  els.libraryGrid.innerHTML = '<span class="empty-words-note">Loading puzzles...</span>';
  const pack = await loadPack(size);
  els.libraryGrid.innerHTML = '';

  for (const puzzle of pack) {
    const prog = store.progress[puzzle.id];
    const isSolved = Boolean(prog?.completed);
    const isCurrent = gameState?.puzzle.id === puzzle.id;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'puzzle-card';
    if (isSolved) btn.classList.add('is-solved');
    if (isCurrent) btn.classList.add('is-current');

    const top = document.createElement('div');
    top.className = 'puzzle-card-top';
    top.innerHTML = `<span>#${puzzle.number}</span>${
      isSolved ? '<span class="puzzle-card-check" aria-label="Solved">✓</span>' : ''
    }`;

    const meta = document.createElement('div');
    meta.className = 'puzzle-card-meta';
    if (isSolved && prog.elapsedMs) {
      meta.textContent = `${formatTime(prog.elapsedMs)} · ${puzzle.words.length}w`;
    } else if (prog && prog.foundWords?.length > 0 && !prog.gaveUp) {
      meta.textContent = `${prog.foundWords.length}/${puzzle.words.length} found`;
    } else {
      meta.textContent = `${puzzle.words.length} words`;
    }

    btn.append(top, meta);
    btn.addEventListener('click', async () => {
      els.libraryDialog.close();
      await loadPuzzle(puzzle);
    });
    els.libraryGrid.appendChild(btn);
  }
}

function openResultDialog(wasCompleted) {
  if (!gameState) return;
  const { puzzle, foundSet, starredWords, elapsedMs, hintsUsed } = gameState;
  const total = puzzle.words.length;
  const found = foundSet.size;

  els.resultDialogTitle.textContent = wasCompleted ? 'Unraveled!' : 'Puzzle Revealed';
  els.resultSubtitle.textContent = wasCompleted
    ? `You cleared every strand of ${puzzle.size}×${puzzle.size} ${puzzle.isCustom ? 'Fresh' : `#${puzzle.number}`}.`
    : `You found ${found} of ${total} words. Tap any word below to highlight its path on the board.`;

  els.resWords.textContent = `${found}/${total}`;
  els.resTime.textContent = formatTime(elapsedMs);
  els.resHints.textContent = String(hintsUsed);

  els.resultWordsList.innerHTML = '';
  for (const entry of puzzle.words) {
    const isFound = foundSet.has(entry.word);
    const isStarred = starredWords.has(entry.word);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'word-chip is-interactive';
    if (isStarred) btn.classList.add('is-starred');
    if (!isFound) btn.classList.add('is-missed');
    btn.textContent = isStarred ? `★ ${entry.word}` : entry.word;
    btn.addEventListener('click', () => {
      els.resultDialog.close();
      activePreviewWord = null;
      previewWord(entry.word, entry.path, isFound);
    });
    els.resultWordsList.appendChild(btn);
  }

  els.resultDialog.showModal();
}

function openStatsDialog() {
  const { stats } = store;
  els.statSolved.textContent = String(stats.solvedCount);
  els.statStreak.textContent = String(stats.currentStreak);
  els.statTotalWords.textContent = String(stats.totalWordsFound);
  els.statCleanSolves.textContent = String(stats.cleanSolves);

  els.bestTimesList.innerHTML = '';
  for (const [size, label] of [
    [4, '4×4 Classic'],
    [5, '5×5 Standard'],
    [6, '6×6 Grand'],
  ]) {
    const row = document.createElement('div');
    row.className = 'best-time-row';
    const solved = stats.solvedBySize[size] || 0;
    const best = stats.bestTimeBySize[size];
    row.innerHTML = `<span>${label} (${solved} solved)</span><strong>${
      best !== null ? formatTime(best) : '—'
    }</strong>`;
    els.bestTimesList.appendChild(row);
  }

  els.statsDialog.showModal();
}

async function findNextPackPuzzle() {
  if (!gameState || gameState.puzzle.isCustom) return null;
  const size = gameState.puzzle.size;
  const pack = await loadPack(size);
  const currentIdx = pack.findIndex((p) => p.id === gameState.puzzle.id);

  for (let offset = 1; offset <= pack.length; offset++) {
    const cand = pack[(currentIdx + offset) % pack.length];
    const prog = store.progress[cand.id];
    if (!prog?.completed && !prog?.gaveUp) {
      return cand;
    }
  }
  return null;
}

async function syncNextPuzzleButtons() {
  if (!gameState) return;
  const nextPack = await findNextPackPuzzle();
  const label = nextPack ? 'Next Puzzle →' : 'Fresh Puzzle →';
  els.postNextPuzzleBtn.textContent = label;
  els.nextPuzzleBtn.textContent = label;
}

async function loadNextPuzzle() {
  if (!gameState) return;
  const size = gameState.puzzle.size;
  const nextPack = await findNextPackPuzzle();
  if (nextPack) {
    await loadPuzzle(nextPack);
    return;
  }

  const fresh = await generateFreshPuzzle(size);
  await loadPuzzle(fresh);
  showFeedback(`Fresh ${fresh.size}×${fresh.size} grid ready!`, 'accepted', 1600);
}

/* ==========================================================================
   Event Wiring & Dialog Light-Dismiss Fallback (Modern Web Guidance)
   ========================================================================== */

function setupDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

els.puzzleSelectorBtn.addEventListener('click', async () => {
  await renderLibrary(gameState?.puzzle.size || currentLibrarySize);
  els.libraryDialog.showModal();
});

document.querySelectorAll('.size-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    renderLibrary(Number(tab.dataset.size));
  });
});

els.generateFreshBtn.addEventListener('click', async () => {
  const prevLabel = els.generateFreshLabel.textContent;
  els.generateFreshBtn.disabled = true;
  els.generateFreshLabel.textContent = 'Generating…';
  try {
    const fresh = await generateFreshPuzzle(currentLibrarySize);
    els.libraryDialog.close();
    await loadPuzzle(fresh);
    showFeedback(`Fresh ${fresh.size}×${fresh.size} grid ready!`, 'accepted', 1600);
  } catch (err) {
    showFeedback(err.message || 'Generation failed', 'error', 1800);
  } finally {
    els.generateFreshBtn.disabled = false;
    els.generateFreshLabel.textContent = prevLabel;
  }
});

els.clearBtn.addEventListener('click', () => board.clearSelection());
els.submitBtn.addEventListener('click', () => board.submitCurrentPath());

els.hintBtn.addEventListener('click', () => {
  if (!gameState || gameState.completed || gameState.gaveUp) return;
  if (!gameState.startedAt) gameState.startedAt = Date.now();
  const hint = requestHint(gameState);
  if (!hint) return;
  playHintSound();
  savePuzzleProgress(store, gameState.puzzle, gameState);
  board.clearSelection();
  board.sync();
  renderIdleTraceBar();
});

els.giveUpBtn.addEventListener('click', () => {
  if (!gameState || gameState.completed || gameState.gaveUp) return;
  els.giveUpDialog.returnValue = '';
  els.giveUpDialog.showModal();
});

els.giveUpDialog.addEventListener('close', () => {
  const choice = els.giveUpDialog.returnValue;
  els.giveUpDialog.returnValue = '';
  if (choice === 'confirm' && gameState && !gameState.completed) {
    gameState.gaveUp = true;
    gameState.activeHint = null;
    board.clearSelection();
    recordPuzzleFinished(store, gameState.puzzle, gameState, false);
    board.sync();
    renderHud();
    renderFoundWords();
    renderIdleTraceBar();
    openResultDialog(false);
  }
});

async function handleAdvancePuzzle(btn, closeResultModal = false) {
  const prevText = btn.textContent;
  const isFresh = prevText.includes('Fresh');
  btn.disabled = true;
  btn.textContent = isFresh ? 'Generating…' : 'Loading…';
  try {
    await loadNextPuzzle();
    if (closeResultModal && els.resultDialog.open) {
      els.resultDialog.close();
    }
  } catch (err) {
    if (closeResultModal && els.resultDialog.open) {
      els.resultDialog.close();
    }
    showFeedback(err.message || 'Could not load next puzzle', 'error', 1800);
  } finally {
    btn.disabled = false;
    btn.textContent = prevText;
  }
}

els.nextPuzzleBtn.addEventListener('click', () => handleAdvancePuzzle(els.nextPuzzleBtn, true));

els.replayPuzzleBtn.addEventListener('click', async () => {
  if (!gameState) return;
  const puzzle = gameState.puzzle;
  restartPuzzleProgress(store, puzzle.id);
  await loadPuzzle(puzzle);
  showFeedback('Puzzle reset — go!', 'info', 1300);
});

els.viewSummaryBtn.addEventListener('click', () => {
  if (!gameState) return;
  openResultDialog(gameState.completed);
});

els.postNextPuzzleBtn.addEventListener('click', () => handleAdvancePuzzle(els.postNextPuzzleBtn, false));

els.shareResultBtn.addEventListener('click', async () => {
  if (!gameState) return;
  const { puzzle, foundSet, starredWords, elapsedMs, hintsUsed, completed } = gameState;
  const starsFound = [...starredWords].filter((w) => foundSet.has(w)).length;
  const label = puzzle.isCustom ? `${puzzle.size}×${puzzle.size} Fresh` : `${puzzle.size}×${puzzle.size} #${puzzle.number}`;
  const text = [
    `Unravel ${label} ${completed ? '✨' : ''}`.trim(),
    `${foundSet.size}/${puzzle.words.length} words · ${'★'.repeat(starsFound)}${'☆'.repeat(starredWords.size - starsFound)}`,
    `⏱ ${formatTime(elapsedMs)}${hintsUsed === 0 ? ' · No hints' : ` · ${hintsUsed} hint${hintsUsed === 1 ? '' : 's'}`}`,
  ].join('\n');

  try {
    await navigator.clipboard.writeText(text);
    els.shareResultBtn.textContent = 'Copied!';
    setTimeout(() => {
      els.shareResultBtn.textContent = 'Copy Summary';
    }, 1500);
  } catch {
    els.shareResultBtn.textContent = 'Copy unavailable';
  }
});

els.soundBtn.addEventListener('click', () => {
  store.prefs.sound = !store.prefs.sound;
  applySoundUI(store.prefs.sound);
  saveStore(store);
});

els.themeBtn.addEventListener('click', () => {
  const order = ['system', 'light', 'dark'];
  const next = order[(order.indexOf(store.prefs.theme) + 1) % order.length];
  store.prefs.theme = next;
  applyTheme(next);
  saveStore(store);
  showFeedback(`Theme: ${next[0].toUpperCase() + next.slice(1)}`, 'info', 1100);
});

els.statsBtn.addEventListener('click', openStatsDialog);
els.resetStatsBtn.addEventListener('click', () => {
  els.statsDialog.close();
  els.resetStatsDialog.returnValue = '';
  els.resetStatsDialog.showModal();
});

els.resetStatsDialog.addEventListener('close', async () => {
  const choice = els.resetStatsDialog.returnValue;
  els.resetStatsDialog.returnValue = '';
  if (choice === 'confirm') {
    resetStatsAndProgress(store);
    const puzzleToReload =
      gameState && !gameState.puzzle.isCustom
        ? gameState.puzzle
        : await findPuzzleById('4x4-001');
    await loadPuzzle(puzzleToReload);
    showFeedback('Stats & progress reset', 'info', 1600);
  }
});

els.helpBtn.addEventListener('click', () => els.helpDialog.showModal());

els.expandWordsBtn.addEventListener('click', () => {
  els.foundWordsList.classList.toggle('is-expanded');
  syncExpandWordsBtn();
});

window.addEventListener('resize', syncExpandWordsBtn);

// Desktop keyboard controls
window.addEventListener('keydown', (e) => {
  if (anyModalOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Enter') {
    if (board.path.length >= MIN_WORD_LENGTH) {
      e.preventDefault();
      board.submitCurrentPath();
    }
  } else if (e.key === 'Backspace') {
    if (board.path.length > 0) {
      e.preventDefault();
      board.handleBackspace();
    }
  } else if (e.key === 'Escape') {
    board.clearSelection();
  } else if (/^[a-zA-Z]$/.test(e.key)) {
    e.preventDefault();
    board.handleTypedChar(e.key.toUpperCase());
  }
});

// Save elapsed time cleanly when leaving tab
document.addEventListener('visibilitychange', () => {
  if (document.hidden && gameState && !gameState.completed && !gameState.gaveUp) {
    savePuzzleProgress(store, gameState.puzzle, gameState);
  }
});

// Register offline PWA Service Worker (bypass HTTP cache for SW updates)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}

// Boot
async function init() {
  applyTheme(store.prefs.theme);
  applySoundUI(store.prefs.sound);
  setupDialogLightDismissFallback();
  startTimerLoop();

  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  const initialPuzzle = await findPuzzleById(store.currentPuzzleId, store.customPuzzles);
  await loadPuzzle(initialPuzzle);
}

init();
