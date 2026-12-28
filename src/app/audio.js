/**
 * Tactile Web Audio synthesizer + Android haptic feedback for Unravel.
 * Zero external audio assets needed — crisp, warm, and works 100% offline.
 */

let audioCtx = null;
let soundEnabled = true;

export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
}

export function isSoundEnabled() {
  return soundEnabled;
}

function getContext() {
  if (!soundEnabled) return null;
  if (!audioCtx && typeof window !== 'undefined') {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function vibrate(pattern) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on devices without vibration API
  }
}

function playTone(freq, duration, type = 'sine', gainPeak = 0.08, delay = 0) {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.015);
}

// Gentle pentatonic step scale as user traces letters
const STEP_NOTES = [329.63, 369.99, 415.30, 493.88, 554.37, 659.25, 739.99, 830.61, 987.77];

export function playTileStep(stepIndex) {
  const note = STEP_NOTES[Math.min(stepIndex, STEP_NOTES.length - 1)];
  playTone(note, 0.065, 'triangle', 0.055);
  vibrate(7);
}

export function playWordAccepted(isStarred = false) {
  if (isStarred) {
    playTone(523.25, 0.14, 'triangle', 0.08, 0);
    playTone(659.25, 0.16, 'triangle', 0.08, 0.06);
    playTone(783.99, 0.18, 'triangle', 0.09, 0.12);
    playTone(1046.5, 0.28, 'sine', 0.09, 0.18);
    vibrate([14, 30, 22]);
  } else {
    playTone(440, 0.11, 'triangle', 0.07, 0);
    playTone(554.37, 0.16, 'triangle', 0.075, 0.055);
    vibrate(14);
  }
}

export function playWordRejected() {
  playTone(195, 0.11, 'sine', 0.06, 0);
  playTone(165, 0.13, 'sine', 0.05, 0.06);
  vibrate([10, 20, 10]);
}

export function playPuzzleComplete() {
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
  notes.forEach((n, idx) => {
    playTone(n, 0.26, 'triangle', 0.08, idx * 0.075);
  });
  vibrate([20, 35, 20, 35, 45]);
}

export function playHintSound() {
  playTone(587.33, 0.12, 'sine', 0.055, 0);
  playTone(739.99, 0.16, 'sine', 0.05, 0.07);
  vibrate(10);
}
