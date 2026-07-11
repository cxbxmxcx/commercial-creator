import React from 'react';
import {THEME} from '../theme';

// =============================================================================
// Icon — a small registry of CLEAN, FLAT line icons (NPG line style).
// =============================================================================
// Each icon is described in a 24x24 space as geometric PRIMITIVES (line / circle /
// ellipse / rect / path). For the flat "3D-on-2D" 2D base these render as clean,
// matte stroked line-work in the passed color (no hand-drawn rough). `draw` (0..1)
// reveals with a quick fade + scale. Deterministic; pass color from the active mood.

type Prim =
  | {t: 'line'; a: [number, number]; b: [number, number]}
  | {t: 'circle'; c: [number, number]; r: number}
  | {t: 'ellipse'; c: [number, number]; w: number; h: number}
  | {t: 'rect'; x: number; y: number; w: number; h: number}
  | {t: 'path'; d: string};

// 24x24 space. Centered, ~3px visual margin.
const ICONS: Record<string, Prim[]> = {
  search: [
    {t: 'circle', c: [10, 10], r: 6},
    {t: 'line', a: [14.5, 14.5], b: [20, 20]},
  ],
  code: [
    {t: 'path', d: 'M9 7 L3 12 L9 17'},
    {t: 'path', d: 'M15 7 L21 12 L15 17'},
  ],
  brain: [
    {t: 'ellipse', c: [12, 11], w: 15, h: 13},
    {t: 'line', a: [12, 5], b: [12, 18]},
    {t: 'path', d: 'M12 8 C8 8 8 12 11 12'},
    {t: 'path', d: 'M12 8 C16 8 16 12 13 12'},
  ],
  database: [
    {t: 'ellipse', c: [12, 6], w: 14, h: 5},
    {t: 'line', a: [5, 6], b: [5, 18]},
    {t: 'line', a: [19, 6], b: [19, 18]},
    {t: 'path', d: 'M5 18 C5 20.5 19 20.5 19 18'},
    {t: 'path', d: 'M5 12 C5 14.5 19 14.5 19 12'},
  ],
  gear: [
    {t: 'circle', c: [12, 12], r: 4.5},
    {t: 'line', a: [12, 2], b: [12, 6]},
    {t: 'line', a: [12, 18], b: [12, 22]},
    {t: 'line', a: [2, 12], b: [6, 12]},
    {t: 'line', a: [18, 12], b: [22, 12]},
    {t: 'line', a: [5, 5], b: [8, 8]},
    {t: 'line', a: [16, 16], b: [19, 19]},
    {t: 'line', a: [19, 5], b: [16, 8]},
    {t: 'line', a: [8, 16], b: [5, 19]},
  ],
  agent: [
    {t: 'rect', x: 5, y: 8, w: 14, h: 11},
    {t: 'circle', c: [9.5, 13], r: 1.3},
    {t: 'circle', c: [14.5, 13], r: 1.3},
    {t: 'line', a: [12, 8], b: [12, 4]},
    {t: 'circle', c: [12, 3.5], r: 1.2},
    {t: 'line', a: [9, 17], b: [15, 17]},
  ],
  chat: [
    {t: 'rect', x: 4, y: 5, w: 16, h: 11},
    {t: 'path', d: 'M9 16 L9 20 L13 16'},
  ],
  clock: [
    {t: 'circle', c: [12, 12], r: 8},
    {t: 'line', a: [12, 12], b: [12, 7]},
    {t: 'line', a: [12, 12], b: [16, 13]},
  ],
  bolt: [{t: 'path', d: 'M13 2 L5 13 L11 13 L9 22 L19 10 L13 10 Z'}],
  check: [
    {t: 'circle', c: [12, 12], r: 8.5},
    {t: 'path', d: 'M7.5 12.5 L11 16 L16.5 8.5'},
  ],
  doc: [
    {t: 'rect', x: 6, y: 3, w: 12, h: 18},
    {t: 'line', a: [9, 9], b: [15, 9]},
    {t: 'line', a: [9, 12], b: [15, 12]},
    {t: 'line', a: [9, 15], b: [13, 15]},
  ],
  network: [
    {t: 'circle', c: [6, 6], r: 2.4},
    {t: 'circle', c: [18, 6], r: 2.4},
    {t: 'circle', c: [12, 18], r: 2.4},
    {t: 'line', a: [7.5, 7.5], b: [11, 16]},
    {t: 'line', a: [16.5, 7.5], b: [13, 16]},
    {t: 'line', a: [8, 6], b: [16, 6]},
  ],
  idea: [
    {t: 'circle', c: [12, 9], r: 5.5},
    {t: 'line', a: [9.5, 16], b: [14.5, 16]},
    {t: 'line', a: [10.5, 19], b: [13.5, 19]},
  ],
  eye: [
    {t: 'ellipse', c: [12, 12], w: 18, h: 11},
    {t: 'circle', c: [12, 12], r: 3},
  ],
  arrow: [
    {t: 'line', a: [3, 12], b: [20, 12]},
    {t: 'path', d: 'M14 6 L20 12 L14 18'},
  ],
  target: [
    {t: 'circle', c: [12, 12], r: 8},
    {t: 'circle', c: [12, 12], r: 4},
    {t: 'circle', c: [12, 12], r: 0.8},
  ],
  shield: [{t: 'path', d: 'M12 3 L19 6 L19 12 L12 21 L5 12 L5 6 Z'}],
  star: [{t: 'path', d: 'M12 3 L14.6 9.2 L21 9.7 L16 14 L17.6 20.5 L12 16.8 L6.4 20.5 L8 14 L3 9.7 L9.4 9.2 Z'}],
  cloud: [
    {t: 'ellipse', c: [9, 14], w: 11, h: 9},
    {t: 'ellipse', c: [15, 13], w: 12, h: 10},
    {t: 'line', a: [6, 18], b: [18, 18]},
  ],
  layers: [
    {t: 'path', d: 'M12 4 L21 9 L12 14 L3 9 Z'},
    {t: 'path', d: 'M4 13 L12 17.5 L20 13'},
    {t: 'path', d: 'M4 16.5 L12 21 L20 16.5'},
  ],
  loop: [
    {t: 'path', d: 'M6 9 C7 5 17 5 18 9'},
    {t: 'path', d: 'M18 15 C17 19 7 19 6 15'},
    {t: 'path', d: 'M18 5 L18 9 L14 9'},
    {t: 'path', d: 'M6 19 L6 15 L10 15'},
  ],
  user: [
    {t: 'circle', c: [12, 8], r: 4},
    {t: 'path', d: 'M5 20 C5 14 19 14 19 20'},
  ],
};

