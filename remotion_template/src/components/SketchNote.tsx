import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {getLength} from '@remotion/paths';
import {Meta, Segment, NoteItem} from '../types';
import {THEME} from '../theme';
import {fitLines, measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {activeIndex, signalOpacity, signalState} from '../lib/signaling';
import {Icon, hasIcon} from './Icon';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// SketchNote — a FLAT clean NOTE BOARD, in the FLAT 2D "3D-on-2D" base style.
// =============================================================================
// A display-serif heading (kinetic word-by-word reveal) over a loose grid of
// jotted notes. Each note is a CLEAN line-work item: a small marker — a filled
// dot, a stroked tick that draws on, a clean lead-in arrow, or a flat bordered
// chip (kind=box) — in the mood's ordered accent, with the note text in the body
// serif. All colors come from the ACTIVE MOOD (useMood) so the same board reads
// on warm paper or a dark navy ground. No Caveat hand font, no hand-drawn rough,
// no ambient drift — the 2D base stays calm so the 3D heroes pop. Text is
// REAL-measured so it never clips.
//
// REVEAL CONTRACT (unchanged): note i mounts at
//   relFrame = round((note.at_sec - (seg.start_sec ?? 0)) * fps).

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const KINDS = ['note', 'star', 'box', 'arrow'] as const;

export const SketchNote: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  const accent = seg.accent || mood.accent;

  const notes: NoteItem[] = (seg.notes ?? []).filter(Boolean);

  if (!notes.length) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.body}}>
        <div style={{color: mood.muted, fontSize: 48, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Notes'}</div>
      </AbsoluteFill>
    );
  }

  const startSec = seg.start_sec ?? 0;
  const relFrameOf = (atSec: number) => Math.round((atSec - startSec) * fps);
  const n = notes.length;

  const TITLE_H = seg.title ? 196 : 90;
  const BOTTOM = 70;
  const MARGIN = 130;
  const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const availH = height - TITLE_H - BOTTOM;
  const cellW = (width - 2 * MARGIN) / cols;
  const cellH = availH / rows;
  const DECO = 52;

  // ── HEADING (display serif, kinetic) + a clean flat accent rule ──
  const title = (seg.title ?? '').trim();
  const headFit = title
    ? fitLines({text: title, maxWidth: width - 300, maxLines: 2, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: THEME.sizes.title})
    : {fontSize: 0, lines: [] as string[]};
  const widestHeadLine = headFit.lines.reduce(
    (m, l) => Math.max(m, measure({text: l, fontSize: headFit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width),
    0,
  );
  const ulW = clamp(widestHeadLine, 120, width - 300);
  const headDraw = interpolate(frame, [10, 30], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  // A clean checkmark path inside the DECO-box (flat line-work, draws on).
  const checkD = `M ${DECO * 0.14} ${DECO * 0.52} L ${DECO * 0.40} ${DECO * 0.78} L ${DECO * 0.90} ${DECO * 0.18}`;
  const checkLen = getLength(checkD);
  // A clean lead-in arrow path inside the DECO-box (shaft + head, draws on).
  const arrowD = `M 4 ${DECO / 2} L ${DECO - 6} ${DECO / 2} M ${DECO - 16} ${DECO / 2 - 8} L ${DECO - 6} ${DECO / 2} L ${DECO - 16} ${DECO / 2 + 8}`;
  const arrowLen = getLength(arrowD);

  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {title ? (
        <div style={{position: 'absolute', top: 56, left: 0, right: 0, textAlign: 'center'}}>
          <div style={{display: 'inline-block'}}>
            <KineticText
              lines={headFit.lines}
              fontSize={headFit.fontSize}
              fontFamily={THEME.fonts.display}
              color={mood.ink}
              fontWeight={700}
              startFrame={4}
              stagger={2.5}
              align="center"
              letterSpacing={-0.5}
              lineHeight={1.05}
            />
            <div
              style={{
                margin: '14px auto 0',
                width: ulW,
                height: 6,
                borderRadius: 3,
                background: accent,
                transform: `scaleX(${headDraw})`,
                transformOrigin: 'center',
              }}
            />
          </div>
        </div>
      ) : null}

      {notes.map((note, i) => {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const x0 = MARGIN + c * cellW;
        const y0 = TITLE_H + r * cellH;
        const kind = note.kind && note.kind !== null ? note.kind : KINDS[i % KINDS.length];
        const col = accentOf(i);
        const _cur = activeIndex(frame, fps, startSec, notes.map((x) => x.at_sec));
        const _sig = signalState(i, _cur);
        const rel = relFrameOf(note.at_sec ?? startSec);
        const local = frame - rel;
        const lit = local >= 0;
        const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
        const scale = (lit ? interpolate(s, [0, 1], [0.9, 1]) : 0.9) * (_sig === 'active' ? 1.03 : 1);
        const opacity = (lit ? interpolate(local, [0, 12], [0, 1], {extrapolateRight: 'clamp'}) : 0) * signalOpacity(_sig);
        const draw = lit
          ? interpolate(local, [3, 22], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut})
          : 0;

        const PAD = 26;
        const boxed = kind === 'box';
        // The chip (box) carries its own bordered fill; other kinds show a marker.
        const decoW = hasIcon(note.icon) || !boxed ? DECO + 18 : 0;
        const innerW = cellW - 2 * PAD - decoW;
        const textFit = fitLines({text: note.text ?? '', maxWidth: Math.max(80, innerW), maxLines: 4, fontFamily: THEME.fonts.body, fontWeight: 400, maxFontSize: 44});
        const textH = (textFit.lines.length || 1) * textFit.fontSize * 1.18;
        const contentH = clamp(textH + 2 * PAD, 84, cellH - 28);
        const boxW = cellW - 36;

        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: x0,
              top: y0 + (cellH - contentH) / 2,
              width: cellW,
              height: contentH,
              opacity,
              transform: `scale(${scale})`,
              transformOrigin: 'center',
            }}
          >
            {/* kind=box -> a flat bordered chip (clean rounded rect, mood surface) */}
            {boxed ? (
              <div
                style={{
                  position: 'absolute',
                  left: 18,
                  top: 0,
                  width: boxW,
                  height: contentH,
                  background: mood.surface,
                  border: `2px solid ${col}`,
                  borderRadius: THEME.radius,
                  opacity: draw,
                }}
              />
            ) : null}

            <div style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', gap: 16, padding: `0 ${PAD}px`}}>
              {/* clean line-work marker (icon if present, else a per-kind flat marker) */}
              {hasIcon(note.icon) ? (
                <div style={{flex: '0 0 auto'}}>
                  <Icon name={note.icon} size={DECO} color={col} draw={draw} seedKey={'nicon' + i} />
                </div>
              ) : kind === 'arrow' ? (
                <svg width={DECO + 14} height={DECO} style={{flex: '0 0 auto', overflow: 'visible'}}>
                  <path
                    d={arrowD}
                    fill="none"
                    stroke={col}
                    strokeWidth={4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={arrowLen}
                    strokeDashoffset={arrowLen * (1 - draw)}
                  />
                </svg>
              ) : kind === 'star' ? (
                // A clean stroked tick (matte, draws on) — the flat stand-in for the jot.
                <svg width={DECO} height={DECO} style={{flex: '0 0 auto', overflow: 'visible'}}>
                  <path
                    d={checkD}
                    fill="none"
                    stroke={col}
                    strokeWidth={5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={checkLen}
                    strokeDashoffset={checkLen * (1 - draw)}
                  />
                </svg>
              ) : boxed ? null : (
                // kind=note -> a clean filled dot.
                <svg width={DECO} height={DECO} style={{flex: '0 0 auto', overflow: 'visible'}}>
                  <circle cx={DECO / 2} cy={DECO / 2} r={Math.max(4, (DECO / 2) * 0.34 * draw)} fill={col} />
                </svg>
              )}

              {/* note text — body serif, mood ink, measured */}
              <div style={{color: mood.ink, fontFamily: THEME.fonts.body, fontSize: textFit.fontSize, fontWeight: 400, lineHeight: 1.18}}>
                {(textFit.lines.length ? textFit.lines : [note.text]).map((ln, li) => (
                  <div key={li} style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
                    {ln}
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
