import React from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';

// word_highlight_caption: flowing words, the active token (where the absolute
// playhead time falls within [t_start, t_end]) is highlighted, the rest dimmed.
// useCurrentFrame() is RELATIVE to the segment Sequence; the absolute time is
// seg.start_sec + frame/fps (LOCKED CONTRACT).
export const WordHighlightCaption: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const host = meta?.hosts?.find((h) => h.id === seg.speaker);
  const accent = seg.accent || host?.color || THEME.colors.accent;
  const tokens = seg.tokens ?? [];

  const absSec = (seg.start_sec ?? 0) + frame / fps;
  // Active = absolute playhead inside the token window.
  const activeIdx = tokens.findIndex((t) => absSec >= t.t_start && absSec < t.t_end);

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        padding: 140,
        fontFamily: THEME.fontFamily,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '0.32em',
          maxWidth: 1500,
          textAlign: 'center',
          fontSize: 88,
          fontWeight: THEME.weights.bold,
          lineHeight: 1.25,
        }}
      >
        {tokens.map((t, i) => {
          const isActive = i === activeIdx;
          // A word already spoken stays brighter than an upcoming word.
          const isPast = absSec >= t.t_end;
          const color = isActive ? accent : isPast ? THEME.colors.surface : THEME.colors.muted;
          return (
            <span
              key={i}
              style={{
                color,
                transform: isActive ? 'scale(1.08)' : 'scale(1)',
                transition: 'none',
                textShadow: isActive ? `0 0 28px ${accent}66` : 'none',
                display: 'inline-block',
              }}
            >
              {t.text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
