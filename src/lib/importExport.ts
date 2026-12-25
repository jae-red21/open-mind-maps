import type { AppData, CardDoc } from '../types';
import { emptyData, uid } from '../types';
import { hasCloze } from './cloze';
import { newCardSchedule } from './srs';

export const BACKUP_APP_ID = 'open-mind-maps';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  app: string;
  version: number;
  exportedAt: string;
  data: AppData;
}

export function makeBackup(data: AppData, now = new Date()): BackupFile {
  return { app: BACKUP_APP_ID, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asString = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const asNumber = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const asTags = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : [];

/**
 * Validate + normalize an unknown parsed JSON value into AppData.
 * Throws a friendly Error on anything that isn't a recognizable backup.
 * Individual malformed rows are dropped rather than crashing the import.
 */
export function parseBackup(raw: unknown): AppData {
  if (!isRecord(raw)) throw new Error('That file is not a backup (expected a JSON object).');
  // Accept both the wrapped backup format and a bare data object.
  const dataRaw = isRecord(raw.data) ? raw.data : raw;
  const knownKeys = ['maps', 'nodes', 'edges', 'notes', 'cards'];
  if (!knownKeys.some((k) => Array.isArray(dataRaw[k]))) {
    throw new Error('That file does not look like an Open Mind Maps backup — no maps, notes or cards found.');
  }

  const data = emptyData();
  const now = Date.now();

  for (const r of asArray(dataRaw.maps)) {
    if (!isRecord(r) || !asString(r.id)) continue;
    data.maps.push({
      id: asString(r.id),
      title: asString(r.title, 'Untitled map'),
      createdAt: asNumber(r.createdAt, now),
      updatedAt: asNumber(r.updatedAt, now),
    });
  }
  for (const r of asArray(dataRaw.nodes)) {
    if (!isRecord(r) || !asString(r.id) || !asString(r.mapId)) continue;
    data.nodes.push({
      id: asString(r.id),
      mapId: asString(r.mapId),
      label: asString(r.label),
      x: asNumber(r.x),
      y: asNumber(r.y),
      color: asString(r.color, '#0f766e'),
      group: asString(r.group) || undefined,
      createdAt: asNumber(r.createdAt, now),
    });
  }
  for (const r of asArray(dataRaw.edges)) {
    if (!isRecord(r) || !asString(r.id) || !asString(r.from) || !asString(r.to)) continue;
    data.edges.push({
      id: asString(r.id),
      mapId: asString(r.mapId),
      from: asString(r.from),
      to: asString(r.to),
      label: asString(r.label) || undefined,
    });
  }
  for (const r of asArray(dataRaw.notes)) {
    if (!isRecord(r) || !asString(r.id)) continue;
    data.notes.push({
      id: asString(r.id),
      title: asString(r.title, 'Untitled note'),
      body: asString(r.body),
      tags: asTags(r.tags),
      mapId: asString(r.mapId) || undefined,
      nodeId: asString(r.nodeId) || undefined,
      createdAt: asNumber(r.createdAt, now),
      updatedAt: asNumber(r.updatedAt, now),
    });
  }
  for (const r of asArray(dataRaw.cards)) {
    if (!isRecord(r) || !asString(r.id) || !asString(r.front)) continue;
    const front = asString(r.front);
    data.cards.push({
      id: asString(r.id),
      type: r.type === 'cloze' || hasCloze(front) ? 'cloze' : 'qa',
      front,
      back: asString(r.back),
      tags: asTags(r.tags),
      mapId: asString(r.mapId) || undefined,
      nodeId: asString(r.nodeId) || undefined,
      noteId: asString(r.noteId) || undefined,
      dueAt: asNumber(r.dueAt, now),
      intervalDays: asNumber(r.intervalDays),
      ease: Math.max(1.3, asNumber(r.ease, 2.5)),
      repetitions: asNumber(r.repetitions),
      lapses: asNumber(r.lapses),
      createdAt: asNumber(r.createdAt, now),
      lastReviewedAt: typeof r.lastReviewedAt === 'number' ? r.lastReviewedAt : undefined,
    });
  }
  for (const r of asArray(dataRaw.reviews)) {
    if (!isRecord(r) || !asString(r.id) || !asString(r.cardId)) continue;
    const grade = (['again', 'hard', 'good', 'easy'] as const).includes(
      asString(r.grade) as 'again',
    )
      ? (asString(r.grade) as 'again' | 'hard' | 'good' | 'easy')
      : 'good';
    data.reviews.push({
      id: asString(r.id),
      cardId: asString(r.cardId),
      grade,
      reviewedAt: asNumber(r.reviewedAt, now),
      intervalAfterDays: asNumber(r.intervalAfterDays),
    });
  }
  for (const r of asArray(dataRaw.strokes)) {
    if (!isRecord(r) || !asString(r.id) || !Array.isArray(r.points)) continue;
    const points = r.points
      .filter(isRecord)
      .map((p) => ({ x: asNumber(p.x), y: asNumber(p.y) }));
    if (points.length < 2) continue;
    data.strokes.push({
      id: asString(r.id),
      mapId: asString(r.mapId),
      points,
      color: asString(r.color, '#475569'),
      width: asNumber(r.width, 3),
    });
  }
  for (const r of asArray(dataRaw.focusSessions)) {
    if (!isRecord(r) || !asString(r.id)) continue;
    data.focusSessions.push({
      id: asString(r.id),
      startedAt: asNumber(r.startedAt, now),
      endedAt: asNumber(r.endedAt, now),
      minutes: asNumber(r.minutes),
      completed: r.completed === true,
    });
  }
  return data;
}

/**
 * Give every record a fresh id and rewrite all references, so an import
 * can merge into existing data without collisions. References to records
 * that aren't in the import are dropped (set to undefined / row removed
 * for edges and reviews).
 */
export function remapIds(data: AppData, makeId: () => string = uid): AppData {
  const mapIds = new Map(data.maps.map((m) => [m.id, makeId()]));
  const nodeIds = new Map(data.nodes.map((n) => [n.id, makeId()]));
  const noteIds = new Map(data.notes.map((n) => [n.id, makeId()]));
  const cardIds = new Map(data.cards.map((c) => [c.id, makeId()]));

  return {
    maps: data.maps.map((m) => ({ ...m, id: mapIds.get(m.id)! })),
    nodes: data.nodes
      .filter((n) => mapIds.has(n.mapId))
      .map((n) => ({ ...n, id: nodeIds.get(n.id)!, mapId: mapIds.get(n.mapId)! })),
    edges: data.edges
      .filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to))
      .map((e) => ({
        ...e,
        id: makeId(),
        mapId: mapIds.get(e.mapId) ?? '',
        from: nodeIds.get(e.from)!,
        to: nodeIds.get(e.to)!,
      })),
    notes: data.notes.map((n) => ({
      ...n,
      id: noteIds.get(n.id)!,
      mapId: n.mapId ? mapIds.get(n.mapId) : undefined,
      nodeId: n.nodeId ? nodeIds.get(n.nodeId) : undefined,
    })),
    cards: data.cards.map((c) => ({
      ...c,
      id: cardIds.get(c.id)!,
      mapId: c.mapId ? mapIds.get(c.mapId) : undefined,
      nodeId: c.nodeId ? nodeIds.get(c.nodeId) : undefined,
      noteId: c.noteId ? noteIds.get(c.noteId) : undefined,
    })),
    reviews: data.reviews
      .filter((r) => cardIds.has(r.cardId))
      .map((r) => ({ ...r, id: makeId(), cardId: cardIds.get(r.cardId)! })),
    strokes: data.strokes
      .filter((s) => mapIds.has(s.mapId))
      .map((s) => ({ ...s, id: makeId(), mapId: mapIds.get(s.mapId)! })),
    focusSessions: data.focusSessions.map((f) => ({ ...f, id: makeId() })),
  };
}

