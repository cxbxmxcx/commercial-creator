import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Overlay} from '../types';
import {THEME, rgba} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_SETTLE, SPRING_RISE, gentleOut} from '../lib/motion';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// OverlayLayer — the lower-third text layer drawn ON TOP of every shot.
// =============================================================================
// FLAT 2D ("3D-on-2D" base): this sits over MEDIA (photographic b-roll OR
// infographics) so legibility is paramount. The legibility scrim is a bottom-
// anchored gradient tinted from the ACTIVE MOOD's ink (rgba(mood.ink, ..)), so
// the band's tone tracks the mood register — warm on a forge ground, cool in the
// void. The title/subtitle are rendered in PAPER-WHITE (#FAF7F2) so they read on
// ANY footage regardless of the mood, with a clean flat accent rule (a <div> rect
// that draws on via transform: scaleX) in the focal accent. Keyword chips are
// clean flat TAGS: a small rounded rect (borderRadius: THEME.radius) with a per-
// index accent border (accentOf(i)) + a translucent fill, the label set in the
// body serif (THEME.fonts.body). No hand-drawn rough, no ambient drift — footage
// already moves, and the 2D base stays calm. Text is REAL-measured so it never
// clips.
//
// TIMING (LOCKED CONTRACT): useCurrentFrame() is RELATIVE to the parent MOMENT
// <Sequence>. overlay keyword at_sec is ABSOLUTE transcript seconds, so a chip
// mounts at relFrame = round((kw.at_sec - momentStartSec) * fps). UNCHANGED.
//
// pointerEvents:'none' so it never blocks interaction; the root AbsoluteFill is
// TRANSPARENT so the mood Substrate / footage shows through everywhere except the
// painted scrim + tag surfaces. Lower-third title/subtitle are omitted by the
// resolver (null) over a structural-animation moment; keywords still allowed.

// Paper-white text on the scrim — MOOD-INVARIANT so the lower-third stays legible
// over any footage in any mood register.
const PAPER_WHITE = '#FAF7F2';

// Tag geometry.
const TAG_PAD_X = 26;
const TAG_PAD_Y = 14;
const TAG_FONT_CEIL = 56;
const ROW_GAP = 132;
const BASE_BOTTOM = 140;
const LEFT = 120;

