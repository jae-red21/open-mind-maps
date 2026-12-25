import type { CardDoc, Grade } from '../types';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const AGAIN_DELAY_MS = 10 * 60 * 1000; // relearn step: 10 minutes
export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;

/** Scheduling fields of a brand-new card: due immediately, always. */
export function newCardSchedule(now: number) {
  return {
    dueAt: now,
    intervalDays: 0,
    ease: INITIAL_EASE,
    repetitions: 0,
    lapses: 0,
    createdAt: now,
  };
}

export interface ScheduleResult {
  dueAt: number;
  intervalDays: number;
  ease: number;
  repetitions: number;
  lapses: number;
  lastReviewedAt: number;
}

/**
 * SM-2 style scheduler (the algorithm family Anki is based on),
 * with Anki-like learning steps:
 *  - Again: back to learning, due again in 10 minutes, ease drops.
 *  - Hard:  short interval growth, ease drops a little.
 *  - Good:  1d → 6d → interval × ease.
 *  - Easy:  longer jump, ease rises.
 */
export function schedule(
  card: Pick<CardDoc, 'intervalDays' | 'ease' | 'repetitions' | 'lapses'>,
  grade: Grade,
  now: number,
): ScheduleResult {
  const { intervalDays, repetitions, lapses } = card;
  let ease = card.ease;
  let nextInterval: number;
  let nextReps: number;
  let nextLapses = lapses;

  switch (grade) {
    case 'again':
      ease = Math.max(MIN_EASE, ease - 0.2);
      nextInterval = 0;
      nextReps = 0;
      if (repetitions > 0) nextLapses = lapses + 1;
      return {
        dueAt: now + AGAIN_DELAY_MS,
        intervalDays: nextInterval,
        ease,
        repetitions: nextReps,
        lapses: nextLapses,
        lastReviewedAt: now,
      };
    case 'hard':
      ease = Math.max(MIN_EASE, ease - 0.15);
      nextInterval = repetitions === 0 ? 1 : Math.max(1, Math.round(intervalDays * 1.2));
      nextReps = repetitions + 1;
      break;
    case 'good':
      if (repetitions === 0) nextInterval = 1;
      else if (repetitions === 1) nextInterval = 6;
      else nextInterval = Math.max(1, Math.round(intervalDays * ease));
      nextReps = repetitions + 1;
      break;
    case 'easy':
      ease = ease + 0.15;
      if (repetitions === 0) nextInterval = 4;
      else nextInterval = Math.max(2, Math.round(Math.max(intervalDays, 1) * ease * 1.3));
      nextReps = repetitions + 1;
      break;
  }

  return {
    dueAt: now + nextInterval * DAY_MS,
    intervalDays: nextInterval,
    ease,
    repetitions: nextReps,
    lapses: nextLapses,
    lastReviewedAt: now,
  };
}

/** Human label for the interval a grade would produce, e.g. "10m", "1d", "3mo". */
export function intervalLabel(
  card: Pick<CardDoc, 'intervalDays' | 'ease' | 'repetitions' | 'lapses'>,
  grade: Grade,
  now: number,
): string {
  const { dueAt } = schedule(card, grade, now);
  const diff = dueAt - now;
  if (diff < DAY_MS) return `${Math.max(1, Math.round(diff / 60000))}m`;
  const days = Math.round(diff / DAY_MS);
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1).replace(/\.0$/, '')}y`;
}

export const isDue = (card: Pick<CardDoc, 'dueAt'>, now: number): boolean => card.dueAt <= now;

/** Due cards, most overdue first. */
export function dueCards<T extends Pick<CardDoc, 'dueAt'>>(cards: T[], now: number): T[] {
  return cards.filter((c) => isDue(c, now)).sort((a, b) => a.dueAt - b.dueAt);
}
