// Mirrors the Python scene-plan schema (scene_planner.py). The LLM emits word
// indices; the Python resolver fills *_sec and *_frame before this reaches Remotion.

export type Archetype =
  | 'title_card'
  | 'lower_third_caption'
  | 'word_highlight_caption'
  | 'bullet_list'
  | 'chart'
  | 'flow_diagram'
  | 'loop_diagram'
  | 'stat_callout'
  | 'timeline'
  | 'code_card'
  | 'comparison'
  | 'pull_quote'
  | 'definition_card'
  | 'process_steps'
  | 'sketch_note'
  | 'layer_stack'
  | 'icon_grid'
  | 'feature_table'
  | 'matrix_2x2';

// One item plotted on a `matrix_2x2` quadrant chart. x/y are 0-100 percentages
// along each axis (0 = the low-label end); reveals at at_sec.
export interface MatrixItem {
  label: string;
  x: number;
  y: number;
  icon?: string | null;
  at_sec: number;
}

// A 2x2 quadrant chart: two labeled axes + positioned items.
export interface MatrixData {
  x_low_label: string;
  x_high_label: string;
  y_low_label: string;
  y_high_label: string;
  items: MatrixItem[];
}

export interface Host {
  id: string;
  name: string;
  side?: 'left' | 'right';
  color?: string;
}

export interface Meta {
  fps: number;
  width: number;
  height: number;
  total_duration_sec: number;
  single_host?: boolean;
  background?: string; // null/undefined -> transparent (alpha render); else solid color
  hosts: Host[];
  audio_src?: string | null; // filename under public/, e.g. "audio.m4a"; null/absent -> no soundtrack
}

export interface WordToken {
  text: string;
  t_start: number; // seconds
  t_end: number; // seconds
}

export interface Bullet {
  text: string;
  at_sec: number;
  icon?: string | null; // optional hand-drawn icon name (see Icon.tsx ICON_NAMES)
}

// One numbered step on a `process_steps` archetype (hand-drawn how-to / instructions).
// Steps are numbered 1..N by array order; each reveals at at_sec (ABSOLUTE secs).
// `title` is the short step headline; `detail` an optional supporting line; `icon`
// an optional hand-drawn icon name.
export interface StepItem {
  title: string;
  detail?: string | null;
  icon?: string | null;
  at_sec: number;
}

// One jotting on a `sketch_note` archetype (a whiteboard brainstorm). `kind` picks
// the hand-drawn decoration (default cycles): 'note' (marker dash), 'box' (rough
// box), 'star' (drawn star), 'arrow' (lead-in arrow). `icon` optional.
export interface NoteItem {
  text: string;
  kind?: 'note' | 'box' | 'star' | 'arrow' | null;
  icon?: string | null;
  at_sec: number;
}

export interface ChartSeries {
  name: string;
  reveal_at_sec: number;
  points: {x: string; y: number}[];
}

export interface ChartData {
  kind: 'bar' | 'line';
  x_label?: string;
  y_label?: string;
  series: ChartSeries[];
  table?: string[][];
}

export interface FlowNode {
  id: string;
  label: string;
  order: number;
  at_sec: number;
  from?: string | null;
  icon?: string | null; // optional hand-drawn icon name (see Icon.tsx ICON_NAMES)
}

// One milestone on a `timeline` archetype rail. Ordered chronologically by array
// position; reveals (and draws its leading rail segment) at at_sec. `date` is an
// optional short ordinal/date pill (e.g. "2023", "Q1", "Day 1"); `sublabel` is an
// optional supporting clause beneath the label.
export interface TimelineItem {
  label: string;
  sublabel?: string | null;
  date?: string | null;
  at_sec: number;
}

// Optional per-line reveal timing for a `code_card`. If `lines` is omitted (or a
// given line has no entry) the CodeCard reveals lines evenly across the moment.
// Array index == source line index (0-based). at_sec is ABSOLUTE transcript secs.
export interface CodeLine {
  at_sec: number;
}

