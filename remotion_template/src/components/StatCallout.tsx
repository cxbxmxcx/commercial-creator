import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment, Stat} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_POP, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// StatCallout — 1-3 BIG numbers that COUNT UP, in the FLAT 2D "3D-on-2D" base.
// =============================================================================
// For a single key data point (or two/three) that should NOT be forced into a
// bar chart: "3.2x", "40%", "$0.04/s". Each stat counts up deterministically
// from 0 to its target over COUNT_FRAMES from its own reveal frame, then sits
// big in the display serif, in the mood's ink. A SINGLE hero stat gets a CLEAN
// flat RING (an SVG <ellipse> stroke that draws on) around the number in the
// focal accent; MULTIPLE stats each get a CLEAN flat accent RULE (a <div> rect
// with scaleX draw-on) under the value in their ordered accent accentOf(i).
// Labels are the body serif in mood.ink2; context in mood.muted. The title is a
// kinetic display reveal with a flat accent rule. All colors come from the ACTIVE
// MOOD (useMood) so the same component reads on warm paper or dark navy. No rough,
// no ambient drift — the 2D base stays calm so the 3D heroes pop. The root is
// transparent so the mood Substrate shows through.
//
// The count-up math, number formatting (prefix / unit / suffix / decimals /
// thousands grouping) and the reveal-timing contract are PRESERVED exactly.
//
// Determinism: everything is a pure function of useCurrentFrame()/useVideoConfig()
// — no Math.random / Date.now. measure()/fitLines() are deterministic layout-utils.
// Hooks are called FIRST, before any conditional return (Rules of Hooks).

