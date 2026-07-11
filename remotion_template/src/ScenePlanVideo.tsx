import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {KenBurns, Keyword, Overlay, ScenePlan, Segment, Shot} from './types';
import {MomentScene} from './components/MomentScene';
import {THEME} from './theme';

// ── Moment-boundary transitions ──
// Moments used to HARD-CUT (including across mood changes, where the whole
// substrate color slammed). Now the incoming moment fades in over the outgoing
// moment's lingering ground: the outgoing Sequence is EXTENDED by the incoming
// fade so its substrate keeps painting underneath (its shots have already
// ended), and the incoming moment (which starts exactly on its word-synced
// frame — timing never shifts) ramps opacity on top. Content still cuts on the
// beat; only the GROUND crossfades. Longer blend on mood boundaries.
const XFADE_SAME_MOOD = 5; // frames — softens same-mood jump cuts
const XFADE_MOOD_CHANGE = 12; // frames — substrate color crossfade

const FadeIn: React.FC<{frames: number; children: React.ReactNode}> = ({frames, children}) => {
  const frame = useCurrentFrame();
  const opacity =
    frames > 0 ? interpolate(frame, [0, frames], [0, 1], {extrapolateRight: 'clamp'}) : 1;
  return <AbsoluteFill style={{opacity}}>{children}</AbsoluteFill>;
};

const moodOf = (seg: Segment): string => (seg.mood ?? 'lab_daylight') || 'lab_daylight';
const fadeBetween = (a: Segment | undefined, b: Segment | undefined): number => {
  if (!a || !b) return 0;
  return moodOf(a) !== moodOf(b) ? XFADE_MOOD_CHANGE : XFADE_SAME_MOOD;
};

