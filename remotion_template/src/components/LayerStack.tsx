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
// LayerStack — a LAYERED ARCHITECTURE ("the stack"), in the FLAT 2D base style.
// =============================================================================
// Horizontal bands stacked BOTTOM-UP (steps[0] is the foundation), building the
// way a stack is spoken: infra first, app last. Distinct from ProcessSteps (an
// ordered recipe) and FlowDiagram (a graph): these things sit ON TOP OF each
// other. Reuses seg.steps (title + optional detail + icon, at_sec reveal).
// Each band: mood.surface fill, an ordered-accent left edge, title (display
// serif) + optional detail (body serif). Bands rise up + fade at their at_sec;
// upper bands are slightly narrower so the silhouette reads "stacked", not
// "table". Colors from the ACTIVE MOOD. Deterministic.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const LayerStack: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;
  const steps: StepItem[] = (seg.steps ?? []).filter(Boolean);

  if (steps.length < 2) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Stack'}</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);
  const n = steps.length;

  // Layout: bands fill the content area bottom-up, upper bands narrower.
  const TITLE_H = seg.title ? 190 : 90;
  const BOTTOM = 90;
  const availH = height - TITLE_H - BOTTOM;
  const GAP = 16;
  const bandH = Math.min(150, (availH - GAP * (n - 1)) / n);
  const stackH = bandH * n + GAP * (n - 1);
  const baseY = TITLE_H + (availH - stackH) / 2 + stackH; // bottom edge of band 0
  const W0 = Math.min(width * 0.62, 1240); // foundation width
  const SHRINK = Math.min(60, W0 * 0.05); // per-layer narrowing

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
          <div style={{marginTop: 14, width: ulW, height: 6, borderRadius: 3, background: accent, transform: `scaleX(${titleDraw})`, transformOrigin: 'center'}} />
        </div>
      ) : null}

      {steps.map((st, i) => {
        const cur = activeIndex(frame, fps, startSec, steps.map((x) => x.at_sec));
        const sig = signalState(i, cur);
        const rel = relFrameOf(st.at_sec ?? startSec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const dy = lit ? interpolate(s, [0, 1], [34, 0]) : 34;
        const opacity =
          (lit ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}) : 0) *
          signalOpacity(sig);
        const col = accentOf(i);
        const w = W0 - SHRINK * i;
        const yTop = baseY - (i + 1) * bandH - i * GAP;
        const titleFit = fitLines({
          text: st.title ?? '',
          maxWidth: w - 220,
          maxLines: 1,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
          maxFontSize: Math.min(40, bandH * 0.36),
        });
        const detailFit = st.detail
          ? fitLines({text: st.detail, maxWidth: w - 260 - (titleFit.lines[0] ? measure({text: titleFit.lines[0], fontSize: titleFit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width : 0), maxLines: 1, fontFamily: THEME.fonts.body, fontWeight: 400, maxFontSize: 26})
          : {fontSize: 0, lines: [] as string[]};
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: (width - w) / 2,
              top: yTop,
              width: w,
              height: bandH,
              opacity,
              transform: `translateY(${dy.toFixed(2)}px)`,
              background: mood.surface,
              border: `3px solid ${col}`,
              borderRadius: 14,
              boxShadow: sig === 'active' ? `0 0 26px ${col}55` : THEME.shadow,
              display: 'flex',
              alignItems: 'center',
              gap: 20,
              padding: '0 34px',
            }}
          >
            {/* ordered accent edge */}
            <div style={{position: 'absolute', left: 0, top: 10, bottom: 10, width: 10, borderRadius: '0 6px 6px 0', background: col}} />
            {hasIcon(st.icon) ? <Icon name={st.icon} size={Math.min(44, bandH * 0.42)} color={col} draw={opacity} seedKey={'lsicon' + i} /> : null}
            <div style={{color: mood.ink, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: titleFit.fontSize, whiteSpace: 'nowrap'}}>
              {titleFit.lines[0] ?? st.title}
            </div>
            {st.detail && detailFit.lines.length ? (
              <div style={{color: mood.ink2, fontFamily: THEME.fonts.body, fontSize: detailFit.fontSize, whiteSpace: 'nowrap', marginLeft: 'auto'}}>
                {detailFit.lines[0]}
              </div>
            ) : null}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
