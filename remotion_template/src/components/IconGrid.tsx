import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Bullet, Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_POP, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// IconGrid — a SET of parallel peer items as icon tiles, FLAT 2D base style.
// =============================================================================
// For enumerations of PEERS ("the six tools every agent needs") where sentence
// bullets would undersell the items. Reuses seg.bullets (>=3; text = short noun
// label, icon strongly recommended, at_sec reveal). Each tile: mood.surface
// card, a stroked ordered-accent circle holding the icon (falls back to the
// item number), the label beneath. Tiles POP in at their at_sec (SPRING_POP —
// these are emphatic beats). Colors from the ACTIVE MOOD. Deterministic.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const IconGrid: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;
  const items: Bullet[] = (seg.bullets ?? []).filter(Boolean);

  if (items.length < 3) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Items'}</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);
  const n = items.length;

  // Grid shape: favor one row up to 4; two rows to 8; three rows beyond.
  const cols = n <= 4 ? n : n <= 6 ? 3 : n <= 8 ? 4 : 3;
  const rows = Math.ceil(n / cols);

  const TITLE_H = seg.title ? 190 : 90;
  const BOTTOM = 90;
  const availH = height - TITLE_H - BOTTOM;
  const GAP = 28;
  const tileW = Math.min(340, (width - 260 - GAP * (cols - 1)) / cols);
  const tileH = Math.min(300, (availH - GAP * (rows - 1)) / rows);
  const gridW = tileW * cols + GAP * (cols - 1);
  const gridH = tileH * rows + GAP * (rows - 1);
  const x0 = (width - gridW) / 2;
  const y0 = TITLE_H + (availH - gridH) / 2;

  const titleW = seg.title
    ? Math.min(measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width, width - 300)
    : 0;
  const ulW = clamp(titleW, 120, width - 300);
  const titleDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  const D = Math.min(110, tileH * 0.42); // icon badge diameter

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

      {items.map((it, i) => {
        const cur = activeIndex(frame, fps, startSec, items.map((x) => x.at_sec));
        const sig = signalState(i, cur);
        const rel = relFrameOf(it.at_sec ?? startSec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_POP}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.7, 1]) : 0.7) * (sig === 'active' ? 1.04 : 1);
        const opacity =
          (lit ? interpolate(local, [0, 8], [0, 1], {extrapolateRight: 'clamp'}) : 0) *
          signalOpacity(sig);
        const draw = lit ? interpolate(local, [2, 20], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut}) : 0;
        const col = accentOf(i);
        const r = i % cols;
        const c = Math.floor(i / cols);
        // Center a short final row.
        const inRow = c === rows - 1 ? n - cols * (rows - 1) : cols;
        const rowW = inRow * tileW + (inRow - 1) * GAP;
        const rx = (width - rowW) / 2 + (i - c * cols) * (tileW + GAP);
        const ty = y0 + c * (tileH + GAP);
        const labelFit = fitLines({
          text: it.text ?? '',
          maxWidth: tileW - 44,
          maxLines: 2,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
          maxFontSize: 32,
        });
        const R = D * 0.46;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: c === rows - 1 ? rx : x0 + r * (tileW + GAP),
              top: ty,
              width: tileW,
              height: tileH,
              opacity,
              transform: `scale(${scale.toFixed(3)})`,
              transformOrigin: 'center center',
              background: mood.surface,
              borderRadius: 18,
              boxShadow: sig === 'active' ? `0 0 26px ${col}55` : THEME.shadow,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 18,
              padding: '18px 16px',
            }}
          >
            <div style={{position: 'relative', width: D, height: D}}>
              <svg width={D} height={D} style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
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
              <div style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
                {hasIcon(it.icon) ? (
                  <Icon name={it.icon} size={D * 0.56} color={col} draw={draw} seedKey={'gicon' + i} />
                ) : (
                  <span style={{color: col, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: D * 0.42, opacity: draw}}>
                    {i + 1}
                  </span>
                )}
              </div>
            </div>
            <div style={{color: mood.ink, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: labelFit.fontSize, lineHeight: 1.12, textAlign: 'center'}}>
              {(labelFit.lines.length ? labelFit.lines : [it.text]).map((ln, li) => (
                <div key={li}>{ln}</div>
              ))}
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
