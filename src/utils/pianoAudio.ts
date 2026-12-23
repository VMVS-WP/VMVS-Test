// Acoustic Grand Piano Web Audio Synthesizer & Real-time Vocal Pitch Detector

let sharedAudioCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const note = NOTE_NAMES[((midi % 12) + 12) % 12];
  return `${note}${octave}`;
}

export function isBlackKey(midi: number): boolean {
  const pitchClass = ((midi % 12) + 12) % 12;
  return [1, 3, 6, 8, 10].includes(pitchClass);
}

/**
 * Plays a warm, multi-harmonic acoustic grand piano tone for a given MIDI note.
 */
export function playPianoNote(midi: number, durationSec = 1.15, delaySec = 0, volume = 0.34): void {
  const ctx = getAudioContext();
  const startTime = ctx.currentTime + delaySec;
  const freq = midiToFrequency(midi);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, startTime);
  // Crisp piano hammer attack
  masterGain.gain.linearRampToValueAtTime(volume, startTime + 0.012);
  // Natural acoustic string decay
  masterGain.gain.exponentialRampToValueAtTime(volume * 0.42, startTime + 0.24);
  masterGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.setValueAtTime(Math.min(7200, freq * 8), startTime);
  lowpass.frequency.exponentialRampToValueAtTime(Math.max(900, freq * 2.5), startTime + durationSec);

  masterGain.connect(lowpass);
  lowpass.connect(ctx.destination);

  // Fundamental + acoustic overtone series
  const partials: { ratio: number; amp: number; type: OscillatorType }[] = [
    { ratio: 1, amp: 1.0, type: 'triangle' },
    { ratio: 2, amp: 0.42, type: 'sine' },
    { ratio: 3, amp: 0.2, type: 'sine' },
    { ratio: 4, amp: 0.09, type: 'sine' },
    { ratio: 5, amp: 0.04, type: 'sine' },
  ];

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const pGain = ctx.createGain();
    osc.type = p.type;
    osc.frequency.setValueAtTime(freq * p.ratio, startTime);
    // Slight realistic string stretch on upper harmonics
    if (p.ratio > 1) {
      osc.detune.setValueAtTime((p.ratio - 1) * 1.2, startTime);
    }
    pGain.gain.setValueAtTime(p.amp, startTime);
    osc.connect(pGain);
    pGain.connect(masterGain);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.05);
  }
}

export function playPianoSequence(midis: number[], stepSec = 0.55, noteDuration = 0.85): void {
  midis.forEach((midi, idx) => {
    playPianoNote(midi, noteDuration, idx * stepSec);
  });
}

/**
 * Plays a 2-, 3-, or 4-note chord on the acoustic piano synthesizer.
 * Uses subtle rolling when rolledGapSec > 0 so inner chord tones stay clear.
 */
export function playPianoChord(midis: number[], durationSec = 1.65, rolledGapSec = 0.045): void {
  const perNoteVol = midis.length >= 4 ? 0.19 : midis.length === 3 ? 0.23 : 0.28;
  midis.forEach((midi, idx) => {
    playPianoNote(midi, durationSec, idx * rolledGapSec, perNoteVol);
  });
}

/**
 * Plays a sequence of notes while firing callbacks as each note sounds so UI can highlight it.
 * Returns a cancel function to clear pending visual timers.
 */
export function playPianoSequenceWithHighlight(
  midis: number[],
  stepSec = 0.58,
  noteDuration = 0.85,
  onNoteStart?: (index: number, midi: number) => void,
  onComplete?: () => void
): () => void {
  const timers: number[] = [];
  midis.forEach((midi, idx) => {
    playPianoNote(midi, noteDuration, idx * stepSec);
    if (onNoteStart) {
      const id = window.setTimeout(() => onNoteStart(idx, midi), Math.round(idx * stepSec * 1000));
      timers.push(id);
    }
  });
  if (onComplete) {
    const endMs = Math.round(((midis.length - 1) * stepSec + Math.min(noteDuration, stepSec + 0.25)) * 1000);
    const id = window.setTimeout(() => onComplete(), Math.max(150, endMs));
    timers.push(id);
  }
  return () => {
    for (const id of timers) window.clearTimeout(id);
  };
}

