import { describe, expect, it } from 'vitest';
import { wrapLabel } from './MapCanvas';

describe('wrapLabel', () => {
  it('keeps short labels on one line', () => {
    expect(wrapLabel('谢谢 xièxie')).toEqual(['谢谢 xièxie']);
  });

  it('wraps long English labels to at most three lines', () => {
    const lines = wrapLabel('Spaced repetition brings each card back just before you forget it');
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines.join(' ')).toContain('…');
  });

  it('wraps spaceless Chinese text instead of overflowing', () => {
    const lines = wrapLabel('我正在学习中文每天练习说话和听力');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) expect([...line].length).toBeLessThanOrEqual(11);
  });

  it('handles empty labels', () => {
    expect(wrapLabel('   ')).toEqual(['']);
  });
});
