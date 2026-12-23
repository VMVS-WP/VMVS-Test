import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Eraser,
  Lock,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  AccidentalType,
  NotationDuration,
  UserRole,
  WhiteboardNotationItem,
  WhiteboardSnapshot,
} from '../types.ts';
import {
  KEY_SIGNATURE_ACCIDENTALS,
  buildWhiteboardSvgMarkup,
  describeStepPitch,
  durationToBeats,
  notationItemToMidi,
} from '../utils/lessonPackage.ts';
import { playPianoNote } from '../utils/pianoAudio.ts';

interface MusicWhiteboardProps {
  staffMode: 'treble' | 'grand';
  keySignature: string;
  items: WhiteboardNotationItem[];
  studentCanEdit: boolean;
  userRole: UserRole;
  isPreviewMode?: boolean;
  isLoggedIn?: boolean;
  hasPaidLesson?: boolean;
  savedCount?: number;
  maxSaved?: number;
  enlarged: boolean;
  onToggleEnlarge: () => void;
  onChangeState: (next: {
    staffMode: 'treble' | 'grand';
    keySignature: string;
    items: WhiteboardNotationItem[];
  }) => void;
  onToggleStudentPermission?: (allowed: boolean) => void;
  onSaveSnapshot?: (snapshot: WhiteboardSnapshot) => void | Promise<void>;
}

const NOTE_PALETTE: { duration: NotationDuration; label: string; symbol: string }[] = [
  { duration: 'whole', label: 'Whole Note', symbol: '𝅝' },
  { duration: 'half', label: 'Half Note', symbol: '𝅗𝅥' },
  { duration: 'quarter', label: 'Quarter Note', symbol: '𝅘𝅥' },
  { duration: 'eighth', label: 'Eighth Note', symbol: '𝅘𝅥𝅮' },
  { duration: 'sixteenth', label: '16th Note', symbol: '𝅘𝅥𝅯' },
];

const REST_PALETTE: { duration: NotationDuration; label: string; symbol: string }[] = [
  { duration: 'whole', label: 'Whole Rest', symbol: '𝄻' },
  { duration: 'half', label: 'Half Rest', symbol: '𝄼' },
  { duration: 'quarter', label: 'Quarter Rest', symbol: '𝄽' },
  { duration: 'eighth', label: 'Eighth Rest', symbol: '𝄾' },
  { duration: 'sixteenth', label: '16th Rest', symbol: '𝄿' },
];

const ACCIDENTAL_PALETTE: { type: AccidentalType; label: string; symbol: string }[] = [
  { type: 'none', label: 'None', symbol: '—' },
  { type: 'sharp', label: 'Sharp', symbol: '♯' },
  { type: 'flat', label: 'Flat', symbol: '♭' },
  { type: 'natural', label: 'Natural', symbol: '♮' },
];

const TREBLE_SHARP_STEPS = [8, 5, 9, 6, 3, 7, 4];
const TREBLE_FLAT_STEPS = [4, 7, 3, 6, 2, 5, 1];
const BASS_SHARP_STEPS = [6, 3, 7, 4, 1, 5, 2];
const BASS_FLAT_STEPS = [2, 5, 1, 4, 0, 3, -1];