// Payload for the `code_card` archetype: a dark code/terminal panel. `content` is
// the raw multi-line source (lines split on \n); `language` drives the title-bar
// default ("Terminal" for shells) and is a hint only (coloring is heuristic);
// `title` overrides the title-bar text (a filename). `lines` is optional per-line
// reveal timing — when absent the panel types/reveals line-by-line deterministically.
export interface CodeData {
  content: string;
  language?: string | null;
  title?: string | null;
  lines?: CodeLine[];
}

// One BIG number on a `stat_callout` archetype (1-3 per moment). `value` is the
// count-up TARGET — the displayed value animates 0 -> value over ~22 frames from
// at_sec. `prefix` (e.g. "$") precedes the number; `unit`/`suffix` (e.g. "%", "x",
// "/s") follow it; `decimals` forces a fixed precision (otherwise inferred from
// value, and thousands are auto-grouped with commas for values >= 1000). `context`
// is an optional one-line note shown under the label. at_sec is ABSOLUTE secs.
export interface Stat {
  value: number;
  label: string;
  prefix?: string | null;
  unit?: string | null;
  suffix?: string | null;
  decimals?: number | null;
  context?: string | null;
  at_sec?: number;
  icon?: string | null; // optional hand-drawn icon name (see Icon.tsx ICON_NAMES)
}

export interface Emphasis {
  text: string;
  at_sec: number;
}

// One point in a `comparison` column. Reveals at at_sec (ABSOLUTE transcript secs);
// a bare string is tolerated as degraded input (treated as text with no own timing).
export interface ComparisonPoint {
  text: string;
  at_sec?: number;
}

// Payload for the `comparison` archetype: two labeled columns contrasted side by
// side (A vs B), each a heading + 1-4 short points that reveal one-by-one. A
// CONTRAST, not a process (use flow_diagram for an ordered/branching process).
export interface ComparisonData {
  left_title: string;
  right_title: string;
  left_points: (ComparisonPoint | string)[];
  right_points: (ComparisonPoint | string)[];
}

// v2/v3 media. Absent/undefined on a segment -> treat as 'animation' (backward compat).
export type Medium = 'animation' | 'image_kenburns' | 'video';

// v2 Ken-Burns transform descriptor for the image_kenburns medium.
export interface KenBurns {
  effect: string; // "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "zoom_in_pan"
  start_scale: number;
  end_scale: number;
}

// v2 animated keyword overlay for the image_kenburns medium (1-4 per segment).
export interface Keyword {
  text: string;
  at_sec: number;
}

// =============================================================================
// v4 — multi-shot moments + overlay layer
// =============================================================================
// A MOMENT (== Segment) becomes a sequence of one or more SHOTS plus a single
// OVERLAY layer painted on top of every shot. A single-shot moment (len 1) is
// the common case and renders byte-identical to the pre-v4 single-medium path.
// Mirrors the Python resolver (storyboard_planner._segment_to_shot /
// _segment_overlay): the LLM emits word indices; Python fills *_sec/*_frame.

// What a shot renders. 'image_kenburns' -> ImageKenBurnsScene; 'video' ->
// VideoScene; 'animation' -> the SegmentRenderer shot dispatcher (archetype).
export type ShotKind = 'image_kenburns' | 'video' | 'animation';

// Transition INTO a shot. 'cut' => no <TransitionSeries.Transition> is inserted
// before this shot. dur_sec is the transition's duration in seconds.
export interface Transition {
  type: 'fade' | 'slide' | 'wipe' | 'cut';
  dur_sec: number;
}

// One shot inside a moment. Carries its own resolved frame window (scoped to the
// moment) and a medium-specific payload. The shot id is the source of truth for
// per-shot asset filenames (images/<shot.id>.png, videos/<shot.id>.mp4).
export interface Shot {
  id: string; // "<momentId>_shot_<i>"
  kind: ShotKind;
  start_sec: number;
  end_sec: number;
  from_frame: number;
  duration_frames: number;
  transition_in: Transition;

  // image_kenburns payload
  image_prompt?: string | null;
  image_path?: string | null; // public-relative, e.g. "images/seg_0003_shot_0.png"
  kenburns?: KenBurns;
  // 3D-on-2D: when true, image_path is a TRANSPARENT 3D hero cut-out composited
  // onto the mood 2D base (CompositeHero) rather than a full-bleed still.
  hero?: boolean;

