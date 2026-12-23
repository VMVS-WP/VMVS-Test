import type { AccidentalType, LessonArchive, NotationDuration, WhiteboardNotationItem, WhiteboardSnapshot } from '../types.ts';

export const KEY_SIGNATURE_ACCIDENTALS: Record<string, { type: 'sharp' | 'flat' | 'none'; count: number; label: string }> = {
  C: { type: 'none', count: 0, label: 'C Maj / A Min (0)' },
  G: { type: 'sharp', count: 1, label: 'G Maj / E Min (1♯)' },
  D: { type: 'sharp', count: 2, label: 'D Maj / B Min (2♯)' },
  A: { type: 'sharp', count: 3, label: 'A Maj / F♯ Min (3♯)' },
  E: { type: 'sharp', count: 4, label: 'E Maj / C♯ Min (4♯)' },
  B: { type: 'sharp', count: 5, label: 'B Maj / G♯ Min (5♯)' },
  'F#': { type: 'sharp', count: 6, label: 'F♯ Maj / D♯ Min (6♯)' },
  'C#': { type: 'sharp', count: 7, label: 'C♯ Maj / A♯ Min (7♯)' },
  F: { type: 'flat', count: 1, label: 'F Maj / D Min (1♭)' },
  Bb: { type: 'flat', count: 2, label: 'B♭ Maj / G Min (2♭)' },
  Eb: { type: 'flat', count: 3, label: 'E♭ Maj / C Min (3♭)' },
  Ab: { type: 'flat', count: 4, label: 'A♭ Maj / F Min (4♭)' },
  Db: { type: 'flat', count: 5, label: 'D♭ Maj / B♭ Min (5♭)' },
  Gb: { type: 'flat', count: 6, label: 'G♭ Maj / E♭ Min (6♭)' },
  Cb: { type: 'flat', count: 7, label: 'C♭ Maj / A♭ Min (7♭)' },
};

const SHARP_ORDER_PITCH_CLASSES = [5, 0, 7, 2, 9, 4, 11]; // F, C, G, D, A, E, B
const FLAT_ORDER_PITCH_CLASSES = [11, 4, 9, 2, 7, 0, 5]; // B, E, A, D, G, C, F

const TREBLE_BOTTOM_LINE_STEP = 30; // E4 in diatonic steps (C0 = 0, D0 = 1, ... C4 = 28, D4 = 29, E4 = 30)
const BASS_BOTTOM_LINE_STEP = 18; // G2 in diatonic steps (C2 = 14, D2 = 15, E2 = 16, F2 = 17, G2 = 18)
const DIATONIC_SEMITONES = [0, 2, 4, 5, 7, 9, 11];

export function notationItemToMidi(item: WhiteboardNotationItem, keySignature: string): number {
  const baseStep = item.clefTarget === 'bass' ? BASS_BOTTOM_LINE_STEP : TREBLE_BOTTOM_LINE_STEP;
  const diatonicIdx = baseStep + item.stepOffset;
  const octave = Math.floor(diatonicIdx / 7);
  const degree = ((diatonicIdx % 7) + 7) % 7;
  const naturalPc = DIATONIC_SEMITONES[degree];
  let midi = (octave + 1) * 12 + naturalPc;

  if (item.accidental === 'sharp') return midi + 1;
  if (item.accidental === 'flat') return midi - 1;
  if (item.accidental === 'natural') return midi;

  const keyInfo = KEY_SIGNATURE_ACCIDENTALS[keySignature] || KEY_SIGNATURE_ACCIDENTALS.C;
  if (keyInfo.type === 'sharp') {
    const affected = SHARP_ORDER_PITCH_CLASSES.slice(0, keyInfo.count);
    if (affected.includes(naturalPc)) midi += 1;
  } else if (keyInfo.type === 'flat') {
    const affected = FLAT_ORDER_PITCH_CLASSES.slice(0, keyInfo.count);
    if (affected.includes(naturalPc)) midi -= 1;
  }
  return midi;
}