export function MusicWhiteboard({
  staffMode,
  keySignature,
  items,
  studentCanEdit,
  userRole,
  isPreviewMode = false,
  isLoggedIn = false,
  hasPaidLesson = false,
  savedCount = 0,
  maxSaved = 3,
  enlarged,
  onToggleEnlarge,
  onChangeState,
  onToggleStudentPermission,
  onSaveSnapshot,
}: MusicWhiteboardProps) {
  const isTeacher = userRole === 'teacher' || userRole === 'owner' || userRole === 'admin';
  const canEdit = isPreviewMode || isTeacher || studentCanEdit;
  const canSaveMore = isLoggedIn && !isPreviewMode && (isTeacher || (hasPaidLesson && savedCount < maxSaved));

  const [activeKind, setActiveKind] = useState<'note' | 'rest'>('note');
  const [activeDuration, setActiveDuration] = useState<NotationDuration>('quarter');
  const [activeAccidental, setActiveAccidental] = useState<AccidentalType>('none');
  const [eraseMode, setEraseMode] = useState(false);
  const [tempoBpm, setTempoBpm] = useState(96);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingColumn, setPlayingColumn] = useState<number | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const playbackTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      playbackTimersRef.current.forEach((t) => clearTimeout(t));
    };
  }, []);

  const svgWidth = 920;
  const stepPx = 6;
  const xStart = 32;
  const xEnd = 892;
  const keyInfo = KEY_SIGNATURE_ACCIDENTALS[keySignature] || KEY_SIGNATURE_ACCIDENTALS.C;
  const colStart = 128 + keyInfo.count * 10;
  const numCols = 16;
  const colWidth = (xEnd - colStart - 20) / numCols;
  const svgHeight = staffMode === 'grand' ? 370 : 280;

  const rowLayouts = useMemo(() => {
    if (staffMode === 'grand') {
      return [0, 1].map((row) => {
        const trebleBottomY = 78 + row * 175;
        const bassBottomY = trebleBottomY + 86;
        return { row, trebleBottomY, bassBottomY };
      });
    }
    return [0, 1].map((row) => ({
      row,
      trebleBottomY: 82 + row * 125,
      bassBottomY: null as number | null,
    }));
  }, [staffMode]);

  const resolveStaffLocation = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * svgWidth;
    const y = ((clientY - rect.top) / rect.height) * svgHeight;

    const rawCol = Math.floor((x - colStart) / colWidth);
    const column = Math.max(0, Math.min(numCols - 1, rawCol));

    // Find closest staff bottomY and clef
    let bestRow = 0;
    let bestClef: 'treble' | 'bass' = 'treble';
    let bestBottomY = rowLayouts[0].trebleBottomY;
    let bestDist = Infinity;

    for (const r of rowLayouts) {
      const trebleCenter = r.trebleBottomY - 4 * stepPx;
      const dTreble = Math.abs(y - trebleCenter);
      if (dTreble < bestDist) {
        bestDist = dTreble;
        bestRow = r.row;
        bestClef = 'treble';
        bestBottomY = r.trebleBottomY;
      }
      if (r.bassBottomY !== null) {
        const bassCenter = r.bassBottomY - 4 * stepPx;
        const dBass = Math.abs(y - bassCenter);
        if (dBass < bestDist) {
          bestDist = dBass;
          bestRow = r.row;
          bestClef = 'bass';
          bestBottomY = r.bassBottomY;
        }
      }
    }

    const rawStep = Math.round((bestBottomY - y) / stepPx);
    const stepOffset = Math.max(-4, Math.min(12, rawStep));
    return { row: bestRow, clef: bestClef, stepOffset, column };
  };

  const placeItemAt = (
    loc: { row: number; clef: 'treble' | 'bass'; stepOffset: number; column: number },
    kind: 'note' | 'rest',
    duration: NotationDuration,
    accidental: AccidentalType
  ) => {
    if (!canEdit) return;
    const newItem: WhiteboardNotationItem = {
      id: `wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind,
      duration,
      accidental: kind === 'rest' ? 'none' : accidental,
      staffRow: loc.row,
      clefTarget: loc.clef,
      stepOffset: kind === 'rest' ? 4 : loc.stepOffset,
      column: loc.column,
    };

    if (kind === 'note') {
      const midi = notationItemToMidi(newItem, keySignature);
      playPianoNote(midi, 0.75, 0, 0.3);
    }

    const filtered = items.filter(
      (existing) =>
        !(
          existing.staffRow === loc.row &&
          existing.clefTarget === loc.clef &&
          existing.column === loc.column &&
          (existing.kind === 'rest' || kind === 'rest' || existing.stepOffset === loc.stepOffset)
        )
    );
    onChangeState({ staffMode, keySignature, items: [...filtered, newItem] });
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!canEdit) return;
    const loc = resolveStaffLocation(e.clientX, e.clientY);
    if (!loc) return;

    if (eraseMode) {
      const next = items.filter(
        (it) =>
          !(
            it.staffRow === loc.row &&
            it.clefTarget === loc.clef &&
            it.column === loc.column &&
            (it.kind === 'rest' || Math.abs(it.stepOffset - loc.stepOffset) <= 1)
          )
      );
      onChangeState({ staffMode, keySignature, items: next });
      return;
    }

    placeItemAt(loc, activeKind, activeDuration, activeAccidental);
  };

  const handleDropOnStaff = (e: React.DragEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (!canEdit) return;
    const raw = e.dataTransfer.getData('application/x-vmvs-notation');
    const loc = resolveStaffLocation(e.clientX, e.clientY);
    if (!loc) return;
    if (raw) {
      try {
        const payload = JSON.parse(raw) as {
          kind: 'note' | 'rest';
          duration: NotationDuration;
          accidental?: AccidentalType;
        };
        placeItemAt(loc, payload.kind, payload.duration, payload.accidental || activeAccidental);
        return;
      } catch {
        // Fallback to active tool
      }
    }
    placeItemAt(loc, activeKind, activeDuration, activeAccidental);
  };

  const stopPlayback = () => {
    playbackTimersRef.current.forEach((t) => clearTimeout(t));
    playbackTimersRef.current = [];
    setIsPlaying(false);
    setPlayingColumn(null);
  };

  const handlePlayBoard = () => {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    if (items.length === 0) return;

    stopPlayback();
    setIsPlaying(true);

    const msPerBeat = (60 / tempoBpm) * 1000;
    const sequenceSteps: { row: number; col: number; itemsInCol: WhiteboardNotationItem[]; beatSpan: number }[] = [];

    for (const row of [0, 1]) {
      for (let col = 0; col < numCols; col++) {
        const colItems = items.filter((it) => it.staffRow === row && it.column === col);
        if (colItems.length > 0) {
          const minBeats = Math.max(0.25, Math.min(...colItems.map((it) => durationToBeats(it.duration))));
          sequenceSteps.push({ row, col, itemsInCol: colItems, beatSpan: minBeats });
        }
      }
    }

    if (sequenceSteps.length === 0) {
      setIsPlaying(false);
      return;
    }

    let elapsedMs = 0;
    sequenceSteps.forEach((step) => {
      const startTimer = window.setTimeout(() => {
        setPlayingColumn(step.row * 100 + step.col);
        step.itemsInCol.forEach((it) => {
          if (it.kind === 'note') {
            const midi = notationItemToMidi(it, keySignature);
            const durSec = Math.max(0.35, durationToBeats(it.duration) * (60 / tempoBpm));
            playPianoNote(midi, durSec, 0, 0.34);
          }
        });
      }, elapsedMs);
      playbackTimersRef.current.push(startTimer);
      elapsedMs += step.beatSpan * msPerBeat;
    });

    const endTimer = window.setTimeout(() => {
      setIsPlaying(false);
      setPlayingColumn(null);
    }, elapsedMs + 150);
    playbackTimersRef.current.push(endTimer);
  };

  const handleSaveBoard = async () => {
    setSaveNotice('');
    if (!isLoggedIn || isPreviewMode) {
      setSaveNotice(
        'Please log in to save whiteboards. In classroom preview mode, whiteboards cannot be saved.'
      );
      return;
    }
    if (!isTeacher && !hasPaidLesson) {
      setSaveNotice(
        'Saving whiteboards requires a logged-in student account with paid lesson time. You can continue using new unsaved boards anytime.'
      );
      return;
    }
    if (!isTeacher && savedCount >= maxSaved) {
      setSaveNotice(
        `You have reached your limit of ${maxSaved} saved whiteboards. You can always start new boards here, though new boards will not be saved.`
      );
      return;
    }
    if (!onSaveSnapshot) return;
    const snap: WhiteboardSnapshot = {
      id: `snap_${Date.now()}`,
      title: `Staff Example (${keySignature} ${staffMode === 'grand' ? 'Grand' : 'Treble'})`,
      staffMode,
      keySignature,
      items: items.map((i) => ({ ...i })),
      savedAt: new Date().toISOString(),
    };
    snap.svgMarkup = buildWhiteboardSvgMarkup(snap);
    await onSaveSnapshot(snap);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  const renderKeySigNodes = (clef: 'treble' | 'bass', bottomY: number) => {
    if (keyInfo.type === 'none' || keyInfo.count === 0) return null;
    const steps =
      clef === 'treble'
        ? keyInfo.type === 'sharp'
          ? TREBLE_SHARP_STEPS
          : TREBLE_FLAT_STEPS
        : keyInfo.type === 'sharp'
          ? BASS_SHARP_STEPS
          : BASS_FLAT_STEPS;
    const glyph = keyInfo.type === 'sharp' ? '♯' : '♭';
    return steps.slice(0, keyInfo.count).map((st, idx) => (
      <text
        key={`${clef}-ks-${idx}`}
        x={xStart + 46 + idx * 10}
        y={bottomY - st * stepPx + 5}
        fontSize="16"
        fontWeight="700"
        fill="#111111"
      >
        {glyph}
      </text>
    ));
  };

  return (
    <div className="border border-white/15 bg-[#06080D] p-4 space-y-3">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-white/20">
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => onChangeState({ staffMode: 'treble', keySignature, items })}
              className={`px-3 py-1.5 text-xs font-bold cursor-pointer ${
                staffMode === 'treble' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] text-white/80 hover:text-white'
              } disabled:opacity-60`}
            >
              Treble Staves
            </button>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => onChangeState({ staffMode: 'grand', keySignature, items })}
              className={`px-3 py-1.5 text-xs font-bold cursor-pointer ${
                staffMode === 'grand' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] text-white/80 hover:text-white'
              } disabled:opacity-60`}
            >
              R &amp; L Hand Grand Staff
            </button>
          </div>

          <select
            aria-label="Key signature"
            disabled={!canEdit}
            value={keySignature}
            onChange={(e) => onChangeState({ staffMode, keySignature: e.target.value, items })}
            className="bg-[#0E121A] border border-white/20 px-2.5 py-1.5 text-xs font-bold text-[#F5E7C8] focus:outline-none focus:border-[#E8B954] disabled:opacity-60"
          >
            {Object.entries(KEY_SIGNATURE_ACCIDENTALS).map(([code, meta]) => (
              <option key={code} value={code}>
                Key: {meta.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isTeacher && !isPreviewMode && onToggleStudentPermission && (
            <button
              type="button"
              onClick={() => onToggleStudentPermission(!studentCanEdit)}
              className={`px-3 py-1.5 text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                studentCanEdit
                  ? 'border-[#E8B954] bg-[#E8B954]/15 text-[#E8B954]'
                  : 'border-[#F5E7C8]/40 bg-[#0E121A] text-[#F5E7C8]'
              }`}
              title="Toggle whether students can click and drag notation onto the staff"
            >
              {studentCanEdit ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              {studentCanEdit ? 'Student Editing: ON' : 'Student Editing: OFF'}
            </button>
          )}
          {!isTeacher && !isPreviewMode && (
            <span
              className={`px-2.5 py-1 text-[11px] font-bold border inline-flex items-center gap-1 ${
                studentCanEdit ? 'border-[#E8B954]/40 text-[#E8B954]' : 'border-white/15 text-[#B3A996]'
              }`}
            >
              {studentCanEdit ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
              {studentCanEdit ? 'Student Editing Unlocked' : 'View Only (Teacher Controlled)'}
            </span>
          )}
          {isPreviewMode && (
            <span className="px-2.5 py-1 text-[11px] font-bold border border-[#E8B954]/50 bg-[#E8B954]/10 text-[#E8B954] inline-flex items-center gap-1">
              <Unlock className="w-3 h-3" />
              Interactive Preview (Unsaved)
            </span>
          )}
          {onSaveSnapshot && (
            <button
              type="button"
              onClick={() => void handleSaveBoard()}
              disabled={!canSaveMore && !isPreviewMode && isLoggedIn && !isTeacher}
              className="border border-[#F5E7C8]/40 bg-[#0E121A] hover:border-[#F5E7C8] px-3 py-1.5 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              {savedToast
                ? 'Saved to Notes'
                : !isLoggedIn || isPreviewMode
                  ? 'Save Whiteboard (Login Required)'
                  : isTeacher
                    ? 'Save to Lesson Notes'
                    : `Save Whiteboard (${savedCount}/${maxSaved})`}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleEnlarge}
            className="border border-white/25 bg-[#0E121A] hover:border-[#E8B954] px-2.5 py-1.5 text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer"
          >
            {enlarged ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {enlarged ? 'Standard Size' : 'Enlarge Board'}
          </button>
        </div>
      </div>

      {/* Clear Login & 3-Saved-Whiteboard Policy Banner */}
      <div className="border border-white/15 bg-[#0E121A] px-3 py-2 text-[11px] text-[#DCD3C2] flex flex-wrap items-center justify-between gap-2">
        {!isLoggedIn || isPreviewMode ? (
          <span>
            <strong className="text-[#E8B954]">Note:</strong> Unless you log in, there is no way to save the whiteboard.
            Logged-in students with paid lesson time can save up to <strong>{maxSaved} whiteboards</strong>, and can
            always create additional new boards that do not save.
          </span>
        ) : isTeacher ? (
          <span>
            <strong className="text-[#E8B954]">Teacher Mode:</strong> Click or drag notes onto the white staff to
            demonstrate concepts live. Saved snapshots sync directly to the student&apos;s Lesson Notes.
          </span>
        ) : (
          <span>
            <strong className="text-[#E8B954]">
              Saved Whiteboards: {savedCount} / {maxSaved}
            </strong>{' '}
            {hasPaidLesson
              ? savedCount >= maxSaved
                ? '— Limit reached. You can still clear or start new boards anytime, though additional boards will not save.'
                : '— Logged-in students with paid lesson time may save up to 3 whiteboards, and always make new unsaved boards.'
              : '— Paid lesson time is required to save whiteboards (you can still make unlimited unsaved boards).'}
          </span>
        )}
        {saveNotice && <span className="text-[#F5E7C8] font-bold">{saveNotice}</span>}
      </div>

      {/* Click & Drag Notation Toolbox */}
      <div className={`border border-white/15 bg-[#0E121A] p-3 space-y-2.5 ${!canEdit ? 'opacity-50 pointer-events-none' : ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#F5E7C8]">
            Click or Drag Notes, Rests &amp; Accidentals onto the Staff
          </p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEraseMode((v) => !v)}
              className={`px-2.5 py-1 text-xs font-bold border inline-flex items-center gap-1 cursor-pointer ${
                eraseMode ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]' : 'border-white/20 text-white/80'
              }`}
            >
              <Eraser className="w-3 h-3" />
              Eraser
            </button>
            <button
              type="button"
              onClick={() =>
                items.length > 0 && onChangeState({ staffMode, keySignature, items: items.slice(0, -1) })
              }
              className="px-2.5 py-1 text-xs font-bold border border-white/20 text-white/80 hover:text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Undo
            </button>
            <button
              type="button"
              onClick={() => onChangeState({ staffMode, keySignature, items: [] })}
              className="px-2.5 py-1 text-xs font-bold border border-white/20 text-white/80 hover:text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Notes */}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[11px] font-bold text-[#B3A996] mr-1">Notes:</span>
            {NOTE_PALETTE.map((n) => {
              const selected = !eraseMode && activeKind === 'note' && activeDuration === n.duration;
              return (
                <button
                  key={`note-${n.duration}`}
                  type="button"
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/x-vmvs-notation',
                      JSON.stringify({ kind: 'note', duration: n.duration, accidental: activeAccidental })
                    );
                  }}
                  onClick={() => {
                    setEraseMode(false);
                    setActiveKind('note');
                    setActiveDuration(n.duration);
                  }}
                  className={`px-2.5 py-1 text-xs font-bold border cursor-grab active:cursor-grabbing ${
                    selected
                      ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                      : 'border-white/20 bg-[#06080D] text-white hover:border-[#E8B954]'
                  }`}
                  title={`Click or drag ${n.label}`}
                >
                  <span className="text-base leading-none mr-1">{n.symbol}</span>
                  {n.duration === 'sixteenth' ? '16th' : n.duration.charAt(0).toUpperCase() + n.duration.slice(1)}
                </button>
              );
            })}
          </div>

          {/* Rests */}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[11px] font-bold text-[#B3A996] mr-1">Rests:</span>
            {REST_PALETTE.map((r) => {
              const selected = !eraseMode && activeKind === 'rest' && activeDuration === r.duration;
              return (
                <button
                  key={`rest-${r.duration}`}
                  type="button"
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/x-vmvs-notation',
                      JSON.stringify({ kind: 'rest', duration: r.duration, accidental: 'none' })
                    );
                  }}
                  onClick={() => {
                    setEraseMode(false);
                    setActiveKind('rest');
                    setActiveDuration(r.duration);
                  }}
                  className={`px-2 py-1 text-xs font-bold border cursor-grab active:cursor-grabbing ${
                    selected
                      ? 'border-[#F5E7C8] bg-[#F5E7C8] text-[#06080D]'
                      : 'border-white/20 bg-[#06080D] text-[#F5E7C8] hover:border-[#F5E7C8]'
                  }`}
                  title={`Click or drag ${r.label}`}
                >
                  <span className="text-base leading-none mr-1">{r.symbol}</span>
                  {r.duration === 'sixteenth' ? '16th' : r.duration}
                </button>
              );
            })}
          </div>

          {/* Accidentals */}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[11px] font-bold text-[#B3A996] mr-1">Accidentals:</span>
            {ACCIDENTAL_PALETTE.map((acc) => {
              const selected = activeAccidental === acc.type;
              return (
                <button
                  key={`acc-${acc.type}`}
                  type="button"
                  onClick={() => setActiveAccidental(acc.type)}
                  className={`px-2 py-1 text-xs font-bold border cursor-pointer ${
                    selected
                      ? 'border-[#E8B954] bg-[#E8B954]/25 text-[#E8B954]'
                      : 'border-white/20 bg-[#06080D] text-white/80 hover:border-white'
                  }`}
                  title={acc.label}
                >
                  {acc.symbol} {acc.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Staff Area + Side Piano Playback Panel */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
        <div className="md:col-span-10 border-2 border-[#D4D4D8] bg-white overflow-x-auto shadow-inner">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            onClick={handleSvgClick}
            onDragOver={(e) => {
              if (canEdit) e.preventDefault();
            }}
            onDrop={handleDropOnStaff}
            className={`w-full h-auto min-w-[640px] select-none bg-white ${canEdit ? 'cursor-crosshair' : 'cursor-default'}`}
          >
            {/* Interactive beat slot guides */}
            {Array.from({ length: numCols }, (_, col) => {
              const gx = colStart + col * colWidth;
              const isColActive =
                playingColumn !== null && (playingColumn % 100 === col);
              return (
                <rect
                  key={`col-bg-${col}`}
                  x={gx}
                  y={16}
                  width={colWidth}
                  height={svgHeight - 32}
                  fill={isColActive ? 'rgba(232, 185, 84, 0.22)' : 'transparent'}
                  stroke="rgba(17,17,17,0.05)"
                />
              );
            })}

            {/* Staves */}
            {rowLayouts.map((row) => (
              <g key={`staff-row-${row.row}`}>
                {/* Left barline / Grand Brace */}
                <line
                  x1={xStart}
                  y1={row.trebleBottomY - 8 * stepPx}
                  x2={xStart}
                  y2={row.bassBottomY !== null ? row.bassBottomY : row.trebleBottomY}
                  stroke="#111111"
                  strokeWidth="2.2"
                />
                {staffMode === 'grand' && row.bassBottomY !== null && (
                  <text
                    x={xStart - 16}
                    y={(row.trebleBottomY - 8 * stepPx + row.bassBottomY) / 2 + 28}
                    fontSize="78"
                    fill="#111111"
                    fontFamily="serif"
                  >
                    {'{'}
                  </text>
                )}

                {/* Treble 5 lines */}
                {[0, 2, 4, 6, 8].map((s) => (
                  <line
                    key={`t-${row.row}-${s}`}
                    x1={xStart}
                    y1={row.trebleBottomY - s * stepPx}
                    x2={xEnd}
                    y2={row.trebleBottomY - s * stepPx}
                    stroke="#111111"
                    strokeWidth="1.25"
                  />
                ))}
                <text x={xStart + 6} y={row.trebleBottomY - 8} fontSize="42" fill="#111111">
                  𝄞
                </text>
                {renderKeySigNodes('treble', row.trebleBottomY)}

                {/* Bass 5 lines for Grand Staff */}
                {row.bassBottomY !== null && (
                  <>
                    {[0, 2, 4, 6, 8].map((s) => (
                      <line
                        key={`b-${row.row}-${s}`}
                        x1={xStart}
                        y1={row.bassBottomY! - s * stepPx}
                        x2={xEnd}
                        y2={row.bassBottomY! - s * stepPx}
                        stroke="#111111"
                        strokeWidth="1.25"
                      />
                    ))}
                    <text x={xStart + 8} y={row.bassBottomY - 14} fontSize="36" fill="#111111">
                      𝄢
                    </text>
                    {renderKeySigNodes('bass', row.bassBottomY)}
                  </>
                )}

                {/* Right barline */}
                <line
                  x1={xEnd}
                  y1={row.trebleBottomY - 8 * stepPx}
                  x2={xEnd}
                  y2={row.bassBottomY !== null ? row.bassBottomY : row.trebleBottomY}
                  stroke="#111111"
                  strokeWidth="2"
                />
              </g>
            ))}

            {/* Measure barlines every 4 columns */}
            {[4, 8, 12].map((col) => {
              const bx = colStart + col * colWidth;
              return rowLayouts.map((row) => (
                <line
                  key={`bar-${row.row}-${col}`}
                  x1={bx}
                  y1={row.trebleBottomY - 8 * stepPx}
                  x2={bx}
                  y2={row.bassBottomY !== null ? row.bassBottomY : row.trebleBottomY}
                  stroke="#111111"
                  strokeOpacity="0.65"
                  strokeWidth="1.2"
                />
              ));
            })}

            {/* Rendered Notes & Rests */}
            {items.map((item) => {
              const rowMeta = rowLayouts[item.staffRow] || rowLayouts[0];
              const bottomY =
                item.clefTarget === 'bass' && rowMeta.bassBottomY !== null
                  ? rowMeta.bassBottomY
                  : rowMeta.trebleBottomY;
              const cx = colStart + item.column * colWidth + colWidth * 0.45;
              const isActive = playingColumn === item.staffRow * 100 + item.column;

              if (item.kind === 'rest') {
                const midY = bottomY - 4 * stepPx;
                const restColor = isActive ? '#B98324' : '#111111';
                return (
                  <g key={item.id}>
                    {item.duration === 'whole' && (
                      <rect x={cx - 8} y={bottomY - 6 * stepPx} width="16" height="6" fill={restColor} />
                    )}
                    {item.duration === 'half' && (
                      <rect x={cx - 8} y={bottomY - 4 * stepPx - 6} width="16" height="6" fill={restColor} />
                    )}
                    {item.duration === 'quarter' && (
                      <path
                        d={`M${cx - 3} ${midY - 12} L${cx + 4} ${midY - 4} L${cx - 3} ${midY + 3} L${cx + 4} ${midY + 10} C${cx - 1} ${midY + 11} ${cx - 2} ${midY + 15} ${cx + 3} ${midY + 18}`}
                        stroke={restColor}
                        strokeWidth="2.4"
                        fill="none"
                        strokeLinecap="round"
                      />
                    )}
                    {item.duration === 'eighth' && (
                      <g stroke={restColor} strokeWidth="2.2" fill={restColor}>
                        <circle cx={cx - 3} cy={midY - 4} r="3" />
                        <path
                          d={`M${cx - 2} ${midY - 4} Q${cx + 5} ${midY - 4} ${cx + 4} ${midY - 11} L${cx - 2} ${midY + 13}`}
                          fill="none"
                        />
                      </g>
                    )}
                    {item.duration === 'sixteenth' && (
                      <g stroke={restColor} strokeWidth="2" fill={restColor}>
                        <circle cx={cx - 3} cy={midY - 7} r="2.8" />
                        <circle cx={cx - 4} cy={midY + 1} r="2.8" />
                        <path
                          d={`M${cx - 2} ${midY - 7} Q${cx + 6} ${midY - 7} ${cx + 5} ${midY - 13} L${cx - 3} ${midY + 14}`}
                          fill="none"
                        />
                      </g>
                    )}
                  </g>
                );
              }

              const cy = bottomY - item.stepOffset * stepPx;
              const filled = item.duration !== 'whole' && item.duration !== 'half';
              const stemUp = item.stepOffset < 4;
              const stemX = stemUp ? cx + 6.5 : cx - 6.5;
              const stemY2 = stemUp ? cy - 34 : cy + 34;
              const dir = stemUp ? 1 : -1;
              const noteColor = isActive ? '#B98324' : '#111111';

              const ledgerSteps: number[] = [];
              for (let s = -2; s >= item.stepOffset; s -= 2) ledgerSteps.push(s);
              for (let s = 10; s <= item.stepOffset; s += 2) ledgerSteps.push(s);

              return (
                <g key={item.id}>
                  <title>{describeStepPitch(item.clefTarget, item.stepOffset)}</title>
                  {ledgerSteps.map((s) => (
                    <line
                      key={`${item.id}-led-${s}`}
                      x1={cx - 12}
                      y1={bottomY - s * stepPx}
                      x2={cx + 12}
                      y2={bottomY - s * stepPx}
                      stroke="#111111"
                      strokeWidth="1.3"
                    />
                  ))}
                  {item.accidental !== 'none' && (
                    <text x={cx - 18} y={cy + 5} fontSize="16" fontWeight="700" fill={noteColor}>
                      {item.accidental === 'sharp' ? '♯' : item.accidental === 'flat' ? '♭' : '♮'}
                    </text>
                  )}
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx="7.5"
                    ry="5.5"
                    transform={`rotate(-18 ${cx} ${cy})`}
                    fill={filled ? noteColor : '#FFFFFF'}
                    stroke={noteColor}
                    strokeWidth="2"
                  />
                  {item.duration !== 'whole' && (
                    <>
                      <line x1={stemX} y1={cy} x2={stemX} y2={stemY2} stroke={noteColor} strokeWidth="2" />
                      {(item.duration === 'eighth' || item.duration === 'sixteenth') && (
                        <path
                          d={`M${stemX} ${stemY2} Q${stemX + 12} ${stemY2 + 10 * dir} ${stemX + 7} ${stemY2 + 20 * dir}`}
                          stroke={noteColor}
                          strokeWidth="2.2"
                          fill="none"
                        />
                      )}
                      {item.duration === 'sixteenth' && (
                        <path
                          d={`M${stemX} ${stemY2 + 7 * dir} Q${stemX + 12} ${stemY2 + 17 * dir} ${stemX + 7} ${stemY2 + 27 * dir}`}
                          stroke={noteColor}
                          strokeWidth="2.2"
                          fill="none"
                        />
                      )}
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Side Piano Playback Button Panel */}
        <div className="md:col-span-2 border border-white/15 bg-[#0E121A] p-3 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#E8B954]">
              Staff Playback
            </p>
            <button
              type="button"
              onClick={handlePlayBoard}
              disabled={items.length === 0}
              className="w-full bg-[#E8B954] hover:bg-[#F7D986] text-[#06080D] font-bold py-3 px-3 text-xs inline-flex flex-col items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {isPlaying ? <Square className="w-5 h-5" /> : <Play className="w-5 h-5" />}
              <span>{isPlaying ? 'Stop Example' : 'Play Written Example on Piano'}</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold text-[#B3A996]">
              Tempo: <span className="text-white">{tempoBpm} BPM</span>
            </label>
            <select
              value={tempoBpm}
              onChange={(e) => setTempoBpm(Number(e.target.value))}
              className="w-full bg-[#06080D] border border-white/20 px-2 py-1.5 text-xs font-bold text-white"
            >
              <option value={72}>72 BPM (Adagio)</option>
              <option value={96}>96 BPM (Andante)</option>
              <option value={116}>116 BPM (Moderato)</option>
            </select>
            <p className="text-[10px] text-[#B3A996] leading-relaxed">
              Plays written notes left-to-right using the studio acoustic piano sound.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
