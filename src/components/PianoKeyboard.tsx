import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MoveHorizontal } from 'lucide-react';
import { isBlackKey, midiToNoteName, playPianoNote } from '../utils/pianoAudio.ts';

interface PianoKeyboardProps {
  startMidi?: number; // Initial left edge MIDI (A0 = 21)
  endMidi?: number;   // Initial right edge MIDI (C8 = 108)
  rootMidi?: number | null;
  highlightMidi?: number | null;
  correctMidi?: number | null;
  wrongMidi?: number | null;
  activeMidis?: number[];
  onNotePlay?: (midi: number) => void;
  compact?: boolean;
  allowRangeShift?: boolean;
}

const MIN_88_MIDI = 21;  // A0
const MAX_88_MIDI = 108; // C8

export function PianoKeyboard({
  startMidi = 48,
  endMidi = 76,
  rootMidi = null,
  highlightMidi = null,
  correctMidi = null,
  wrongMidi = null,
  activeMidis = [],
  onNotePlay,
  compact = false,
  allowRangeShift = true,
}: PianoKeyboardProps) {
  const span = Math.max(12, Math.min(36, endMidi - startMidi));
  const [windowStart, setWindowStart] = useState(Math.max(MIN_88_MIDI, Math.min(MAX_88_MIDI - span, startMidi)));
  const windowEnd = Math.min(MAX_88_MIDI, windowStart + span);

  const swipeOriginX = useRef<number | null>(null);

  const shiftOctave = (semitones: number) => {
    setWindowStart((prev) => Math.max(MIN_88_MIDI, Math.min(MAX_88_MIDI - span, prev + semitones)));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!allowRangeShift) return;
    swipeOriginX.current = e.clientX;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!allowRangeShift || swipeOriginX.current === null) return;
    const dx = e.clientX - swipeOriginX.current;
    swipeOriginX.current = null;
    if (Math.abs(dx) >= 48) {
      // Swipe left -> move higher up keyboard; swipe right -> move lower down keyboard
      shiftOctave(dx < 0 ? 12 : -12);
    }
  };

  const whiteKeys: number[] = [];
  const allKeys: number[] = [];

  for (let m = windowStart; m <= windowEnd; m++) {
    allKeys.push(m);
    if (!isBlackKey(m)) whiteKeys.push(m);
  }

  const handlePress = (midi: number) => {
    playPianoNote(midi, 1.0, 0, 0.35);
    onNotePlay?.(midi);
  };

  const whiteWidthPercent = 100 / Math.max(1, whiteKeys.length);

  // Full 88-key overview bar position percentages
  const total88Span = MAX_88_MIDI - MIN_88_MIDI;
  const barLeftPct = ((windowStart - MIN_88_MIDI) / total88Span) * 100;
  const barWidthPct = ((windowEnd - windowStart) / total88Span) * 100;

  return (
    <div className="space-y-2">
      {allowRangeShift && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={windowStart <= MIN_88_MIDI}
              onClick={() => shiftOctave(-12)}
              className="border border-white/20 bg-[#121216] px-2.5 py-1 text-white hover:border-[#97ECFA] hover:text-[#97ECFA] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
              title="Shift down 1 octave toward A0"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Lower Octave
            </button>
            <button
              type="button"
              disabled={windowEnd >= MAX_88_MIDI}
              onClick={() => shiftOctave(12)}
              className="border border-white/20 bg-[#121216] px-2.5 py-1 text-white hover:border-[#97ECFA] hover:text-[#97ECFA] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
              title="Shift up 1 octave toward C8"
            >
              Higher Octave
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            className="flex-1 min-w-[160px] max-w-sm flex items-center gap-2 select-none cursor-grab active:cursor-grabbing px-2 py-1 border border-white/15 bg-[#09090B]"
            title="Swipe left or right here (or click bar) to travel across all 88 piano keys (A0 – C8)"
          >
            <span className="font-mono text-[10px] text-[#DED3BE] shrink-0">A0</span>
            <div
              className="relative flex-1 h-2 bg-white/10 overflow-hidden cursor-pointer"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = (e.clientX - rect.left) / rect.width;
                const targetMid = Math.round(MIN_88_MIDI + ratio * total88Span - span / 2);
                setWindowStart(Math.max(MIN_88_MIDI, Math.min(MAX_88_MIDI - span, targetMid)));
              }}
            >
              <div
                className="absolute top-0 bottom-0 bg-[#97ECFA]"
                style={{ left: `${barLeftPct}%`, width: `${barWidthPct}%` }}
              />
            </div>
            <span className="font-mono text-[10px] text-[#DED3BE] shrink-0">C8</span>
          </div>

          <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#97ECFA] tabular-nums">
            <MoveHorizontal className="w-3.5 h-3.5" />
            <span>
              {midiToNoteName(windowStart)} – {midiToNoteName(windowEnd)} (88-Key)
            </span>
          </div>
        </div>
      )}

      <div
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        className={`relative select-none border border-white/20 bg-[#09090B] p-2 ${
          compact ? 'h-36' : 'h-48 sm:h-56'
        }`}
        role="group"
        aria-label="Interactive 88-Key Grand Piano Keyboard"
      >
        <div className="relative h-full w-full flex">
          {whiteKeys.map((midi) => {
            const isRoot = rootMidi === midi;
            const isCorrect = correctMidi === midi;
            const isWrong = wrongMidi === midi;
            const isHighlight = highlightMidi === midi || activeMidis.includes(midi);

            let bg = 'bg-white hover:bg-[#F4F4F5] text-[#52525B]';
            if (isCorrect) bg = 'bg-[#DCFCE7] text-[#166534]';
            else if (isWrong) bg = 'bg-[#FEE2E2] text-[#991B1B]';
            else if (isRoot) bg = 'bg-[#DED3BE] text-[#09090B] font-bold';
            else if (isHighlight) bg = 'bg-[#97ECFA] text-[#09090B] font-bold';

            return (
              <button
                key={midi}
                type="button"
                onClick={() => handlePress(midi)}
                style={{ width: `${whiteWidthPercent}%` }}
                className={`relative h-full border-r border-[#D6D0C4] last:border-r-0 flex flex-col justify-end items-center pb-2 transition-colors cursor-pointer ${bg}`}
              >
                {isRoot && (
                  <span className="text-[9px] font-mono font-bold uppercase tracking-tight mb-0.5">
                    Start
                  </span>
                )}
                <span className="text-[10px] font-mono tabular-nums">{midiToNoteName(midi)}</span>
              </button>
            );
          })}

          {/* Black Keys overlay */}
          {allKeys.map((midi) => {
            if (!isBlackKey(midi)) return null;
            const precedingWhites = whiteKeys.filter((w) => w < midi).length;
            const leftPercent = precedingWhites * whiteWidthPercent - whiteWidthPercent * 0.32;

            const isRoot = rootMidi === midi;
            const isCorrect = correctMidi === midi;
            const isWrong = wrongMidi === midi;
            const isHighlight = highlightMidi === midi || activeMidis.includes(midi);

            let bg = 'bg-[#18181B] hover:bg-[#27272A] text-white';
            if (isCorrect) bg = 'bg-[#15803D] text-white';
            else if (isWrong) bg = 'bg-[#B91C1C] text-white';
            else if (isRoot) bg = 'bg-[#DED3BE] text-[#09090B] font-bold';
            else if (isHighlight) bg = 'bg-[#97ECFA] text-[#09090B] font-bold';

            return (
              <button
                key={midi}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePress(midi);
                }}
                style={{
                  left: `${leftPercent}%`,
                  width: `${whiteWidthPercent * 0.64}%`,
                }}
                className={`absolute top-0 z-10 h-[60%] border border-black/60 flex flex-col justify-end items-center pb-1.5 transition-colors cursor-pointer ${bg}`}
                aria-label={midiToNoteName(midi)}
              >
                <span className="text-[9px] font-mono leading-none">
                  {midiToNoteName(midi).replace(/\d+$/, '')}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
