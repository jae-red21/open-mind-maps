export interface MapDoc {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface NodeDoc {
  id: string;
  mapId: string;
  label: string;
  x: number;
  y: number;
  color: string;
  group?: string;
  createdAt: number;
}

export interface EdgeDoc {
  id: string;
  mapId: string;
  from: string;
  to: string;
  label?: string;
}

export interface NoteDoc {
  id: string;
  title: string;
  body: string;
  tags: string[];
  mapId?: string;
  nodeId?: string;
  createdAt: number;
  updatedAt: number;
}

export type CardType = 'qa' | 'cloze';
export type Grade = 'again' | 'hard' | 'good' | 'easy';

export interface CardDoc {
  id: string;
  type: CardType;
  /** For qa cards: the question. For cloze cards: the raw text with {{c1::...}} deletions. */
  front: string;
  /** For qa cards: the answer. For cloze cards: extra explanation shown after reveal (may be empty). */
  back: string;
  tags: string[];
  mapId?: string;
  nodeId?: string;
  noteId?: string;
  /** Epoch ms when the card next becomes due. New cards are due immediately (createdAt). */
  dueAt: number;
  /** Current interval in days (0 = learning step, minutes away). */
  intervalDays: number;
  ease: number;
  repetitions: number;
  lapses: number;
  createdAt: number;
  lastReviewedAt?: number;
}

export interface ReviewDoc {
  id: string;
  cardId: string;
  grade: Grade;
  reviewedAt: number;
  intervalAfterDays: number;
}

export interface StrokeDoc {
  id: string;
  mapId: string;
  points: { x: number; y: number }[];
  color: string;
  width: number;
}

export interface FocusSessionDoc {
  id: string;
  startedAt: number;
  endedAt: number;
  minutes: number;
  completed: boolean;
}

export interface AppData {
  maps: MapDoc[];
  nodes: NodeDoc[];
  edges: EdgeDoc[];
  notes: NoteDoc[];
  cards: CardDoc[];
  reviews: ReviewDoc[];
  strokes: StrokeDoc[];
  focusSessions: FocusSessionDoc[];
}

export const emptyData = (): AppData => ({
  maps: [],
  nodes: [],
  edges: [],
  notes: [],
  cards: [],
  reviews: [],
  strokes: [],
  focusSessions: [],
});

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const NODE_COLORS = [
  '#0f766e', // teal
  '#7c3aed', // violet
  '#db2777', // pink
  '#d97706', // amber
  '#2563eb', // blue
  '#16a34a', // green
  '#dc2626', // red
  '#475569', // slate
];
