import React from 'react';
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Shot} from '../types';
import {THEME} from '../theme';

// image_kenburns SHOT: a full-bleed AI image under a slow Ken-Burns zoom/pan.
// v4: this renders ONLY the image (no keyword/scrim block — that moved to
// OverlayLayer, painted once per moment on top of all shots). useCurrentFrame()
// is RELATIVE to this shot's <TransitionSeries.Sequence>, and durationInFrames is
// the shot's length, so the Ken-Burns move spans exactly this shot. If
// shot.image_path is null/empty we render a graceful placeholder so a missing
// image never breaks the render.
//
// REGION WALK (July-2026 continuity research, cueing meta-analysis): a still
// held >= 10s must never sit under one continuous drift — instead the camera
// STEPS through focal regions of the image in reading order (center → upper
// left → upper right → lower left → lower right → center), dwelling on each,
// with a soft center spotlight so the region under discussion is cued. The
// focal point is always translated TO screen center, so the spotlight is a
// fixed centered vignette. Deterministic; shorter holds keep classic Ken Burns.

const REGION_WALK_MIN_SEC = 10;
const WALK_SCALE = 1.42; // zoom during the walk; also bounds focal offsets
// Focal points (image-relative 0..1), constrained so edges never reveal:
// |0.5 - f| <= (S-1)/(2S) ≈ 0.148 at S=1.42.
const WALK_POINTS: [number, number][] = [
  [0.5, 0.46], [0.38, 0.36], [0.62, 0.36], [0.38, 0.6], [0.62, 0.6], [0.5, 0.5],
];

export const ImageKenBurnsScene: React.FC<{shot: Shot; meta: Meta}> = ({shot, meta}) => {
  const frame = useCurrentFrame();
  const {durationInFrames, fps} = useVideoConfig();
  const accent = shot.accent || meta?.hosts?.[0]?.color || THEME.colors.accent;

  const span = Math.max(1, durationInFrames - 1);
  const durSec = durationInFrames / fps;
  const hasImage = !!(shot.image_path && shot.image_path.trim().length > 0);

  let transform: string;
  let spotlight = 0;

  if (durSec >= REGION_WALK_MIN_SEC && hasImage) {
    // ── Region walk: step through focal points, dwell, ease between. ──
    const nSteps = Math.max(3, Math.min(WALK_POINTS.length, Math.round(durSec / 5)));
    const stepLen = span / nSteps;
    const k = Math.min(nSteps - 1, Math.floor(frame / stepLen));
    const local = frame - k * stepLen;
    const travel = Math.min(1, local / Math.min(26, stepLen * 0.4));
    const e = travel * travel * (3 - 2 * travel); // smoothstep ease into the dwell
    const prev = WALK_POINTS[Math.max(0, k - 1)];
    const curr = WALK_POINTS[k];
    const fx = prev[0] + (curr[0] - prev[0]) * e;
    const fy = prev[1] + (curr[1] - prev[1]) * e;
    // slow breathing zoom on top of the walk so dwell frames never freeze
    const s = WALK_SCALE + Math.sin((frame / fps) * 0.5) * 0.012;
    // translate the focal point to screen center (translate composes after scale)
    const tx = (0.5 - fx) * s * 100;
    const ty = (0.5 - fy) * s * 100;
    transform = `translate(${tx.toFixed(2)}%, ${ty.toFixed(2)}%) scale(${s.toFixed(4)})`;
    spotlight = interpolate(frame, [0, 20], [0, 1], {extrapolateRight: 'clamp'});
  } else {
    // ── Classic Ken Burns for shorter holds. ──
    const effect = shot.kenburns?.effect || 'zoom_in';
    const startScale = shot.kenburns?.start_scale ?? 1.0;
    const endScale = shot.kenburns?.end_scale ?? 1.18;
    const scale = interpolate(frame, [0, span], [startScale, endScale], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
    const progress = interpolate(frame, [0, span], [0, 1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
    const PAN = 6; // percent of width/height to drift
    let translateX = 0;
    let translateY = 0;
    if (effect === 'pan_left') {
      translateX = interpolate(progress, [0, 1], [PAN, -PAN]);
    } else if (effect === 'pan_right') {
      translateX = interpolate(progress, [0, 1], [-PAN, PAN]);
    } else if (effect === 'zoom_in_pan') {
      translateX = interpolate(progress, [0, 1], [-PAN * 0.6, PAN * 0.6]);
      translateY = interpolate(progress, [0, 1], [PAN * 0.4, -PAN * 0.4]);
    }
    transform = `translate(${translateX}%, ${translateY}%) scale(${scale})`;
  }

  return (
    <AbsoluteFill style={{overflow: 'hidden', backgroundColor: THEME.colors.ink}}>
      {hasImage ? (
        <Img
          src={staticFile(shot.image_path as string)}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform,
            transformOrigin: 'center center',
            willChange: 'transform',
          }}
        />
      ) : (
        <Placeholder text={shot.image_prompt || ''} accent={accent} />
      )}
      {/* spotlight cue while region-walking: the focal region (always screen
          center by construction) stays bright, edges soften away */}
      {spotlight > 0 ? (
        <AbsoluteFill
          style={{
            background:
              'radial-gradient(ellipse 62% 58% at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.34) 100%)',
            opacity: spotlight,
            pointerEvents: 'none',
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

// Graceful fallback when no image was generated: dark panel + the planned prompt
// so the render never fails on a missing asset.
const Placeholder: React.FC<{text: string; accent: string}> = ({text, accent}) => {
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        padding: 160,
        backgroundColor: THEME.colors.ink,
        fontFamily: THEME.fontFamily,
      }}
    >
      <div style={{maxWidth: 1400, textAlign: 'center'}}>
        <div
          style={{
            color: accent,
            fontSize: THEME.sizes.caption,
            fontWeight: THEME.weights.bold,
            textTransform: 'uppercase',
            letterSpacing: 4,
            marginBottom: 28,
          }}
        >
          Image pending
        </div>
        <div
          style={{
            color: THEME.colors.surface,
            fontSize: 46,
            fontWeight: THEME.weights.medium,
            lineHeight: 1.32,
          }}
        >
          {text}
        </div>
      </div>
    </AbsoluteFill>
  );
};
