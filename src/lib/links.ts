import type { NoteDoc } from '../types';

const LINK_RE = /\[\[([^\]]+)\]\]/g;

/** Titles of notes linked from a note body via [[Title]]. */
export function linkedTitles(body: string): string[] {
  const titles: string[] = [];
  LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LINK_RE.exec(body)) !== null) {
    const title = m[1].trim();
    if (title && !titles.some((t) => t.toLowerCase() === title.toLowerCase())) titles.push(title);
  }
  return titles;
}

export function findNoteByTitle(notes: NoteDoc[], title: string): NoteDoc | undefined {
  const needle = title.trim().toLowerCase();
  return notes.find((n) => n.title.trim().toLowerCase() === needle);
}

/** Notes that link to the given note (backlinks). */
export function backlinks(notes: NoteDoc[], target: NoteDoc): NoteDoc[] {
  return notes.filter(
    (n) =>
      n.id !== target.id &&
      linkedTitles(n.body).some((t) => t.toLowerCase() === target.title.trim().toLowerCase()),
  );
}

export type BodySegment = { kind: 'text'; text: string } | { kind: 'link'; title: string };

export function bodySegments(body: string): BodySegment[] {
  const segments: BodySegment[] = [];
  LINK_RE.lastIndex = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = LINK_RE.exec(body)) !== null) {
    if (m.index > last) segments.push({ kind: 'text', text: body.slice(last, m.index) });
    segments.push({ kind: 'link', title: m[1].trim() });
    last = m.index + m[0].length;
  }
  if (last < body.length) segments.push({ kind: 'text', text: body.slice(last) });
  return segments;
}
