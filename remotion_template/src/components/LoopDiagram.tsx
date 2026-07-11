import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {FlowNode, Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// LoopDiagram — a CYCLIC process on a ring, in the FLAT 2D base style.
// =============================================================================
// The channel's most common concept (the agent loop: perceive -> plan -> act ->
// observe -> repeat) can't be drawn by FlowDiagram (single-parent forest, no
// cycles). This renders seg.flow_nodes as nodes on an ELLIPTICAL RING (list
// order = ring order, clockwise from 12 o'clock) with arc arrows between
// consecutive nodes AND the closing arc from the last node back to the first —
// the closing arc is the whole point. A slowly rotating dashed accent circle in
// the hub keeps the cycle visibly "running" after all nodes have revealed.
//
// Conventions match the other archetypes: colors from the ACTIVE MOOD, ordered
// accents via useMoodAccent, kinetic heading + drawn accent rule, node reveal
// at relFrame = round((at_sec - start_sec) * fps), arcs draw on with the node
// they lead INTO (the closing arc draws one beat after the last node). Pure fn
// of frame — deterministic.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const LoopDiagram: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;
  const nodes: FlowNode[] = (seg.flow_nodes ?? []).filter(Boolean);

  if (nodes.length < 3) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Loop'}</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);
  const n = nodes.length;

  // ── Ring geometry ──
  const TITLE_H = seg.title ? 190 : 90;
  const BOTTOM = 90;
  const cx = width / 2;
  const cy = TITLE_H + (height - TITLE_H - BOTTOM) / 2;
  const ry = (height - TITLE_H - BOTTOM) / 2 - 70; // leave room for node boxes
  const rx = Math.min(width * 0.34, ry * 1.55); // wide ellipse suits 16:9
  const angleOf = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n; // 12 o'clock, clockwise
  const posOf = (a: number) => ({x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a)});

  // ── Node boxes (measure labels so the box hugs its text) ──
  const boxes = nodes.map((nd, i) => {
    const maxW = n <= 4 ? 300 : 250;
    const fit = fitLines({
      text: nd.label ?? '',
      maxWidth: maxW - 44,
      maxLines: 2,
      fontFamily: THEME.fonts.display,
      fontWeight: 700,
      maxFontSize: n <= 4 ? 36 : 31,
    });
    const widest = Math.max(
      120,
      ...fit.lines.map((ln) =>
        measure({text: ln, fontSize: fit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width,
      ),
    );
    const withIcon = hasIcon(nd.icon);
    const w = clamp(widest + 48 + (withIcon ? 44 : 0), 150, maxW);
    const h = fit.lines.length > 1 ? 108 : 78;
    return {fit, w, h, withIcon, a: angleOf(i), p: posOf(angleOf(i))};
  });

  // Angular half-width a node occupies on the ring (approx, using mean radius) —
  // the arcs stop short of the boxes by this much + breathing room.
  const rMean = (rx + ry) / 2;
  const halfAngleOf = (i: number) => (Math.hypot(boxes[i].w, boxes[i].h) / 2 + 26) / rMean;

  // ── Arcs (i -> i+1, wrapping; the wrap IS the loop) ──
  const arcs = nodes.map((_, i) => {
    const j = (i + 1) % n;
    const a1 = boxes[i].a + halfAngleOf(i);
    const a2 = boxes[i].a + (2 * Math.PI) / n - halfAngleOf(j);
    // Reveal: an arc draws as its TARGET node arrives; the closing arc (into
    // node 0) draws a beat after the last node.
    const rel =
      j === 0
        ? relFrameOf(nodes[n - 1].at_sec ?? startSec) + 14
        : relFrameOf(nodes[j].at_sec ?? startSec);
    return {a1, a2, rel, colorIdx: i};
  });

  const arcPath = (a1: number, a2: number) => {
    const p1 = posOf(a1);
    const p2 = posOf(a2);
    const large = a2 - a1 > Math.PI ? 1 : 0;
    return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A ${rx} ${ry} 0 ${large} 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  };

  // Arrowhead at angle a, pointing along the (clockwise) tangent.
  const arrowAt = (a: number, color: string, opacity: number) => {
    const p = posOf(a);
    const deg = (Math.atan2(ry * Math.cos(a), -rx * Math.sin(a)) * 180) / Math.PI;
    return (
      <polygon
        points="0,-9 16,0 0,9"
        fill={color}
        opacity={opacity}
        transform={`translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) rotate(${deg.toFixed(1)})`}
      />
    );
  };

  // ── Title rule ──
  const titleW = seg.title
    ? Math.min(measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width, width - 300)
    : 0;
  const ulW = clamp(titleW, 120, width - 300);
  const titleDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  // Hub: rotating dashed accent ring, alive once the first node has revealed.
  const hubRel = relFrameOf(nodes[0].at_sec ?? startSec);
  const hubOn = interpolate(frame, [hubRel, hubRel + 20], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  const hubR = Math.min(rx, ry) * 0.34;
  const hubSpin = frame * 0.55; // slow continuous clockwise spin — the loop "runs"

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

      {/* arcs + arrowheads + hub */}
      <svg width={width} height={height} style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
        {arcs.map((arc, k) => {
          const p = interpolate(frame, [arc.rel, arc.rel + 18], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: gentleOut,
          });
          if (p <= 0) return null;
          const col = accentOf(arc.colorIdx);
          // pathLength=1 normalizes the dash space so draw-on needs no measuring.
          return (
            <g key={k}>
              <path
                d={arcPath(arc.a1, arc.a2)}
                fill="none"
                stroke={col}
                strokeWidth={5}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray={1}
                strokeDashoffset={1 - p}
              />
              {arrowAt(arc.a1 + (arc.a2 - arc.a1) * p, col, p >= 1 ? 1 : 0.9)}
            </g>
          );
        })}
        {/* hub: rotating dashed circle — the cycle keeps running */}
        <g opacity={hubOn} transform={`rotate(${hubSpin.toFixed(1)} ${cx} ${cy})`}>
          <ellipse
            cx={cx}
            cy={cy}
            rx={hubR * 1.25}
            ry={hubR * 0.9}
            fill="none"
            stroke={accent}
            strokeWidth={3.5}
            strokeDasharray="18 14"
            strokeLinecap="round"
            opacity={0.65}
          />
        </g>
      </svg>

      {/* hub icon (drawn loop glyph) */}
      <div
        style={{
          position: 'absolute',
          left: cx,
          top: cy,
          transform: 'translate(-50%, -50%)',
          opacity: hubOn,
        }}
      >
        <Icon name="loop" size={hubR * 0.9} color={mood.ink2} draw={hubOn} seedKey="loophub" />
      </div>

      {/* nodes — actively-narrated node glows, covered nodes dim (signaling) */}
      {nodes.map((nd, i) => {
        const cur = activeIndex(frame, fps, startSec, nodes.map((x) => x.at_sec));
        const sig = signalState(i, cur);
        const rel = relFrameOf(nd.at_sec ?? startSec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.82, 1]) : 0.82) * (sig === 'active' ? 1.04 : 1);
        const opacity =
          (lit ? interpolate(local, [0, 10], [0, 1], {extrapolateRight: 'clamp'}) : 0) *
          signalOpacity(sig);
        const b = boxes[i];
        const col = accentOf(i);
        return (
          <div
            key={nd.id ?? i}
            style={{
              position: 'absolute',
              left: b.p.x - b.w / 2,
              top: b.p.y - b.h / 2,
              width: b.w,
              height: b.h,
              opacity,
              transform: `scale(${scale.toFixed(3)})`,
              transformOrigin: 'center center',
              background: mood.surface,
              border: `3px solid ${col}`,
              borderRadius: 16,
              boxShadow: sig === 'active' ? `0 0 26px ${col}55` : THEME.shadow,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              padding: '0 20px',
            }}
          >
            {b.withIcon ? <Icon name={nd.icon} size={34} color={col} draw={opacity} seedKey={'licon' + i} /> : null}
            <div
              style={{
                color: mood.ink,
                fontFamily: THEME.fonts.display,
                fontWeight: THEME.weights.bold,
                fontSize: b.fit.fontSize,
                lineHeight: 1.1,
                textAlign: 'center',
              }}
            >
              {(b.fit.lines.length ? b.fit.lines : [nd.label]).map((ln, li) => (
                <div key={li}>{ln}</div>
              ))}
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
