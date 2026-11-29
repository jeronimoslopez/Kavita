import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  Injector,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {TranslocoDirective} from '@jsverse/transloco';
import {posLabels} from '../pos';
import {foldSenses, orderSenses} from '../senses';
import {toHiragana} from '../furigana';
import {groupKey} from '../readings';
import {DictionaryPopupMode, DictionaryPopupView} from './popup-state';
import {WordReportInput, WordReportKind} from '../../../_models/dictionary/dictionary';
import {
  canSendReport,
  EMPTY_REPORT_DRAFT,
  expectedChoices,
  noteTooLong,
  offersExpected,
  REPORT_KINDS,
  ReportDraft,
  reportInput,
  withExpected,
  withKind,
} from './report-form';

let nextFormId = 0;

/**
 * The dictionary entry for one tapped word, after shimen's Popup. It only renders. Where it sits on screen and when
 * it closes belong to DictionaryPopupPresenter
 */
@Component({
  selector: 'app-dictionary-popup',
  imports: [TranslocoDirective],
  templateUrl: './dictionary-popup.component.html',
  styleUrl: './dictionary-popup.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DictionaryPopupComponent {

  private readonly injector = inject(Injector);

  readonly view = input.required<DictionaryPopupView>();
  readonly mode = input<DictionaryPopupMode>('popover');
  /** Focus moves into the popup only when it was opened from the keyboard */
  readonly viaKeyboard = input(false);

  /** The `sub` index of the part chip that was pressed */
  readonly part = output<number>();
  /** The `index` of the Part of chip that was pressed */
  readonly phrase = output<number>();
  readonly back = output<void>();
  readonly dismiss = output<void>();
  /** The groupKey of the reading tab that was pressed */
  readonly group = output<string>();
  /** The reading to save for the word, always the selected group's first, so a choice names its group the same way */
  readonly chooseReading = output<string>();
  readonly clearReading = output<void>();
  /** The report the user sent from the form */
  readonly report = output<WordReportInput>();
  /** The link to the user's reports was pressed */
  readonly openReports = output<void>();

  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly reportForm = viewChild<ElementRef<HTMLElement>>('reportForm');

  protected readonly state = computed(() => this.view().state);
  protected readonly result = computed(() => {
    const state = this.state();
    return state.kind === 'result' ? state.result : null;
  });
  protected readonly word = computed(() => this.result()?.word ?? null);
  protected readonly parts = computed(() => this.result()?.parts ?? []);
  protected readonly partOf = computed(() => this.result()?.partOf ?? []);
  protected readonly readings = computed(() => this.result()?.readings ?? null);
  /** Empty for a result without readings and for bookOnly, which both list every sense */
  protected readonly groups = computed(() => {
    const readings = this.readings();
    return readings === null || readings.bookOnly ? [] : readings.groups;
  });
  protected readonly tabs = computed(() => {
    const groups = this.groups();
    return groups.length < 2 ? [] : groups.map(g => ({group: g, key: groupKey(g), others: g.readings.slice(1).join('、')}));
  });
  protected readonly selected = computed(() => {
    const groups = this.groups();
    const key = this.view().openGroup;
    return groups.find(g => groupKey(g) === key) ?? groups[0] ?? null;
  });
  protected readonly selectedKey = computed(() => {
    const selected = this.selected();
    return selected === null ? null : groupKey(selected);
  });
  protected readonly firstSelected = computed(() => this.selected() === (this.groups()[0] ?? null));
  /**
   * The headword's reading, which follows the selected tab. On the first tab it's the book's or the hint's printed
   * reading, else the reading that picked the group, else the group's first
   */
  protected readonly headwordReading = computed(() => {
    const word = this.word();
    const readings = this.readings();
    const selected = this.selected();
    if (word === null) return null;
    if (readings === null) return word.reading;
    if (selected === null) return readings.shown ?? word.reading;
    if (this.firstSelected()) return readings.shown ?? readings.pick ?? selected.readings[0] ?? word.reading;
    return selected.readings[0] ?? word.reading;
  });
  /** The en.json key of the label that says where the first group's reading came from, shown while it's selected */
  protected readonly sourceLabel = computed(() => {
    const readings = this.readings();
    if (readings === null || !this.firstSelected()) return null;
    if (readings.level === 'guess') return 'best-guess';
    switch (readings.source) {
      case 'furigana':
      case 'book':
        return 'from-book';
      case 'series':
        return 'from-series';
      case 'choice':
        return 'your-choice';
      default:
        return null;
    }
  });
  /** Use on a tab that isn't the saved choice, stop on the one that is, and nothing without tabs */
  protected readonly choiceAction = computed(() => {
    if (!this.view().canChoose || this.tabs().length === 0) return null;
    return this.firstSelected() && this.readings()?.source === 'choice' ? 'clear' : 'use';
  });
  protected readonly senses = computed(() => {
    const result = this.result();
    const senses = this.selected()?.senses ?? result?.senses ?? [];
    return result === null ? [] : orderSenses(senses, result.analysis).map(s => ({
      ...s,
      gloss: s.sense.gloss.join('; '),
      pos: posLabels(s.sense.pos).join(', '),
    }));
  });
  /**
   * The senses list on show, which is new for every entry the popup opens and for every tab. A word, a part and a
   * phrase each come as their own state, and Back brings back the earlier one
   */
  private readonly sensesList = computed(() => ({state: this.state(), group: this.selectedKey()}));
  /** The senses list the reader opened past the fold. Any other list shows folded */
  private readonly openList = signal<object | null>(null);
  protected readonly sensesOpen = computed(() => this.openList() === this.sensesList());
  protected readonly folded = computed(() => foldSenses(this.senses(), this.sensesOpen()));
  protected readonly sensesId = `dp-senses-${nextFormId++}`;
  /**
   * A word with no senses and no groups whose reading the book's furigana or the book's or series' book words give,
   * such as a name the book marks, which the popup calls a word from this book in place of "no dictionary entry"
   */
  protected readonly fromBook = computed(() => {
    const readings = this.readings();
    if (readings === null || readings.groups.length > 0 || (this.result()?.senses.length ?? 0) > 0) return false;
    return readings.source === 'furigana' || readings.source === 'book' || readings.source === 'series';
  });
  /** The reading the analysis chose, only when it isn't the dictionary's usual one */
  protected readonly aiReading = computed(() => {
    const result = this.result();
    const reading = result?.analysis?.reading;
    if (result === null || !reading) return null;
    return toHiragana(reading) === toHiragana(result.word.reading) ? null : reading;
  });
  protected readonly hasAi = computed(() => this.aiReading() !== null || this.senses().some(s => s.chosen));
  protected readonly grammar = computed(() => this.view().grammar ?? []);
  protected readonly label = computed(() => this.word()?.lemma ?? (this.view().surface || null));

  protected readonly kinds = REPORT_KINDS;
  protected readonly formId = `dp-report-${nextFormId++}`;
  protected readonly reportState = computed(() => this.view().report ?? null);
  protected readonly formOpen = signal(false);
  protected readonly draft = signal<ReportDraft>(EMPTY_REPORT_DRAFT);
  /** The readings the form offers as the right one, from the groups the tabs show */
  protected readonly expectedChoices = computed(() =>
    offersExpected(this.draft().kind) ? expectedChoices(this.groups()) : []);
  protected readonly noteTooLong = computed(() => noteTooLong(this.draft().note));
  protected readonly canSend = computed(() => canSendReport(this.draft()) && this.reportState() !== 'sending');
  /** The index of the selected tab among the groups, 0 without tabs */
  private readonly shownIndex = computed(() => {
    const selected = this.selected();
    return selected === null ? 0 : Math.max(0, this.groups().indexOf(selected));
  });

  constructor() {
    effect(() => {
      if (!this.viaKeyboard()) return;
      untracked(() => afterNextRender(() => this.panel().nativeElement.focus({preventScroll: true}),
        {injector: this.injector}));
    });
    // Another entry, or a report that went through, closes the form and forgets what was in it
    effect(() => {
      this.state();
      const report = this.reportState();
      if (report === 'sending' || report === 'failed') return;
      untracked(() => {
        this.formOpen.set(false);
        this.draft.set(EMPTY_REPORT_DRAFT);
      });
    });
  }

  protected startReport() {
    this.draft.set(EMPTY_REPORT_DRAFT);
    this.formOpen.set(true);
    // On a phone the sheet scrolls, so the form is brought into view
    afterNextRender(() => this.reportForm()?.nativeElement.scrollIntoView?.({block: 'nearest'}), {injector: this.injector});
  }

  protected cancelReport() {
    this.formOpen.set(false);
    this.draft.set(EMPTY_REPORT_DRAFT);
  }

  protected pickKind(kind: WordReportKind) {
    this.draft.update(d => withKind(d, kind));
  }

  protected pickExpected(reading: string) {
    this.draft.update(d => withExpected(d, reading));
  }

  protected setNote(note: string) {
    this.draft.update(d => ({...d, note}));
  }

  protected sendReport(event: Event) {
    event.preventDefault();
    if (!this.canSend()) return;
    const input = reportInput(this.draft(), this.groups(), this.shownIndex());
    if (input !== null) this.report.emit(input);
  }

  /** Keys typed in the form stay in it, so the reader's key binds don't turn the page */
  protected keepKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') event.stopPropagation();
  }

  protected toggleSenses() {
    this.openList.set(this.sensesOpen() ? null : this.sensesList());
  }

  protected choose() {
    const reading = this.selected()?.readings[0];
    if (reading !== undefined) this.chooseReading.emit(reading);
  }
}