export function durationToBeats(duration: NotationDuration): number {
  switch (duration) {
    case 'whole':
      return 4;
    case 'half':
      return 2;
    case 'quarter':
      return 1;
    case 'eighth':
      return 0.5;
    case 'sixteenth':
      return 0.25;
  }
}

export function describeStepPitch(clef: 'treble' | 'bass', stepOffset: number): string {
  const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const baseStep = clef === 'bass' ? BASS_BOTTOM_LINE_STEP : TREBLE_BOTTOM_LINE_STEP;
  const absStep = baseStep + stepOffset;
  const octave = Math.floor(absStep / 7);
  const letter = letters[((absStep % 7) + 7) % 7];
  return `${letter}${octave}`;
}

export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TREBLE_SHARP_STEPS = [8, 5, 9, 6, 3, 7, 4];
const TREBLE_FLAT_STEPS = [4, 7, 3, 6, 2, 5, 1];
const BASS_SHARP_STEPS = [6, 3, 7, 4, 1, 5, 2];
const BASS_FLAT_STEPS = [2, 5, 1, 4, 0, 3, -1];

function accidentalGlyph(type: AccidentalType): string {
  if (type === 'sharp') return '♯';
  if (type === 'flat') return '♭';
  if (type === 'natural') return '♮';
  return '';
}

function renderStaffLinesSvg(x1: number, x2: number, bottomY: number, stepPx: number): string {
  const lines: string[] = [];
  for (let s = 0; s <= 8; s += 2) {
    const y = bottomY - s * stepPx;
    lines.push(`<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#111111" stroke-width="1.25" />`);
  }
  return lines.join('');
}

function renderKeySigSvg(
  clef: 'treble' | 'bass',
  keySignature: string,
  startX: number,
  bottomY: number,
  stepPx: number
): string {
  const info = KEY_SIGNATURE_ACCIDENTALS[keySignature] || KEY_SIGNATURE_ACCIDENTALS.C;
  if (info.type === 'none' || info.count === 0) return '';
  const steps =
    clef === 'treble'
      ? info.type === 'sharp'
        ? TREBLE_SHARP_STEPS
        : TREBLE_FLAT_STEPS
      : info.type === 'sharp'
        ? BASS_SHARP_STEPS
        : BASS_FLAT_STEPS;
  const glyph = info.type === 'sharp' ? '♯' : '♭';
  return steps
    .slice(0, info.count)
    .map((st, idx) => {
      const x = startX + idx * 10;
      const y = bottomY - st * stepPx + 5;
      return `<text x="${x}" y="${y}" font-size="16" font-weight="700" fill="#111111">${glyph}</text>`;
    })
    .join('');
}

