// Shared Music Theory Engine for Vocal Mastery Voice Studio
// Covers Voice Ranges, Ear Training (2-, 3-, 4-pitch chords & intervals),
// 2-Octave Scales (all 12 keys x 4 qualities), Arpeggios, Chromatic Scale, and Simon Sings™.

import type { VoiceRangeMode } from '../types';

export interface VoiceRangeConfig {
  id: VoiceRangeMode;
  label: string;
  shortLabel: string;
  description: string;
  baseOctaveMidi: number; // MIDI for C of the primary singing octave (C4=60, C3=48)
  keyboardMinMidi: number;
  keyboardMaxMidi: number;
  safeMinMidi: number;
  safeMaxMidi: number;
}

export const VOICE_RANGES: Record<VoiceRangeMode, VoiceRangeConfig> = {
  treble: {
    id: 'treble',
    label: 'Female / Youth Treble',
    shortLabel: 'Treble (C4–G5)',
    description: 'Higher octave starting around Middle C (C4) for soprano, alto, and youth voices.',
    baseOctaveMidi: 60, // C4
    keyboardMinMidi: 60, // C4
    keyboardMaxMidi: 79, // G5
    safeMinMidi: 57, // A3
    safeMaxMidi: 81, // A5
  },
  changed: {
    id: 'changed',
    label: 'Adult Male / Changed Voice',
    shortLabel: 'Changed (C3–G4)',
    description: 'Lower octave starting around Tenor/Baritone C (C3) for changed male voices.',
    baseOctaveMidi: 48, // C3
    keyboardMinMidi: 48, // C3
    keyboardMaxMidi: 67, // G4
    safeMinMidi: 45, // A2
    safeMaxMidi: 69, // A4
  },
};

export interface KeyDefinition {
  id: string;
  label: string;
  pitchClass: number; // 0=C .. 11=B
}

export const ALL_TWELVE_KEYS: KeyDefinition[] = [
  { id: 'C', label: 'C', pitchClass: 0 },
  { id: 'C#/Db', label: 'C♯ / D♭', pitchClass: 1 },
  { id: 'D', label: 'D', pitchClass: 2 },
  { id: 'D#/Eb', label: 'D♯ / E♭', pitchClass: 3 },
  { id: 'E', label: 'E', pitchClass: 4 },
  { id: 'F', label: 'F', pitchClass: 5 },
  { id: 'F#/Gb', label: 'F♯ / G♭', pitchClass: 6 },
  { id: 'G', label: 'G', pitchClass: 7 },
  { id: 'G#/Ab', label: 'G♯ / A♭', pitchClass: 8 },
  { id: 'A', label: 'A', pitchClass: 9 },
  { id: 'A#/Bb', label: 'A♯ / B♭', pitchClass: 10 },
  { id: 'B', label: 'B', pitchClass: 11 },
];

export type ScaleQuality = 'major' | 'natural_minor' | 'harmonic_minor' | 'melodic_minor';

export interface ScaleDefinition {
  id: ScaleQuality;
  label: string;
  shortLabel: string;
  ascendingIntervals: number[]; // 15 notes (2 full octaves, 0..24)
  descendingIntervals: number[]; // 15 notes (24..0)
}

export const SCALE_DEFINITIONS: Record<ScaleQuality, ScaleDefinition> = {
  major: {
    id: 'major',
    label: 'Major Scale (2 Octaves)',
    shortLabel: 'Major',
    ascendingIntervals: [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24],
    descendingIntervals: [24, 23, 21, 19, 17, 16, 14, 12, 11, 9, 7, 5, 4, 2, 0],
  },
  natural_minor: {
    id: 'natural_minor',
    label: 'Natural Minor Scale (2 Octaves)',
    shortLabel: 'Natural Minor',
    ascendingIntervals: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 20, 22, 24],
    descendingIntervals: [24, 22, 20, 19, 17, 15, 14, 12, 10, 8, 7, 5, 3, 2, 0],
  },
  harmonic_minor: {
    id: 'harmonic_minor',
    label: 'Harmonic Minor Scale (2 Octaves)',
    shortLabel: 'Harmonic Minor',
    ascendingIntervals: [0, 2, 3, 5, 7, 8, 11, 12, 14, 15, 17, 19, 20, 23, 24],
    descendingIntervals: [24, 23, 20, 19, 17, 15, 14, 12, 11, 8, 7, 5, 3, 2, 0],
  },
  melodic_minor: {
    id: 'melodic_minor',
    label: 'Melodic Minor Scale (2 Octaves)',
    shortLabel: 'Melodic Minor',
    ascendingIntervals: [0, 2, 3, 5, 7, 9, 11, 12, 14, 15, 17, 19, 21, 23, 24],
    // Classical melodic minor lowers the 7th and 6th when descending
    descendingIntervals: [24, 22, 20, 19, 17, 15, 14, 12, 10, 8, 7, 5, 3, 2, 0],
  },
};

