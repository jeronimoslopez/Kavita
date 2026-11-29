import {ComponentFixture, TestBed} from '@angular/core/testing';
import {TranslocoTestingModule} from '@jsverse/transloco';
import en from '../../../../assets/langs/en.json';
import {DictionaryLookupResult, LookupReadings, ReadingGroup} from '../../../_models/dictionary/dictionary';
import {DictionaryPopupComponent} from './dictionary-popup.component';
import {DictionaryPopupState, DictionaryPopupView} from './popup-state';

const strings = en['dictionary-popup'];

function result(overrides: Partial<DictionaryLookupResult> = {}): DictionaryLookupResult {
  return {
    word: {
      id: 1, surface: '辛い', lemma: '辛い', pos: '形容詞', isProper: false,
      occurrenceReading: 'からい', reading: 'からい', readings: ['からい', 'つらい'], jlpt: 3,
    },
    senses: [
      {key: '100:1', pos: ['adj-i'], gloss: ['spicy', 'hot']},
      {key: '100:2', pos: ['adj-i'], gloss: ['painful', 'hard']},
      {key: '100:3', pos: [], gloss: ['salty']},
    ],
    analysis: null,
    parts: [],
    ...overrides,
  };
}

function view(state: DictionaryPopupState, extra: Partial<DictionaryPopupView> = {}): DictionaryPopupView {
  return {state, surface: '辛い', canGoBack: false, openSub: null, openPhrase: null, openGroup: null, canChoose: false, ...extra};
}

