import React from 'react';
import {
  AbsoluteFill,
  OffthreadVideo,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {Meta, Shot} from '../types';
import {THEME} from '../theme';

const FADE_FRAMES = 6; // gentle in/out fade to absorb LTX's abrupt first/last frame

// video SHOT: a full-bleed generated b-roll clip via <OffthreadVideo>.
// v4: renders ONLY the clip (no keyword/scrim block — that moved to OverlayLayer,
// painted once per moment on top of all shots). The shot's <TransitionSeries.
// Sequence> defines the visible window; the clip is fit with objectFit:'cover'.
//
// Window fit: an optional trim_before/trim_after (in FRAMES) selects the slice of
// the source to show, and an optional playback_rate stretches/compresses it to
// the window. A clip SHORTER than the window freezes on its last frame
// (OffthreadVideo holds the final frame past the source end), so the window is
// always fully covered. If shot.video_path is null/empty we render a graceful
// placeholder so a missing clip never breaks the render.
export const VideoScene: React.FC<{shot: Shot; meta: Meta}> = ({shot, meta}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const accent = shot.accent || meta?.hosts?.[0]?.color || THEME.colors.accent;
  const hasVideo = !!(shot.video_path && shot.video_path.trim().length > 0);

  // Edge fades (to/from the cinematic ink backdrop) + a tiny scale settle absorb
  // LTX's abrupt first frame and any last-frame freeze, so clips enter/leave
  // smoothly instead of hard-cutting next to the calm Ken-Burns stills.
  const fadeIn = interpolate(frame, [0, FADE_FRAMES], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const fadeOut = interpolate(
    frame,
    [Math.max(0, durationInFrames - FADE_FRAMES), Math.max(1, durationInFrames - 1)],
    [1, 0],
    {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'},
  );
  const videoOpacity = Math.min(fadeIn, fadeOut);
  const settle = interpolate(frame, [0, 10], [1.03, 1.0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // Defensive optional pacing controls (resolver may set these on the shot).
  const s = shot as unknown as {
    trim_before?: number;
    trim_after?: number;
    playback_rate?: number;
  };
  const trimBefore = typeof s.trim_before === 'number' ? s.trim_before : undefined;
  const trimAfter = typeof s.trim_after === 'number' ? s.trim_after : undefined;
  const playbackRate = typeof s.playback_rate === 'number' ? s.playback_rate : undefined;

  return (
    <AbsoluteFill style={{overflow: 'hidden', backgroundColor: THEME.colors.ink}}>
      {hasVideo ? (
        <OffthreadVideo
          src={staticFile(shot.video_path as string)}
          muted
          trimBefore={trimBefore}
          trimAfter={trimAfter}
          playbackRate={playbackRate}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: videoOpacity,
            transform: `scale(${settle})`,
            transformOrigin: 'center center',
          }}
        />
      ) : (
        <Placeholder text={shot.video_prompt || ''} accent={accent} />
      )}
    </AbsoluteFill>
  );
};

// Graceful fallback when no video was generated: dark panel + the planned prompt
// so the render never fails on a missing asset.
const Placeholder: React.FC<{text: string; accent: string}> = ({text, accent}) => {
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        padding: 160,
        backgroundColor: THEME.colors.ink,
        fontFamily: THEME.fontFamily,
      }}
    >
      <div style={{maxWidth: 1400, textAlign: 'center'}}>
        <div
          style={{
            color: accent,
            fontSize: THEME.sizes.caption,
            fontWeight: THEME.weights.bold,
            textTransform: 'uppercase',
            letterSpacing: 4,
            marginBottom: 28,
          }}
        >
          Video pending
        </div>
        <div
          style={{
            color: THEME.colors.surface,
            fontSize: 46,
            fontWeight: THEME.weights.medium,
            lineHeight: 1.32,
          }}
        >
          {text}
        </div>
      </div>
    </AbsoluteFill>
  );
};
