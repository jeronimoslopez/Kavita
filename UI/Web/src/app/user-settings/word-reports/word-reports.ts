import {WordReport} from '../../_models/dictionary/dictionary';

/** Characters that end a sentence, where the shown sentence stops */
const SENTENCE_ENDS = '。！？!?\n';

/** The most characters shown on each side of the reported word */
export const SENTENCE_RADIUS = 80;

/** A report's block text cut down to the sentence around the reported word */
export interface SentenceParts {
  before: string;
  word: string;
  after: string;
  /** The shown text starts or ends inside a sentence, so the page marks the cut */
  clippedStart: boolean;
  clippedEnd: boolean;
}

/**
 * The sentence holding `text.slice(s, e)`, from just after the last sentence end before it to the first sentence end
 * after it, at most `radius` characters on each side
 */
export function sentenceParts(text: WordReport['text'], radius = SENTENCE_RADIUS): SentenceParts {
  const full = text.text;
  const s = Math.min(Math.max(text.s, 0), full.length);
  const e = Math.min(Math.max(text.e, s), full.length);

  let start = s;
  while (start > 0 && !SENTENCE_ENDS.includes(full[start - 1]) && s - start < radius) start--;
  let end = e;
  while (end < full.length && end - e < radius) {
    end++;
    if (SENTENCE_ENDS.includes(full[end - 1])) break;
  }

  return {
    before: full.slice(start, s),
    word: full.slice(s, e),
    after: full.slice(e, end).replace(/\n$/, ''),
    clippedStart: start > 0 && !SENTENCE_ENDS.includes(full[start - 1]),
    clippedEnd: end < full.length && !SENTENCE_ENDS.includes(full[end - 1]),
  };
}

/** The first reading of the tab the reporter had open, or the resolver's pick when there were no tabs */
export function shownReading(report: WordReport): string | null {
  return report.answer.groups[report.shown]?.readings[0] ?? report.answer.pick;
}

/** A fixed report's reading as the popup first showed it and as the reporter said it should be */
export interface BeforeAndAfter {
  before: string;
  after: string;
}

/**
 * The first reading of the stored answer's first group, the tab the popup opened on, against the expected reading. Null
 * unless the report is fixed, has an expected reading, and its answer had a reading that differs from it
 */
export function beforeAndAfter(report: WordReport): BeforeAndAfter | null {
  if (report.status !== 'fixed' || report.expected === null) return null;
  const before = report.answer.groups[0]?.readings[0] ?? report.answer.pick;
  if (before === null || before === undefined || before === report.expected) return null;
  return {before, after: report.expected};
}

/** A resolved report the reporter hasn't seen yet */
export function isNewlyResolved(report: WordReport): boolean {
  return (report.status === 'fixed' || report.status === 'wontfix') && !report.seen;
}
