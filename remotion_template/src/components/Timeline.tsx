import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {getLength} from '@remotion/paths';
import {Meta, Segment, TimelineItem} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// Timeline — ordered milestones along a clean SPINE, in the FLAT 2D base style.
// =============================================================================
// L1 line-work: flat, matte, sparse. A single CLEAN SVG spine (a thin <line> in
// mood.line) DRAWS ON segment-by-segment (getLength + strokeDashoffset) as the
// chronology unfolds. At each milestone a clean filled <circle> in accentOf(i)
// lands; the date is the display serif in mood.ink, the label the body serif (700)
// in mood.ink, and the sublabel in mood.muted, on a sparse flat surface panel.
// All colors come from the ACTIVE MOOD (useMood) so the same component reads on
// warm paper or a dark navy ground. No hand-drawn rough, no ambient drift — the
// 2D base stays calm so the 3D heroes pop. Text is REAL-measured so it never clips.
//
// LAYOUT: a HORIZONTAL spine with alternating above/below labels reads cleanest
// for 3-6 items at 1920x1080; for 1-2 (too sparse to alternate) or 7+ (too dense
// horizontally) we fall to a VERTICAL spine with labels to the right.
//
// REVEAL CONTRACT (unchanged): a milestone lights at
//   relFrame = round((at_sec - seg.start_sec) * fps)
// and the spine SEGMENT leading INTO it draws on then. The root AbsoluteFill is
// transparent so the mood Substrate shows through. Deterministic: pure function of
// useCurrentFrame()/useVideoConfig() (no Math.random / Date.now).

const SPINE_DRAW_FRAMES = 18; // per-segment spine draw-on (matches FlowDiagram edges)
const PAD_X = 22;
const PAD_Y = 16;
const LINE = 1.18;
const DOT = 16; // marker circle radius

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type Placed = {
  it: TimelineItem;
  i: number;
  cx: number; // marker position (x on horizontal spine, y on vertical)
  cy: number;
  side: 1 | -1; // horizontal: +1 below / -1 above. vertical: always +1 (right)
  date: string;
  dateFont: number;
  labelFont: number;
  labelLines: string[];
  subFont: number;
  subLines: string[];
  panelW: number;
  panelH: number;
};

