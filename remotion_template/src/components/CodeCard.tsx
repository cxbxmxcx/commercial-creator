import React from 'react';
import {AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Segment, CodeLine} from '../types';
import {THEME} from '../theme';
import {measure} from '../lib/text';
import {SPRING_RISE, gentleOut} from '../lib/motion';
import {KineticText} from './KineticText';
import {useMood} from '../MoodContext';

// =============================================================================
// CodeCard — a CLEAN FLAT code WINDOW in the "3D-on-2D" 2D base style.
// =============================================================================
// FLAT-2D RESTYLE: no rough.js, no IDE chrome, no ambient drift. Code lives inside
// a flat rounded rect (borderRadius: THEME.radius) filled with mood.surface and
// outlined with a single mood.border hairline — a matte, sparse code window pinned
// to the mood substrate (which shows through the transparent root). A small
// filename tab in THEME.fonts.mono / mood.muted sits above the frame (the Caveat
// hand font is gone). A flat accent RULE under the tab draws on (scaleX). Code is
// set in THEME.fonts.mono in mood.ink, with subtle mood.muted line numbers;
// comments go mood.muted, and ONE restrained accent (mood.accent) colors keywords
// + strings (NO rainbow). Lines reveal one-by-one at their per-line at_sec with a
// quick fade + small slide. All colors come from the ACTIVE MOOD (useMood) so the
// window reads correctly on warm paper or a dark navy ground.
//
// TEXT NEVER CLIPS — font size is chosen by REAL measurement: measure() of the
// widest line in THEME.fonts.mono gives its true pixel width, and we scale the font
// so it fits the panel's code column (height budget checked too). A pathologically
// long line still soft-wraps (overflowWrap:'anywhere') so it always fully renders.
//
// REVEAL TIMING CONTRACT (unchanged): line i reveals at
//   relFrame = round((line.at_sec - seg.start_sec) * fps)
// or, absent per-line timing, evenly across the first ~75% of the moment.
// Deterministic: a pure function of useCurrentFrame()/useVideoConfig().

const FONT_CEIL = 40; // largest code font we'll use
const FLOOR = 16; // smallest before we let a long line soft-wrap
const LINE_H = 1.5; // line-height multiplier
const REVEAL_FRAMES = 14; // per-line fade-in span
const PANEL_MARGIN = 120; // page padding around the window
const PAD_X = 40; // window inner horizontal padding (code area)
const PAD_Y = 34; // window inner vertical padding (code area)
const GUTTER_GAP = 26; // gap between line-number gutter and code
const TAB_GAP = 14; // gap between the filename tab and the frame top

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// hex (#rgb / #rrggbb) -> rgba() string (local; numbers echo the accent softly).
const withAlpha = (hex: string, a: number): string => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

// Token kinds. Restrained palette: keywords + strings share the ONE accent, numbers
// echo it softly, comments go muted, everything else is plain ink. No rainbow.
type TokKind = 'kw' | 'str' | 'com' | 'num' | 'fn' | 'punct' | 'plain';

// A small, language-agnostic keyword set covering the languages this channel shows
// most (python / js-ts / shell). Deterministic; no language detection needed.
const KEYWORDS = new Set([
  // py
  'def','class','return','import','from','as','if','elif','else','for','while','in',
  'not','and','or','is','None','True','False','try','except','finally','with','lambda',
  'yield','await','async','pass','raise','global','nonlocal','del','assert',
  // js/ts
  'const','let','var','function','export','default','new','typeof','instanceof',
  'extends','implements','interface','type','enum','public','private','readonly',
  'this','super','void','null','undefined','case','switch','break','continue','do',
  'of','throw','catch','finally','static','get','set',
  // shell / common
  'echo','cd','ls','sudo','apt','pip','npm','npx','git','curl','docker','run','build',
]);