/**
 * Plays a crisp acoustic woodblock/metronome tick (higher & accented on Beat 1).
 */
export function playMetronomeClick(accent: boolean, volume = 0.28): void {
  const ctx = getAudioContext();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(accent ? 1180 : 820, now);
  osc.frequency.exponentialRampToValueAtTime(accent ? 540 : 410, now + 0.045);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(accent ? volume : volume * 0.68, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.075);
}

/**
 * Plays a low bass root note followed by a warm tonic triad (major or minor) to orient the singer's ear.
 */
export function playKeyTriadWithBass(rootMidi: number, isMinor = false): void {
  const third = isMinor ? 3 : 4;
  // Low bass root (one octave below tonic) sustained warmly underneath
  const bassMidi = Math.max(28, rootMidi - 12);
  playPianoNote(bassMidi, 2.8, 0, 0.34);
  // Broken ascending tonic triad then rolled full chord with bass
  playPianoNote(rootMidi, 1.8, 0.28, 0.25);
  playPianoNote(rootMidi + third, 1.6, 0.52, 0.24);
  playPianoNote(rootMidi + 7, 1.5, 0.76, 0.24);
  playPianoNote(rootMidi + 12, 1.4, 1.0, 0.24);
  // Full resonant tonic chord with low bass note
  const chord = [bassMidi, rootMidi, rootMidi + third, rootMidi + 7, rootMidi + 12];
  chord.forEach((m, idx) => {
    playPianoNote(m, 2.1, 1.42 + idx * 0.03, idx === 0 ? 0.28 : 0.17);
  });
}

export interface PitchReading {
  frequencyHz: number;
  midiFloat: number;
  nearestMidi: number;
  noteName: string;
  centsOff: number;
  clarity: number;
}

/**
 * Autocorrelation-based vocal pitch detector tuned for human singing range (75 Hz - 1100 Hz).
 */
export function detectVocalPitch(buffer: Float32Array, sampleRate: number): PitchReading | null {
  const size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i++) {
    rms += buffer[i] * buffer[i];
  }
  rms = Math.sqrt(rms / size);
  if (rms < 0.015) return null; // Silence / background floor

  const minLag = Math.floor(sampleRate / 1100);
  const maxLag = Math.min(Math.floor(sampleRate / 75), Math.floor(size / 2));

  let bestLag = -1;
  let bestCorrelation = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let numerator = 0;
    let denomA = 0;
    let denomB = 0;
    for (let i = 0; i < size - lag; i++) {
      const a = buffer[i];
      const b = buffer[i + lag];
      numerator += a * b;
      denomA += a * a;
      denomB += b * b;
    }
    const denom = Math.sqrt(denomA * denomB);
    const corr = denom > 0 ? numerator / denom : 0;
    if (corr > bestCorrelation) {
      bestCorrelation = corr;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorrelation < 0.72) return null;

  // Parabolic interpolation around bestLag for sub-sample precision
  const calcCorr = (lag: number) => {
    if (lag < minLag || lag > maxLag) return 0;
    let num = 0;
    let dA = 0;
    let dB = 0;
    for (let i = 0; i < size - lag; i++) {
      num += buffer[i] * buffer[i + lag];
      dA += buffer[i] * buffer[i];
      dB += buffer[i + lag] * buffer[i + lag];
    }
    return dA * dB > 0 ? num / Math.sqrt(dA * dB) : 0;
  };

  const cPrev = calcCorr(bestLag - 1);
  const cNext = calcCorr(bestLag + 1);
  const denom = 2 * (2 * bestCorrelation - cPrev - cNext);
  const shift = denom !== 0 ? (cNext - cPrev) / denom : 0;
  const refinedLag = bestLag + (Math.abs(shift) < 1 ? shift : 0);

  const frequencyHz = sampleRate / refinedLag;
  if (frequencyHz < 75 || frequencyHz > 1100) return null;

  const midiFloat = 69 + 12 * Math.log2(frequencyHz / 440);
  const nearestMidi = Math.round(midiFloat);
  const centsOff = Math.round((midiFloat - nearestMidi) * 100);

  return {
    frequencyHz,
    midiFloat,
    nearestMidi,
    noteName: midiToNoteName(nearestMidi),
    centsOff,
    clarity: bestCorrelation,
  };
}
