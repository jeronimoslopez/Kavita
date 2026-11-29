import {HttpClient} from '@angular/common/http';
import {inject, Injectable} from '@angular/core';
import {environment} from '../../environments/environment';
import {
  DictionaryLookupRequest,
  DictionaryLookupResult,
  EpubPageTokens,
  ReadingChoiceRequest,
  WordReport,
  WordReportRequest,
  WordReportStatus,
} from '../_models/dictionary/dictionary';

@Injectable({
  providedIn: 'root'
})
export class DictionaryService {

  private readonly httpClient = inject(HttpClient);
  private readonly baseUrl = environment.apiUrl;

  /**
   * @param page 0-based, as the book reader counts pages
   * @returns Null when the page isn't tokenized yet. Wait for DictionaryPagesReady and ask again
   */
  getEpubPage(chapterId: number, page: number) {
    return this.httpClient.get<EpubPageTokens | null>(this.baseUrl + `dictionary/epub-page?chapterId=${chapterId}&page=${page}`);
  }

  /** @returns Null when nothing can be looked up at that offset */
  lookup(request: DictionaryLookupRequest) {
    return this.httpClient.post<DictionaryLookupResult | null>(this.baseUrl + 'dictionary/lookup', request);
  }

  /** Saves the reading the user picked for a word in a series, replacing any saved before */
  saveReadingChoice(request: ReadingChoiceRequest) {
    return this.httpClient.put(this.baseUrl + 'dictionary/reading-choice', request);
  }

  clearReadingChoice(seriesId: number, wordId: number) {
    return this.httpClient.delete(this.baseUrl + `dictionary/reading-choice?seriesId=${seriesId}&wordId=${wordId}`);
  }

  /** Reports a problem with what the popup showed at a spot. The server stores its own lookup of the spot with it */
  createReport(request: WordReportRequest) {
    return this.httpClient.post<WordReport>(this.baseUrl + 'dictionary/reports', request);
  }

  /** The user's own reports, or everyone's for an admin, newest first */
  getReports(status: WordReportStatus | null = null) {
    const query = status === null ? '' : `?status=${status}`;
    return this.httpClient.get<WordReport[]>(this.baseUrl + 'dictionary/reports' + query);
  }

  /** Withdraws an open report */
  withdrawReport(id: number) {
    return this.httpClient.delete(this.baseUrl + `dictionary/reports/${id}`);
  }

  /** Call when a chapter opens, so it and the next chapter are tokenized first */
  prioritizeChapter(chapterId: number) {
    return this.httpClient.post(this.baseUrl + 'dictionary/chapter/prioritize?chapterId=' + chapterId, {});
  }

  /** @returns How many files were queued for analysis */
  analyzeSeries(seriesId: number) {
    return this.httpClient.post<number>(this.baseUrl + 'dictionary/series/analyze', {seriesId});
  }

  removeSeries(seriesId: number) {
    return this.httpClient.post(this.baseUrl + 'dictionary/series/remove', {seriesId});
  }
}