// ── Deterministic single-line tokenizer (regex, NO dependency) ──
// Order matters: comments + strings first, then numbers, identifiers (keyword vs
// function-call vs plain), then punctuation. A trailing `#`/`//` comment is found
// OUTSIDE of strings via a tiny scanner so a `#` inside a string isn't mistaken.
type Tok = {t: string; k: TokKind};

function splitComment(line: string): {code: string; comment: string} {
  let inS: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inS) {
      if (c === '\\') {
        i++; // skip escaped char
        continue;
      }
      if (c === inS) inS = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inS = c;
      continue;
    }
    if (c === '#') return {code: line.slice(0, i), comment: line.slice(i)};
    if (c === '/' && line[i + 1] === '/') return {code: line.slice(0, i), comment: line.slice(i)};
  }
  return {code: line, comment: ''};
}

function tokenizeCode(code: string): Tok[] {
  const out: Tok[] = [];
  const re = /("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b\d[\d_.eExXa-fA-F]*\b)|([A-Za-z_$][\w$]*)|(\s+)|(.)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    if (m[1] !== undefined) out.push({t: m[1], k: 'str'});
    else if (m[2] !== undefined) out.push({t: m[2], k: 'num'});
    else if (m[3] !== undefined) {
      const word = m[3];
      const after = code[re.lastIndex];
      if (KEYWORDS.has(word)) out.push({t: word, k: 'kw'});
      else if (after === '(') out.push({t: word, k: 'fn'});
      else out.push({t: word, k: 'plain'});
    } else if (m[4] !== undefined) out.push({t: m[4], k: 'plain'});
    else out.push({t: m[5], k: 'punct'});
    if (m[0] === '') re.lastIndex++; // guard against zero-width match loops
  }
  return out;
}

function tokenizeLine(line: string): Tok[] {
  const {code, comment} = splitComment(line);
  const toks = tokenizeCode(code);
  if (comment) toks.push({t: comment, k: 'com'});
  return toks;
}