export type ArpeggioQuality = 'major' | 'minor';

export const ARPEGGIO_PATTERNS: Record<ArpeggioQuality, { label: string; ascending: number[]; descending: number[] }> = {
  major: {
    label: 'Major Arpeggio (2 Octaves)',
    ascending: [0, 4, 7, 12, 16, 19, 24],
    descending: [24, 19, 16, 12, 7, 4, 0],
  },
  minor: {
    label: 'Minor Arpeggio (2 Octaves)',
    ascending: [0, 3, 7, 12, 15, 19, 24],
    descending: [24, 19, 15, 12, 7, 3, 0],
  },
};

export function getChromaticScale(rootMidi: number, direction: 'ascending' | 'descending'): number[] {
  const steps = Array.from({ length: 13 }, (_, i) => i);
  return direction === 'ascending'
    ? steps.map((s) => rootMidi + s)
    : steps.slice().reverse().map((s) => rootMidi + s);
}

/**
 * Keeps the starting tonic comfortably singable for a 2-octave scale in the selected voice range.
 */
export function getTonicMidiForRange(pitchClass: number, voiceRange: VoiceRangeMode): number {
  const base = VOICE_RANGES[voiceRange].baseOctaveMidi;
  // For 2-octave scales, keep roots below G inside the lower octave of the range so the top doesn't scream too high.
  let tonic = base + pitchClass;
  if (pitchClass >= 7) {
    tonic -= 12;
  }
  return tonic;
}

export function getEarTrainingRootMidi(voiceRange: VoiceRangeMode): number {
  const base = VOICE_RANGES[voiceRange].baseOctaveMidi;
  // Choose a comfortable tonic near the lower-middle of the singer's octave (C..F)
  const offset = Math.floor(Math.random() * 6); // 0..5 (C, C#, D, Eb, E, F)
  return base + offset;
}

// --- Ear Training Banks (Always 6 dropdown options per prompt!) ---

export type EarCombinationType = '2_pitch' | '3_pitch' | '4_pitch';

export interface EarPatternDef {
  id: string;
  label: string;
  shortLabel: string;
  semitones: number[];
  topDegreeLabel: string; // Shown in Descending Part B ("Given note is the 5th")
  description: string;
}

export const INTERVAL_2_PITCH_BANK: EarPatternDef[] = [
  { id: 'm2', label: 'Minor 2nd', shortLabel: 'm2', semitones: [0, 1], topDegreeLabel: '♭2nd', description: 'Half step (1 semitone)' },
  { id: 'M2', label: 'Major 2nd', shortLabel: 'M2', semitones: [0, 2], topDegreeLabel: '2nd', description: 'Whole step (2 semitones)' },
  { id: 'm3', label: 'Minor 3rd', shortLabel: 'm3', semitones: [0, 3], topDegreeLabel: '♭3rd', description: '3 semitones' },
  { id: 'M3', label: 'Major 3rd', shortLabel: 'M3', semitones: [0, 4], topDegreeLabel: '3rd', description: '4 semitones' },
  { id: 'P4', label: 'Perfect 4th', shortLabel: 'P4', semitones: [0, 5], topDegreeLabel: '4th', description: '5 semitones' },
  { id: 'TT', label: 'Tritone (Aug 4th / Dim 5th)', shortLabel: 'TT', semitones: [0, 6], topDegreeLabel: '♯4th / ♭5th', description: '6 semitones' },
  { id: 'P5', label: 'Perfect 5th', shortLabel: 'P5', semitones: [0, 7], topDegreeLabel: '5th', description: '7 semitones' },
  { id: 'm6', label: 'Minor 6th', shortLabel: 'm6', semitones: [0, 8], topDegreeLabel: '♭6th', description: '8 semitones' },
  { id: 'M6', label: 'Major 6th', shortLabel: 'M6', semitones: [0, 9], topDegreeLabel: '6th', description: '9 semitones' },
  { id: 'm7', label: 'Minor 7th', shortLabel: 'm7', semitones: [0, 10], topDegreeLabel: '♭7th', description: '10 semitones' },
  { id: 'M7', label: 'Major 7th', shortLabel: 'M7', semitones: [0, 11], topDegreeLabel: '7th', description: '11 semitones' },
  { id: 'P8', label: 'Perfect Octave', shortLabel: 'P8', semitones: [0, 12], topDegreeLabel: '8ve (Top Tonic)', description: '12 semitones' },
];

