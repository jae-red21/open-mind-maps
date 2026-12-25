import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppData, CardDoc, Grade, MapDoc, NodeDoc, NoteDoc } from './types';
import { emptyData, uid } from './types';
import { addAll, db, loadAll, replaceAll } from './lib/db';
import { dueCards, intervalLabel, newCardSchedule, schedule, DAY_MS } from './lib/srs';
import { clozeParts, clozeRevealed, hasCloze } from './lib/cloze';
import {
  cardsToDelimited,
  makeBackup,
  parseBackup,
  parseCardRows,
  remapIds,
  rowsToCards,
} from './lib/importExport';
import { backlinks, bodySegments, findNoteByTitle } from './lib/links';
import { demoData } from './lib/demo';
import MapCanvas from './components/MapCanvas';

type View = 'dashboard' | 'maps' | 'notes' | 'review' | 'focus' | 'data';
type TableName = keyof AppData;

interface CardDraft {
  id?: string;
  front: string;
  back: string;
  tags: string;
  mapId?: string;
  nodeId?: string;
  noteId?: string;
}

function download(filename: string, content: string, type = 'application/json') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dueLabel(card: CardDoc, now: number): string {
  if (card.dueAt <= now) return 'due now';
  const diff = card.dueAt - now;
  if (diff < DAY_MS) return `in ${Math.max(1, Math.round(diff / 60000))}m`;
  const days = Math.round(diff / DAY_MS);
  return days === 1 ? 'tomorrow' : `in ${days}d`;
}

function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 48 48" aria-hidden="true" className="logo">
      <circle cx="24" cy="24" r="7" fill="#0f766e" />
      <circle cx="8" cy="10" r="5" fill="#7c3aed" />
      <circle cx="40" cy="10" r="5" fill="#db2777" />
      <circle cx="9" cy="39" r="5" fill="#d97706" />
      <circle cx="40" cy="38" r="5" fill="#2563eb" />
      <path d="M12 14 L19 20 M36 14 L29 20 M13 35 L19 28 M36 34 L29 28" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

