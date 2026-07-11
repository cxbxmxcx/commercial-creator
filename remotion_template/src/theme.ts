// =============================================================================
// THEME — the single source of truth for the infographic "house style".
// =============================================================================
// Every infographic animation (title_card, bullet_list, chart, flow_diagram, the
// 5 newer archetypes) and the OverlayLayer consume THESE tokens so the whole
// video reads as one visual family.
//
// RESTYLE (warm, organic, hand-drawn "whiteboard" direction):
//   * Palette is PAPER + INK + EARTHY ACCENTS — a warm paper ground (#F4EDE0),
//     near-black warm ink for type (#2E2A24), and a spread of earthy accents
//     (terracotta / ochre / sage / clay / plum) with ONE cool petrol-teal kept as
//     a data anchor. This replaces the old cool blue/cyan/teal that made every
//     graphic feel the same AND cold.
//   * Type is real, LOADED fonts (see fonts.ts): Fraunces (display serif),
//     Source Serif 4 (humanist body), Caveat (marker hand for annotations).
//   * The cinematic grade is retuned WARM (amber wash + warm vignette) so it
//     reinforces the organic look instead of fighting it.
//
// Token KEYS are unchanged from the previous theme, so every component that reads
// THEME.colors.* / THEME.fontFamily / THEME.sizes.* / paletteColor(i) keeps
// working and inherits the new look for free. New tokens (fonts, colors.data /
// .paper2 / .ink2, texture) are ADDITIVE.

import {FONTS} from './fonts';

export interface Theme {
  colors: {
    bg: string;
    ink: string;
    muted: string;
    accent: string;
    accent2: string;
    accent3: string;
    warn: string;
    surface: string;
    border: string;
    // ── additive (warm restyle) ──
    data: string; // the ONE cool anchor — charts/quantitative series
    ink2: string; // softer ink for secondary text
    paper2: string; // a second paper tone for layered grounds
  };
  // ORDERED palette — chart series / flow nodes / bullet markers pick palette[i]
  // by index so the same Nth element is the same color everywhere, every render.
  palette: string[];
  fontFamily: string; // default (body) stack
  fonts: {
    display: string; // Fraunces — headlines
    body: string; // Source Serif 4 — body / labels
    hand: string; // Caveat — sketch / annotations
    mono: string; // code
  };
  sizes: {
    display: number;
    title: number;
    heading: number;
    body: number;
    caption: number;
  };
  weights: {
    regular: number;
    medium: number;
    bold: number;
  };
  radius: number;
  shadow: string;
  // Cinematic finishing layer applied uniformly over EVERY shot (CinematicGrade).
  // WARM treatment now: gentle vignette + faint grain + a barely-there amber wash,
  // keyed to the terracotta/ochre family so graphics, images, and video share one
  // organic look.
  cinematic: {
    vignette: number; // 0..1 — corner darkening strength
    grain: number; // 0..1 — film-grain opacity
    wash: string; // subtle global color wash (hex)
    washOpacity: number; // 0..1
    letterbox: number; // fraction of height for top+bottom bars (0 = off)
  };
  // Organic backdrop tokens (BackdropOrganic): the drifting mesh-blob colors over
  // the paper substrate + the paper grain strength. Kept here so the ambient
  // environment stays in the same palette family as the foreground.
  texture: {
    blobs: string[]; // soft, low-opacity color fields that drift behind content
    paperGrain: number; // 0..1 — fibrous paper noise opacity
    blobOpacity: number; // 0..1 — per-blob fill opacity
  };
}

// ── "Rich editorial infographic" palette (exact hexes, shared with the
// generated-image style bible so vector graphics + AI images use ONE palette) ──
const PAPER = '#FAF7F2'; // ground — warm off-white (never pure white)
const CARD = '#ECE6DA'; // card / code fill — pale warm tint
const INK = '#23201C'; // charcoal line + type (never flat black)
const INK2 = '#574F44'; // softer ink for secondary text
const MUTED = '#8A7E6B'; // muted warm grey
const BORDER = '#DCD2C0'; // warm hairline

const VERMILLION = '#E64B35'; // PRIMARY — the single focal element ONLY
const TEAL = '#1B6E6A'; // Support A — groups related parts
const OCHRE = '#E0A458'; // Support B — groups related parts
// Extra grouping tones for >2-element series, kept in the teal/ochre/charcoal
// family so vermillion stays reserved as the focal accent.
const TEAL_2 = '#3E8F8A';
const OCHRE_2 = '#C9892F';
const CHARC = '#3A352E';

export const THEME: Theme = {
  colors: {
    bg: PAPER,
    ink: INK,
    muted: MUTED,
    accent: VERMILLION, // FOCAL — title underlines, the single hero element
    accent2: TEAL,
    accent3: OCHRE,
    warn: '#C2502F',
    surface: CARD,
    border: BORDER,
    data: TEAL, // quantitative anchor (charts)
    ink2: INK2,
    paper2: CARD,
  },
  // Grouping palette for multi-element series (flow nodes / chart series / bullets):
  // teal + ochre + neutrals. Vermillion is intentionally EXCLUDED — it is reserved
  // for the single focal accent (THEME.colors.accent), per the editorial discipline.
  palette: [TEAL, OCHRE, CHARC, TEAL_2, OCHRE_2, MUTED],
  fontFamily: FONTS.body,
  fonts: {
    display: FONTS.display,
    body: FONTS.body,
    hand: FONTS.hand,
    mono: FONTS.mono,
  },
  sizes: {
    display: 104,
    title: 76,
    heading: 58,
    body: 44,
    caption: 28,
  },
  weights: {
    regular: 400,
    medium: 600,
    bold: 700,
  },
  radius: 14,
  shadow: '0 16px 40px rgba(46, 42, 36, 0.16)',
  cinematic: {
    vignette: 0.2,
    grain: 0.05,
    wash: '#E8B06A', // warm amber
    washOpacity: 0.06,
    letterbox: 0,
  },
  texture: {
    blobs: [TEAL, OCHRE, VERMILLION, TEAL_2],
    paperGrain: 0.05,
    blobOpacity: 0.09,
  },
};

// Deterministic color for the Nth chart series / flow node / bullet marker.
export const paletteColor = (i: number): string =>
  THEME.palette[((i % THEME.palette.length) + THEME.palette.length) % THEME.palette.length];

// hex (#rgb / #rrggbb) -> rgba() string. Shared by grade / backdrop / sketch.
export const rgba = (hex: string, a: number): string => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
