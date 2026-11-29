import {ChangeDetectionStrategy, Component, computed, inject, OnInit, signal} from '@angular/core';
import {DatePipe} from '@angular/common';
import {TranslocoDirective} from '@jsverse/transloco';
import {WordReport} from '../../_models/dictionary/dictionary';
import {AccountService} from '../../_services/account.service';
import {DictionaryService} from '../../_services/dictionary.service';
import {sentenceParts, shownReading} from './word-reports';

/**
 * The settings section that lists word reports sent from the dictionary popup, the user's own or, for an admin,
 * everyone's, with a way to withdraw an open one
 */
@Component({
  selector: 'app-word-reports',
  imports: [TranslocoDirective, DatePipe],
  templateUrl: './word-reports.component.html',
  styleUrl: './word-reports.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WordReportsComponent implements OnInit {

  private readonly dictionary = inject(DictionaryService);
  private readonly account = inject(AccountService);

  protected readonly isAdmin = this.account.hasAdminRole;
  protected readonly loading = signal(true);
  protected readonly loadFailed = signal(false);
  private readonly reports = signal<WordReport[]>([]);
  /** Ids with a withdrawal on its way */
  protected readonly withdrawing = signal<ReadonlySet<number>>(new Set());
  /** The report whose withdrawal failed last, or null */
  protected readonly withdrawFailed = signal<number | null>(null);

  protected readonly rows = computed(() => this.reports().map(report => ({
    report,
    sentence: sentenceParts(report.text),
    shown: shownReading(report),
  })));

  ngOnInit(): void {
    this.load();
  }

  protected load() {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.dictionary.getReports().subscribe({
      next: reports => {
        this.reports.set(reports);
        this.loading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.loading.set(false);
      },
    });
  }

  protected withdraw(report: WordReport) {
    if (this.withdrawing().has(report.id)) return;
    this.withdrawFailed.set(null);
    this.withdrawing.update(ids => new Set(ids).add(report.id));
    this.dictionary.withdrawReport(report.id).subscribe({
      next: () => {
        this.reports.update(reports => reports.filter(r => r.id !== report.id));
        this.stopWithdrawing(report.id);
      },
      error: () => {
        this.withdrawFailed.set(report.id);
        this.stopWithdrawing(report.id);
      },
    });
  }

  private stopWithdrawing(id: number) {
    this.withdrawing.update(ids => {
      const next = new Set(ids);
      next.delete(id);
      return next;
    });
  }
}