export const CHORD_3_PITCH_BANK: EarPatternDef[] = [
  { id: 'maj', label: 'Major Triad', shortLabel: 'Maj', semitones: [0, 4, 7], topDegreeLabel: '5th', description: 'Bright & stable (1–3–5)' },
  { id: 'min', label: 'Minor Triad', shortLabel: 'Min', semitones: [0, 3, 7], topDegreeLabel: '5th', description: 'Warm & lyrical (1–♭3–5)' },
  { id: 'dim', label: 'Diminished Triad', shortLabel: 'Dim', semitones: [0, 3, 6], topDegreeLabel: '♭5th', description: 'Tense & narrow (1–♭3–♭5)' },
  { id: 'aug', label: 'Augmented Triad', shortLabel: 'Aug', semitones: [0, 4, 8], topDegreeLabel: '♯5th', description: 'Dreamy & wide (1–3–♯5)' },
  { id: 'sus2', label: 'Suspended 2nd (sus2)', shortLabel: 'sus2', semitones: [0, 2, 7], topDegreeLabel: '5th', description: 'Open & floating (1–2–5)' },
  { id: 'sus4', label: 'Suspended 4th (sus4)', shortLabel: 'sus4', semitones: [0, 5, 7], topDegreeLabel: '5th', description: 'Pulls down to 3 (1–4–5)' },
];

export const CHORD_4_PITCH_BANK: EarPatternDef[] = [
  { id: 'maj7', label: 'Major 7th Chord (7th)', shortLabel: 'Maj7', semitones: [0, 4, 7, 11], topDegreeLabel: '7th', description: 'Lush jazz 7th (1–3–5–7)' },
  { id: 'dom7', label: 'Dominant 7th Chord (7th)', shortLabel: 'Dom7', semitones: [0, 4, 7, 10], topDegreeLabel: '♭7th', description: 'Bluesy resolving 7th (1–3–5–♭7)' },
  { id: 'min7', label: 'Minor 7th Chord (7th)', shortLabel: 'Min7', semitones: [0, 3, 7, 10], topDegreeLabel: '♭7th', description: 'Smooth minor 7th (1–♭3–5–♭7)' },
  { id: 'maj9', label: 'Major 9th Chord (9th)', shortLabel: 'Maj9', semitones: [0, 4, 11, 14], topDegreeLabel: '9th', description: 'Wide shimmering 9th (1–3–7–9)' },
  { id: 'dom9', label: 'Dominant 9th Chord (9th)', shortLabel: 'Dom9', semitones: [0, 4, 10, 14], topDegreeLabel: '9th', description: 'Soulful dominant 9th (1–3–♭7–9)' },
  { id: 'min9', label: 'Minor 9th Chord (9th)', shortLabel: 'Min9', semitones: [0, 3, 10, 14], topDegreeLabel: '9th', description: 'Expressive minor 9th (1–♭3–♭7–9)' },
];

export function getBankForCombination(combo: EarCombinationType): EarPatternDef[] {
  if (combo === '2_pitch') return INTERVAL_2_PITCH_BANK;
  if (combo === '3_pitch') return CHORD_3_PITCH_BANK;
  return CHORD_4_PITCH_BANK;
}

export interface EarQuizQuestion {
  comboType: EarCombinationType;
  answer: EarPatternDef;
  options: EarPatternDef[]; // Always exactly 6 options
  rootMidi: number;
  midis: number[]; // Ascending from rootMidi
  descendingMidis: number[]; // Descending from top note
}

export function generateEarQuizQuestion(
  comboType: EarCombinationType,
  voiceRange: VoiceRangeMode
): EarQuizQuestion {
  const bank = getBankForCombination(comboType);
  const answer = bank[Math.floor(Math.random() * bank.length)];

  // Ensure exactly 6 dropdown options containing the correct answer
  let options: EarPatternDef[];
  if (bank.length === 6) {
    options = bank.slice();
  } else {
    const distractors = bank.filter((item) => item.id !== answer.id).slice();
    // Shuffle distractors
    for (let i = distractors.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [distractors[i], distractors[j]] = [distractors[j], distractors[i]];
    }
    options = [answer, ...distractors.slice(0, 5)].sort(
      (a, b) => a.semitones[a.semitones.length - 1] - b.semitones[b.semitones.length - 1]
    );
  }

  const rootMidi = getEarTrainingRootMidi(voiceRange);
  const midis = answer.semitones.map((s) => rootMidi + s);
  const descendingMidis = midis.slice().reverse();

  return {
    comboType,
    answer,
    options,
    rootMidi,
    midis,
    descendingMidis,
  };
}

