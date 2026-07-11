// =============================================================================
// rough — deterministic hand-drawn geometry (rough.js -> SVG path strings).
// =============================================================================
// rough.js gives shapes a sketchy, marker-on-paper look. It's the one third-party
// dependency in the restyle and the heart of the "whiteboard" direction.
//
// DETERMINISM: rough.js only ever calls Math.random when `seed` is 0/undefined
// (verified in roughjs/bin/math.js — a non-zero seed routes through a pure LCG).
// So EVERY call here MUST pass a non-zero seed. We also avoid fillStyle:'dots'
// (its filler ignores the seed and calls Math.random). With those two rules the
// output is byte-stable per (shape, seed, options) — safe in Remotion's pure model.
//
// We return rough's `PathInfo[]` ({d, stroke, strokeWidth, fill}); the <Sketch>
// components render them, animating a draw-on with @remotion/paths.

import rough from 'roughjs';
import type {Options} from 'roughjs/bin/core';

export type RoughPathInfo = {d: string; stroke: string; strokeWidth: number; fill?: string};

// One shared generator (stateless; options are per-call).
const gen = rough.generator();

// Stable, non-zero integer seed from an arbitrary string id (FNV-1a-ish). Lets a
// component give each element a distinct-but-fixed seed so two boxes look hand-
// drawn differently yet identically on every render.
export function seedFrom(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // Keep it well inside 2**31 and never 0.
  return (h % 2147483646) + 1;
}

// Sensible house defaults for the marker look; callers override per primitive.
const base = (seed: number, o?: Options): Options => ({
  seed: seed || 1,
  roughness: 1.15,
  bowing: 1,
  strokeWidth: 3,
  ...o,
});

const toPaths = (d: ReturnType<typeof gen.rectangle>): RoughPathInfo[] =>
  gen.toPaths(d) as RoughPathInfo[];

// A rounded-feel rectangle. rough has no native radius, so we approximate with a
// rounded SVG path fed to gen.path() — keeps the hand-drawn corner wobble.
export function roughRect(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  o?: Options,
  radius = 18,
): RoughPathInfo[] {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r <= 0.5) return toPaths(gen.rectangle(x, y, w, h, base(seed, o)));
  const d =
    `M ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} ` +
    `L ${x + w} ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} ` +
    `L ${x + r} ${y + h} Q ${x} ${y + h} ${x} ${y + h - r} ` +
    `L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} Z`;
  return toPaths(gen.path(d, base(seed, o)));
}

export function roughLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  o?: Options,
): RoughPathInfo[] {
  return toPaths(gen.line(x1, y1, x2, y2, base(seed, o)));
}

export function roughEllipse(
  cx: number,
  cy: number,
  w: number,
  h: number,
  seed: number,
  o?: Options,
): RoughPathInfo[] {
  return toPaths(gen.ellipse(cx, cy, w, h, base(seed, o)));
}

// A free path (give it an SVG `d`) drawn rough — used for arrows, brackets, ticks.
export function roughPath(d: string, seed: number, o?: Options): RoughPathInfo[] {
  return toPaths(gen.path(d, base(seed, o)));
}

// A wavy underline under a run of text at baseline y, spanning [x, x+w].
export function roughUnderline(
  x: number,
  y: number,
  w: number,
  seed: number,
  o?: Options,
): RoughPathInfo[] {
  return roughLine(x, y, x + w, y, seed, {roughness: 1.6, bowing: 2.4, strokeWidth: 4, ...o});
}

// An open hand-drawn "circle around it" ellipse for emphasis annotations.
export function roughCircleAround(
  cx: number,
  cy: number,
  w: number,
  h: number,
  seed: number,
  o?: Options,
): RoughPathInfo[] {
  return roughEllipse(cx, cy, w, h, seed, {roughness: 1.5, bowing: 1.5, strokeWidth: 4, ...o});
}
