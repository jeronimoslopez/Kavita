import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {of, Subject} from 'rxjs';
import {
  DictionaryLookupRequest,
  DictionaryLookupResult,
  DictionaryPagesEvent,
  EpubPageTokens,
  ReadingChoiceRequest,
  WordReport,
  WordReportRequest,
  WordReportStatus,
} from '../../_models/dictionary/dictionary';
import {AccountService} from '../../_services/account.service';
import {DictionaryService} from '../../_services/dictionary.service';
import {EVENTS, Message, MessageHubService} from '../../_services/message-hub.service';
import {EpubHit} from './epub-locator';
import {GrammarPattern} from './grammar';
import {DictionaryPopupPresenter, PopupCloseReason, PopupHandlers} from './popup/dictionary-popup.presenter';
import {DictionaryPopupView} from './popup/popup-state';
import {
  DICTIONARY_GRAMMAR,
  DICTIONARY_HIGHLIGHTER,
  DICTIONARY_WORD_LOCATOR,
  DISMISS_CLICK_WINDOW_MS,
  ReaderDictionaryController,
} from './reader-dictionary.controller';

/** A page from an older server, whose words carry no senses, so every lookup asks the server */
const TOKENS: EpubPageTokens = {version: 'v1', blocks: [], words: {1: {lemma: '新聞社', reading: 'しんぶんしゃ', jlpt: null}}, analysis: []};

const sense = (key: string, gloss: string) => ({key, pos: ['n'], gloss: [gloss]});

/**
 * Block 4 of the container, 今日の朝刊と、新聞社, from a server whose words carry their senses. 新聞社 at 7 to 10 has
 * the parts 新聞 and 社, and the phrase と、新聞社 at 5 to 10 covers it
 */
function localTokens(analysis: EpubPageTokens['analysis'] = []): EpubPageTokens {
  return {
    version: 'v2',
    blocks: [{
      index: 4, length: 10,
      tokens: [[0, 2, 10, 'きょう', null], [2, 3, null, null, null], [3, 5, 11, 'ちょうかん', null], [5, 6, null, null, null],
        [6, 7, null, null, null], [7, 10, 1, 'しんぶんしゃ', [[7, 9, 2, 'しんぶん'], [9, 10, 3, 'しゃ']]]],
      phrases: [[5, 10, 4]],
    }],
    words: {
      1: {lemma: '新聞社', reading: 'しんぶんしゃ', jlpt: 2, pos: '名詞', readings: ['しんぶんしゃ'], senses: [sense('1:1', 'newspaper company')]},
      2: {lemma: '新聞', reading: 'しんぶん', jlpt: 5, pos: '名詞', readings: ['しんぶん'], senses: [sense('2:1', 'newspaper')]},
      3: {lemma: '社', reading: 'しゃ', jlpt: 3, pos: '名詞', readings: ['しゃ'], senses: [sense('3:1', 'company')]},
      4: {lemma: 'と、新聞社', reading: 'と、しんぶんしゃ', jlpt: null, pos: '表現', readings: [], senses: [sense('4:1', 'and the paper')]},
      10: {lemma: '今日', reading: 'きょう', jlpt: 5, pos: '名詞', readings: ['きょう'], senses: []},
      11: {lemma: '朝刊', reading: 'ちょうかん', jlpt: 1, pos: '名詞', readings: ['ちょうかん'], senses: []},
    },
    analysis,
  };
}

function lookupResult(lemma: string, analysis: DictionaryLookupResult['analysis'] = null): DictionaryLookupResult {
  return {
    word: {id: 1, surface: lemma, lemma, pos: 'n', isProper: false, occurrenceReading: null, reading: 'よみ', readings: [], jlpt: null},
    senses: [{key: '1:1', pos: ['n'], gloss: [lemma]}],
    analysis,
    parts: [{sub: 0, wordId: 2, surface: 'a', lemma: 'a', reading: 'a', senses: []},
      {sub: 1, wordId: 3, surface: 'b', lemma: 'b', reading: 'b', senses: []}],
  };
}

/** 、新聞 overlaps the tapped 新聞社, and 朝刊と ends before it */
const GRAMMAR: GrammarPattern[] = [
  {id: 'near', level: 'N2', pattern: '～、新聞', meaning: 'near the tap', stems: ['、新聞']},
  {id: 'before', level: 'N1', pattern: '～朝刊と', meaning: 'before the tap', stems: ['朝刊と']},
];

class FakeDictionary {
  pages: {chapterId: number, page: number, reply: Subject<EpubPageTokens | null>}[] = [];
  lookups: {request: DictionaryLookupRequest, reply: Subject<DictionaryLookupResult | null>}[] = [];
  prioritized: number[] = [];
  choices: {request: ReadingChoiceRequest | {seriesId: number, wordId: number, reading: null}, reply: Subject<unknown>}[] = [];

  getEpubPage(chapterId: number, page: number) {
    const reply = new Subject<EpubPageTokens | null>();
    this.pages.push({chapterId, page, reply});
    return reply;
  }

  lookup(request: DictionaryLookupRequest) {
    const reply = new Subject<DictionaryLookupResult | null>();
    this.lookups.push({request, reply});
    return reply;
  }

  saveReadingChoice(request: ReadingChoiceRequest) {
    const reply = new Subject<unknown>();
    this.choices.push({request, reply});
    return reply;
  }

