// =============================================================================
// parallax — the 2.5D MULTIPLANE CAMERA (layers moving at depth-scaled rates).
// =============================================================================
// The channel style is evolving from a static 3D-on-2D composite toward a
// LAYERED 2.5D look: one virtual camera slowly drifts/pushes per shot, and every
// layer moves at a rate proportional to its DEPTH — background barely, hero
// noticeably, foreground fastest — so flat 2D layers read as almost-3D space.
//
// Model:
//   * parallaxCamera(frame, ...) -> {x, y, zoom}: ONE camera per shot. A slow
//     eased drift along a seed-derived direction + a slow push-in + a tiny
//     ambient sway so it never feels mechanical.
//   * A layer at `depth` renders with translate(-cam.x*depth, -cam.y*depth) and
//     scale(1 + (cam.zoom-1)*depth): near layers (depth→1.4) move & grow more
//     than far ones (depth→0.1). depth 0 = pinned.
//
// Pure + deterministic (functions of frame/seed only) so renders reproduce
// frame-for-frame. Shared by CompositeHero, MomentScene and any future rig.

import type {CSSProperties} from 'react';
import {interpolate} from 'remotion';

export type ParallaxCamera = {x: number; y: number; zoom: number};

// Canonical depth slots for the house multiplane. Tune here, not per call site.
export const DEPTHS = {
  ground: 0.08, // substrate radial lift — barely moves (flat field, depth is a whisper)
  field: 0.22, // ambient soft blobs / atmosphere behind the subject
  mid: 0.4, // 2D info layer (animation archetype content) — gentle
  hero: 0.85, // the photoreal cutout — the star of the move
  fore: 1.4, // foreground accents — sweep past fastest, in front
} as const;

// FNV-1a hash -> small deterministic seed from a shot/segment id, so each shot
// gets its own drift direction without any randomness.
export function seedFrom(id: string | null | undefined): number {
  const s = id ?? '';
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 997;
}

export type CameraOpts = {
  travel?: number; // px of camera travel at depth 1 over the whole shot (default 30)
  zoom?: number; // total push-in at depth 1 over the whole shot (default 0.10)
  sway?: number; // ambient sway amplitude multiplier (default 1; 0 disables)
};

// The one camera. Drift runs edge-to-edge across the shot (centered around 0 so
// the composition stays balanced), the push eases in with smoothstep, and two
// incommensurate sines add a breath of hand-held sway.
export function parallaxCamera(
  frame: number,
  durationInFrames: number,
  fps: number,
  seed = 0,
  opts: CameraOpts = {},
): ParallaxCamera {
  const travel = opts.travel ?? 30;
  const zoomAmt = opts.zoom ?? 0.1;
  const swayAmp = opts.sway ?? 1;

  const span = Math.max(1, durationInFrames - 1);
  const p = interpolate(frame, [0, span], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const e = p * p * (3 - 2 * p); // smoothstep — soft start & landing

  // Seed-derived drift direction, golden-ratio spread so consecutive ids differ.
  const theta = seed * 0.61803398875 * Math.PI * 2;
  const dirX = Math.cos(theta);
  const dirY = Math.sin(theta) * 0.55; // flatten vertical travel — cinema pans wider than it tilts

  // Ambient sway (same philosophy as lib/motion.ambient — slow, incommensurate).
  const t = frame / fps;
  const ph = seed * 1.37;
  const swayX = swayAmp * (Math.sin(t * 0.43 + ph) * 1.4 + Math.sin(t * 0.19 + ph * 2.3) * 0.7);
  const swayY = swayAmp * (Math.cos(t * 0.36 + ph * 1.1) * 1.1 + Math.sin(t * 0.27 + ph) * 0.5);

  return {
    x: dirX * travel * (e - 0.5) + swayX,
    y: dirY * travel * (e - 0.5) + swayY,
    zoom: 1 + zoomAmt * e,
  };
}

// CSS transform for a FULL-BLEED layer at `depth`. `bleed` overscales the layer
// slightly (proportional to depth) so translation never reveals its edges.
export function layerTransform(cam: ParallaxCamera, depth: number, bleed = true): string {
  const scale = (1 + (cam.zoom - 1) * depth) * (bleed ? 1 + 0.045 * Math.min(1.5, Math.abs(depth)) : 1);
  const tx = -cam.x * depth;
  const ty = -cam.y * depth;
  return `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${scale.toFixed(4)})`;
}

// Depth-of-field: blur grows with distance from the focus depth. Returns a CSS
// filter fragment ('' when negligible) — keep k small; this is seasoning.
export function dofBlur(depth: number, focus = DEPTHS.hero, k = 2.2): string {
  const b = Math.abs(depth - focus) * k;
  return b < 0.4 ? '' : `blur(${b.toFixed(1)}px)`;
}

// Convenience style for a full-bleed parallax layer. Depth-of-field blur is
// OPT-IN (pass it via `extra.filter`, e.g. dofBlur(depth)) — auto-blurring
// would soften the mid-depth INFO layer, and text must stay crisp.
export function layerStyle(
  cam: ParallaxCamera,
  depth: number,
  extra: CSSProperties = {},
): CSSProperties {
  return {
    transform: layerTransform(cam, depth),
    transformOrigin: 'center center',
    willChange: 'transform',
    ...extra,
  };
}
