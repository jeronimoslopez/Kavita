import {computed, DestroyRef, effect, inject, Injectable, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NavigationEnd, Router} from '@angular/router';
import {TranslocoService} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {concat, EMPTY, filter, map, of, switchMap, take} from 'rxjs';
import {WordReportNews} from '../../_models/dictionary/dictionary';
import {AccountService} from '../../_services/account.service';
import {DictionaryService} from '../../_services/dictionary.service';
import {isReaderRoute, isWordReportsPage, newsNotice, NewsNotice, WORD_REPORTS_FRAGMENT} from './word-report-news';

/** Set in sessionStorage once the notice was shown, so a reload of the tab doesn't show it again */
export const NOTICE_SHOWN_KEY = 'kavita--word-report-notice-shown';

const NO_NEWS: WordReportNews = {mine: 0, others: 0};

/**
 * Reads the word report news once per app load, when a user is signed in. It lights the Word Reports nav badge and,
 * when some of the user's own reports were resolved, shows a quiet toast that opens Word Reports. The toast waits
 * until the user is off the readers
 */
@Injectable({
  providedIn: 'root'
})
export class WordReportNewsService {

  private readonly dictionary = inject(DictionaryService);
  private readonly account = inject(AccountService);
  private readonly router = inject(Router);
  private readonly toastr = inject(ToastrService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly news = signal<WordReportNews>(NO_NEWS);
  /** What the Word Reports nav item's badge shows */
  readonly count = computed(() => this.news().mine + this.news().others);
  /** The user the news was read for, so a token refresh doesn't read it again and a new sign-in does */
  private loadedFor: number | null = null;

  constructor() {
    effect(() => {
      const user = this.account.currentUser();
      if (!user) {
        this.loadedFor = null;
        untracked(() => this.news.set(NO_NEWS));
        return;
      }
      if (user.id === this.loadedFor) return;
      this.loadedFor = user.id;
      untracked(() => this.load());
    });
  }

  /** The user opened Word Reports. The badge clears once the server has recorded it */
  seen() {
    this.dictionary.markReportsSeen().subscribe({
      next: () => this.news.set(NO_NEWS),
      error: () => {},
    });
  }

  private load() {
    this.dictionary.getReportNews().subscribe({
      next: news => {
        this.news.set(news);
        const notice = newsNotice(news);
        if (notice !== null && !this.noticeShown()) this.noticeOffTheReaders(notice);
      },
      // The badge and the notice can wait for the next load
      error: () => {},
    });
  }

  private noticeOffTheReaders(notice: NewsNotice) {
    const navigations = this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects),
    );
    // Before the first navigation ends the url is still the empty start, which says nothing about where the user lands
    concat(this.router.navigated ? of(this.router.url) : EMPTY, navigations).pipe(
      filter(url => !isReaderRoute(url)),
      take(1),
      filter(url => !isWordReportsPage(url)),
      switchMap(() => this.transloco.selectTranslate(notice.key, {count: notice.count}).pipe(take(1))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(message => this.show(message));
  }

  private show(message: string) {
    this.rememberNoticeShown();
    const toast = this.toastr.info(message, '', {timeOut: 15000, closeButton: true, tapToDismiss: true});
    toast.onTap.pipe(take(1)).subscribe(() => {
      this.router.navigate(['/settings'], {fragment: WORD_REPORTS_FRAGMENT}).catch(() => {});
    });
  }

  private noticeShown(): boolean {
    try {
      return sessionStorage.getItem(NOTICE_SHOWN_KEY) !== null;
    } catch {
      return false;
    }
  }

  private rememberNoticeShown() {
    try {
      sessionStorage.setItem(NOTICE_SHOWN_KEY, '1');
    } catch {
      // Without storage the notice can come back after a reload, which is harmless
    }
  }
}