function renderNotationItemSvg(
  item: WhiteboardNotationItem,
  x: number,
  bottomY: number,
  stepPx: number
): string {
  if (item.kind === 'rest') {
    const midY = bottomY - 4 * stepPx;
    switch (item.duration) {
      case 'whole':
        return `<rect x="${x - 8}" y="${bottomY - 6 * stepPx}" width="16" height="6" fill="#111111" />`;
      case 'half':
        return `<rect x="${x - 8}" y="${bottomY - 4 * stepPx - 6}" width="16" height="6" fill="#111111" />`;
      case 'quarter':
        return `<path d="M${x - 3} ${midY - 12} L${x + 4} ${midY - 4} L${x - 3} ${midY + 3} L${x + 4} ${midY + 10} C${x - 1} ${midY + 11} ${x - 2} ${midY + 15} ${x + 3} ${midY + 18}" stroke="#111111" stroke-width="2.4" fill="none" stroke-linecap="round" />`;
      case 'eighth':
        return `<g stroke="#111111" stroke-width="2.2" fill="#111111"><circle cx="${x - 3}" cy="${midY - 4}" r="3" /><path d="M${x - 2} ${midY - 4} Q${x + 5} ${midY - 4} ${x + 4} ${midY - 11} L${x - 2} ${midY + 13}" fill="none" /></g>`;
      case 'sixteenth':
        return `<g stroke="#111111" stroke-width="2" fill="#111111"><circle cx="${x - 3}" cy="${midY - 7}" r="2.8" /><circle cx="${x - 4}" cy="${midY + 1}" r="2.8" /><path d="M${x - 2} ${midY - 7} Q${x + 6} ${midY - 7} ${x + 5} ${midY - 13} L${x - 3} ${midY + 14}" fill="none" /></g>`;
    }
  }

  const y = bottomY - item.stepOffset * stepPx;
  const parts: string[] = [];

  // Ledger lines below bottom line (stepOffset <= -2)
  for (let s = -2; s >= item.stepOffset; s -= 2) {
    const ly = bottomY - s * stepPx;
    parts.push(`<line x1="${x - 12}" y1="${ly}" x2="${x + 12}" y2="${ly}" stroke="#111111" stroke-width="1.3" />`);
  }
  // Ledger lines above top line (stepOffset >= 10)
  for (let s = 10; s <= item.stepOffset; s += 2) {
    const ly = bottomY - s * stepPx;
    parts.push(`<line x1="${x - 12}" y1="${ly}" x2="${x + 12}" y2="${ly}" stroke="#111111" stroke-width="1.3" />`);
  }

  if (item.accidental !== 'none') {
    parts.push(
      `<text x="${x - 18}" y="${y + 5}" font-size="16" font-weight="700" fill="#111111">${accidentalGlyph(item.accidental)}</text>`
    );
  }

  const filled = item.duration !== 'whole' && item.duration !== 'half';
  parts.push(
    `<ellipse cx="${x}" cy="${y}" rx="7.5" ry="5.5" transform="rotate(-18 ${x} ${y})" fill="${
      filled ? '#111111' : '#FFFFFF'
    }" stroke="#111111" stroke-width="2" />`
  );

  if (item.duration !== 'whole') {
    const stemUp = item.stepOffset < 4;
    const stemX = stemUp ? x + 6.5 : x - 6.5;
    const stemY2 = stemUp ? y - 34 : y + 34;
    parts.push(`<line x1="${stemX}" y1="${y}" x2="${stemX}" y2="${stemY2}" stroke="#111111" stroke-width="2" />`);
    if (item.duration === 'eighth' || item.duration === 'sixteenth') {
      const dir = stemUp ? 1 : -1;
      parts.push(
        `<path d="M${stemX} ${stemY2} Q${stemX + 12} ${stemY2 + 10 * dir} ${stemX + 7} ${stemY2 + 20 * dir}" stroke="#111111" stroke-width="2.2" fill="none" />`
      );
      if (item.duration === 'sixteenth') {
        parts.push(
          `<path d="M${stemX} ${stemY2 + 7 * dir} Q${stemX + 12} ${stemY2 + 17 * dir} ${stemX + 7} ${stemY2 + 27 * dir}" stroke="#111111" stroke-width="2.2" fill="none" />`
        );
      }
    }
  }

  return parts.join('');
}

