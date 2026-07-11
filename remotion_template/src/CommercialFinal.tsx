import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  OffthreadVideo,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {THEME} from './theme';

// =============================================================================
// CommercialFinal — the OVERLAY pass for Commercial Creator (M5).
// =============================================================================
// Takes the fully MIXED cut (video + SFX + music bed + VO) and burns in the
// brand layer the video model must never render (garbled text): 1-4 word beat
// caption chips, and the CTA END CARD over the last seconds. Registered in
// Root.tsx with calculateMetadata (duration comes from props).
//
// Props (commercial_props.json):
//   video: 'videos/<file>.mp4'   (staged into public/ by overlay.py)
//   duration_s, fps?, width?, height?
//   captions: [{text, t_start_s, t_end_s}]           1-4 word labels
//   end_card: {headline, cta, sub?, bg?, accent?, ink?, duration_s?}

export type CommercialFinalProps = {
  video: string;
  duration_s: number;
  captions?: {text: string; t_start_s: number; t_end_s: number; kicker?: string}[];
  // theme-derived overlay palette (themes.py OVERLAY_PALETTES)
  palette?: {bg?: string; accent?: string; ink?: string; kicker_ink?: string};
  end_card?: {
    minimal?: boolean;
    headline: string;
    cta: string;
    sub?: string;
    bg?: string;
    accent?: string;
    ink?: string;
    duration_s?: number;
  };
};

