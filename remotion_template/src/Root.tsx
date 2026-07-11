import React from 'react';
import {Composition} from 'remotion';
import {ScenePlanVideo} from './ScenePlanVideo';
import {GraphicsEval} from './GraphicsEval';
import {CommercialFinal, CommercialFinalProps} from './CommercialFinal';
import {ScenePlan, Meta, Segment} from './types';
import exampleProps from '../props.example.json';

// Minimal valid default for the GraphicsEval isolation harness (eval_graphics.py
// overrides `segment` per fixture via --props).
const EVAL_META: Meta = {
  fps: 30,
  width: 1920,
  height: 1080,
  total_duration_sec: 10,
  hosts: [{id: 'h1', name: 'Host', color: '#C0603B'}],
};
const EVAL_SEGMENT: Segment = {
  id: 'eval',
  start_sec: 0,
  end_sec: 10,
  speaker: 'h1',
  archetype: 'flow_diagram',
  title: 'Example flow',
  flow_nodes: [
    {id: 'n1', label: 'Input', order: 0, at_sec: 0.5, from: null},
    {id: 'n2', label: 'Process', order: 1, at_sec: 1.5, from: 'n1'},
    {id: 'n3', label: 'Output', order: 2, at_sec: 2.5, from: 'n2'},
  ],
};

// The Composition receives the entire scene plan as its props. The Python bridge
// writes props.json (= the resolved scene plan) and passes --props=./props.json,
// which Remotion deep-merges over these defaultProps.
export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="ScenePlanVideo"
        component={ScenePlanVideo}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={exampleProps as unknown as ScenePlan}
        calculateMetadata={({props}) => {
          const meta = props.meta;
          const fps = meta?.fps ?? 30;
          return {
            durationInFrames: Math.max(1, Math.round((meta?.total_duration_sec ?? 10) * fps)),
            fps,
            width: meta?.width ?? 1920,
            height: meta?.height ?? 1080,
          };
        }}
      />

      {/* Isolation harness for evaluating a single structural graphic (see
          GraphicsEval.tsx + eval_graphics.py). Not part of production render. */}
      <Composition
        id="GraphicsEval"
        component={GraphicsEval}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{meta: EVAL_META, segment: EVAL_SEGMENT}}
        calculateMetadata={({props}) => {
          const meta = (props as {meta?: Meta}).meta;
          const fps = meta?.fps ?? 30;
          return {
            durationInFrames: Math.max(1, Math.round((meta?.total_duration_sec ?? 10) * fps)),
            fps,
            width: meta?.width ?? 1920,
            height: meta?.height ?? 1080,
          };
        }}
      />

      {/* Commercial Creator's overlay pass: burned-in captions + CTA end card
          over a fully mixed cut (see commercial/overlay.py). 1280x720@24. */}
      <Composition
        id="CommercialFinal"
        component={CommercialFinal}
        durationInFrames={240}
        fps={24}
        width={1280}
        height={720}
        defaultProps={{video: 'videos/final_mix.mp4', duration_s: 10} as CommercialFinalProps}
        calculateMetadata={({props}) => ({
          durationInFrames: Math.max(
            1, Math.round(((props as CommercialFinalProps).duration_s ?? 10) * 24)),
          fps: 24,
          width: 1280,
          height: 720,
        })}
      />
    </>
  );
};
