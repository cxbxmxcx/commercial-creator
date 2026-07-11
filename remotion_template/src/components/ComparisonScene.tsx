import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {getLength} from '@remotion/paths';
import {Meta, Segment, ComparisonData, ComparisonPoint} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, SPRING_SETTLE, SPRING_POP, gentleOut} from '../lib/motion';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// ComparisonScene — side-by-side "A vs B" contrast, in the FLAT 2D base style.
// =============================================================================
// Two flat PANELS (clean rounded rects: mood.surface fill, mood.border hairline,
// THEME.radius) sit side by side. Each carries a title in the display serif
// (kinetic-feeling reveal) with a CLEAN flat accent rule that draws on, and 1-4
// short points in the humanist body serif that reveal one-by-one at their own
// at_sec, each prefixed by a clean flat tick (a stroked check that draws on) in
// the mood's ordered accent. Between the panels a big "VS" in the display serif
// (weight 700) in the focal accent — no hand font. All colors come from the ACTIVE
// MOOD (useMood) so the same component reads on warm paper or dark navy.
//
// This is a CONTRAST, not a process: there are no edges between sides. No rough.js,
// no ambient drift — the 2D base stays calm so the 3D heroes pop. Text NEVER clips:
// sizing is REAL measurement via @remotion/layout-utils (fitLines / measure).
//
// Reveal timing contract (UNCHANGED): an element lights at
//   relFrame = round((at_sec - seg.start_sec) * fps)
// Fully deterministic (no Math.random / Date.now). Hooks are called FIRST, before
// any conditional return.

const LINE = 1.2;
const HEAD_MAX_LINES = 2;
const POINT_MAX_LINES = 4;
const HEAD_CEIL = 56;
const POINT_CEIL = 40;
const PAD_X = 38;
const PAD_Y = 30;
const MARKER_COL = 46; // gutter for the per-point flat tick
const POINT_GAP = 22;
const HEAD_TO_POINTS = 34;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type TextBlock = {font: number; lines: string[]; contentH: number};

// Normalize one side's points into a stable, deterministically-ordered list. Each
// point may be a {text, at_sec} object or a bare string (degraded input).
function normPoints(
  raw: (ComparisonPoint | string)[] | undefined,
  fallbackSec: number,
): {text: string; at_sec: number}[] {
  return (raw ?? [])
    .map((p) => {
      if (typeof p === 'string') return {text: p, at_sec: fallbackSec};
      return {
        text: String(p?.text ?? ''),
        at_sec: typeof p?.at_sec === 'number' ? p.at_sec : fallbackSec,
      };
    })
    .filter((p) => p.text.trim().length > 0)
    .slice(0, 4); // 1-4 points per side
}