  clearReadingChoice(seriesId: number, wordId: number) {
    const reply = new Subject<unknown>();
    this.choices.push({request: {seriesId, wordId, reading: null}, reply});
    return reply;
  }

  answerChoice(i: number) {
    this.choices[i].reply.next(null);
    this.choices[i].reply.complete();
  }

  reportLists: {status: WordReportStatus | null, reply: Subject<WordReport[]>}[] = [];
  reports: {request: WordReportRequest, reply: Subject<WordReport>}[] = [];

  getReports(status: WordReportStatus | null = null) {
    const reply = new Subject<WordReport[]>();
    this.reportLists.push({status, reply});
    return reply;
  }

  createReport(request: WordReportRequest) {
    const reply = new Subject<WordReport>();
    this.reports.push({request, reply});
    return reply;
  }

  prioritizeChapter(chapterId: number) {
    this.prioritized.push(chapterId);
    return of({});
  }

  answerPage(i: number, tokens: EpubPageTokens | null) {
    this.pages[i].reply.next(tokens);
    this.pages[i].reply.complete();
  }

  answerLookup(i: number, result: DictionaryLookupResult | null) {
    this.lookups[i].reply.next(result);
    this.lookups[i].reply.complete();
  }
}

class FakePresenter {
  visible = false;
  handlers: PopupHandlers | null = null;
  views: DictionaryPopupView[] = [];
  shown: {vertical: boolean, viaKeyboard: boolean}[] = [];

  show(_anchor: Range, options: {vertical: boolean, viaKeyboard: boolean}, handlers: PopupHandlers) {
    this.visible = true;
    this.handlers = handlers;
    this.shown.push(options);
  }

  render(view: DictionaryPopupView) {
    this.views.push(view);
  }

  hide() {
    this.visible = false;
  }

  isVisible() {
    return this.visible;
  }

  get view() {
    return this.views[this.views.length - 1];
  }

  /** What the real presenter does on Close, Escape, an outside tap or the word leaving the screen */
  closeFromPopup(reason: PopupCloseReason = 'close-button') {
    this.visible = false;
    this.handlers?.closed(reason);
  }
}

function hitOn(node: Text, s: number, e: number, endNode: Node = node, endOffset = e): EpubHit {
  const range = document.createRange();
  range.setStart(node, s);
  range.setEnd(endNode, endOffset);
  return {blockIndex: 4, token: [s, e, 1, null, null], s, e, offset: s, range};
}

