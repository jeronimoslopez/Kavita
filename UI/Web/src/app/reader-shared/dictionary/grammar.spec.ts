import {Token} from '../../_models/dictionary/dictionary';
import list from './grammar-data/grammar-patterns.json';
import {
  GrammarPattern,
  grammarNotes,
  grammarSpan,
  loadGrammarPatterns,
  SKIPPED_LEVELS,
  SKIPPED_STEMS,
  usablePatterns,
} from './grammar';

const all = list as GrammarPattern[];
const usable = usablePatterns(all);

/** Tokens from the text sidecar for 父のようにはなるまいと思って, words at 父, よう, なる and 思っ */
const father = '父のようにはなるまいと思って';
const fatherTokens: Token[] = [
  [0, 1, 73, 'ちち', null],
  [1, 2, null, null, null],
  [2, 4, 74, null, null],
  [4, 5, null, null, null],
  [5, 6, null, null, null],
  [6, 8, 75, null, null],
  [8, 10, null, null, null],
  [10, 11, null, null, null],
  [11, 13, 76, 'おもっ', null],
  [13, 14, null, null, null],
];
const NARU = 5;

function ids(patterns: readonly GrammarPattern[]): string[] {
  return patterns.map(p => p.id);
}

function entry(id: string, stems: string[], level: GrammarPattern['level'] = 'N2'): GrammarPattern {
  return {id, level, pattern: `～${id}`, meaning: id, stems};
}

