import React from 'react';
import {AbsoluteFill} from 'remotion';
import {useMood} from '../MoodContext';

// =============================================================================
// Substrate — L0: the flat, matte, QUIET 2D ground in the active mood.
// =============================================================================
// "A quiet color field in the active mood, almost no detail." This replaces the
// organic drifting backdrop: the 3D-on-2D style needs the 2D base to stay calm so
// the photoreal heroes pop. Just the mood ground + a soft radial lift to its second
// tone (a touch of depth, no texture — grain/vignette come from CinematicGrade).
// Reads the active mood via context; must be rendered inside a <MoodProvider>.

export const Substrate: React.FC = () => {
  const mood = useMood();
  return (
    <AbsoluteFill style={{backgroundColor: mood.substrate}}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(125% 105% at 50% 36%, ${mood.substrate2} 0%, ${mood.substrate} 68%)`,
        }}
      />
    </AbsoluteFill>
  );
};
