// =============================================================================
// motion — the shared MOTION VOCABULARY (easing, springs, ambient idle).
// =============================================================================
// Two problems the restyle fixes here:
//   1. ONE entrance everywhere: every element used spring({damping:200,mass:0.6}),
//      a flat, over-damped scale 0.8->1. We replace it with a small VOCABULARY of
//      springs (settle / rise / pop) so different archetypes move differently.
//   2. ZERO ambient motion: everything froze after its reveal (a dead still). We
//      add `ambient()`, a tiny deterministic drift f(frame) — layered sines, NOT
//      random — so settled elements keep breathing without ever looking jittery.
//
// Pure + deterministic: every helper is a function of (frame[, seed]) only — no
// Math.random / Date.now — so renders are reproducible frame-for-frame.

import {Easing, interpolate, spring} from 'remotion';

// ── Easing curves ──
// gentleOut: a soft, slightly-eased landing (cubic-bezier ease-out-expo-ish).
export const gentleOut = Easing.bezier(0.16, 1, 0.3, 1);
// organicInOut: smooth acceleration + deceleration for sweeps / draw-ons.
export const organicInOut = Easing.bezier(0.45, 0, 0.2, 1);
// snappyOut: a touch quicker for marker/draw strokes.
export const snappyOut = Easing.bezier(0.3, 0.8, 0.3, 1);

// ── Spring presets (config objects for remotion's spring()) ──
// settle: gentle, ~no overshoot — for large/quiet elements (titles, cards).
export const SPRING_SETTLE = {damping: 26, mass: 0.9, stiffness: 110} as const;
// rise: lively with a hint of overshoot — for list items / nodes coming in.
export const SPRING_RISE = {damping: 16, mass: 0.8, stiffness: 130} as const;
// pop: noticeable overshoot — for stat numbers / emphatic beats.
export const SPRING_POP = {damping: 11, mass: 0.7, stiffness: 150} as const;

// A 0->1 progress with the `rise` spring (the workhorse entrance).
export const riseProgress = (frame: number, fps: number): number =>
  spring({frame, fps, config: SPRING_RISE});

// ── Ambient idle drift ──
// Returns a tiny continuous offset so a SETTLED element keeps breathing. Amplitudes
// are intentionally small (sub-pixel..~2px, fractions of a degree) — the goal is
// "alive", never "wobbly". `seed` decorrelates elements so a grid doesn't pulse in
// unison. `amp` scales the whole thing (0 disables).
export type Ambient = {x: number; y: number; rot: number; scale: number};

export function ambient(frame: number, fps: number, seed = 0, amp = 1): Ambient {
  if (amp <= 0) return {x: 0, y: 0, rot: 0, scale: 1};
  const t = frame / fps; // seconds
  const ph = seed * 1.37; // per-element phase offset (decorrelate)
  // Slow, incommensurate frequencies so the loop never visibly repeats.
  const x = Math.sin(t * 0.5 + ph) * 1.6 * amp + Math.sin(t * 0.23 + ph * 2.1) * 0.8 * amp;
  const y = Math.cos(t * 0.42 + ph * 1.3) * 1.6 * amp + Math.sin(t * 0.31 + ph) * 0.7 * amp;
  const rot = Math.sin(t * 0.37 + ph * 0.7) * 0.22 * amp; // degrees
  const scale = 1 + Math.sin(t * 0.46 + ph * 1.9) * 0.004 * amp;
  return {x, y, rot, scale};
}

// A CSS transform string for an ambient drift (handy one-liner for components).
export const ambientTransform = (frame: number, fps: number, seed = 0, amp = 1): string => {
  const a = ambient(frame, fps, seed, amp);
  return `translate(${a.x.toFixed(2)}px, ${a.y.toFixed(2)}px) rotate(${a.rot.toFixed(
    3,
  )}deg) scale(${a.scale.toFixed(4)})`;
};

// Standard entrance: returns {opacity, scale, dy} for an element whose local frame
// is `local` (frame - revealFrame). Combines a fade with a spring on the chosen
// preset. `from` is the starting scale; `lift` the starting dy in px.
export function entrance(
  local: number,
  fps: number,
  config: {damping: number; mass: number; stiffness: number} = SPRING_RISE,
  from = 0.9,
  lift = 14,
): {opacity: number; scale: number; dy: number; s: number} {
  if (local < 0) return {opacity: 0, scale: from, dy: lift, s: 0};
  const s = spring({frame: local, fps, config});
  return {
    opacity: interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}),
    scale: interpolate(s, [0, 1], [from, 1]),
    dy: interpolate(s, [0, 1], [lift, 0]),
    s,
  };
}

// ── Kinetic typography ──
// Per-WORD entrance for kinetic headlines: word `i` (0-based, left-to-right)
// punches in staggered after `start`, with a spring scale-overshoot + a rise +
// fade — the single highest-leverage way to make a clean headline feel kinetic
// (research: kinetic typography). Restraint is the rule: drive ONE headline per
// scene with this, not every element. Deterministic (pure fn of frame).
export function kineticWord(
  frame: number,
  i: number,
  fps: number,
  opts: {
    start?: number;
    stagger?: number;
    from?: number;
    lift?: number;
    config?: {damping: number; mass: number; stiffness: number};
  } = {},
): {opacity: number; transform: string} {
  const start = opts.start ?? 0;
  const stagger = opts.stagger ?? 3;
  const from = opts.from ?? 0.45;
  const lift = opts.lift ?? 24;
  const local = frame - start - i * stagger;
  if (local < 0) return {opacity: 0, transform: `translateY(${lift}px) scale(${from})`};
  const s = spring({frame: local, fps, config: opts.config ?? SPRING_POP});
  const scale = interpolate(s, [0, 1], [from, 1]);
  const dy = interpolate(s, [0, 1], [lift, 0]);
  const opacity = interpolate(local, [0, 8], [0, 1], {extrapolateRight: 'clamp'});
  return {opacity, transform: `translateY(${dy.toFixed(2)}px) scale(${scale.toFixed(3)})`};
}