export const ICON_NAMES = Object.keys(ICONS);
export const hasIcon = (name?: string | null): boolean => !!name && name in ICONS;

const scalePath = (d: string, s: number): string =>
  d.replace(/-?\d+(\.\d+)?/g, (m) => (parseFloat(m) * s).toFixed(2));

function renderPrim(p: Prim, s: number, i: number): React.ReactNode {
  if (p.t === 'line') return <line key={i} x1={p.a[0] * s} y1={p.a[1] * s} x2={p.b[0] * s} y2={p.b[1] * s} />;
  if (p.t === 'circle') return <circle key={i} cx={p.c[0] * s} cy={p.c[1] * s} r={p.r * s} />;
  if (p.t === 'ellipse') return <ellipse key={i} cx={p.c[0] * s} cy={p.c[1] * s} rx={(p.w / 2) * s} ry={(p.h / 2) * s} />;
  if (p.t === 'rect') return <rect key={i} x={p.x * s} y={p.y * s} width={p.w * s} height={p.h * s} rx={3 * s} />;
  return <path key={i} d={scalePath(p.d, s)} />;
}

// A clean flat line icon. `name` must be in ICON_NAMES (guard with hasIcon).
// Renders its own <svg> sized (size,size); `draw` (0..1) fades + scales it in.
export const Icon: React.FC<{
  name?: string | null;
  size?: number;
  color?: string;
  draw?: number;
  seedKey?: string; // accepted for API compatibility; unused (icons are deterministic)
  strokeWidth?: number;
}> = ({name, size = 40, color = THEME.colors.accent, draw = 1, strokeWidth}) => {
  if (!hasIcon(name)) return null;
  const prims = ICONS[name as string];
  const s = size / 24;
  const sw = strokeWidth ?? Math.max(1.6, size * 0.07);
  const op = Math.max(0, Math.min(1, draw));
  const sc = 0.85 + 0.15 * op;
  return (
    <svg
      width={size}
      height={size}
      style={{overflow: 'visible', display: 'block', opacity: op, transform: `scale(${sc.toFixed(3)})`, transformOrigin: 'center'}}
    >
      <g fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
        {prims.map((p, i) => renderPrim(p, s, i))}
      </g>
    </svg>
  );
};
