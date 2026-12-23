// Procedural 16-Bar Sight-Singing Generator (Part C)
// Progresses from C Major (diatonic, ~1 octave) -> Major/Minor keys -> Atonal (no key sig, 2 to 2.5 octaves)
// Supports Female/Youth Treble (Treble Clef) and Adult Male/Changed Low Voice (Bass Clef).

import type { VoiceRangeMode } from '../types';

export interface SightSingingLevelDef {
  level: number;
  id: string;
  title: string;
  keyLabel: string;
  keyRootPc: number; // 0=C .. 11=B
  mode: 'major' | 'minor' | 'atonal';
  keySignatureFifths: number; // positive = sharps, negative = flats, 0 = none
  octaveSpanLabel: string;
  maxSpanSemitones: number;
  description: string;
  recommendedBpm: number;
  trebleMinMidi: number;
  trebleMaxMidi: number;
  changedMinMidi: number;
  changedMaxMidi: number;
}

export const SIGHT_SINGING_LEVELS: SightSingingLevelDef[] = [
  {
    level: 1,
    id: 'lvl1_c_major',
    title: 'Level 1 · C Major (Foundations)',
    keyLabel: 'C Major',
    keyRootPc: 0,
    mode: 'major',
    keySignatureFifths: 0,
    octaveSpanLabel: '~1 Octave',
    maxSpanSemitones: 12,
    description: 'Stepwise diatonic motion with gentle quarter, half, and whole notes in C Major.',
    recommendedBpm: 72,
    trebleMinMidi: 60, // C4
    trebleMaxMidi: 72, // C5
    changedMinMidi: 48, // C3
    changedMaxMidi: 60, // C4
  },
  {
    level: 2,
    id: 'lvl2_g_major',
    title: 'Level 2 · G Major (1 Sharp)',
    keyLabel: 'G Major',
    keyRootPc: 7,
    mode: 'major',
    keySignatureFifths: 1,
    octaveSpanLabel: '~1.2 Octaves',
    maxSpanSemitones: 14,
    description: 'Introduces F♯ key signature, tonic triad skips, and light eighth-note pairs.',
    recommendedBpm: 76,
    trebleMinMidi: 62, // D4
    trebleMaxMidi: 76, // E5
    changedMinMidi: 50, // D3
    changedMaxMidi: 64, // E4
  },
  {
    level: 3,
    id: 'lvl3_f_major',
    title: 'Level 3 · F Major (1 Flat)',
    keyLabel: 'F Major',
    keyRootPc: 5,
    mode: 'major',
    keySignatureFifths: -1,
    octaveSpanLabel: '~1.4 Octaves',
    maxSpanSemitones: 17,
    description: 'Flat key signature with B♭, wider fourth/fifth leaps, and dotted rhythms.',
    recommendedBpm: 80,
    trebleMinMidi: 60, // C4
    trebleMaxMidi: 77, // F5
    changedMinMidi: 48, // C3
    changedMaxMidi: 65, // F4
  },
  {
    level: 4,
    id: 'lvl4_a_minor',
    title: 'Level 4 · A Minor (Harmonic Leading Tones)',
    keyLabel: 'A Minor',
    keyRootPc: 9,
    mode: 'minor',
    keySignatureFifths: 0,
    octaveSpanLabel: '~1.7 Octaves',
    maxSpanSemitones: 20,
    description: 'Expressive minor phrasing introducing raised G♯ leading tones and sixth leaps.',
    recommendedBpm: 80,
    trebleMinMidi: 57, // A3
    trebleMaxMidi: 77, // F5
    changedMinMidi: 45, // A2
    changedMaxMidi: 65, // F4
  },
  {
    level: 5,
    id: 'lvl5_d_minor',
    title: 'Level 5 · D Minor (1 Flat · Minor)',
    keyLabel: 'D Minor',
    keyRootPc: 2,
    mode: 'minor',
    keySignatureFifths: -1,
    octaveSpanLabel: '~2 Octaves',
    maxSpanSemitones: 24,
    description: 'Minor key with B♭, C♯ leading tones, flowing eighth-note contours, and 2-octave reach.',
    recommendedBpm: 84,
    trebleMinMidi: 58, // Bb3
    trebleMaxMidi: 82, // Bb5
    changedMinMidi: 45, // A2
    changedMaxMidi: 69, // A4
  },
  {
    level: 6,
    id: 'lvl6_atonal_2oct',
    title: 'Level 6 · Atonal (No Key Signature · 2 Octaves)',
    keyLabel: 'Atonal (No Key Sig)',
    keyRootPc: 0,
    mode: 'atonal',
    keySignatureFifths: 0,
    octaveSpanLabel: '2 Octaves',
    maxSpanSemitones: 24,
    description: 'No key signature. Chromatic accidentals, tritones, 7ths, and 9ths across 2 full octaves.',
    recommendedBpm: 76,
    trebleMinMidi: 57, // A3
    trebleMaxMidi: 81, // A5
    changedMinMidi: 43, // G2
    changedMaxMidi: 67, // G4
  },
  {
    level: 7,
    id: 'lvl7_atonal_master',
    title: 'Level 7 · Master Atonal (No Key Sig · 2.5 Octaves)',
    keyLabel: 'Master Atonal',
    keyRootPc: 0,
    mode: 'atonal',
    keySignatureFifths: 0,
    octaveSpanLabel: '2–2.5 Octaves',
    maxSpanSemitones: 30,
    description: 'Conservatory-level atonal sight-reading spanning 2.5 octaves with wide dissonant leaps.',
    recommendedBpm: 72,
    trebleMinMidi: 55, // G3 (196 Hz - within mic range)
    trebleMaxMidi: 84, // C6 (1046 Hz - within mic range <= 1100 Hz)
    changedMinMidi: 40, // E2 (82.4 Hz - within mic range >= 75 Hz)
    changedMaxMidi: 70, // Bb4 (466 Hz)
  },
];

