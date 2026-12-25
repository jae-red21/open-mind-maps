import { describe, expect, it } from 'vitest';
import { AGAIN_DELAY_MS, DAY_MS, dueCards, intervalLabel, newCardSchedule, schedule } from './srs';

const NOW = 1_700_000_000_000;
const fresh = () => ({ intervalDays: 0, ease: 2.5, repetitions: 0, lapses: 0 });

describe('new cards', () => {
  it('are due immediately', () => {
    const s = newCardSchedule(NOW);
    expect(s.dueAt).toBe(NOW);
    expect(dueCards([{ dueAt: s.dueAt }], NOW)).toHaveLength(1);
  });
});

describe('schedule', () => {
  it('Again sends the card back to learning in 10 minutes', () => {
    const r = schedule({ intervalDays: 30, ease: 2.5, repetitions: 5, lapses: 0 }, 'again', NOW);
    expect(r.dueAt).toBe(NOW + AGAIN_DELAY_MS);
    expect(r.repetitions).toBe(0);
    expect(r.lapses).toBe(1);
    expect(r.ease).toBeCloseTo(2.3);
  });

  it('Again on a brand-new card is not a lapse', () => {
    const r = schedule(fresh(), 'again', NOW);
    expect(r.lapses).toBe(0);
    expect(r.dueAt).toBe(NOW + AGAIN_DELAY_MS);
  });

  it('Good follows 1d → 6d → interval × ease', () => {
    const first = schedule(fresh(), 'good', NOW);
    expect(first.intervalDays).toBe(1);
    expect(first.dueAt).toBe(NOW + DAY_MS);
    const second = schedule(first, 'good', NOW);
    expect(second.intervalDays).toBe(6);
    const third = schedule(second, 'good', NOW);
    expect(third.intervalDays).toBe(15); // 6 × 2.5
    expect(third.repetitions).toBe(3);
  });

  it('Hard grows slowly and lowers ease, floored at 1.3', () => {
    const r = schedule({ intervalDays: 10, ease: 1.35, repetitions: 3, lapses: 0 }, 'hard', NOW);
    expect(r.intervalDays).toBe(12);
    expect(r.ease).toBe(1.3);
  });

  it('Easy jumps further and raises ease', () => {
    const r = schedule(fresh(), 'easy', NOW);
    expect(r.intervalDays).toBe(4);
    expect(r.ease).toBeCloseTo(2.65);
    const later = schedule({ intervalDays: 10, ease: 2.5, repetitions: 3, lapses: 0 }, 'easy', NOW);
    expect(later.intervalDays).toBeGreaterThan(25);
  });

  it('intervals always increase across successful reviews', () => {
    let card = fresh();
    let last = 0;
    for (let i = 0; i < 6; i++) {
      const r = schedule(card, 'good', NOW);
      expect(r.intervalDays).toBeGreaterThan(last);
      last = r.intervalDays;
      card = r;
    }
  });
});

describe('intervalLabel', () => {
  it('labels minutes, days and months', () => {
    expect(intervalLabel(fresh(), 'again', NOW)).toBe('10m');
    expect(intervalLabel(fresh(), 'good', NOW)).toBe('1d');
    expect(
      intervalLabel({ intervalDays: 20, ease: 2.5, repetitions: 4, lapses: 0 }, 'good', NOW),
    ).toBe('2mo');
  });
});

describe('dueCards', () => {
  it('returns only due cards, most overdue first', () => {
    const cards = [{ dueAt: NOW + DAY_MS }, { dueAt: NOW - 1000 }, { dueAt: NOW - 5000 }, { dueAt: NOW }];
    expect(dueCards(cards, NOW).map((c) => c.dueAt)).toEqual([NOW - 5000, NOW - 1000, NOW]);
  });
});