describe('ReaderDictionaryController', () => {
  let dictionary: FakeDictionary;
  let presenter: FakePresenter;
  let messages: Subject<Message<DictionaryPagesEvent>>;
  let hit: EpubHit | null;
  /** The tokens the controller last handed the locator */
  let seenPage: EpubPageTokens | null;
  /** How many times the controller ran the locator */
  let locates: number;
  let highlighter: {mark: ReturnType<typeof vi.fn>, clear: ReturnType<typeof vi.fn>};
  let controller: ReaderDictionaryController;
  let container: HTMLElement;
  let router: {navigate: ReturnType<typeof vi.fn>};
  /** What the grammar loader answers, and how many times the controller called it */
  let grammarList: () => Promise<readonly GrammarPattern[]>;
  let grammarLoads: number;

  beforeEach(() => {
    dictionary = new FakeDictionary();
    presenter = new FakePresenter();
    messages = new Subject();
    highlighter = {mark: vi.fn(), clear: vi.fn()};
    seenPage = null;
    locates = 0;
    container = document.createElement('div');
    // Block 4 reads 今日の朝刊と、新聞社, and the hit is 新聞社 at 7 to 10
    container.innerHTML = '<p data-kb="4">今日の朝刊と、新聞社</p>';
    document.body.appendChild(container);
    hit = hitOn(container.querySelector('p')!.firstChild as Text, 7, 10);
    router = {navigate: vi.fn(() => Promise.resolve(true))};
    grammarList = () => Promise.resolve(GRAMMAR);
    grammarLoads = 0;

    TestBed.configureTestingModule({
      providers: [
        ReaderDictionaryController,
        {provide: DictionaryService, useValue: dictionary},
        {provide: MessageHubService, useValue: {messages$: messages}},
        {provide: DictionaryPopupPresenter, useValue: presenter},
        {provide: DICTIONARY_WORD_LOCATOR, useValue: (_x: number, _y: number, _c: Element, page: EpubPageTokens) => {
          seenPage = page;
          locates++;
          return hit;
        }},
        {provide: DICTIONARY_HIGHLIGHTER, useValue: highlighter},
        {provide: AccountService, useValue: {currentUser: signal({username: 'reader'})}},
        {provide: Router, useValue: router},
        {provide: DICTIONARY_GRAMMAR, useValue: () => {
          grammarLoads++;
          return grammarList();
        }},
      ],
    });
    controller = TestBed.inject(ReaderDictionaryController);
    controller.attach(container, {vertical: () => true});
  });

  afterEach(() => {
    controller.detach();
    container.remove();
    document.getSelection()?.removeAllRanges();
  });

  const click = () => new MouseEvent('click', {clientX: 10, clientY: 10, detail: 1});

  function ready(event: EVENTS, chapterId: number, pages: number[]) {
    messages.next({event, payload: {seriesId: 1, chapterId, pages}});
  }

  function openOnPage() {
    controller.setPage(5, 2);
    dictionary.answerPage(0, TOKENS);
    expect(controller.handleClick(click())).toBe(true);
  }

  it('loads the page tokens and turns a click on a word into a lookup', () => {
    controller.setPage(5, 2);
    expect(dictionary.pages[0]).toMatchObject({chapterId: 5, page: 2});
    expect(controller.isLookupClick(click())).toBe(false);

    dictionary.answerPage(0, TOKENS);
    expect(controller.isLookupClick(click())).toBe(true);
    expect(presenter.visible).toBe(false);

    expect(controller.handleClick(click())).toBe(true);
    expect(dictionary.lookups[0].request).toEqual({chapterId: 5, page: 2, block: 4, s: 7, sub: null, phrase: null});
    expect(presenter.shown[0]).toEqual({vertical: true, viaKeyboard: false});
    expect(presenter.view.state).toEqual({kind: 'loading'});
    expect(presenter.view.surface).toBe('新聞社');
    expect(highlighter.mark).toHaveBeenCalledWith(hit?.range);
    expect(controller.isPopupVisible()).toBe(true);

    dictionary.answerLookup(0, lookupResult('新聞社'));
    expect(presenter.view.state).toMatchObject({kind: 'result'});
  });

  it('waits for DictionaryPagesReady when the page is not tokenized yet', () => {
    controller.setPage(5, 2);
    dictionary.answerPage(0, null);
    expect(controller.handleClick(click())).toBe(false);

    ready(EVENTS.DictionaryPagesReady, 5, [7]);
    ready(EVENTS.DictionaryPagesReady, 6, [2]);
    expect(dictionary.pages).toHaveLength(1);

    ready(EVENTS.DictionaryPagesReady, 5, [1, 2]);
    expect(dictionary.pages).toHaveLength(2);
    dictionary.answerPage(1, TOKENS);
    expect(controller.isLookupClick(click())).toBe(true);
  });

  it('drops a page response that arrives after the page changed', () => {
    controller.setPage(5, 2);
    controller.setPage(5, 3);
    // The request for page 2 is unsubscribed, which is the guard
    expect(dictionary.pages[0].reply.observed).toBe(false);
    dictionary.answerPage(1, null);
    dictionary.answerPage(0, TOKENS);
    expect(controller.isLookupClick(click())).toBe(false);

    ready(EVENTS.DictionaryPagesReady, 5, [3]);
    dictionary.answerPage(2, TOKENS);
    expect(controller.isLookupClick(click())).toBe(true);
  });

  it('loads again when DictionaryPagesReady arrives while the request is out and the answer is a 204', () => {
    controller.setPage(5, 2);
    ready(EVENTS.DictionaryPagesReady, 5, [2]);
    expect(dictionary.pages).toHaveLength(1);

    dictionary.answerPage(0, null);
    expect(dictionary.pages).toHaveLength(2);
    expect(dictionary.pages[1]).toMatchObject({chapterId: 5, page: 2});
    const tokens = {...TOKENS, version: 'v2'};
    dictionary.answerPage(1, tokens);
    expect(controller.isLookupClick(click())).toBe(true);
    expect(seenPage).toBe(tokens);
  });

  it('reloads a loaded page when it is tokenized again', () => {
    controller.setPage(5, 2);
    dictionary.answerPage(0, TOKENS);
    ready(EVENTS.DictionaryPagesReady, 5, [2]);
    expect(dictionary.pages).toHaveLength(2);
    const newer = {...TOKENS, version: 'v2'};
    dictionary.answerPage(1, newer);
    expect(controller.isLookupClick(click())).toBe(true);
    expect(seenPage).toBe(newer);
  });

  it('takes the surface from the block text, leaving out ruby readings', () => {
    container.innerHTML = '<p data-kb="4"><ruby>漢字<rt>かんじ</rt></ruby>です</p>';
    const base = container.querySelector('ruby')!.firstChild as Text;
    const after = container.querySelector('p')!.lastChild as Text;
    hit = hitOn(base, 0, 2, after, 0);
    expect(hit.range.toString()).toBe('漢字かんじ');

    openOnPage();
    expect(presenter.view.surface).toBe('漢字');
  });

  it('returns false off a word and while text is selected', () => {
    controller.setPage(5, 2);
    dictionary.answerPage(0, TOKENS);
    hit = null;
    expect(controller.handleClick(click())).toBe(false);
    expect(presenter.shown).toHaveLength(0);

    hit = hitOn(container.querySelector('p')!.firstChild as Text, 7, 10);
    document.getSelection()?.addRange(hit.range.cloneRange());
    expect(controller.isLookupClick(click())).toBe(false);
    expect(controller.handleClick(click())).toBe(false);
  });

  it('pushes a part onto the stack and goes back to the whole word', () => {
    openOnPage();
    dictionary.answerLookup(0, lookupResult('新聞社'));

    presenter.handlers?.part(1);
    expect(dictionary.lookups[1].request.sub).toBe(1);
    expect(presenter.view).toMatchObject({state: {kind: 'loading'}, canGoBack: true, openSub: 1});
    dictionary.answerLookup(1, lookupResult('社'));
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '社'}}});

    presenter.handlers?.back();
    expect(presenter.view).toMatchObject({canGoBack: false, openSub: null});
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '新聞社'}}});
    expect(dictionary.lookups).toHaveLength(2);
  });

  it('opens a phrase from Part of, highlights its span, and goes back to the word', () => {
    openOnPage();
    dictionary.answerLookup(0, {...lookupResult('新聞社'), partOf: [{index: 0, s: 5, e: 10, lemma: 'と、新聞社', reading: 'と、しんぶんしゃ', gloss: ''}]});
    expect(highlighter.mark).toHaveBeenCalledTimes(1);

    presenter.handlers?.phrase(0);
    expect(dictionary.lookups[1].request).toEqual({chapterId: 5, page: 2, block: 4, s: 7, sub: null, phrase: 0});
    expect(presenter.view).toMatchObject({state: {kind: 'loading'}, canGoBack: true, openSub: null, openPhrase: 0});
    expect(highlighter.mark).toHaveBeenCalledTimes(2);
    expect((highlighter.mark.mock.lastCall?.[0] as Range).toString()).toBe('と、新聞社');

    const phrase: DictionaryLookupResult = {
      ...lookupResult('と、新聞社'), word: {...lookupResult('と、新聞社').word, pos: '表現'}, parts: [], partOf: [],
    };
    dictionary.answerLookup(1, phrase);
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: 'と、新聞社', pos: '表現'}}});

    presenter.handlers?.back();
    expect(presenter.view).toMatchObject({canGoBack: false, openSub: null, openPhrase: null});
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '新聞社'}}});
    expect(highlighter.mark).toHaveBeenCalledTimes(3);
    expect(highlighter.mark.mock.lastCall?.[0]).toBe(hit?.range);
    expect(dictionary.lookups).toHaveLength(2);
  });

  it('highlights a phrase across ruby without its reading', () => {
    container.innerHTML = '<p data-kb="4"><ruby>気<rt>き</rt></ruby>がした</p>';
    const base = container.querySelector('ruby')!.firstChild as Text;
    hit = hitOn(base, 0, 1);
    openOnPage();
    dictionary.answerLookup(0, {...lookupResult('気'), partOf: [{index: 0, s: 0, e: 4, lemma: '気がする', reading: 'きがする', gloss: 'to have a feeling that'}]});

    presenter.handlers?.phrase(0);
    const range = highlighter.mark.mock.lastCall?.[0] as Range;
    expect(range.startContainer).toBe(base);
    expect(range.endContainer).toBe(container.querySelector('p')!.lastChild);
    expect(range.endOffset).toBe(3);
  });

  it('ignores a Part of index the open entry does not list, and the phrase already open', () => {
    openOnPage();
    presenter.handlers?.phrase(0);
    expect(dictionary.lookups).toHaveLength(1);

    dictionary.answerLookup(0, {...lookupResult('新聞社'), partOf: [{index: 3, s: 7, e: 10, lemma: 'x', reading: 'x', gloss: ''}]});
    presenter.handlers?.phrase(0);
    expect(dictionary.lookups).toHaveLength(1);

    presenter.handlers?.phrase(3);
    presenter.handlers?.phrase(3);
    expect(dictionary.lookups).toHaveLength(2);
  });

  it('keeps the word highlighted while a part is open', () => {
    openOnPage();
    dictionary.answerLookup(0, lookupResult('新聞社'));
    presenter.handlers?.part(1);
    presenter.handlers?.back();
    expect(highlighter.mark).toHaveBeenCalledTimes(1);
  });

  it('ignores a part answer that arrives after Back', () => {
    openOnPage();
    dictionary.answerLookup(0, lookupResult('新聞社'));
    presenter.handlers?.part(0);
    presenter.handlers?.back();
    dictionary.answerLookup(1, lookupResult('新聞'));
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '新聞社'}}});
  });

  it('shows the failure when a lookup errors', () => {
    openOnPage();
    dictionary.lookups[0].reply.error(new Error('500'));
    expect(presenter.view.state).toEqual({kind: 'failed'});
  });

  it('looks the word up again when its analysis arrives', () => {
    openOnPage();
    dictionary.answerLookup(0, lookupResult('辛い'));

    ready(EVENTS.DictionaryAnalysisReady, 5, [3]);
    expect(dictionary.lookups).toHaveLength(1);

    ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
    expect(dictionary.lookups).toHaveLength(2);
    expect(dictionary.lookups[1].request.sub).toBeNull();
    const renders = presenter.views.length;
    dictionary.answerLookup(1, lookupResult('辛い', {senseKey: '1:1', reading: null, generator: 'claude'}));
    expect(presenter.views.length).toBe(renders + 1);
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: {senseKey: '1:1'}}});

    ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
    expect(dictionary.lookups).toHaveLength(2);
  });

  it('looks the word up once more when its analysis arrives during the first lookup', () => {
    openOnPage();
    ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
    expect(dictionary.lookups).toHaveLength(1);

    dictionary.answerLookup(0, lookupResult('辛い'));
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: null}});
    expect(dictionary.lookups).toHaveLength(2);
    expect(dictionary.lookups[1].request.sub).toBeNull();

    dictionary.answerLookup(1, lookupResult('辛い', {senseKey: '1:1', reading: null, generator: 'claude'}));
    expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: {senseKey: '1:1'}}});
    expect(dictionary.lookups).toHaveLength(2);
  });

  it('does not look up again when the first answer already has the analysis', () => {
    openOnPage();
    ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
    dictionary.answerLookup(0, lookupResult('辛い', {senseKey: '1:1', reading: null, generator: 'claude'}));
    expect(dictionary.lookups).toHaveLength(1);
  });

  it('consumes the click that follows an outside dismissal, for every handler that asks', () => {
    openOnPage();
    presenter.closeFromPopup('outside');
    hit = null;
    const blank = click();
    expect(controller.consumesClick(blank)).toBe(true);
    expect(controller.consumesClick(blank)).toBe(true);

    const later = click();
    expect(controller.consumesClick(later)).toBe(false);
  });

  it('does not consume a click on another word, so it opens there', () => {
    openOnPage();
    presenter.closeFromPopup('outside');
    const onWord = click();
    expect(controller.consumesClick(onWord)).toBe(false);
    expect(controller.handleClick(onWord)).toBe(true);
    expect(controller.isPopupVisible()).toBe(true);
  });

  it('consumes nothing after the window or after a close that was not an outside tap', () => {
    vi.useFakeTimers();
    try {
      openOnPage();
      presenter.closeFromPopup('outside');
      hit = null;
      vi.advanceTimersByTime(DISMISS_CLICK_WINDOW_MS + 1);
      expect(controller.consumesClick(click())).toBe(false);

      hit = hitOn(container.querySelector('p')!.firstChild as Text, 7, 10);
      controller.handleClick(click());
      presenter.closeFromPopup('close-button');
      hit = null;
      expect(controller.consumesClick(click())).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears the highlight when the popup closes itself or is hidden', () => {
    openOnPage();
    presenter.closeFromPopup();
    expect(highlighter.clear).toHaveBeenCalledTimes(1);
    expect(controller.isPopupVisible()).toBe(false);

    controller.handleClick(click());
    controller.hidePopup();
    expect(highlighter.clear).toHaveBeenCalledTimes(2);
    expect(presenter.visible).toBe(false);
  });

  it('closes the popup when the page changes', () => {
    openOnPage();
    controller.setPage(5, 3);
    expect(controller.isPopupVisible()).toBe(false);
    expect(highlighter.clear).toHaveBeenCalled();
  });

  it('drops the old page on clearPage until setPage loads tokens again', () => {
    openOnPage();
    controller.clearPage();
    expect(controller.isPopupVisible()).toBe(false);
    expect(highlighter.clear).toHaveBeenCalled();
    expect(controller.isLookupClick(click())).toBe(false);
    expect(controller.handleClick(click())).toBe(false);

    controller.setPage(5, 3);
    expect(controller.isLookupClick(click())).toBe(false);
    dictionary.answerPage(1, TOKENS);
    expect(controller.isLookupClick(click())).toBe(true);
    expect(controller.handleClick(click())).toBe(true);
    expect(dictionary.lookups[1].request).toMatchObject({chapterId: 5, page: 3});
  });

  it('ignores a page response that arrives after clearPage', () => {
    controller.setPage(5, 2);
    controller.clearPage();
    dictionary.answerPage(0, TOKENS);
    expect(controller.isLookupClick(click())).toBe(false);
  });

  for (const [name, clear] of [
    ['setPage', (c: ReaderDictionaryController) => c.setPage(5, 3)],
    ['clearPage', (c: ReaderDictionaryController) => c.clearPage()],
    ['hidePopup', (c: ReaderDictionaryController) => c.hidePopup()],
    ['cancelDismissal', (c: ReaderDictionaryController) => c.cancelDismissal()],
  ] as const) {
    it(`forgets a pending dismissal on ${name}`, () => {
      openOnPage();
      presenter.closeFromPopup('outside');
      hit = null;
      clear(controller);
      expect(controller.consumesClick(click())).toBe(false);
    });
  }

  it('runs the locator once for every call a reader makes about one click', () => {
    openOnPage();
    presenter.closeFromPopup('outside');
    const before = locates;
    const tap = click();
    expect(controller.consumesClick(tap)).toBe(false);
    expect(controller.isLookupClick(tap)).toBe(true);
    expect(controller.handleClick(tap)).toBe(true);
    expect(locates).toBe(before + 1);

    controller.isLookupClick(click());
    expect(locates).toBe(before + 2);
  });

  describe('reports', () => {
    function report(where: WordReport['where'], reporter = 'reader'): WordReport {
      return {
        id: 1, app: 'kavita', createdAt: '2026-11-29T08:30:00Z', reporter, kind: 'reading', note: null, expected: null,
        status: 'open', resolution: null, where, text: {text: '', s: 0, e: 0},
        token: {surface: '', lemma: '', pos: '', reading: null, blind: false, marked: false},
        answer: {groups: [], pick: null, source: 'dictionary', level: 'certain'}, shown: 0, versions: '', seen: false,
      };
    }

    function openLocal() {
      controller.setPage(5, 2);
      dictionary.answerPage(0, localTokens());
      expect(controller.handleClick(click())).toBe(true);
    }

    it('asks for the open reports once and shows a spot as reported only for the users own report', () => {
      openLocal();
      expect(dictionary.reportLists.map(l => l.status)).toEqual(['open']);
      expect(presenter.view.report).toBe('ready');

      dictionary.reportLists[0].reply.next([
        report({seriesId: 1, chapterId: 5, page: 2, block: 4, s: 7, sub: null}, 'someone-else'),
        report({seriesId: 1, chapterId: 5, page: 2, block: 4, s: 7, sub: 0}),
      ]);
      expect(presenter.view.report).toBe('ready');

      presenter.handlers?.part(0);
      expect(presenter.view.report).toBe('reported');
      presenter.handlers?.back();
      presenter.handlers?.phrase(0);
      expect(presenter.view.report).toBeNull();

      presenter.closeFromPopup();
      controller.handleClick(click());
      expect(dictionary.reportLists).toHaveLength(1);
    });

    it('sends the spot with the form input and shows the report as sent and later as reported', () => {
      openLocal();
      dictionary.reportLists[0].reply.next([]);
      presenter.handlers?.report({kind: 'order', note: 'the rare tab came first', expected: 'しんぶんしゃ', shown: 1});

      expect(dictionary.reports[0].request).toEqual({chapterId: 5, page: 2, block: 4, s: 7, sub: null, kind: 'order',
        note: 'the rare tab came first', expected: 'しんぶんしゃ', shown: 1});
      expect(presenter.view.report).toBe('sending');
      presenter.handlers?.report({kind: 'order', note: null, expected: null, shown: 0});
      expect(dictionary.reports).toHaveLength(1);

      dictionary.reports[0].reply.next(report({seriesId: 1, chapterId: 5, page: 2, block: 4, s: 7, sub: null}));
      expect(presenter.view.report).toBe('sent');

      presenter.closeFromPopup();
      controller.handleClick(click());
      expect(presenter.view.report).toBe('reported');
    });

    it('lets the form try again after a failed send', () => {
      openLocal();
      presenter.handlers?.report({kind: 'split', note: null, expected: null, shown: 0});
      dictionary.reports[0].reply.error(new Error('500'));
      expect(presenter.view.report).toBe('failed');

      presenter.handlers?.report({kind: 'split', note: null, expected: null, shown: 0});
      expect(dictionary.reports).toHaveLength(2);
      expect(presenter.view.report).toBe('sending');
    });

    it('closes the popup and opens the reports section of the settings', () => {
      openLocal();
      presenter.handlers?.openReports();

      expect(presenter.visible).toBe(false);
      expect(controller.isPopupVisible()).toBe(false);
      expect(router.navigate).toHaveBeenCalledWith(['/settings'], {fragment: 'word-reports'});
    });
  });

  describe('reading choices', () => {
    /**
     * localTokens with two entries on 新聞社, read しんぶんしゃ by the tokenizer, in series 9. The choice, when given,
     * is the user's saved reading
     */
    function choiceTokens(choice?: string, seriesId: number | null = 9): EpubPageTokens {
      const tokens = localTokens();
      if (seriesId !== null) tokens.seriesId = seriesId;
      tokens.words[1] = {
        ...tokens.words[1],
        senses: [sense('1:1', 'newspaper company'), sense('5:1', 'a rarer reading')],
        entries: [{seq: 1, common: true, readings: ['しんぶんしゃ']}, {seq: 5, common: false, readings: ['しんもんしゃ']}],
        ...(choice === undefined ? {} : {choice}),
      };
      return tokens;
    }

    const firsts = () => {
      const state = presenter.view.state;
      return state.kind === 'result' ? state.result.readings?.groups.map(g => g.readings[0]) : undefined;
    };

    function openWith(tokens: EpubPageTokens) {
      controller.setPage(5, 2);
      dictionary.answerPage(0, tokens);
      expect(controller.handleClick(click())).toBe(true);
    }

    it('selects a tab on the open entry and offers the choice only on the tapped word', () => {
      openWith(choiceTokens());
      expect(presenter.view).toMatchObject({openGroup: null, canChoose: true});

      presenter.handlers?.group('5:しんもんしゃ');
      expect(presenter.view).toMatchObject({openGroup: '5:しんもんしゃ', canChoose: true});

      presenter.handlers?.part(0);
      expect(presenter.view).toMatchObject({openGroup: null, canChoose: false, openSub: 0});
      presenter.handlers?.back();
      expect(presenter.view).toMatchObject({openGroup: '5:しんもんしゃ', canChoose: true});

      presenter.handlers?.phrase(0);
      expect(presenter.view).toMatchObject({canChoose: false, openPhrase: 0});
    });

    it('loses the selected tab when the popup closes', () => {
      openWith(choiceTokens());
      presenter.handlers?.group('5:しんもんしゃ');
      presenter.closeFromPopup();
      controller.handleClick(click());
      expect(presenter.view.openGroup).toBeNull();
    });

    it('saves a reading, reloads the page and shows the choice without closing', () => {
      openWith(choiceTokens());
      presenter.handlers?.group('5:しんもんしゃ');
      presenter.handlers?.chooseReading('しんもんしゃ');
      expect(dictionary.choices[0].request).toEqual({seriesId: 9, wordId: 1, reading: 'しんもんしゃ'});
      expect(dictionary.pages).toHaveLength(1);

      dictionary.answerChoice(0);
      expect(dictionary.pages).toHaveLength(2);
      expect(dictionary.pages[1]).toMatchObject({chapterId: 5, page: 2});
      dictionary.answerPage(1, choiceTokens('しんもんしゃ'));

      expect(controller.isPopupVisible()).toBe(true);
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {readings: {source: 'choice'}}});
      expect(firsts()).toEqual(['しんもんしゃ', 'しんぶんしゃ']);
      expect(presenter.view.openGroup).toBe('5:しんもんしゃ');
      expect(dictionary.lookups).toHaveLength(0);

      // A later tap reads the reloaded page
      presenter.closeFromPopup();
      controller.handleClick(click());
      expect(firsts()).toEqual(['しんもんしゃ', 'しんぶんしゃ']);
    });

    it('clears a saved reading and reloads the page', () => {
      openWith(choiceTokens('しんもんしゃ'));
      expect(firsts()).toEqual(['しんもんしゃ', 'しんぶんしゃ']);
      presenter.handlers?.clearReading();
      expect(dictionary.choices[0].request).toEqual({seriesId: 9, wordId: 1, reading: null});

      dictionary.answerChoice(0);
      dictionary.answerPage(1, choiceTokens());
      expect(controller.isPopupVisible()).toBe(true);
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {readings: {source: 'tokenizer'}}});
      expect(firsts()).toEqual(['しんぶんしゃ', 'しんもんしゃ']);
    });

    it('reloads the page after a save even when the popup closed meanwhile', () => {
      openWith(choiceTokens());
      presenter.handlers?.chooseReading('しんもんしゃ');
      presenter.closeFromPopup();
      expect(dictionary.choices[0].reply.observed).toBe(true);

      dictionary.answerChoice(0);
      expect(dictionary.pages).toHaveLength(2);
      dictionary.answerPage(1, choiceTokens('しんもんしゃ'));
      expect(controller.isPopupVisible()).toBe(false);
    });

    it('does not reload a page the reader has left, nor after a failed save', () => {
      openWith(choiceTokens());
      presenter.handlers?.chooseReading('しんもんしゃ');
      controller.setPage(5, 3);
      dictionary.answerChoice(0);
      expect(dictionary.pages).toHaveLength(2);
      expect(dictionary.pages[1]).toMatchObject({page: 3});

      dictionary.answerPage(1, choiceTokens());
      controller.handleClick(click());
      presenter.handlers?.chooseReading('しんもんしゃ');
      dictionary.choices[1].reply.error(new Error('400'));
      expect(dictionary.pages).toHaveLength(2);
      expect(controller.isPopupVisible()).toBe(true);
    });

    it('offers no choice on a page without a series and sends nothing for one', () => {
      openWith(choiceTokens(undefined, null));
      expect(presenter.view.canChoose).toBe(false);
      presenter.handlers?.chooseReading('しんもんしゃ');
      expect(dictionary.choices).toHaveLength(0);
    });

    it('asks the server again after a save on a page from an older server', () => {
      openOnPage();
      dictionary.answerLookup(0, lookupResult('新聞社'));
      expect(presenter.view.canChoose).toBe(false);

      controller.setPage(5, 2);
      dictionary.answerPage(1, {...TOKENS, seriesId: 9});
      controller.handleClick(click());
      dictionary.answerLookup(1, lookupResult('新聞社'));
      expect(presenter.view.canChoose).toBe(true);
      presenter.handlers?.chooseReading('よみ');
      dictionary.answerChoice(0);
      dictionary.answerPage(2, {...TOKENS, seriesId: 9});

      expect(dictionary.lookups).toHaveLength(3);
      expect(dictionary.lookups[2].request.sub).toBeNull();
      dictionary.answerLookup(2, null);
      expect(presenter.view.state).toMatchObject({kind: 'result'});
    });
  });

  describe('with tokens that carry senses', () => {
    function openLocally(tokens = localTokens()) {
      controller.setPage(5, 2);
      dictionary.answerPage(0, tokens);
      expect(controller.handleClick(click())).toBe(true);
    }

    it('answers a tap from the page tokens with no request and no loading state', () => {
      openLocally();

      expect(dictionary.lookups).toHaveLength(0);
      expect(presenter.views.map(v => v.state.kind)).toEqual(['result']);
      expect(presenter.view).toMatchObject({surface: '新聞社', canGoBack: false, openSub: null, openPhrase: null});
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {
        word: {id: 1, surface: '新聞社', lemma: '新聞社', occurrenceReading: 'しんぶんしゃ'},
        senses: [{key: '1:1'}],
        analysis: null,
        parts: [{sub: 0, surface: '新聞'}, {sub: 1, surface: '社'}],
        partOf: [{index: 0, s: 5, e: 10, lemma: 'と、新聞社', gloss: 'and the paper'}],
      }});
    });

    it('shows the empty state when the tokens have no word at the tap', () => {
      const tokens = localTokens();
      delete tokens.words[1];
      openLocally(tokens);

      expect(dictionary.lookups).toHaveLength(0);
      expect(presenter.view.state).toEqual({kind: 'empty'});
    });

    it('opens a part and a phrase from the tokens and goes back', () => {
      openLocally();

      presenter.handlers?.part(1);
      expect(presenter.view).toMatchObject({canGoBack: true, openSub: 1});
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '社', surface: '社'}, parts: [{}, {}]}});
      presenter.handlers?.back();

      presenter.handlers?.phrase(0);
      expect(presenter.view).toMatchObject({canGoBack: true, openSub: null, openPhrase: 0});
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {
        word: {lemma: 'と、新聞社', surface: 'と、新聞社', occurrenceReading: null}, parts: [], partOf: [],
      }});
      expect((highlighter.mark.mock.lastCall?.[0] as Range).toString()).toBe('と、新聞社');

      presenter.handlers?.back();
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '新聞社'}}});
      expect(presenter.views.some(v => v.state.kind === 'loading')).toBe(false);
      expect(dictionary.lookups).toHaveLength(0);
    });

    it('shows the analysis stored with the tokens', () => {
      openLocally(localTokens([{block: 4, s: 7, senseKey: '1:1', reading: null, generator: 'claude'}]));

      expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: {senseKey: '1:1', generator: 'claude'}}});
    });

    it('loads the page again when analysis arrives and shows it on the open word', () => {
      openLocally();
      ready(EVENTS.DictionaryAnalysisReady, 5, [3]);
      ready(EVENTS.DictionaryAnalysisReady, 6, [2]);
      expect(dictionary.pages).toHaveLength(1);

      ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
      expect(dictionary.pages).toHaveLength(2);
      const renders = presenter.views.length;
      dictionary.answerPage(1, localTokens([{block: 4, s: 7, senseKey: '1:1', reading: null, generator: 'claude'}]));

      expect(presenter.views.length).toBe(renders + 1);
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: {senseKey: '1:1'}}});
      expect(dictionary.lookups).toHaveLength(0);
    });

    it('leaves the open entry alone when the reloaded tokens bring no analysis for it', () => {
      openLocally();
      ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
      const renders = presenter.views.length;
      dictionary.answerPage(1, localTokens([{block: 4, s: 0, senseKey: null, reading: null, generator: 'claude'}]));

      expect(presenter.views.length).toBe(renders);
    });

    it('updates the word, not an open part, when analysis arrives, and shows it on Back', () => {
      openLocally();
      presenter.handlers?.part(0);
      ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
      const renders = presenter.views.length;
      dictionary.answerPage(1, localTokens([{block: 4, s: 7, senseKey: '1:1', reading: null, generator: 'claude'}]));
      expect(presenter.views.length).toBe(renders);
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {word: {lemma: '新聞'}, analysis: null}});

      presenter.handlers?.back();
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: {senseKey: '1:1'}}});
    });

    it('loads the page once more when analysis arrives while it is loading', () => {
      controller.setPage(5, 2);
      ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
      expect(dictionary.pages).toHaveLength(1);

      dictionary.answerPage(0, localTokens());
      expect(dictionary.pages).toHaveLength(2);
      const newer = localTokens([{block: 4, s: 7, senseKey: '1:1', reading: null, generator: 'claude'}]);
      dictionary.answerPage(1, newer);
      expect(controller.handleClick(click())).toBe(true);
      expect(presenter.view.state).toMatchObject({kind: 'result', result: {analysis: {senseKey: '1:1'}}});
    });

    it('asks the server for a page whose words carry no senses', () => {
      openOnPage();
      expect(dictionary.lookups).toHaveLength(1);
      expect(presenter.view.state).toEqual({kind: 'loading'});

      ready(EVENTS.DictionaryAnalysisReady, 5, [2]);
      expect(dictionary.pages).toHaveLength(1);
    });
  });

  describe('grammar', () => {
    const settle = () => new Promise(resolve => setTimeout(resolve));
    const grammarIds = () => (presenter.view.grammar ?? []).map(g => g.id);

    function openLocally(tokens = localTokens()) {
      controller.setPage(5, 2);
      dictionary.answerPage(0, tokens);
      expect(controller.handleClick(click())).toBe(true);
    }

    it('shows the grammar the tapped word may be part of once the list loads', async () => {
      openLocally();
      expect(presenter.view.grammar).toEqual([]);

      await settle();
      expect(grammarIds()).toEqual(['near']);
      expect(presenter.view.grammar?.[0]).toMatchObject({level: 'N2', pattern: '～、新聞', meaning: 'near the tap'});
    });

    it('shows no grammar on a part or a phrase, and shows it again after Back', async () => {
      openLocally();
      await settle();

      presenter.handlers?.part(0);
      expect(presenter.view.grammar).toEqual([]);
      presenter.handlers?.back();
      expect(grammarIds()).toEqual(['near']);

      presenter.handlers?.phrase(0);
      expect(presenter.view.grammar).toEqual([]);
      presenter.handlers?.back();
      expect(grammarIds()).toEqual(['near']);
    });

    it('loads the list once for every popup', async () => {
      openLocally();
      await settle();
      controller.hidePopup();
      expect(controller.handleClick(click())).toBe(true);

      expect(grammarIds()).toEqual(['near']);
      expect(grammarLoads).toBe(1);
    });

    it('tries the list again on the next open after it failed to load, and keeps the popup working', async () => {
      grammarList = () => Promise.reject(new Error('offline'));
      openLocally();
      await settle();
      expect(presenter.view.state).toMatchObject({kind: 'result'});
      expect(presenter.view.grammar).toEqual([]);

      grammarList = () => Promise.resolve(GRAMMAR);
      controller.hidePopup();
      expect(controller.handleClick(click())).toBe(true);
      await settle();
      expect(grammarIds()).toEqual(['near']);
      expect(grammarLoads).toBe(2);
    });

    it('shows grammar from the page tokens when the server answers the lookup', async () => {
      const tokens = localTokens();
      tokens.words = {1: {lemma: '新聞社', reading: 'しんぶんしゃ', jlpt: null}};
      openLocally(tokens);
      expect(dictionary.lookups).toHaveLength(1);
      await settle();

      dictionary.answerLookup(0, lookupResult('新聞社'));
      expect(presenter.view.state).toMatchObject({kind: 'result'});
      expect(grammarIds()).toEqual(['near']);
    });
  });

  it('prioritizes each chapter once', () => {
    controller.openChapter(5);
    controller.openChapter(5);
    controller.openChapter(6);
    expect(dictionary.prioritized).toEqual([5, 6]);
  });

  it('stops listening for events after detach', () => {
    controller.setPage(5, 2);
    dictionary.answerPage(0, null);
    controller.detach();
    ready(EVENTS.DictionaryPagesReady, 5, [2]);
    expect(dictionary.pages).toHaveLength(1);
    expect(document.getElementById('kavita-dict-open-style')).toBeNull();
  });
});