export default function App() {
  const [data, setData] = useState<AppData>(emptyData());
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>('dashboard');
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof localStorage !== 'undefined' && localStorage.getItem('omm-theme') === 'dark'
      ? 'dark'
      : 'light',
  );
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [cardDraft, setCardDraft] = useState<CardDraft | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('omm-theme', theme);
  }, [theme]);

  useEffect(() => {
    loadAll()
      .then((d) => {
        setData(d);
        setSelectedMapId(d.maps[0]?.id ?? null);
        setSelectedNoteId(d.notes[0]?.id ?? null);
        setLoaded(true);
      })
      .catch((err) => {
        setLoadError(
          'Could not open local storage (IndexedDB). Private/incognito mode or browser settings may be blocking it. Your data has not been changed.',
        );
        console.error(err);
        setLoaded(true);
      });
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  /* ---------- persistence helpers (write-through to IndexedDB) ---------- */
  const put = useCallback(<T extends { id: string }>(table: TableName, record: T) => {
    setData((d) => {
      const rows = d[table] as unknown as T[];
      const idx = rows.findIndex((r) => r.id === record.id);
      const next = idx === -1 ? [...rows, record] : rows.map((r) => (r.id === record.id ? record : r));
      return { ...d, [table]: next };
    });
    void (db[table] as unknown as { put: (r: T) => Promise<unknown> }).put(record);
  }, []);

  const remove = useCallback((table: TableName, id: string) => {
    setData((d) => ({
      ...d,
      [table]: (d[table] as { id: string }[]).filter((r) => r.id !== id),
    }));
    void (db[table] as unknown as { delete: (id: string) => Promise<unknown> }).delete(id);
  }, []);

  const mergeData = useCallback(async (incoming: AppData) => {
    await addAll(incoming);
    // Imported/demo cards are due at creation time; refresh the clock so
    // they count as due immediately, not at the next 30s tick.
    setNow(Date.now());
    setData((d) => ({
      maps: [...d.maps, ...incoming.maps],
      nodes: [...d.nodes, ...incoming.nodes],
      edges: [...d.edges, ...incoming.edges],
      notes: [...d.notes, ...incoming.notes],
      cards: [...d.cards, ...incoming.cards],
      reviews: [...d.reviews, ...incoming.reviews],
      strokes: [...d.strokes, ...incoming.strokes],
      focusSessions: [...d.focusSessions, ...incoming.focusSessions],
    }));
  }, []);

  /* ---------- derived ---------- */
  const due = useMemo(() => dueCards(data.cards, now), [data.cards, now]);
  const selectedMap = data.maps.find((m) => m.id === selectedMapId) ?? data.maps[0];
  const selectedNote = data.notes.find((n) => n.id === selectedNoteId);

  const stats = useMemo(() => {
    const reviewedToday = data.reviews.filter(
      (r) => new Date(r.reviewedAt).toDateString() === new Date(now).toDateString(),
    ).length;
    const days = new Set(data.reviews.map((r) => new Date(r.reviewedAt).toDateString()));
    let streak = 0;
    const cursor = new Date(now);
    if (!days.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1);
    while (days.has(cursor.toDateString())) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    const mastered = data.cards.filter((c) => c.repetitions >= 3 && c.intervalDays >= 21).length;
    const difficult = [...data.cards]
      .filter((c) => c.lapses >= 2 || (c.repetitions > 0 && c.ease <= 1.6))
      .sort((a, b) => b.lapses - a.lapses)
      .slice(0, 5);
    const focusToday = data.focusSessions
      .filter((f) => new Date(f.startedAt).toDateString() === new Date(now).toDateString())
      .reduce((sum, f) => sum + f.minutes, 0);
    return { reviewedToday, streak, mastered, difficult, focusToday };
  }, [data, now]);

  /* ---------- maps / nodes ---------- */
  const createMap = useCallback(
    (title = 'Untitled map') => {
      const ts = Date.now();
      const map: MapDoc = { id: uid(), title, createdAt: ts, updatedAt: ts };
      const center: NodeDoc = {
        id: uid(),
        mapId: map.id,
        label: 'Central idea',
        x: 0,
        y: 0,
        color: '#0f766e',
        createdAt: ts,
      };
      put('maps', map);
      put('nodes', center);
      setSelectedMapId(map.id);
      setView('maps');
      return map;
    },
    [put],
  );

  const deleteMap = (map: MapDoc) => {
    if (!confirm(`Delete map “${map.title}”? Its nodes and sketch go too. Notes and cards are kept.`)) return;
    data.nodes.filter((n) => n.mapId === map.id).forEach((n) => remove('nodes', n.id));
    data.edges.filter((e) => e.mapId === map.id).forEach((e) => remove('edges', e.id));
    data.strokes.filter((s) => s.mapId === map.id).forEach((s) => remove('strokes', s.id));
    data.notes
      .filter((n) => n.mapId === map.id)
      .forEach((n) => put('notes', { ...n, mapId: undefined, nodeId: undefined }));
    data.cards
      .filter((c) => c.mapId === map.id)
      .forEach((c) => put('cards', { ...c, mapId: undefined, nodeId: undefined }));
    remove('maps', map.id);
    setSelectedMapId(data.maps.find((m) => m.id !== map.id)?.id ?? null);
    setToast('Map deleted.');
  };

  const deleteNode = (id: string) => {
    data.edges
      .filter((e) => e.from === id || e.to === id)
      .forEach((e) => remove('edges', e.id));
    data.notes.filter((n) => n.nodeId === id).forEach((n) => put('notes', { ...n, nodeId: undefined }));
    data.cards.filter((c) => c.nodeId === id).forEach((c) => put('cards', { ...c, nodeId: undefined }));
    remove('nodes', id);
  };

  const openNoteForNode = (node: NodeDoc) => {
    const existing = data.notes.find((n) => n.nodeId === node.id);
    if (existing) {
      setSelectedNoteId(existing.id);
    } else {
      const ts = Date.now();
      const note: NoteDoc = {
        id: uid(),
        title: node.label || 'Untitled note',
        body: '',
        tags: [],
        mapId: node.mapId,
        nodeId: node.id,
        createdAt: ts,
        updatedAt: ts,
      };
      put('notes', note);
      setSelectedNoteId(note.id);
    }
    setView('notes');
  };

  const loadDemo = async () => {
    const demo = demoData();
    await mergeData(demo);
    setSelectedMapId(demo.maps[0].id);
    setView('maps');
    setToast('Demo map added — its 3 cards are due in Review right now.');
  };

  /* ---------- cards ---------- */
  const saveCardDraft = () => {
    if (!cardDraft || !cardDraft.front.trim()) return;
    const ts = Date.now();
    const tags = cardDraft.tags.split(/[\s,]+/).filter(Boolean);
    if (cardDraft.id) {
      const existing = data.cards.find((c) => c.id === cardDraft.id);
      if (existing) {
        put('cards', {
          ...existing,
          front: cardDraft.front.trim(),
          back: cardDraft.back.trim(),
          tags,
          type: hasCloze(cardDraft.front) ? 'cloze' : 'qa',
        });
      }
      setToast('Card updated.');
    } else {
      const card: CardDoc = {
        id: uid(),
        type: hasCloze(cardDraft.front) ? 'cloze' : 'qa',
        front: cardDraft.front.trim(),
        back: cardDraft.back.trim(),
        tags,
        mapId: cardDraft.mapId,
        nodeId: cardDraft.nodeId,
        noteId: cardDraft.noteId,
        ...newCardSchedule(ts),
      };
      put('cards', card);
      setNow(Date.now());
      setToast('Card added — it is due now in Review.');
    }
    setCardDraft(null);
  };

  const gradeCard = (card: CardDoc, grade: Grade) => {
    const ts = Date.now();
    const result = schedule(card, grade, ts);
    put('cards', { ...card, ...result });
    put('reviews', {
      id: uid(),
      cardId: card.id,
      grade,
      reviewedAt: ts,
      intervalAfterDays: result.intervalDays,
    });
    setNow(ts);
  };

  /* ---------- search ---------- */
  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    const results: { kind: string; label: string; action: () => void }[] = [];
    data.maps
      .filter((m) => m.title.toLowerCase().includes(q))
      .slice(0, 4)
      .forEach((m) =>
        results.push({
          kind: 'Map',
          label: m.title,
          action: () => { setSelectedMapId(m.id); setView('maps'); },
        }),
      );
    data.nodes
      .filter((n) => n.label.toLowerCase().includes(q))
      .slice(0, 5)
      .forEach((n) =>
        results.push({
          kind: 'Node',
          label: n.label,
          action: () => { setSelectedMapId(n.mapId); setView('maps'); },
        }),
      );
    data.notes
      .filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.body.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .slice(0, 5)
      .forEach((n) =>
        results.push({
          kind: 'Note',
          label: n.title,
          action: () => { setSelectedNoteId(n.id); setView('notes'); },
        }),
      );
    data.cards
      .filter((c) => c.front.toLowerCase().includes(q) || c.back.toLowerCase().includes(q))
      .slice(0, 4)
      .forEach((c) =>
        results.push({
          kind: 'Card',
          label: c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '$1').slice(0, 70),
          action: () => setView('review'),
        }),
      );
    return results;
  }, [search, data]);

  const navItems: { id: View; label: string; icon: string; badge?: number }[] = [
    { id: 'dashboard', label: 'Home', icon: '⌂' },
    { id: 'maps', label: 'Maps', icon: '◉' },
    { id: 'notes', label: 'Notes', icon: '✎' },
    { id: 'review', label: 'Review', icon: '↻', badge: due.length },
    { id: 'focus', label: 'Focus', icon: '◷' },
    { id: 'data', label: 'Data', icon: '⇅' },
  ];

  if (!loaded) {
    return (
      <div className="splash">
        <Logo />
        <p>Opening your maps…</p>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="brand" onClick={() => setView('dashboard')} aria-label="Open Mind Maps home">
          <Logo />
          <span>Open Mind Maps</span>
        </button>
        <div className="search-box">
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search maps, notes, cards…  ( / )"
            aria-label="Search everything"
          />
          {search.trim().length >= 2 && (
            <ul className="search-results">
              {searchResults.length === 0 && <li className="muted">No matches.</li>}
              {searchResults.map((r, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => { r.action(); setSearch(''); }}
                  >
                    <span className="kind">{r.kind}</span> {r.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          className="due-pill"
          onClick={() => setView('review')}
          aria-label={`${due.length} cards due. Go to review.`}
        >
          {due.length} due
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
        >
          {theme === 'light' ? '☾' : '☀'}
        </button>
      </header>

      <nav className="main-nav" aria-label="Main">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={view === item.id ? 'nav-btn active' : 'nav-btn'}
            onClick={() => setView(item.id)}
            aria-current={view === item.id ? 'page' : undefined}
          >
            <span aria-hidden="true">{item.icon}</span> {item.label}
            {!!item.badge && <span className="badge">{item.badge}</span>}
          </button>
        ))}
      </nav>

      <main className="content">
        {loadError && <p className="alert" role="alert">{loadError}</p>}
        {view === 'dashboard' && (
          <Dashboard
            data={data}
            dueCount={due.length}
            stats={stats}
            now={now}
            onCreateMap={() => createMap()}
            onDemo={loadDemo}
            onOpenMap={(id) => { setSelectedMapId(id); setView('maps'); }}
            onReview={() => setView('review')}
            onFocus={() => setView('focus')}
            onNewNote={() => {
              const ts = Date.now();
              const note: NoteDoc = { id: uid(), title: 'Untitled note', body: '', tags: [], createdAt: ts, updatedAt: ts };
              put('notes', note);
              setSelectedNoteId(note.id);
              setView('notes');
            }}
            onNewCard={() => setCardDraft({ front: '', back: '', tags: '' })}
          />
        )}

        {view === 'maps' && (
          <section className="maps-view">
            <div className="maps-sidebar">
              <div className="row-between">
                <h2>Maps</h2>
                <button type="button" className="primary small" onClick={() => createMap()}>＋ New</button>
              </div>
              {data.maps.length === 0 && (
                <div className="empty-box">
                  <p>No maps yet.</p>
                  <button type="button" className="primary" onClick={() => createMap()}>Create your first map</button>
                  <button type="button" onClick={loadDemo}>or load the demo map</button>
                </div>
              )}
              <ul className="map-list">
                {[...data.maps]
                  .sort((a, b) => b.updatedAt - a.updatedAt)
                  .map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        className={selectedMap?.id === m.id ? 'map-item active' : 'map-item'}
                        onClick={() => setSelectedMapId(m.id)}
                      >
                        <strong>{m.title}</strong>
                        <span className="muted">
                          {data.nodes.filter((n) => n.mapId === m.id).length} nodes
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
            <div className="map-main">
              {selectedMap ? (
                <>
                  <div className="map-header">
                    <input
                      aria-label="Map title"
                      value={selectedMap.title}
                      onChange={(e) =>
                        put('maps', { ...selectedMap, title: e.target.value, updatedAt: Date.now() })
                      }
                    />
                    <button type="button" className="danger ghost" onClick={() => deleteMap(selectedMap)}>
                      Delete map
                    </button>
                  </div>
                  <MapCanvas
                    key={selectedMap.id}
                    nodes={data.nodes.filter((n) => n.mapId === selectedMap.id)}
                    edges={data.edges.filter((e) => e.mapId === selectedMap.id)}
                    strokes={data.strokes.filter((s) => s.mapId === selectedMap.id)}
                    onAddNode={(x, y) => {
                      const node: NodeDoc = {
                        id: uid(),
                        mapId: selectedMap.id,
                        label: 'New idea',
                        x,
                        y,
                        color: '#0f766e',
                        createdAt: Date.now(),
                      };
                      put('nodes', node);
                    }}
                    onUpdateNode={(node) => put('nodes', node)}
                    onDeleteNode={deleteNode}
                    onAddEdge={(from, to) => {
                      const exists = data.edges.some(
                        (e) => e.mapId === selectedMap.id && e.from === from && e.to === to,
                      );
                      if (!exists) {
                        put('edges', { id: uid(), mapId: selectedMap.id, from, to });
                      }
                    }}
                    onDeleteEdge={(id) => remove('edges', id)}
                    onAddStroke={(points) =>
                      put('strokes', {
                        id: uid(),
                        mapId: selectedMap.id,
                        points,
                        color: '#475569',
                        width: 3,
                      })
                    }
                    onClearStrokes={() =>
                      data.strokes
                        .filter((s) => s.mapId === selectedMap.id)
                        .forEach((s) => remove('strokes', s.id))
                    }
                    onOpenNote={openNoteForNode}
                    onMakeCard={(node) =>
                      setCardDraft({
                        front: node.label,
                        back: '',
                        tags: '',
                        mapId: node.mapId,
                        nodeId: node.id,
                      })
                    }
                  />
                </>
              ) : (
                <div className="empty-box big">
                  <h2>Your first map is one click away</h2>
                  <p>Maps are where ideas become visible: nodes, connections, color, groups.</p>
                  <button type="button" className="primary" onClick={() => createMap()}>Create a map</button>
                  <button type="button" onClick={loadDemo}>Load the demo map</button>
                </div>
              )}
            </div>
          </section>
        )}

        {view === 'notes' && (
          <NotesView
            data={data}
            selectedNote={selectedNote}
            onSelect={setSelectedNoteId}
            onPutNote={(note) => put('notes', note)}
            onDeleteNote={(note) => {
              if (!confirm(`Delete note “${note.title}”?`)) return;
              data.cards
                .filter((c) => c.noteId === note.id)
                .forEach((c) => put('cards', { ...c, noteId: undefined }));
              remove('notes', note.id);
              setSelectedNoteId(data.notes.find((n) => n.id !== note.id)?.id ?? null);
            }}
            onCreateNote={(title = 'Untitled note') => {
              const ts = Date.now();
              const note: NoteDoc = { id: uid(), title, body: '', tags: [], createdAt: ts, updatedAt: ts };
              put('notes', note);
              setSelectedNoteId(note.id);
              return note;
            }}
            onMakeCard={(note) =>
              setCardDraft({
                front: note.title,
                back: note.body.slice(0, 500),
                tags: note.tags.join(' '),
                mapId: note.mapId,
                nodeId: note.nodeId,
                noteId: note.id,
              })
            }
          />
        )}

        {view === 'review' && (
          <ReviewView
            data={data}
            now={now}
            onGrade={gradeCard}
            onNewCard={() => setCardDraft({ front: '', back: '', tags: '' })}
            onEditCard={(card) =>
              setCardDraft({ id: card.id, front: card.front, back: card.back, tags: card.tags.join(' ') })
            }
            onDeleteCard={(card) => {
              if (!confirm('Delete this card and its review history?')) return;
              data.reviews.filter((r) => r.cardId === card.id).forEach((r) => remove('reviews', r.id));
              remove('cards', card.id);
            }}
          />
        )}

        {view === 'focus' && (
          <FocusView
            data={data}
            now={now}
            onLogSession={(minutes, completed) =>
              put('focusSessions', {
                id: uid(),
                startedAt: Date.now() - minutes * 60000,
                endedAt: Date.now(),
                minutes,
                completed,
              })
            }
          />
        )}

        {view === 'data' && (
          <DataView
            data={data}
            onMerge={async (incoming) => {
              await mergeData(incoming);
            }}
            onReplace={async (incoming) => {
              await replaceAll(incoming);
              setData(incoming);
              setSelectedMapId(incoming.maps[0]?.id ?? null);
              setSelectedNoteId(incoming.notes[0]?.id ?? null);
            }}
            onToast={setToast}
          />
        )}
      </main>

      <footer className="footer">
        <span>Free forever · your data stays in this browser · back up from the Data tab</span>
        <span className="muted">Shortcuts: / search · Delete removes selected node · Esc cancels · +/− zoom</span>
      </footer>

      {cardDraft && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={cardDraft.id ? 'Edit flashcard' : 'New flashcard'}>
          <div className="modal">
            <h2>{cardDraft.id ? 'Edit flashcard' : 'New flashcard'}</h2>
            <label>
              Front — question, or cloze text like {'{{c1::answer}}'}
              <textarea
                autoFocus
                rows={3}
                value={cardDraft.front}
                onChange={(e) => setCardDraft({ ...cardDraft, front: e.target.value })}
                placeholder={'e.g. What does 谢谢 mean?\nor: 谢谢 means {{c1::thank you}}.'}
              />
            </label>
            {hasCloze(cardDraft.front) && (
              <p className="muted small">Cloze detected — the hidden part becomes the answer.</p>
            )}
            <label>
              Back — answer / explanation
              <textarea
                rows={3}
                value={cardDraft.back}
                onChange={(e) => setCardDraft({ ...cardDraft, back: e.target.value })}
                placeholder="Answer"
              />
            </label>
            <label>
              Tags (space separated)
              <input
                value={cardDraft.tags}
                onChange={(e) => setCardDraft({ ...cardDraft, tags: e.target.value })}
                placeholder="chinese hsk1"
              />
            </label>
            <div className="modal-actions">
              <button type="button" onClick={() => setCardDraft(null)}>Cancel</button>
              <button type="button" className="primary" onClick={saveCardDraft} disabled={!cardDraft.front.trim()}>
                {cardDraft.id ? 'Save card' : 'Add card (due now)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

/* ================= Dashboard ================= */

function Dashboard(props: {
  data: AppData;
  dueCount: number;
  stats: { reviewedToday: number; streak: number; mastered: number; difficult: CardDoc[]; focusToday: number };
  now: number;
  onCreateMap: () => void;
  onDemo: () => void;
  onOpenMap: (id: string) => void;
  onReview: () => void;
  onFocus: () => void;
  onNewNote: () => void;
  onNewCard: () => void;
}) {
  const { data, stats } = props;
  const isEmpty = data.maps.length === 0 && data.notes.length === 0 && data.cards.length === 0;
  return (
    <section className="dashboard">
      <div className="hero">
        <h1>Learn it visually.<br />Remember it for good.</h1>
        <p>
          Mind maps, linked notes and spaced-repetition flashcards in one free, private,
          offline-capable app. No account. No limits. Your data never leaves this browser.
        </p>
        <div className="hero-actions">
          {props.dueCount > 0 ? (
            <button type="button" className="primary big" onClick={props.onReview}>
              Review {props.dueCount} due card{props.dueCount === 1 ? '' : 's'}
            </button>
          ) : (
            <button type="button" className="primary big" onClick={props.onCreateMap}>
              Create a map
            </button>
          )}
          <button type="button" className="big" onClick={props.onFocus}>Start focus timer</button>
        </div>
      </div>

      <div className="guide" aria-label="How it works">
        <article>
          <span className="step">1 · Create</span>
          <h3>Map the big picture</h3>
          <p>Brain-dump a topic onto a map. Nodes, connections, colors and groups turn overwhelm into structure.</p>
        </article>
        <article>
          <span className="step">2 · Connect</span>
          <h3>Link your notes</h3>
          <p>Write atomic notes and connect them with [[double-bracket links]]. Backlinks show every path back.</p>
        </article>
        <article>
          <span className="step">3 · Consolidate</span>
          <h3>Review before you forget</h3>
          <p>Turn nodes and notes into flashcards. Spaced repetition brings each one back just in time.</p>
        </article>
      </div>

      {isEmpty ? (
        <div className="empty-box big">
          <h2>Start in ten seconds</h2>
          <p>Load a small demo (Chinese greetings) to see the whole loop, or begin with your own map.</p>
          <div className="row-gap">
            <button type="button" className="primary" onClick={props.onDemo}>Load demo map</button>
            <button type="button" onClick={props.onCreateMap}>Create my first map</button>
            <button type="button" onClick={props.onNewCard}>Just make a flashcard</button>
          </div>
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat"><strong>{props.dueCount}</strong><span>cards due</span></div>
            <div className="stat"><strong>{stats.reviewedToday}</strong><span>reviewed today</span></div>
            <div className="stat"><strong>{stats.streak}</strong><span>day streak</span></div>
            <div className="stat"><strong>{stats.mastered}</strong><span>mastered cards</span></div>
            <div className="stat"><strong>{data.maps.length}</strong><span>maps</span></div>
            <div className="stat"><strong>{data.notes.length}</strong><span>notes</span></div>
            <div className="stat"><strong>{data.cards.length}</strong><span>flashcards</span></div>
            <div className="stat"><strong>{stats.focusToday}m</strong><span>focused today</span></div>
          </div>

          <div className="dash-columns">
            <div className="card-panel">
              <div className="row-between">
                <h2>Your maps</h2>
                <button type="button" className="small" onClick={props.onCreateMap}>＋ New map</button>
              </div>
              {data.maps.length === 0 && <p className="muted">No maps yet.</p>}
              <ul className="plain-list">
                {[...data.maps]
                  .sort((a, b) => b.updatedAt - a.updatedAt)
                  .slice(0, 6)
                  .map((m) => (
                    <li key={m.id}>
                      <button type="button" className="list-link" onClick={() => props.onOpenMap(m.id)}>
                        {m.title}
                        <span className="muted"> · {data.nodes.filter((n) => n.mapId === m.id).length} nodes</span>
                      </button>
                    </li>
                  ))}
              </ul>
              <div className="row-gap">
                <button type="button" onClick={props.onNewNote}>＋ Note</button>
                <button type="button" onClick={props.onNewCard}>＋ Flashcard</button>
              </div>
            </div>
            <div className="card-panel">
              <h2>Needs attention</h2>
              {stats.difficult.length === 0 ? (
                <p className="muted">No difficult cards yet. Cards you keep forgetting will appear here.</p>
              ) : (
                <ul className="plain-list">
                  {stats.difficult.map((c) => (
                    <li key={c.id}>
                      {c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '…').slice(0, 80)}
                      <span className="muted"> · {c.lapses} lapses · {dueLabel(c, props.now)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {props.dueCount > 0 && (
                <button type="button" className="primary" onClick={props.onReview}>
                  Review now ({props.dueCount})
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/* ================= Notes ================= */

function NotesView(props: {
  data: AppData;
  selectedNote?: NoteDoc;
  onSelect: (id: string) => void;
  onPutNote: (note: NoteDoc) => void;
  onDeleteNote: (note: NoteDoc) => void;
  onCreateNote: (title?: string) => NoteDoc;
  onMakeCard: (note: NoteDoc) => void;
}) {
  const { data, selectedNote } = props;
  const [filter, setFilter] = useState('');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', body: '', tags: '' });
  const draftNoteId = useRef<string | null>(null);

  useEffect(() => {
    if (selectedNote && draftNoteId.current !== selectedNote.id) {
      draftNoteId.current = selectedNote.id;
      setDraft({
        title: selectedNote.title,
        body: selectedNote.body,
        tags: selectedNote.tags.join(' '),
      });
    }
    if (!selectedNote) draftNoteId.current = null;
  }, [selectedNote]);

  // Autosave (debounced) whenever the draft differs from the stored note.
  useEffect(() => {
    if (!selectedNote || draftNoteId.current !== selectedNote.id) return;
    const tags = draft.tags.split(/[\s,]+/).filter(Boolean);
    if (
      draft.title === selectedNote.title &&
      draft.body === selectedNote.body &&
      tags.join(' ') === selectedNote.tags.join(' ')
    ) {
      return;
    }
    const t = setTimeout(() => {
      props.onPutNote({
        ...selectedNote,
        title: draft.title || 'Untitled note',
        body: draft.body,
        tags,
        updatedAt: Date.now(),
      });
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, selectedNote?.id]);

  const allTags = useMemo(
    () => [...new Set(data.notes.flatMap((n) => n.tags))].sort(),
    [data.notes],
  );
  const visible = data.notes
    .filter((n) => !tagFilter || n.tags.includes(tagFilter))
    .filter(
      (n) =>
        !filter ||
        n.title.toLowerCase().includes(filter.toLowerCase()) ||
        n.body.toLowerCase().includes(filter.toLowerCase()),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const openLink = (title: string) => {
    const target = findNoteByTitle(data.notes, title);
    if (target) props.onSelect(target.id);
    else props.onCreateNote(title);
  };

  return (
    <section className="notes-view">
      <div className="notes-sidebar">
        <div className="row-between">
          <h2>Notes</h2>
          <button type="button" className="primary small" onClick={() => props.onCreateNote()}>＋ New</button>
        </div>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter notes…"
          aria-label="Filter notes"
        />
        {allTags.length > 0 && (
          <div className="tag-row">
            <button
              type="button"
              className={!tagFilter ? 'tag active' : 'tag'}
              onClick={() => setTagFilter(null)}
            >
              all
            </button>
            {allTags.map((t) => (
              <button
                key={t}
                type="button"
                className={tagFilter === t ? 'tag active' : 'tag'}
                onClick={() => setTagFilter(tagFilter === t ? null : t)}
              >
                #{t}
              </button>
            ))}
          </div>
        )}
        {visible.length === 0 && <p className="muted">No notes match. Create one — link ideas with [[Note title]].</p>}
        <ul className="map-list">
          {visible.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className={selectedNote?.id === n.id ? 'map-item active' : 'map-item'}
                onClick={() => props.onSelect(n.id)}
              >
                <strong>{n.title}</strong>
                <span className="muted">{n.body.slice(0, 60) || 'Empty note'}{n.tags.length ? ` · ${n.tags.map((t) => '#' + t).join(' ')}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="note-editor">
        {selectedNote ? (
          <>
            <input
              className="note-title"
              aria-label="Note title"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder="Note title"
            />
            <input
              aria-label="Tags, space separated"
              value={draft.tags}
              onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              placeholder="tags space separated"
              className="note-tags"
            />
            <textarea
              aria-label="Note body. Use double brackets to link notes."
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              placeholder={'Write your thinking here…\nLink another note like [[The four tones]] — clicking a link that does not exist yet creates it.\nAutosaves as you type.'}
              rows={12}
            />
            <div className="row-gap">
              <button type="button" onClick={() => props.onMakeCard({ ...selectedNote, title: draft.title, body: draft.body })}>
                ＋ Flashcard from note
              </button>
              <button type="button" className="danger ghost" onClick={() => props.onDeleteNote(selectedNote)}>
                Delete note
              </button>
              <span className="muted small">Autosaved · {new Date(selectedNote.updatedAt).toLocaleString()}</span>
            </div>

            <div className="note-preview">
              <h3>Preview & links</h3>
              {draft.body.trim() === '' ? (
                <p className="muted">Nothing yet.</p>
              ) : (
                <p className="preview-body">
                  {bodySegments(draft.body).map((seg, i) =>
                    seg.kind === 'text' ? (
                      <span key={i}>{seg.text}</span>
                    ) : (
                      <button
                        key={i}
                        type="button"
                        className={findNoteByTitle(data.notes, seg.title) ? 'wiki-link' : 'wiki-link missing'}
                        onClick={() => openLink(seg.title)}
                        title={findNoteByTitle(data.notes, seg.title) ? 'Open note' : 'Create this note'}
                      >
                        {seg.title}
                      </button>
                    ),
                  )}
                </p>
              )}
              <h3>Backlinks</h3>
              {backlinks(data.notes, selectedNote).length === 0 ? (
                <p className="muted">No other note links here yet. Mention [[{selectedNote.title}]] somewhere.</p>
              ) : (
                <ul className="plain-list">
                  {backlinks(data.notes, selectedNote).map((n) => (
                    <li key={n.id}>
                      <button type="button" className="list-link" onClick={() => props.onSelect(n.id)}>
                        ← {n.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <div className="empty-box big">
            <h2>Notes are where understanding deepens</h2>
            <p>One idea per note. Link them with [[double brackets]] and watch a second brain grow.</p>
            <button type="button" className="primary" onClick={() => props.onCreateNote()}>Create a note</button>
          </div>
        )}
      </div>
    </section>
  );
}

/* ================= Review ================= */

function CardFront({ card, revealed }: { card: CardDoc; revealed: boolean }) {
  if (card.type === 'cloze') {
    if (revealed) return <p className="card-text">{clozeRevealed(card.front)}</p>;
    return (
      <p className="card-text">
        {clozeParts(card.front).map((part, i) =>
          part.kind === 'text' ? (
            <span key={i}>{part.text}</span>
          ) : (
            <span key={i} className="cloze-blank">{part.text ? `[${part.text}]` : '[ … ]'}</span>
          ),
        )}
      </p>
    );
  }
  return <p className="card-text">{card.front}</p>;
}

function ReviewView(props: {
  data: AppData;
  now: number;
  onGrade: (card: CardDoc, grade: Grade) => void;
  onNewCard: () => void;
  onEditCard: (card: CardDoc) => void;
  onDeleteCard: (card: CardDoc) => void;
}) {
  const { data, now } = props;
  const [queue, setQueue] = useState<string[] | null>(null);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [doneCount, setDoneCount] = useState(0);

  const due = dueCards(data.cards, now);
  const currentId = queue ? queue[index] : undefined;
  const current = currentId ? data.cards.find((c) => c.id === currentId) : undefined;
  const sessionActive = queue !== null && index < queue.length && !!current;
  const sessionDone = queue !== null && index >= queue.length;

  const start = () => {
    setQueue(due.map((c) => c.id));
    setIndex(0);
    setRevealed(false);
    setDoneCount(0);
  };

  const grade = (g: Grade) => {
    if (!current || !queue) return;
    props.onGrade(current, g);
    setDoneCount((d) => d + 1);
    if (g === 'again') {
      // Relearn step: see it again later in this same session.
      setQueue([...queue, current.id]);
    }
    setIndex(index + 1);
    setRevealed(false);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      if (!sessionActive) return;
      if (e.key === ' ' && !revealed) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed) {
        const map: Record<string, Grade> = { '1': 'again', '2': 'hard', '3': 'good', '4': 'easy' };
        if (map[e.key]) grade(map[e.key]);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionActive, revealed, current?.id, index, queue]);

  return (
    <section className="review-view">
      <div className="row-between">
        <h2>Review</h2>
        <button type="button" className="primary small" onClick={props.onNewCard}>＋ New card</button>
      </div>

      {sessionActive && current ? (
        <div className="review-card">
          <p className="muted small">
            Card {Math.min(index + 1, queue.length)} of {queue.length}
            {current.tags.length > 0 && <> · {current.tags.map((t) => '#' + t).join(' ')}</>}
          </p>
          <div className="progress-track" aria-hidden="true">
            <div
              className="progress-fill"
              style={{ width: `${queue.length ? (index / queue.length) * 100 : 0}%` }}
            />
          </div>
          <CardFront card={current} revealed={revealed} />
          {revealed && current.back && <p className="card-back">{current.back}</p>}
          {!revealed ? (
            <button type="button" className="primary big" onClick={() => setRevealed(true)}>
              Show answer <span className="muted">(Space)</span>
            </button>
          ) : (
            <div className="grade-row" role="group" aria-label="Grade your recall">
              {(['again', 'hard', 'good', 'easy'] as Grade[]).map((g, i) => (
                <button key={g} type="button" className={`grade ${g}`} onClick={() => grade(g)}>
                  <strong>{g[0].toUpperCase() + g.slice(1)}</strong>
                  <span>{intervalLabel(current, g, now)} · {i + 1}</span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="ghost"
            onClick={() => { setQueue(null); setIndex(0); }}
          >
            End session
          </button>
        </div>
      ) : (
        <div className="empty-box big">
          {sessionDone ? (
            <>
              <h2>Session complete 🎉</h2>
              <p>You reviewed {doneCount} card{doneCount === 1 ? '' : 's'}. Future you says thanks.</p>
            </>
          ) : due.length > 0 ? (
            <>
              <h2>{due.length} card{due.length === 1 ? '' : 's'} due</h2>
              <p>Recall first, then reveal. Honest grading is what makes the schedule smart.</p>
              <button type="button" className="primary big" onClick={start}>Start review</button>
            </>
          ) : data.cards.length > 0 ? (
            <>
              <h2>All caught up ✓</h2>
              <p>Nothing due right now. The next card returns {dueLabel([...data.cards].sort((a, b) => a.dueAt - b.dueAt)[0], now)}.</p>
            </>
          ) : (
            <>
              <h2>No flashcards yet</h2>
              <p>Create one from a map node, a note, or right here. New cards are due immediately.</p>
              <button type="button" className="primary big" onClick={props.onNewCard}>Create a flashcard</button>
            </>
          )}
          {sessionDone && due.length > 0 && (
            <button type="button" className="primary" onClick={start}>Review {due.length} more due</button>
          )}
        </div>
      )}

      {data.cards.length > 0 && (
        <div className="card-panel">
          <h3>All cards ({data.cards.length})</h3>
          <ul className="card-list">
            {[...data.cards]
              .sort((a, b) => a.dueAt - b.dueAt)
              .slice(0, 100)
              .map((c) => (
                <li key={c.id}>
                  <div>
                    <strong>{c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '[$1]').slice(0, 90)}</strong>
                    <span className="muted small">
                      {' '}· {c.type} · {dueLabel(c, now)} · interval {c.intervalDays}d · ease {c.ease.toFixed(2)}
                      {c.tags.length > 0 && <> · {c.tags.map((t) => '#' + t).join(' ')}</>}
                    </span>
                  </div>
                  <div className="row-gap">
                    <button type="button" className="small" onClick={() => props.onEditCard(c)}>Edit</button>
                    <button type="button" className="small danger ghost" onClick={() => props.onDeleteCard(c)}>Delete</button>
                  </div>
                </li>
              ))}
          </ul>
          {data.cards.length > 100 && <p className="muted small">Showing the 100 soonest due.</p>}
        </div>
      )}
    </section>
  );
}

/* ================= Focus (pomodoro) ================= */

function FocusView(props: {
  data: AppData;
  now: number;
  onLogSession: (minutes: number, completed: boolean) => void;
}) {
  const [phase, setPhase] = useState<'focus' | 'break'>('focus');
  const [durationMin, setDurationMin] = useState(25);
  const [remaining, setRemaining] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const endAtRef = useRef<number | null>(null);
  const loggedRef = useRef(false);

  const setPreset = (min: number, nextPhase: 'focus' | 'break') => {
    setPhase(nextPhase);
    setDurationMin(min);
    setRemaining(min * 60);
    setRunning(false);
    endAtRef.current = null;
    loggedRef.current = false;
  };

  useEffect(() => {
    if (!running) return;
    if (!endAtRef.current) endAtRef.current = Date.now() + remaining * 1000;
    const t = setInterval(() => {
      const left = Math.max(0, Math.round(((endAtRef.current ?? Date.now()) - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        setRunning(false);
        endAtRef.current = null;
        if (phase === 'focus' && !loggedRef.current) {
          loggedRef.current = true;
          props.onLogSession(durationMin, true);
        }
        try {
          const ctx = new AudioContext();
          const osc = ctx.createOscillator();
          osc.frequency.value = 880;
          osc.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.4);
        } catch {
          /* sound is optional */
        }
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(phase === 'focus' ? 'Focus complete — take a break' : 'Break over — back to it');
        }
      }
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, phase, durationMin]);

  const toggle = () => {
    if (running) {
      endAtRef.current = null;
      setRunning(false);
    } else {
      if (remaining <= 0) setRemaining(durationMin * 60);
      loggedRef.current = false;
      endAtRef.current = Date.now() + (remaining <= 0 ? durationMin * 60 : remaining) * 1000;
      setRunning(true);
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Notification.requestPermission();
      }
    }
  };

  const reset = () => setPreset(durationMin, phase);
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const progress = durationMin * 60 === 0 ? 0 : 1 - remaining / (durationMin * 60);
  const todaySessions = props.data.focusSessions.filter(
    (f) => new Date(f.startedAt).toDateString() === new Date(props.now).toDateString(),
  );
  const todayMinutes = todaySessions.reduce((s, f) => s + f.minutes, 0);

  return (
    <section className="focus-view">
      <h2>Focus</h2>
      <p className="muted">One map, one note, one review queue at a time. {todayMinutes} focused minutes today.</p>
      <div className="focus-card">
        <p className="focus-phase">{phase === 'focus' ? 'Focus session' : 'Break'}</p>
        <p className="focus-clock" aria-live="off">{mm}:{ss}</p>
        <div className="progress-track" aria-hidden="true">
          <div className="progress-fill" style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
        <div className="row-gap center">
          <button type="button" className="primary big" onClick={toggle}>
            {running ? 'Pause' : remaining < durationMin * 60 && remaining > 0 ? 'Resume' : 'Start'}
          </button>
          <button type="button" className="big" onClick={reset}>Reset</button>
        </div>
        <div className="row-gap center" role="group" aria-label="Timer presets">
          {[15, 25, 50].map((min) => (
            <button
              key={min}
              type="button"
              className={phase === 'focus' && durationMin === min ? 'tag active' : 'tag'}
              onClick={() => setPreset(min, 'focus')}
            >
              {min}m focus
            </button>
          ))}
          {[5, 10].map((min) => (
            <button
              key={min}
              type="button"
              className={phase === 'break' && durationMin === min ? 'tag active' : 'tag'}
              onClick={() => setPreset(min, 'break')}
            >
              {min}m break
            </button>
          ))}
        </div>
        {remaining === 0 && (
          <button
            type="button"
            className="primary"
            onClick={() => (phase === 'focus' ? setPreset(5, 'break') : setPreset(25, 'focus'))}
          >
            {phase === 'focus' ? 'Start a 5-minute break' : 'Start next focus session'}
          </button>
        )}
      </div>
      {todaySessions.length > 0 && (
        <div className="card-panel">
          <h3>Today</h3>
          <ul className="plain-list">
            {todaySessions.map((f) => (
              <li key={f.id}>
                {new Date(f.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — {f.minutes} minutes {f.completed ? '✓' : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/* ================= Data (import / export) ================= */

function DataView(props: {
  data: AppData;
  onMerge: (data: AppData) => Promise<void>;
  onReplace: (data: AppData) => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const { data } = props;
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const backupInput = useRef<HTMLInputElement>(null);
  const cardsInput = useRef<HTMLInputElement>(null);

  const report = (msg: string) => {
    setError(null);
    setMessage(msg);
    props.onToast(msg);
  };
  const fail = (msg: string) => {
    setMessage(null);
    setError(msg);
  };

  const exportBackup = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    download(`open-mind-maps-backup-${stamp}.json`, JSON.stringify(makeBackup(data), null, 2));
    report('Backup downloaded. Keep it somewhere safe — it contains everything.');
  };

  const importBackupFile = async (file: File, mode: 'merge' | 'replace') => {
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('That file is not valid JSON.');
      }
      const incoming = parseBackup(parsed);
      const summary = `${incoming.maps.length} maps, ${incoming.notes.length} notes, ${incoming.cards.length} cards`;
      if (mode === 'replace') {
        if (!confirm(`Replace ALL current data with this backup (${summary})? This cannot be undone.`)) return;
        await props.onReplace(incoming);
        report(`Restored backup: ${summary}.`);
      } else {
        await props.onMerge(remapIds(incoming));
        report(`Imported and merged: ${summary}. Nothing was overwritten.`);
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Import failed. Your existing data is untouched.');
    }
  };

  const importCardsText = async (text: string) => {
    const rows = parseCardRows(text);
    if (rows.length === 0) {
      fail('No cards found. Expected one card per line: front, then a tab or comma, then back.');
      return;
    }
    const incoming = emptyData();
    incoming.cards = rowsToCards(rows, Date.now());
    await props.onMerge(incoming);
    setPaste('');
    report(`Imported ${rows.length} card${rows.length === 1 ? '' : 's'} — all due now in Review.`);
  };

  return (
    <section className="data-view">
      <h2>Your data</h2>
      <p>
        Everything lives in this browser (IndexedDB) — no account, no server, nothing uploaded.
        That also means <strong>clearing this site's browser data deletes your maps</strong>, so
        export a backup now and then. Moving to another device? Export here, import there.
      </p>
      <div className="stat-grid small-grid">
        <div className="stat"><strong>{data.maps.length}</strong><span>maps</span></div>
        <div className="stat"><strong>{data.notes.length}</strong><span>notes</span></div>
        <div className="stat"><strong>{data.cards.length}</strong><span>cards</span></div>
        <div className="stat"><strong>{data.reviews.length}</strong><span>reviews</span></div>
      </div>

      {message && <p className="alert success" role="status">{message}</p>}
      {error && <p className="alert" role="alert">{error}</p>}

      <div className="card-panel">
        <h3>Full backup (JSON)</h3>
        <p className="muted">Maps, nodes, notes, cards, scheduling and history — everything.</p>
        <div className="row-gap">
          <button type="button" className="primary" onClick={exportBackup}>Download backup</button>
          <button type="button" onClick={() => backupInput.current?.click()}>Import backup (merge)</button>
          <button
            type="button"
            onClick={() => {
              const input = backupInput.current;
              if (input) {
                input.dataset.mode = 'replace';
                input.click();
              }
            }}
          >
            Restore backup (replace all)
          </button>
          <input
            ref={backupInput}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label="Choose a backup JSON file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              const mode = e.target.dataset.mode === 'replace' ? 'replace' : 'merge';
              e.target.dataset.mode = '';
              e.target.value = '';
              if (file) void importBackupFile(file, mode);
            }}
          />
        </div>
      </div>

      <div className="card-panel">
        <h3>Flashcards (Anki-compatible TSV / CSV)</h3>
        <p className="muted">
          One card per line: <code>front ⇥ back ⇥ tags</code>. Cloze syntax{' '}
          <code>{'{{c1::answer}}'}</code> is preserved. Imported cards are due immediately.
        </p>
        <div className="row-gap">
          <button
            type="button"
            onClick={() => download('open-mind-maps-cards.tsv', cardsToDelimited(data.cards, '\t'), 'text/tab-separated-values')}
            disabled={data.cards.length === 0}
          >
            Export cards (.tsv)
          </button>
          <button
            type="button"
            onClick={() => download('open-mind-maps-cards.csv', cardsToDelimited(data.cards, ','), 'text/csv')}
            disabled={data.cards.length === 0}
          >
            Export cards (.csv)
          </button>
          <button type="button" onClick={() => cardsInput.current?.click()}>Import cards from file</button>
          <input
            ref={cardsInput}
            type="file"
            accept=".tsv,.csv,.txt,text/tab-separated-values,text/csv,text/plain"
            hidden
            aria-label="Choose a TSV or CSV card file"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) await importCardsText(await file.text());
            }}
          />
        </div>
        <label>
          …or paste cards here
          <textarea
            rows={5}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'你好\tHello\thsk1\n谢谢\tThank you\thsk1'}
          />
        </label>
        <button type="button" className="primary" onClick={() => void importCardsText(paste)} disabled={!paste.trim()}>
          Import pasted cards
        </button>
      </div>

      <div className="card-panel danger-zone">
        <h3>Danger zone</h3>
        <p className="muted">Delete everything stored in this browser. Export a backup first.</p>
        <button
          type="button"
          className="danger"
          onClick={async () => {
            if (!confirm('Delete ALL maps, notes and cards in this browser? This cannot be undone.')) return;
            await props.onReplace(emptyData());
            report('All local data deleted.');
          }}
        >
          Delete all local data
        </button>
      </div>
    </section>
  );
}