/* ---------------- TSV / CSV card import & export (Anki-compatible) ---------------- */

/** Parse one delimited line, honoring double-quoted fields (CSV style). */
function parseDelimitedLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"' && cur === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(cur);
      cur = '';
    } else cur += ch;
  }
  fields.push(cur);
  return fields.map((f) => f.trim());
}

export interface ImportedCardRow {
  front: string;
  back: string;
  tags: string[];
}

/**
 * Parse Anki-style TSV/CSV text: front <sep> back [<sep> tags].
 * Skips blank lines, Anki `#` directive lines, and a front/back header row.
 * Cloze syntax in the front column is preserved.
 */
export function parseCardRows(text: string): ImportedCardRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '' && !l.startsWith('#'));
  if (lines.length === 0) return [];
  const delimiter = lines.some((l) => l.includes('\t')) ? '\t' : ',';
  const rows: ImportedCardRow[] = [];
  for (const line of lines) {
    const fields = parseDelimitedLine(line, delimiter);
    if (fields.length < 1 || !fields[0]) continue;
    const [front, back = '', tagField = ''] = fields;
    if (
      rows.length === 0 &&
      /^(front|question)$/i.test(front) &&
      /^(back|answer)$/i.test(back)
    ) {
      continue; // header row
    }
    rows.push({
      front,
      back,
      tags: tagField ? tagField.split(/[\s,]+/).filter(Boolean) : [],
    });
  }
  return rows;
}

export function rowsToCards(rows: ImportedCardRow[], now: number): CardDoc[] {
  return rows.map((row) => ({
    id: uid(),
    type: hasCloze(row.front) ? ('cloze' as const) : ('qa' as const),
    front: row.front,
    back: row.back,
    tags: row.tags,
    ...newCardSchedule(now),
  }));
}

const escapeField = (value: string, delimiter: string): string => {
  const flat = value.replace(/\r?\n/g, '<br>');
  if (flat.includes(delimiter) || flat.includes('"')) {
    return `"${flat.replace(/"/g, '""')}"`;
  }
  return flat;
};

export function cardsToDelimited(cards: CardDoc[], delimiter: '\t' | ','): string {
  const header = ['front', 'back', 'tags'].join(delimiter);
  const lines = cards.map((c) =>
    [c.front, c.back, c.tags.join(' ')]
      .map((f) => escapeField(f, delimiter))
      .join(delimiter),
  );
  return [header, ...lines].join('\n');
}