export const CommercialFinal: React.FC<CommercialFinalProps> = ({
  video,
  duration_s,
  captions = [],
  palette,
  end_card,
}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const t = frame / fps;

  const ecDur = end_card ? (end_card.duration_s ?? 3) : 0;
  const ecStart = Math.max(0, duration_s - ecDur);
  const ecIn = end_card
    ? interpolate(t, [ecStart, ecStart + 0.5], [0, 1],
                  {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
    : 0;
  const ecSpring = end_card
    ? spring({frame: Math.max(0, frame - Math.round(ecStart * fps)), fps,
              config: {damping: 14, mass: 0.8, stiffness: 130}})
    : 0;

  const bg = end_card?.bg ?? '#14213D';
  const accent = end_card?.accent ?? '#E8603C';
  const ink = end_card?.ink ?? '#FFFFFF';

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      <OffthreadVideo src={staticFile(video)} style={{width, height}} />

      {/* PROFESSIONAL LOWER THIRDS — theme-styled two-tier block: an accent
          tab wipes in, the bar slides from the left with a masked text
          reveal, kicker line above the main label. Broadcast idiom, not a
          floating chip. */}
      {captions.map((c, i) => {
        if (!c.text || t < c.t_start_s || t > c.t_end_s) return null;
        const p = palette ?? {};
        const barBg = p.bg ?? 'rgba(16,18,24,0.88)';
        const barAccent = p.accent ?? accent;
        const barInk = p.ink ?? '#FFFFFF';
        const kickerInk = p.kicker_ink ?? barAccent;
        const local = t - c.t_start_s;
        // staged entrance: tab wipes (0-0.18s), bar slides+reveals (0.1-0.45s)
        const tabIn = interpolate(local, [0, 0.18], [0, 1],
                                  {extrapolateRight: 'clamp'});
        const barIn = interpolate(local, [0.1, 0.45], [0, 1],
                                  {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
        const ease = 1 - Math.pow(1 - barIn, 3); // cubic out
        const outO = interpolate(t, [c.t_end_s - 0.3, c.t_end_s], [1, 0],
                                 {extrapolateLeft: 'clamp'});
        const slide = (1 - ease) * -36;
        return (
          <div key={i}
            style={{
              position: 'absolute', left: 64, bottom: 56,
              opacity: Math.min(1, tabIn * 2) * outO * (1 - ecIn),
              transform: `translateX(${slide}px)`,
              display: 'flex', alignItems: 'stretch',
              filter: 'drop-shadow(0 6px 18px rgba(0,0,0,0.45))',
            }}>
            {/* accent tab */}
            <div style={{width: 7, borderRadius: '3px 0 0 3px',
                         background: barAccent,
                         transform: `scaleY(${tabIn})`,
                         transformOrigin: 'bottom'}} />
            {/* text block with masked reveal */}
            <div style={{background: barBg, padding: '12px 26px 13px 18px',
                         borderRadius: '0 6px 6px 0', overflow: 'hidden'}}>
              <div style={{clipPath: `inset(0 ${(1 - ease) * 100}% 0 0)`}}>
                {c.kicker ? (
                  <div style={{color: kickerInk, fontFamily: THEME.fonts.body,
                               fontSize: 17, fontWeight: 700,
                               letterSpacing: 2.2, textTransform: 'uppercase',
                               marginBottom: 3}}>
                    {c.kicker}
                  </div>
                ) : null}
                <div style={{color: barInk, fontFamily: THEME.fonts.display,
                             fontSize: 33, fontWeight: 700,
                             letterSpacing: 0.2, lineHeight: 1.1,
                             whiteSpace: 'nowrap'}}>
                  {c.text}
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {/* CTA end card — fades over the final shot, brand-colored.
          minimal (cinematic presentation): film-title treatment — wide
          tracking, thin accent rule, understated CTA line, no pill. */}
      {end_card && end_card.minimal ? (
        <AbsoluteFill
          style={{
            opacity: ecIn, background: bg,
            justifyContent: 'center', alignItems: 'center',
          }}>
          <div style={{textAlign: 'center', transform: `scale(${0.96 + 0.04 * ecSpring})`}}>
            <div style={{color: ink, fontFamily: THEME.fonts.display,
                         fontSize: 74, fontWeight: 500, letterSpacing: 14,
                         textTransform: 'uppercase' as const,
                         maxWidth: 1000, lineHeight: 1.1}}>
              {end_card.headline}
            </div>
            <div style={{width: 90, height: 2, background: accent,
                         margin: '26px auto 0', opacity: ecSpring}} />
            {end_card.sub ? (
              <div style={{color: ink, opacity: 0.6, fontFamily: THEME.fonts.body,
                           fontSize: 24, letterSpacing: 3, marginTop: 24,
                           textTransform: 'uppercase' as const}}>
                {end_card.sub}
              </div>
            ) : null}
            <div style={{color: ink, opacity: 0.85, marginTop: 34,
                         fontFamily: THEME.fonts.body, fontSize: 26,
                         letterSpacing: 1.5}}>
              {end_card.cta}
            </div>
          </div>
        </AbsoluteFill>
      ) : end_card ? (
        <AbsoluteFill
          style={{
            opacity: ecIn,
            background: `linear-gradient(160deg, ${bg} 0%, ${bg}F2 60%, ${bg}D9 100%)`,
            justifyContent: 'center', alignItems: 'center',
          }}>
          <div style={{textAlign: 'center', transform: `scale(${0.92 + 0.08 * ecSpring})`}}>
            <div style={{color: ink, fontFamily: THEME.fonts.display,
                         fontSize: 64, fontWeight: 800, letterSpacing: -1,
                         maxWidth: 900, lineHeight: 1.08}}>
              {end_card.headline}
            </div>
            {end_card.sub ? (
              <div style={{color: ink, opacity: 0.75, fontFamily: THEME.fonts.body,
                           fontSize: 28, marginTop: 14}}>
                {end_card.sub}
              </div>
            ) : null}
            <div style={{display: 'inline-block', marginTop: 30,
                         background: accent, color: '#fff', borderRadius: 999,
                         padding: '16px 44px', fontFamily: THEME.fonts.display,
                         fontSize: 32, fontWeight: 700,
                         boxShadow: '0 8px 30px rgba(0,0,0,0.35)'}}>
              {end_card.cta}
            </div>
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