export type AccidentalSymbol = '' | '#' | 'b' | 'n';

export interface SightSingingNote {
  index: number;
  measure: number; // 0..15 (16 bars total)
  beatInMeasure: number; // 0..3.5
  startBeat: number; // 0..63.5
  durationBeats: number; // 0.5, 1, 1.5, 2, 3, or 4
  midi: number;
  diatonicStep: number; // steps from bottom line of target clef (treble: E4=0, bass: G2=0)
  accidentalToDisplay: AccidentalSymbol;
  letter: string; // 'C'..'B'
  octave: number;
  isBarDownbeat: boolean;
}

export interface SightSingingExcerpt {
  id: string;
  levelDef: SightSingingLevelDef;
  voiceRange: VoiceRangeMode;
  clef: 'treble' | 'bass';
  measures: number; // Always 16
  beatsPerMeasure: number; // Always 4
  totalBeats: number; // Always 64
  orientationRootMidi: number; // Tonic MIDI for "Play Key Triad & Bass Note"
  isMinor: boolean;
  notes: SightSingingNote[];
}

// Natural pitch class -> diatonic index within octave (C=0, D=1, E=2, F=3, G=4, A=5, B=6)
const LETTERS_SHARP: { letter: string; diat: number; acc: AccidentalSymbol }[] = [
  { letter: 'C', diat: 0, acc: '' },
  { letter: 'C', diat: 0, acc: '#' },
  { letter: 'D', diat: 1, acc: '' },
  { letter: 'D', diat: 1, acc: '#' },
  { letter: 'E', diat: 2, acc: '' },
  { letter: 'F', diat: 3, acc: '' },
  { letter: 'F', diat: 3, acc: '#' },
  { letter: 'G', diat: 4, acc: '' },
  { letter: 'G', diat: 4, acc: '#' },
  { letter: 'A', diat: 5, acc: '' },
  { letter: 'A', diat: 5, acc: '#' },
  { letter: 'B', diat: 6, acc: '' },
];

const LETTERS_FLAT: { letter: string; diat: number; acc: AccidentalSymbol }[] = [
  { letter: 'C', diat: 0, acc: '' },
  { letter: 'D', diat: 1, acc: 'b' },
  { letter: 'D', diat: 1, acc: '' },
  { letter: 'E', diat: 2, acc: 'b' },
  { letter: 'E', diat: 2, acc: '' },
  { letter: 'F', diat: 3, acc: '' },
  { letter: 'G', diat: 4, acc: 'b' },
  { letter: 'G', diat: 4, acc: '' },
  { letter: 'A', diat: 5, acc: 'b' },
  { letter: 'A', diat: 5, acc: '' },
  { letter: 'B', diat: 6, acc: 'b' },
  { letter: 'B', diat: 6, acc: '' },
];

