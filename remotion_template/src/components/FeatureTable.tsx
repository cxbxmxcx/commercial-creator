import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// FeatureTable — a MULTI-WAY comparison matrix, in the FLAT 2D base style.
// =============================================================================
// For "models x features" style grids that a two-column `comparison` can't
// hold. Reuses seg.chart_data.table: row 0 is the header (first cell may be
// empty — it sits over the criterion labels), following rows are criteria.
// Cells reading yes/no (or ✓/✗/true/false) render as drawn CHECK / CROSS marks
// in the column's ordered accent; anything else renders as short text. Rows
// reveal staggered top-to-bottom (in-component timing, like ComparisonScene).
// Colors from the ACTIVE MOOD. Deterministic.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const YES = new Set(['yes', 'y', 'true', '✓', 'check', 'x-yes']);
const NO = new Set(['no', 'n', 'false', '✗', 'x', 'cross', '-', '—']);

const Mark: React.FC<{kind: 'yes' | 'no'; color: string; muted: string; draw: number; size?: number}> = ({
  kind,
  color,
  muted,
  draw,
  size = 34,
}) => (
  <svg width={size} height={size} viewBox="0 0 34 34" style={{overflow: 'visible'}}>
    {kind === 'yes' ? (
      <path
        d="M 6 18 L 14 26 L 28 8"
        fill="none"
        stroke={color}
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={1 - draw}
      />
    ) : (
      <g stroke={muted} strokeWidth={4} strokeLinecap="round" opacity={draw}>
        <line x1={9} y1={9} x2={25} y2={25} />
        <line x1={25} y1={9} x2={9} y2={25} />
      </g>
    )}
  </svg>
);

export const FeatureTable: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;
  const table = (seg.chart_data?.table ?? []).filter((r) => Array.isArray(r) && r.length);

  if (table.length < 3 || table[0].length < 2) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Comparison'}</div>
      </AbsoluteFill>
    );
  }

  const header = table[0];
  const rows = table.slice(1);
  const nCols = Math.max(...table.map((r) => r.length));

  const TITLE_H = seg.title ? 190 : 90;
  const BOTTOM = 90;
  const availH = height - TITLE_H - BOTTOM;
  const tableW = Math.min(width - 260, 1480);
  const x0 = (width - tableW) / 2;
  const labelW = tableW * 0.34; // criterion column
  const colW = (tableW - labelW) / (nCols - 1);
  const rowH = Math.min(104, (availH - 20) / (rows.length + 1));
  const tableH = rowH * (rows.length + 1);
  const y0 = TITLE_H + (availH - tableH) / 2;

  const titleW = seg.title
    ? Math.min(measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width, width - 300)
    : 0;
  const ulW = clamp(titleW, 120, width - 300);
  const titleDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  // In-component stagger: header lands first, then one row every 10 frames.
  const HEAD_AT = 8;
  const rowRel = (i: number) => HEAD_AT + 12 + i * 10;

  const cellText = (raw: unknown, maxW: number, fontSize: number) => {
    const t = String(raw ?? '');
    const fit = fitLines({text: t, maxWidth: maxW, maxLines: 2, fontFamily: THEME.fonts.body, fontWeight: 600, maxFontSize: fontSize});
    return {fit, t};
  };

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

      {/* header row: column titles in their ordered accents */}
      {(() => {
        const local = frame - HEAD_AT;
        const opacity = local >= 0 ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}) : 0;
        return (
          <div style={{position: 'absolute', left: x0, top: y0, width: tableW, height: rowH, opacity, display: 'flex', alignItems: 'center'}}>
            <div style={{width: labelW}} />
            {header.slice(1, nCols).map((h, c) => {
              const fit = fitLines({text: String(h ?? ''), maxWidth: colW - 24, maxLines: 2, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: 34});
              return (
                <div key={c} style={{width: colW, textAlign: 'center', color: accentOf(c), fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: fit.fontSize, lineHeight: 1.08}}>
                  {(fit.lines.length ? fit.lines : [String(h ?? '')]).map((ln, li) => (
                    <div key={li}>{ln}</div>
                  ))}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* data rows */}
      {rows.map((row, i) => {
        const rel = rowRel(i);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const dx = lit ? interpolate(s, [0, 1], [26, 0]) : 26;
        const opacity = lit ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}) : 0;
        const draw = lit ? interpolate(local, [2, 18], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut}) : 0;
        const y = y0 + rowH * (i + 1);
        const labelFit = fitLines({text: String(row[0] ?? ''), maxWidth: labelW - 30, maxLines: 2, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: 32});
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: x0,
              top: y,
              width: tableW,
              height: rowH,
              opacity,
              transform: `translateX(${dx.toFixed(2)}px)`,
              display: 'flex',
              alignItems: 'center',
              background: i % 2 === 0 ? mood.surface : 'transparent',
              borderRadius: 12,
            }}
          >
            <div style={{width: labelW, padding: '0 22px', color: mood.ink, fontFamily: THEME.fonts.display, fontWeight: THEME.weights.bold, fontSize: labelFit.fontSize, lineHeight: 1.1}}>
              {(labelFit.lines.length ? labelFit.lines : [String(row[0] ?? '')]).map((ln, li) => (
                <div key={li}>{ln}</div>
              ))}
            </div>
            {header.slice(1, nCols).map((_h, c) => {
              const raw = String(row[c + 1] ?? '').trim();
              const low = raw.toLowerCase();
              const col = accentOf(c);
              let cell: React.ReactNode;
              if (YES.has(low)) {
                cell = <Mark kind="yes" color={col} muted={mood.muted} draw={draw} />;
              } else if (NO.has(low) || raw === '') {
                cell = <Mark kind="no" color={col} muted={mood.muted} draw={draw} />;
              } else {
                const {fit} = cellText(raw, colW - 28, 27);
                cell = (
                  <div style={{color: mood.ink2, fontWeight: 600, fontSize: fit.fontSize, lineHeight: 1.15, textAlign: 'center'}}>
                    {(fit.lines.length ? fit.lines : [raw]).map((ln, li) => (
                      <div key={li}>{ln}</div>
                    ))}
                  </div>
                );
              }
              return (
                <div key={c} style={{width: colW, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
                  {cell}
                </div>
              );
            })}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
