import React from 'react';
import {AbsoluteFill, useVideoConfig} from 'remotion';
import {TransitionPresentation, TransitionSeries, linearTiming} from '@remotion/transitions';
import {fade} from '@remotion/transitions/fade';
import {slide} from '@remotion/transitions/slide';
import {wipe} from '@remotion/transitions/wipe';
import {Meta, Overlay, Shot, Transition} from '../types';
import {ImageKenBurnsScene} from './ImageKenBurnsScene';
import {CompositeHero} from './CompositeHero';
import {VideoScene} from './VideoScene';
import {SegmentRenderer} from '../SegmentRenderer';
import {OverlayLayer} from './OverlayLayer';
import {CinematicGrade} from './CinematicGrade';
import {Substrate} from './Substrate';
import {MoodProvider} from '../MoodContext';
import {resolveMood} from '../moods';
import {DEPTHS, seedFrom} from '../lib/parallax';
import {ParallaxLayer, useParallaxCamera} from './ParallaxRig';

// MomentScene: renders one teaching MOMENT as
//   layer 1: a <TransitionSeries> of the moment's shots (with transitions), and
//   layer 2: a single <OverlayLayer> sibling AFTER it, so the overlay (lower-third
//            + keyword chips) paints ABOVE every shot and any shot transition.
//
// TIMING (documented):
//   A <TransitionSeries>'s VISIBLE length = sum(shot durationInFrames)
//                                          - sum(transition durationInFrames),
//   because each transition overlaps the two shots it joins. The resolver gives
//   shot durations that already TILE the moment slot (sum == moment.duration_frames).
//   To keep the visible total EQUAL to the moment's duration_frames after adding
//   transitions, we ADD each transition's frames to the FOLLOWING shot's Sequence.
//   Net effect: + dur (added to the next shot) - dur (consumed by the transition
//   overlap) = 0, so the moment still spans exactly moment.duration_frames.
//
//   For the COMMON single-shot moment there are NO transitions -> a single
//   <TransitionSeries.Sequence durationInFrames={shot.duration_frames}>, which is
//   the whole moment slot. That renders byte-identical to the pre-v4 single
//   <Sequence>+scene path (a 1-element TransitionSeries adds no wrapping frames).
export const MomentScene: React.FC<{
  shots: Shot[];
  overlay?: Overlay | null;
  meta: Meta;
  momentStartSec: number;
  mood?: string | null;
}> = ({shots, overlay, meta, momentStartSec, mood}) => {
  const {fps} = useVideoConfig();
  const list = shots ?? [];
  const g = resolveMood(mood).grade;

  return (
    <MoodProvider mood={mood}>
    <AbsoluteFill>
      {/* L0 substrate (mood ground) + L1/L2 content, all graded together with the
          mood's saturate/contrast; the additive wash/vignette/grain go on top. */}
      <AbsoluteFill style={{filter: `saturate(${g.saturate}) contrast(${g.contrast})`}}>
      <Substrate />
      {/* layer 1: the shots */}
      <TransitionSeries>
        {list.flatMap((shot, i) => {
          // The transition (if any) belongs to THIS shot via shot.transition_in;
          // the first shot is never preceded by a transition.
          const transFrames =
            i > 0 ? transitionFrames(shot.transition_in, fps) : 0;
          // Add the incoming transition's frames to THIS (following) shot so the
          // visible total stays == sum of resolver shot durations == moment slot.
          const seqDur = Math.max(1, (shot.duration_frames ?? 1) + transFrames);

          const nodes: React.ReactNode[] = [];
          if (i > 0) {
            const presentation = presentationFor(shot.transition_in);
            if (presentation) {
              nodes.push(
                <TransitionSeries.Transition
                  key={`${shot.id}_trans`}
                  presentation={presentation}
                  timing={linearTiming({durationInFrames: transFrames})}
                />
              );
            }
          }
          nodes.push(
            <TransitionSeries.Sequence key={shot.id} durationInFrames={seqDur}>
              <ShotRenderer shot={shot} meta={meta} />
            </TransitionSeries.Sequence>
          );
          return nodes;
        })}
      </TransitionSeries>

      {/* layer 2: the overlay, a LATER sibling so it paints above all shots */}
      <OverlayLayer overlay={overlay} momentStartSec={momentStartSec} meta={meta} />
      </AbsoluteFill>

      {/* L3 comp: one mood grade (wash + vignette + grain) over EVERYTHING */}
      <CinematicGrade />
    </AbsoluteFill>
    </MoodProvider>
  );
};

// Dispatch a shot to its renderer by kind.
const ShotRenderer: React.FC<{shot: Shot; meta: Meta}> = ({shot, meta}) => {
  switch (shot.kind) {
    case 'image_kenburns':
      // A transparent 3D hero composites onto the 2D base; a plain still is full-bleed.
      return shot.hero ? <CompositeHero shot={shot} meta={meta} /> : <ImageKenBurnsScene shot={shot} meta={meta} />;
    case 'video':
      return <VideoScene shot={shot} meta={meta} />;
    case 'animation':
      // 2.5D: the flat INFO layer drifts gently at mid depth over the pinned
      // substrate — the whole graphic moves as one plane (text stays crisp; no
      // DoF blur on this layer), just enough camera to keep the frame alive.
      return (
        <MidParallax shotId={shot.id}>
          <SegmentRenderer shot={shot} meta={meta} />
        </MidParallax>
      );
    default:
      return <ImageKenBurnsScene shot={shot} meta={meta} />;
  }
};

// Gentle mid-depth parallax wrapper for the 2D info layer. Small travel + tiny
// push so charts/diagrams never feel swimmy, but the shot is no longer a
// locked-off still.
const MidParallax: React.FC<{shotId?: string | null; children: React.ReactNode}> = ({
  shotId,
  children,
}) => {
  const cam = useParallaxCamera(seedFrom(shotId), {travel: 14, zoom: 0.035, sway: 0.6});
  return (
    <ParallaxLayer cam={cam} depth={DEPTHS.mid}>
      {children}
    </ParallaxLayer>
  );
};

// Transition duration in frames. 0 means "no transition node is inserted" — this
// MUST stay consistent with presentationFor (which also returns null for a 'cut'
// or a zero-duration transition), so we never add frames for a missing overlap.
function transitionFrames(t: Transition | undefined, fps: number): number {
  if (!t || t.type === 'cut') return 0;
  const f = Math.round((t.dur_sec ?? 0) * fps);
  return f > 0 ? f : 0;
}

// Map a transition type to its @remotion/transitions presentation. 'cut' (or a
// zero-duration transition) returns null -> no <Transition> node is inserted.
// The fade/slide/wipe presentations have distinct prop generics; widen to a
// common TransitionPresentation<unknown> so the union is assignable to the
// <TransitionSeries.Transition presentation> prop.
type AnyPresentation = TransitionPresentation<Record<string, unknown>>;

function presentationFor(t: Transition | undefined): AnyPresentation | null {
  if (!t || t.type === 'cut') return null;
  if ((t.dur_sec ?? 0) <= 0) return null;
  switch (t.type) {
    case 'slide':
      return slide() as unknown as AnyPresentation;
    case 'wipe':
      return wipe() as unknown as AnyPresentation;
    case 'fade':
    default:
      return fade() as unknown as AnyPresentation;
  }
}