// Key signature accidental map by diatonic letter (sharp=+1, flat=-1)
const KEY_SIG_MAP: Record<number, Record<string, number>> = {
  0: {},
  1: { F: 1 }, // G major (F#)
  2: { F: 1, C: 1 },
  [-1]: { B: -1 }, // F major / D minor (Bb)
  [-2]: { B: -1, E: -1 },
};

// Positions on staff for key signature glyphs (in step offsets from bottom line)
export const TREBLE_SHARP_POSITIONS = [8]; // F5
export const BASS_SHARP_POSITIONS = [6]; // F3
export const TREBLE_FLAT_POSITIONS = [4]; // B4
export const BASS_FLAT_POSITIONS = [2]; // B2

function midiToStaffInfo(
  midi: number,
  clef: 'treble' | 'bass',
  keySignatureFifths: number,
  mode: 'major' | 'minor' | 'atonal',
  measureAccidentalState: Record<number, AccidentalSymbol>
): { diatonicStep: number; accidentalToDisplay: AccidentalSymbol; letter: string; octave: number } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const preferFlats = keySignatureFifths < 0;
  const info = preferFlats ? LETTERS_FLAT[pc] : LETTERS_SHARP[pc];
  // Absolute diatonic index from C0: C4 = 4*7 + 0 = 28
  const absDiat = octave * 7 + info.diat;
  // Bottom line of Treble clef = E4 (absDiat 30); Bass clef = G2 (absDiat 18)
  const bottomLineAbsDiat = clef === 'treble' ? 30 : 18;
  const diatonicStep = absDiat - bottomLineAbsDiat;

  const keySigAcc = mode === 'atonal' ? 0 : KEY_SIG_MAP[keySignatureFifths]?.[info.letter] || 0;
  const noteAccVal = info.acc === '#' ? 1 : info.acc === 'b' ? -1 : 0;

  let needed: AccidentalSymbol = '';
  const prevInMeasure = measureAccidentalState[absDiat];

  if (mode === 'atonal') {
    if (info.acc !== '') {
      needed = prevInMeasure === info.acc ? '' : info.acc;
      measureAccidentalState[absDiat] = info.acc;
    } else if (prevInMeasure && prevInMeasure !== 'n') {
      needed = 'n';
      measureAccidentalState[absDiat] = 'n';
    }
  } else {
    // Tonal key: suppress accidental if covered by key signature
    if (noteAccVal === keySigAcc) {
      if (prevInMeasure && prevInMeasure !== (keySigAcc === 1 ? '#' : keySigAcc === -1 ? 'b' : 'n')) {
        needed = keySigAcc === 1 ? '#' : keySigAcc === -1 ? 'b' : 'n';
        measureAccidentalState[absDiat] = needed;
      }
    } else if (noteAccVal === 1) {
      needed = prevInMeasure === '#' ? '' : '#';
      measureAccidentalState[absDiat] = '#';
    } else if (noteAccVal === -1) {
      needed = prevInMeasure === 'b' ? '' : 'b';
      measureAccidentalState[absDiat] = 'b';
    } else {
      needed = prevInMeasure === 'n' ? '' : 'n';
      measureAccidentalState[absDiat] = 'n';
    }
  }

  return { diatonicStep, accidentalToDisplay: needed, letter: info.letter, octave };
}

function getAllowedScaleMidis(levelDef: SightSingingLevelDef, minMidi: number, maxMidi: number): number[] {
  const result: number[] = [];
  if (levelDef.mode === 'atonal') {
    for (let m = minMidi; m <= maxMidi; m++) result.push(m);
    return result;
  }
  const majorIntervals = [0, 2, 4, 5, 7, 9, 11];
  const minorIntervals = [0, 2, 3, 5, 7, 8, 10, 11]; // includes harmonic raised 7th
  const intervals = levelDef.mode === 'major' ? majorIntervals : minorIntervals;
  const root = levelDef.keyRootPc;
  for (let m = minMidi; m <= maxMidi; m++) {
    const rel = ((m - root) % 12 + 12) % 12;
    if (intervals.includes(rel)) result.push(m);
  }
  return result;
}

