import {Token} from '../../_models/dictionary/dictionary';

/** JLPT N2 or N1, or a newspaper form that sits on no JLPT list */
export type GrammarLevel = 'N2' | 'N1' | 'news';

/** One entry of shimen's grammar list, as grammar-data/grammar-patterns.json holds it */
export interface GrammarPattern {
  /** A slug that never changes once written */
  id: string;
  level: GrammarLevel;
  /** The pattern as shown, in Japanese */
  pattern: string;
  /** A one-line English meaning */
  meaning: string;
  /** Literal strings whose presence in a text points at the entry */
  stems: string[];
}

/**
 * Levels the book reader leaves out. The newspaper forms fire mostly on plain verbs in fiction, such as を受け in
 * 受け継ぐ and としてい in しようとしていた
 */
export const SKIPPED_LEVELS: ReadonlySet<GrammarLevel> = new Set<GrammarLevel>(['news']);

/**
 * Stems the book reader leaves out, by entry id. In a sample of book pages each fired mostly on an ordinary word or on
 * another use of the same kana, such as 以上 for any amount over, ことは in そんなことは and 際に in 実際に. An entry
 * left with no stems never shows. shimen keeps them because a model there checks every shortlisted entry
 */
export const SKIPPED_STEMS: Readonly<Record<string, readonly string[]>> = {
  'amari': ['あまり', '余り'],
  'de-are-de-are': ['だろうが'],
  'gachi': ['がち'],
  'ijou-wa': ['以上'],
  'koto-wa-ga': ['ことは'],
  'nagara-mo': ['ながら、'],
  'ni-watatte': ['にわた'],
  'no-moto-de': ['の下'],
  'nuku': ['抜く', '抜いた', '抜いて', '抜き', 'ぬく', 'ぬいた', 'ぬいて'],
  'sai': ['際に', '際、', '際の', '際は'],
  'to-iu-ka-to-iu-ka': ['というか'],
  'to-wa-surprise': ['なんて', 'とは、'],
  'uru': ['得た'],
  'you-ga-mai-ga': ['まいと'],
  'you-ga-you-ga': ['ようと', 'ろうと'],
  'you-tomo': ['くとも'],
};

/** The entries the book reader matches, in list order, without the skipped levels and stems */
export function usablePatterns(patterns: readonly GrammarPattern[]): GrammarPattern[] {
  const usable: GrammarPattern[] = [];
  for (const pattern of patterns) {
    if (SKIPPED_LEVELS.has(pattern.level)) continue;
    const skipped = Object.hasOwn(SKIPPED_STEMS, pattern.id) ? SKIPPED_STEMS[pattern.id] : [];
    const stems = pattern.stems.filter(stem => stem !== '' && !skipped.includes(stem));
    if (stems.length > 0) usable.push({...pattern, stems});
  }
  return usable;
}

/** Letters only, so punctuation, digits and spaces end a run of grammar */
const GRAMMAR_TEXT = /^\p{L}+$/u;

/**
 * The span a tap on the top-level token at `index` covers for grammar, as UTF-16 offsets into the block's text. It is
 * the token followed by the run of tokens with no word right after it, such as まい and と after なる, and the run
 * stops at a token with a word or one that holds anything but letters
 */
export function grammarSpan(text: string, tokens: readonly Token[], index: number): {s: number, e: number} {
  const [s, tokenE] = tokens[index];
  let e = tokenE;
  for (let i = index + 1; i < tokens.length; i++) {
    const [ts, te, w] = tokens[i];
    if (w !== null || !GRAMMAR_TEXT.test(text.slice(ts, te))) break;
    e = te;
  }
  return {s, e};
}

/**
 * The entries a tap on the top-level token at `index` may be part of, in list order and each once. An entry matches
 * when one of its stems occurs in the block's text overlapping the tap's grammarSpan. An entry whose every match lies
 * inside a longer match of another entry gives way to it, so ばかりに yields to とばかりに. Stems are plain text and
 * nothing checks the sense, so a match is a guess
 *
 * @param patterns From usablePatterns
 * @param text The block's text, which the token offsets index in UTF-16 units as JavaScript strings do
 */
export function grammarNotes(patterns: readonly GrammarPattern[], text: string, tokens: readonly Token[],
                             index: number): GrammarPattern[] {
  if (index < 0 || index >= tokens.length) return [];
  const {s, e} = grammarSpan(text, tokens, index);
  const found: {pattern: GrammarPattern, matches: [number, number][]}[] = [];
  for (const pattern of patterns) {
    const matches: [number, number][] = [];
    for (const stem of pattern.stems) {
      for (let at = text.indexOf(stem); at >= 0; at = text.indexOf(stem, at + 1)) {
        const end = at + stem.length;
        if (at < e && end > s) matches.push([at, end]);
      }
    }
    if (matches.length > 0) found.push({pattern, matches});
  }
  return found
    .filter(f => !f.matches.every(([ms, me]) => found.some(o => o !== f && o.matches.some(([os, oe]) =>
      os <= ms && me <= oe && oe - os > me - ms))))
    .map(f => f.pattern);
}

let loaded: Promise<readonly GrammarPattern[]> | null = null;

/**
 * The usable entries, read once. The list is a chunk of its own, so a reader that never opens the popup never loads
 * it. A failed load is forgotten, so the next call tries again
 */
export function loadGrammarPatterns(): Promise<readonly GrammarPattern[]> {
  loaded ??= import('./grammar-data/grammar-patterns.json')
    .then(module => usablePatterns(module.default as GrammarPattern[]))
    .catch(error => {
      loaded = null;
      throw error;
    });
  return loaded;
}