// --- Simon Sings™ Generator ---

export type SimonDifficulty = 'easy' | 'medium' | 'hard';

export const SIMON_MAX_NOTES = 10;
export const SIMON_MAX_REPLAYS = 5;

const MAJOR_SCALE_OFFSETS = [0, 2, 4, 5, 7, 9, 11, 12];

export function pickNextSimonNote(
  existing: number[],
  difficulty: SimonDifficulty,
  voiceRange: VoiceRangeMode
): number {
  const cfg = VOICE_RANGES[voiceRange];
  const minMidi = cfg.safeMinMidi;
  const maxMidi = cfg.safeMaxMidi;

  if (existing.length === 0) {
    // First note comfortably in the middle of the selected range
    const startOffsets = [0, 2, 4, 5, 7];
    return cfg.baseOctaveMidi + startOffsets[Math.floor(Math.random() * startOffsets.length)];
  }

  const prev = existing[existing.length - 1];
  const base = cfg.baseOctaveMidi;

  let candidates: number[] = [];

  if (difficulty === 'easy') {
    // Simple intervals inside the major scale within comfortable octave
    for (const off of MAJOR_SCALE_OFFSETS) {
      const m = base + off;
      if (m !== prev && Math.abs(m - prev) <= 7 && m >= minMidi && m <= maxMidi) {
        candidates.push(m);
      }
    }
    // Also allow upper major 2nd / 3rd
    for (const extra of [base + 14, base - 1]) {
      if (extra !== prev && Math.abs(extra - prev) <= 5 && extra >= minMidi && extra <= maxMidi) {
        candidates.push(extra);
      }
    }
  } else if (difficulty === 'medium') {
    // Wider diatonic, minor, and chromatic leaps (up to octave)
    const leaps = [-12, -9, -8, -7, -6, -5, -4, -3, -2, 2, 3, 4, 5, 6, 7, 8, 9, 12];
    candidates = leaps
      .map((l) => prev + l)
      .filter((m) => m >= minMidi && m <= maxMidi);
  } else {
    // Hard / Atonal: Tritones (6), 7ths (10, 11), 9ths (13, 14), 11ths (17)
    const atonalLeaps = [-17, -14, -13, -11, -10, -6, 6, 10, 11, 13, 14, 17];
    candidates = atonalLeaps
      .map((l) => prev + l)
      .filter((m) => m >= minMidi && m <= maxMidi);
    // Avoid immediate chromatic repeat of prior 2 notes for richer atonal contour
    const filtered = candidates.filter((m) => m !== existing[existing.length - 2]);
    if (filtered.length > 0) candidates = filtered;
  }

  if (candidates.length === 0) {
    // Safe fallback inside range
    const fallback = prev > base + 6 ? prev - 6 : prev + 6;
    return Math.max(minMidi, Math.min(maxMidi, fallback));
  }
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function getIntervalDescription(aMidi: number, bMidi: number): string {
  const diff = Math.abs(bMidi - aMidi);
  const dir = bMidi >= aMidi ? '↑' : '↓';
  const names: Record<number, string> = {
    0: 'Unison',
    1: 'm2',
    2: 'M2',
    3: 'm3',
    4: 'M3',
    5: 'P4',
    6: 'Tritone',
    7: 'P5',
    8: 'm6',
    9: 'M6',
    10: 'm7',
    11: 'M7',
    12: 'Octave',
    13: 'm9',
    14: 'M9',
    15: 'm10',
    16: 'M10',
    17: 'P11',
  };
  return `${dir} ${names[diff] || `${diff} st`}`;
}

export function scorePercentToGrade(scorePercent: number): string {
  if (scorePercent >= 97) return 'A+';
  if (scorePercent >= 93) return 'A';
  if (scorePercent >= 90) return 'A-';
  if (scorePercent >= 87) return 'B+';
  if (scorePercent >= 83) return 'B';
  if (scorePercent >= 80) return 'B-';
  if (scorePercent >= 77) return 'C+';
  if (scorePercent >= 73) return 'C';
  if (scorePercent >= 70) return 'C-';
  if (scorePercent >= 60) return 'D';
  return 'F';
}

/**
 * Checks if a sung MIDI float matches the target MIDI note.
 * Allows +/- octave error option = false by default so singers match the true register!
 */
export function isSungPitchCorrect(sungMidiFloat: number, targetMidi: number, toleranceSemitones = 0.65): boolean {
  return Math.abs(sungMidiFloat - targetMidi) <= toleranceSemitones;
}
