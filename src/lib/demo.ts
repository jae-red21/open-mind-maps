import type { AppData } from '../types';
import { emptyData, uid } from '../types';
import { newCardSchedule } from './srs';

/** A small starter map so first-time users can see the whole loop in one click. */
export function demoData(now = Date.now()): AppData {
  const data = emptyData();
  const mapId = uid();
  data.maps.push({ id: mapId, title: 'Demo: Learning Chinese 中文', createdAt: now, updatedAt: now });

  const center = uid();
  const tones = uid();
  const greetings = uid();
  const thanks = uid();
  const numbers = uid();
  data.nodes.push(
    { id: center, mapId, label: '中文 Chinese', x: 0, y: 0, color: '#0f766e', createdAt: now },
    { id: tones, mapId, label: 'Tones 声调', x: -260, y: -130, color: '#7c3aed', group: 'Pronunciation', createdAt: now },
    { id: greetings, mapId, label: '你好 nǐhǎo', x: 260, y: -130, color: '#db2777', group: 'Greetings', createdAt: now },
    { id: thanks, mapId, label: '谢谢 xièxie', x: 300, y: 110, color: '#d97706', group: 'Greetings', createdAt: now },
    { id: numbers, mapId, label: 'Numbers 数字', x: -280, y: 120, color: '#2563eb', createdAt: now },
  );
  data.edges.push(
    { id: uid(), mapId, from: center, to: tones },
    { id: uid(), mapId, from: center, to: greetings },
    { id: uid(), mapId, from: greetings, to: thanks },
    { id: uid(), mapId, from: center, to: numbers },
  );

  const tonesNote = uid();
  data.notes.push(
    {
      id: tonesNote,
      title: 'The four tones',
      body: '1st tone is high and flat (mā), 2nd rises (má), 3rd dips (mǎ), 4th falls (mà).\n\nTone changes meaning completely — practice with [[Greetings]] words out loud.',
      tags: ['chinese', 'pronunciation'],
      mapId,
      nodeId: tones,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: uid(),
      title: 'Greetings',
      body: '你好 nǐhǎo — hello\n谢谢 xièxie — thank you\n再见 zàijiàn — goodbye\n\nRelated: [[The four tones]]',
      tags: ['chinese'],
      mapId,
      nodeId: greetings,
      createdAt: now,
      updatedAt: now,
    },
  );

  data.cards.push(
    {
      id: uid(),
      type: 'qa',
      front: 'How do you say “thank you” in Chinese?',
      back: '谢谢 (xièxie)',
      tags: ['chinese', 'demo'],
      mapId,
      nodeId: thanks,
      ...newCardSchedule(now),
    },
    {
      id: uid(),
      type: 'cloze',
      front: '你好 (nǐhǎo) means {{c1::hello::a greeting}} in Chinese.',
      back: 'Literally “you good”.',
      tags: ['chinese', 'demo'],
      mapId,
      nodeId: greetings,
      ...newCardSchedule(now),
    },
    {
      id: uid(),
      type: 'qa',
      front: 'Which tone is high and flat?',
      back: 'The 1st tone (mā).',
      tags: ['chinese', 'demo'],
      mapId,
      nodeId: tones,
      noteId: tonesNote,
      ...newCardSchedule(now),
    },
  );
  return data;
}
