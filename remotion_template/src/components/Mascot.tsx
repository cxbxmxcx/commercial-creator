import React from 'react';
import {interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {useMood} from '../MoodContext';

// =============================================================================
// Mascot — the channel's round AGENT with a headset and a smile.
// =============================================================================
// The series' recurring character (July-2026 continuity research: one
// ultra-simple mascot, spec FROZEN like an API, reused forever — the CGP Grey
// stick figure / Kurzgesagt bird move). It is "an agent" in both senses: an AI
// agent, and a friendly support agent wearing a headset.
//
// FROZEN IDENTITY (do not redesign; version changes as rare explicit events):
//   * perfectly round coral body  #E8603C with a soft upper-left highlight
//   * two round ink eyes + a smile — friendly, never zany
//   * silver-gray headset: band over the top, two ear cups, right-side mic boom
// The identity does NOT change with mood; mood only tints the ground shadow.
//
// A MASCOT MUST HAVE A JOB (an idle mascot is a seductive detail that hurts
// retention): it greets on title cards, gestures via `pointAt`, and reacts via
// `expression`. Keep it off screens where it has nothing to do.
//
// Props:
//   size        — height in px (width == size).
//   expression  — 'happy' | 'neutral' | 'curious' | 'alarmed' | 'satisfied'
//   gaze        — -1..1 horizontal pupil shift (look toward the thing it presents)
//   pointAt     — optional angle in degrees (0 = right, -90 = up): shows the
//                 gesture arm pointing that way.
//   entrance    — spring-in on mount (default true)
//   animated    — tiny presenting bob (default true; it is PRESENTING, not idle)
//
// Matches the AI-side mascot reference sheet (channel_assets/mascot_sheet.png):
// "a round glossy coral agent mascot with a friendly smile, wearing a silver
// headset with a mic boom". Keep the two in sync — same creature, two renderers.

export const MASCOT_BODY = '#E8603C';
export const MASCOT_BODY_DARK = '#C64A2B';
export const MASCOT_INK = '#28221D';
export const MASCOT_SILVER = '#C9CDD4';
export const MASCOT_SILVER_DARK = '#8F959E';

export type MascotExpression = 'happy' | 'neutral' | 'curious' | 'alarmed' | 'satisfied';

export const Mascot: React.FC<{
  size?: number;
  expression?: MascotExpression;
  gaze?: number;
  pointAt?: number | null;
  entrance?: boolean;
  animated?: boolean;
}> = ({size = 160, expression = 'happy', gaze = 0, pointAt = null, entrance = true, animated = true}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const mood = useMood();

  const s = entrance ? spring({frame, fps, config: {damping: 14, mass: 0.7, stiffness: 140}}) : 1;
  const enter = interpolate(s, [0, 1], [0.6, 1]);
  const opacity = entrance ? interpolate(frame, [0, 8], [0, 1], {extrapolateRight: 'clamp'}) : 1;
  // presenting bob: small, slow, deterministic
  const bob = animated ? Math.sin((frame / fps) * 2.1) * (size * 0.012) : 0;

  const V = 100; // viewBox units
  const cx = 50, cy = 54, R = 34;
  const g = Math.max(-1, Math.min(1, gaze)) * 4;

  // ── eyes per expression ──
  const eyeY = expression === 'curious' ? 44 : 46;
  const eyeR = expression === 'alarmed' ? 6.5 : expression === 'curious' ? 6 : 5;
  const squint = expression === 'satisfied';

  // ── smile per expression ──
  const smile = {
    happy: 'M 38 62 Q 50 74 62 62',
    satisfied: 'M 36 61 Q 50 78 64 61',
    neutral: 'M 41 64 Q 50 69 59 64',
    curious: 'M 44 64 Q 50 69 56 64',
    alarmed: '',
  }[expression];

  // gesture arm endpoint
  const armLen = 30;
  const rad = ((pointAt ?? 0) * Math.PI) / 180;
  const ax = cx + Math.cos(rad) * (R + armLen * 0.4);
  const ay = cy + Math.sin(rad) * (R + armLen * 0.4);
  const hx = cx + Math.cos(rad) * (R + armLen);
  const hy = cy + Math.sin(rad) * (R + armLen);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${V} ${V}`}
      style={{
        opacity,
        transform: `translateY(${bob.toFixed(2)}px) scale(${enter.toFixed(3)})`,
        transformOrigin: '50% 80%',
        overflow: 'visible',
      }}
    >
      <defs>
        <radialGradient id="mascotBody" cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#F5825F" />
          <stop offset="55%" stopColor={MASCOT_BODY} />
          <stop offset="100%" stopColor={MASCOT_BODY_DARK} />
        </radialGradient>
      </defs>

      {/* ground contact shadow (the one mood-aware element) */}
      <ellipse cx={cx} cy={92} rx={R * 0.8} ry={4.5}
               fill="#000" opacity={mood.dark ? 0.4 : 0.22} />

      {/* gesture arm (only when it has a job to point at) */}
      {pointAt != null ? (
        <g stroke={MASCOT_BODY_DARK} strokeWidth={5.5} strokeLinecap="round">
          <line x1={ax} y1={ay} x2={hx} y2={hy} />
          <circle cx={hx} cy={hy} r={4.6} fill={MASCOT_BODY} stroke="none" />
        </g>
      ) : null}

      {/* body */}
      <circle cx={cx} cy={cy} r={R} fill="url(#mascotBody)" />
      {/* glossy highlight */}
      <ellipse cx={cx - 12} cy={cy - 16} rx={10} ry={6.5}
               fill="#FFFFFF" opacity={0.35} transform={`rotate(-24 ${cx - 12} ${cy - 16})`} />

      {/* eyes */}
      {squint ? (
        <g stroke={MASCOT_INK} strokeWidth={4} strokeLinecap="round" fill="none">
          <path d={`M ${38 + g} ${eyeY + 2} q 4 -6 8 0`} />
          <path d={`M ${54 + g} ${eyeY + 2} q 4 -6 8 0`} />
        </g>
      ) : (
        <g fill={MASCOT_INK}>
          <circle cx={42 + g} cy={eyeY} r={eyeR} />
          <circle cx={58 + g} cy={eyeY} r={eyeR} />
          {/* eye glints */}
          <circle cx={43.6 + g} cy={eyeY - 1.6} r={1.5} fill="#FFF" />
          <circle cx={59.6 + g} cy={eyeY - 1.6} r={1.5} fill="#FFF" />
        </g>
      )}
      {/* curious brows */}
      {expression === 'curious' ? (
        <g stroke={MASCOT_INK} strokeWidth={3} strokeLinecap="round" fill="none">
          <path d={`M ${37 + g} 34 q 5 -4 10 -1`} />
          <path d={`M ${53 + g} 33 q 5 -3 10 1`} />
        </g>
      ) : null}

      {/* mouth */}
      {expression === 'alarmed' ? (
        <ellipse cx={50 + g * 0.5} cy={66} rx={5} ry={6.5} fill={MASCOT_INK} />
      ) : (
        <path d={smile} fill="none" stroke={MASCOT_INK} strokeWidth={4.2} strokeLinecap="round" />
      )}

      {/* headset: band + ear cups + mic boom (frozen silver) */}
      <path d={`M ${cx - R + 3} ${cy - 6} A ${R + 4} ${R + 4} 0 0 1 ${cx + R - 3} ${cy - 6}`}
            fill="none" stroke={MASCOT_SILVER} strokeWidth={6} strokeLinecap="round" />
      <rect x={cx - R - 6} y={cy - 12} width={10} height={20} rx={5}
            fill={MASCOT_SILVER} stroke={MASCOT_SILVER_DARK} strokeWidth={1.4} />
      <rect x={cx + R - 4} y={cy - 12} width={10} height={20} rx={5}
            fill={MASCOT_SILVER} stroke={MASCOT_SILVER_DARK} strokeWidth={1.4} />
      {/* mic boom from the right cup toward the mouth */}
      <path d={`M ${cx + R + 1} ${cy + 6} Q ${cx + R - 4} ${cy + 22} ${cx + 12} ${cy + 18}`}
            fill="none" stroke={MASCOT_SILVER_DARK} strokeWidth={3.4} strokeLinecap="round" />
      <circle cx={cx + 11} cy={cy + 18} r={4.2} fill={MASCOT_SILVER}
              stroke={MASCOT_SILVER_DARK} strokeWidth={1.4} />
    </svg>
  );
};
