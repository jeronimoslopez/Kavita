import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {firstValueFrom} from 'rxjs';
import {environment} from '../../environments/environment';
import {DictionaryLookupResult} from '../_models/dictionary/dictionary';
import {DictionaryService} from './dictionary.service';

describe('DictionaryService', () => {
  let service: DictionaryService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({providers: [provideHttpClient(), provideHttpClientTesting()]});
    service = TestBed.inject(DictionaryService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('posts a phrase lookup with the phrase index and returns the phrase entry', async () => {
    const phrase: DictionaryLookupResult = {
      word: {
        id: 9, surface: '気がした', lemma: '気がする', pos: '表現', isProper: false,
        occurrenceReading: null, reading: 'きがする', readings: ['きがする'], jlpt: null,
      },
      senses: [{key: '200:1', pos: ['exp'], gloss: ['to have a feeling that']}],
      analysis: null,
      parts: [],
      partOf: [],
    };
    const answer = firstValueFrom(service.lookup({chapterId: 5, page: 2, block: 4, s: 12, sub: null, phrase: 0}));

    const req = http.expectOne(environment.apiUrl + 'dictionary/lookup');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({chapterId: 5, page: 2, block: 4, s: 12, sub: null, phrase: 0});
    req.flush(phrase);
    expect(await answer).toEqual(phrase);
  });

  it('saves a reading choice with a PUT of its body', async () => {
    const done = firstValueFrom(service.saveReadingChoice({seriesId: 3, wordId: 9, reading: 'またたく'}));

    const req = http.expectOne(environment.apiUrl + 'dictionary/reading-choice');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({seriesId: 3, wordId: 9, reading: 'またたく'});
    req.flush(null);
    await done;
  });

  it('posts a report with the spot and the form input only', async () => {
    const request = {chapterId: 5, page: 2, block: 4, s: 7, sub: null, kind: 'reading' as const, note: null,
      expected: 'またたく', shown: 1};
    const done = firstValueFrom(service.createReport(request));

    const req = http.expectOne(environment.apiUrl + 'dictionary/reports');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(request);
    req.flush({id: 1});
    expect(await done).toEqual({id: 1});
  });

  it('lists reports with or without a status, and withdraws one by id', async () => {
    const all = firstValueFrom(service.getReports());
    http.expectOne(r => r.method === 'GET' && r.url === environment.apiUrl + 'dictionary/reports').flush([]);
    expect(await all).toEqual([]);

    const open = firstValueFrom(service.getReports('open'));
    http.expectOne(environment.apiUrl + 'dictionary/reports?status=open').flush([]);
    await open;

    const withdrawn = firstValueFrom(service.withdrawReport(3));
    const req = http.expectOne(environment.apiUrl + 'dictionary/reports/3');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
    await withdrawn;
  });

  it('reads the report news and the fixed list, and posts that the reports were seen', async () => {
    const news = firstValueFrom(service.getReportNews());
    http.expectOne(r => r.method === 'GET' && r.url === environment.apiUrl + 'dictionary/reports/news').flush({mine: 1, others: 2});
    expect(await news).toEqual({mine: 1, others: 2});

    const fixed = firstValueFrom(service.getFixedReports());
    http.expectOne(r => r.method === 'GET' && r.url === environment.apiUrl + 'dictionary/reports/fixed').flush([]);
    expect(await fixed).toEqual([]);

    const seen = firstValueFrom(service.markReportsSeen());
    const req = http.expectOne(environment.apiUrl + 'dictionary/reports/seen');
    expect(req.request.method).toBe('POST');
    req.flush(null);
    await seen;
  });

  it('clears a reading choice with a DELETE naming the series and word', async () => {
    const done = firstValueFrom(service.clearReadingChoice(3, 9));

    const req = http.expectOne(environment.apiUrl + 'dictionary/reading-choice?seriesId=3&wordId=9');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
    await done;
  });
});
