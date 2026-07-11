import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {getLength} from '@remotion/paths';
import {Meta, Segment, FlowNode} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// FlowDiagram — mode-routed graph in the FLAT 2D "3D-on-2D" base style.
// =============================================================================
// The LAYOUT math is unchanged (GRAPH = layered DAG for real branches; CHAIN =
// serpentine grid-wrap for linear flows; forward-only orthogonal/serpentine edge
// routing). What changed is the SKIN: nodes are CLEAN flat rounded rects (mood
// surface fill, a 3px accent border, THEME.radius) on the mood substrate; the SAME
// elbow/serpentine edge d-strings render as clean <path> strokes that DRAW ON via
// @remotion/paths getLength + strokeDashoffset, capped with a clean flat arrowhead.
// The title is the display serif (kinetic reveal) with a flat accent RULE; text is
// sized by REAL measurement (@remotion/layout-utils) so it never clips. No rough.js,
// no ambient drift — the 2D base stays CALM so the 3D heroes pop. All colors come
// from the ACTIVE MOOD (useMood). Deterministic (no Math.random / Date.now).

const EDGE_DRAW_FRAMES = 18;
const PAD_X = 26;
const PAD_Y = 22;
const PILL_BAND = 30;
const LINE = 1.18;
const MAX_LINES = 3;
const FONT_CEIL = 40;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Measured fit: largest size (<= FONT_CEIL) wrapping to <= MAX_LINES inside the
// box's inner width, plus the content height that implies (so the box can grow).
function fitNode(label: string, boxW: number, showPill: boolean) {
  const innerW = boxW - 2 * PAD_X;
  const {fontSize, lines} = fitLines({
    text: label,
    maxWidth: Math.max(40, innerW),
    maxLines: MAX_LINES,
    fontFamily: THEME.fonts.body,
    fontWeight: 700,
    maxFontSize: FONT_CEIL,
  });
  const pill = showPill ? PILL_BAND : 0;
  const contentH = Math.ceil(lines.length * fontSize * LINE + 2 * PAD_Y + pill);
  return {font: fontSize, lines, contentH};
}

type Box = {w: number; h: number; font: number; lines: string[]};
type Edge = {d: string; len: number; p: number; tipX: number; tipY: number; ang: number};

