import React from 'react';
import {AbsoluteFill} from 'remotion';
import {Meta, Segment} from './types';
import {BulletList} from './components/BulletList';
import {ChartScene} from './components/ChartScene';
import {FlowDiagram} from './components/FlowDiagram';
import {StatCallout} from './components/StatCallout';
import {Timeline} from './components/Timeline';
import {SegmentRenderer} from './SegmentRenderer';
import {CompositeHero} from './components/CompositeHero';
import {Mascot} from './components/Mascot';
import {CinematicGrade} from './components/CinematicGrade';
import {Substrate} from './components/Substrate';
import {MoodProvider} from './MoodContext';
import {resolveMood} from './moods';

// =============================================================================
// GraphicsEval — an isolation harness for the structural graphics.
// =============================================================================
// This composition mounts ONE structural graphic (flow_diagram / chart /
// bullet_list / title_card) from props {meta, segment} so we can render a battery
// of stress-test STILLS (varying node counts, label lengths, branches) and eyeball
// whether the graphic holds up. It is NOT part of the production render path
// (ScenePlanVideo) — it exists purely so `eval_graphics.py` can capture frames of
// each graphic in isolation. See eval_graphics.py for the fixture battery + runner.
//
// Render a still:
//   npx remotion still src/index.ts GraphicsEval out.png --props=./fixture.json --frame=120
export const GraphicsEval: React.FC<{meta: Meta; segment: Segment}> = ({meta, segment}) => {
  const g = resolveMood(segment?.mood).grade;
  let inner: React.ReactNode;
  switch (segment?.archetype) {
    case 'chart':
      inner = <ChartScene seg={segment} meta={meta} />;
      break;
    case 'flow_diagram':
      inner = <FlowDiagram seg={segment} meta={meta} />;
      break;
    case 'stat_callout':
      inner = <StatCallout seg={segment} meta={meta} />;
      break;
    case 'timeline':
      inner = <Timeline seg={segment} meta={meta} />;
      break;
    case 'composite_hero': {
      // eval-only: a transparent 3D hero composited onto the mood substrate.
      const heroShot = {
        id: segment?.id ?? 'hero',
        kind: 'image_kenburns' as const,
        start_sec: 0,
        end_sec: 10,
        from_frame: 0,
        duration_frames: 300,
        transition_in: {type: 'cut' as const, dur_sec: 0},
        image_path: (segment as {image_path?: string}).image_path ?? null,
        image_prompt: segment?.image_prompt ?? null,
        kenburns: segment?.bg_kenburns,
        hero: true,
        accent: segment?.accent ?? null,
      };
      inner = <CompositeHero shot={heroShot} meta={meta} />;
      break;
    }
    case 'bullet_list':
      inner = <BulletList seg={segment} meta={meta} />;
      break;
    case 'mascot_row': {
      // eval-only: the frozen-identity mascot across expressions + a pointer.
      inner = (
        <AbsoluteFill style={{flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 60}}>
          <Mascot size={240} expression="happy" />
          <Mascot size={240} expression="neutral" gaze={0.5} />
          <Mascot size={240} expression="curious" gaze={-0.5} />
          <Mascot size={240} expression="alarmed" />
          <Mascot size={240} expression="satisfied" />
          <Mascot size={240} expression="happy" pointAt={-35} gaze={0.8} />
        </AbsoluteFill>
      );
      break;
    }
    default: {
      // Fall back to the production animation dispatcher so title_card etc. also
      // render exactly as they would in the real video.
      const shot = {
        id: segment?.id ?? 'eval',
        kind: 'animation' as const,
        start_sec: segment?.start_sec ?? 0,
        end_sec: segment?.end_sec ?? 10,
        from_frame: 0,
        duration_frames: 300,
        transition_in: {type: 'cut' as const, dur_sec: 0},
        archetype: segment?.archetype,
        title: segment?.title ?? null,
        subtitle: segment?.subtitle ?? null,
        body: segment?.body ?? null,
        bg_image_path: segment?.bg_image_path ?? null,
        bg_image_prompt: segment?.bg_image_prompt ?? null,
        bg_kenburns: segment?.bg_kenburns,
        bullets: segment?.bullets ?? [],
        chart_data: segment?.chart_data ?? null,
        flow_nodes: segment?.flow_nodes ?? [],
        timeline_items: segment?.timeline_items ?? [],
        code_data: segment?.code_data ?? null,
        stats: segment?.stats ?? [],
        comparison: segment?.comparison ?? null,
        steps: segment?.steps ?? [],
        notes: segment?.notes ?? [],
        matrix_data: segment?.matrix_data ?? null,
        body_at_sec: segment?.body_at_sec ?? null,
        tokens: segment?.tokens ?? [],
        accent: segment?.accent ?? null,
      };
      inner = <SegmentRenderer shot={shot} meta={meta} speaker={segment?.speaker} />;
    }
  }
  return (
    <MoodProvider mood={segment?.mood}>
      <AbsoluteFill>
        <AbsoluteFill style={{filter: `saturate(${g.saturate}) contrast(${g.contrast})`}}>
          <Substrate />
          {inner}
        </AbsoluteFill>
        <CinematicGrade />
      </AbsoluteFill>
    </MoodProvider>
  );
};
