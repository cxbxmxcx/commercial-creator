import React from 'react';
import {AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Meta, Shot} from '../types';
import {THEME} from '../theme';
import {useMood} from '../MoodContext';
import {SPRING_SETTLE} from '../lib/motion';
import {DEPTHS, seedFrom} from '../lib/parallax';
import {AtmosphereField, ForegroundAccents, useParallaxCamera} from './ParallaxRig';

// =============================================================================
// CompositeHero — the 2.5D MULTIPLANE hero shot (layers at depth-scaled rates).
// =============================================================================
// Evolution of the static 3D-on-2D composite: ONE virtual camera per shot
// (lib/parallax) drives every layer, so flat 2D layers + the photoreal cutout
// read as almost-3D space:
//   * L-field (DEPTHS.field): drawn atmosphere blobs behind the hero — barely move.
//   * L-hero  (DEPTHS.hero):  the transparent-PNG hero + its contact shadow —
//                             the star of the move (translate + zoom).
//   * L-fore  (DEPTHS.fore):  soft blurred accent shapes sweeping past FASTEST,
//                             in front — the layer that sells the depth.
// The mood Substrate stays pinned behind (painted by MomentScene); the mood
// grade (CinematicGrade) fuses everything on top. The camera's zoom replaces
// the old single-plane Ken-Burns push. kenburns.start/end_scale still steer the
// push amount when the director set them.
//
// Used for image shots flagged shot.hero (a transparent cutout). A non-hero
// image shot still renders full-bleed via ImageKenBurnsScene. Missing image ->
// graceful placeholder. Deterministic (camera is a pure fn of frame + shot id).

export const CompositeHero: React.FC<{shot: Shot; meta: Meta}> = ({shot, meta}) => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  const mood = useMood();
  const accent = shot.accent || mood.accent;
  const hasImg = !!(shot.image_path && shot.image_path.trim().length > 0);

  // Camera: zoom span derives from the director's Ken-Burns scales when present.
  const startScale = shot.kenburns?.start_scale ?? 1.04;
  const endScale = shot.kenburns?.end_scale ?? 1.14;
  const seed = seedFrom(shot.id);
  const cam = useParallaxCamera(seed, {zoom: Math.max(0.04, endScale - startScale), travel: 34});

  // Settle-in entrance for the hero itself.
  const s = spring({frame, fps: meta?.fps ?? 30, config: SPRING_SETTLE});
  const enter = interpolate(s, [0, 1], [0.92, 1]);
  const opacity = interpolate(frame, [0, 14], [0, 1], {extrapolateRight: 'clamp'});

  if (!hasImg) {
    return (
      <AbsoluteFill style={{justifyContent: 'center', alignItems: 'center', fontFamily: THEME.fonts.body}}>
        <div style={{color: mood.muted, fontSize: THEME.sizes.caption, fontWeight: THEME.weights.bold, textTransform: 'uppercase', letterSpacing: 4}}>
          Hero pending
        </div>
        <div style={{color: mood.ink2, fontSize: 40, fontWeight: THEME.weights.medium, maxWidth: 1200, textAlign: 'center', marginTop: 20}}>
          {shot.image_prompt || ''}
        </div>
      </AbsoluteFill>
    );
  }

  // Hero footprint: contained, ~66% of frame height, centered on a slightly
  // right-of-center power point and vertically a touch above the optical centre.
  const HERO_H = height * 0.66;
  const HERO_W = width * 0.62;
  const cx = width * 0.54; // off-center right
  const cy = height * 0.46;

  // Hero-depth camera motion (the hero div is positioned, not full-bleed, so we
  // apply the depth transform to its wrapper directly).
  const heroTx = -cam.x * DEPTHS.hero;
  const heroTy = -cam.y * DEPTHS.hero;
  const heroScale = (1 + (cam.zoom - 1) * DEPTHS.hero) * startScale * enter;

  // Contact shadow on the ground beneath the hero footprint. It rides slightly
  // shallower than the hero (attached to the ground plane) and only follows the
  // horizontal move, so the hero appears to float above it.
  const shadowW = HERO_W * 0.52;
  const shadowH = HERO_H * 0.085;
  const shadowY = cy + HERO_H * 0.40;
  const shadowDepth = DEPTHS.hero * 0.8;

  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      {/* L-field: drawn atmosphere behind the hero */}
      <AtmosphereField cam={cam} depth={DEPTHS.field} seed={seed} />

      {/* soft ground contact shadow */}
      <div
        style={{
          position: 'absolute',
          left: cx - shadowW / 2,
          top: shadowY - shadowH / 2,
          width: shadowW,
          height: shadowH,
          borderRadius: '50%',
          background: `radial-gradient(ellipse at center, rgba(0,0,0,${mood.dark ? 0.55 : 0.34}) 0%, rgba(0,0,0,0) 70%)`,
          filter: 'blur(14px)',
          opacity: opacity * cam.zoom, // grows with the push
          transform: `translate(${(-cam.x * shadowDepth).toFixed(2)}px, 0px) scale(${(1 + (cam.zoom - 1) * shadowDepth).toFixed(4)})`,
        }}
      />

      {/* L-hero: the photoreal 3D cutout; drop-shadow follows its alpha */}
      <div
        style={{
          position: 'absolute',
          left: cx - HERO_W / 2,
          top: cy - HERO_H / 2,
          width: HERO_W,
          height: HERO_H,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity,
          transform: `translate(${heroTx.toFixed(2)}px, ${heroTy.toFixed(2)}px) scale(${heroScale.toFixed(4)})`,
          transformOrigin: 'center center',
        }}
      >
        <Img
          src={staticFile(shot.image_path as string)}
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            objectFit: 'contain',
            // Edge-integration: a soft shape shadow + a faint accent rim glow.
            filter: `drop-shadow(0 22px 34px rgba(0,0,0,${mood.dark ? 0.5 : 0.32})) drop-shadow(0 0 2px ${accent}55)`,
            willChange: 'transform',
          }}
        />
      </div>

      {/* L-fore: accents sweeping past in front — fastest layer */}
      <ForegroundAccents cam={cam} depth={DEPTHS.fore} seed={seed} />
    </AbsoluteFill>
  );
};
