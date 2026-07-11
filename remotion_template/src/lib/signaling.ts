// =============================================================================
// signaling — the SPOTLIGHT system (Mayer's signaling principle, d≈0.3+).
// =============================================================================
// July-2026 continuity research: a graphic must never sit uniformly lit while
// the narration walks it. The element CURRENTLY being narrated renders
// emphasized (accent ring/color, full opacity); elements already covered dim to
// a still-readable level; pending elements stay hidden (the existing at_sec
// reveal behavior). Because every payload element already carries an at_sec
// anchor, "currently narrated" is simply the LAST element whose reveal has
// fired — until the next one fires.
//
// Usage inside an archetype (which already computes per-element reveal frames):
//   const cur = activeIndex(frame, fps, startSec, items.map(it => it.at_sec));
//   const sig = signalState(i, cur);              // 'pending'|'active'|'past'
//   style: { opacity: baseOpacity * signalOpacity(sig), ... }
// Active elements may additionally take an accent treatment (ring, glow,
// slight scale); past elements must stay legible (dim, never vanish).
//
// Pure functions of frame — deterministic.

export type SignalState = 'pending' | 'active' | 'past';

// Past elements dim to this factor (still readable — the graphic keeps its
// meaning at a glance; only the emphasis moves).
export const DIM = 0.55;

// Index of the element currently being narrated: the last i whose reveal time
// has passed. -1 before the first reveal.
export function activeIndex(
  frame: number,
  fps: number,
  startSec: number,
  atSecs: (number | undefined | null)[],
): number {
  let cur = -1;
  for (let i = 0; i < atSecs.length; i++) {
    const rel = Math.round(((atSecs[i] ?? startSec) - startSec) * fps);
    if (frame >= rel) cur = i;
  }
  return cur;
}

export function signalState(i: number, cur: number): SignalState {
  if (i > cur) return 'pending';
  return i === cur ? 'active' : 'past';
}

// Opacity multiplier for a signal state (pending handled by reveal logic).
export function signalOpacity(sig: SignalState): number {
  return sig === 'past' ? DIM : 1;
}

// A gentle emphasis scale for the active element (applied on top of entrance).
export function signalScale(sig: SignalState): number {
  return sig === 'active' ? 1.03 : 1;
}
