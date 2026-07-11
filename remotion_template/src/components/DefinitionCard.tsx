import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {KineticText} from './KineticText';
import {useMood} from '../MoodContext';

// =============================================================================
// DefinitionCard — a TERM + its plain-language DEFINITION, revealed in beats.
// =============================================================================
// FLAT 2D "3D-on-2D" base: the term is set in the display serif (kinetic word-by-
// word reveal) over a CLEAN flat accent rule that draws on beneath it; a small
// UPPERCASE letter-spaced "DEFINITION" label gives the editorial voice (no
// hand-drawn marker). The definition reveals clause-by-clause in the humanist body
// serif. All colors come from the ACTIVE MOOD (useMood) so the card reads correctly
// on warm paper or a dark navy ground; no rough line-work, no ambient drift — the
// 2D base stays calm so the 3D heroes pop. Text is REAL-measured so it never clips.
// The root is transparent so the mood Substrate shows through.
//
// DATA: seg.title (TERM) + seg.body (DEFINITION) + optional seg.body_at_sec.
// Deterministic: pure function of useCurrentFrame()/useVideoConfig().

const LINE = 1.24;
const BEAT_STAGGER_FRAMES = 11;
const DEFAULT_BODY_OFFSET_SEC = 0.45;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Split a definition into reveal BEATS: prefer sentence ends, else clause
// separators, else the whole thing. Keeps trailing punctuation; never empties.
function toBeats(body: string): string[] {
  const s = (body || '').trim();
  if (!s) return [];
  const sentences = s.match(/[^.!?]+[.!?]+(?:["')\]]+)?|\S[^.!?]*$/g);
  let parts = sentences ? sentences.map((x) => x.trim()).filter(Boolean) : [s];
  if (parts.length === 1) {
    const clauses = parts[0]
      .split(/(?<=[;:,—])\s+|\s+—\s+/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (clauses.length > 1) parts = clauses;
  }
  return parts.length ? parts : [s];
}

export const DefinitionCard: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width} = useVideoConfig();
  const mood = useMood();
  // Focal accent: explicit per-segment accent wins, else the mood's focal.
  const accent = seg.accent || mood.accent;

  const term = (seg.title ?? '').trim();
  const definition = (seg.body ?? '').trim();

  if (!term && !definition) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.body}}>
        <div style={{color: mood.muted, fontSize: 48, fontWeight: THEME.weights.bold}}>
          Definition
        </div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);

  const COL_W = clamp(width - 2 * 230, 880, 1460);

  // ── TERM (display serif, measured) ──
  const termFit = term
    ? fitLines({
        text: term,
        maxWidth: COL_W,
        maxLines: 2,
        fontFamily: THEME.fonts.display,
        fontWeight: 700,
        maxFontSize: 132,
      })
    : {fontSize: 0, lines: [] as string[]};
  // Accent rule spans the widest term line (measured at the chosen size).
  const widestTermLine = termFit.lines.reduce(
    (m, l) => Math.max(m, measure({text: l, fontSize: termFit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width),
    0,
  );
  const ulW = clamp(widestTermLine, 120, COL_W);

  // ── DEFINITION (body serif, measured for a stable size across beats) ──
  const beats = toBeats(definition);
  const bodyAtSec =
    typeof seg.body_at_sec === 'number' ? seg.body_at_sec : startSec + DEFAULT_BODY_OFFSET_SEC;
  const defBaseRel = Math.max(relFrameOf(bodyAtSec), term ? 8 : 0);
  const defFit = definition
    ? fitLines({
        text: definition,
        maxWidth: COL_W,
        maxLines: 6,
        fontFamily: THEME.fonts.body,
        fontWeight: 400,
        maxFontSize: 50,
      })
    : {fontSize: 0, lines: [] as string[]};

  // ── Entrances ──
  const eyebrowOpacity = interpolate(frame, [0, 12], [0, 1], {extrapolateRight: 'clamp'});
  const ulRel = 9;
  // Clean flat accent rule draws on via scaleX (left -> right).
  const ulDraw = interpolate(frame, [ulRel, ulRel + 20], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: gentleOut,
  });

  return (
    <AbsoluteFill
      style={{
        fontFamily: THEME.fonts.body,
        justifyContent: 'center',
        alignItems: 'center',
        padding: '110px 220px',
      }}
    >
      <div style={{width: COL_W, display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center'}}>
        {/* Eyebrow — clean UPPERCASE letter-spaced label */}
        <div
          style={{
            opacity: eyebrowOpacity,
            fontFamily: THEME.fonts.body,
            fontSize: 24,
            fontWeight: THEME.weights.medium,
            letterSpacing: 4,
            textTransform: 'uppercase',
            color: mood.muted,
            marginBottom: 18,
          }}
        >
          Definition
        </div>

        {/* TERM — kinetic word-by-word reveal (display serif) */}
        {term ? (
          <KineticText
            lines={termFit.lines}
            fontSize={termFit.fontSize}
            fontFamily={THEME.fonts.display}
            color={mood.ink}
            fontWeight={700}
            startFrame={4}
            stagger={2.5}
            align="center"
            lineHeight={1.04}
            letterSpacing={-1}
          />
        ) : null}

        {/* Flat accent rule — draws on (scaleX) */}
        <div
          style={{
            marginTop: 18,
            marginBottom: 36,
            width: ulW,
            height: 6,
            borderRadius: THEME.radius,
            background: accent,
            transform: `scaleX(${ulDraw})`,
            transformOrigin: 'center',
          }}
        />

        {/* DEFINITION — clause-by-clause beats */}
        <div style={{display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'baseline', rowGap: 2}}>
          {beats.map((b, bi) => {
            const rel = defBaseRel + bi * BEAT_STAGGER_FRAMES;
            const local = frame - rel;
            const lit = local >= 0;
            const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
            const dy = lit ? interpolate(s, [0, 1], [16, 0]) : 16;
            const opacity = lit ? interpolate(local, [0, 12], [0, 1], {extrapolateRight: 'clamp'}) : 0;
            return (
              <span
                key={bi}
                style={{
                  display: 'inline-block',
                  transform: `translateY(${dy}px)`,
                  opacity,
                  color: bi === 0 ? mood.ink : mood.ink2,
                  fontSize: defFit.fontSize,
                  fontWeight: bi === 0 ? 600 : 400,
                  lineHeight: LINE,
                  marginRight: 12,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {b}
              </span>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
