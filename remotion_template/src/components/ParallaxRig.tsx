import React from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {CameraOpts, ParallaxCamera, layerStyle, parallaxCamera} from '../lib/parallax';
import {useMood} from '../MoodContext';

// =============================================================================
// ParallaxRig — the reusable pieces of the 2.5D multiplane look.
// =============================================================================
//   * useParallaxCamera(seed, opts) — the per-shot camera (frame-local).
//   * <ParallaxLayer cam depth> — a full-bleed layer that translates/zooms at
//     its depth-scaled rate (with edge bleed + optional depth-of-field blur).
//   * <AtmosphereField cam> — the drawn MIDGROUND: 2-3 huge ultra-soft
//     mood-tinted blobs behind the subject. Free (no API), gives the camera
//     something to reveal at field depth.
//   * <ForegroundAccents cam> — the drawn FOREGROUND: soft blurred accent
//     shapes near the frame edges that sweep past FASTEST. The single element
//     that most sells the depth illusion.
// All deterministic; all read the active mood from context.

export function useParallaxCamera(seed = 0, opts?: CameraOpts): ParallaxCamera {
  const frame = useCurrentFrame();
  const {durationInFrames, fps} = useVideoConfig();
  return parallaxCamera(frame, durationInFrames, fps, seed, opts);
}

export const ParallaxLayer: React.FC<{
  cam: ParallaxCamera;
  depth: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({cam, depth, style, children}) => (
  <AbsoluteFill style={layerStyle(cam, depth, style)}>{children}</AbsoluteFill>
);

// One soft radial blob (pure CSS, heavily blurred by its own gradient falloff).
const Blob: React.FC<{
  cx: number; // center, fraction of width
  cy: number; // center, fraction of height
  r: number; // radius, fraction of width
  color: string;
  opacity: number;
}> = ({cx, cy, r, color, opacity}) => (
  <div
    style={{
      position: 'absolute',
      left: `${(cx - r) * 100}%`,
      top: `${(cy - r * 1.4) * 100}%`,
      width: `${r * 2 * 100}%`,
      aspectRatio: '1.4',
      borderRadius: '50%',
      background: `radial-gradient(ellipse at center, ${color} 0%, transparent 68%)`,
      opacity,
    }}
  />
);

// Midground atmosphere at field depth — quiet tonal variation the camera can
// reveal. Uses the mood's second substrate tone + a whisper of accent.
export const AtmosphereField: React.FC<{cam: ParallaxCamera; depth: number; seed?: number}> = ({
  cam,
  depth,
  seed = 0,
}) => {
  const mood = useMood();
  const flip = seed % 2 === 0 ? 1 : -1;
  return (
    <ParallaxLayer cam={cam} depth={depth}>
      <Blob cx={0.5 + 0.22 * flip} cy={0.34} r={0.34} color={mood.substrate2} opacity={0.85} />
      <Blob cx={0.5 - 0.3 * flip} cy={0.72} r={0.28} color={mood.substrate2} opacity={0.5} />
      <Blob cx={0.5 + 0.05 * flip} cy={0.2} r={0.18} color={mood.accent} opacity={mood.dark ? 0.1 : 0.06} />
    </ParallaxLayer>
  );
};

// Foreground accents at fore depth — 1-2 large, very soft accent-tinted shapes
// hugging the frame edges, blurred and translucent, passing IN FRONT of the
// subject faster than everything else.
export const ForegroundAccents: React.FC<{cam: ParallaxCamera; depth: number; seed?: number}> = ({
  cam,
  depth,
  seed = 0,
}) => {
  const mood = useMood();
  const flip = seed % 2 === 0 ? 1 : -1;
  const o = mood.dark ? 0.16 : 0.11;
  return (
    <ParallaxLayer cam={cam} depth={depth} style={{filter: 'blur(26px)', pointerEvents: 'none'}}>
      <Blob cx={flip > 0 ? -0.06 : 1.06} cy={0.82} r={0.24} color={mood.accent} opacity={o} />
      <Blob cx={flip > 0 ? 1.08 : -0.08} cy={0.12} r={0.18} color={mood.substrate2} opacity={o * 1.6} />
    </ParallaxLayer>
  );
};
