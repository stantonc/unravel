/**
 * Interactive SVG + DOM letter graph board for Unravel.
 * Supports:
 * - Drag-to-trace with circular hit-testing (diagonal-friendly on 8-way grids)
 * - Drag-back undo
 * - Tap-to-spell (tap adjacent connected tile, tap last tile again to submit)
 * - Keyboard typing (A-Z, Backspace, Enter, Escape)
 * - Hint prefix visualization & post-game word path preview
 */

import { edgeKey, computeActiveGraph, MIN_WORD_LENGTH } from '../core/engine.js';
import { playTileStep } from './audio.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function cellCenterPct(index, size) {
  const r = Math.floor(index / size);
  const c = index % size;
  const pad = size === 4 ? 11 : size === 5 ? 9.5 : 8.5;
  const span = 100 - pad * 2;
  const step = size > 1 ? span / (size - 1) : 0;
  return {
    x: pad + c * step,
    y: pad + r * step,
  };
}

export class BoardController {
  constructor(elements, callbacks) {
    this.boardEl = elements.board;
    this.edgesLayer = elements.edgesLayer;
    this.hintEdgesLayer = elements.hintEdgesLayer;
    this.traceLayer = elements.traceLayer;
    this.tilesLayer = elements.tilesLayer;

    this.onPathChange = callbacks.onPathChange;
    this.onSubmitPath = callbacks.onSubmitPath;
    this.onFirstInteraction = callbacks.onFirstInteraction;

    this.state = null;
    this.activeGraph = { activeNodes: new Set(), activeEdgeKeys: new Set() };
    this.path = [];
    this.previewPath = null;

    this.tileEls = new Map();
    this.edgeEls = new Map();

    // Pointer drag tracking
    this.isPointerDown = false;
    this.activePointerId = null;
    this.dragMovedToAnotherTile = false;
    this.pointerDownTile = null;
    this.pointerDownWasInPath = false;
    this.pointerPct = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.boardEl.addEventListener('pointerdown', (e) => this._handlePointerDown(e));
    window.addEventListener('pointermove', (e) => this._handlePointerMove(e));
    window.addEventListener('pointerup', (e) => this._handlePointerUp(e));
    window.addEventListener('pointercancel', () => this._cancelDrag());
  }

  mount(gameState) {
    this.state = gameState;
    this.path = [];
    this.previewPath = null;
    this.pointerPct = null;

    const { puzzle } = gameState;
    const size = puzzle.size;
    this.boardEl.dataset.size = String(size);

    this.edgesLayer.innerHTML = '';
    this.hintEdgesLayer.innerHTML = '';
    this.traceLayer.innerHTML = '';
    this.tilesLayer.innerHTML = '';
    this.tileEls.clear();
    this.edgeEls.clear();

    const edgeStrokeWidth = size === 4 ? 2.5 : size === 5 ? 2.1 : 1.75;

    // Render all graph edges
    for (let i = 0; i < puzzle.edges.length; i++) {
      const [u, v] = puzzle.edges[i];
      const a = cellCenterPct(u, size);
      const b = cellCenterPct(v, size);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', a.x.toFixed(2));
      line.setAttribute('y1', a.y.toFixed(2));
      line.setAttribute('x2', b.x.toFixed(2));
      line.setAttribute('y2', b.y.toFixed(2));
      line.setAttribute('stroke-width', String(edgeStrokeWidth));
      line.classList.add('graph-edge');
      const key = edgeKey(u, v);
      line.dataset.edgeKey = key;
      this.edgesLayer.appendChild(line);
      this.edgeEls.set(key, line);
    }

    // Render all letter tiles
    const count = size * size;
    for (let i = 0; i < count; i++) {
      const pos = cellCenterPct(i, size);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tile';
      btn.style.left = `${pos.x}%`;
      btn.style.top = `${pos.y}%`;
      btn.dataset.index = String(i);
      btn.textContent = puzzle.letters[i];
      btn.setAttribute('aria-label', `Letter ${puzzle.letters[i]}, row ${Math.floor(i / size) + 1} column ${(i % size) + 1}`);
      this.tilesLayer.appendChild(btn);
      this.tileEls.set(i, btn);
    }

    this.sync();
  }

  clearSelection() {
    if (this.path.length === 0) return;
    this.path = [];
    this.pointerPct = null;
    this._renderTraceAndTileStates();
    this.onPathChange(this.path);
  }