// Top-level composition: lays every resolved MOMENT onto the timeline at its
// pre-computed frame window. Background is solid for opaque renders; when
// meta.background is null/empty the AbsoluteFill is transparent (alpha mode).
// When meta.audio_src is set, an <Audio> spans the whole timeline (opaque
// renders mux it into the MP4).
//
// v4: each moment renders a <MomentScene> = a <TransitionSeries> of shots + an
// <OverlayLayer>. BACK-COMPAT: when a moment has no shots[], we synthesize ONE
// shot from the legacy flat medium/archetype/image_*/video_*/kenburns fields and
// an overlay from the legacy keywords/title/subtitle, so OLD props.json (and the
// pre-v4 resolver output) render unchanged.
export const ScenePlanVideo: React.FC<ScenePlan> = ({meta, segments}) => {
  const {fps} = useVideoConfig();
  const background = meta?.background || undefined;
  const audioSrc = meta?.audio_src || null;

  return (
    <AbsoluteFill style={{backgroundColor: background, fontFamily: THEME.fontFamily}}>
      {/* The L0 substrate is painted PER-MOMENT inside MomentScene (each moment in
          its own mood), so a video can cut between mood registers beat to beat. */}
      {audioSrc ? <Audio src={staticFile(audioSrc)} /> : null}
      {segments.map((seg, i) => {
        const from =
          seg.from_frame ?? Math.max(0, Math.round((seg.start_sec ?? 0) * fps));
        const dur =
          seg.duration_frames ??
          Math.max(1, Math.round(((seg.end_sec ?? 0) - (seg.start_sec ?? 0)) * fps));

        const shots = seg.shots && seg.shots.length ? seg.shots : [synthesizeShot(seg, fps)];
        const overlay = seg.overlay ?? synthesizeOverlay(seg);

        // This moment fades IN over fadeIn frames (0 for the first moment) and
        // lingers `tail` extra frames UNDER the next moment's fade-in. Later
        // siblings paint on top, so the incoming moment covers the lingering one.
        const fadeIn = fadeBetween(segments[i - 1], seg);
        const tail = fadeBetween(seg, segments[i + 1]);

        return (
          <Sequence
            key={seg.id}
            from={from}
            durationInFrames={Math.max(1, dur + tail)}
            name={`${seg.id}:${shots.length}shot`}
          >
            <FadeIn frames={fadeIn}>
              <MomentScene
                shots={shots}
                overlay={overlay}
                meta={meta}
                momentStartSec={seg.start_sec ?? 0}
                mood={seg.mood}
              />
            </FadeIn>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

// BACK-COMPAT: build ONE shot from a legacy flat segment (no shots[]). The shot's
// frame window equals the moment's, mirroring storyboard_planner._segment_to_shot.
function synthesizeShot(seg: Segment, fps: number): Shot {
  const from = seg.from_frame ?? Math.max(0, Math.round((seg.start_sec ?? 0) * fps));
  const dur =
    seg.duration_frames ??
    Math.max(1, Math.round(((seg.end_sec ?? 0) - (seg.start_sec ?? 0)) * fps));

  const medium = seg.medium;
  const kind =
    medium === 'image_kenburns'
      ? 'image_kenburns'
      : medium === 'video'
      ? 'video'
      : medium === 'animation'
      ? 'animation'
      : // No explicit medium: an old plan with an archetype renders as animation;
        // an image/video path implies that medium; else default to animation.
        seg.video_path
        ? 'video'
        : seg.image_path
        ? 'image_kenburns'
        : 'animation';

  const base: Shot = {
    id: `${seg.id}_shot_0`,
    kind,
    start_sec: seg.start_sec ?? 0,
    end_sec: seg.end_sec ?? 0,
    from_frame: from,
    duration_frames: Math.max(1, dur),
    transition_in: {type: 'fade', dur_sec: 0},
  };

  if (kind === 'video') {
    base.video_prompt = seg.video_prompt ?? seg.visual_description ?? null;
    base.video_path = seg.video_path ?? null;
  } else if (kind === 'image_kenburns') {
    base.image_prompt = seg.image_prompt ?? seg.visual_description ?? null;
    base.image_path = seg.image_path ?? null;
    base.kenburns = seg.kenburns as KenBurns | undefined;
  } else {
    base.archetype = seg.archetype;
    base.title = seg.title ?? null;
    base.subtitle = seg.subtitle ?? null;
    base.body = seg.body ?? null;
    base.bullets = seg.bullets ?? [];
    base.chart_data = seg.chart_data ?? null;
    base.flow_nodes = seg.flow_nodes ?? [];
    base.tokens = seg.tokens ?? [];
    base.accent = seg.accent ?? null;
  }
  return base;
}

// Structural archetypes paint their own headline; their moment's lower-third is
// suppressed so the graphic isn't crowded (mirrors the Python resolver).
const STRUCTURAL_ARCHETYPES = [
  'title_card', 'bullet_list', 'chart', 'flow_diagram', 'loop_diagram',
  'stat_callout', 'timeline', 'code_card', 'comparison', 'pull_quote',
  'definition_card', 'process_steps', 'sketch_note',
  'layer_stack', 'icon_grid', 'feature_table', 'matrix_2x2',
];

// BACK-COMPAT: build the overlay from legacy keywords/title/subtitle. The
// lower-third is suppressed over a STRUCTURAL-animation moment (mirrors
// storyboard_planner._segment_overlay); a legacy 'animation' moment whose
// archetype is the non-structural lower_third_caption keeps its lower-third here
// (its text used to be drawn by the old LowerThird component).
function synthesizeOverlay(seg: Segment): Overlay {
  const medium = seg.medium;
  const isAnimation =
    medium === 'animation' || (!medium && !seg.image_path && !seg.video_path);
  // For a media moment (image/video) the lower-third always shows; for an
  // animation moment it's suppressed only when the archetype is structural.
  const suppress = isAnimation && STRUCTURAL_ARCHETYPES.includes(seg.archetype);

  const title = suppress ? null : (seg.title ?? '').trim() || null;
  // Prefer subtitle; fall back to the legacy `body` line so old lower-third copy
  // stays visible (the v4 Overlay shape has no separate body field).
  const subtitle = suppress
    ? null
    : (seg.subtitle ?? '').trim() || (seg.body ?? '').trim() || null;
  const keywords: Keyword[] = seg.keywords ?? [];
  return {title, subtitle, keywords};
}
