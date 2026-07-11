import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment, StepItem} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// ProcessSteps — NUMBERED instructions ("how-to"), in the FLAT 2D base style.
// =============================================================================
// A vertical list of numbered steps connected by a CLEAN line spine that draws on
// as the steps arrive. Each step has a flat circular number badge (a stroked
// <circle> in its ordered accent over a sparse mood.surface fill) with the number
// in the display serif, an optional clean line icon, a step title (display serif,
// mood ink) and an optional detail line (body serif, mood ink2). Distinct from
// flow_diagram (a graph/process with connectors) — this is a clean ordered recipe.
// All colors come from the ACTIVE MOOD (useMood) so the same component reads on
// warm paper or dark navy. No hand-drawn rough, no ambient drift — the 2D base
// stays calm. Reveal: step i lights at relFrame = round((at_sec - start_sec)*fps).

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const ProcessSteps: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;
  const steps: StepItem[] = (seg.steps ?? []).filter(Boolean);

  if (!steps.length) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Steps'}</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);
  const n = steps.length;

  // Layout (absolute, so the spine aligns to the number badges).
  const TITLE_H = seg.title ? 184 : 80;
  const BOTTOM = 80;
  const SPINE_X = 240;
  const D = n <= 4 ? 96 : n <= 5 ? 84 : 72; // number-badge diameter
  const availH = height - TITLE_H - BOTTOM;
  const rowH = availH / n;
  const textX = SPINE_X + D / 2 + 44;
  const textW = width - textX - 160;
  const cyOf = (i: number) => TITLE_H + i * rowH + rowH / 2;

  // Title + measured flat accent rule.
  const titleW = seg.title
    ? Math.min(measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width, width - 300)
    : 0;
  const ulW = clamp(titleW, 120, width - 300);
  const titleDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {seg.title ? (
        <div style={{position: 'absolute', top: 58, left: 0, right: 0, display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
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
          {/* clean flat accent rule (draws on) */}
          <div
            style={{
              marginTop: 14,
              width: ulW,
              height: 6,
              borderRadius: 3,
              background: accent,
              transform: `scaleX(${titleDraw})`,
              transformOrigin: 'center',
            }}
          />
        </div>
      ) : null}

      {/* Clean line spine connecting consecutive number badges (per-step draw-on). */}
      <svg width={width} height={height} style={{position: 'absolute', inset: 0}}>
        {steps.slice(1).map((st, k) => {
          const i = k + 1;
          const rel = relFrameOf(st.at_sec ?? startSec);
          const p = interpolate(frame, [rel, rel + 16], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: gentleOut,
          });
          const y1 = cyOf(i - 1) + D / 2;
          const y2 = cyOf(i) - D / 2;
          return (
            <line
              key={i}
              x1={SPINE_X}
              y1={y1}
              x2={SPINE_X}
              y2={interpolate(p, [0, 1], [y1, y2])}
              stroke={mood.line}
              strokeWidth={4}
              strokeLinecap="round"
            />
          );
        })}
      </svg>

      {/* Steps — actively-narrated step emphasized, covered steps dim (signaling) */}
      {steps.map((st, i) => {
        const cur = activeIndex(frame, fps, startSec, steps.map((x) => x.at_sec));
        const sig = signalState(i, cur);
        const rel = relFrameOf(st.at_sec ?? startSec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const dx = lit ? interpolate(s, [0, 1], [40, 0]) : 40;
        const opacity =
          (lit ? interpolate(local, [0, 12], [0, 1], {extrapolateRight: 'clamp'}) : 0) *
          signalOpacity(sig);
        const draw = lit ? interpolate(local, [2, 22], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut}) : 0;
        const col = accentOf(i);
        const cy = cyOf(i);
        const titleFit = fitLines({text: st.title ?? '', maxWidth: textW - (hasIcon(st.icon) ? D * 0.7 : 0), maxLines: 2, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: 46});
        const detailFit = st.detail
          ? fitLines({text: st.detail, maxWidth: textW, maxLines: 2, fontFamily: THEME.fonts.body, fontWeight: 400, maxFontSize: 30})
          : {fontSize: 0, lines: []};

        const R = D * 0.43; // badge circle radius (clean stroked circle)

        return (
          <div key={i} style={{position: 'absolute', inset: 0, opacity}}>
            {/* number badge — flat circle: mood.surface fill + accent stroke */}
            <div style={{position: 'absolute', left: SPINE_X - D / 2, top: cy - D / 2, width: D, height: D, transform: `translateX(${dx * 0.2}px)`}}>
              <svg width={D} height={D} style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
                <circle cx={D / 2} cy={D / 2} r={R} fill={mood.surface} opacity={Math.min(1, draw * 1.4)} />
                <circle
                  cx={D / 2}
                  cy={D / 2}
                  r={R}
                  fill="none"
                  stroke={col}
                  strokeWidth={4}
                  strokeDasharray={2 * Math.PI * R}
                  strokeDashoffset={2 * Math.PI * R * (1 - draw)}
                  transform={`rotate(-90 ${D / 2} ${D / 2})`}
                />
              </svg>
              <div style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: col, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: D * 0.46, opacity: draw}}>
                {i + 1}
              </div>
            </div>

            {/* text block */}
            <div style={{position: 'absolute', left: textX, top: cy, transform: `translate(${dx}px, -50%)`, width: textW, display: 'flex', alignItems: 'center', gap: 22}}>
              {hasIcon(st.icon) ? <Icon name={st.icon} size={D * 0.62} color={col} draw={draw} seedKey={'sicon' + i} /> : null}
              <div>
                <div style={{color: mood.ink, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: titleFit.fontSize, lineHeight: 1.08}}>
                  {(titleFit.lines.length ? titleFit.lines : [st.title]).map((ln, li) => (
                    <div key={li}>{ln}</div>
                  ))}
                </div>
                {st.detail ? (
                  <div style={{color: mood.ink2, fontFamily: THEME.fonts.body, fontWeight: THEME.weights.regular, fontSize: detailFit.fontSize, lineHeight: 1.26, marginTop: 8}}>
                    {(detailFit.lines.length ? detailFit.lines : [st.detail]).map((ln, li) => (
                      <div key={li}>{ln}</div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
