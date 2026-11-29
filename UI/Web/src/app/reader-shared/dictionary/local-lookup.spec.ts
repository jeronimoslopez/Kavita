import {DictionaryLookupResult, EpubPageTokens, EpubPageWord, Sense} from '../../_models/dictionary/dictionary';
import parity from './fixtures/lookup-parity.json';
import {carriesSenses, localLookup, LocalLookupRequest} from './local-lookup';
import {blockMatches, subAt, tokenAt} from './tokens';

/**
 * Written by the server's ParityFixture_MatchesThePageResponseAndTheLookupAnswers test from its own page response
 * and lookup answers. Run that test with KAVITA_UPDATE_FIXTURES=1 to write it again
 */
const fixture = parity as unknown as {
  page: EpubPageTokens;
  texts: Record<string, string>;
  taps: {request: LocalLookupRequest, result: DictionaryLookupResult | null}[];
};

function page(overrides: Partial<EpubPageTokens> = {}): EpubPageTokens {
  return {
    version: 'v1',
    blocks: [{index: 0, length: 3, tokens: [[0, 3, 1, 'にほんご', null]], phrases: [[0, 3, 2]]}],
    words: {
      1: {lemma: '日本語', reading: 'にほんご', jlpt: 5, pos: '名詞', readings: ['にほんご'], senses: [{key: '1:1', pos: ['n'], gloss: ['Japanese']}]},
      2: {lemma: '日本語', reading: 'にほんご', jlpt: null, pos: '表現', readings: [], senses: []},
    },
    analysis: [],
    ...overrides,
  };
}

