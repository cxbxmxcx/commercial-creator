import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_POP, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// Matrix2x2 — a QUADRANT chart (two dimensions at once), FLAT 2D base style.
// =============================================================================
// For "capability vs cost" placements a bar chart can't express. Renders
// seg.matrix_data: a clean axis cross that draws on, the four axis-end labels
// (x_low left / x_high right / y_low bottom / y_high top), and 2-6 items that
// POP onto their (x, y) positions (0-100 along each axis) at their at_sec.
// Item = ordered-accent dot + label chip beside it (side flips near the right
// edge so labels never leave frame). Colors from the ACTIVE MOOD. Deterministic.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const Matrix2x2: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;
  const md = seg.matrix_data;
  const items = (md?.items ?? []).filter(Boolean);

  if (!md || items.length < 2) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Matrix'}</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);

  // Plot rect: centered, roomy margins for the axis-end labels.
  const TITLE_H = seg.title ? 186 : 86;
  const BOTTOM = 96;
  const plotH = height - TITLE_H - BOTTOM - 60;
  const plotW = Math.min(width - 560, plotH * 1.5);
  const cx = width / 2;
  const cy = TITLE_H + 30 + plotH / 2;
  const x0 = cx - plotW / 2;
  const y0 = cy - plotH / 2;

  const posOf = (px: number, py: number) => ({
    x: x0 + (clamp(px, 0, 100) / 100) * plotW,
    y: y0 + plotH - (clamp(py, 0, 100) / 100) * plotH, // y up
  });

  const axesDraw = interpolate(frame, [8, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});
  const labelsOn = interpolate(frame, [22, 36], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

  const titleW = seg.title
    ? Math.min(measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width, width - 300)
    : 0;
  const ulW = clamp(titleW, 120, width - 300);
  const titleDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  const axisLabel = (text: string, style: React.CSSProperties) => (
    <div
      style={{
        position: 'absolute',
        color: mood.ink2,
        fontFamily: THEME.fonts.display,
        fontWeight: THEME.weights.bold,
        fontSize: 30,
        opacity: labelsOn,
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      {text}
    </div>
  );

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {seg.title ? (
        <div style={{position: 'absolute', top: 56, left: 0, right: 0, display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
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

      {/* axis cross (draws on) + faint plot frame */}
      <svg width={width} height={height} style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
        <rect x={x0} y={y0} width={plotW} height={plotH} fill="none" stroke={mood.line} strokeWidth={1.5} opacity={0.35 * axesDraw} rx={10} />
        <line
          x1={cx - (plotW / 2) * axesDraw}
          y1={cy}
          x2={cx + (plotW / 2) * axesDraw}
          y2={cy}
          stroke={mood.line}
          strokeWidth={3.5}
          strokeLinecap="round"
        />
        <line
          x1={cx}
          y1={cy + (plotH / 2) * axesDraw}
          x2={cx}
          y2={cy - (plotH / 2) * axesDraw}
          stroke={mood.line}
          strokeWidth={3.5}
          strokeLinecap="round"
        />
      </svg>

      {/* axis-end labels */}
      {axisLabel(md.x_low_label, {right: width - x0 + 22, top: cy - 18, textAlign: 'right'})}
      {axisLabel(md.x_high_label, {left: x0 + plotW + 22, top: cy - 18})}
      {axisLabel(md.y_high_label, {left: 0, right: 0, top: y0 - 48, textAlign: 'center'})}
      {axisLabel(md.y_low_label, {left: 0, right: 0, top: y0 + plotH + 16, textAlign: 'center'})}

      {/* items */}
      {items.map((it, i) => {
        const cur = activeIndex(frame, fps, startSec, items.map((x) => x.at_sec));
        const sig = signalState(i, cur);
        const rel = relFrameOf(it.at_sec ?? startSec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_POP}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.4, 1]) : 0.4) * (sig === 'active' ? 1.05 : 1);
        const opacity =
          (lit ? interpolate(local, [0, 8], [0, 1], {extrapolateRight: 'clamp'}) : 0) *
          signalOpacity(sig);
        const col = accentOf(i);
        const p = posOf(it.x, it.y);
        const fit = fitLines({text: it.label ?? '', maxWidth: 250, maxLines: 2, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: 30});
        const chipW = Math.max(
          80,
          ...fit.lines.map((ln) => measure({text: ln, fontSize: fit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width),
        ) + 36;
        const flip = it.x > 62; // label to the LEFT of the dot near the right edge
        return (
          <div key={i} style={{position: 'absolute', left: p.x, top: p.y, opacity, transform: `scale(${scale.toFixed(3)})`, transformOrigin: `${flip ? '100%' : '0%'} 50%`}}>
            {/* dot */}
            <div
              style={{
                position: 'absolute',
                left: -13,
                top: -13,
                width: 26,
                height: 26,
                borderRadius: '50%',
                background: col,
                border: `4px solid ${mood.surface}`,
                boxShadow: THEME.shadow,
              }}
            />
            {/* label chip */}
            <div
              style={{
                position: 'absolute',
                left: flip ? undefined : 22,
                right: flip ? 22 : undefined,
                top: -22,
                width: chipW,
                padding: '7px 16px',
                background: mood.surface,
                border: `2.5px solid ${col}`,
                borderRadius: 12,
                boxShadow: THEME.shadow,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                justifyContent: 'center',
              }}
            >
              {hasIcon(it.icon) ? <Icon name={it.icon} size={26} color={col} draw={opacity} seedKey={'mxicon' + i} /> : null}
              <div style={{color: mood.ink, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: fit.fontSize, lineHeight: 1.08, textAlign: 'center'}}>
                {(fit.lines.length ? fit.lines : [it.label]).map((ln, li) => (
                  <div key={li}>{ln}</div>
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