export const FlowDiagram: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  // Focal accent for the title rule + edges; structural strokes default to the mood.
  const accent = seg.accent || mood.accent;

  const nodes = [...(seg.flow_nodes ?? [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(String(b.id)),
  );
  const relFrameOf = (n: FlowNode) =>
    Math.round(((n.at_sec ?? seg.start_sec) - (seg.start_sec ?? 0)) * fps);

  if (!nodes.length) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Flow'}</div>
      </AbsoluteFill>
    );
  }

  const n = nodes.length;
  const byId = new Map(nodes.map((nd) => [nd.id, nd]));
  const idToIndex: Record<string, number> = {};
  nodes.forEach((nd, i) => (idToIndex[nd.id] = i));
  const validParent = (nd: FlowNode): string | null =>
    nd.from && nd.from !== nd.id && byId.has(nd.from) ? nd.from : null;
  const childCount = new Map<string, number>();
  for (const nd of nodes) {
    const p = validParent(nd);
    if (p) childCount.set(p, (childCount.get(p) ?? 0) + 1);
  }
  const hasBranch = [...childCount.values()].some((c) => c >= 2);

  const TITLE_H = seg.title ? 180 : 56;
  const PAD_AREA_X = 120;
  const PAD_B = 80;
  const aX0 = PAD_AREA_X;
  const aY0 = TITLE_H;
  const aW = width - 2 * PAD_AREA_X;
  const aH = height - TITLE_H - PAD_B;
  const cyMid = aY0 + aH / 2;

  const center = new Map<string, {cx: number; cy: number}>();
  const box = new Map<string, Box>();
  const stage = new Map<string, number>();
  const showPill = n > 1;
  const edges: Edge[] = [];
  const mode: 'chain' | 'graph' = hasBranch ? 'graph' : 'chain';

  const edgeP = (nd: FlowNode) =>
    interpolate(frame, [relFrameOf(nd), relFrameOf(nd) + EDGE_DRAW_FRAMES], [0, 1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: gentleOut,
    });
  const pushEdge = (d: string, p: number, tipX: number, tipY: number, ang: number) =>
    edges.push({d, len: 0, p, tipX, tipY, ang});

  if (mode === 'chain') {
    const cols = n <= 3 ? n : n <= 4 ? 2 : n <= 8 ? 3 : n <= 12 ? 4 : Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const Hgap = 78;
    const Vgap = 60;
    const cellW = (aW - (cols - 1) * Hgap) / cols;
    const cellH = (aH - (rows - 1) * Vgap) / rows;
    const cardW = clamp(cellW, 260, 440);
    const cardHcap = Math.min(cellH, 230);

    const placed = nodes.map((nd, k) => {
      const r = Math.floor(k / cols);
      const ci = k % cols;
      const col = r % 2 === 0 ? ci : cols - 1 - ci;
      const f = fitNode(nd.label, cardW, showPill);
      const h = clamp(f.contentH, 118, Math.max(cardHcap, f.contentH));
      return {nd, k, r, col, h, font: f.font, lines: f.lines};
    });
    const rowH: number[] = [];
    for (let r = 0; r < rows; r++) rowH[r] = Math.max(...placed.filter((p) => p.r === r).map((p) => p.h));
    const blockH = rowH.reduce((a, b) => a + b, 0) + (rows - 1) * Vgap;
    const rowTop: number[] = [];
    rowTop[0] = aY0 + Math.max(0, (aH - blockH) / 2);
    for (let r = 1; r < rows; r++) rowTop[r] = rowTop[r - 1] + rowH[r - 1] + Vgap;
    for (const p of placed) {
      const cx = aX0 + p.col * (cellW + Hgap) + cellW / 2;
      const cy = rowTop[p.r] + rowH[p.r] / 2;
      center.set(p.nd.id, {cx, cy});
      box.set(p.nd.id, {w: cardW, h: rowH[p.r], font: p.font, lines: p.lines});
      stage.set(p.nd.id, p.k + 1);
    }

    nodes.forEach((nd, k) => {
      const pid = validParent(nd);
      if (!pid) return;
      const a = center.get(pid)!;
      const b = center.get(nd.id)!;
      const ab = box.get(pid)!;
      const bb = box.get(nd.id)!;
      const p = edgeP(nd);
      if (idToIndex[pid] === k - 1) {
        if (Math.abs(a.cy - b.cy) < 1) {
          const lr = b.cx > a.cx;
          const x1 = a.cx + (lr ? ab.w / 2 : -ab.w / 2);
          const x2 = b.cx + (lr ? -bb.w / 2 : bb.w / 2);
          pushEdge(`M ${x1} ${a.cy} L ${x2} ${b.cy}`, p, x2, b.cy, lr ? 0 : Math.PI);
        } else {
          const R = 18;
          const sy = a.cy + ab.h / 2;
          const ty = b.cy - bb.h / 2;
          if (Math.abs(a.cx - b.cx) < 1) {
            pushEdge(
              `M ${a.cx} ${sy} V ${ty - R} Q ${a.cx} ${ty} ${a.cx + R} ${ty} L ${b.cx} ${ty}`,
              p, b.cx, ty, Math.PI / 2,
            );
          } else {
            const my = (sy + ty) / 2;
            const dx = b.cx > a.cx ? R : -R;
            pushEdge(
              `M ${a.cx} ${sy} V ${my - R} Q ${a.cx} ${my} ${a.cx + dx} ${my} L ${b.cx - dx} ${my} Q ${b.cx} ${my} ${b.cx} ${my + R} V ${ty}`,
              p, b.cx, ty, Math.PI / 2,
            );
          }
        }
      } else {
        const dx = 0.4 * Math.abs(b.cx - a.cx) || 60;
        const dir = b.cx >= a.cx ? 0 : Math.PI;
        pushEdge(`M ${a.cx} ${a.cy} C ${a.cx + dx} ${a.cy} ${b.cx - dx} ${b.cy} ${b.cx} ${b.cy}`, p, b.cx, b.cy, dir);
      }
    });
  } else {
    const layer = new Map<string, number>();
    for (const nd of nodes) {
      const p = validParent(nd);
      layer.set(nd.id, p ? 1 + (layer.get(p) ?? -1) : 0);
    }
    const numLayers = Math.max(...layer.values()) + 1;
    const columns: FlowNode[][] = Array.from({length: numLayers}, () => []);
    for (const nd of nodes) columns[layer.get(nd.id)!].push(nd);

    const rowIndex = new Map<string, number>();
    const bary = (nd: FlowNode) => {
      const p = validParent(nd);
      return p ? rowIndex.get(p) ?? 0 : nd.order ?? 0;
    };
    for (let L = 0; L < numLayers; L++) {
      columns[L].sort((a, b) =>
        L === 0
          ? (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(String(b.id))
          : bary(a) - bary(b) || (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(String(b.id)),
      );
      columns[L].forEach((nd, k) => rowIndex.set(nd.id, k));
    }

    const Hgap = 120;
    const rowGap = 48;
    const NODE_W = clamp((aW - (numLayers - 1) * Hgap) / Math.max(1, numLayers), 240, 360);
    const fitN = new Map<string, {font: number; lines: string[]; h: number}>();
    for (const nd of nodes) {
      const f = fitNode(nd.label, NODE_W, showPill);
      fitN.set(nd.id, {font: f.font, lines: f.lines, h: clamp(f.contentH, 92, 230)});
    }
    const colTotalH = columns.map((c) => c.reduce((s, nd) => s + fitN.get(nd.id)!.h, 0) + (c.length - 1) * rowGap);
    const tallest = Math.max(...colTotalH);
    const sFit = tallest > aH ? Math.max(0.8, aH / tallest) : 1;
    const colX = (L: number) =>
      numLayers === 1 ? width / 2 : aX0 + (NODE_W * sFit) / 2 + (aW - NODE_W * sFit) * (L / (numLayers - 1));

    for (let L = 0; L < numLayers; L++) {
      const heights = columns[L].map((nd) => fitN.get(nd.id)!.h * sFit);
      const total = heights.reduce((a, b) => a + b, 0) + (columns[L].length - 1) * rowGap * sFit;
      let y = cyMid - total / 2;
      columns[L].forEach((nd, k) => {
        const h = heights[k];
        const cy = y + h / 2;
        y += h + rowGap * sFit;
        const fn = fitN.get(nd.id)!;
        center.set(nd.id, {cx: colX(L), cy});
        box.set(nd.id, {w: NODE_W * sFit, h, font: Math.round(fn.font * Math.max(sFit, 0.8)), lines: fn.lines});
        stage.set(nd.id, layer.get(nd.id)! + 1);
      });
    }

    nodes.forEach((nd) => {
      const pid = validParent(nd);
      if (!pid) return;
      const a = center.get(pid)!;
      const b = center.get(nd.id)!;
      const ab = box.get(pid)!;
      const bb = box.get(nd.id)!;
      const sx = a.cx + ab.w / 2;
      const sy = a.cy;
      const tx = b.cx - bb.w / 2;
      const ty = b.cy;
      const colSize = columns[layer.get(nd.id)!].length;
      const rank = rowIndex.get(nd.id)!;
      const mx = sx + (tx - sx) * (0.35 + 0.3 * (rank / Math.max(1, colSize - 1)));
      const R = Math.min(16, Math.abs(ty - sy) / 2 || 16, (tx - sx) / 4);
      const dir = ty >= sy ? 1 : -1;
      const d =
        Math.abs(ty - sy) < 1
          ? `M ${sx} ${sy} L ${tx} ${ty}`
          : `M ${sx} ${sy} H ${mx - R} Q ${mx} ${sy} ${mx} ${sy + dir * R} V ${ty - dir * R} Q ${mx} ${ty} ${mx + R} ${ty} H ${tx}`;
      pushEdge(d, edgeP(nd), tx, ty, 0);
    });
  }

  // Title accent-rule geometry (measured to the heading span).
  const titleW = seg.title
    ? Math.min(
        measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width,
        width - 240,
      )
    : 0;
  const titleDraw = interpolate(frame, [8, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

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
          {/* clean flat accent rule — draws on via scaleX */}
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

      {/* Edges — clean flat <path> strokes drawing on + a clean flat arrowhead. */}
      <svg width={width} height={height} style={{position: 'absolute', inset: 0}}>
        {edges.map((e, i) => {
          const len = getLength(e.d);
          // Arrowhead drawn once the stroke is mostly complete.
          const headDraw = Math.max(0, Math.min(1, (e.p - 0.7) / 0.3));
          const hl = 22;
          const a1 = e.ang + Math.PI - 0.45;
          const a2 = e.ang + Math.PI + 0.45;
          const headD = `M ${e.tipX + Math.cos(a1) * hl} ${e.tipY + Math.sin(a1) * hl} L ${e.tipX} ${e.tipY} L ${e.tipX + Math.cos(a2) * hl} ${e.tipY + Math.sin(a2) * hl}`;
          const headLen = getLength(headD);
          return (
            <g key={i} opacity={e.p > 0 ? 0.95 : 0}>
              <path
                d={e.d}
                fill="none"
                stroke={accent}
                strokeWidth={5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={len}
                strokeDashoffset={len * (1 - e.p)}
              />
              {headDraw > 0 ? (
                <path
                  d={headD}
                  fill="none"
                  stroke={accent}
                  strokeWidth={5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={headLen}
                  strokeDashoffset={headLen * (1 - headDraw)}
                />
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* Nodes — clean flat rounded rects with measured text. */}
      {nodes.map((nd, i) => {
        const c = center.get(nd.id)!;
        const b = box.get(nd.id)!;
        const _cur = activeIndex(frame, fps, seg.start_sec ?? 0, nodes.map((x) => x.at_sec));
        const _sig = signalState(i, _cur);
        const rel = relFrameOf(nd);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.86, 1]) : 0.9) * (_sig === 'active' ? 1.04 : 1);
        const opacity = lit ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}) * signalOpacity(_sig) : 0.18;
        const draw = lit ? interpolate(local, [2, 20], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut}) : 0;
        const col = accentOf(i);
        const pillLabel = mode === 'graph' ? 'stage' : 'step';
        return (
          <div
            key={nd.id}
            style={{
              position: 'absolute',
              left: c.cx - b.w / 2,
              top: c.cy - b.h / 2,
              width: b.w,
              height: b.h,
              transform: `scale(${scale})`,
              opacity,
            }}
          >
            {/* clean flat card — mood surface fill, 3px accent border, THEME radius */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: mood.surface,
                border: `3px solid ${col}`,
                borderRadius: THEME.radius,
              }}
            />
            {/* step/stage label — small mood muted */}
            {showPill ? (
              <div
                style={{
                  position: 'absolute',
                  top: 8,
                  left: 16,
                  fontFamily: THEME.fonts.body,
                  fontSize: 20,
                  fontWeight: THEME.weights.medium,
                  letterSpacing: 0.5,
                  textTransform: 'uppercase',
                  color: mood.muted,
                  opacity: draw,
                }}
              >
                {pillLabel} {stage.get(nd.id)}
              </div>
            ) : null}
            {/* measured label */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: 'center',
                textAlign: 'center',
                padding: `${PAD_Y}px ${PAD_X}px`,
                marginTop: showPill ? PILL_BAND / 2 : 0,
              }}
            >
              {hasIcon(nd.icon) ? (
                <div style={{marginBottom: 6}}>
                  <Icon name={nd.icon} size={Math.min(b.font * 1.0, 34)} color={col} draw={draw} seedKey={'fic' + nd.id} />
                </div>
              ) : null}
              {b.lines.map((ln, li) => (
                <div
                  key={li}
                  style={{
                    color: mood.ink,
                    fontFamily: THEME.fonts.body,
                    fontSize: b.font,
                    fontWeight: 700,
                    lineHeight: LINE,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    opacity: lit ? interpolate(local, [6, 16], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}) : 0,
                  }}
                >
                  {ln}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