export function buildWhiteboardSvgMarkup(snapshot: WhiteboardSnapshot): string {
  const width = 920;
  const stepPx = 6;
  const rows = snapshot.staffMode === 'grand' ? [0, 1] : [0, 1];
  const height = snapshot.staffMode === 'grand' ? 370 : 280;
  const xStart = 32;
  const xEnd = 892;
  const keySig = snapshot.keySignature || 'C';
  const keyInfo = KEY_SIGNATURE_ACCIDENTALS[keySig] || KEY_SIGNATURE_ACCIDENTALS.C;
  const colStart = 128 + keyInfo.count * 10;
  const colWidth = (xEnd - colStart - 20) / 16;

  const staffBlocks: string[] = [];

  if (snapshot.staffMode === 'grand') {
    rows.forEach((rowIdx) => {
      const trebleBottomY = 78 + rowIdx * 175;
      const bassBottomY = trebleBottomY + 86;
      staffBlocks.push(
        `<line x1="${xStart}" y1="${trebleBottomY - 8 * stepPx}" x2="${xStart}" y2="${bassBottomY}" stroke="#111111" stroke-width="2.2" />`
      );
      staffBlocks.push(
        `<text x="${xStart - 16}" y="${(trebleBottomY - 8 * stepPx + bassBottomY) / 2 + 28}" font-size="78" fill="#111111" font-family="serif">{</text>`
      );
      staffBlocks.push(renderStaffLinesSvg(xStart, xEnd, trebleBottomY, stepPx));
      staffBlocks.push(renderStaffLinesSvg(xStart, xEnd, bassBottomY, stepPx));
      staffBlocks.push(`<text x="${xStart + 6}" y="${trebleBottomY - 8}" font-size="42" fill="#111111">𝄞</text>`);
      staffBlocks.push(`<text x="${xStart + 8}" y="${bassBottomY - 14}" font-size="36" fill="#111111">𝄢</text>`);
      staffBlocks.push(renderKeySigSvg('treble', keySig, xStart + 46, trebleBottomY, stepPx));
      staffBlocks.push(renderKeySigSvg('bass', keySig, xStart + 46, bassBottomY, stepPx));
      staffBlocks.push(`<line x1="${xEnd}" y1="${trebleBottomY - 8 * stepPx}" x2="${xEnd}" y2="${bassBottomY}" stroke="#111111" stroke-width="2" />`);
    });
  } else {
    [0, 1].forEach((rowIdx) => {
      const trebleBottomY = 82 + rowIdx * 125;
      staffBlocks.push(
        `<line x1="${xStart}" y1="${trebleBottomY - 8 * stepPx}" x2="${xStart}" y2="${trebleBottomY}" stroke="#111111" stroke-width="2" />`
      );
      staffBlocks.push(renderStaffLinesSvg(xStart, xEnd, trebleBottomY, stepPx));
      staffBlocks.push(`<text x="${xStart + 6}" y="${trebleBottomY - 8}" font-size="42" fill="#111111">𝄞</text>`);
      staffBlocks.push(renderKeySigSvg('treble', keySig, xStart + 46, trebleBottomY, stepPx));
      staffBlocks.push(`<line x1="${xEnd}" y1="${trebleBottomY - 8 * stepPx}" x2="${xEnd}" y2="${trebleBottomY}" stroke="#111111" stroke-width="2" />`);
    });
  }

  const itemSvgs = (snapshot.items || []).map((item) => {
    const x = colStart + item.column * colWidth + colWidth * 0.45;
    let bottomY = 82 + item.staffRow * 125;
    if (snapshot.staffMode === 'grand') {
      const trebleBottomY = 78 + item.staffRow * 175;
      bottomY = item.clefTarget === 'bass' ? trebleBottomY + 86 : trebleBottomY;
    }
    return renderNotationItemSvg(item, x, bottomY, stepPx);
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;background:#FFFFFF;border:1px solid #D4D4D8;">${staffBlocks.join('')}${itemSvgs.join('')}</svg>`;
}

export function downloadLessonNotesPackage(archive: LessonArchive): void {
  const safeTitle = escapeHtml(archive.serviceName || 'Private Voice Lesson');
  const safeDate = escapeHtml(archive.date || new Date().toISOString().slice(0, 10));
  const safeTeacher = escapeHtml(archive.teacherName || 'Vocal Mastery Faculty');
  const safeStudent = escapeHtml(archive.studentDisplay || 'Vocalist');
  const safeStudentNotes = escapeHtml(archive.studentNotes || 'No personal notes added for this session.');
  const safeAiNotes = escapeHtml(archive.aiStructuredNotes || 'No AI summary generated yet for this session.');
  const safeHighlight = escapeHtml(archive.summaryHighlight3Sentences || '');
  const safeAiTranscript = escapeHtml(archive.aiTranscript || '');

  const remarksHtml =
    archive.teacherRemarks.length > 0
      ? archive.teacherRemarks
          .map(
            (r) =>
              `<div style="border-left:3px solid #E8B954;padding:10px 14px;margin-bottom:10px;background:#0E121A;">
                <div style="font-size:12px;color:#F5E7C8;margin-bottom:4px;"><strong>${escapeHtml(r.author)}</strong> · ${escapeHtml(new Date(r.createdAt).toLocaleString())}</div>
                <div style="font-size:14px;color:#FFFFFF;white-space:pre-wrap;">${escapeHtml(r.text)}</div>
              </div>`
          )
          .join('')
      : '<p style="color:#B3A996;font-size:14px;">No teacher remarks recorded for this lesson yet.</p>';

  const whiteboardsHtml =
    archive.whiteboards.length > 0
      ? archive.whiteboards
          .map((wb, idx) => {
            const svg = buildWhiteboardSvgMarkup(wb);
            return `<div style="margin-bottom:20px;border:1px solid #232A38;padding:14px;background:#06080D;">
              <div style="font-size:13px;color:#E8B954;font-weight:700;margin-bottom:8px;">
                Whiteboard #${idx + 1}: ${escapeHtml(wb.title)} (${wb.staffMode === 'grand' ? 'Grand Staff R & L Hand' : 'Treble Clef Staves'} · Key of ${escapeHtml(wb.keySignature)})
              </div>
              ${svg}
            </div>`;
          })
          .join('')
      : '<p style="color:#B3A996;font-size:14px;">No musical whiteboards were saved during this session.</p>';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Vocal Mastery Voice Studio — Lesson Notes (${safeDate})</title>
<style>h1,h2,h3{font-family:'Cinzel',Georgia,serif;color:#F5E7C8;letter-spacing:0.03em;}</style>
</head>
<body style="margin:0;padding:32px;background:#06080D;color:#FBF6EC;font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;line-height:1.6;">
  <div style="max-width:940px;margin:0 auto;">
    <div style="border-bottom:2px solid #E8B954;padding-bottom:18px;margin-bottom:24px;">
      <p style="margin:0;color:#F5E7C8;font-size:12px;text-transform:uppercase;letter-spacing:0.14em;">Vocal Mastery Voice Studio · Lesson Notes &amp; Whiteboards</p>
      <h1 style="margin:6px 0 8px;font-size:28px;color:#FFFFFF;">${safeTitle}</h1>
      <p style="margin:0;font-size:14px;color:#EDE5D5;">
        Date: <strong>${safeDate}</strong> · Teacher: <strong>${safeTeacher}</strong> · Student: <strong>${safeStudent}</strong>
      </p>
    </div>

    <section style="margin-bottom:28px;">
      <h2 style="font-size:18px;color:#E8B954;margin-bottom:10px;">Teacher Remarks &amp; Action Plan</h2>
      ${remarksHtml}
    </section>

    <section style="margin-bottom:28px;">
      <h2 style="font-size:18px;color:#F5E7C8;margin-bottom:10px;">Student Lesson Notes</h2>
      <div style="background:#0E121A;border:1px solid #232A38;padding:14px;white-space:pre-wrap;font-size:14px;">${safeStudentNotes}</div>
    </section>

    ${
      safeHighlight
        ? `<section style="margin-bottom:28px;">
            <h2 style="font-size:18px;color:#E8B954;margin-bottom:10px;">3-Sentence Lesson Highlight Summary (90-Day Portal Copy)</h2>
            <div style="background:#0E121A;border-left:4px solid #E8B954;padding:14px;font-size:15px;color:#FBF6EC;">${safeHighlight}</div>
          </section>`
        : ''
    }

    <section style="margin-bottom:28px;">
      <h2 style="font-size:18px;color:#E8B954;margin-bottom:10px;">AI-Generated Full Written Lesson Notes</h2>
      <div style="background:#0E121A;border:1px solid #232A38;padding:14px;white-space:pre-wrap;font-size:14px;">${safeAiNotes}</div>
    </section>

    ${
      safeAiTranscript
        ? `<section style="margin-bottom:28px;">
            <h2 style="font-size:18px;color:#F5E7C8;margin-bottom:10px;">Verbatim Session Transcript</h2>
            <div style="background:#0E121A;border:1px solid #232A38;padding:14px;white-space:pre-wrap;font-size:13px;color:#DCD3C2;">${safeAiTranscript}</div>
          </section>`
        : ''
    }

    <section style="margin-bottom:28px;">
      <h2 style="font-size:18px;color:#E8B954;margin-bottom:12px;">Music Whiteboards Used in This Lesson</h2>
      ${whiteboardsHtml}
    </section>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Vocal-Mastery-Lesson-Notes-${archive.date || 'session'}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
