import React from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {THEME, rgba} from '../theme';
import {ambient} from '../lib/motion';

// =============================================================================
// BackdropOrganic — the living, warm GROUND painted behind every moment.
// =============================================================================
// The old background was a flat #F8FAFC fill — part of why everything felt the
// same and dead. This replaces it with:
//   * a warm paper base (THEME.colors.bg),
//   * a few very large, very soft color blobs (THEME.texture.blobs) that SLOWLY
//     drift (deterministic ambient sines) so the ground is always quietly alive,
//   * a fibrous paper-grain substrate (fixed-seed feTurbulence, multiply) so flat
//     fields read as paper, not screen.
//
// It is mounted as the BACKMOST layer (behind shots) in MomentScene + GraphicsEval.
// Fully deterministic: a pure function of useCurrentFrame()/useVideoConfig().
//
// `intensity` scales the blob presence (0 = paper only). Defaults to 1.

export const BackdropOrganic: React.FC<{intensity?: number}> = ({intensity = 1}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const blobs = THEME.texture.blobs;
  const op = THEME.texture.blobOpacity * intensity;

  // Base anchor positions (as fractions of the canvas) for each blob; the drift is
  // layered on top. Spread to the corners/edges so the center stays clean for text.
  const anchors = [
    {x: 0.16, y: 0.22, r: 0.62},
    {x: 0.86, y: 0.18, r: 0.55},
    {x: 0.8, y: 0.84, r: 0.66},
    {x: 0.2, y: 0.82, r: 0.5},
  ];

  return (
    <AbsoluteFill style={{backgroundColor: THEME.colors.bg, overflow: 'hidden'}}>
      {/* Drifting soft color fields — they tint the paper, never dominate it. */}
      {blobs.map((color, i) => {
        const a = anchors[i % anchors.length];
        // Big, slow drift (blobs are huge + soft, so tens of px reads as gentle).
        const d = ambient(frame, fps, i * 3 + 1, 14);
        const size = Math.max(width, height) * a.r;
        const cx = a.x * width + d.x * 2.2;
        const cy = a.y * height + d.y * 2.2;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: cx - size / 2,
              top: cy - size / 2,
              width: size,
              height: size,
              borderRadius: '50%',
              background: `radial-gradient(circle at 50% 50%, ${rgba(color, op)} 0%, ${rgba(
                color,
                op * 0.45,
              )} 38%, ${rgba(color, 0)} 70%)`,
              mixBlendMode: 'multiply',
              filter: 'blur(8px)',
            }}
          />
        );
      })}

      {/* Soft top light — a faint warm wash from above lifts the paper a touch. */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(120% 80% at 50% -10%, ${rgba('#FFFFFF', 0.5)} 0%, ${rgba(
            '#FFFFFF',
            0,
          )} 55%)`,
          mixBlendMode: 'soft-light',
        }}
      />

      {/* Paper-fiber substrate — fine fixed-seed turbulence, multiply-blended low. */}
      {THEME.texture.paperGrain > 0 ? (
        <svg
          width={width}
          height={height}
          style={{
            position: 'absolute',
            inset: 0,
            opacity: THEME.texture.paperGrain,
            mixBlendMode: 'multiply',
          }}
        >
          <filter id="paper-grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012 0.016"
              numOctaves={3}
              seed={11}
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#paper-grain)" />
        </svg>
      ) : null}
    </AbsoluteFill>
  );
};
