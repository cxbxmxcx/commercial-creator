import React from 'react';
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {Meta, Segment, Shot} from './types';
import {BulletList} from './components/BulletList';
import {ChartScene} from './components/ChartScene';
import {FlowDiagram} from './components/FlowDiagram';
import {LoopDiagram} from './components/LoopDiagram';
import {StatCallout} from './components/StatCallout';
import {Timeline} from './components/Timeline';
import {CodeCard} from './components/CodeCard';
import {ComparisonScene} from './components/ComparisonScene';
import {PullQuote} from './components/PullQuote';
import {DefinitionCard} from './components/DefinitionCard';
import {ProcessSteps} from './components/ProcessSteps';
import {SketchNote} from './components/SketchNote';
import {LayerStack} from './components/LayerStack';
import {IconGrid} from './components/IconGrid';
import {FeatureTable} from './components/FeatureTable';
import {Matrix2x2} from './components/Matrix2x2';
import {THEME, rgba} from './theme';
import {fitLines, measure} from './lib/text';
import {SPRING_SETTLE, gentleOut} from './lib/motion';
import {KineticText} from './components/KineticText';
import {Mascot} from './components/Mascot';
import {useMood} from './MoodContext';

// v4: SegmentRenderer is the kind=='animation' SHOT dispatcher. It switches on
// shot.archetype and renders ONLY the structural graphic — the lower-third
// title/subtitle now comes from OverlayLayer (painted once per moment on top of
// all shots). title_card still shows shot.title because that IS the graphic.
export const SegmentRenderer: React.FC<{shot: Shot; meta: Meta; speaker?: string}> = ({
  shot,
  meta,
  speaker,
}) => {
  const seg = shotAsSegment(shot, speaker);
  switch (shot.archetype) {
    case 'title_card':
      return <TitleCard shot={shot} meta={meta} />;
    case 'bullet_list':
      return <BulletList seg={seg} meta={meta} />;
    case 'chart':
      return <ChartScene seg={seg} meta={meta} />;
    case 'flow_diagram':
      return <FlowDiagram seg={seg} meta={meta} />;
    case 'loop_diagram':
      return <LoopDiagram seg={seg} meta={meta} />;
    case 'stat_callout':
      return <StatCallout seg={seg} meta={meta} />;
    case 'timeline':
      return <Timeline seg={seg} meta={meta} />;
    case 'code_card':
      return <CodeCard seg={seg} meta={meta} />;
    case 'comparison':
      return <ComparisonScene seg={seg} meta={meta} />;
    case 'pull_quote':
      return <PullQuote seg={seg} meta={meta} />;
    case 'definition_card':
      return <DefinitionCard seg={seg} meta={meta} />;
    case 'process_steps':
      return <ProcessSteps seg={seg} meta={meta} />;
    case 'sketch_note':
      return <SketchNote seg={seg} meta={meta} />;
    case 'layer_stack':
      return <LayerStack seg={seg} meta={meta} />;
    case 'icon_grid':
      return <IconGrid seg={seg} meta={meta} />;
    case 'feature_table':
      return <FeatureTable seg={seg} meta={meta} />;
    case 'matrix_2x2':
      return <Matrix2x2 seg={seg} meta={meta} />;
    default:
      return <AbsoluteFill />;
  }
};

// Adapt a Shot into the Segment shape the reused archetype components expect.
function shotAsSegment(shot: Shot, speaker?: string): Segment {
  return {
    id: shot.id,
    start_sec: shot.start_sec,
    end_sec: shot.end_sec,
    from_frame: shot.from_frame,
    duration_frames: shot.duration_frames,
    speaker: speaker ?? '',
    archetype: shot.archetype ?? 'title_card',
    title: shot.title ?? null,
    subtitle: shot.subtitle ?? null,
    body: shot.body ?? null,
    bullets: shot.bullets ?? [],
    chart_data: shot.chart_data ?? null,
    flow_nodes: shot.flow_nodes ?? [],
    timeline_items: shot.timeline_items ?? [],
    stats: shot.stats ?? [],
    code_data: shot.code_data ?? null,
    comparison: shot.comparison ?? null,
    steps: shot.steps ?? [],
    notes: shot.notes ?? [],
    matrix_data: shot.matrix_data ?? null,
    body_at_sec: shot.body_at_sec ?? null,
    tokens: shot.tokens ?? [],
    accent: shot.accent ?? null,
  };
}