  setPreviewPath(path) {
    this.previewPath = path;
    this.sync();
  }

  flashAccepted(path) {
    for (const idx of path) {
      const el = this.tileEls.get(idx);
      if (el) {
        el.classList.add('is-accepted-flash');
        setTimeout(() => el.classList.remove('is-accepted-flash'), 260);
      }
    }
  }

  /**
   * Synchronizes active/removed tiles, edges, final-strand glow, hints, and trace overlay.
   */
  sync() {
    if (!this.state) return;
    const { puzzle, foundSet, activeHint, completed, gaveUp } = this.state;
    const isFinished = completed || gaveUp;
    const remainingWords = puzzle.words.length - foundSet.size;
    const isFinalStrand = !isFinished && remainingWords === 1;

    // When previewing a revealed word after finish, show all nodes/edges softly dimmed behind it
    this.activeGraph = computeActiveGraph(puzzle, foundSet);

    for (const [key, line] of this.edgeEls.entries()) {
      const active = this.activeGraph.activeEdgeKeys.has(key);
      line.classList.toggle('is-removed', !active && !this.previewPath);
      line.classList.toggle('is-final-strand', active && isFinalStrand);
      if (this.previewPath) {
        line.style.opacity = '0.28';
      } else {
        line.style.opacity = '';
      }
    }

    // Hint edges overlay
    this.hintEdgesLayer.innerHTML = '';
    const hintSet = new Map();
    if (activeHint && !isFinished && !this.previewPath) {
      const size = puzzle.size;
      const strokeW = size === 4 ? 3.2 : size === 5 ? 2.6 : 2.1;
      for (let i = 0; i < activeHint.revealedPrefixLen; i++) {
        hintSet.set(activeHint.path[i], i + 1);
        if (i > 0) {
          const a = cellCenterPct(activeHint.path[i - 1], size);
          const b = cellCenterPct(activeHint.path[i], size);
          const line = document.createElementNS(SVG_NS, 'line');
          line.setAttribute('x1', a.x.toFixed(2));
          line.setAttribute('y1', a.y.toFixed(2));
          line.setAttribute('x2', b.x.toFixed(2));
          line.setAttribute('y2', b.y.toFixed(2));
          line.setAttribute('stroke-width', String(strokeW));
          line.classList.add('hint-edge');
          this.hintEdgesLayer.appendChild(line);
        }
      }
    }

    const previewSet = new Set(this.previewPath || []);

    for (const [idx, el] of this.tileEls.entries()) {
      const active = this.activeGraph.activeNodes.has(idx);
      const inPreview = previewSet.has(idx);
      el.classList.toggle('is-removed', !active && !this.previewPath);
      el.classList.toggle('is-final-strand', active && isFinalStrand);
      el.classList.toggle('is-preview', inPreview);
      el.disabled = !active || isFinished;

      if (this.previewPath && !inPreview) {
        el.style.opacity = '0.26';
      } else {
        el.style.opacity = '';
      }

      const hintOrder = hintSet.get(idx);
      el.classList.toggle('is-hinted', Boolean(hintOrder));
      let badge = el.querySelector('.tile-badge');
      if (hintOrder) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'tile-badge';
          el.appendChild(badge);
        }
        badge.textContent = String(hintOrder);
      } else if (badge) {
        badge.remove();
      }
    }

    this._renderTraceAndTileStates();
  }

  _renderTraceAndTileStates() {
    if (!this.state) return;
    const size = this.state.puzzle.size;
    const selectedSet = new Set(this.path);
    const head = this.path.length > 0 ? this.path[this.path.length - 1] : -1;

    for (const [idx, el] of this.tileEls.entries()) {
      el.classList.toggle('is-selected', selectedSet.has(idx));
      el.classList.toggle('is-head', idx === head);
    }

    this.traceLayer.innerHTML = '';
    const renderPath = this.previewPath || this.path;
    const strokeW = size === 4 ? 3.4 : size === 5 ? 2.8 : 2.3;

    if (renderPath.length >= 2) {
      const pts = renderPath.map((idx) => {
        const p = cellCenterPct(idx, size);
        return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
      });
      const poly = document.createElementNS(SVG_NS, 'polyline');
      poly.setAttribute('points', pts.join(' '));
      poly.setAttribute('stroke-width', String(strokeW));
      poly.classList.add('trace-edge');
      if (this.previewPath) poly.classList.add('is-preview');
      this.traceLayer.appendChild(poly);
    }

    // Live rubber-band line from last traced tile toward finger
    if (this.isPointerDown && !this.previewPath && this.path.length > 0 && this.pointerPct) {
      const last = cellCenterPct(this.path[this.path.length - 1], size);
      const tail = document.createElementNS(SVG_NS, 'line');
      tail.setAttribute('x1', last.x.toFixed(2));
      tail.setAttribute('y1', last.y.toFixed(2));
      tail.setAttribute('x2', this.pointerPct.x.toFixed(2));
      tail.setAttribute('y2', this.pointerPct.y.toFixed(2));
      tail.setAttribute('stroke-width', String(strokeW * 0.72));
      tail.classList.add('trace-tail');
      this.traceLayer.appendChild(tail);
    }
  }

  _eventToBoardPct(e) {
    const rect = this.boardEl.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
    };
  }

  /**
   * Circular inner hit-test around tile centers so diagonal drags across 8-way grids
   * glide smoothly between orthogonal neighbors without accidental hits.
   */
  _hitTestTile(pct, isDragMove = false) {
    if (!this.state) return -1;
    const size = this.state.puzzle.size;
    const pad = size === 4 ? 11 : size === 5 ? 9.5 : 8.5;
    const pitch = (100 - pad * 2) / (size - 1);
    // Slightly tighter radius during drag moves prevents diagonal clipping
    const radius = pitch * (isDragMove ? 0.36 : 0.44);
    const r2 = radius * radius;

    let bestIdx = -1;
    let bestD2 = r2;
    for (const idx of this.activeGraph.activeNodes) {
      const c = cellCenterPct(idx, size);
      const dx = pct.x - c.x;
      const dy = pct.y - c.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  _canExtendTo(nextTile) {
    if (!this.activeGraph.activeNodes.has(nextTile)) return false;
    if (this.path.includes(nextTile)) return false;
    if (this.path.length === 0) return true;
    const prev = this.path[this.path.length - 1];
    return this.activeGraph.activeEdgeKeys.has(edgeKey(prev, nextTile));
  }

  _handlePointerDown(e) {
    if (!this.state || this.state.completed || this.state.gaveUp) return;
    if (e.button !== undefined && e.button !== 0) return;

    this.onFirstInteraction();
    this.previewPath = null;

    const pct = this._eventToBoardPct(e);
    const tile = this._hitTestTile(pct, false);

    if (tile < 0) {
      // Tapping empty board clears tap-selected path
      this.clearSelection();
      return;
    }

    e.preventDefault();
    this.isPointerDown = true;
    this.activePointerId = e.pointerId;
    this.dragMovedToAnotherTile = false;
    this.pointerDownTile = tile;
    this.pointerDownWasInPath = this.path.includes(tile);
    this.pointerPct = pct;

    if (this.path.length === 0) {
      this.path = [tile];
      playTileStep(0);
      this._renderTraceAndTileStates();
      this.onPathChange(this.path);
    } else if (this._canExtendTo(tile)) {
      this.path = [...this.path, tile];
      playTileStep(this.path.length - 1);
      this._renderTraceAndTileStates();
      this.onPathChange(this.path);
    } else if (!this.pointerDownWasInPath) {
      // Starting fresh from an unconnected tile replaces previous tap selection
      this.path = [tile];
      playTileStep(0);
      this._renderTraceAndTileStates();
      this.onPathChange(this.path);
    }
  }

  _handlePointerMove(e) {
    if (!this.isPointerDown || e.pointerId !== this.activePointerId) return;
    if (!this.state || this.state.completed || this.state.gaveUp) return;

    const pct = this._eventToBoardPct(e);
    this.pointerPct = pct;

    const tile = this._hitTestTile(pct, true);
    if (tile >= 0 && this.path.length > 0) {
      const last = this.path[this.path.length - 1];
      if (tile !== last) {
        // Drag-back onto second-to-last tile undoes last step
        if (this.path.length >= 2 && tile === this.path[this.path.length - 2]) {
          this.path = this.path.slice(0, -1);
          this.dragMovedToAnotherTile = true;
          playTileStep(Math.max(0, this.path.length - 1));
          this.onPathChange(this.path);
        } else if (this._canExtendTo(tile)) {
          this.path = [...this.path, tile];
          this.dragMovedToAnotherTile = true;
          playTileStep(this.path.length - 1);
          this.onPathChange(this.path);
        }
      }
    }

    this._renderTraceAndTileStates();
  }

  _handlePointerUp(e) {
    if (!this.isPointerDown || e.pointerId !== this.activePointerId) return;
    this.isPointerDown = false;
    this.activePointerId = null;
    this.pointerPct = null;

    if (this.dragMovedToAnotherTile) {
      // Drag gesture finished -> auto-submit if >= 4 letters, else clear brief aborted drag
      if (this.path.length >= MIN_WORD_LENGTH) {
        const candidate = this.path.slice();
        this.path = [];
        this._renderTraceAndTileStates();
        this.onSubmitPath(candidate);
      } else {
        this.path = [];
        this._renderTraceAndTileStates();
        this.onPathChange(this.path);
      }
      return;
    }

    // Tap gesture handling
    if (this.pointerDownWasInPath && this.pointerDownTile !== null) {
      const idxInPath = this.path.indexOf(this.pointerDownTile);
      if (idxInPath === this.path.length - 1) {
        // Tapped the last tile again -> submit if >= 4 letters, else toggle off if single tile
        if (this.path.length >= MIN_WORD_LENGTH) {
          const candidate = this.path.slice();
          this.path = [];
          this._renderTraceAndTileStates();
          this.onSubmitPath(candidate);
          return;
        }
        if (this.path.length === 1) {
          this.path = [];
          this._renderTraceAndTileStates();
          this.onPathChange(this.path);
          return;
        }
      } else if (idxInPath >= 0) {
        // Tapped an earlier tile -> backtrack to it
        this.path = this.path.slice(0, idxInPath + 1);
        playTileStep(this.path.length - 1);
        this.onPathChange(this.path);
      }
    }

    this._renderTraceAndTileStates();
  }

  _cancelDrag() {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    this.activePointerId = null;
    this.pointerPct = null;
    this._renderTraceAndTileStates();
  }

  /**
   * Keyboard letter input: finds an active valid path matching the typed string.
   */
  handleTypedChar(ch) {
    if (!this.state || this.state.completed || this.state.gaveUp) return;
    this.onFirstInteraction();
    const targetPrefix = this.path.map((i) => this.state.puzzle.letters[i]).join('') + ch;
    const foundPath = this._findActivePathForPrefix(targetPrefix);
    if (foundPath) {
      this.path = foundPath;
      playTileStep(this.path.length - 1);
      this._renderTraceAndTileStates();
      this.onPathChange(this.path);
    }
  }

  handleBackspace() {
    if (this.path.length === 0) return;
    this.path = this.path.slice(0, -1);
    this._renderTraceAndTileStates();
    this.onPathChange(this.path);
  }

  submitCurrentPath() {
    if (this.path.length === 0) return;
    const candidate = this.path.slice();
    this.path = [];
    this._renderTraceAndTileStates();
    this.onSubmitPath(candidate);
  }

  _findActivePathForPrefix(prefix) {
    const { letters } = this.state.puzzle;
    const { activeNodes, activeEdgeKeys } = this.activeGraph;

    // First try extending existing path directly
    if (this.path.length > 0 && prefix.length === this.path.length + 1) {
      const last = this.path[this.path.length - 1];
      const nextCh = prefix[prefix.length - 1];
      for (const u of activeNodes) {
        if (letters[u] === nextCh && !this.path.includes(u) && activeEdgeKeys.has(edgeKey(last, u))) {
          return [...this.path, u];
        }
      }
    }

    // Otherwise DFS for any active path matching `prefix`
    const visited = new Set();
    const cur = [];
    function dfs(depth) {
      if (depth === prefix.length) return true;
      const ch = prefix[depth];
      for (const u of activeNodes) {
        if (visited.has(u) || letters[u] !== ch) continue;
        if (depth > 0 && !activeEdgeKeys.has(edgeKey(cur[depth - 1], u))) continue;
        visited.add(u);
        cur.push(u);
        if (dfs(depth + 1)) return true;
        cur.pop();
        visited.delete(u);
      }
      return false;
    }

    return dfs(0) ? cur : null;
  }
}
