import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_SETTLE, SPRING_RISE, gentleOut} from '../lib/motion';
import {KineticText} from './KineticText';
import {useMood} from '../MoodContext';

// =============================================================================
// PullQuote — an oversized quotation, in the FLAT 2D "3D-on-2D" base style.
// =============================================================================
// L1 line-work: flat, matte, sparse. A GIANT opening quotation mark sits behind
// the words as a clean large display glyph in the mood's accent at low opacity —
// no marker flourish, no hand font, no rough. The quote itself is set in the
// display serif (Fraunces) and reveals WORD-BY-WORD via the shared <KineticText>
// — a GENTLE reveal (punch=false, small stagger) so a long quote reads classy,
// not frantic; the attribution settles after in the body serif (mood.muted) with
// a CLEAN flat accent rule (a <div> rect that draws on via scaleX) beneath it.
// All colors come from the ACTIVE MOOD (useMood) so the same component reads on
// warm paper or a dark navy ground. No hand-drawn rough, no ambient drift — the
// 2D base stays calm so the 3D heroes pop. Text is REAL-measured so it never
// clips — a long quote shrinks-to-fit.
//
// DATA (existing Segment fields only, contract UNCHANGED):
//   * seg.title    -> the quote text (required; empty => graceful fallback)
//   * seg.subtitle -> the attribution (optional; "— Name, Role")
//   * seg.accent   -> focal accent for the giant mark + rule (else mood.accent)
//
// REVEAL CONTRACT (UNCHANGED): the quote reveals at the moment start; words
// stagger in; the attribution settles a fixed delay AFTER the last word. Pure
// function of useCurrentFrame()/useVideoConfig() — deterministic, no Math.random.

