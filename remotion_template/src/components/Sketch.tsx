import React from 'react';
import {getLength} from '@remotion/paths';
import {
  RoughPathInfo,
  roughRect,
  roughLine,
  roughUnderline,
  roughCircleAround,
  roughPath,
} from '../lib/rough';
import {rgba} from '../theme';

// =============================================================================
// Sketch — render rough.js geometry with a hand-drawn DRAW-ON animation.
// =============================================================================
// rough.js gives us SVG path strings; these components paint them and animate a
// "drawing in" reveal: stroke paths grow along their length (strokeDashoffset),
// fill paths fade in. `draw` (0..1) is the reveal progress — pass an eased value.
// Everything is deterministic (the rough seed is fixed by the caller).

const isFill = (p: RoughPathInfo) => !!p.fill && p.fill !== 'none' && p.fill !== 'transparent';

// Core renderer: a set of RoughPathInfo painted into the current <svg>. Strokes
// draw on along their length; fills fade in. Use inside an <svg> (it returns <g>).
export const Sketch: React.FC<{
  paths: RoughPathInfo[];
  draw: number; // 0..1
  stroke?: string; // override stroke color (else each path's own)
  strokeWidth?: number; // override width
  fillOpacity?: number; // cap for fill paths
}> = ({paths, draw, stroke, strokeWidth, fillOpacity = 1}) => {
  const d = Math.max(0, Math.min(1, draw));
  return (
    <g>
      {paths.map((p, i) => {
        if (isFill(p)) {
          return (
            <path
              key={i}
              d={p.d}
              fill={p.fill}
              stroke="none"
              opacity={d * fillOpacity}
            />
          );
        }
        let len = 0;
        try {
          len = getLength(p.d);
        } catch {
          len = 0;
        }
        const sw = strokeWidth ?? p.strokeWidth ?? 3;
        return (
          <path
            key={i}
            d={p.d}
            fill="none"
            stroke={stroke ?? p.stroke}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={len || undefined}
            strokeDashoffset={len ? len * (1 - d) : 0}
            opacity={d > 0 ? 1 : 0}
          />
        );
      })}
    </g>
  );
};

// A hand-drawn card: a soft solid SURFACE (for legibility on the organic ground)
// with a rough outline drawn on top, plus an optional rough hachure tint. Renders
// its OWN <svg> sized to (w,h) at absolute (x,y) — drop it anywhere.
export const RoughBox: React.FC<{
  x: number;
  y: number;
  w: number;
  h: number;
  seed: number;
  accent: string;
  draw: number;
  surface?: string; // solid fill behind the outline (paper); default none
  surfaceOpacity?: number;
  fill?: string; // rough hachure tint over the surface (optional)
  fillStyle?: string; // 'hachure' | 'solid' | 'zigzag' | 'cross-hatch'
  radius?: number;
  strokeWidth?: number;
  roughness?: number;
}> = ({
  x,
  y,
  w,
  h,
  seed,
  accent,
  draw,
  surface,
  surfaceOpacity = 0.96,
  fill,
  fillStyle = 'hachure',
  radius = 18,
  strokeWidth = 3,
  roughness = 1.1,
}) => {
  const PAD = 14; // svg padding so the rough wobble isn't clipped at the edges
  const outline = roughRect(PAD, PAD, w, h, seed, {stroke: accent, strokeWidth, roughness, fill: undefined}, radius);
  const hachure =
    fill != null
      ? roughRect(PAD, PAD, w, h, seed + 7, {
          stroke: 'none',
          fill,
          fillStyle,
          fillWeight: 2,
          hachureGap: 9,
          roughness,
        }, radius)
      : [];
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  return (
    <svg
      width={w + PAD * 2}
      height={h + PAD * 2}
      style={{position: 'absolute', left: x - PAD, top: y - PAD, overflow: 'visible'}}
    >
      {surface ? (
        <rect
          x={PAD}
          y={PAD}
          width={w}
          height={h}
          rx={r}
          ry={r}
          fill={surface}
          opacity={surfaceOpacity * Math.min(1, draw * 1.4)}
        />
      ) : null}
      {hachure.length ? <Sketch paths={hachure} draw={draw} fillOpacity={0.5} /> : null}
      <Sketch paths={outline} draw={draw} />
    </svg>
  );
};