  // video payload
  video_prompt?: string | null;
  video_path?: string | null; // public-relative, e.g. "videos/seg_0003_shot_0.mp4"

  // animation payload (structural graphic only — lower-third text is in Overlay)
  archetype?: Archetype;
  title?: string | null;
  subtitle?: string | null;
  body?: string | null;
  // image-backed title_card: a generated concept image sits BEHIND the headline
  // (with a scrim + Ken-Burns). bg_image_prompt drives generation; bg_image_path is
  // filled by media-gen; bg_kenburns is the slow move (defaults if absent).
  bg_image_prompt?: string | null;
  bg_image_path?: string | null;
  bg_kenburns?: KenBurns;
  bullets?: Bullet[];
  chart_data?: ChartData | null;
  flow_nodes?: FlowNode[];
  timeline_items?: TimelineItem[];
  code_data?: CodeData | null;
  stats?: Stat[];
  comparison?: ComparisonData | null;
  steps?: StepItem[]; // process_steps + layer_stack (list order = bottom-up)
  notes?: NoteItem[]; // sketch_note
  matrix_data?: MatrixData | null; // matrix_2x2
  body_at_sec?: number | null; // definition_card: when the definition (body) starts revealing
  tokens?: WordToken[];
  accent?: string | null;
  mood?: string | null; // 3D-on-2D mood register (see moods.ts MoodName)
}

// The single overlay layer drawn on top of all of a moment's shots: an optional
// lower-third title/subtitle band + 0-4 animated keyword chips. The lower-third
// is suppressed (title/subtitle null) over a structural-animation moment;
// keywords are always allowed. keywords[].at_sec is ABSOLUTE transcript seconds.
export interface Overlay {
  title?: string | null;
  subtitle?: string | null;
  keywords: Keyword[];
}

export interface Segment {
  id: string;
  start_sec: number;
  end_sec: number;
  from_frame?: number | null;
  duration_frames?: number | null;
  speaker: string;
  archetype: Archetype;

  // v4 fields (preferred render path). Absent => ScenePlanVideo synthesizes ONE
  // shot + an overlay from the legacy flat fields below (back-compat).
  shots?: Shot[];
  overlay?: Overlay;
  title?: string | null;
  subtitle?: string | null;
  body?: string | null;
  bg_image_prompt?: string | null;
  bg_image_path?: string | null;
  bg_kenburns?: KenBurns;
  bullets?: Bullet[];
  chart_data?: ChartData | null;
  flow_nodes?: FlowNode[];
  timeline_items?: TimelineItem[];
  code_data?: CodeData | null;
  stats?: Stat[];
  comparison?: ComparisonData | null;
  steps?: StepItem[]; // process_steps + layer_stack (list order = bottom-up)
  notes?: NoteItem[]; // sketch_note
  matrix_data?: MatrixData | null; // matrix_2x2
  body_at_sec?: number | null; // definition_card: when the definition (body) starts revealing
  tokens?: WordToken[]; // for word_highlight_caption (resolved to seconds)
  emphasis_keywords?: Emphasis[];
  caption_track?: boolean;
  accent?: string | null;
  mood?: string | null; // 3D-on-2D mood register (see moods.ts MoodName)
  transition?: {in?: string; out?: string; in_dur_sec?: number} | null;

  // v2 fields (all optional; absent => animation rendered exactly as before)
  medium?: Medium; // absent/undefined -> treat as 'animation'
  thought?: string | null;
  visual_description?: string | null;
  image_prompt?: string | null;
  image_path?: string | null; // public-relative, e.g. "images/seg_0003.png"; null/empty -> placeholder
  kenburns?: KenBurns;
  keywords?: Keyword[];

  // v3 fields for the 'video' medium (all optional; absent => no video)
  video_prompt?: string | null;
  video_path?: string | null; // public-relative, e.g. "videos/seg_0003.mp4"; null/empty -> placeholder
}

export interface ScenePlan {
  meta: Meta;
  segments: Segment[];
}