export const Timeline: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  // Hooks FIRST (no Rules-of-Hooks violation), THEN any conditional return.
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  // Cohesion: the focal rule draws its accent from the active MOOD; seg.accent
  // still wins when explicitly set.
  const accent = seg.accent || mood.accent;

  const items = [...(seg.timeline_items ?? [])];
  const relFrameOf = (at?: number) =>
    Math.round(((at ?? seg.start_sec ?? 0) - (seg.start_sec ?? 0)) * fps);

  if (!items.length) {
    return (
      <AbsoluteFill
        style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}
      >
        <div style={{color: mood.muted, fontSize: 56, fontWeight: 700}}>
          {seg.title ?? 'Timeline'}
        </div>
      </AbsoluteFill>
    );
  }

  const n = items.length;

  // Title band + a clean flat accent RULE measured to the title.
  const TITLE_H = seg.title ? 150 : 40;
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

  // Horizontal spine reads best for 3-6 milestones (room to alternate). Sparse
  // (1-2) or dense (7+) chronologies fall to a vertical spine with right-labels.
  const horizontal = n >= 3 && n <= 6;

  // ── HORIZONTAL spine geometry ──
  const SIDE_PAD = 150;
  const spineY = TITLE_H + (height - TITLE_H) / 2;
  const spineX0 = SIDE_PAD;
  const spineX1 = width - SIDE_PAD;
  const spineLen = spineX1 - spineX0;
  const insetH = n > 1 ? spineLen / (n + 1) : 0;
  const markXH = (i: number) =>
    n === 1
      ? (spineX0 + spineX1) / 2
      : spineX0 + insetH + (i / (n - 1)) * (spineLen - 2 * insetH);

  // ── VERTICAL spine geometry ──
  const VTOP = TITLE_H + 40;
  const VBOT = height - 80;
  const spineX = clamp(width * 0.18, 200, 360); // left gutter for the spine
  const spineVLen = VBOT - VTOP;
  const insetV = n > 1 ? spineVLen / (n + 1) : 0;
  const markYV = (i: number) =>
    n === 1 ? (VTOP + VBOT) / 2 : VTOP + insetV + (i / (n - 1)) * (spineVLen - 2 * insetV);

  // Per-milestone text budget.
  const gapH = n > 1 ? markXH(1) - markXH(0) : spineLen;
  // Alternating cards sit 2 markers apart, so a horizontal panel may spread ~1.7x
  // the inter-marker gap into the empty opposite slot beside it without colliding.
  const panelWH = clamp(gapH * 1.7, 280, 560);
  const panelWV = clamp(width - spineX - 200, 520, width - spineX - 160);
  const panelW = horizontal ? panelWH : panelWV;
  const innerW = panelW - 2 * PAD_X;

  // Vertical room a horizontal panel may occupy (spine -> canvas edge).
  const maxPanelH = horizontal
    ? Math.max(150, (height - TITLE_H) / 2 - 64)
    : Math.max(120, insetV * 0.92 || 220);

  const placed: Placed[] = items.map((it, i) => {
    const date = String(it.date ?? '').trim();
    // DATE — display serif, measured.
    const dateFit = date
      ? fitLines({
          text: date,
          maxWidth: innerW,
          maxLines: 1,
          fontFamily: THEME.fonts.display,
          fontWeight: 700,
          maxFontSize: 40,
        })
      : {fontSize: 0, lines: [] as string[]};
    // LABEL — body serif (700), measured to <=2 lines.
    const labFit = fitLines({
      text: it.label ?? '',
      maxWidth: innerW,
      maxLines: 2,
      fontFamily: THEME.fonts.body,
      fontWeight: 700,
      maxFontSize: 38,
    });
    // SUBLABEL — muted ink, measured to <=2 lines.
    const subText = String(it.sublabel ?? '').trim();
    const subFit = subText
      ? fitLines({
          text: subText,
          maxWidth: innerW,
          maxLines: 2,
          fontFamily: THEME.fonts.body,
          fontWeight: 400,
          maxFontSize: 26,
        })
      : {fontSize: 0, lines: [] as string[]};

    const dateH = dateFit.lines.length ? dateFit.fontSize * 1.1 + 8 : 0;
    const labH = labFit.lines.length * labFit.fontSize * LINE;
    const subH = subFit.lines.length ? subFit.lines.length * subFit.fontSize * LINE + 8 : 0;
    const contentH = dateH + labH + subH + 2 * PAD_Y;
    const panelH = clamp(Math.ceil(contentH), 110, maxPanelH);

    // Horizontal: alternate above/below so adjacent panels never collide.
    // Vertical: a single column to the right of the spine.
    const side: 1 | -1 = horizontal ? (i % 2 === 0 ? -1 : 1) : 1;

    return {
      it,
      i,
      cx: horizontal ? markXH(i) : spineX,
      cy: horizontal ? spineY : markYV(i),
      side,
      date,
      dateFont: dateFit.fontSize,
      labelFont: labFit.fontSize,
      labelLines: labFit.lines,
      subFont: subFit.fontSize,
      subLines: subFit.lines,
      panelW,
      panelH,
    };
  });

  // ── Spine SEGMENTS: a faint flat base spine + clean accent overlays that draw
  // on as each milestone reveals. Segment i draws on with milestone i; the leading
  // stub draws on with milestone 0, the trailing stub with the last milestone.
  type SpineSeg = {d: string; p: number};
  const segP = (i: number) =>
    interpolate(
      frame,
      [relFrameOf(items[i]?.at_sec), relFrameOf(items[i]?.at_sec) + SPINE_DRAW_FRAMES],
      [0, 1],
      {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut},
    );

  const segs: SpineSeg[] = [];
  if (horizontal) {
    const seg0 = (x1: number, x2: number, p: number) =>
      segs.push({d: `M ${x1} ${spineY} L ${x2} ${spineY}`, p});
    seg0(spineX0, placed[0].cx, segP(0));
    for (let i = 1; i < n; i++) seg0(placed[i - 1].cx, placed[i].cx, segP(i));
    seg0(placed[n - 1].cx, spineX1, segP(n - 1));
  } else {
    const seg0 = (y1: number, y2: number, p: number) =>
      segs.push({d: `M ${spineX} ${y1} L ${spineX} ${y2}`, p});
    seg0(VTOP, placed[0].cy, segP(0));
    for (let i = 1; i < n; i++) seg0(placed[i - 1].cy, placed[i].cy, segP(i));
    seg0(placed[n - 1].cy, VBOT, segP(n - 1));
  }

  // Full flat base spine path (clean <line>, fully drawn, in mood.line at low
  // opacity) so the chronology axis reads even before the accent overlay arrives.
  const baseSpineD = horizontal
    ? `M ${spineX0} ${spineY} L ${spineX1} ${spineY}`
    : `M ${spineX} ${VTOP} L ${spineX} ${VBOT}`;

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {/* Title — kinetic display reveal with a clean flat accent rule below. */}
      {seg.title ? (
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
          <div
            style={{
              marginTop: 10,
              width: titleW,
              height: 6,
              borderRadius: 3,
              background: accent,
              transform: `scaleX(${titleDraw})`,
              transformOrigin: 'center',
            }}
          />
        </div>
      ) : null}

      {/* The clean spine: faint flat base + accent segments drawing on. */}
      <svg width={width} height={height} style={{position: 'absolute', inset: 0}}>
        <path
          d={baseSpineD}
          fill="none"
          stroke={mood.line}
          strokeWidth={4}
          strokeLinecap="round"
          opacity={0.32}
        />
        {segs.map((s, i) => (
          <SpineStroke key={i} d={s.d} accent={mood.line} draw={s.p} />
        ))}
      </svg>

      {/* Markers + labels. */}
      {placed.map((p, _sigIdx) => {
        const _cur = activeIndex(frame, fps, seg.start_sec ?? 0, placed.map((x) => x.it.at_sec));
        const _sig = signalState(_sigIdx, _cur);
        const rel = relFrameOf(p.it.at_sec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.82, 1]) : 0.7) * (_sig === 'active' ? 1.04 : 1);
        const opacity = (lit
          ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'})
          : 0) * signalOpacity(_sig);
        const markerDraw = lit
          ? interpolate(local, [2, 18], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: gentleOut,
            })
          : 0;
        const col = accentOf(p.i);

        // Connector stem from the spine toward the label panel.
        const STEM = 30;
        let panelLeft: number;
        let panelTop: number;
        let stemSvg: React.ReactNode;
        if (horizontal) {
          const stemTop = p.side === -1 ? p.cy - STEM : p.cy + DOT;
          const stemH = STEM - DOT;
          panelLeft = p.cx - p.panelW / 2;
          panelTop = p.side === 1 ? p.cy + STEM + 6 : p.cy - STEM - 6 - p.panelH;
          stemSvg = (
            <div
              style={{
                position: 'absolute',
                left: p.cx - 1.5,
                top: stemTop,
                width: 3,
                height: Math.max(0, stemH),
                background: lit ? col : mood.border,
                opacity: lit ? opacity : 0,
              }}
            />
          );
        } else {
          panelLeft = p.cx + DOT + STEM;
          panelTop = p.cy - p.panelH / 2;
          stemSvg = (
            <div
              style={{
                position: 'absolute',
                left: p.cx + DOT,
                top: p.cy - 1.5,
                width: STEM,
                height: 3,
                background: lit ? col : mood.border,
                opacity: lit ? opacity : 0,
              }}
            />
          );
        }

        // Clean marker: a filled <circle> in this milestone's accent inside an open
        // ring that draws on, both in the mood-ordered accent. Own padded svg.
        const MPAD = 18;
        const ms = DOT * 2;
        const ringR = DOT + 5;
        const ringC = 2 * Math.PI * ringR;

        return (
          <React.Fragment key={p.i}>
            {stemSvg}

            {/* Marker dot + ring, anchored on the spine. */}
            <div
              style={{
                position: 'absolute',
                left: p.cx - DOT - MPAD,
                top: p.cy - DOT - MPAD,
                width: ms + MPAD * 2,
                height: ms + MPAD * 2,
                transform: `scale(${scale})`,
                opacity: lit ? 1 : 0.35,
              }}
            >
              <svg width={ms + MPAD * 2} height={ms + MPAD * 2} style={{overflow: 'visible'}}>
                {/* open ring — clean stroke that draws on */}
                <circle
                  cx={MPAD + DOT}
                  cy={MPAD + DOT}
                  r={ringR}
                  fill="none"
                  stroke={col}
                  strokeWidth={3.5}
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringC * (1 - markerDraw)}
                  transform={`rotate(-90 ${MPAD + DOT} ${MPAD + DOT})`}
                />
                {/* filled milestone dot */}
                <circle
                  cx={MPAD + DOT}
                  cy={MPAD + DOT}
                  r={DOT * 0.62}
                  fill={col}
                  opacity={markerDraw}
                />
              </svg>
            </div>

            {/* Label panel: sparse flat surface + date / label / sublabel. */}
            <div
              style={{
                position: 'absolute',
                left: panelLeft,
                top: panelTop,
                width: p.panelW,
                minHeight: p.panelH,
                transform: `scale(${scale})`,
                transformOrigin: horizontal
                  ? p.side === 1
                    ? 'top center'
                    : 'bottom center'
                  : 'center left',
                opacity,
                boxSizing: 'border-box',
                borderRadius: THEME.radius,
                background: mood.surface,
                border: `1px solid ${mood.border}`,
                padding: `${PAD_Y}px ${PAD_X}px`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: horizontal ? 'center' : 'flex-start',
                textAlign: horizontal ? 'center' : 'left',
              }}
            >
              {/* DATE — display serif, mood ink. */}
              {p.date ? (
                <div
                  style={{
                    color: mood.ink,
                    fontFamily: THEME.fonts.display,
                    fontSize: p.dateFont,
                    fontWeight: 700,
                    lineHeight: 1.05,
                    letterSpacing: -0.5,
                    marginBottom: 6,
                  }}
                >
                  {p.date}
                </div>
              ) : null}

              {/* LABEL — body serif 700, mood ink. */}
              {p.labelLines.map((ln, li) => (
                <div
                  key={li}
                  style={{
                    color: mood.ink,
                    fontFamily: THEME.fonts.body,
                    fontSize: p.labelFont,
                    fontWeight: 700,
                    lineHeight: LINE,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {ln}
                </div>
              ))}

              {/* SUBLABEL — muted ink. */}
              {p.subLines.length ? (
                <div style={{marginTop: 6}}>
                  {p.subLines.map((ln, li) => (
                    <div
                      key={li}
                      style={{
                        color: mood.muted,
                        fontFamily: THEME.fonts.body,
                        fontSize: p.subFont,
                        fontWeight: 400,
                        lineHeight: LINE,
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {ln}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};

// One clean spine SEGMENT that draws on. A flat straight stroke whose length is
// measured via getLength so strokeDashoffset reveals it left-to-right / top-down.
const SpineStroke: React.FC<{d: string; accent: string; draw: number}> = ({d, accent, draw}) => {
  const len = getLength(d);
  return (
    <path
      d={d}
      fill="none"
      stroke={accent}
      strokeWidth={5}
      strokeLinecap="round"
      strokeDasharray={len}
      strokeDashoffset={len * (1 - draw)}
      opacity={draw > 0 ? 1 : 0}
    />
  );
};