export const CodeCard: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  // Hooks FIRST, then any conditional return (Rules of Hooks).
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const mood = useMood();
  // Focal accent: seg.accent still wins when set explicitly, else the mood's accent.
  const accent = seg.accent || mood.accent;

  const cd = seg.code_data;
  const rawContent = (cd?.content ?? '').replace(/\r\n?/g, '\n');
  // Drop a single leading/trailing blank line (common in fenced payloads) but keep
  // interior blanks so structure is preserved.
  const allLines = rawContent.split('\n');
  while (allLines.length > 1 && allLines[0].trim() === '') allLines.shift();
  while (allLines.length > 1 && allLines[allLines.length - 1].trim() === '') allLines.pop();
  const lines = allLines;

  // Token color: keywords + strings carry the ONE accent; numbers a softer accent;
  // comments muted; functions secondary ink; everything else ink. Restraint by design.
  const colorFor = (k: TokKind): string => {
    switch (k) {
      case 'kw':
        return accent;
      case 'str':
        return accent;
      case 'num':
        return withAlpha(accent, 0.8);
      case 'fn':
        return mood.ink2;
      case 'com':
        return mood.muted;
      default:
        return mood.ink;
    }
  };

  // ── Empty / degenerate input: graceful fallback (never crash). ──
  if (!lines.length || (lines.length === 1 && lines[0].trim() === '')) {
    return (
      <AbsoluteFill
        style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}
      >
        <div style={{color: mood.muted, fontSize: 48, fontWeight: THEME.weights.bold}}>
          {cd?.title ?? seg.title ?? 'Code'}
        </div>
      </AbsoluteFill>
    );
  }

  // Filename-tab text: explicit code title, or a sensible default per language.
  const lang = (cd?.language ?? '').toLowerCase();
  const isTerminal = ['bash', 'sh', 'shell', 'zsh', 'console', 'terminal'].includes(lang);
  const tabText = (cd?.title ?? '').trim() || (isTerminal ? 'terminal' : lang ? lang : 'code');

  // ── Layout (deterministic). seg.title sits above the window as a page heading. ──
  const hasHeading = !!(seg.title && seg.title.trim());
  const HEAD_H = hasHeading ? 116 : 0;
  const TAB_H = 44; // clean filename tab band above the frame (mono, small)

  const panelX = PANEL_MARGIN;
  const panelTop = PANEL_MARGIN + HEAD_H; // top of the TAB
  const panelW = width - 2 * PANEL_MARGIN;
  // The flat FRAME starts under the tab and fills the rest of the safe area.
  const frameX = panelX;
  const frameY = panelTop + TAB_H + TAB_GAP;
  const frameW = panelW;
  const frameH = height - PANEL_MARGIN - frameY;

  // Gutter sized to the widest line number.
  const gutterChars = String(lines.length).length;

  // Inner code area (inside the flat frame).
  const innerW = frameW - 2 * PAD_X;
  const innerH = frameH - 2 * PAD_Y;

  // ── Pick a font size by REAL measurement (no char-advance estimator). ──
  // Find the genuinely widest line in pixels at a probe size, then scale so it fits
  // the code column; also respect the height budget. measure() lays the string out
  // in the true mono face, so the rendered text is always within budget — no clip.
  const PROBE = 100; // probe size for a single linear measurement, then scale
  const widestLine = lines.reduce((a, b) => (b.length > a.length ? b : a), lines[0]);
  const probeW =
    measure({
      text: widestLine.replace(/\t/g, '    ') || ' ',
      fontSize: PROBE,
      fontFamily: THEME.fonts.mono,
      fontWeight: 400,
    }).width || PROBE * 0.6;
  const digitW =
    measure({
      text: '0'.repeat(Math.max(1, gutterChars)),
      fontSize: PROBE,
      fontFamily: THEME.fonts.mono,
      fontWeight: 400,
    }).width || PROBE * 0.6 * gutterChars;

  // Largest font whose (gutter + gap + widest code line) fits innerW.
  const widthFont =
    probeW + digitW > 0
      ? (innerW - GUTTER_GAP) / ((probeW + digitW) / PROBE)
      : FONT_CEIL;
  // Largest font whose stacked lines fit innerH.
  const heightFont = innerH / Math.max(1, lines.length * LINE_H);
  const font = clamp(Math.floor(Math.min(widthFont, heightFont, FONT_CEIL)), FLOOR, FONT_CEIL);

  const gutterW = (digitW / PROBE) * font;
  const lineHeightPx = font * LINE_H;

  // Filename-tab metrics (mono small) — sizes the accent rule under it.
  const tabFont = THEME.sizes.caption;
  const tabW = clamp(
    measure({text: tabText, fontSize: tabFont, fontFamily: THEME.fonts.mono, fontWeight: 400}).width,
    60,
    frameW,
  );

  // ── Per-line reveal frames (CONTRACT UNCHANGED). ──
  const segStart = seg.start_sec ?? 0;
  const segDur = Math.max(0.5, (seg.end_sec ?? segStart + lines.length) - segStart);
  const codeLines: CodeLine[] = cd?.lines ?? [];
  const relFrameOf = (i: number): number => {
    const explicit = codeLines[i]?.at_sec;
    if (explicit != null) return Math.round((explicit - segStart) * fps);
    // Reveal across the FIRST ~75% of the moment, leaving the listing settled for
    // the back quarter (so a mid/late still shows everything).
    const t = lines.length > 1 ? i / (lines.length - 1) : 0;
    return Math.round(t * 0.75 * segDur * fps);
  };

  // Frame DRAW-ON: the flat surface + hairline border fade in at the moment start.
  const frameDraw = interpolate(frame, [0, 18], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: gentleOut,
  });
  const tabOpacity = interpolate(frame, [4, 18], [0, 1], {extrapolateRight: 'clamp'});
  // The accent rule under the tab draws on (scaleX, left-anchored).
  const ruleDraw = interpolate(frame, [10, 30], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: gentleOut,
  });

  // ── Render (transparent root so the mood Substrate shows through) ──
  return (
    <AbsoluteFill style={{fontFamily: THEME.fonts.body}}>
      {/* Page heading (display serif) — kinetic word-by-word reveal */}
      {hasHeading ? (
        <div
          style={{
            position: 'absolute',
            top: 52,
            left: PANEL_MARGIN,
            right: PANEL_MARGIN,
          }}
        >
          <KineticText
            lines={[seg.title!]}
            fontSize={THEME.sizes.heading}
            fontFamily={THEME.fonts.display}
            color={mood.ink}
            fontWeight={THEME.weights.bold}
            startFrame={4}
            stagger={3}
            align="left"
            letterSpacing={-0.5}
          />
        </div>
      ) : null}

      {/* The flat code WINDOW: tab + accent rule + flat frame + code (no drift). */}
      <div
        style={{
          position: 'absolute',
          left: frameX,
          top: panelTop,
          width: frameW,
          height: TAB_H + TAB_GAP + frameH,
        }}
      >
        {/* Filename tab — clean mono, muted (no hand font) */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 6,
            opacity: tabOpacity,
          }}
        >
          <span
            style={{
              fontFamily: THEME.fonts.mono,
              fontSize: tabFont,
              color: mood.muted,
              letterSpacing: 0.5,
              lineHeight: 1,
            }}
          >
            {tabText}
          </span>
          {/* flat accent rule under the tab (draws on) */}
          <div
            style={{
              marginTop: 10,
              width: tabW,
              height: 4,
              borderRadius: 2,
              background: accent,
              transform: `scaleX(${ruleDraw})`,
              transformOrigin: 'left center',
            }}
          />
        </div>

        {/* Flat rounded-rect frame: mood.surface fill + mood.border hairline */}
        <div
          style={{
            position: 'absolute',
            top: TAB_H + TAB_GAP,
            left: 0,
            width: frameW,
            height: frameH,
            borderRadius: THEME.radius,
            background: mood.surface,
            border: `1px solid ${mood.border}`,
            opacity: frameDraw,
          }}
        />

        {/* Code area (inside the flat frame) */}
        <div
          style={{
            position: 'absolute',
            left: PAD_X,
            top: TAB_H + TAB_GAP + PAD_Y,
            width: innerW,
            height: innerH,
            display: 'flex',
            fontFamily: THEME.fonts.mono,
            fontSize: font,
            lineHeight: `${lineHeightPx}px`,
            opacity: interpolate(frameDraw, [0.35, 0.7], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
          }}
        >
          {/* Line-number gutter (muted) */}
          <div
            style={{
              flex: '0 0 auto',
              width: gutterW,
              marginRight: GUTTER_GAP,
              textAlign: 'right',
              color: mood.muted,
              userSelect: 'none',
            }}
          >
            {lines.map((_, i) => {
              const lit = frame - relFrameOf(i) >= 0;
              return (
                <div key={i} style={{opacity: lit ? 0.7 : 0.25}}>
                  {i + 1}
                </div>
              );
            })}
          </div>

          {/* Code lines — reveal with a quick fade + small slide. */}
          <div style={{flex: 1, minWidth: 0}}>
            {lines.map((line, i) => {
              const rel = relFrameOf(i);
              const local = frame - rel;
              const lit = local >= 0;
              const s = lit ? spring({frame: local, fps, config: SPRING_RISE}) : 0;
              const opacity = lit
                ? interpolate(local, [0, REVEAL_FRAMES], [0, 1], {extrapolateRight: 'clamp'})
                : 0;
              const dx = lit ? interpolate(s, [0, 1], [-12, 0]) : -12;

              const toks = tokenizeLine(line);

              return (
                <div
                  key={i}
                  style={{
                    transform: `translateX(${dx}px)`,
                    opacity,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    color: mood.ink,
                    minHeight: lineHeightPx,
                  }}
                >
                  {line.length === 0 ? ' ' : null}
                  {toks.map((tk, ti) => (
                    <span key={ti} style={{color: colorFor(tk.k), whiteSpace: 'pre-wrap'}}>
                      {tk.t}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