// title_card graphic, in the FLAT 2D "3D-on-2D" base style. With a generated
// concept image (bg_image_path) it becomes a CINEMATIC image-backed title:
// full-bleed image under a slow Ken-Burns, a directional scrim graded in the
// mood's ink for legibility, the headline kept PAPER-WHITE (kinetic display
// reveal) over a clean flat accent rule, and the subtitle rising from the
// lower-left. With no image it falls back to a clean centered card that lets the
// mood Substrate show through — headline in mood.ink, subtitle in mood.ink2, and
// a flat accent rule that draws on. No hand-drawn rough, no ambient drift: the 2D
// base stays calm.
const TitleCard: React.FC<{shot: Shot; meta: Meta}> = ({shot, meta}) => {
  const frame = useCurrentFrame();
  const {fps, durationInFrames, width} = useVideoConfig();
  const mood = useMood();
  // Focal accent: the segment's own accent, else the active mood's accent.
  const accent = shot.accent || mood.accent;
  const opacity = interpolate(frame, [0, 16], [0, 1], {extrapolateRight: 'clamp'});
  const hasBg = !!(shot.bg_image_path && shot.bg_image_path.trim().length > 0);
  const title = (shot.title ?? '').trim();

  if (hasBg) {
    const span = Math.max(1, durationInFrames - 1);
    const startScale = shot.bg_kenburns?.start_scale ?? 1.06;
    const endScale = shot.bg_kenburns?.end_scale ?? 1.16;
    const scale = interpolate(frame, [0, span], [startScale, endScale], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
    const driftX = interpolate(frame, [0, span], [-1.5, 1.5], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
    const rise = interpolate(spring({frame, fps, config: SPRING_SETTLE}), [0, 1], [40, 0]);
    // Scrim graded in the mood's ink so the dark wash matches the register.
    const ink = mood.ink;

    const COL_W = Math.min(1320, width - 280);
    const titleFit = fitLines({text: title, maxWidth: COL_W, maxLines: 3, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: THEME.sizes.display});
    const widest = titleFit.lines.reduce(
      (m, l) => Math.max(m, measure({text: l, fontSize: titleFit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width),
      0,
    );
    const ulW = Math.min(Math.max(widest * 0.5, 120), COL_W);
    const ulDraw = interpolate(frame, [16, 40], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

    return (
      <AbsoluteFill style={{overflow: 'hidden', backgroundColor: ink, fontFamily: THEME.fonts.body}}>
        <Img
          src={staticFile(shot.bg_image_path as string)}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `translateX(${driftX}%) scale(${scale})`,
            transformOrigin: 'center center',
            willChange: 'transform',
          }}
        />
        {/* directional scrim graded in the mood's ink: dark at the lower-left where the text sits */}
        <AbsoluteFill
          style={{
            background: `linear-gradient(105deg, ${rgba(ink, 0.88)} 0%, ${rgba(ink, 0.58)} 34%, ${rgba(ink, 0.06)} 66%)`,
          }}
        />
        <AbsoluteFill style={{justifyContent: 'flex-end', alignItems: 'flex-start', padding: '0 140px 130px'}}>
          <div style={{maxWidth: COL_W, opacity, transform: `translateY(${rise}px)`}}>
            {/* headline stays PAPER-WHITE over the image */}
            <div style={{textShadow: `0 4px 28px ${rgba(ink, 0.6)}`}}>
              <KineticText
                lines={titleFit.lines}
                fontSize={titleFit.fontSize}
                fontFamily={THEME.fonts.display}
                color="#FFFFFF"
                fontWeight={700}
                startFrame={6}
                stagger={3}
                lineHeight={1.04}
                letterSpacing={-1}
                align="left"
              />
            </div>
            {/* clean flat accent rule (draws on with scaleX) */}
            <div
              style={{
                marginTop: 18,
                width: ulW,
                height: 7,
                borderRadius: 4,
                background: accent,
                transform: `scaleX(${ulDraw})`,
                transformOrigin: 'left center',
              }}
            />
            {shot.subtitle ? (
              <div
                style={{
                  color: rgba('#FFFFFF', 0.88),
                  fontFamily: THEME.fonts.body,
                  fontSize: THEME.sizes.body,
                  fontWeight: THEME.weights.medium,
                  marginTop: 20,
                  textShadow: `0 2px 18px ${rgba(ink, 0.6)}`,
                }}
              >
                {shot.subtitle}
              </div>
            ) : null}
          </div>
        </AbsoluteFill>
      </AbsoluteFill>
    );
  }

  // ── Fallback: clean centered card; transparent root lets the mood Substrate show ──
  const scale = interpolate(spring({frame, fps, config: SPRING_SETTLE}), [0, 1], [0.92, 1]);
  const COL_W = Math.min(1480, width - 280);
  const titleFit = fitLines({text: title, maxWidth: COL_W, maxLines: 3, fontFamily: THEME.fonts.display, fontWeight: 700, maxFontSize: THEME.sizes.display});
  const widest = titleFit.lines.reduce(
    (m, l) => Math.max(m, measure({text: l, fontSize: titleFit.fontSize, fontFamily: THEME.fonts.display, fontWeight: 700}).width),
    0,
  );
  const ulW = Math.min(Math.max(widest * 0.42, 120), COL_W);
  const ulDraw = interpolate(frame, [14, 38], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        padding: 120,
        fontFamily: THEME.fonts.body,
      }}
    >
      {/* the channel mascot greets on clean title cards (its JOB here: brand
          greeter, gazing at the headline) — never on image-backed cards where
          it would clutter the photo. */}
      <div style={{position: 'absolute', right: 96, bottom: 64}}>
        <Mascot size={190} expression="happy" gaze={-0.6} />
      </div>
      <div style={{transform: `scale(${scale})`, opacity, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
        <KineticText
          lines={titleFit.lines}
          fontSize={titleFit.fontSize}
          fontFamily={THEME.fonts.display}
          color={mood.ink}
          fontWeight={700}
          startFrame={4}
          stagger={3}
          lineHeight={1.04}
          letterSpacing={-1}
          align="center"
        />
        {/* clean flat accent rule (draws on with scaleX) */}
        <div
          style={{
            marginTop: 18,
            width: ulW,
            height: 7,
            borderRadius: 4,
            background: accent,
            transform: `scaleX(${ulDraw})`,
            transformOrigin: 'center center',
          }}
        />
        {shot.subtitle ? (
          <div
            style={{
              color: mood.ink2,
              fontFamily: THEME.fonts.body,
              fontSize: THEME.sizes.body,
              fontWeight: THEME.weights.medium,
              marginTop: 22,
            }}
          >
            {shot.subtitle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
