// =============================================================================
// text — REAL text metrology (replaces the hand-rolled char-advance estimators).
// =============================================================================
// The old components each carried a copy of an adv()/lineW()/wrap()/fit() model
// that GUESSED glyph widths for a fallback font that wasn't even the one being
// rendered. That mis-estimate is exactly why boxes clipped or sat under-filled.
//
// Now that fonts.ts loads the real faces (and Remotion's delayRender gates the
// render until they're ready), we measure the TRUE rendered text with
// @remotion/layout-utils, which lays the string out in a hidden DOM node using
// the actual font. Deterministic for a given (text, font, size) — safe in
// Remotion's pure-render model (no Math.random / Date.now).
//
// All helpers degrade gracefully on empty/whitespace text (layout-utils throws on
// an empty string) so a missing label never breaks a render.

import {fitTextOnNLines} from '@remotion/layout-utils';
import {measureText as _measureText} from '@remotion/layout-utils';

export type FitOpts = {
  text: string;
  maxWidth: number;
  maxLines: number;
  fontFamily: string;
  fontWeight?: number | string;
  letterSpacing?: string;
  maxFontSize: number;
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
};

export type FitResult = {fontSize: number; lines: string[]};

// Largest font size in [floor.. maxFontSize] that wraps `text` to <= maxLines
// within maxWidth, plus the wrapped lines. Real measurement, so it never clips.
export function fitLines(opts: FitOpts): FitResult {
  const text = (opts.text ?? '').toString();
  if (!text.trim()) return {fontSize: opts.maxFontSize, lines: []};
  try {
    const {fontSize, lines} = fitTextOnNLines({
      text,
      maxLines: Math.max(1, opts.maxLines),
      maxBoxWidth: Math.max(1, opts.maxWidth),
      fontFamily: opts.fontFamily,
      fontWeight: opts.fontWeight,
      letterSpacing: opts.letterSpacing,
      textTransform: opts.textTransform,
      maxFontSize: opts.maxFontSize,
    });
    return {fontSize, lines: lines.length ? lines : [text]};
  } catch {
    // Defensive: if measurement is unavailable (font not loaded in some env),
    // fall back to the requested size + a single line. CSS wrap still protects us.
    return {fontSize: opts.maxFontSize, lines: [text]};
  }
}

export type MeasureOpts = {
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight?: number | string;
  letterSpacing?: string;
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
};

// Pixel width/height of a single run of text at a fixed size. Used to size pills,
// underlines, highlight sweeps and accent rules to the actual glyph box.
export function measure(opts: MeasureOpts): {width: number; height: number} {
  const text = (opts.text ?? '').toString();
  if (!text) return {width: 0, height: 0};
  try {
    return _measureText({
      text,
      fontSize: opts.fontSize,
      fontFamily: opts.fontFamily,
      fontWeight: opts.fontWeight,
      letterSpacing: opts.letterSpacing,
      textTransform: opts.textTransform,
    });
  } catch {
    // Rough fallback: ~0.55em per char. Only hit when measurement is unavailable.
    return {width: text.length * opts.fontSize * 0.55, height: opts.fontSize * 1.2};
  }
}

// Convenience: the largest single-line font that fits `text` within `withinWidth`,
// capped at maxFontSize. (fitLines with maxLines=1, returning just the size.)
export function fitOneLine(
  text: string,
  withinWidth: number,
  fontFamily: string,
  maxFontSize: number,
  fontWeight?: number | string,
): number {
  return fitLines({text, maxWidth: withinWidth, maxLines: 1, fontFamily, fontWeight, maxFontSize})
    .fontSize;
}
