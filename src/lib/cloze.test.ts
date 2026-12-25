import { describe, expect, it } from 'vitest';
import { clozeAnswers, clozeParts, clozeRevealed, hasCloze } from './cloze';

describe('cloze', () => {
  it('detects cloze deletions', () => {
    expect(hasCloze('The capital is {{c1::Addis Ababa}}.')).toBe(true);
    expect(hasCloze('No deletions here.')).toBe(false);
  });

  it('extracts answers, including Unicode and hints', () => {
    expect(clozeAnswers('谢谢 means {{c1::thank you::gratitude}}, pinyin {{c2::xièxie}}.')).toEqual([
      'thank you',
      'xièxie',
    ]);
  });

  it('splits into text and blank parts with the hint visible', () => {
    const parts = clozeParts('Water is {{c1::H2O::chemistry}}.');
    expect(parts).toEqual([
      { kind: 'text', text: 'Water is ' },
      { kind: 'blank', text: 'chemistry', answer: 'H2O' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('reveals the full sentence', () => {
    expect(clozeRevealed('{{c1::你好}} means hello.')).toBe('你好 means hello.');
  });

  it('handles text without deletions', () => {
    expect(clozeParts('plain')).toEqual([{ kind: 'text', text: 'plain' }]);
    expect(clozeAnswers('plain')).toEqual([]);
  });
});