const COUNT_FRAMES = 22; // count-up duration, per the archetype spec
const NUM_CEIL_SINGLE = 360; // hero number ceiling (single stat)
const NUM_CEIL_MULTI = 200; // per-card number ceiling (2-3 stats)
const NUM_FLOOR = 64; // never shrink a number below this
const LABEL_CEIL = 44;
const LABEL_LINE = 1.18;
const LABEL_MAX_LINES = 3;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ── Deterministic number formatting (NO toLocaleString — that is locale- and
// environment-dependent, which would break determinism across render machines). ──
// Group the integer part with commas, fix decimals, then wrap with prefix/suffix.
function groupThousands(intDigits: string): string {
  let out = '';
  for (let i = 0; i < intDigits.length; i++) {
    if (i > 0 && (intDigits.length - i) % 3 === 0) out += ',';
    out += intDigits[i];
  }
  return out;
}

function formatNumber(value: number, decimals: number, group: boolean): string {
  if (!isFinite(value)) value = 0;
  const neg = value < 0;
  const abs = Math.abs(value);
  const fixed = abs.toFixed(Math.max(0, Math.min(6, decimals)));
  const dot = fixed.indexOf('.');
  const intPart = dot === -1 ? fixed : fixed.slice(0, dot);
  const fracPart = dot === -1 ? '' : fixed.slice(dot); // includes the leading '.'
  const grouped = group ? groupThousands(intPart) : intPart;
  return (neg ? '-' : '') + grouped + fracPart;
}

// Decide the number of decimals to show. Honors an explicit `decimals`; otherwise
// infers from the target so "3.2x" keeps one decimal and "12,400" stays integer.
function decimalsFor(st: Stat): number {
  if (typeof st.decimals === 'number') return Math.max(0, Math.min(6, Math.round(st.decimals)));
  const v = Math.abs(st.value);
  if (Number.isInteger(v)) return 0;
  // Show up to 2 decimals, trimmed to the target's own precision.
  const s = String(v);
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : Math.min(2, s.length - dot - 1);
}

// Full display string for a stat at a given displayed (animated) numeric value.
function display(st: Stat, shown: number): string {
  const dec = decimalsFor(st);
  // Group thousands only when the target is large enough to warrant it.
  const group = Math.abs(st.value) >= 1000;
  const core = formatNumber(shown, dec, group);
  const prefix = st.prefix ?? '';
  const suffix = (st.unit ?? '') + (st.suffix ?? '');
  return `${prefix}${core}${suffix}`;
}

export const StatCallout: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  // Hooks FIRST, before any conditional return.
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;

  const stats = (seg.stats ?? []).slice(0, 3); // archetype is 1-3 big numbers

  const relFrameOf = (at?: number) =>
    Math.round(((at ?? seg.start_sec) - (seg.start_sec ?? 0)) * fps);

  // Empty/degenerate input -> graceful fallback. Transparent root so the mood
  // Substrate shows through.
  if (!stats.length) {
    return (
      <AbsoluteFill
        style={{
          justifyContent: 'center',
          alignItems: 'center',
          fontFamily: THEME.fonts.display,
        }}
      >
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>
          {seg.title ?? 'Stat'}
        </div>
      </AbsoluteFill>
    );
  }

  const n = stats.length;
  const single = n === 1;

  // Layout: a centered row of n cards. Reserve a title band at top and an optional
  // subtitle band at the bottom.
  const TITLE_H = seg.title ? 170 : 60;
  const SUB_H = seg.subtitle ? 110 : 48;
  const PAD_X = 120;
  const GAP = n > 1 ? 64 : 0;
  const areaW = width - 2 * PAD_X;
  const cardW = clamp((areaW - (n - 1) * GAP) / n, 320, 960);
  const rowW = cardW * n + GAP * (n - 1);
  const rowLeft = (width - rowW) / 2;
  const areaY0 = TITLE_H;
  const areaH = height - TITLE_H - SUB_H;

  // Inner text budget per card.
  const CARD_PAD_X = single ? 80 : 48;
  const innerW = cardW - 2 * CARD_PAD_X;
  const numCeil = single ? NUM_CEIL_SINGLE : NUM_CEIL_MULTI;

  // ── Title (display serif) with a CLEAN flat accent rule below ──
  const titleOpacity = interpolate(frame, [0, 14], [0, 1], {extrapolateRight: 'clamp'});
  const titleW = seg.title
    ? Math.min(
        measure({
          text: seg.title,
          fontSize: THEME.sizes.heading,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
        }).width,
        width - 240,
      )
    : 0;
  const titleDraw = interpolate(frame, [8, 30], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: gentleOut,
  });

  const subOpacity = interpolate(frame, [Math.max(0, relFrameOf(undefined)), 14], [0, 1], {
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {/* TITLE — display serif, revealed WORD-BY-WORD via KineticText, with a clean
          flat accent rule drawing on below. */}
      {seg.title ? (
        <div
          style={{
            position: 'absolute',
            top: 60,
            left: 0,
            right: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '0 90px',
            opacity: titleOpacity,
          }}
        >
          <KineticText
            lines={[seg.title]}
            fontSize={THEME.sizes.heading}
            fontFamily={THEME.fonts.display}
            color={mood.ink}
            fontWeight={700}
            startFrame={4}
            stagger={2.5}
            align="center"
            letterSpacing={-0.5}
          />
          <div
            style={{
              marginTop: 12,
              width: clamp(titleW, 120, width - 240),
              height: 6,
              borderRadius: 3,
              background: accent,
              transform: `scaleX(${titleDraw})`,
              transformOrigin: 'center',
            }}
          />
        </div>
      ) : null}

      {stats.map((st, i) => {
        const _cur = activeIndex(frame, fps, seg.start_sec ?? 0, stats.map((x) => x.at_sec));
        const _sig = signalState(i, _cur);
        const rel = relFrameOf(st.at_sec ?? undefined);
        const local = frame - rel;
        const lit = local >= 0;
        // SPRING_POP — an emphatic, slightly-overshooting entrance for the number.
        const s = lit ? spring({frame: local, fps, config: SPRING_POP}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.7, 1]) : 0.9) * (_sig === 'active' ? 1.04 : 1);
        const opacity = (lit
          ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'})
          : 0.22) * (lit ? signalOpacity(_sig) : 1);

        // Count-up: 0 -> target over COUNT_FRAMES from this stat's reveal frame.
        const t = interpolate(local, [0, COUNT_FRAMES], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const shown = st.value * t;

        const numStr = display(st, shown);
        // Lock the number font on the WIDEST string the count-up can produce (the
        // final value), measured for real, so digits never reflow or clip as they
        // grow. fitLines(maxLines:1) gives the largest size that fits innerW.
        const finalStr = display(st, st.value);
        const numFit = fitLines({
          text: finalStr,
          maxWidth: innerW,
          maxLines: 1,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
          maxFontSize: numCeil,
        });
        const numFont = Math.max(NUM_FLOOR, numFit.fontSize);

        // Measured box of the (locked) number, for placing the ring/rule.
        const numBox = measure({
          text: finalStr,
          fontSize: numFont,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
        });

        // Single hero -> focal accent ring; multi -> ordered accent per stat.
        const col = single ? accent : accentOf(i);
        const label = (st.label ?? '').trim();
        const labelFit = label
          ? fitLines({
              text: label,
              maxWidth: innerW,
              maxLines: LABEL_MAX_LINES,
              fontFamily: THEME.fonts.body,
              fontWeight: 600,
              maxFontSize: LABEL_CEIL,
            })
          : {fontSize: 0, lines: []};

        const ctx = (st.context ?? '').trim();

        // Draw-on progress for the flat annotation (ring / rule), timed to land
        // just after the count-up settles.
        const annDraw = lit
          ? interpolate(local, [COUNT_FRAMES * 0.45, COUNT_FRAMES * 0.45 + 18], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: gentleOut,
            })
          : 0;

        const left = rowLeft + i * (cardW + GAP);

        // Optional clean line-work icon above the number (reveals just after entrance).
        const iconDraw = lit
          ? interpolate(local, [2, 20], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut})
          : 0;

        // Annotation geometry sits relative to the number block.
        const ringW = numBox.width + 96;
        const ringH = numBox.height + 56;
        const ringRx = (ringW - 16) / 2;
        const ringRy = (ringH - 12) / 2;
        // Clean ellipse perimeter (Ramanujan approximation) for the draw-on length.
        const ringLen = Math.PI * (3 * (ringRx + ringRy) - Math.sqrt((3 * ringRx + ringRy) * (ringRx + 3 * ringRy)));
        const ulW = clamp(numBox.width + 24, 80, innerW + CARD_PAD_X);

        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left,
              top: areaY0,
              width: cardW,
              height: areaH,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              textAlign: 'center',
              padding: `36px ${CARD_PAD_X}px`,
              gap: 22,
              // Pop scale on entrance only — the 2D base stays calm (no ambient drift).
              transform: `scale(${scale})`,
              opacity,
            }}
          >
            {/* optional clean line-work icon above the number */}
            {hasIcon(st.icon) ? (
              <Icon name={st.icon} size={single ? 96 : 64} color={col} draw={iconDraw} seedKey={'staticon' + i} />
            ) : null}

            {/* BIG number (display serif) + its flat annotation */}
            <div style={{position: 'relative', display: 'inline-block'}}>
              <div
                style={{
                  position: 'relative',
                  zIndex: 1,
                  color: mood.ink,
                  fontFamily: THEME.fonts.display,
                  fontSize: numFont,
                  fontWeight: 700,
                  lineHeight: 1.0,
                  letterSpacing: -2,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {numStr}
              </div>

              {single ? (
                // SINGLE hero stat: a CLEAN flat RING around the number — an SVG
                // <ellipse> stroke in the focal accent that draws on.
                <svg
                  width={ringW}
                  height={ringH}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    transform: 'translate(-50%, -50%)',
                    overflow: 'visible',
                    zIndex: 0,
                    pointerEvents: 'none',
                  }}
                >
                  <ellipse
                    cx={ringW / 2}
                    cy={ringH / 2}
                    rx={ringRx}
                    ry={ringRy}
                    fill="none"
                    stroke={accent}
                    strokeWidth={5}
                    strokeLinecap="round"
                    strokeDasharray={ringLen}
                    strokeDashoffset={ringLen * (1 - annDraw)}
                  />
                </svg>
              ) : (
                // MULTIPLE stats: a CLEAN flat accent RULE under the value (a <div>
                // rect drawing on via scaleX) in this stat's ordered accent.
                <div
                  style={{
                    width: ulW,
                    height: 5,
                    borderRadius: 3,
                    margin: '14px auto 0',
                    background: col,
                    transform: `scaleX(${annDraw})`,
                    transformOrigin: 'center',
                  }}
                />
              )}
            </div>

            {/* LABEL (body serif, secondary ink) */}
            {labelFit.lines.length ? (
              <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
                {labelFit.lines.map((ln, li) => (
                  <div
                    key={li}
                    style={{
                      color: mood.ink2,
                      fontFamily: THEME.fonts.body,
                      fontSize: labelFit.fontSize,
                      fontWeight: 600,
                      lineHeight: LABEL_LINE,
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {ln}
                  </div>
                ))}
              </div>
            ) : null}

            {/* optional one-line context (body serif, muted) */}
            {ctx ? (
              <div
                style={{
                  marginTop: 2,
                  color: mood.muted,
                  fontFamily: THEME.fonts.body,
                  fontSize: THEME.sizes.caption,
                  fontWeight: THEME.weights.regular,
                  lineHeight: 1.3,
                  maxWidth: innerW,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {ctx}
              </div>
            ) : null}
          </div>
        );
      })}

      {/* SUBTITLE (body serif, muted) */}
      {seg.subtitle ? (
        <div
          style={{
            position: 'absolute',
            bottom: 48,
            left: 0,
            right: 0,
            textAlign: 'center',
            padding: '0 120px',
            color: mood.muted,
            fontFamily: THEME.fonts.body,
            fontSize: THEME.sizes.body,
            fontWeight: THEME.weights.medium,
            opacity: subOpacity,
            overflowWrap: 'anywhere',
          }}
        >
          {seg.subtitle}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
