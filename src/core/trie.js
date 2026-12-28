/**
 * Compact flat-array Trie supporting two word tiers:
 *   1 = COMMON (valid target word)
 *   2 = OBSCURE (valid English word we reject grids for forming)
 *
 * Uses typed arrays for fast lookup and low memory overhead in both Node and mobile browsers.
 */

export const TIER_NONE = 0;
export const TIER_COMMON = 1;
export const TIER_OBSCURE = 2;

export class WordTrie {
  constructor(initialCapacity = 160000) {
    this.capacity = initialCapacity;
    this.size = 1; // node 0 is root
    this.children = new Int32Array(this.capacity * 26);
    this.tier = new Uint8Array(this.capacity);
    this.hasCommon = new Uint8Array(this.capacity);
  }

  _grow() {
    const nextCap = this.capacity * 2;
    const nextChildren = new Int32Array(nextCap * 26);
    nextChildren.set(this.children);
    const nextTier = new Uint8Array(nextCap);
    nextTier.set(this.tier);
    const nextHasCommon = new Uint8Array(nextCap);
    nextHasCommon.set(this.hasCommon);
    this.children = nextChildren;
    this.tier = nextTier;
    this.hasCommon = nextHasCommon;
    this.capacity = nextCap;
  }

  insert(word, wordTier) {
    let node = 0;
    const isCommon = wordTier === TIER_COMMON;
    if (isCommon) this.hasCommon[0] = 1;

    for (let i = 0; i < word.length; i++) {
      const code = word.charCodeAt(i) - 65;
      if (code < 0 || code >= 26) return;
      const offset = node * 26 + code;
      let next = this.children[offset];
      if (next === 0) {
        if (this.size >= this.capacity) this._grow();
        next = this.size++;
        this.children[offset] = next;
      }
      node = next;
      if (isCommon) this.hasCommon[node] = 1;
    }

    // COMMON always wins over OBSCURE if a word appears in both
    if (this.tier[node] !== TIER_COMMON) {
      this.tier[node] = wordTier;
    }
  }

  step(node, charCode) {
    const idx = charCode - 65;
    if (idx < 0 || idx >= 26) return 0;
    return this.children[node * 26 + idx];
  }

  lookup(word) {
    let node = 0;
    for (let i = 0; i < word.length; i++) {
      node = this.step(node, word.charCodeAt(i));
      if (node === 0) return TIER_NONE;
    }
    return this.tier[node];
  }

  /**
   * Returns an array of letter indices (0..25) from `node` that lead to at least one COMMON word.
   */
  commonChildLetters(node) {
    const out = [];
    const base = node * 26;
    for (let c = 0; c < 26; c++) {
      const next = this.children[base + c];
      if (next !== 0 && this.hasCommon[next]) {
        out.push(c);
      }
    }
    return out;
  }
}

export function buildTrie(commonWords, obscureWords = []) {
  const trie = new WordTrie(Math.max(40000, (commonWords.length + obscureWords.length) * 3));
  for (let i = 0; i < commonWords.length; i++) {
    const w = commonWords[i];
    if (w) trie.insert(w, TIER_COMMON);
  }
  for (let i = 0; i < obscureWords.length; i++) {
    const w = obscureWords[i];
    if (w) trie.insert(w, TIER_OBSCURE);
  }
  return trie;
}

export function parseWordList(text) {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length >= 4);
}
