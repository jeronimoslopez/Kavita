import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {TranslocoTestingModule} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {Subject} from 'rxjs';
import en from '../../../assets/langs/en.json';
import {WordReportNews} from '../../_models/dictionary/dictionary';
import {User} from '../../_models/user/user';
import {AccountService} from '../../_services/account.service';
import {DictionaryService} from '../../_services/dictionary.service';
import {isReaderRoute, isWordReportsPage, newsNotice} from './word-report-news';
import {NOTICE_SHOWN_KEY, WordReportNewsService} from './word-report-news.service';

describe('word report news helpers', () => {
  it('gives a notice only for the user\'s own resolved reports', () => {
    expect(newsNotice({mine: 0, others: 3})).toBeNull();
    expect(newsNotice({mine: 1, others: 0})).toEqual({key: 'word-reports.news-one', count: 1});
    expect(newsNotice({mine: 4, others: 1})).toEqual({key: 'word-reports.news-many', count: 4});
  });

  it('tells the readers and the Word Reports section from other pages', () => {
    expect(isReaderRoute('/library/1/series/2/book/3?incognitoMode=false')).toBe(true);
    expect(isReaderRoute('/library/1/series/2/manga/3')).toBe(true);
    expect(isReaderRoute('/home')).toBe(false);
    expect(isWordReportsPage('/settings#word-reports')).toBe(true);
    expect(isWordReportsPage('/settings#account')).toBe(false);
  });
});

@Component({template: ''})
class BlankPage {}

class FakeDictionary {
  newsReplies: Subject<WordReportNews>[] = [];
  seenReplies: Subject<unknown>[] = [];

  getReportNews() {
    const reply = new Subject<WordReportNews>();
    this.newsReplies.push(reply);
    return reply;
  }

  markReportsSeen() {
    const reply = new Subject<unknown>();
    this.seenReplies.push(reply);
    return reply;
  }
}

describe('WordReportNewsService', () => {
  let dictionary: FakeDictionary;
  let taps: Subject<void>;
  let toastr: {info: ReturnType<typeof vi.fn>};
  const currentUser = signal<User | undefined>(undefined);
  const user = (id: number) => ({id, username: `user${id}`}) as User;

  beforeEach(() => {
    sessionStorage.removeItem(NOTICE_SHOWN_KEY);
    dictionary = new FakeDictionary();
    taps = new Subject<void>();
    toastr = {info: vi.fn(() => ({onTap: taps}))};
    currentUser.set(undefined);
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: {en},
          translocoConfig: {availableLangs: ['en'], defaultLang: 'en'},
          preloadLangs: true,
        }),
      ],
      providers: [
        provideRouter([{path: '**', component: BlankPage}]),
        {provide: DictionaryService, useValue: dictionary},
        {provide: AccountService, useValue: {currentUser}},
        {provide: ToastrService, useValue: toastr},
      ],
    });
  });

  async function at(url: string) {
    await TestBed.inject(Router).navigateByUrl(url);
  }

  /** Lets the translation and the router settle */
  async function flush() {
    await new Promise(resolve => setTimeout(resolve));
  }

  function start() {
    const service = TestBed.inject(WordReportNewsService);
    TestBed.tick();
    return service;
  }

  function signIn(id: number) {
    currentUser.set(user(id));
    TestBed.tick();
  }

  it('reads the news once a user is signed in, and once per user', async () => {
    await at('/home');
    const service = start();
    expect(dictionary.newsReplies).toHaveLength(0);

    signIn(1);
    signIn(1);
    currentUser.set({...user(1)});
    TestBed.tick();
    expect(dictionary.newsReplies).toHaveLength(1);

    dictionary.newsReplies[0].next({mine: 0, others: 2});

    await flush();
    expect(service.count()).toBe(2);

    currentUser.set(undefined);
    TestBed.tick();
    expect(service.count()).toBe(0);
    signIn(2);
    expect(dictionary.newsReplies).toHaveLength(2);
  });

  it('shows a quiet notice for the user\'s own resolved reports and opens Word Reports on a tap', async () => {
    await at('/home');
    start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 1, others: 0});
    await flush();

    expect(toastr.info).toHaveBeenCalledTimes(1);
    const [message, , options] = toastr.info.mock.calls[0];
    expect(message).toBe(en['word-reports']['news-one']);
    expect(options).toMatchObject({closeButton: true, tapToDismiss: true});
    expect(options.disableTimeOut).toBeFalsy();

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    taps.next();
    expect(navigate).toHaveBeenCalledWith(['/settings'], {fragment: 'word-reports'});
  });

  it('counts the reports in the notice when there are several', async () => {
    await at('/home');
    start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 3, others: 1});
    await flush();

    expect(toastr.info.mock.calls[0][0]).toBe(en['word-reports']['news-many'].replace('{{count}}', '3'));
  });

  it('shows no notice when only other users\' reports were fixed', async () => {
    await at('/home');
    const service = start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 0, others: 5});
    await flush();

    expect(toastr.info).not.toHaveBeenCalled();
    expect(service.count()).toBe(5);
  });

  it('waits until the user leaves the reader', async () => {
    await at('/library/1/series/2/book/3');
    start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 1, others: 0});
    await flush();
    expect(toastr.info).not.toHaveBeenCalled();

    await at('/library/1/series/2/book/4');
    await flush();
    expect(toastr.info).not.toHaveBeenCalled();
    await at('/library/1/series/2');
    await flush();
    expect(toastr.info).toHaveBeenCalledTimes(1);
  });

  it('shows the notice once per browser session', async () => {
    await at('/home');
    start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 1, others: 0});
    await flush();
    expect(sessionStorage.getItem(NOTICE_SHOWN_KEY)).not.toBeNull();

    currentUser.set(undefined);
    TestBed.tick();
    signIn(1);
    dictionary.newsReplies[1].next({mine: 1, others: 0});
    await flush();
    expect(toastr.info).toHaveBeenCalledTimes(1);
  });

  it('shows no notice when the user lands on Word Reports itself', async () => {
    await at('/settings#word-reports');
    start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 2, others: 0});
    await flush();

    expect(toastr.info).not.toHaveBeenCalled();
  });

  it('clears the badge once the server records that the reports were seen', async () => {
    await at('/home');
    const service = start();
    signIn(1);
    dictionary.newsReplies[0].next({mine: 1, others: 1});
    await flush();

    service.seen();
    expect(service.count()).toBe(2);
    dictionary.seenReplies[0].next(null);
    expect(service.count()).toBe(0);
  });

  it('keeps the badge when the news or the seen call fails', async () => {
    await at('/home');
    const service = start();
    signIn(1);
    dictionary.newsReplies[0].error(new Error('503'));
    expect(service.count()).toBe(0);
    expect(toastr.info).not.toHaveBeenCalled();

    signIn(2);
    dictionary.newsReplies[1].next({mine: 0, others: 1});
    await flush();
    service.seen();
    dictionary.seenReplies[0].error(new Error('503'));
    expect(service.count()).toBe(1);
  });
});