// Each bar sums strictly to 4.0 beats
const RHYTHM_PATTERNS_BY_LEVEL: Record<number, number[][]> = {
  1: [
    [1, 1, 1, 1],
    [2, 2],
    [2, 1, 1],
    [1, 1, 2],
    [1, 2, 1],
  ],
  2: [
    [1, 1, 1, 1],
    [2, 1, 1],
    [1, 0.5, 0.5, 2],
    [2, 0.5, 0.5, 1],
    [1, 1, 0.5, 0.5, 1],
  ],
  3: [
    [1.5, 0.5, 1, 1],
    [1, 0.5, 0.5, 1, 1],
    [2, 0.5, 0.5, 1],
    [1, 1, 2],
    [0.5, 0.5, 1, 1.5, 0.5],
  ],
  4: [
    [1.5, 0.5, 1, 1],
    [1, 0.5, 0.5, 2],
    [0.5, 0.5, 1, 0.5, 0.5, 1],
    [2, 1, 1],
    [1, 1.5, 0.5, 1],
  ],
  5: [
    [1.5, 0.5, 0.5, 0.5, 1],
    [0.5, 0.5, 1, 1.5, 0.5],
    [1, 0.5, 0.5, 1, 0.5, 0.5],
    [2, 0.5, 0.5, 1],
    [1, 1, 1, 1],
  ],
  6: [
    [1, 1, 1, 1],
    [1.5, 0.5, 1, 1],
    [2, 1, 1],
    [1, 0.5, 0.5, 2],
    [1, 2, 1],
  ],
  7: [
    [1, 1, 1, 1],
    [2, 1, 1],
    [1.5, 0.5, 1, 1],
    [1, 1, 0.5, 0.5, 1],
    [1, 2, 1],
  ],
};