const LINE = 1.2;
const MAX_LINES = 7; // a sentence or two fits comfortably; fitLines shrinks longer
const FONT_CEIL = 92; // display-scale ceiling; fitLines picks down from here
const KINETIC_START = 4; // frames before the first word springs in
const KINETIC_STAGGER = 2; // gentle per-word stagger — classy, not frantic
const ATTR_DELAY_FRAMES = 14; // attribution settles this long after the last word

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const PullQuote: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  // Hooks FIRST (Rules of Hooks), THEN any conditional return.
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  // The focal accent: seg.accent wins when set explicitly, else the mood accent.
  const accent = seg.accent || mood.accent;

  const quote = (seg.title ?? '').trim();
  const attribution = (seg.subtitle ?? '').trim();

  // Graceful fallback for empty/degenerate input — never crash, never blank. A
  // single large quote glyph in the mood accent on the transparent substrate.
  if (!quote) {
    return (
      <AbsoluteFill
        style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.body}}
      >
        <div style={{color: accent, opacity: 0.5, fontSize: 360, lineHeight: 1, fontFamily: THEME.fonts.display, fontWeight: 700}}>
          {'“'}
        </div>
      </AbsoluteFill>
    );
  }

  // Centered column with generous side margins (~66% of frame width). The quote
  // block has a tall height budget so fitLines can size it large but never clip.
  const SIDE = Math.round(width * 0.17);
  const COL_W = clamp(width - 2 * SIDE, 760, 1480);
  const BOX_H = Math.round(height * 0.52);

  // ── QUOTE (display serif, REAL measurement) ──
  // Largest size on a real fit that wraps to <= MAX_LINES within the column; then
  // cap by height so a very long quote shrinks rather than overrunning the band.
  const widthFit = fitLines({
    text: quote,
    maxWidth: COL_W,
    maxLines: MAX_LINES,
    fontFamily: THEME.fonts.display,
    fontWeight: 700,
    maxFontSize: FONT_CEIL,
  });
  const heightCap = Math.floor(BOX_H / Math.max(1, widthFit.lines.length) / LINE);
  const quoteFit =
    widthFit.fontSize > heightCap
      ? fitLines({
          text: quote,
          maxWidth: COL_W,
          maxLines: MAX_LINES,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
          maxFontSize: Math.max(40, heightCap),
        })
      : widthFit;
  const font = quoteFit.fontSize;
  const lines = quoteFit.lines.length ? quoteFit.lines : [quote];

  // ── Reveal timing (contract preserved) ──
  // Quote opens at the moment start; the big quiet block settles; words stagger in.
  const quoteLocal = frame; // quote == the moment opener (rel 0)
  const blockS = quoteLocal >= 0 ? spring({frame: quoteLocal, fps, config: SPRING_SETTLE}) : 0;
  const blockShift = interpolate(blockS, [0, 1], [34, 0]);

  // Giant opening quote glyph: scales/settles up with the block (clean, no drift).
  const markS = quoteLocal >= 0 ? spring({frame: quoteLocal, fps, config: SPRING_SETTLE}) : 0;
  const markScale = interpolate(markS, [0, 1], [0.72, 1]);
  const markOpacity = interpolate(quoteLocal, [0, 18], [0, 1], {extrapolateRight: 'clamp'});

  // The LAST word's kinetic reveal governs when the attribution may settle: words
  // stagger across all lines, so count them and find when the final word springs.
  const wordCount = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const lastWordRel = KINETIC_START + Math.max(0, wordCount - 1) * KINETIC_STAGGER;

  // ── Attribution (body serif + flat accent rule) ──
  const attrText = attribution.replace(/^\s*[—–-]+\s*/, '');
  const attrRel = lastWordRel + ATTR_DELAY_FRAMES;
  const attrLocal = frame - attrRel;
  const attrLit = attrLocal >= 0;
  const attrS = attrLit ? spring({frame: attrLocal, fps, config: SPRING_RISE}) : 0;
  const attrOpacity = attrLit
    ? interpolate(attrLocal, [0, 12], [0, 1], {extrapolateRight: 'clamp'})
    : 0;
  const attrShift = interpolate(attrS, [0, 1], [16, 0]);

  // Attribution rule — measured to the actual rendered name width, drawn on via
  // a flat scaleX (clean 2D line-work, no rough).
  const ATTR_SIZE = THEME.sizes.body;
  const attrW = attrText
    ? Math.min(
        measure({text: attrText, fontSize: ATTR_SIZE, fontFamily: THEME.fonts.body, fontWeight: 600}).width + 40,
        COL_W - 80,
      )
    : 0;
  const ruleDraw = attrLit
    ? interpolate(attrLocal, [6, 26], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: gentleOut,
      })
    : 0;

  return (
    <AbsoluteFill
      style={{
        fontFamily: THEME.fonts.body,
        justifyContent: 'center',
        alignItems: 'center',
        overflow: 'hidden',
      }}
    >
      {/* Giant opening quote glyph — clean large display glyph, low-opacity accent,
          behind the words. */}
      <div
        style={{
          position: 'absolute',
          top: Math.round(height * 0.04),
          left: SIDE - Math.round(font * 0.5),
          transform: `scale(${markScale})`,
          transformOrigin: 'top left',
          opacity: markOpacity * 0.16,
          color: accent,
          fontSize: Math.round(height * 0.62),
          lineHeight: 0.8,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      >
        {'“'}
      </div>

      {/* Centered quote column. */}
      <div
        style={{
          position: 'relative',
          width: COL_W,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          transform: `translateY(${blockShift}px)`,
          zIndex: 1,
        }}
      >
        {/* QUOTE — display serif, GENTLE kinetic word-by-word reveal (the hero). */}
        <KineticText
          lines={lines}
          fontSize={font}
          fontFamily={THEME.fonts.display}
          color={mood.ink}
          fontWeight={700}
          startFrame={KINETIC_START}
          stagger={KINETIC_STAGGER}
          align="center"
          letterSpacing={-0.5}
          lineHeight={LINE}
          punch={false}
        />

        {/* Attribution — body serif (mood.muted) with a flat accent rule beneath. */}
        {attrText ? (
          <div
            style={{
              opacity: attrOpacity,
              transform: `translateY(${attrShift}px)`,
              marginTop: 64,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <div
              style={{
                color: mood.muted,
                fontFamily: THEME.fonts.body,
                fontSize: ATTR_SIZE,
                fontWeight: 600,
                lineHeight: 1.1,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: COL_W - 80,
              }}
            >
              {'— ' + attrText}
            </div>
            <div
              style={{
                marginTop: 14,
                width: attrW,
                height: 5,
                borderRadius: 3,
                background: accent,
                transform: `scaleX(${ruleDraw})`,
                transformOrigin: 'center',
              }}
            />
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