// A wavy hand underline under a run of text. (x,y) is the left/baseline anchor.
export const HandUnderline: React.FC<{
  x: number;
  y: number;
  w: number;
  seed: number;
  color: string;
  draw: number;
  strokeWidth?: number;
}> = ({x, y, w, seed, color, draw, strokeWidth = 5}) => {
  const PAD = 10;
  const paths = roughUnderline(PAD, PAD, w, seed, {stroke: color, strokeWidth});
  return (
    <svg
      width={w + PAD * 2}
      height={PAD * 2 + 14}
      style={{position: 'absolute', left: x - PAD, top: y - PAD, overflow: 'visible'}}
    >
      <Sketch paths={paths} draw={draw} />
    </svg>
  );
};

// A translucent marker SWIPE behind text, wiping in left->right with `reveal`.
export const MarkerHighlight: React.FC<{
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  seed: number;
  reveal: number; // 0..1
  opacity?: number;
}> = ({x, y, w, h, color, seed, reveal, opacity = 0.32}) => {
  const PAD = 8;
  // A slightly irregular solid marker block.
  const paths = roughRect(PAD, PAD, w, h, seed, {
    stroke: 'none',
    fill: color,
    fillStyle: 'solid',
    roughness: 1.4,
  }, 6);
  const clip = Math.max(0, Math.min(1, reveal));
  return (
    <div
      style={{
        position: 'absolute',
        left: x - PAD,
        top: y - PAD,
        width: (w + PAD * 2) * clip,
        height: h + PAD * 2,
        overflow: 'hidden',
        mixBlendMode: 'multiply',
        opacity,
      }}
    >
      <svg width={w + PAD * 2} height={h + PAD * 2} style={{overflow: 'visible'}}>
        <Sketch paths={paths} draw={1} fillOpacity={1} />
      </svg>
    </div>
  );
};

// A hand-drawn arrow from (x1,y1) to (x2,y2): rough shaft + a two-stroke head.
export const HandArrow: React.FC<{
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  seed: number;
  color: string;
  draw: number;
  strokeWidth?: number;
  headLen?: number;
}> = ({x1, y1, x2, y2, seed, color, draw, strokeWidth = 4, headLen = 26}) => {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const a1 = ang + Math.PI - 0.5;
  const a2 = ang + Math.PI + 0.5;
  const hx1 = x2 + Math.cos(a1) * headLen;
  const hy1 = y2 + Math.sin(a1) * headLen;
  const hx2 = x2 + Math.cos(a2) * headLen;
  const hy2 = y2 + Math.sin(a2) * headLen;
  const shaft = roughLine(x1, y1, x2, y2, seed, {stroke: color, strokeWidth});
  const head = roughPath(`M ${hx1} ${hy1} L ${x2} ${y2} L ${hx2} ${hy2}`, seed + 3, {
    stroke: color,
    strokeWidth,
  });
  // Head appears once the shaft is mostly drawn.
  const headDraw = Math.max(0, Math.min(1, (draw - 0.75) / 0.25));
  return (
    <>
      <Sketch paths={shaft} draw={draw} />
      <Sketch paths={head} draw={headDraw} />
    </>
  );
};

// A hand-drawn "circle around it" emphasis (open ellipse). cx,cy = center.
export const HandCircle: React.FC<{
  cx: number;
  cy: number;
  w: number;
  h: number;
  seed: number;
  color: string;
  draw: number;
  strokeWidth?: number;
}> = ({cx, cy, w, h, seed, color, draw, strokeWidth = 4}) => {
  const paths = roughCircleAround(cx, cy, w, h, seed, {stroke: color, strokeWidth});
  return <Sketch paths={paths} draw={draw} />;
};

// Small helper re-export so components can tint without re-importing theme rgba.
export {rgba};
