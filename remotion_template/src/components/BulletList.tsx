import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {getLength} from '@remotion/paths';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalScale, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// BulletList — a HEADING + points, in the FLAT 2D "3D-on-2D" base style.
// =============================================================================
// L1 line-work: flat, matte, sparse. The heading is the display serif (kinetic
// word-by-word reveal) with a CLEAN flat accent rule; each point gets a clean
// line-work marker (a stroked check that draws on, or its icon) in the mood's
// ordered accent, with the text in the body serif. All colors come from the
// ACTIVE MOOD (useMood) so the same component reads correctly on warm paper or a
// dark navy ground. No hand-drawn rough, no ambient drift — the 2D base stays calm
// so the 3D heroes pop. Text is REAL-measured so it never clips.
//
// REVEAL CONTRACT (unchanged): bullet i mounts at
//   relFrame = round((bullet.at_sec - (seg.start_sec ?? 0)) * fps).

const LINE = 1.22;
const MARKER_BOX = 40;
const MARKER_GAP = 28;
const ROW_GAP = 36;
const MAX_BULLET_LINES = 3;
const BULLET_FONT_CEIL = 52;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const BulletList: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;

  const title = (seg.title ?? '').trim();
  const bullets = (seg.bullets ?? []).filter((b) => (b?.text ?? '').trim().length > 0);

  if (!title && !bullets.length) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.body}}>
        <div style={{color: mood.muted, fontSize: 48, fontWeight: THEME.weights.bold}}>Key Points</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);

  const SIDE_PAD = 170;
  const COL_W = clamp(width - 2 * SIDE_PAD, 880, 1520);
  const TEXT_W = COL_W - MARKER_BOX - MARKER_GAP;

  // ── HEADING (display serif, measured for the rule span) ──
  const headFit = title
    ? fitLines({text: title, maxWidth: COL_W, maxLines: 2, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: THEME.sizes.title})
    : {fontSize: 0, lines: [] as string[]};
  const widestHeadLine = headFit.lines.reduce(
    (m, l) => Math.max(m, measure({text: l, fontSize: headFit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width),
    0,
  );
  const ulW = clamp(widestHeadLine, 120, COL_W);
  const ulDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  // ── BULLETS (body serif), one shared measured size ──
  const longest = bullets.reduce((a, b) => (b.text.length > a.length ? b.text : a), '');
  const bulletFont = (longest
    ? fitLines({text: longest, maxWidth: TEXT_W, maxLines: MAX_BULLET_LINES, fontFamily: THEME.fonts.body, fontWeight: 400, maxFontSize: BULLET_FONT_CEIL})
    : {fontSize: 48}).fontSize;

  const M = MARKER_BOX;
  // A clean checkmark path inside the M-box (flat line-work, draws on).
  const checkD = `M ${M * 0.14} ${M * 0.52} L ${M * 0.40} ${M * 0.78} L ${M * 0.90} ${M * 0.18}`;
  const checkLen = getLength(checkD);

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body, justifyContent: 'center', padding: `120px ${SIDE_PAD}px`}}>
      <div style={{width: COL_W}}>
        {/* HEADING — kinetic display reveal + clean flat accent rule */}
        {title ? (
          <div style={{marginBottom: 54}}>
            <KineticText
              lines={headFit.lines}
              fontSize={headFit.fontSize}
              fontFamily={THEME.fonts.display}
              color={mood.ink}
              fontWeight={700}
              startFrame={4}
              stagger={2.5}
              align="left"
              letterSpacing={-0.5}
              lineHeight={1.05}
            />
            <div
              style={{
                marginTop: 16,
                width: ulW,
                height: 6,
                borderRadius: 3,
                background: accent,
                transform: `scaleX(${ulDraw})`,
                transformOrigin: 'left center',
              }}
            />
          </div>
        ) : null}

        {/* BULLETS — the actively-narrated row is emphasized, covered rows dim
            (signaling principle; see lib/signaling.ts) */}
        <div style={{display: 'flex', flexDirection: 'column', gap: ROW_GAP}}>
          {bullets.map((b, i) => {
            const cur = activeIndex(frame, fps, startSec, bullets.map((x) => x.at_sec));
            const sig = signalState(i, cur);
            const local = frame - relFrameOf(b.at_sec ?? startSec);
            const lit = local >= 0;
            const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
            const dx = lit ? interpolate(s, [0, 1], [-44, 0]) : -44;
            const opacity =
              (lit ? interpolate(local, [0, 12], [0, 1], {extrapolateRight: 'clamp'}) : 0) *
              signalOpacity(sig);
            const mDraw = lit
              ? interpolate(local, [3, 20], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut})
              : 0;
            const col = accentOf(i);
            const lines =
              fitLines({text: b.text, maxWidth: TEXT_W, maxLines: MAX_BULLET_LINES, fontFamily: THEME.fonts.body, fontWeight: 400, maxFontSize: bulletFont}).lines || [b.text];
            const markerTop = Math.max(0, (bulletFont * LINE - M) / 2);

            return (
              <div key={i} style={{transform: `translateX(${dx}px) scale(${signalScale(sig)})`, transformOrigin: 'left center', opacity, display: 'flex', alignItems: 'flex-start', gap: MARKER_GAP}}>
                {/* clean line-work marker (icon if present, else a drawing-on check) */}
                <div style={{flex: '0 0 auto', width: M, marginTop: markerTop}}>
                  {hasIcon(b.icon) ? (
                    <Icon name={b.icon} size={M} color={col} draw={mDraw} seedKey={'bic' + i} />
                  ) : (
                    <svg width={M} height={M} style={{display: 'block', overflow: 'visible'}}>
                      <path
                        d={checkD}
                        fill="none"
                        stroke={col}
                        strokeWidth={5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeDasharray={checkLen}
                        strokeDashoffset={checkLen * (1 - mDraw)}
                      />
                    </svg>
                  )}
                </div>

                {/* point text — body serif; past rows soften to ink2 */}
                <div style={{color: sig === 'past' ? mood.ink2 : mood.ink, fontFamily: THEME.fonts.body, fontSize: bulletFont, fontWeight: 400, lineHeight: LINE, width: TEXT_W}}>
                  {lines.map((ln, li) => (
                    <div key={li} style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
                      {ln}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
