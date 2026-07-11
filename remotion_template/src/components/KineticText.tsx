import React from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import {kineticWord, SPRING_POP, SPRING_RISE} from '../lib/motion';

// =============================================================================
// KineticText — a headline that reveals WORD-BY-WORD with a kinetic punch.
// =============================================================================
// The single highest-leverage move for "viral" energy (per research): animate
// the key message so it leaps in rather than gently fading. Each word springs in
// left-to-right with a scale-overshoot + rise + fade, staggered across the line.
// Used with RESTRAINT — one kinetic headline per scene, then it settles.
//
// Caller supplies the already-wrapped `lines` + measured `fontSize` (from
// lib/text fitLines), so wrapping is correct and text never clips. Deterministic
// (pure function of useCurrentFrame()). text-shadow is inherited, so wrap this in
// a div with a shadow when placing over imagery.

export const KineticText: React.FC<{
  lines: string[];
  fontSize: number;
  fontFamily: string;
  color: string;
  fontWeight?: number | string;
  startFrame?: number;
  stagger?: number;
  lineHeight?: number;
  letterSpacing?: number;
  align?: 'left' | 'center' | 'right';
  from?: number;
  lift?: number;
  punch?: boolean; // SPRING_POP (overshoot) vs SPRING_RISE (gentler)
}> = ({
  lines,
  fontSize,
  fontFamily,
  color,
  fontWeight = 700,
  startFrame = 0,
  stagger = 3,
  lineHeight = 1.05,
  letterSpacing = -0.5,
  align = 'left',
  from = 0.45,
  lift = 24,
  punch = true,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const justify = align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start';
  const config = punch ? SPRING_POP : SPRING_RISE;
  let wi = 0; // global word index across lines for a continuous left-to-right stagger
  return (
    <div style={{display: 'flex', flexDirection: 'column', alignItems: justify}}>
      {(lines || []).filter((l) => l != null).map((ln, li) => (
        <div
          key={li}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: justify,
            lineHeight,
            // Word gap in PX derived from the headline size (an em here would resolve
            // against the small container font-size and jam the words together).
            columnGap: Math.max(6, Math.round(fontSize * 0.26)),
            rowGap: 0,
          }}
        >
          {String(ln)
            .split(/\s+/)
            .filter(Boolean)
            .map((w, k) => {
              const a = kineticWord(frame, wi++, fps, {start: startFrame, stagger, from, lift, config});
              return (
                <span
                  key={k}
                  style={{
                    display: 'inline-block',
                    color,
                    fontFamily,
                    fontSize,
                    fontWeight,
                    letterSpacing,
                    opacity: a.opacity,
                    transform: a.transform,
                    willChange: 'transform',
                  }}
                >
                  {w}
                </span>
              );
            })}
        </div>
      ))}
    </div>
  );
};