describe('the grammar list copy', () => {
  it('holds shimen\'s entries with unique ids, a level and stems of two characters or more', () => {
    expect(all.length).toBe(361);
    expect(new Set(all.map(p => p.id)).size).toBe(all.length);
    for (const p of all) {
      expect(['N2', 'N1', 'news']).toContain(p.level);
      expect(p.pattern).not.toBe('');
      expect(p.meaning).not.toBe('');
      for (const stem of p.stems) expect(stem.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('still has every entry and stem the book reader skips, so a refresh that renames one shows up here', () => {
    for (const [id, stems] of Object.entries(SKIPPED_STEMS)) {
      const p = all.find(x => x.id === id);
      expect(p, id).toBeDefined();
      for (const stem of stems) expect(p!.stems, `${id} ${stem}`).toContain(stem);
    }
  });
});

describe('usablePatterns', () => {
  it('leaves out the skipped levels, the skipped stems and an entry left with no stems', () => {
    const got = usablePatterns([
      entry('wo-uke-te', ['を受け'], 'news'),
      entry('nagara-mo', ['ながらも', 'ながら、']),
      entry('ijou-wa', ['以上']),
      entry('kara-koso', ['からこそ'], 'N2'),
    ]);
    expect(ids(got)).toEqual(['nagara-mo', 'kara-koso']);
    expect(got[0].stems).toEqual(['ながらも']);
  });

  it('keeps the list order and no newspaper entry', () => {
    expect(usable.every(p => !SKIPPED_LEVELS.has(p.level))).toBe(true);
    const order = all.map(p => p.id);
    const kept = ids(usable).map(id => order.indexOf(id));
    expect(kept).toEqual([...kept].sort((a, b) => a - b));
  });
});

describe('grammarSpan', () => {
  it('runs from the token over the tokens with no word right after it', () => {
    expect(grammarSpan(father, fatherTokens, NARU)).toEqual({s: 6, e: 11});
  });

  it('stops at a token with a word', () => {
    expect(grammarSpan(father, fatherTokens, 0)).toEqual({s: 0, e: 2});
  });

  it('stops at punctuation and at the end of the block', () => {
    const text = 'なるまい、と';
    const tokens: Token[] = [[0, 2, 1, null, null], [2, 4, null, null, null], [4, 5, null, null, null],
      [5, 6, null, null, null]];
    expect(grammarSpan(text, tokens, 0)).toEqual({s: 0, e: 4});
    expect(grammarSpan(father, fatherTokens, 8)).toEqual({s: 11, e: 14});
  });
});

describe('grammarNotes', () => {
  it('shows ～まい for なる in 父のようにはなるまいと思って, matched by るまい and まいと', () => {
    const notes = grammarNotes(usable, father, fatherTokens, NARU);
    expect(ids(notes)).toEqual(['mai']);
    expect(notes[0].level).toBe('N2');
    expect(notes[0].pattern).toBe('～まい/まいか');
  });

  it('would also show ～うと～まいと there without the skipped stem まいと', () => {
    expect(ids(grammarNotes(usablePatterns(all.map(p => ({...p, id: `copy-${p.id}`}))), father, fatherTokens,
      NARU))).toEqual(['copy-mai', 'copy-you-ga-mai-ga']);
  });

  it('shows nothing for 思っ after the pattern, or for 父 and よう before it', () => {
    expect(grammarNotes(usable, father, fatherTokens, 8)).toEqual([]);
    expect(grammarNotes(usable, father, fatherTokens, 0)).toEqual([]);
    expect(grammarNotes(usable, father, fatherTokens, 2)).toEqual([]);
  });

  it('leaves しまう alone, since no stem of ～まい occurs in しまいました or しまいに', () => {
    const done = '宿題を全部やってしまいました';
    const doneTokens: Token[] = [[0, 2, 1, null, null], [2, 3, null, null, null], [3, 5, 2, null, null],
      [5, 7, 3, null, null], [7, 8, null, null, null], [8, 11, 4, null, null], [11, 13, null, null, null],
      [13, 14, null, null, null]];
    expect(grammarNotes(usable, done, doneTokens, 5)).toEqual([]);
    const end = 'もうしまいにしよう';
    const endTokens: Token[] = [[0, 2, 1, null, null], [2, 5, 2, null, null], [5, 6, null, null, null],
      [6, 9, 3, null, null]];
    expect(grammarNotes(usable, end, endTokens, 1)).toEqual([]);
  });

  it('reads UTF-16 offsets, so a character outside the BMP before the word moves nothing', () => {
    // 𠮟 is two UTF-16 units, so 𠮟る ends at 3
    const text = '𠮟るまいと思った';
    const tokens: Token[] = [[0, 3, 1, null, null], [3, 5, null, null, null], [5, 6, null, null, null],
      [6, 8, 2, null, null], [8, 9, null, null, null]];
    expect(grammarSpan(text, tokens, 0)).toEqual({s: 0, e: 6});
    expect(ids(grammarNotes(usable, text, tokens, 0))).toEqual(['mai']);
    expect(grammarNotes(usable, text, tokens, 3)).toEqual([]);
  });

  it('matches a stem that overlaps the span only in part, and one that starts in the run after the word', () => {
    const patterns = [entry('straddles', ['るま']), entry('after', ['いと']), entry('beyond', ['と思'])];
    expect(ids(grammarNotes(patterns, father, fatherTokens, NARU))).toEqual(['straddles', 'after', 'beyond']);
    expect(ids(grammarNotes(patterns, father, fatherTokens, 8))).toEqual(['beyond']);
  });

  it('lists each entry once, in list order, whatever order its stems matched in', () => {
    const patterns = [entry('b', ['まいと', 'るまい']), entry('a', ['なる'])];
    expect(ids(grammarNotes(patterns, father, fatherTokens, NARU))).toEqual(['b', 'a']);
  });

  it('drops an entry whose every match lies inside a longer match of another entry', () => {
    const text = '了解とばかりに頷く';
    const tokens: Token[] = [[0, 2, 1, null, null], [2, 3, null, null, null], [3, 6, 2, null, null],
      [6, 7, null, null, null], [7, 9, 3, null, null]];
    expect(ids(grammarNotes(usable, text, tokens, 2))).toEqual(['to-bakari-ni']);
    const nested = [entry('short', ['ばかりに']), entry('long', ['とばかりに'])];
    expect(ids(grammarNotes(nested, text, tokens, 2))).toEqual(['long']);
    // Only matches at the tap count, so the second ばかりに, with no と before it, keeps the shorter entry
    const twice = '了解とばかりに頷くばかりに';
    const twiceTokens: Token[] = [...tokens, [9, 12, 4, null, null], [12, 13, null, null, null]];
    expect(ids(grammarNotes(nested, twice, twiceTokens, 2))).toEqual(['long']);
    expect(ids(grammarNotes(nested, twice, twiceTokens, 5))).toEqual(['short']);
  });

  it('answers nothing for an index outside the tokens', () => {
    expect(grammarNotes(usable, father, fatherTokens, -1)).toEqual([]);
    expect(grammarNotes(usable, father, fatherTokens, fatherTokens.length)).toEqual([]);
  });
});

describe('loadGrammarPatterns', () => {
  it('loads the usable entries once', async () => {
    const first = await loadGrammarPatterns();
    expect(ids(first)).toEqual(ids(usable));
    expect(await loadGrammarPatterns()).toBe(first);
  });
});