function findNearestInList(target: number, list: number[]): number {
  let best = list[0];
  let bestDist = Math.abs(target - best);
  for (const m of list) {
    const d = Math.abs(target - m);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export function generateSightSingingExcerpt(
  levelNumber: number,
  voiceRange: VoiceRangeMode
): SightSingingExcerpt {
  const levelDef = SIGHT_SINGING_LEVELS.find((l) => l.level === levelNumber) || SIGHT_SINGING_LEVELS[0];
  const clef: 'treble' | 'bass' = voiceRange === 'changed' ? 'bass' : 'treble';
  const minMidi = voiceRange === 'changed' ? levelDef.changedMinMidi : levelDef.trebleMinMidi;
  const maxMidi = voiceRange === 'changed' ? levelDef.changedMaxMidi : levelDef.trebleMaxMidi;

  const allowed = getAllowedScaleMidis(levelDef, minMidi, maxMidi);
  const patterns = RHYTHM_PATTERNS_BY_LEVEL[levelDef.level] || RHYTHM_PATTERNS_BY_LEVEL[1];

  // Find comfortable tonic inside range
  const tonicCandidates = allowed.filter((m) => ((m % 12) + 12) % 12 === levelDef.keyRootPc);
  const orientationRootMidi =
    tonicCandidates.length > 0
      ? tonicCandidates[Math.floor(tonicCandidates.length > 2 ? 1 : 0)]
      : allowed[Math.floor(allowed.length / 2)];

  const notes: SightSingingNote[] = [];
  let prevMidi = levelDef.mode === 'atonal' ? allowed[Math.floor(allowed.length * 0.45)] : orientationRootMidi;
  let noteIndex = 0;

  // For Master Atonal (level 7), intentionally visit both low and high extremes to hit 2 to 2.5 octaves!
  const hitLowExtremeBar = 5;
  const hitHighExtremeBar = 10;

  for (let m = 0; m < 16; m++) {
    const isFinalBar = m === 15;
    const isPhraseEnd = m === 3 || m === 7 || m === 11;
    const measureDurations = isFinalBar
      ? levelDef.level >= 4
        ? [2, 2]
        : [4]
      : isPhraseEnd
      ? [1, 1, 2]
      : patterns[Math.floor(Math.random() * patterns.length)];

    const measureAccState: Record<number, AccidentalSymbol> = {};
    let beatCursor = 0;

    for (let dIdx = 0; dIdx < measureDurations.length; dIdx++) {
      const durationBeats = measureDurations[dIdx];
      const isLastNoteOfPiece = isFinalBar && dIdx === measureDurations.length - 1;
      const isFirstNoteOfPiece = m === 0 && dIdx === 0;

      let chosenMidi: number;

      if (isFirstNoteOfPiece && levelDef.mode !== 'atonal') {
        chosenMidi = orientationRootMidi;
      } else if (isLastNoteOfPiece && levelDef.mode !== 'atonal') {
        chosenMidi = orientationRootMidi;
      } else if (levelDef.mode === 'atonal') {
        if (m === hitLowExtremeBar && dIdx === 0) {
          chosenMidi = minMidi + Math.floor(Math.random() * 2);
        } else if (m === hitHighExtremeBar && dIdx === 0) {
          chosenMidi = maxMidi - Math.floor(Math.random() * 2);
        } else {
          // Atonal leaps emphasizing tritones (6), 7ths (10/11), 9ths (13/14), and 11ths (17)
          const leaps =
            levelDef.level === 7
              ? [-17, -14, -13, -11, -10, -6, -3, 3, 6, 10, 11, 13, 14, 17]
              : [-14, -11, -10, -6, -4, -3, -1, 1, 3, 4, 6, 10, 11, 14];
          const pool = leaps.map((l) => prevMidi + l).filter((cand) => cand >= minMidi && cand <= maxMidi);
          chosenMidi =
            pool.length > 0
              ? pool[Math.floor(Math.random() * pool.length)]
              : allowed[Math.floor(Math.random() * allowed.length)];
        }
      } else {
        // Tonal stepwise & musical leaps based on level
        const prevIdx = Math.max(0, allowed.indexOf(findNearestInList(prevMidi, allowed)));
        let maxStep = 1;
        if (levelDef.level === 1) maxStep = Math.random() < 0.8 ? 1 : 2;
        else if (levelDef.level === 2) maxStep = Math.random() < 0.68 ? 1 : 2;
        else if (levelDef.level === 3) maxStep = Math.random() < 0.55 ? 2 : 4;
        else if (levelDef.level === 4) maxStep = Math.random() < 0.5 ? 2 : 5;
        else maxStep = Math.random() < 0.45 ? 3 : 6;

        let stepDelta = Math.floor(Math.random() * (maxStep * 2 + 1)) - maxStep;
        if (stepDelta === 0) stepDelta = prevIdx < allowed.length / 2 ? 1 : -1;

        // Encourage resolving gently at phrase ends
        if (isPhraseEnd && dIdx === measureDurations.length - 1) {
          const domPc = (levelDef.keyRootPc + 7) % 12;
          const domCandidates = allowed.filter((x) => ((x % 12) + 12) % 12 === domPc);
          chosenMidi = domCandidates.length > 0 ? findNearestInList(prevMidi, domCandidates) : allowed[Math.max(0, Math.min(allowed.length - 1, prevIdx + stepDelta))];
        } else if (m === 10 && dIdx === 0 && levelDef.level >= 5) {
          // Visit upper register for 2-octave span
          chosenMidi = allowed[Math.min(allowed.length - 1, allowed.length - 1 - Math.floor(Math.random() * 2))];
        } else if (m === 6 && dIdx === 0 && levelDef.level >= 5) {
          // Visit lower register for 2-octave span
          chosenMidi = allowed[Math.floor(Math.random() * 2)];
        } else {
          const nextIdx = Math.max(0, Math.min(allowed.length - 1, prevIdx + stepDelta));
          chosenMidi = allowed[nextIdx];
        }
      }

      const staff = midiToStaffInfo(chosenMidi, clef, levelDef.keySignatureFifths, levelDef.mode, measureAccState);
      notes.push({
        index: noteIndex++,
        measure: m,
        beatInMeasure: beatCursor,
        startBeat: m * 4 + beatCursor,
        durationBeats,
        midi: chosenMidi,
        diatonicStep: staff.diatonicStep,
        accidentalToDisplay: staff.accidentalToDisplay,
        letter: staff.letter,
        octave: staff.octave,
        isBarDownbeat: beatCursor === 0,
      });

      prevMidi = chosenMidi;
      beatCursor += durationBeats;
    }
  }

  return {
    id: `ss_${levelDef.id}_${voiceRange}_${Date.now()}`,
    levelDef,
    voiceRange,
    clef,
    measures: 16,
    beatsPerMeasure: 4,
    totalBeats: 64,
    orientationRootMidi,
    isMinor: levelDef.mode === 'minor',
    notes,
  };
}

export function getSpanSemitones(excerpt: SightSingingExcerpt): number {
  const midis = excerpt.notes.map((n) => n.midi);
  return Math.max(...midis) - Math.min(...midis);
}

export function formatSpanLabel(semitones: number): string {
  const octaves = (semitones / 12).toFixed(1).replace(/\.0$/, '');
  return `${octaves} octave${octaves === '1' ? '' : 's'} (${semitones} semitones)`;
}
