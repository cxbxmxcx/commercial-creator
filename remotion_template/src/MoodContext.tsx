import React, {createContext, useContext} from 'react';
import {Mood, resolveMood, DEFAULT_MOOD, moodAccent} from './moods';

// =============================================================================
// MoodContext — the ACTIVE mood for everything inside a moment.
// =============================================================================
// Each MomentScene (and GraphicsEval) wraps its content in <MoodProvider mood={..}>;
// every component reads the resolved Mood via useMood() and draws in that mood's
// ink / line / accent on its substrate. A video cuts between registers per beat
// simply because each moment provides its own mood. Defaults to lab_daylight when
// no provider/mood is set, so anything rendered outside a provider still works.

const MoodCtx = createContext<Mood>(resolveMood(DEFAULT_MOOD));

export const MoodProvider: React.FC<{mood?: string | null; children: React.ReactNode}> = ({
  mood,
  children,
}) => <MoodCtx.Provider value={resolveMood(mood)}>{children}</MoodCtx.Provider>;

export const useMood = (): Mood => useContext(MoodCtx);

// Convenience: the Nth ordered accent within the active mood.
export const useMoodAccent = (): ((i: number) => string) => {
  const mood = useMood();
  return (i: number) => moodAccent(mood, i);
};
