import {WordReport} from '../../_models/dictionary/dictionary';
import {sentenceParts, shownReading} from './word-reports';

describe('word report helpers', () => {
  it('cuts the block text down to the sentence around the word', () => {
    const text = '雨が降った。星が瞬く夜だった。朝になった。';
    expect(sentenceParts({text, s: 8, e: 10})).toEqual({
      before: '星が', word: '瞬く', after: '夜だった。', clippedStart: false, clippedEnd: false,
    });
  });

  it('shows the whole block when it is one sentence without an end', () => {
    expect(sentenceParts({text: '星が瞬く', s: 2, e: 4})).toEqual({
      before: '星が', word: '瞬く', after: '', clippedStart: false, clippedEnd: false,
    });
  });

  it('marks a cut inside a long sentence', () => {
    const text = 'あ'.repeat(30) + '瞬く' + 'い'.repeat(30);
    const parts = sentenceParts({text, s: 30, e: 32}, 10);
    expect(parts).toEqual({before: 'あ'.repeat(10), word: '瞬く', after: 'い'.repeat(10), clippedStart: true, clippedEnd: true});
  });

  it('keeps offsets past the text inside it', () => {
    expect(sentenceParts({text: '星', s: 3, e: 9}).word).toBe('');
  });

  it('names the reading of the open tab, or the pick without tabs', () => {
    const answer: WordReport['answer'] = {
      groups: [{readings: ['またたく'], common: true, rank: 1, gloss: ''}, {readings: ['しばたたく'], common: false, rank: 9, gloss: ''}],
      pick: 'またたく', source: 'dictionary', level: 'guess',
    };
    expect(shownReading({answer, shown: 1} as unknown as WordReport)).toBe('しばたたく');
    expect(shownReading({answer: {...answer, groups: []}, shown: 0} as unknown as WordReport)).toBe('またたく');
  });
});
