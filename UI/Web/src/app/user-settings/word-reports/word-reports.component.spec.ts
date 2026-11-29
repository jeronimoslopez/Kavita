import {signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {TranslocoTestingModule} from '@jsverse/transloco';
import {Subject} from 'rxjs';
import en from '../../../assets/langs/en.json';
import {WordReport, WordReportFixed, WordReportStatus} from '../../_models/dictionary/dictionary';
import {AccountService} from '../../_services/account.service';
import {DictionaryService} from '../../_services/dictionary.service';
import {WordReportsComponent} from './word-reports.component';
import {WordReportNewsService} from './word-report-news.service';

const strings = en['word-reports'];

function report(id: number, overrides: Partial<WordReport> = {}): WordReport {
  return {
    id, app: 'kavita', createdAt: '2026-11-29T08:30:00Z', reporter: 'reader', kind: 'reading', note: null,
    expected: null, status: 'open', resolution: null,
    where: {seriesId: 1, chapterId: 5, page: 2, block: 5, s: 2, sub: null},
    text: {text: '星が瞬く', s: 2, e: 4},
    token: {surface: '瞬く', lemma: '瞬く', pos: '動詞', reading: 'しばたたく', blind: true, marked: false},
    answer: {
      groups: [{readings: ['またたく', 'まばたく'], common: true, rank: 8110, gloss: 'to twinkle'},
        {readings: ['しばたたく'], common: false, rank: 80172, gloss: 'to blink'}],
      pick: 'またたく', source: 'dictionary', level: 'guess',
    },
    shown: 0, versions: 'sidecar=2', seen: false, ...overrides,
  };
}

class FakeDictionary {
  lists: {status: WordReportStatus | null, reply: Subject<WordReport[]>}[] = [];
  withdrawals: {id: number, reply: Subject<unknown>}[] = [];
  fixedLists: Subject<WordReportFixed[]>[] = [];

  getReports(status: WordReportStatus | null = null) {
    const reply = new Subject<WordReport[]>();
    this.lists.push({status, reply});
    return reply;
  }

  getFixedReports() {
    const reply = new Subject<WordReportFixed[]>();
    this.fixedLists.push(reply);
    return reply;
  }

  withdrawReport(id: number) {
    const reply = new Subject<unknown>();
    this.withdrawals.push({id, reply});
    return reply;
  }
}

describe('WordReportsComponent', () => {
  let fixture: ComponentFixture<WordReportsComponent>;
  let dictionary: FakeDictionary;
  let news: {seen: ReturnType<typeof vi.fn>};
  const isAdmin = signal(false);

  beforeEach(() => {
    dictionary = new FakeDictionary();
    news = {seen: vi.fn()};
    isAdmin.set(false);
    TestBed.configureTestingModule({
      imports: [
        WordReportsComponent,
        TranslocoTestingModule.forRoot({
          langs: {en},
          translocoConfig: {availableLangs: ['en'], defaultLang: 'en'},
          preloadLangs: true,
        }),
      ],
      providers: [
        {provide: DictionaryService, useValue: dictionary},
        {provide: AccountService, useValue: {hasAdminRole: isAdmin}},
        {provide: WordReportNewsService, useValue: news},
      ],
    });
    fixture = TestBed.createComponent(WordReportsComponent);
  });

  async function render() {
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  async function loaded(reports: WordReport[]) {
    await render();
    dictionary.lists[0].reply.next(reports);
    return render();
  }

  const q = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const all = (el: HTMLElement, id: string) => Array.from(el.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));

  it('asks for every report and says so while they load', async () => {
    const el = await render();
    expect(dictionary.lists.map(l => l.status)).toEqual([null]);
    expect(q(el, 'reports-loading')?.textContent).toContain(strings.loading);
  });

  it('says there are none yet', async () => {
    const el = await loaded([]);
    expect(q(el, 'reports-empty')?.textContent).toContain(strings.empty);
  });

  it('offers a retry when the list fails to load', async () => {
    await render();
    dictionary.lists[0].reply.error(new Error('503'));
    const el = await render();
    expect(q(el, 'reports-failed')).not.toBeNull();

    q(el, 'reports-failed')!.querySelector('button')!.click();
    expect(dictionary.lists).toHaveLength(2);
  });

  it('shows the status, kind, sentence with the word marked, readings and note', async () => {
    const el = await loaded([report(1, {expected: 'しばたたく', note: 'The book means blink', shown: 0})]);

    expect(q(el, 'report-status')?.textContent).toContain(strings['status-open']);
    expect(q(el, 'report-kind')?.textContent).toContain(strings['kind-reading']);
    expect(q(el, 'report-sentence')?.textContent?.replace(/\s/g, '')).toBe('星が瞬く');
    expect(q(el, 'report-sentence')?.querySelector('mark')?.textContent).toBe('瞬く');
    expect(q(el, 'report-shown')?.textContent).toBe('またたく');
    expect(q(el, 'report-expected')?.textContent).toBe('しばたたく');
    expect(q(el, 'report-note')?.textContent).toBe('The book means blink');
    expect(q(el, 'report-resolution')).toBeNull();
    expect(q(el, 'report-reporter')).toBeNull();
  });

  it('shows a resolution and no withdraw on a report that is not open', async () => {
    const el = await loaded([report(2, {status: 'fixed',
      resolution: {note: 'Blind tokens prefer the frequent group', ref: 'abc123', version: 'sidecar=3', at: '2026-11-30T00:00:00Z'}})]);

    expect(q(el, 'report-status')?.textContent).toContain(strings['status-fixed']);
    expect(q(el, 'report-resolution')?.textContent).toContain('Blind tokens prefer the frequent group');
    expect(q(el, 'report-resolution')?.textContent).toContain('abc123');
    expect(q(el, 'report-withdraw')).toBeNull();
  });

  it('names the reporter for an admin', async () => {
    isAdmin.set(true);
    const el = await loaded([report(1, {reporter: 'family'})]);
    expect(q(el, 'report-reporter')?.textContent).toContain('From family');
  });

  it('withdraws an open report and drops it from the list', async () => {
    let el = await loaded([report(1), report(2)]);
    all(el, 'report-withdraw')[0].click();
    el = await render();
    expect(dictionary.withdrawals.map(w => w.id)).toEqual([1]);
    expect((all(el, 'report-withdraw')[0] as HTMLButtonElement).disabled).toBe(true);

    all(el, 'report-withdraw')[0].click();
    expect(dictionary.withdrawals).toHaveLength(1);

    dictionary.withdrawals[0].reply.next(null);
    el = await render();
    expect(all(el, 'report')).toHaveLength(1);
  });

  it('keeps a report whose withdrawal failed and says so', async () => {
    let el = await loaded([report(1)]);
    q(el, 'report-withdraw')!.click();
    dictionary.withdrawals[0].reply.error(new Error('400'));
    el = await render();

    expect(all(el, 'report')).toHaveLength(1);
    expect(q(el, 'report-withdraw-failed')?.textContent).toContain(strings['withdraw-failed']);
    expect((q(el, 'report-withdraw') as HTMLButtonElement).disabled).toBe(false);
  });

  it('marks the reports seen once the list loads, and not when it fails', async () => {
    await render();
    expect(news.seen).not.toHaveBeenCalled();
    dictionary.lists[0].reply.error(new Error('503'));
    let el = await render();
    expect(news.seen).not.toHaveBeenCalled();

    q(el, 'reports-failed')!.querySelector('button')!.click();
    await render();
    dictionary.lists[1].reply.next([report(1)]);
    el = await render();
    expect(news.seen).toHaveBeenCalledTimes(1);
    expect(all(el, 'report')).toHaveLength(1);
  });

  it('shows a fixed report as new with its before and after, note and version', async () => {
    const el = await loaded([report(2, {status: 'fixed', expected: 'まばたく', seen: false,
      resolution: {note: 'The common group goes first', ref: null, version: 'sidecar=3', at: '2026-11-30T00:00:00Z'}})]);

    expect(q(el, 'report-new')?.textContent).toContain(strings.new);
    expect(q(el, 'report-before')?.textContent).toBe('またたく');
    expect(q(el, 'report-after')?.textContent).toBe('まばたく');
    expect(q(el, 'report-resolution')?.textContent).toContain('The common group goes first');
    expect(q(el, 'report-resolution')?.textContent).toContain('sidecar=3');
  });

  it('shows no new tag or before and after on a seen fix, an open report, or one without an expected reading', async () => {
    const el = await loaded([report(1, {status: 'fixed', expected: 'まばたく', seen: true}), report(2, {expected: 'まばたく'}),
      report(3, {status: 'fixed', expected: null, seen: true})]);

    expect(q(el, 'report-new')).toBeNull();
    expect(all(el, 'report-before')).toHaveLength(1);
  });

  it('lists the fixes for other users with the word, kind, note, version and reporter', async () => {
    let el = await loaded([]);
    expect(dictionary.fixedLists).toHaveLength(1);
    expect(q(el, 'fixed-for-others')?.textContent).toContain(strings['fixed-for-others']);

    dictionary.fixedLists[0].next([{id: 4, reporter: 'family', kind: 'reading', lemma: '瞬く', surface: '瞬い',
      note: 'The common group goes first', version: 'sidecar=3', fixedAt: '2026-11-30T00:00:00Z'}]);
    el = await render();

    expect(all(el, 'fixed')).toHaveLength(1);
    expect(q(el, 'fixed-word')?.textContent).toContain('瞬い');
    expect(q(el, 'fixed-word')?.textContent).toContain('瞬く');
    expect(q(el, 'fixed-kind')?.textContent).toContain(strings['kind-reading']);
    expect(q(el, 'fixed-note')?.textContent).toBe('The common group goes first');
    expect(q(el, 'fixed-version')?.textContent).toBe('sidecar=3');
    expect(q(el, 'fixed-reporter')?.textContent).toContain('family');
  });

  it('says when nothing was fixed for others or the list failed', async () => {
    await loaded([]);
    dictionary.fixedLists[0].next([]);
    let el = await render();
    expect(q(el, 'fixed-empty')?.textContent).toContain(strings['fixed-for-others-empty']);

    fixture.destroy();
    fixture = TestBed.createComponent(WordReportsComponent);
    await render();
    dictionary.fixedLists[1].error(new Error('503'));
    el = await render();
    expect(q(el, 'fixed-failed')?.textContent).toContain(strings['fixed-for-others-failed']);
  });
});
