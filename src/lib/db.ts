import Dexie, { type Table } from 'dexie';
import type {
  AppData,
  CardDoc,
  EdgeDoc,
  FocusSessionDoc,
  MapDoc,
  NodeDoc,
  NoteDoc,
  ReviewDoc,
  StrokeDoc,
} from '../types';
import { emptyData } from '../types';

/**
 * Everything lives in the browser's IndexedDB. No server, no account.
 * The React app keeps an in-memory copy and writes through to here.
 */
class OpenMindMapsDB extends Dexie {
  maps!: Table<MapDoc, string>;
  nodes!: Table<NodeDoc, string>;
  edges!: Table<EdgeDoc, string>;
  notes!: Table<NoteDoc, string>;
  cards!: Table<CardDoc, string>;
  reviews!: Table<ReviewDoc, string>;
  strokes!: Table<StrokeDoc, string>;
  focusSessions!: Table<FocusSessionDoc, string>;

  constructor() {
    super('open-mind-maps');
    this.version(1).stores({
      maps: 'id, updatedAt',
      nodes: 'id, mapId',
      edges: 'id, mapId',
      notes: 'id, mapId, nodeId, updatedAt',
      cards: 'id, dueAt, mapId, noteId',
      reviews: 'id, cardId, reviewedAt',
      strokes: 'id, mapId',
      focusSessions: 'id, startedAt',
    });
  }
}

export const db = new OpenMindMapsDB();

export async function loadAll(): Promise<AppData> {
  const [maps, nodes, edges, notes, cards, reviews, strokes, focusSessions] =
    await Promise.all([
      db.maps.toArray(),
      db.nodes.toArray(),
      db.edges.toArray(),
      db.notes.toArray(),
      db.cards.toArray(),
      db.reviews.toArray(),
      db.strokes.toArray(),
      db.focusSessions.toArray(),
    ]);
  return { maps, nodes, edges, notes, cards, reviews, strokes, focusSessions };
}

export async function replaceAll(data: AppData): Promise<void> {
  await db.transaction(
    'rw',
    [db.maps, db.nodes, db.edges, db.notes, db.cards, db.reviews, db.strokes, db.focusSessions],
    async () => {
      await Promise.all([
        db.maps.clear(),
        db.nodes.clear(),
        db.edges.clear(),
        db.notes.clear(),
        db.cards.clear(),
        db.reviews.clear(),
        db.strokes.clear(),
        db.focusSessions.clear(),
      ]);
      await addAll(data);
    },
  );
}

export async function addAll(data: AppData): Promise<void> {
  await Promise.all([
    db.maps.bulkPut(data.maps),
    db.nodes.bulkPut(data.nodes),
    db.edges.bulkPut(data.edges),
    db.notes.bulkPut(data.notes),
    db.cards.bulkPut(data.cards),
    db.reviews.bulkPut(data.reviews),
    db.strokes.bulkPut(data.strokes),
    db.focusSessions.bulkPut(data.focusSessions),
  ]);
}

export { emptyData };
