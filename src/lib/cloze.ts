/**
 * Cloze deletions, Anki syntax: {{c1::answer}} or {{c1::answer::hint}}.
 * All deletions are hidden together in this app (one card per text),
 * which keeps authoring simple.
 */
const CLOZE_RE = /\{\{c(\d+)::([\s\S]*?)\}\}/g;

export interface ClozePart {
  kind: 'text' | 'blank';
  /** Visible text (for blanks: the hint, or empty). */
  text: string;
  /** The hidden answer (blanks only). */
  answer?: string;
}

export function hasCloze(text: string): boolean {
  CLOZE_RE.lastIndex = 0;
  return CLOZE_RE.test(text);
}

export function clozeAnswers(text: string): string[] {
  const answers: string[] = [];
  CLOZE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CLOZE_RE.exec(text)) !== null) {
    answers.push(splitAnswerHint(m[2]).answer);
  }
  return answers;
}

function splitAnswerHint(inner: string): { answer: string; hint: string } {
  const idx = inner.indexOf('::');
  if (idx === -1) return { answer: inner.trim(), hint: '' };
  return { answer: inner.slice(0, idx).trim(), hint: inner.slice(idx + 2).trim() };
}

/** Split cloze text into renderable parts with answers hidden. */
export function clozeParts(text: string): ClozePart[] {
  const parts: ClozePart[] = [];
  CLOZE_RE.lastIndex = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = CLOZE_RE.exec(text)) !== null) {
    if (m.index > last) parts.push({ kind: 'text', text: text.slice(last, m.index) });
    const { answer, hint } = splitAnswerHint(m[2]);
    parts.push({ kind: 'blank', text: hint, answer });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  if (parts.length === 0) parts.push({ kind: 'text', text });
  return parts;
}

/** The full sentence with answers filled in (shown after reveal). */
export function clozeRevealed(text: string): string {
  CLOZE_RE.lastIndex = 0;
  return text.replace(CLOZE_RE, (_full, _n, inner: string) => splitAnswerHint(inner).answer);
}