export const ComparisonScene: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  // Hooks FIRST (no Rules-of-Hooks violation), THEN any conditional return.
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  // Focal accent for the central VS + title rules: seg.accent still wins when set.
  const accent = seg.accent || mood.accent;

  const data: ComparisonData | undefined = seg.comparison ?? undefined;
  const start = seg.start_sec ?? 0;

  const leftPts = normPoints(data?.left_points, start);
  const rightPts = normPoints(data?.right_points, start);
  const leftTitle = (data?.left_title ?? '').trim();
  const rightTitle = (data?.right_title ?? '').trim();

  // Degenerate input -> graceful fallback (never crash). Transparent root so the
  // mood Substrate shows through.
  const hasContent = !!(leftTitle || rightTitle || leftPts.length || rightPts.length);
  if (!hasContent) {
    return (
      <AbsoluteFill
        style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}
      >
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>
          {seg.title ?? 'Comparison'}
        </div>
      </AbsoluteFill>
    );
  }

  // ── Layout geometry ──
  const TITLE_H = seg.title ? 168 : 64; // top band reserved for the optional heading
  const PAD_AREA_X = 96;
  const PAD_B = 80;
  const RAIL_W = 132; // central gutter that holds the big VS
  const aY0 = TITLE_H;
  const aH = height - TITLE_H - PAD_B;
  const colGap = 40; // gap between a panel and the central rail
  const colW = (width - 2 * PAD_AREA_X - RAIL_W - 2 * colGap) / 2;
  const leftX = PAD_AREA_X;
  const rightX = width - PAD_AREA_X - colW;
  const cxMid = width / 2;
  const innerW = colW - 2 * PAD_X; // title width budget
  const pointTextW = innerW - MARKER_COL; // point text budget (after marker gutter)

  const relFrameOf = (at: number) => Math.round((at - start) * fps);

  // ── Fit the title + each point for both columns (REAL measurement, never clips) ──
  const fitHead = (t: string): TextBlock => {
    const {fontSize, lines} = fitLines({
      text: t || ' ',
      maxWidth: Math.max(40, innerW),
      maxLines: HEAD_MAX_LINES,
      fontFamily: THEME.fonts.display,
      fontWeight: 700,
      maxFontSize: HEAD_CEIL,
    });
    return {font: fontSize, lines, contentH: lines.length * fontSize * LINE};
  };
  const headLFit = fitHead(leftTitle);
  const headRFit = fitHead(rightTitle);
  // Both titles share ONE size for symmetry; re-wrap each at that size.
  const headFont = Math.min(headLFit.font, headRFit.font);
  const reflow = (t: string): string[] =>
    fitLines({
      text: t || ' ',
      maxWidth: Math.max(40, innerW),
      maxLines: HEAD_MAX_LINES,
      fontFamily: THEME.fonts.display,
      fontWeight: 700,
      maxFontSize: headFont,
    }).lines;
  const headLLines = leftTitle ? reflow(leftTitle) : [];
  const headRLines = rightTitle ? reflow(rightTitle) : [];
  const headLines = Math.max(headLLines.length, headRLines.length, 1);
  const headH = Math.ceil(headLines * headFont * LINE);

  const fitPoint = (t: string): TextBlock => {
    const {fontSize, lines} = fitLines({
      text: t,
      maxWidth: Math.max(40, pointTextW),
      maxLines: POINT_MAX_LINES,
      fontFamily: THEME.fonts.body,
      fontWeight: 600,
      maxFontSize: POINT_CEIL,
    });
    return {font: fontSize, lines, contentH: lines.length * fontSize * LINE};
  };
  const leftBlocks = leftPts.map((p) => fitPoint(p.text));
  const rightBlocks = rightPts.map((p) => fitPoint(p.text));

  const pointRowH = (b: TextBlock) => Math.max(Math.ceil(b.contentH), 30);
  const stackH = (blocks: TextBlock[]) =>
    blocks.reduce((s, b) => s + pointRowH(b), 0) + Math.max(0, blocks.length - 1) * POINT_GAP;

  // Inner content height of a panel (title band + points), and the panel box height
  // (both panels share the taller box so they read as a matched pair).
  const innerContentH = (blocks: TextBlock[]) =>
    headH + (blocks.length ? HEAD_TO_POINTS + stackH(blocks) : 0);
  const panelInnerH = Math.max(innerContentH(leftBlocks), innerContentH(rightBlocks));
  const panelH = clamp(panelInnerH + 2 * PAD_Y + 24, 200, aH);
  const panelY = aY0 + Math.max(0, (aH - panelH) / 2);

  // A clean checkmark path inside a TICK-box (flat line-work, draws on).
  const TICK = 30;
  const checkD = `M ${TICK * 0.16} ${TICK * 0.52} L ${TICK * 0.42} ${TICK * 0.78} L ${TICK * 0.88} ${TICK * 0.2}`;
  const checkLen = getLength(checkD);

  // ── Per-element entrance (spring + fade), keyed off its reveal frame ──
  const enter = (
    at: number,
    config: {damping: number; mass: number; stiffness: number} = SPRING_RISE,
    from = 0.86,
  ) => {
    const rel = relFrameOf(at);
    const local = frame - rel;
    const lit = local >= 0;
    const s = lit ? spring({frame: local, fps, config}) : 0;
    const scale = interpolate(s, [0, 1], [from, 1]);
    const opacity = lit ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}) : 0;
    const draw = lit
      ? interpolate(local, [2, 22], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: gentleOut,
        })
      : 0;
    return {lit, s, scale, opacity, draw, local};
  };

  // A panel reveals with the earlier of (its first point, seg.start).
  const headLAt = leftPts.length ? leftPts[0].at_sec : start;
  const headRAt = rightPts.length ? rightPts[0].at_sec : start;
  const panelLE = enter(headLAt, SPRING_SETTLE, 0.94);
  const panelRE = enter(headRAt, SPRING_SETTLE, 0.94);

  // The VS rides in with the earlier panel, with a pop.
  const vsAt = Math.min(headLAt, headRAt);
  const vsE = enter(vsAt, SPRING_POP, 0.6);

  // ── One panel renderer (returns the absolutely-positioned panel block) ──
  const renderPanel = (
    side: 'left' | 'right',
    x: number,
    headLinesArr: string[],
    pts: {text: string; at_sec: number}[],
    blocks: TextBlock[],
    panelEnter: ReturnType<typeof enter>,
    accentIdx: number,
  ) => {
    const headAt = side === 'left' ? headLAt : headRAt;
    const headE = enter(headAt, SPRING_RISE);
    const headColor = accentOf(accentIdx);

    // Title accent rule geometry, measured at the shared head size.
    const widestHead = headLinesArr.reduce(
      (m, l) =>
        Math.max(
          m,
          measure({text: l, fontSize: headFont, fontFamily: THEME.fonts.display, fontWeight: 700})
            .width,
        ),
      0,
    );
    const ulW = clamp(widestHead, 60, innerW);

    return (
      <div
        key={`${side}-panel`}
        style={{
          position: 'absolute',
          left: x,
          top: panelY,
          width: colW,
          height: panelH,
          opacity: panelEnter.opacity,
          transform: `scale(${panelEnter.scale})`,
          transformOrigin: 'center',
        }}
      >
        {/* flat panel: sparse mood surface fill + hairline mood border, draws in via opacity */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: mood.surface,
            border: `1px solid ${mood.border}`,
            borderRadius: THEME.radius,
            opacity: panelEnter.draw,
          }}
        />

        {/* content */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            padding: `${PAD_Y}px ${PAD_X}px`,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Title (display serif, mood ink) + clean flat accent rule */}
          <div style={{opacity: headE.opacity}}>
            {headLinesArr.map((ln, li) => (
              <div
                key={li}
                style={{
                  color: mood.ink,
                  fontFamily: THEME.fonts.display,
                  fontWeight: 700,
                  fontSize: headFont,
                  lineHeight: LINE,
                  letterSpacing: -0.5,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {ln}
              </div>
            ))}
            {ulW > 0 ? (
              <div
                style={{
                  marginTop: 10,
                  width: ulW,
                  height: 5,
                  borderRadius: 3,
                  background: headColor,
                  transform: `scaleX(${headE.draw})`,
                  transformOrigin: 'left center',
                }}
              />
            ) : null}
          </div>

          {/* Points — each lights at its own at_sec with a clean flat tick */}
          <div style={{marginTop: HEAD_TO_POINTS, display: 'flex', flexDirection: 'column', gap: POINT_GAP}}>
            {pts.map((p, i) => {
              const b = blocks[i];
              const e = enter(p.at_sec, SPRING_RISE);
              const dy = e.lit ? interpolate(e.s, [0, 1], [16, 0]) : 16;
              const tickColor = accentOf(i + (side === 'left' ? 0 : 3));
              return (
                <div
                  key={`${side}-pt-${i}`}
                  style={{
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 14,
                    minHeight: pointRowH(b),
                    opacity: e.opacity,
                    transform: `translateY(${dy}px)`,
                  }}
                >
                  <div style={{flex: '0 0 auto', width: TICK, marginTop: Math.max(0, b.font * 0.08)}}>
                    <svg width={TICK} height={TICK} style={{display: 'block', overflow: 'visible'}}>
                      <path
                        d={checkD}
                        fill="none"
                        stroke={tickColor}
                        strokeWidth={4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeDasharray={checkLen}
                        strokeDashoffset={checkLen * (1 - e.draw)}
                      />
                    </svg>
                  </div>
                  <div style={{flex: '1 1 auto', minWidth: 0}}>
                    {b.lines.map((ln, li) => (
                      <div
                        key={li}
                        style={{
                          color: mood.ink,
                          fontFamily: THEME.fonts.body,
                          fontSize: b.font,
                          fontWeight: 600,
                          lineHeight: LINE,
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {ln}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {/* Optional scene heading — kinetic word-by-word reveal (display serif, mood
          ink) over a clean flat accent rule that draws on below it. */}
      {seg.title
        ? (() => {
            const tW = Math.min(
              measure({
                text: seg.title,
                fontSize: THEME.sizes.heading,
                fontFamily: THEME.fonts.display,
                fontWeight: 700,
              }).width,
              width - 240,
            );
            const tDraw = interpolate(frame, [8, 30], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: gentleOut,
            });
            return (
              <div
                style={{
                  position: 'absolute',
                  top: 56,
                  left: 0,
                  right: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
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
                {tW > 0 ? (
                  <div
                    style={{
                      marginTop: 12,
                      width: tW,
                      height: 6,
                      borderRadius: 3,
                      background: accent,
                      transform: `scaleX(${tDraw})`,
                      transformOrigin: 'center',
                    }}
                  />
                ) : null}
              </div>
            );
          })()
        : null}

      {renderPanel('left', leftX, headLLines, leftPts, leftBlocks, panelLE, 0)}
      {renderPanel('right', rightX, headRLines, rightPts, rightBlocks, panelRE, 1)}

      {/* Big VS in the central gutter — display serif, weight 700, focal accent. */}
      <div
        style={{
          position: 'absolute',
          left: cxMid - RAIL_W / 2,
          top: panelY + panelH / 2 - 90,
          width: RAIL_W,
          height: 180,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: vsE.opacity,
          transform: `scale(${vsE.scale})`,
          transformOrigin: 'center',
        }}
      >
        <span
          style={{
            fontFamily: THEME.fonts.display,
            fontSize: 116,
            fontWeight: 700,
            color: accent,
            lineHeight: 1,
            letterSpacing: -1,
          }}
        >
          VS
        </span>
      </div>
    </AbsoluteFill>
  );
};
