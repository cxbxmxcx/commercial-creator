import React from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {rgba} from '../theme';
import {useMood} from '../MoodContext';

// =============================================================================
// CinematicGrade — L3 comp: ONE grade + grain over the whole frame, per MOOD.
// =============================================================================
// The finishing layer that fuses the flat 2D base + the photoreal 3D heroes into a
// single shot. It reads the ACTIVE mood (must be inside a <MoodProvider>) and applies
// that mood's wash, vignette, and living grain. The saturate/contrast/DoF part of the
// grade is applied by MomentScene to the layers BENEATH (a filter can't reach up from
// an overlay); this paints the additive wash + vignette + grain on top. Deterministic.

export const CinematicGrade: React.FC = () => {
  const {width, height} = useVideoConfig();
  const frame = useCurrentFrame();
  const mood = useMood();
  const g = mood.grade;
  const grainSeed = 7 + (Math.floor(frame / 12) % 6);
  const vigColor = mood.dark ? '#000000' : mood.ink;
  const lb = Math.round((g.letterbox || 0) * height);
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {/* mood wash — soft-light keeps it from muddying the ground */}
      {g.washOpacity > 0 ? (
        <AbsoluteFill style={{backgroundColor: g.wash, opacity: g.washOpacity, mixBlendMode: 'soft-light'}} />
      ) : null}

      {/* vignette — corners to black (dark moods) or ink (light moods) for depth */}
      {g.vignette > 0 ? (
        <AbsoluteFill
          style={{
            background: `radial-gradient(ellipse 82% 84% at 50% 46%, ${rgba(vigColor, 0)} 52%, ${rgba(
              vigColor,
              g.vignette,
            )} 100%)`,
          }}
        />
      ) : null}

      {/* living film grain — fixed-frequency turbulence whose seed steps over time */}
      {g.grain > 0 ? (
        <svg
          width={width}
          height={height}
          style={{position: 'absolute', inset: 0, opacity: g.grain, mixBlendMode: 'overlay'}}
        >
          <filter id="cg-grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} stitchTiles="stitch" seed={grainSeed} />
          </filter>
          <rect width="100%" height="100%" filter="url(#cg-grain)" />
        </svg>
      ) : null}

      {/* optional letterbox */}
      {lb > 0 ? (
        <>
          <div style={{position: 'absolute', left: 0, right: 0, top: 0, height: lb, background: '#000'}} />
          <div style={{position: 'absolute', left: 0, right: 0, top: height - lb, height: lb, background: '#000'}} />
        </>
      ) : null}
    </AbsoluteFill>
  );
};