describe('localLookup', () => {
  it('covers every kind of tap in the fixture', () => {
    const answered = fixture.taps.filter(t => t.result !== null);
    expect(answered.length).toBeGreaterThan(10);
    expect(fixture.taps.length - answered.length).toBeGreaterThan(10);
    expect(answered.some(t => t.result!.analysis !== null)).toBe(true);
    expect(answered.some(t => t.result!.parts.length > 0 && t.request.sub !== null)).toBe(true);
    expect(answered.some(t => (t.result!.partOf ?? []).length > 1)).toBe(true);
    expect(answered.some(t => t.request.phrase !== null)).toBe(true);
    expect(answered.some(t => t.result!.word.isProper)).toBe(true);
  });

  it('covers a word the book defines, marked, by its book hint, by its series hint and by its parts', () => {
    // A joined token is a compound whose word has empty entries and a hint
    const bookWords = new Set(fixture.page.blocks
      .flatMap(b => b.tokens)
      .filter(t => t[4] !== null && t[2] !== null && fixture.page.words[t[2]]?.entries?.length === 0 &&
        fixture.page.words[t[2]]?.hint !== undefined)
      .map(t => t[2]!));
    const joined = fixture.taps.filter(t => t.result !== null && t.request.sub === null && bookWords.has(t.result.word.id));
    expect(joined.map(t => t.result!.readings!.source).sort()).toEqual(['book', 'furigana', 'series']);
    expect(joined.every(t => t.result!.parts.length > 0 && t.result!.word.occurrenceReading === null)).toBe(true);
    expect(fixture.taps.some(t => t.result !== null && t.request.sub !== null &&
      t.result.parts.some(p => p.surface === '翠'))).toBe(true);

    // The joined token covers both pieces, so the reader's block length and token spans stay the server's
    const block = fixture.page.blocks.find(b => b.index === 11)!;
    expect(block.length).toBe(fixture.texts['11'].length);
    expect(block.tokens.map(t => [t[0], t[1]])).toEqual([[0, 2], [2, 3], [3, 5], [5, 6]]);
    expect(blockMatches(block, fixture.texts['11'].length)).toBe(true);
    const tapped = tokenAt(block.tokens, 4)!;
    expect([tapped[0], tapped[1]]).toEqual([3, 5]);
    expect(subAt(tapped, 4)?.index).toBe(1);
  });

  for (const {request, result} of fixture.taps) {
    it(`gives the server's answer for block ${request.block}, s ${request.s}, sub ${request.sub}, phrase ${request.phrase}`, () => {
      const local = localLookup(fixture.page, request, fixture.texts[request.block] ?? '');
      // A fixture written before the server sent readings has none to compare. toEqual skips an undefined field
      const compared = local !== null && result !== null && result.readings === undefined
        ? {...local, readings: undefined}
        : local;
      expect(compared).toEqual(result);
    });
  }

  it('reads a page from the fixture as carrying senses', () => {
    expect(carriesSenses(fixture.page)).toBe(true);
  });

  it('reads words without senses as an older server, and a page without words as carrying them', () => {
    const old = page({words: {1: {lemma: '日本語', reading: 'にほんご', jlpt: 5}}});
    expect(carriesSenses(old)).toBe(false);
    expect(carriesSenses(page({words: {}}))).toBe(true);
    expect(localLookup(page({words: {}}), {block: 0, s: 0, sub: null}, '日本語')).toBeNull();
  });

  it('fills fields a word or analysis leaves out the way the server would send them', () => {
    const sparse = page({
      words: {1: {lemma: '日本語', reading: 'にほんご', jlpt: null, senses: []}},
      analysis: [{block: 0, s: 0, senseKey: null, reading: null}],
    });

    const result = localLookup(sparse, {block: 0, s: 0, sub: null}, '日本語');

    expect(result?.word).toEqual({
      id: 1, surface: '日本語', lemma: '日本語', pos: '', isProper: false, occurrenceReading: 'にほんご', reading: 'にほんご',
      readings: [], jlpt: null,
    });
    expect(result?.analysis).toEqual({senseKey: null, reading: null, generator: ''});
    expect(result?.partOf).toEqual([]);
  });

  it('takes the first analysis entry for an occurrence, as the server takes the first row', () => {
    const twice = page({analysis: [
      {block: 0, s: 0, senseKey: '1:1', reading: null, generator: 'first'},
      {block: 0, s: 0, senseKey: null, reading: null, generator: 'second'},
    ]});

    expect(localLookup(twice, {block: 0, s: 0, sub: null}, '日本語')?.analysis?.generator).toBe('first');
  });

  it('treats a missing phrase as a word lookup and a block without phrases as having none', () => {
    const noPhrases = page({blocks: [{index: 0, length: 3, tokens: [[0, 3, 1, 'にほんご', null]]}]});

    expect(localLookup(noPhrases, {block: 0, s: 0, sub: null}, '日本語')?.partOf).toEqual([]);
    expect(localLookup(noPhrases, {block: 0, s: 0, sub: null, phrase: 0}, '日本語')).toBeNull();
    expect(localLookup(page(), {block: 0, s: 0, sub: null, phrase: undefined}, '日本語')?.word.id).toBe(1);
  });

  it('clamps offsets past the text instead of counting from its end', () => {
    expect(localLookup(page(), {block: 0, s: 0, sub: null}, '日本')?.word.surface).toBe('日本');
    expect(localLookup(page(), {block: 0, s: 0, sub: null}, '')?.word.surface).toBe('');
  });

  describe('readings', () => {
    const sense = (key: string, gloss: string): Sense => ({key, pos: ['v5k'], gloss: [gloss]});
    const blink: EpubPageWord = {
      lemma: '瞬く', reading: 'またたく', jlpt: 1, pos: '動詞', readings: ['またたく', 'まばたく', 'しばたたく'],
      senses: [sense('10:1', 'to blink repeatedly'), sense('20:1', 'to twinkle'), sense('30:1', 'to blink (archaic)')],
      entries: [
        {seq: 10, common: false, readings: ['しばたたく', 'しばたく']},
        {seq: 20, common: true, readings: ['またたく', 'まばたく']},
        {seq: 30, common: false, readings: ['めたたく', 'めばたく']},
      ],
    };
    const eye: EpubPageWord = {
      lemma: '目', reading: 'め', jlpt: 5, pos: '名詞', readings: ['め'], senses: [sense('40:1', 'eye')],
      entries: [{seq: 40, common: true, readings: ['め']}],
    };
    const phrase: EpubPageWord = {
      lemma: '目を瞬く', reading: 'めをしばたたく', jlpt: null, pos: '表現', readings: [], senses: [sense('50:1', 'to blink')],
      entries: [{seq: 50, common: false, readings: ['めをしばたたく']}],
    };

    /** 目を瞬いた, with 瞬いた at 2 to 5 read しばたたいた, the compound 目を瞬いた at 0 to 5 is not a token */
    function blinkPage(word: Partial<EpubPageWord> = {}, block: Partial<EpubPageTokens['blocks'][0]> = {}): EpubPageTokens {
      return {
        version: 'v3', seriesId: 7,
        blocks: [{
          index: 0, length: 5,
          tokens: [[0, 1, 2, 'め', null], [1, 2, null, null, null], [2, 5, 1, 'しばたたいた', [[2, 3, 1, 'しばたた'], [3, 5, null, null]]]],
          phrases: [[0, 5, 3]],
          ...block,
        }],
        words: {1: {...blink, ...word}, 2: eye, 3: phrase},
        analysis: [],
      };
    }
    /** 瞬く's entries with their Jiten ranks, where またたく is far more frequent than しばたたく */
    const rankedBlink: Partial<EpubPageWord> = {entries: [
      {seq: 10, common: false, readings: ['しばたたく', 'しばたく'], rank: 80172},
      {seq: 20, common: true, readings: ['またたく', 'まばたく'], rank: 8110},
      {seq: 30, common: false, readings: ['めたたく', 'めばたく']},
    ]};
    const text = '目を瞬いた';
    const tap = (page: EpubPageTokens, sub: number | null = null, phraseIndex: number | null = null) =>
      localLookup(page, {block: 0, s: 2, sub, phrase: phraseIndex}, text)?.readings;
    const firsts = (page: EpubPageTokens, sub: number | null = null) => tap(page, sub)?.groups.map(g => g.readings[0]);

    it('orders the groups by the token reading in dictionary form, and a blind rare reading gives way to the far more frequent group', () => {
      expect(tap(blinkPage(), null)).toMatchObject({
        level: 'likely', source: 'tokenizer', shown: null, pick: 'しばたたく', bookOnly: false,
      });
      expect(firsts(blinkPage())).toEqual(['しばたたく', 'またたく', 'めたたく']);
      const blind = blinkPage(rankedBlink, {blind: [0, 2]});
      expect(tap(blind)).toMatchObject({level: 'guess', source: 'dictionary', pick: 'またたく'});
      expect(firsts(blind)).toEqual(['またたく', 'しばたたく', 'めたたく']);
      expect(tap(blinkPage({}, {blind: [0]}))).toMatchObject({level: 'likely'});
    });

    it('keeps a blind rare reading after a numeral or on a suffix', () => {
      const blind = blinkPage(rankedBlink, {blind: [2]});
      const afterNumeral = localLookup(blind, {block: 0, s: 2, sub: null}, '目二瞬いた')?.readings;
      expect(afterNumeral).toMatchObject({level: 'guess', source: 'tokenizer', pick: 'しばたたく'});
      expect(tap(blinkPage({...rankedBlink, pos: '接尾辞'}, {blind: [2]}))).toMatchObject({level: 'guess', source: 'tokenizer', pick: 'しばたたく'});
      expect(firsts(blinkPage({...rankedBlink, pos: '接尾辞'}, {blind: [2]}))).toEqual(['しばたたく', 'またたく', 'めたたく']);
    });

    it('opens a voiced counter after a numeral on its plain reading\'s group', () => {
      const cup: EpubPageWord = {
        lemma: '杯', reading: 'さかずき', jlpt: 5, pos: '名詞', readings: ['さかずき', 'さかづき', 'はい'],
        senses: [sense('60:1', 'sake cup'), sense('61:1', 'counter for cupfuls')],
        entries: [{seq: 60, common: true, readings: ['さかずき', 'さかづき']}, {seq: 61, common: false, readings: ['はい']}],
      };
      const cupPage = (blind: number[]): EpubPageTokens => ({
        version: 'v3', seriesId: 7,
        blocks: [{index: 0, length: 2, tokens: [[0, 1, null, null, null], [1, 2, 1, 'ばい', null]], phrases: [], blind}],
        words: {1: cup}, analysis: [],
      });
      const cupTap = (page: EpubPageTokens, blockText: string) =>
        localLookup(page, {block: 0, s: 1, sub: null}, blockText)?.readings;

      expect(cupTap(cupPage([1]), '二杯')).toMatchObject({level: 'guess', source: 'tokenizer', pick: 'はい'});
      expect(cupTap(cupPage([1]), '二杯')?.groups.map(g => g.readings[0])).toEqual(['はい', 'さかずき']);
      expect(cupTap(cupPage([]), '二杯')).toMatchObject({level: 'likely', source: 'tokenizer', pick: 'はい'});
      expect(cupTap(cupPage([1]), 'の杯')).toMatchObject({level: 'guess', source: 'dictionary', pick: 'さかずき'});
    });

    it('opens a blind token on the group frequency clearly favours', () => {
      const ranked = blinkPage({entries: [
        {seq: 10, common: false, readings: ['しばたたく', 'しばたく'], rank: 80172},
        {seq: 20, common: true, readings: ['またたく', 'まばたく'], rank: 8110},
        {seq: 30, common: false, readings: ['めたたく', 'めばたく']},
      ]}, {blind: [2]});
      expect(tap(ranked)).toMatchObject({level: 'guess', source: 'dictionary', pick: 'またたく'});
      expect(firsts(ranked)).toEqual(['またたく', 'しばたたく', 'めたたく']);
      expect(tap(ranked)?.groups.map(g => g.rank)).toEqual([8110, 80172, null]);
    });

    it('keeps or moves a blind 潜る by frequency, and opens an unmatched reading on the frequent group', () => {
      const dive: EpubPageWord = {
        lemma: '潜る', reading: 'もぐる', jlpt: null, pos: '動詞', readings: ['もぐる', 'くぐる'],
        senses: [sense('70:1', 'to dive'), sense('71:1', 'to pass under')],
        entries: [{seq: 70, common: false, readings: ['もぐる'], rank: 5055}, {seq: 71, common: true, readings: ['くぐる'], rank: 83217}],
      };
      const divePage = (r: string, blind: number[]): EpubPageTokens => ({
        version: 'v3', seriesId: 7,
        blocks: [{index: 0, length: 2, tokens: [[0, 2, 1, r, null]], phrases: [], blind}],
        words: {1: dive}, analysis: [],
      });
      const diveTap = (page: EpubPageTokens, blockText = '潜る') =>
        localLookup(page, {block: 0, s: 0, sub: null}, blockText)?.readings;

      expect(diveTap(divePage('もぐる', [0]))).toMatchObject({level: 'guess', source: 'tokenizer', pick: 'もぐる'});
      expect(diveTap(divePage('くぐる', [0]))).toMatchObject({level: 'guess', source: 'dictionary', pick: 'もぐる'});
      expect(diveTap(divePage('くぐる', []))).toMatchObject({level: 'likely', source: 'tokenizer', pick: 'くぐる'});
      const under = divePage('せんる', []);
      under.words[1] = {...dive, entries: [dive.entries![1], dive.entries![0]]};
      expect(diveTap(under)).toMatchObject({level: 'guess', source: 'dictionary', pick: 'もぐる'});
      expect(diveTap(under)?.groups.map(g => g.readings[0])).toEqual(['もぐる', 'くぐる']);
    });

    it('ignores frequency for a token the sentence chose and for a bound one', () => {
      const ranked = (block: Partial<EpubPageTokens['blocks'][0]>, word: Partial<EpubPageWord> = {}) => blinkPage({
        entries: [
          {seq: 10, common: false, readings: ['しばたたく', 'しばたく'], rank: 80172},
          {seq: 20, common: true, readings: ['またたく', 'まばたく'], rank: 8110},
          {seq: 30, common: false, readings: ['めたたく', 'めばたく']},
        ],
        ...word,
      }, block);
      expect(tap(ranked({}))).toMatchObject({level: 'likely', source: 'tokenizer', pick: 'しばたたく'});
      expect(tap(ranked({blind: [2]}, {pos: '接尾辞'}))).toMatchObject({level: 'guess', source: 'tokenizer', pick: 'しばたたく'});
    });

    it('picks a later reading of a group from the token reading in dictionary form', () => {
      const page = blinkPage();
      page.blocks[0].tokens[2] = [2, 5, 1, 'まばたいた', null];
      expect(tap(page)).toMatchObject({level: 'likely', source: 'tokenizer', pick: 'まばたく'});
      expect(firsts(page)).toEqual(['またたく', 'しばたたく', 'めたたく']);
    });

    it('puts the hint and then the saved choice ahead of the tokenizer', () => {
      const hint = {reading: 'またたく', printed: 'またたく', source: 'series' as const};
      expect(tap(blinkPage({hint}, {blind: [2]}))).toMatchObject({level: 'likely', source: 'series'});
      expect(firsts(blinkPage({hint}))).toEqual(['またたく', 'しばたたく', 'めたたく']);

      expect(tap(blinkPage({hint, choice: 'めたたく'}))).toMatchObject({level: 'likely', source: 'choice'});
      expect(firsts(blinkPage({hint, choice: 'めたたく'}))).toEqual(['めたたく', 'しばたたく', 'またたく']);
    });

    it('takes the book furigana over everything and shows it in the dictionary form', () => {
      const page = blinkPage({choice: 'しばたたく'}, {ruby: [[2, 3, 'まばた']]});
      expect(tap(page)).toEqual({
        level: 'certain', source: 'furigana', shown: 'まばたく', pick: 'まばたく', bookOnly: false,
        groups: [{seq: 20, readings: ['またたく', 'まばたく'], common: true, senses: [blink.senses![1]], rank: null}],
      });
    });

    it('lists every sense ungrouped when the furigana matches no group', () => {
      expect(tap(blinkPage({}, {ruby: [[2, 3, 'ぱちぱ']]}))).toEqual({
        level: 'certain', source: 'furigana', shown: 'ぱちぱく', pick: null, bookOnly: true, groups: [],
      });
    });

    it('resolves a part from its own reading and nothing else', () => {
      const page = blinkPage({choice: 'めたたく', hint: {reading: 'またたく', printed: 'またたく', source: 'book'}},
        {ruby: [[2, 3, 'まばた']], blind: [2]});
      expect(tap(page, 0)).toMatchObject({level: 'likely', source: 'tokenizer', shown: null, pick: 'しばたたく', bookOnly: false});
      expect(firsts(page, 0)).toEqual(['しばたたく', 'またたく', 'めたたく']);
    });

    it('resolves a phrase from its word reading', () => {
      expect(tap(blinkPage(), null, 0)).toMatchObject({level: 'certain', source: 'dictionary', shown: null, groups: [{seq: 50}]});
    });

    it('gives a word without entries no groups even where the book has furigana', () => {
      const old = blinkPage({entries: undefined}, {ruby: [[2, 3, 'まばた']], blind: [2]});
      const result = localLookup(old, {block: 0, s: 2, sub: null}, text);
      expect(result?.readings).toEqual({
        level: 'certain', source: 'dictionary', shown: null, pick: null, bookOnly: false, groups: [],
      });
      expect(result?.senses).toEqual(blink.senses);
      expect(result?.word.reading).toBe('またたく');
    });

    it('gives a word with an empty entry list the resolver answer for no groups', () => {
      const page = blinkPage({entries: [], hint: {reading: 'がおしゅん', printed: 'ガオシュン', source: 'book'}});
      expect(tap(page)).toEqual({level: 'likely', source: 'book', shown: 'ガオシュン', pick: null, bookOnly: false, groups: []});
    });
  });
});
