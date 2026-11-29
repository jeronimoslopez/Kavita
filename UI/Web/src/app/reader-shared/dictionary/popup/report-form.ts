import {ReadingGroup, WordReportInput, WordReportKind} from '../../../_models/dictionary/dictionary';

/** In the order the form offers them */
export const REPORT_KINDS: readonly WordReportKind[] = ['reading', 'split', 'definition', 'order', 'other'];

/** The longest note the server takes, counted after trimming */
export const REPORT_NOTE_LIMIT = 1000;

/** What the report form holds while the reporter fills it in */
export interface ReportDraft {
  kind: WordReportKind | null;
  /** Hiragana, one of expectedChoices, or null */
  expected: string | null;
  /** As typed */
  note: string;
}

export const EMPTY_REPORT_DRAFT: ReportDraft = Object.freeze({kind: null, expected: null, note: ''}) as ReportDraft;

/** A spot the popup can report, named the way a lookup names it */
export interface ReportSpot {
  chapterId: number;
  page: number;
  block: number;
  s: number;
  sub: number | null;
}

/** True for the kinds that ask which reading is right */
export function offersExpected(kind: WordReportKind | null): boolean {
  return kind === 'reading' || kind === 'order';
}

/** Every reading of the groups in tab order, each once, which are the readings the server takes as expected */
export function expectedChoices(groups: readonly ReadingGroup[]): string[] {
  return [...new Set(groups.flatMap(g => g.readings))];
}

export function noteTooLong(note: string): boolean {
  return note.trim().length > REPORT_NOTE_LIMIT;
}

/** Picks a kind. A kind that doesn't ask for a reading drops the one picked */
export function withKind(draft: ReportDraft, kind: WordReportKind): ReportDraft {
  return {...draft, kind, expected: offersExpected(kind) ? draft.expected : null};
}

/** Picks a reading, or unpicks it when it's the one already picked */
export function withExpected(draft: ReportDraft, reading: string): ReportDraft {
  return {...draft, expected: draft.expected === reading ? null : reading};
}

export function canSendReport(draft: ReportDraft): boolean {
  return draft.kind !== null && !noteTooLong(draft.note);
}

/**
 * The body the popup sends, or null when the draft can't be sent yet. An expected reading the groups don't have, or one
 * left over from a kind that doesn't ask for it, is dropped
 * @param groups The groups the popup shows, in tab order
 * @param shown The index of the open tab in groups
 */
export function reportInput(draft: ReportDraft, groups: readonly ReadingGroup[], shown: number): WordReportInput | null {
  if (draft.kind === null || !canSendReport(draft)) return null;
  const expected = offersExpected(draft.kind) && draft.expected !== null && expectedChoices(groups).includes(draft.expected)
    ? draft.expected
    : null;
  const note = draft.note.trim();
  return {kind: draft.kind, note: note === '' ? null : note, expected, shown: Math.max(0, shown)};
}

/** The same key for the same spot, so a report and a later tap on that spot can be matched */
export function reportSpotKey(spot: ReportSpot): string {
  return `${spot.chapterId}:${spot.page}:${spot.block}:${spot.s}:${spot.sub ?? ''}`;
}