export const OverlayLayer: React.FC<{
  overlay?: Overlay | null;
  momentStartSec: number;
  meta: Meta;
}> = ({overlay, momentStartSec, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();

  // Legibility scrim, derived from the ACTIVE MOOD's ink so its tint tracks the
  // mood register (warm on a forge ground, cool in the void).
  const scrim = (a: number) => rgba(mood.ink, a);

  const title = (overlay?.title ?? '').trim();
  const subtitle = (overlay?.subtitle ?? '').trim();
  const keywords = (overlay?.keywords ?? []).slice(0, 4);

  const hasLowerThird = title.length > 0 || subtitle.length > 0;
  const hasKeywords = keywords.length > 0;
  const hasScrim = hasLowerThird || hasKeywords;

  // Max content column (kept off both edges); used to cap tag + title widths so
  // measured text always fits within the frame.
  const COL_W = Math.max(360, width - LEFT * 2);

  // Pre-measure each keyword tag at a fitted single-line size so the flat box can
  // be sized to the actual glyph box (never clips, never sits under-filled).
  const tags = keywords.map((kw, i) => {
    const text = (kw.text ?? '').trim();
    const maxTextW = COL_W - 2 * TAG_PAD_X;
    const fit = fitLines({
      text: text || ' ',
      maxWidth: Math.max(40, maxTextW),
      maxLines: 1,
      fontFamily: THEME.fonts.body,
      fontWeight: THEME.weights.medium,
      maxFontSize: TAG_FONT_CEIL,
    });
    const fontSize = fit.fontSize;
    const label = fit.lines[0] ?? text;
    const textW = measure({
      text: label || ' ',
      fontSize,
      fontFamily: THEME.fonts.body,
      fontWeight: THEME.weights.medium,
    }).width;
    const w = Math.ceil(textW) + 2 * TAG_PAD_X;
    const h = Math.ceil(fontSize * 1.0) + 2 * TAG_PAD_Y;
    const relFrame = Math.round(((kw.at_sec ?? momentStartSec) - (momentStartSec ?? 0)) * fps);
    return {kw, i, text, label, fontSize, w, h, relFrame, color: accentOf(i)};
  });

  return (
    <AbsoluteFill
      style={{pointerEvents: 'none', justifyContent: 'flex-end', fontFamily: THEME.fonts.body}}
    >
      {/* Bottom legibility scrim (mood-ink tinted) so overlaid text stays legible. */}
      {hasScrim ? (
        <AbsoluteFill
          style={{
            background: `linear-gradient(to top, ${scrim(0.82)} 0%, ${scrim(0.5)} 20%, ${scrim(
              0.18,
            )} 40%, ${scrim(0)} 60%)`,
          }}
        />
      ) : null}

      {/* Clean flat keyword TAGS, stacked up from a lower-left band. */}
      {tags.map((t) => {
        const local = frame - t.relFrame;
        if (local < 0) return null;
        const s = spring({frame: local, fps, config: SPRING_RISE});
        const y = interpolate(s, [0, 1], [40, 0]);
        const tagScale = interpolate(s, [0, 1], [0.9, 1]);
        const opacity = interpolate(local, [0, 12], [0, 1], {extrapolateRight: 'clamp'});
        const bottom = BASE_BOTTOM + t.i * ROW_GAP;
        return (
          <div
            key={t.i}
            style={{
              position: 'absolute',
              left: LEFT,
              bottom,
              width: t.w,
              height: t.h,
              opacity,
              transform: `translateY(${y}px) scale(${tagScale})`,
              transformOrigin: 'left bottom',
              // clean flat tag: rounded rect, per-index accent border, translucent fill
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: `0 ${TAG_PAD_X}px`,
              borderRadius: THEME.radius,
              border: `2px solid ${t.color}`,
              background: rgba(t.color, 0.16),
            }}
          >
            {/* keyword label — body serif, paper-white for legibility over footage */}
            <div
              style={{
                fontFamily: THEME.fonts.body,
                fontWeight: THEME.weights.medium,
                fontSize: t.fontSize,
                lineHeight: 1,
                color: PAPER_WHITE,
                whiteSpace: 'nowrap',
              }}
            >
              {t.label}
            </div>
          </div>
        );
      })}

      {/* Optional lower-third title/subtitle band, anchored above the tag rows. */}
      {hasLowerThird ? (
        <LowerThirdBand
          title={title}
          subtitle={subtitle}
          colW={COL_W}
          accent={accentOf(0)}
          scrim={scrim}
          bottomOffset={hasKeywords ? BASE_BOTTOM + keywords.length * ROW_GAP : BASE_BOTTOM}
        />
      ) : null}
    </AbsoluteFill>
  );
};

const LowerThirdBand: React.FC<{
  title: string;
  subtitle: string;
  colW: number;
  accent: string;
  scrim: (a: number) => string;
  bottomOffset: number;
}> = ({title, subtitle, colW, accent, scrim, bottomOffset}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();

  // Big, quiet element -> settle spring (no jitter over moving footage).
  const s = spring({frame, fps, config: SPRING_SETTLE});
  const y = interpolate(s, [0, 1], [54, 0]);
  const opacity = interpolate(frame, [0, 14], [0, 1], {extrapolateRight: 'clamp'});

  // Title in the display serif, measured so it never clips within the column.
  const titleFit = title
    ? fitLines({
        text: title,
        maxWidth: colW,
        maxLines: 2,
        fontFamily: THEME.fonts.display,
        fontWeight: THEME.weights.bold,
        maxFontSize: 72,
      })
    : {fontSize: 0, lines: [] as string[]};

  // Flat accent rule spans the widest title line (measured at the fitted size).
  const widestTitleLine = titleFit.lines.reduce(
    (m, ln) =>
      Math.max(
        m,
        measure({
          text: ln,
          fontSize: titleFit.fontSize,
          fontFamily: THEME.fonts.display,
          fontWeight: THEME.weights.bold,
        }).width,
      ),
    0,
  );
  const ulW = Math.max(0, Math.min(widestTitleLine, colW));
  const ulDraw = interpolate(frame, [10, 32], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: gentleOut,
  });

  return (
    <div
      style={{
        position: 'absolute',
        left: LEFT,
        bottom: bottomOffset,
        opacity,
        transform: `translateY(${y}px)`,
        maxWidth: colW,
      }}
    >
      {/* Subtitle eyebrow — body serif, paper-white over the scrim. */}
      {subtitle ? (
        <div
          style={{
            fontFamily: THEME.fonts.body,
            fontSize: 38,
            fontWeight: THEME.weights.medium,
            color: PAPER_WHITE,
            marginBottom: 8,
            textShadow: `0 4px 18px ${scrim(0.5)}`,
          }}
        >
          {subtitle}
        </div>
      ) : null}

      {/* Title in the display serif — paper-white for legibility on any footage. */}
      {title ? (
        <div
          style={{
            color: PAPER_WHITE,
            fontFamily: THEME.fonts.display,
            fontWeight: THEME.weights.bold,
            fontSize: titleFit.fontSize,
            lineHeight: 1.08,
            letterSpacing: -0.5,
            textShadow: `0 6px 30px ${scrim(0.6)}`,
          }}
        >
          {titleFit.lines.map((ln, i) => (
            <div key={i} style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
              {ln}
            </div>
          ))}
        </div>
      ) : null}

      {/* Clean flat accent rule beneath the title (draws on via scaleX). */}
      {ulW > 0 ? (
        <div
          style={{
            marginTop: 14,
            width: ulW,
            height: 6,
            borderRadius: 3,
            background: accent,
            transform: `scaleX(${ulDraw})`,
            transformOrigin: 'left center',
          }}
        />
      ) : null}
    </div>
  );
};
