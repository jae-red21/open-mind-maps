import { describe, expect, it } from 'vitest';
import type { AppData } from '../types';
import { emptyData } from '../types';
import {
  cardsToDelimited,
  makeBackup,
  parseBackup,
  parseCardRows,
  remapIds,
  rowsToCards,
} from './importExport';

const NOW = 1_700_000_000_000;

function sampleData(): AppData {
  const data = emptyData();
  data.maps.push({ id: 'm1', title: '中文 Chinese', createdAt: NOW, updatedAt: NOW });
  data.nodes.push(
    { id: 'n1', mapId: 'm1', label: '谢谢 xièxie', x: 0, y: 0, color: '#0f766e', createdAt: NOW },
    { id: 'n2', mapId: 'm1', label: 'ሰላም', x: 200, y: 40, color: '#7c3aed', group: 'Greetings', createdAt: NOW },
  );
  data.edges.push({ id: 'e1', mapId: 'm1', from: 'n1', to: 'n2' });
  data.notes.push({
    id: 'note1',
    title: 'Tones',
    body: 'See [[Greetings]]',
    tags: ['chinese'],
    mapId: 'm1',
    nodeId: 'n1',
    createdAt: NOW,
    updatedAt: NOW,
  });
  data.cards.push({
    id: 'c1',
    type: 'qa',
    front: '谢谢?',
    back: 'thank you',
    tags: ['hsk1'],
    mapId: 'm1',
    nodeId: 'n1',
    noteId: 'note1',
    dueAt: NOW,
    intervalDays: 0,
    ease: 2.5,
    repetitions: 0,
    lapses: 0,
    createdAt: NOW,
  });
  data.reviews.push({ id: 'r1', cardId: 'c1', grade: 'good', reviewedAt: NOW, intervalAfterDays: 1 });
  data.strokes.push({ id: 's1', mapId: 'm1', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], color: '#000', width: 3 });
  return data;
}

describe('backup round-trip', () => {
  it('export → JSON → parse preserves everything, Unicode included', () => {
    const original = sampleData();
    const json = JSON.stringify(makeBackup(original));
    const parsed = parseBackup(JSON.parse(json));
    expect(parsed).toEqual(original);
  });

  it('rejects garbage with a friendly error instead of crashing', () => {
    expect(() => parseBackup(null)).toThrow(/not a backup/);
    expect(() => parseBackup({ hello: 'world' })).toThrow(/does not look like/);
    expect(() => parseBackup('nope')).toThrow();
  });

  it('drops malformed rows but keeps good ones', () => {
    const parsed = parseBackup({
      data: {
        maps: [{ id: 'm1', title: 'Ok' }, { title: 'no id' }, 'junk'],
        cards: [{ id: 'c1', front: 'Q', back: 'A' }, { id: 'c2' }],
      },
    });
    expect(parsed.maps).toHaveLength(1);
    expect(parsed.cards).toHaveLength(1);
    expect(parsed.cards[0].ease).toBe(2.5);
  });
});

describe('remapIds', () => {
  it('rewrites ids and every reference consistently', () => {
    let counter = 0;
    const remapped = remapIds(sampleData(), () => `new-${counter++}`);
    const map = remapped.maps[0];
    expect(map.id).not.toBe('m1');
    expect(remapped.nodes.every((n) => n.mapId === map.id)).toBe(true);
    const nodeIds = new Set(remapped.nodes.map((n) => n.id));
    expect(nodeIds.has(remapped.edges[0].from)).toBe(true);
    expect(nodeIds.has(remapped.edges[0].to)).toBe(true);
    expect(remapped.notes[0].nodeId).toBe(remapped.nodes[0].id);
    expect(remapped.cards[0].noteId).toBe(remapped.notes[0].id);
    expect(remapped.reviews[0].cardId).toBe(remapped.cards[0].id);
    expect(remapped.strokes[0].mapId).toBe(map.id);
    // Content survives
    expect(remapped.nodes[0].label).toBe('谢谢 xièxie');
  });

  it('drops dangling references', () => {
    const data = sampleData();
    data.edges.push({ id: 'bad', mapId: 'm1', from: 'n1', to: 'missing' });
    data.cards[0].noteId = 'missing-note';
    const remapped = remapIds(data);
    expect(remapped.edges).toHaveLength(1);
    expect(remapped.cards[0].noteId).toBeUndefined();
  });
});

describe('TSV/CSV cards', () => {
  it('parses Anki TSV with directives, header and tags', () => {
    const text = '#separator:tab\nfront\tback\ttags\n你好\tHello\thsk1 greeting\n谢谢\tThank you\t';
    const rows = parseCardRows(text);
    expect(rows).toEqual([
      { front: '你好', back: 'Hello', tags: ['hsk1', 'greeting'] },
      { front: '谢谢', back: 'Thank you', tags: [] },
    ]);
  });

  it('parses quoted CSV containing commas', () => {
    const rows = parseCardRows('"What is 1,000 in Chinese?","一千 yìqiān",numbers');
    expect(rows[0].front).toBe('What is 1,000 in Chinese?');
    expect(rows[0].back).toBe('一千 yìqiān');
  });

  it('imported cards are due immediately and cloze is detected', () => {
    const cards = rowsToCards(
      parseCardRows('The capital is {{c1::Addis Ababa}}\t\tgeography\nQ\tA'),
      NOW,
    );
    expect(cards[0].type).toBe('cloze');
    expect(cards[1].type).toBe('qa');
    expect(cards.every((c) => c.dueAt === NOW)).toBe(true);
  });

  it('export → import round-trips', () => {
    const cards = rowsToCards(
      [
        { front: 'a, b', back: 'c "quoted"', tags: ['x', 'y'] },
        { front: '{{c1::你好}} means hello', back: '', tags: [] },
      ],
      NOW,
    );
    const csv = cardsToDelimited(cards, ',');
    const back = parseCardRows(csv);
    expect(back).toEqual([
      { front: 'a, b', back: 'c "quoted"', tags: ['x', 'y'] },
      { front: '{{c1::你好}} means hello', back: '', tags: [] },
    ]);
    const tsv = cardsToDelimited(cards, '\t');
    expect(parseCardRows(tsv)).toHaveLength(2);
  });

  it('empty input imports nothing, no crash', () => {
    expect(parseCardRows('')).toEqual([]);
    expect(parseCardRows('\n\n# only comments\n')).toEqual([]);
  });
});
