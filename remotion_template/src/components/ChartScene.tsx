import React from 'react';
import {AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {Meta, Segment} from '../types';
import {THEME} from '../theme';
import {measure} from '../lib/text';
import {gentleOut} from '../lib/motion';
import {KineticText} from './KineticText';
import {useMood, useMoodAccent} from '../MoodContext';

// =============================================================================
// ChartScene — recharts BAR + LINE, in the FLAT 2D "3D-on-2D" base style.
// =============================================================================
// Charts stay geometrically CRISP (precision matters for data) but get RESKINNED
// by the ACTIVE MOOD: a transparent ground so the mood Substrate shows through,
// the mood's ordered accents for the series (the first series anchors on mood.data),
// muted axis ticks/labels, a hairline grid in mood.border, legend text in mood.ink.
// The title is the kinetic display reveal (mood.ink) under a CLEAN flat accent RULE
// (a rect with transform scaleX(draw) — no rough). The side table is a sparse flat
// card (mood.surface fill, mood.border hairline) with an accent header row. No
// hand-drawn rough, no ambient drift — the 2D base stays calm so the 3D heroes pop.
// Each series grows in at relFrame = round((reveal_at_sec - seg.start_sec)*fps).

const GROW_FRAMES = 22; // per-series growth/wipe duration

// Round a value up to a clean axis ceiling (10/20/50 * 10^n).
function niceCeil(v: number): number {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * p;
}

export const ChartScene: React.FC<{seg: Segment; meta: Meta}> = ({seg, meta}) => {
  const frame = useCurrentFrame();
  const {fps, width} = useVideoConfig();
  const mood = useMood();
  const accentOf = useMoodAccent();
  // Focal accent (used for the title rule + table header).
  const accent = seg.accent || mood.accent;
  const cd = seg.chart_data;

  if (!cd || !cd.series?.length) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.display}}>
        <div style={{color: mood.muted, fontSize: 56, fontWeight: THEME.weights.bold}}>{seg.title ?? 'Chart'}</div>
      </AbsoluteFill>
    );
  }

  const kind = cd.kind === 'line' ? 'line' : 'bar';

  const xKeys: string[] = [];
  for (const s of cd.series) {
    for (const p of s.points ?? []) {
      if (!xKeys.includes(String(p.x))) xKeys.push(String(p.x));
    }
  }

  const progress = cd.series.map((s) => {
    const relFrame = Math.round(((s.reveal_at_sec ?? seg.start_sec) - (seg.start_sec ?? 0)) * fps);
    return interpolate(frame, [relFrame, relFrame + GROW_FRAMES], [0, 1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: gentleOut,
    });
  });

  const data = xKeys.map((x) => {
    const row: Record<string, string | number> = {x};
    cd.series.forEach((s, si) => {
      const pt = (s.points ?? []).find((p) => String(p.x) === x);
      row[`s${si}`] = pt ? Number(pt.y) : 0;
    });
    return row;
  });

  const barData = data.map((row) => {
    const out: Record<string, string | number> = {x: row.x};
    cd.series.forEach((_, si) => {
      out[`s${si}`] = Number(row[`s${si}`]) * progress[si];
    });
    return out;
  });

  const allVals = data.flatMap((row) => cd.series.map((_, si) => Number(row[`s${si}`]) || 0));
  const rawMax = allVals.length ? Math.max(...allVals) : 0;
  const niceMax = niceCeil(rawMax);

  // Series color: the first series anchors on the mood's quantitative anchor
  // (mood.data); subsequent series take the mood's ordered accents.
  const seriesColor = (si: number) => (si === 0 ? mood.data : accentOf(si));

  const axisStyle = {fontSize: 22, fill: mood.muted, fontFamily: THEME.fonts.body};

  const showLegend = cd.series.length > 1;
  const legendNode = showLegend ? (
    <Legend
      verticalAlign="top"
      align="left"
      iconType="circle"
      wrapperStyle={{
        fontSize: THEME.sizes.caption,
        color: mood.ink,
        fontWeight: THEME.weights.medium,
        fontFamily: THEME.fonts.body,
        paddingBottom: 16,
      }}
    />
  ) : null;

  // Title + measured flat accent rule (a rect that draws on via scaleX).
  const titleW = seg.title
    ? Math.min(
        measure({text: seg.title, fontSize: THEME.sizes.heading, fontFamily: THEME.fonts.display, fontWeight: 700}).width,
        width - 240,
      )
    : 0;
  const titleDraw = interpolate(frame, [6, 28], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: gentleOut});

  return (
    <AbsoluteFill
      style={{
        flexDirection: 'column',
        padding: '70px 110px',
        justifyContent: 'center',
        fontFamily: THEME.fonts.body,
      }}
    >
      {seg.title ? (
        <div style={{marginBottom: 28}}>
          <div style={{display: 'inline-block'}}>
            <KineticText
              lines={[seg.title]}
              fontSize={THEME.sizes.heading}
              fontFamily={THEME.fonts.display}
              color={mood.ink}
              fontWeight={700}
              startFrame={4}
              stagger={2.5}
              align="left"
              letterSpacing={-0.5}
            />
            <div
              style={{
                marginTop: 12,
                width: titleW,
                height: 6,
                borderRadius: 3,
                background: accent,
                transform: `scaleX(${titleDraw})`,
                transformOrigin: 'left center',
              }}
            />
          </div>
        </div>
      ) : null}
      <div style={{display: 'flex', gap: 48, alignItems: 'stretch', flex: 1, minHeight: 0}}>
        <div style={{flex: '1 1 62%', minWidth: 0, position: 'relative'}}>
          <ResponsiveContainer width="100%" height="100%">
            {kind === 'bar' ? (
              <BarChart data={barData} margin={{top: 20, right: 30, left: 20, bottom: 40}}>
                <CartesianGrid stroke={mood.border} vertical={false} />
                {legendNode}
                <XAxis
                  dataKey="x"
                  tick={axisStyle}
                  stroke={mood.muted}
                  label={
                    cd.x_label
                      ? {value: cd.x_label, position: 'bottom', fill: mood.muted, fontSize: 24, fontFamily: THEME.fonts.body}
                      : undefined
                  }
                />
                <YAxis
                  tick={axisStyle}
                  stroke={mood.muted}
                  domain={[0, niceMax]}
                  allowDataOverflow
                  label={
                    cd.y_label
                      ? {value: cd.y_label, angle: -90, position: 'insideLeft', fill: mood.muted, fontSize: 24, fontFamily: THEME.fonts.body}
                      : undefined
                  }
                />
                <Tooltip cursor={false} contentStyle={{display: 'none'}} />
                {cd.series.map((s, si) => (
                  <Bar key={si} dataKey={`s${si}`} name={s.name} fill={seriesColor(si)} isAnimationActive={false} radius={[6, 6, 0, 0]} />
                ))}
              </BarChart>
            ) : (
              <LineChart data={data} margin={{top: 20, right: 30, left: 20, bottom: 40}}>
                <CartesianGrid stroke={mood.border} vertical={false} />
                {legendNode}
                <XAxis
                  dataKey="x"
                  tick={axisStyle}
                  stroke={mood.muted}
                  label={
                    cd.x_label
                      ? {value: cd.x_label, position: 'bottom', fill: mood.muted, fontSize: 24, fontFamily: THEME.fonts.body}
                      : undefined
                  }
                />
                <YAxis
                  tick={axisStyle}
                  stroke={mood.muted}
                  domain={[0, niceMax]}
                  allowDataOverflow
                  label={
                    cd.y_label
                      ? {value: cd.y_label, angle: -90, position: 'insideLeft', fill: mood.muted, fontSize: 24, fontFamily: THEME.fonts.body}
                      : undefined
                  }
                />
                <Tooltip cursor={false} contentStyle={{display: 'none'}} />
                {cd.series.map((s, si) => {
                  const p = progress[si];
                  return (
                    <Line
                      key={si}
                      type="monotone"
                      dataKey={`s${si}`}
                      name={s.name}
                      stroke={seriesColor(si)}
                      strokeWidth={5}
                      dot={{r: 5, fill: seriesColor(si)}}
                      isAnimationActive={false}
                      strokeOpacity={p > 0 ? 1 : 0}
                      strokeDasharray={4000}
                      strokeDashoffset={4000 * (1 - p)}
                    />
                  );
                })}
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>

        {cd.table && cd.table.length ? (
          <div
            style={{
              flex: '1 1 38%',
              minWidth: 0,
              alignSelf: 'center',
              backgroundColor: mood.surface,
              border: `1px solid ${mood.border}`,
              borderRadius: THEME.radius,
              padding: '8px 16px',
            }}
          >
            <table style={{width: '100%', borderCollapse: 'collapse', color: mood.ink, fontSize: THEME.sizes.caption}}>
              <tbody>
                {cd.table.map((row, ri) => (
                  <tr key={ri} style={{background: 'transparent'}}>
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        style={{
                          padding: '12px 18px',
                          borderBottom: `1px solid ${mood.border}`,
                          fontFamily: ri === 0 ? THEME.fonts.display : THEME.fonts.body,
                          fontWeight: ri === 0 ? 700 : THEME.weights.medium,
                          color: ri === 0 ? accent : mood.ink,
                          textAlign: ci === 0 ? 'left' : 'right',
                        }}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