describe('DictionaryPopupComponent', () => {
  let fixture: ComponentFixture<DictionaryPopupComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [
        DictionaryPopupComponent,
        TranslocoTestingModule.forRoot({
          langs: {en},
          translocoConfig: {availableLangs: ['en'], defaultLang: 'en'},
          preloadLangs: true,
        }),
      ],
    });
    fixture = TestBed.createComponent(DictionaryPopupComponent);
  });

  async function show(v: DictionaryPopupView) {
    fixture.componentRef.setInput('view', v);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const q = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`);
  const all = (el: HTMLElement, id: string) => Array.from(el.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
  const more = (el: HTMLElement) => q(el, 'popup-senses-more') as HTMLButtonElement | null;
  /** Opens the senses past the fold, so a test can read the whole list */
  async function expand(el: HTMLElement) {
    more(el)?.click();
    await fixture.whenStable();
    return el;
  }

  it('shows the tapped text and the loading line while the lookup runs', async () => {
    const el = await show(view({kind: 'loading'}));
    expect(q(el, 'popup-lemma')?.textContent).toBe('辛い');
    expect(q(el, 'popup-loading')?.textContent).toContain(strings.loading);
    expect(q(el, 'popup-close')?.textContent).toContain(strings.close);
    expect(q(el, 'popup-back')).toBeNull();
  });

  it('shows the error message when the lookup failed', async () => {
    const el = await show(view({kind: 'failed'}));
    expect(q(el, 'popup-failed')?.textContent).toContain(strings['lookup-failed']);
    expect(q(el, 'popup-senses')).toBeNull();
  });

  it('says there is no entry when the server had nothing to look up', async () => {
    const el = await show(view({kind: 'empty'}));
    expect(q(el, 'popup-no-entry')?.textContent).toContain(strings['no-entry']);
  });

  it('says there is no entry when the word has no senses', async () => {
    const el = await show(view({kind: 'result', result: result({senses: []})}));
    expect(q(el, 'popup-lemma')?.textContent).toBe('辛い');
    expect(q(el, 'popup-no-entry')?.textContent).toContain(strings['no-entry']);
  });

  it('lists the senses in dictionary order with no tag or AI note when there is no analysis', async () => {
    const el = await expand(await show(view({kind: 'result', result: result()})));
    expect(q(el, 'popup-reading')?.textContent).toBe('からい');
    const senses = all(el, 'sense');
    expect(senses.map(s => s.querySelector('.dp-sense-n')?.textContent)).toEqual(['1', '2', '3']);
    expect(senses[0].textContent).toContain('spicy; hot');
    expect(senses[0].textContent).toContain('i-adjective');
    expect(q(el, 'sense-chosen')).toBeNull();
    expect(q(el, 'popup-ai-note')).toBeNull();
    expect(q(el, 'popup-ai-reading')).toBeNull();
  });

  it('puts the chosen sense first, tags it and numbers the list in display order', async () => {
    const el = await show(view({kind: 'result', result: result({
      analysis: {senseKey: '100:2', reading: 'からい', generator: 'claude'},
    })}));
    await expand(el);
    const senses = all(el, 'sense');
    expect(senses.map(s => s.querySelector('.dp-sense-n')?.textContent)).toEqual(['1', '2', '3']);
    expect(senses.map(s => s.getAttribute('data-key'))).toEqual(['100:2', '100:1', '100:3']);
    expect(senses[0].getAttribute('data-chosen')).toBe('true');
    expect(senses[0].querySelector('[data-testid="sense-chosen"]')?.textContent).toBe(strings['used-here']);
    expect(all(el, 'sense-chosen')).toHaveLength(1);
    expect(q(el, 'popup-ai-note')?.textContent).toBe(strings['ai-sense']);
  });

  it('numbers senses from several entries 1 to N with the chosen one first and no key repeated', async () => {
    const keys = ['1365860:1', '1365860:2', '1365860:3', '1365850:1', '1365850:2', '1365850:3', '1365850:4', '2096480:1'];
    const el = await show(view({kind: 'result', result: result({
      senses: keys.map(key => ({key, pos: ['adj-i'], gloss: [`gloss ${key}`]})),
      analysis: {senseKey: '1365850:2', reading: null, generator: 'claude'},
    })}));
    await expand(el);
    const senses = all(el, 'sense');
    expect(senses.map(s => s.querySelector('.dp-sense-n')?.textContent))
      .toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const rendered = senses.map(s => s.getAttribute('data-key'));
    expect(rendered[0]).toBe('1365850:2');
    expect(senses[0].getAttribute('data-chosen')).toBe('true');
    expect(new Set(rendered).size).toBe(keys.length);
    expect([...rendered].sort()).toEqual([...keys].sort());
  });

  it('shows the AI reading only when it differs from the usual one', async () => {
    let el = await show(view({kind: 'result', result: result({
      analysis: {senseKey: null, reading: 'カライ', generator: 'claude'},
    })}));
    expect(q(el, 'popup-ai-reading')).toBeNull();

    el = await show(view({kind: 'result', result: result({
      analysis: {senseKey: null, reading: 'つらい', generator: 'claude'},
    })}));
    expect(q(el, 'popup-ai-reading')?.textContent).toBe('つらい');
    expect(q(el, 'popup-ai-note')?.textContent).toBe(strings['ai-sense']);
  });

  it('renders part chips that emit their sub index and mark the open part', async () => {
    const parts = [
      {sub: 0, wordId: 2, surface: '新聞', lemma: '新聞', reading: 'しんぶん', senses: []},
      {sub: 1, wordId: 3, surface: '社', lemma: '社', reading: 'しゃ', senses: []},
    ];
    const el = await show(view({kind: 'result', result: result({parts})}, {openSub: 1}));
    const chips = all(el, 'popup-part');
    expect(chips.map(c => c.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['新聞 しんぶん', '社 しゃ']);
    expect(chips.map(c => c.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(el.querySelector('.dp-label')?.textContent).toBe(strings.parts);

    const emitted: number[] = [];
    fixture.componentInstance.part.subscribe(sub => emitted.push(sub));
    chips[0].click();
    expect(emitted).toEqual([0]);
  });

  it('has no Part of section when partOf is empty or missing', async () => {
    let el = await show(view({kind: 'result', result: result({partOf: []})}));
    expect(q(el, 'popup-part-of')).toBeNull();

    el = await show(view({kind: 'result', result: result()}));
    expect(q(el, 'popup-part-of')).toBeNull();
    expect(all(el, 'popup-phrase')).toHaveLength(0);
  });

  it('renders Part of rows above the senses that emit their index and mark the open phrase', async () => {
    const parts = [{sub: 0, wordId: 2, surface: '気', lemma: '気', reading: 'き', senses: []}];
    const partOf = [
      {index: 0, s: 12, e: 16, lemma: '気がする', reading: 'きがする', gloss: 'to have a feeling that'},
      {index: 1, s: 12, e: 15, lemma: '気が', reading: 'きが', gloss: ''},
    ];
    const el = await show(view({kind: 'result', result: result({parts, partOf})}, {openPhrase: 1}));
    const section = q(el, 'popup-part-of') as HTMLElement;
    expect(section.querySelector('.dp-label')?.textContent).toBe(strings['part-of']);
    const sections = Array.from(el.querySelectorAll('.dp-parts'));
    expect(sections.indexOf(section)).toBe(0);
    const senses = q(el, 'popup-senses') ?? q(el, 'popup-no-entry');
    expect(section.compareDocumentPosition(senses as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(section.querySelector('.dp-chip')).toBeNull();
    const rows = all(el, 'popup-phrase');
    expect(rows.map(r => r.querySelector('.dp-row-word')?.textContent?.replace(/\s+/g, ' ').trim()))
      .toEqual(['気がする きがする', '気が きが']);
    expect(rows.map(r => r.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(rows.every(r => r.localName === 'button' && r.getAttribute('type') === 'button')).toBe(true);
    expect(rows.every(r => r.classList.contains('dp-link-row'))).toBe(true);

    const emitted: number[] = [];
    fixture.componentInstance.phrase.subscribe(index => emitted.push(index));
    rows[0].click();
    expect(emitted).toEqual([0]);
  });

  it('shows the gloss as a second line and leaves it out when it is empty', async () => {
    const partOf = [
      {index: 0, s: 12, e: 16, lemma: '気がする', reading: 'きがする', gloss: 'to have a feeling that'},
      {index: 1, s: 12, e: 15, lemma: '気が', reading: 'きが', gloss: ''},
    ];
    const el = await show(view({kind: 'result', result: result({partOf})}));
    const rows = all(el, 'popup-phrase');
    const gloss = rows[0].querySelector('[data-testid="popup-phrase-gloss"]');
    expect(gloss?.textContent).toBe('to have a feeling that');
    expect(gloss?.classList.contains('dp-meta')).toBe(true);
    expect(gloss?.hasAttribute('lang')).toBe(false);
    expect(rows[1].querySelector('[data-testid="popup-phrase-gloss"]')).toBeNull();
  });

  it('shows a phrase with its senses and no parts, Part of or AI note', async () => {
    const el = await show(view({kind: 'result', result: result({
      word: {
        id: 9, surface: '気がする', lemma: '気がする', pos: '表現', isProper: false,
        occurrenceReading: null, reading: 'きがする', readings: ['きがする'], jlpt: null,
      },
      senses: [{key: '200:1', pos: ['exp', 'vs-i'], gloss: ['to have a feeling that']}],
      parts: [],
      partOf: [],
    })}, {canGoBack: true, openPhrase: 0}));
    expect(q(el, 'popup-lemma')?.textContent).toBe('気がする');
    expect(all(el, 'sense')[0].textContent).toContain('to have a feeling that');
    expect(all(el, 'sense')[0].textContent).toContain('expression, suru verb');
    expect(all(el, 'popup-part')).toHaveLength(0);
    expect(q(el, 'popup-part-of')).toBeNull();
    expect(q(el, 'popup-ai-note')).toBeNull();
    expect(q(el, 'popup-back')).not.toBeNull();
  });

  describe('a word the book defines', () => {
    const suirei = (source: 'furigana' | 'book' | 'series' | 'dictionary') => result({
      word: {
        id: 98, surface: '翠苓', lemma: '翠苓', pos: '名詞', isProper: true,
        occurrenceReading: null, reading: 'すいれい', readings: [], jlpt: null,
      },
      senses: [],
      parts: [
        {sub: 0, wordId: 82, surface: '翠', lemma: '翠', reading: 'みどり', senses: [{key: '9200:1', pos: ['n'], gloss: ['green']}]},
        {sub: 1, wordId: 83, surface: '苓', lemma: '苓', reading: 'れい', senses: []},
      ],
      readings: {
        level: source === 'dictionary' || source === 'furigana' ? 'certain' : 'likely', source,
        shown: source === 'dictionary' ? null : 'スイレイ', pick: null, bookOnly: source === 'furigana', groups: [],
      },
    });

    for (const source of ['furigana', 'book', 'series'] as const) {
      it(`calls a word without senses read by ${source} a word from this book, with its reading and parts`, async () => {
        const el = await show(view({kind: 'result', result: suirei(source)}));
        expect(q(el, 'popup-book-word')?.textContent).toContain(strings['book-word']);
        expect(q(el, 'popup-no-entry')).toBeNull();
        expect(q(el, 'popup-lemma')?.textContent).toBe('翠苓');
        expect(q(el, 'popup-reading')?.textContent).toBe('スイレイ');
        expect(all(el, 'popup-part').map(p => p.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['翠 みどり', '苓 れい']);
      });
    }

    it('keeps saying there is no entry for a word without senses the dictionary alone reads', async () => {
      const el = await show(view({kind: 'result', result: suirei('dictionary')}));
      expect(q(el, 'popup-no-entry')?.textContent).toContain(strings['no-entry']);
      expect(q(el, 'popup-book-word')).toBeNull();
      expect(q(el, 'popup-reading')?.textContent).toBe('すいれい');
    });
  });

  describe('show more', () => {
    const five = [1, 2, 3, 4, 5].map(n => ({key: `100:${n}`, pos: [], gloss: [`gloss ${n}`]}));
    const labels = (el: HTMLElement) => all(el, 'sense').map(s => s.querySelector('.dp-sense-n')?.textContent);
    const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

    it('has no button for two senses', async () => {
      const el = await show(view({kind: 'result', result: result({senses: five.slice(0, 2)})}));
      expect(labels(el)).toEqual(['1', '2']);
      expect(more(el)).toBeNull();
    });

    it('shows two of five senses and a button for the other three', async () => {
      const el = await show(view({kind: 'result', result: result({senses: five})}));
      expect(labels(el)).toEqual(['1', '2']);
      const button = more(el)!;
      expect(text(button)).toBe('Show 3 more');
      expect(button.localName).toBe('button');
      expect(button.getAttribute('type')).toBe('button');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(button.getAttribute('aria-controls')).toBe(q(el, 'popup-senses')?.id);
      expect(button.classList.contains('dp-text-btn')).toBe(true);
    });

    it('shows every sense with its number on Show more, and folds them again on Show less', async () => {
      const el = await show(view({kind: 'result', result: result({senses: five})}));
      await expand(el);
      expect(labels(el)).toEqual(['1', '2', '3', '4', '5']);
      expect(text(more(el))).toBe(strings['show-less']);
      expect(more(el)?.getAttribute('aria-expanded')).toBe('true');

      await expand(el);
      expect(labels(el)).toEqual(['1', '2']);
      expect(text(more(el))).toBe('Show 3 more');
      expect(more(el)?.getAttribute('aria-expanded')).toBe('false');
    });

    it('stays open when the same entry renders again, and folds for a new word', async () => {
      const state: DictionaryPopupState = {kind: 'result', result: result({senses: five})};
      const el = await expand(await show(view(state)));
      await show(view(state, {grammar: []}));
      expect(labels(el)).toHaveLength(5);

      await show(view({kind: 'result', result: result({senses: five})}));
      expect(labels(el)).toEqual(['1', '2']);
      expect(more(el)?.getAttribute('aria-expanded')).toBe('false');
    });

    it('folds when the reader switches reading tab', async () => {
      const groups: ReadingGroup[] = [
        {seq: 100, readings: ['からい'], common: true, senses: five, rank: null},
        {seq: 200, readings: ['つらい'], common: true, senses: five.map(s => ({...s, key: s.key.replace('100', '200')})), rank: null},
      ];
      const state: DictionaryPopupState = {kind: 'result', result: result({
        readings: {level: 'likely', source: 'tokenizer', shown: null, pick: null, bookOnly: false, groups},
      })};
      const el = await expand(await show(view(state)));
      expect(labels(el)).toHaveLength(5);

      await show(view(state, {openGroup: '200:つらい'}));
      expect(labels(el)).toEqual(['1', '2']);
      expect(all(el, 'sense').map(s => s.getAttribute('data-key'))).toEqual(['200:1', '200:2']);

      await expand(el);
      await show(view(state, {openGroup: '100:からい'}));
      expect(labels(el)).toEqual(['1', '2']);
    });

    it('folds when the popup moves to a part', async () => {
      const el = await expand(await show(view({kind: 'result', result: result({senses: five})})));
      await show(view({kind: 'result', result: result({senses: five})}, {openSub: 0, canGoBack: true}));
      expect(labels(el)).toEqual(['1', '2']);
    });

    it('keeps the chosen sense first and visible while folded', async () => {
      const el = await show(view({kind: 'result', result: result({
        senses: five, analysis: {senseKey: '100:4', reading: null, generator: 'claude'},
      })}));
      const senses = all(el, 'sense');
      expect(senses.map(s => s.getAttribute('data-key'))).toEqual(['100:4', '100:1']);
      expect(senses[0].getAttribute('data-chosen')).toBe('true');
      expect(text(more(el))).toBe('Show 3 more');
    });

    it('sits between the senses and the grammar', async () => {
      const el = await show(view({kind: 'result', result: result({senses: five})}, {grammar: [
        {id: 'mai', level: 'N2', pattern: '～まい', meaning: 'Will not', stems: ['るまい']},
      ]}));
      const button = more(el)!;
      expect(q(el, 'popup-senses')!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button.compareDocumentPosition(q(el, 'popup-grammar')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it('lists possible grammar under the senses with its level, pattern and meaning, and a hint that it may not apply',
    async () => {
      const el = await show(view({kind: 'result', result: result()}, {grammar: [
        {id: 'mai', level: 'N2', pattern: '～まい/まいか', meaning: 'Will not, or surely not', stems: ['るまい']},
        {id: 'sura', level: 'N1', pattern: '～（で）すら', meaning: 'Even A', stems: ['すら']},
      ]}));
      const section = q(el, 'popup-grammar')!;
      expect(section.textContent).toContain(strings.grammar);
      expect(q(el, 'popup-grammar-hint')?.textContent).toBe(strings['grammar-hint']);
      const rows = all(el, 'popup-grammar-note');
      expect(rows.map(r => r.dataset['id'])).toEqual(['mai', 'sura']);
      expect(all(el, 'popup-grammar-level').map(r => r.textContent)).toEqual(['N2', 'N1']);
      expect(all(el, 'popup-grammar-pattern').map(r => r.textContent)).toEqual(['～まい/まいか', '～（で）すら']);
      expect(q(el, 'popup-grammar-pattern')?.getAttribute('lang')).toBe('ja');
      expect(all(el, 'popup-grammar-meaning').map(r => r.textContent)).toEqual(['Will not, or surely not', 'Even A']);
      // After the senses
      const senses = q(el, 'popup-senses')!;
      expect(senses.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

  it('has no grammar section when nothing matched or the view leaves grammar out', async () => {
    let el = await show(view({kind: 'result', result: result()}, {grammar: []}));
    expect(q(el, 'popup-grammar')).toBeNull();
    el = await show(view({kind: 'result', result: result()}));
    expect(q(el, 'popup-grammar')).toBeNull();
  });

  it('emits Back and Close', async () => {
    const el = await show(view({kind: 'result', result: result()}, {canGoBack: true}));
    let back = 0;
    let close = 0;
    fixture.componentInstance.back.subscribe(() => back++);
    fixture.componentInstance.dismiss.subscribe(() => close++);
    (q(el, 'popup-back') as HTMLElement).click();
    (q(el, 'popup-close') as HTMLElement).click();
    expect(back).toBe(1);
    expect(close).toBe(1);
  });

  it('is a labelled dialog and draws the sheet handle only as a sheet', async () => {
    let el = await show(view({kind: 'result', result: result()}));
    const dialog = q(el, 'popup') as HTMLElement;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-label')).toBe('辛い');
    expect(el.querySelector('.dp-handle')).toBeNull();

    fixture.componentRef.setInput('mode', 'sheet');
    el = await show(view({kind: 'loading'}, {surface: ''}));
    expect(el.querySelector('.dp-handle')).not.toBeNull();
    expect(q(el, 'popup')?.getAttribute('aria-label')).toBe(strings.senses);
  });

  it('takes focus only when opened from the keyboard', async () => {
    document.body.appendChild(fixture.nativeElement);
    await show(view({kind: 'loading'}));
    expect(document.activeElement).not.toBe(q(fixture.nativeElement, 'popup'));

    const keyboard = TestBed.createComponent(DictionaryPopupComponent);
    document.body.appendChild(keyboard.nativeElement);
    keyboard.componentRef.setInput('view', view({kind: 'loading'}));
    keyboard.componentRef.setInput('viaKeyboard', true);
    await keyboard.whenStable();
    expect(document.activeElement).toBe(q(keyboard.nativeElement, 'popup'));
  });

  describe('reading groups', () => {
    const spicy: ReadingGroup = {seq: 100, readings: ['からい'], common: true, senses: [
      {key: '100:1', pos: ['adj-i'], gloss: ['spicy', 'hot']},
      {key: '100:3', pos: [], gloss: ['salty']},
    ], rank: null};
    const painful: ReadingGroup = {seq: 200, readings: ['つらい', 'づらい'], common: true, senses: [
      {key: '200:1', pos: ['adj-i'], gloss: ['painful', 'hard']},
    ], rank: null};

    function readings(overrides: Partial<LookupReadings> = {}): LookupReadings {
      return {
        level: 'likely', source: 'tokenizer', shown: null, pick: null, bookOnly: false, groups: [spicy, painful],
        ...overrides,
      };
    }

    const withReadings = (r: LookupReadings, extra: Partial<DictionaryPopupView> = {}) =>
      view({kind: 'result', result: result({readings: r})}, extra);
    const keys = (el: HTMLElement) => all(el, 'sense').map(s => s.getAttribute('data-key'));
    const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

    it('draws a tab per group with the first selected, and only with two or more groups', async () => {
      let el = await show(withReadings(readings()));
      const tabs = all(el, 'popup-tab');
      expect(tabs.map(t => t.querySelector('span')?.textContent)).toEqual(['からい', 'つらい']);
      expect(tabs.map(t => t.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      expect(tabs.every(t => t.localName === 'button' && t.getAttribute('type') === 'button')).toBe(true);
      expect(tabs[1].getAttribute('title')).toBe('つらい、づらい');
      expect(q(el, 'popup-tabs')?.getAttribute('aria-label')).toBe(strings.readings);
      expect(keys(el)).toEqual(['100:1', '100:3']);
      expect(q(el, 'popup-reading')?.textContent).toBe('からい');

      el = await show(withReadings(readings({groups: [painful], level: 'certain', source: 'dictionary'})));
      expect(q(el, 'popup-tabs')).toBeNull();
      expect(keys(el)).toEqual(['200:1']);
      expect(q(el, 'popup-reading')?.textContent).toBe('つらい');
    });

    it('emits the key of a pressed tab', async () => {
      const el = await show(withReadings(readings()));
      const emitted: string[] = [];
      fixture.componentInstance.group.subscribe(key => emitted.push(key));
      all(el, 'popup-tab')[1].click();
      expect(emitted).toEqual(['200:つらい']);
    });

    it("shows the selected tab's senses, its reading in the headword and its other readings", async () => {
      const el = await show(withReadings(readings({level: 'guess'}), {openGroup: '200:つらい'}));
      expect(all(el, 'popup-tab').map(t => t.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
      expect(keys(el)).toEqual(['200:1']);
      expect(all(el, 'sense').map(s => s.querySelector('.dp-sense-n')?.textContent)).toEqual(['1']);
      expect(q(el, 'popup-reading')?.textContent).toBe('つらい');
      expect(text(q(el, 'popup-tab-others'))).toBe('づらい');
      expect(q(el, 'popup-source')).toBeNull();
    });

    it('shows the pick in the headword on the first tab, under shown, and the group reading on other tabs', async () => {
      const groups = [painful, spicy];
      let el = await show(withReadings(readings({groups, pick: 'づらい'})));
      expect(q(el, 'popup-reading')?.textContent).toBe('づらい');

      el = await show(withReadings(readings({groups, pick: 'づらい', shown: 'ヅライ'})));
      expect(q(el, 'popup-reading')?.textContent).toBe('ヅライ');

      el = await show(withReadings(readings({groups, pick: 'づらい'}), {openGroup: '100:からい'}));
      expect(q(el, 'popup-reading')?.textContent).toBe('からい');

      el = await show(withReadings(readings({groups, pick: 'づらい'}), {openGroup: '200:つらい'}));
      expect(q(el, 'popup-reading')?.textContent).toBe('づらい');
    });

    it("saves the first tab's first reading, not the pick", async () => {
      const el = await show(withReadings(readings({groups: [painful, spicy], pick: 'づらい'}), {canChoose: true}));
      const emitted: string[] = [];
      fixture.componentInstance.chooseReading.subscribe(r => emitted.push(r));
      (q(el, 'popup-use-reading') as HTMLElement).click();
      expect(emitted).toEqual(['つらい']);
    });

    it('falls back to the first tab when the selected key is no longer a group', async () => {
      const el = await show(withReadings(readings(), {openGroup: '999:x'}));
      expect(all(el, 'popup-tab').map(t => t.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    });

    const labels: [Partial<LookupReadings>, string | null][] = [
      [{level: 'certain', source: 'furigana', groups: [spicy]}, strings['from-book']],
      [{level: 'likely', source: 'book'}, strings['from-book']],
      [{level: 'likely', source: 'series'}, strings['from-series']],
      [{level: 'likely', source: 'choice'}, strings['your-choice']],
      [{level: 'likely', source: 'tokenizer'}, null],
      [{level: 'guess', source: 'tokenizer'}, strings['best-guess']],
      [{level: 'guess', source: 'dictionary'}, strings['best-guess']],
      [{level: 'certain', source: 'dictionary', groups: [spicy]}, null],
      [{level: 'certain', source: 'dictionary', groups: []}, null],
    ];
    for (const [overrides, label] of labels) {
      it(`labels ${overrides.source} at ${overrides.level} as ${label}`, async () => {
        const el = await show(withReadings(readings(overrides)));
        expect(q(el, 'popup-source')?.textContent ?? null).toBe(label);
      });
    }

    it('shows the book reading over the one group it matches', async () => {
      const el = await show(withReadings(readings({level: 'certain', source: 'furigana', shown: 'カライ', groups: [spicy]})));
      expect(q(el, 'popup-reading')?.textContent).toBe('カライ');
      expect(q(el, 'popup-tabs')).toBeNull();
      expect(keys(el)).toEqual(['100:1', '100:3']);
    });

    it('lists every sense with the book reading for bookOnly, with no tabs or action', async () => {
      const el = await show(withReadings(
        readings({level: 'certain', source: 'furigana', shown: 'ひりり', bookOnly: true, groups: []}), {canChoose: true}));
      await expand(el);
      expect(q(el, 'popup-reading')?.textContent).toBe('ひりり');
      expect(keys(el)).toEqual(['100:1', '100:2', '100:3']);
      expect(q(el, 'popup-tabs')).toBeNull();
      expect(q(el, 'popup-use-reading')).toBeNull();
      expect(q(el, 'popup-source')?.textContent).toBe(strings['from-book']);
    });

    it("shows today's layout for a result without readings", async () => {
      const el = await expand(await show(view({kind: 'result', result: result()}, {canChoose: true})));
      expect(q(el, 'popup-reading')?.textContent).toBe('からい');
      expect(keys(el)).toEqual(['100:1', '100:2', '100:3']);
      expect(q(el, 'popup-tabs')).toBeNull();
      expect(q(el, 'popup-source')).toBeNull();
      expect(q(el, 'popup-use-reading')).toBeNull();
    });

    it("offers Use this reading only where a reading can be saved, and emits the tab's first reading", async () => {
      let el = await show(withReadings(readings()));
      expect(q(el, 'popup-use-reading')).toBeNull();

      el = await show(withReadings(readings({groups: [spicy], level: 'certain', source: 'dictionary'}), {canChoose: true}));
      expect(q(el, 'popup-use-reading')).toBeNull();

      el = await show(withReadings(readings(), {canChoose: true, openGroup: '200:つらい'}));
      const use = q(el, 'popup-use-reading') as HTMLElement;
      expect(use.textContent?.trim()).toBe(strings['use-reading']);
      expect(q(el, 'popup-clear-reading')).toBeNull();
      const emitted: string[] = [];
      fixture.componentInstance.chooseReading.subscribe(r => emitted.push(r));
      use.click();
      expect(emitted).toEqual(['つらい']);
    });

    it('offers Stop using this reading on the saved choice and Use on the other tabs', async () => {
      let el = await show(withReadings(readings({source: 'choice'}), {canChoose: true}));
      const clear = q(el, 'popup-clear-reading') as HTMLElement;
      expect(clear.textContent?.trim()).toBe(strings['stop-using-reading']);
      expect(q(el, 'popup-use-reading')).toBeNull();
      let cleared = 0;
      fixture.componentInstance.clearReading.subscribe(() => cleared++);
      clear.click();
      expect(cleared).toBe(1);

      el = await show(withReadings(readings({source: 'choice'}), {canChoose: true, openGroup: '200:つらい'}));
      expect(q(el, 'popup-clear-reading')).toBeNull();
      expect(q(el, 'popup-use-reading')).not.toBeNull();
    });

    it('offers Use this reading on the first tab when it is not a saved choice', async () => {
      const el = await show(withReadings(readings({source: 'series'}), {canChoose: true}));
      expect(q(el, 'popup-use-reading')).not.toBeNull();
    });

    describe('report form', () => {
      /** One state for every view, as the controller keeps it while the entry stays open */
      const state: DictionaryPopupState = {kind: 'result', result: result({readings: readings()})};
      const at = (extra: Partial<DictionaryPopupView>) => show(view(state, extra));
      const kind = (el: HTMLElement, k: string) => all(el, 'popup-report-kind').find(b => b.dataset['kind'] === k)!;

      async function openForm(extra: Partial<DictionaryPopupView> = {}) {
        const el = await at({report: 'ready', ...extra});
        q(el, 'popup-report')!.dispatchEvent(new MouseEvent('click'));
        await fixture.whenStable();
        return el;
      }

      it('shows no report control on an entry that cannot be reported', async () => {
        expect(q(await at({}), 'popup-report')).toBeNull();
        expect(q(await at({report: null}), 'popup-report')).toBeNull();
      });

      it('shows a quiet flag with a label, and opens the form in the popup', async () => {
        const el = await at({report: 'ready'});
        const flag = q(el, 'popup-report') as HTMLElement;
        expect(flag.getAttribute('aria-label')).toBe(strings['report-label']);
        expect(flag.querySelector('.fa-flag')).not.toBeNull();
        expect(q(el, 'popup-report-form')).toBeNull();

        flag.click();
        await fixture.whenStable();
        expect(q(el, 'popup-report-form')).not.toBeNull();
        expect(all(el, 'popup-report-kind').map(b => text(b))).toEqual([strings['report-kind-reading'],
          strings['report-kind-split'], strings['report-kind-definition'], strings['report-kind-order'],
          strings['report-kind-other']]);
        expect((q(el, 'popup-report-send') as HTMLButtonElement).disabled).toBe(true);
      });

      it('offers the groups readings only for a reading or an order report', async () => {
        const el = await openForm();
        expect(all(el, 'popup-report-expected')).toHaveLength(0);

        kind(el, 'reading').click();
        await fixture.whenStable();
        expect(all(el, 'popup-report-expected').map(b => text(b))).toEqual(['からい', 'つらい', 'づらい']);

        kind(el, 'split').click();
        await fixture.whenStable();
        expect(all(el, 'popup-report-expected')).toHaveLength(0);
      });

      it('sends the kind, the picked reading, the trimmed note and the open tab', async () => {
        const el = await openForm({openGroup: '200:つらい'});
        const sent: unknown[] = [];
        fixture.componentInstance.report.subscribe(r => sent.push(r));

        kind(el, 'order').click();
        await fixture.whenStable();
        all(el, 'popup-report-expected')[0].click();
        const note = q(el, 'popup-report-note') as HTMLTextAreaElement;
        note.value = '  からい first  ';
        note.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        (q(el, 'popup-report-send') as HTMLElement).click();

        expect(sent).toEqual([{kind: 'order', note: 'からい first', expected: 'からい', shown: 1}]);
      });

      it('refuses a note over the limit', async () => {
        const el = await openForm();
        kind(el, 'other').click();
        const note = q(el, 'popup-report-note') as HTMLTextAreaElement;
        note.value = 'あ'.repeat(1001);
        note.dispatchEvent(new Event('input'));
        await fixture.whenStable();

        expect(q(el, 'popup-report-too-long')?.textContent).toContain(strings['report-note-too-long']);
        expect((q(el, 'popup-report-send') as HTMLButtonElement).disabled).toBe(true);
      });

      it('closes the form on Cancel without sending', async () => {
        const el = await openForm();
        const sent: unknown[] = [];
        fixture.componentInstance.report.subscribe(r => sent.push(r));
        (q(el, 'popup-report-cancel') as HTMLElement).click();
        await fixture.whenStable();

        expect(q(el, 'popup-report-form')).toBeNull();
        expect(q(el, 'popup-report')).not.toBeNull();
        expect(sent).toEqual([]);
      });

      it('keeps the form open while sending and after a failure, and thanks the reporter once sent', async () => {
        let el = await openForm();
        kind(el, 'split').click();
        el = await at({report: 'sending'});
        expect(q(el, 'popup-report-form')).not.toBeNull();
        expect(text(q(el, 'popup-report-send'))).toBe(strings['report-sending']);
        expect((q(el, 'popup-report-send') as HTMLButtonElement).disabled).toBe(true);

        el = await at({report: 'failed'});
        expect(q(el, 'popup-report-failed')?.textContent).toContain(strings['report-failed']);
        expect((q(el, 'popup-report-send') as HTMLButtonElement).disabled).toBe(false);

        el = await at({report: 'sent'});
        expect(q(el, 'popup-report-form')).toBeNull();
        expect(q(el, 'popup-report-sent')?.textContent).toContain(strings['report-sent']);
        let opened = 0;
        fixture.componentInstance.openReports.subscribe(() => opened++);
        (q(el, 'popup-report-list') as HTMLElement).click();
        expect(opened).toBe(1);
      });

      it('shows a spot the user already reported as reported', async () => {
        const el = await at({report: 'reported'});
        expect(q(el, 'popup-report')).toBeNull();
        expect(q(el, 'popup-report-reported')?.textContent).toContain(strings['report-reported']);
        expect(q(el, 'popup-report-list')).not.toBeNull();
      });

      it('keeps keys typed in the form from reaching the reader, except Escape', async () => {
        const el = await openForm();
        const seen: string[] = [];
        const listener = (e: KeyboardEvent) => seen.push(e.key);
        document.addEventListener('keydown', listener);
        document.body.appendChild(el);
        try {
          const note = q(el, 'popup-report-note')!;
          note.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
          note.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
        } finally {
          document.removeEventListener('keydown', listener);
          el.remove();
        }
        expect(seen).toEqual(['Escape']);
      });

      it('closes the form when the popup moves to another entry', async () => {
        let el = await openForm();
        expect(q(el, 'popup-report-form')).not.toBeNull();
        el = await show(view({kind: 'result', result: result({readings: readings()})}, {report: 'ready'}));
        expect(q(el, 'popup-report-form')).toBeNull();
      });
    });
  });
});
