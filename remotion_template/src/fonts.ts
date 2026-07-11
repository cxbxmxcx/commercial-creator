// =============================================================================
// FONTS — load the real type families ONCE, at module import.
// =============================================================================
// The old theme NAMED "Inter" but never loaded it, so every render silently fell
// back to an OS font AND the hand-rolled char-advance estimators guessed against
// the wrong metrics — the root cause of clipped / under-filled text. We now load
// real Google Fonts via @remotion/google-fonts. Each loadFont() uses Remotion's
// delayRender internally, so a still/clip render WAITS until the faces are ready
// before painting a frame — which also means @remotion/layout-utils measureText()
// (used everywhere now) measures the TRUE rendered font, not a fallback.
//
// The pairing (warm, organic, editorial — chosen for the whiteboard restyle):
//   * Fraunces      — a high-contrast display serif with character; headlines.
//   * Source Serif 4 — a humanist serif; body / definitions / labels (readable).
//   * Caveat        — a casual marker hand; sketch-note annotations + the
//                     "whiteboarded instructions" voice.
//
// Importing this file for its side effects (in index.ts) is enough to register
// the faces for BOTH compositions (ScenePlanVideo + GraphicsEval). The exported
// family strings are what theme.ts hands to every component and to measureText.

import {loadFont as loadFraunces} from '@remotion/google-fonts/Fraunces';
import {loadFont as loadSourceSerif} from '@remotion/google-fonts/SourceSerif4';
import {loadFont as loadCaveat} from '@remotion/google-fonts/Caveat';

// Only the weights/subsets we actually use, so the network fetch stays small and
// the render isn't gated on faces we never paint. Subset: latin (these videos are
// English). loadFont() is idempotent and safe to call at module scope.
const fraunces = loadFraunces('normal', {weights: ['600', '700', '900'], subsets: ['latin']});
const sourceSerif = loadSourceSerif('normal', {
  weights: ['400', '600', '700'],
  subsets: ['latin'],
});
const caveat = loadCaveat('normal', {weights: ['500', '700'], subsets: ['latin']});

// The registered family names (exactly what the CSS font stack + measureText need).
export const FONTS = {
  display: `${fraunces.fontFamily}, Georgia, "Times New Roman", serif`,
  body: `${sourceSerif.fontFamily}, Georgia, serif`,
  hand: `${caveat.fontFamily}, "Comic Sans MS", "Segoe Print", cursive`,
  // A mono stack for code_card. No webfont needed — these ship on the render host.
  mono: `"Cascadia Code", "JetBrains Mono", "SF Mono", Consolas, "Courier New", monospace`,
} as const;

// Bare registered family names (no fallback stack) — measureText/fitText want the
// resolved family they can actually load+measure; the fallback chain only matters
// for the live CSS render, where the same delayRender guarantees the face is up.
export const FONT_FAMILY = {
  display: fraunces.fontFamily,
  body: sourceSerif.fontFamily,
  hand: caveat.fontFamily,
} as const;
