import {WordReportNews} from '../../_models/dictionary/dictionary';

/** The settings fragment of the Word Reports section, which SettingsTabId.WordReports also names */
export const WORD_REPORTS_FRAGMENT = 'word-reports';

/** Path pieces of the reader routes, the same ones VersionService keeps its modals off */
const READER_ROUTES = ['/manga/', '/book/', '/pdf/', '/reader/'];

/** Whether the url is one of the readers, where a notice would land on the page being read */
export function isReaderRoute(url: string): boolean {
  return READER_ROUTES.some(route => url.includes(route));
}

/** Whether the url is the Word Reports section itself, where the notice has nothing to add */
export function isWordReportsPage(url: string): boolean {
  return url.startsWith('/settings') && url.includes('#' + WORD_REPORTS_FRAGMENT);
}

/** What the notice says, as an en.json key and its count */
export interface NewsNotice {
  key: 'word-reports.news-one' | 'word-reports.news-many';
  count: number;
}

/**
 * The notice for the news, or null when none of the user's own reports were resolved unseen. Other users' fixes only
 * light the nav badge
 */
export function newsNotice(news: WordReportNews): NewsNotice | null {
  if (news.mine <= 0) return null;
  return {key: news.mine === 1 ? 'word-reports.news-one' : 'word-reports.news-many', count: news.mine};
}
