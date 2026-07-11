// =============================================================================
// MOODS — the "3D on 2D collage" mood system.
// =============================================================================
// The FOUNDATION (flat-matte 2D base + photoreal 3D heroes + one comp grade) never
// changes. The MOOD reskins it by setting four knobs and nothing else: the ground
// tone, the key light, the accent behavior, and the grade+grain. A video cuts
// between registers per beat (the director tags each moment with a mood), and that
// contrast is part of the signature.
//
// Each component reads the ACTIVE mood via MoodContext (useMood) and draws its flat
// 2D line-work in the mood's ink/line/accent on the mood's substrate; CinematicGrade
// + Substrate apply the mood's grade + ground. THEME (theme.ts) still owns the
// MOOD-INVARIANT tokens (fonts, type scale, weights, radius).

export type MoodName =
  | 'lab_daylight'
  | 'ember_forge'
  | 'cold_void'
  | 'golden_prestige'
  | 'overcast_blueprint';

export interface MoodGrade {
  wash: string; // global color wash (hex)
  washOpacity: number; // 0..1
  vignette: number; // 0..1 corner darkening
  grain: number; // 0..1 film grain opacity
  saturate: number; // CSS saturate() multiplier over the whole frame
  contrast: number; // CSS contrast() multiplier
  dof: number; // 0..1 soft background blur strength on the substrate
  letterbox: number; // fraction of height for top+bottom bars
}

export interface Mood {
  name: MoodName;
  dark: boolean; // dark ground => light line-work
  substrate: string; // L0 ground color
  substrate2: string; // a second, subtle ground tone (radial lift)
  ink: string; // primary line + heading color
  ink2: string; // secondary text
  muted: string; // tertiary / captions
  line: string; // 2D line-work / arrows / loop ring
  surface: string; // sparse card fill (used rarely; flat)
  border: string; // hairline
  accent: string; // primary accent (the focal)
  // ORDERED accents for multi-element series (flow nodes / chart series / bullets).
  accents: string[];
  data: string; // quantitative anchor (charts)
  grade: MoodGrade;
  // Implied key-light direction for the 3D heroes (so renders match the scene):
  keyLight: {angle: number; warm: boolean};
}

const MOODS: Record<MoodName, Mood> = {
  // ── Lab daylight — the TEACHING register (default; carries text) ──
  lab_daylight: {
    name: 'lab_daylight',
    dark: false,
    substrate: '#F4EDE0',
    substrate2: '#FBF6EC',
    ink: '#23201C',
    ink2: '#574F44',
    muted: '#8A7E6B',
    line: '#3A352E',
    surface: '#FBF6EC',
    border: '#DCD2C0',
    accent: '#E64B35', // vermillion focal
    accents: ['#1B6E6A', '#E0A458', '#3A352E', '#3E8F8A', '#C9892F'], // teal/ochre/charcoal grouping
    data: '#1B6E6A',
    grade: {wash: '#EAD9B0', washOpacity: 0.04, vignette: 0.14, grain: 0.04, saturate: 1.0, contrast: 1.0, dof: 0.12, letterbox: 0},
    keyLight: {angle: 110, warm: false}, // soft cool from above
  },

  // ── Ember forge — the DRAMA register (chapter intros, payoffs, harness) ──
  ember_forge: {
    name: 'ember_forge',
    dark: true,
    substrate: '#13171F',
    substrate2: '#1C232E',
    ink: '#EFE7D6',
    ink2: '#C7BBA4',
    muted: '#8E826B',
    line: '#C7BBA4',
    surface: '#1C232E',
    border: '#39414E',
    accent: '#E6512E', // vermillion glow
    accents: ['#E6512E', '#D9A441', '#C7BBA4', '#B85A2E', '#8E826B'], // vermillion + gold rim
    data: '#D9A441',
    grade: {wash: '#C2451C', washOpacity: 0.08, vignette: 0.42, grain: 0.06, saturate: 1.06, contrast: 1.12, dof: 0.22, letterbox: 0},
    keyLight: {angle: 35, warm: true}, // low warm firelight
  },

  // ── Cold void — the FRONTIER register (scale, the unknown) ──
  cold_void: {
    name: 'cold_void',
    dark: true,
    substrate: '#080B11',
    substrate2: '#0E141E',
    ink: '#CBD5E1',
    ink2: '#8C9AAC',
    muted: '#5E6B7C',
    line: '#8C9AAC',
    surface: '#0E141E',
    border: '#27313F',
    accent: '#6FA8C7', // cool rim
    accents: ['#6FA8C7', '#9FB8C9', '#4F7E99', '#C7D2DE', '#5E6B7C'],
    data: '#6FA8C7',
    grade: {wash: '#1E3A4F', washOpacity: 0.05, vignette: 0.46, grain: 0.05, saturate: 0.86, contrast: 1.2, dof: 0.16, letterbox: 0},
    keyLight: {angle: 270, warm: false}, // hard rim from behind
  },

  // ── Golden prestige — the EPIC register (hero title cards; use sparingly) ──
  golden_prestige: {
    name: 'golden_prestige',
    dark: true,
    substrate: '#121A2A',
    substrate2: '#1B2740',
    ink: '#F4EAD2',
    ink2: '#D8C9A6',
    muted: '#9C8E6E',
    line: '#D8C9A6',
    surface: '#1B2740',
    border: '#3A4763',
    accent: '#D9A441', // gold
    accents: ['#D9A441', '#E0A458', '#C98A3E', '#EFD9A0', '#9C8E6E'], // gold + amber
    data: '#D9A441',
    grade: {wash: '#D9A441', washOpacity: 0.07, vignette: 0.32, grain: 0.035, saturate: 1.16, contrast: 1.06, dof: 0.26, letterbox: 0},
    keyLight: {angle: 90, warm: true}, // warm gold from the front
  },

  // ── Overcast blueprint — the SOBER register (technical deep dives) ──
  overcast_blueprint: {
    name: 'overcast_blueprint',
    dark: true,
    substrate: '#272C33',
    substrate2: '#323942',
    ink: '#D2D9E0',
    ink2: '#9AA6B2',
    muted: '#6B7682',
    line: '#9AA6B2',
    surface: '#323942',
    border: '#434C57',
    accent: '#5C8AC0', // single blueprint accent
    accents: ['#5C8AC0', '#8FA6BE', '#46688F', '#B9C5D2', '#6B7682'],
    data: '#5C8AC0',
    grade: {wash: '#3A4654', washOpacity: 0.05, vignette: 0.24, grain: 0.04, saturate: 0.72, contrast: 1.0, dof: 0.12, letterbox: 0},
    keyLight: {angle: 90, warm: false}, // flat soft light
  },
};

export const DEFAULT_MOOD: MoodName = 'lab_daylight';

export function resolveMood(name?: string | null): Mood {
  if (name && (name as MoodName) in MOODS) return MOODS[name as MoodName];
  return MOODS[DEFAULT_MOOD];
}

export const MOOD_NAMES = Object.keys(MOODS) as MoodName[];

// Deterministic accent for the Nth element within a mood.
export const moodAccent = (mood: Mood, i: number): string =>
  mood.accents[((i % mood.accents.length) + mood.accents.length) % mood.accents.length];
