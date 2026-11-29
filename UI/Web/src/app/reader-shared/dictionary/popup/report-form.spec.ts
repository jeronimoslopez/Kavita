import {ReadingGroup} from '../../../_models/dictionary/dictionary';
import {
  canSendReport,
  EMPTY_REPORT_DRAFT,
  expectedChoices,
  noteTooLong,
  offersExpected,
  REPORT_KINDS,
  REPORT_NOTE_LIMIT,
  reportInput,
  reportSpotKey,
  withExpected,
  withKind,
} from './report-form';

const group = (seq: number, ...readings: string[]): ReadingGroup => ({seq, readings, common: true, senses: [], rank: null});

/** Three groups with じょうず in two of them */
const GROUPS = [group(1, 'じょうず'), group(2, 'うわて', 'じょうず'), group(3, 'かみて')];

describe('report form', () => {
  it('offers the five kinds the contract names, in order', () => {
    expect(REPORT_KINDS).toEqual(['reading', 'split', 'definition', 'order', 'other']);
  });

  it('asks for the right reading only for a reading or an order report', () => {
    expect(REPORT_KINDS.filter(offersExpected)).toEqual(['reading', 'order']);
    expect(offersExpected(null)).toBe(false);
  });

  it('offers every reading of the groups in tab order, each once', () => {
    expect(expectedChoices(GROUPS)).toEqual(['じょうず', 'うわて', 'かみて']);
    expect(expectedChoices([])).toEqual([]);
  });

  it('drops the picked reading when the kind changes to one that does not ask for it', () => {
    let draft = withKind(EMPTY_REPORT_DRAFT, 'reading');
    draft = withExpected(draft, 'うわて');
    expect(withKind(draft, 'order').expected).toBe('うわて');
    expect(withKind(draft, 'definition')).toEqual({kind: 'definition', expected: null, note: ''});
  });

  it('unpicks a reading when it is picked again', () => {
    const draft = withExpected(withKind(EMPTY_REPORT_DRAFT, 'reading'), 'かみて');
    expect(withExpected(draft, 'かみて').expected).toBeNull();
    expect(withExpected(draft, 'うわて').expected).toBe('うわて');
  });

  it('needs a kind and a note within the limit once trimmed', () => {
    expect(canSendReport(EMPTY_REPORT_DRAFT)).toBe(false);
    const draft = withKind(EMPTY_REPORT_DRAFT, 'other');
    expect(canSendReport(draft)).toBe(true);
    expect(noteTooLong('  ' + 'あ'.repeat(REPORT_NOTE_LIMIT) + '\n')).toBe(false);
    expect(canSendReport({...draft, note: 'あ'.repeat(REPORT_NOTE_LIMIT + 1)})).toBe(false);
  });

  it('builds the body with a trimmed note, null for an empty one, and the open tab', () => {
    const draft = {kind: 'reading' as const, expected: 'うわて', note: '  the book reads it うわて  '};
    expect(reportInput(draft, GROUPS, 1)).toEqual({kind: 'reading', note: 'the book reads it うわて', expected: 'うわて', shown: 1});
    expect(reportInput({...draft, note: '   '}, GROUPS, 0)?.note).toBeNull();
    expect(reportInput({...draft, kind: null}, GROUPS, 0)).toBeNull();
  });

  it('leaves out a reading the groups do not have or a kind that does not ask for one', () => {
    expect(reportInput({kind: 'reading', expected: 'ほし', note: ''}, GROUPS, 0)?.expected).toBeNull();
    expect(reportInput({kind: 'split', expected: 'うわて', note: ''}, GROUPS, 0)?.expected).toBeNull();
    expect(reportInput({kind: 'order', expected: 'かみて', note: ''}, GROUPS, -1)).toEqual(
      {kind: 'order', note: null, expected: 'かみて', shown: 0});
  });

  it('keys a spot by chapter, page, block, offset and part', () => {
    const spot = {chapterId: 5, page: 2, block: 4, s: 7, sub: null};
    expect(reportSpotKey(spot)).toBe(reportSpotKey({...spot}));
    expect(reportSpotKey(spot)).not.toBe(reportSpotKey({...spot, sub: 0}));
    expect(reportSpotKey({...spot, page: 3})).not.toBe(reportSpotKey(spot));
  });
});
