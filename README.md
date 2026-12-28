# Unravel

A mobile-first, offline-capable word-graph puzzle PWA. Trace connected 4+ letter English words across a living letter grid and watch used edges and letters vanish until only the final strand remains.

**Play now:** https://stantonc.github.io/unravel/

## Features

- **Living Word Graph:** 8-way adjacent edges (including crossing diagonals). Whenever a word is found, any edge or tile no longer needed by remaining words disappears — leaving the final word as a single unbranched chain.
- **Curated Two-Tier Vocabulary:** Built from `wamerican` + `wordfreq` Zipf scoring (`16,484` familiar smart-generalist words + `45,972` guard words). Every puzzle is 100% exhaustive with **zero** accidental obscure words and unique paths per word.
- **120 Pre-Generated Puzzles + Unlimited On-Device Generator:**
  - 40 × `4×4` Classic
  - 40 × `5×5` Standard
  - 40 × `6×6` Grand
  - Plus an offline browser-side generator (`New 4×4 / 5×5 / 6×6`) inside the Library modal.
- **Tactile Controls:** Drag-to-trace (with circular diagonal-friendly hit-testing and drag-back undo), tap-to-spell, desktop keyboard support, synthesized Web Audio + haptics, progressive hints, starred longest word(s), timer/stats/streaks, light & dark modes, and full offline PWA caching.

## Local Development & Scripts

Zero build step required — pure ES Modules + Vanilla CSS.

```bash
# Run the local static server (http://localhost:5173)
npm run dev

# Run engine & generator invariant tests
npm test

# Rebuild the two-tier English dictionary (requires python3 + wordfreq + wamerican)
npm run gen:dict

# Regenerate all 120 puzzles across 4x4, 5x5, and 6x6 packs
npm run gen:packs
```

## Installing on Android (Pixel)

Open **https://stantonc.github.io/unravel/** in Chrome on Android and choose **Install app / Add to Home screen** to play 100% offline.

*(If you fork this repository, enable **GitHub Pages** from `main` / `(root)` to host your own copy.)*
