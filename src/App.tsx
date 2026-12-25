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
import {
  BackIcon, CheckIcon, DataIcon, DownloadIcon, FocusIcon, HomeIcon, MapIcon,
  MoonIcon, MoreIcon, NoteIcon, PlusIcon, ReviewIcon, SearchIcon, SunIcon,
  TrashIcon, XIcon,
} from './components/icons';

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
    <svg width="26" height="26" viewBox="0 0 48 48" aria-hidden="true" className="logo">
      <path d="M12 14 L19 20 M36 14 L29 20 M13 35 L19 28 M36 34 L29 28" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.35" />
      <circle cx="24" cy="24" r="7" fill="var(--accent)" />
      <circle cx="8" cy="10" r="4.5" fill="currentColor" opacity="0.45" />
      <circle cx="40" cy="10" r="4.5" fill="currentColor" opacity="0.45" />
      <circle cx="9" cy="39" r="4.5" fill="currentColor" opacity="0.45" />
      <circle cx="40" cy="38" r="4.5" fill="currentColor" opacity="0.45" />
    </svg>
  );
}

interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  action: () => void;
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
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [focusNode, setFocusNode] = useState<{ id: string; nonce: number } | null>(null);
  const [cardDraft, setCardDraft] = useState<CardDraft | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('omm-theme', theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#131613' : '#faf8f4');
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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === '?' && !typing) {
        e.preventDefault();
        setShortcutsOpen(true);
      } else if (e.key === 'Escape') {
        setMoreOpen(false);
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
    (db[table] as unknown as { put: (r: T) => Promise<unknown> })
      .put(record)
      .catch((err) => {
        console.error(err);
        setToast('Could not save to local storage — export a backup from Data.');
      });
  }, []);

  const remove = useCallback((table: TableName, id: string) => {
    setData((d) => ({
      ...d,
      [table]: (d[table] as { id: string }[]).filter((r) => r.id !== id),
    }));
    (db[table] as unknown as { delete: (id: string) => Promise<unknown> })
      .delete(id)
      .catch((err) => {
        console.error(err);
        setToast('Could not save to local storage — export a backup from Data.');
      });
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
  useEffect(() => {
    document.title = due.length > 0 ? `(${due.length}) Open Mind Maps` : 'Open Mind Maps';
  }, [due.length]);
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
    setConfirmRequest({
      title: `Delete “${map.title}”?`,
      body: 'Its nodes and sketch go too. Notes and cards are kept.',
      confirmLabel: 'Delete map',
      onConfirm: () => {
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
      },
    });
  };

  const deleteNode = (id: string) => {
    data.edges
      .filter((e) => e.from === id || e.to === id)
      .forEach((e) => remove('edges', e.id));
    data.notes.filter((n) => n.nodeId === id).forEach((n) => put('notes', { ...n, nodeId: undefined }));
    data.cards.filter((c) => c.nodeId === id).forEach((c) => put('cards', { ...c, nodeId: undefined }));
    remove('nodes', id);
  };

  // Keep "recent maps" honest without writing the map row on every keystroke.
  const touchMap = useCallback(
    (mapId: string) => {
      const map = data.maps.find((m) => m.id === mapId);
      if (map && Date.now() - map.updatedAt > 5000) {
        put('maps', { ...map, updatedAt: Date.now() });
      }
    },
    [data.maps, put],
  );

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

  /* ---------- helpers for palette / dashboard ---------- */
  const createNote = useCallback(
    (title = 'Untitled note') => {
      const ts = Date.now();
      const note: NoteDoc = { id: uid(), title, body: '', tags: [], createdAt: ts, updatedAt: ts };
      put('notes', note);
      setSelectedNoteId(note.id);
      setView('notes');
      return note;
    },
    [put],
  );

  const exportBackup = useCallback(() => {
    const stamp = new Date().toISOString().slice(0, 10);
    download(`open-mind-maps-backup-${stamp}.json`, JSON.stringify(makeBackup(data), null, 2));
    setToast('Backup downloaded.');
  }, [data]);

  const getPaletteItems = useCallback(
    (query: string): PaletteItem[] => {
      const q = query.trim().toLowerCase();
      const match = (label: string, keywords = '') =>
        !q || label.toLowerCase().includes(q) || keywords.toLowerCase().includes(q);
      const items: PaletteItem[] = [];
      const actions: PaletteItem[] = [
        { id: 'a-map', group: 'Create', label: 'New map', hint: 'mind map', action: () => createMap() },
        { id: 'a-note', group: 'Create', label: 'New note', action: () => createNote() },
        { id: 'a-card', group: 'Create', label: 'New flashcard', hint: 'due immediately', action: () => setCardDraft({ front: '', back: '', tags: '' }) },
        {
          id: 'a-review', group: 'Go', label: 'Review due cards',
          hint: due.length ? `${due.length} due` : 'all caught up',
          action: () => setView('review'),
        },
        { id: 'a-focus', group: 'Go', label: 'Focus timer', hint: 'pomodoro', action: () => setView('focus') },
        { id: 'a-data', group: 'Go', label: 'Data & backups', hint: 'import export settings', action: () => setView('data') },
        {
          id: 'a-theme', group: 'App', label: `Switch to ${theme === 'light' ? 'dark' : 'light'} theme`,
          action: () => setTheme(theme === 'light' ? 'dark' : 'light'),
        },
        { id: 'a-export', group: 'App', label: 'Export backup', hint: 'JSON download', action: exportBackup },
        { id: 'a-demo', group: 'App', label: 'Load demo map', action: () => void loadDemo() },
        { id: 'a-keys', group: 'App', label: 'Keyboard shortcuts', hint: '?', action: () => setShortcutsOpen(true) },
      ];
      items.push(...actions.filter((a) => match(a.label, a.hint)));
      if (!q) {
        [...data.maps]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 4)
          .forEach((m) =>
            items.push({
              id: `m-${m.id}`, group: 'Recent maps', label: m.title,
              action: () => { setSelectedMapId(m.id); setView('maps'); },
            }),
          );
        [...data.notes]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 4)
          .forEach((n) =>
            items.push({
              id: `n-${n.id}`, group: 'Recent notes', label: n.title,
              action: () => { setSelectedNoteId(n.id); setView('notes'); },
            }),
          );
        return items;
      }
      data.maps
        .filter((m) => m.title.toLowerCase().includes(q))
        .slice(0, 4)
        .forEach((m) =>
          items.push({
            id: `m-${m.id}`, group: 'Maps', label: m.title,
            action: () => { setSelectedMapId(m.id); setView('maps'); },
          }),
        );
      data.nodes
        .filter((n) => n.label.toLowerCase().includes(q))
        .slice(0, 5)
        .forEach((n) =>
          items.push({
            id: `node-${n.id}`, group: 'Nodes', label: n.label,
            hint: data.maps.find((m) => m.id === n.mapId)?.title,
            action: () => {
              setSelectedMapId(n.mapId);
              setFocusNode({ id: n.id, nonce: Date.now() });
              setView('maps');
            },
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
          items.push({
            id: `n-${n.id}`, group: 'Notes', label: n.title,
            hint: n.tags.map((t) => '#' + t).join(' ') || undefined,
            action: () => { setSelectedNoteId(n.id); setView('notes'); },
          }),
        );
      data.cards
        .filter((c) => c.front.toLowerCase().includes(q) || c.back.toLowerCase().includes(q))
        .slice(0, 4)
        .forEach((c) =>
          items.push({
            id: `c-${c.id}`, group: 'Cards',
            label: c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '$1').slice(0, 70),
            action: () => setView('review'),
          }),
        );
      return items;
    },
    [data, due.length, theme, createMap, createNote, exportBackup],
  );

  const navItems: { id: View; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'dashboard', label: 'Home', icon: <HomeIcon /> },
    { id: 'maps', label: 'Maps', icon: <MapIcon /> },
    { id: 'notes', label: 'Notes', icon: <NoteIcon /> },
    { id: 'review', label: 'Review', icon: <ReviewIcon />, badge: due.length },
    { id: 'focus', label: 'Focus', icon: <FocusIcon /> },
    { id: 'data', label: 'Data', icon: <DataIcon /> },
  ];
  const goView = (v: View) => {
    setView(v);
    setMoreOpen(false);
  };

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
      {/* Desktop: slim rail. Mobile: top bar + bottom nav (CSS switches). */}
      <aside className="rail">
        <button type="button" className="brand" onClick={() => goView('dashboard')} aria-label="Open Mind Maps home">
          <Logo />
          <span>Open Mind Maps</span>
        </button>
        <button type="button" className="search-trigger" onClick={() => setPaletteOpen(true)}>
          <SearchIcon size={16} />
          <span>Search or jump to…</span>
          <kbd>⌘K</kbd>
        </button>
        <nav className="rail-nav" aria-label="Main">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={view === item.id ? 'nav-btn active' : 'nav-btn'}
              onClick={() => goView(item.id)}
              aria-current={view === item.id ? 'page' : undefined}
            >
              {item.icon}
              <span>{item.label}</span>
              {!!item.badge && <span className="badge">{item.badge}</span>}
            </button>
          ))}
        </nav>
        <div className="rail-foot">
          <button type="button" className="rail-foot-btn" onClick={() => setShortcutsOpen(true)}>
            <span className="kbd-key">?</span> Shortcuts
          </button>
          <button
            type="button"
            className="rail-foot-btn"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
          >
            {theme === 'light' ? <MoonIcon size={16} /> : <SunIcon size={16} />}
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>
      </aside>

      <header className="mobile-topbar">
        <button type="button" className="brand" onClick={() => goView('dashboard')} aria-label="Open Mind Maps home">
          <Logo />
          <span>Open Mind Maps</span>
        </button>
        <div className="mobile-top-actions">
          {due.length > 0 && (
            <button
              type="button"
              className="due-pill"
              onClick={() => goView('review')}
              aria-label={`${due.length} cards due. Go to review.`}
            >
              {due.length} due
            </button>
          )}
          <button type="button" className="icon-btn" onClick={() => setPaletteOpen(true)} aria-label="Search and commands">
            <SearchIcon />
          </button>
        </div>
      </header>

      <nav className="mobile-nav" aria-label="Main">
        {navItems.slice(0, 4).map((item) => (
          <button
            key={item.id}
            type="button"
            className={view === item.id ? 'nav-btn active' : 'nav-btn'}
            onClick={() => goView(item.id)}
            aria-current={view === item.id ? 'page' : undefined}
          >
            <span className="nav-icon">
              {item.icon}
              {!!item.badge && <span className="badge dot-badge">{item.badge}</span>}
            </span>
            <span>{item.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={view === 'focus' || view === 'data' || moreOpen ? 'nav-btn active' : 'nav-btn'}
          onClick={() => setMoreOpen((o) => !o)}
          aria-expanded={moreOpen}
          aria-haspopup="menu"
        >
          <span className="nav-icon"><MoreIcon /></span>
          <span>More</span>
        </button>
      </nav>
      {moreOpen && (
        <div className="more-sheet" role="menu" aria-label="More">
          <button type="button" role="menuitem" onClick={() => goView('focus')}>
            <FocusIcon size={17} /> Focus timer
          </button>
          <button type="button" role="menuitem" onClick={() => goView('data')}>
            <DataIcon size={17} /> Data & backups
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setTheme(theme === 'light' ? 'dark' : 'light'); setMoreOpen(false); }}
          >
            {theme === 'light' ? <MoonIcon size={17} /> : <SunIcon size={17} />}
            {theme === 'light' ? 'Dark theme' : 'Light theme'}
          </button>
          <button type="button" role="menuitem" onClick={() => { setShortcutsOpen(true); setMoreOpen(false); }}>
            <span className="kbd-key">?</span> Keyboard shortcuts
          </button>
        </div>
      )}

      <main className={view === 'maps' ? 'content wide' : 'content'}>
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
            onNewNote={() => createNote()}
            onNewCard={() => setCardDraft({ front: '', back: '', tags: '' })}
            onOpenNote={(id) => { setSelectedNoteId(id); setView('notes'); }}
          />
        )}

        {view === 'maps' && (
          <section className="maps-view">
            <div className="maps-sidebar">
              <div className="row-between">
                <h2>Maps</h2>
                <button type="button" className="icon-btn subtle" onClick={() => createMap()} aria-label="New map"><PlusIcon size={17} /></button>
              </div>
              {data.maps.length === 0 && (
                <div className="quiet-empty">
                  <p>No maps yet.</p>
                  <button type="button" className="text-btn" onClick={loadDemo}>Load the demo map</button>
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
                          {data.nodes.filter((n) => n.mapId === m.id).length} {data.nodes.filter((n) => n.mapId === m.id).length === 1 ? 'node' : 'nodes'}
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
                    <button
                      type="button"
                      className="icon-btn subtle danger-hover"
                      onClick={() => deleteMap(selectedMap)}
                      aria-label="Delete map"
                      title="Delete map"
                    >
                      <TrashIcon size={17} />
                    </button>
                  </div>
                  <MapCanvas
                    key={selectedMap.id}
                    focusNode={focusNode}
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
                      touchMap(selectedMap.id);
                    }}
                    onUpdateNode={(node) => { put('nodes', node); touchMap(node.mapId); }}
                    onDeleteNode={deleteNode}
                    onAddEdge={(from, to) => {
                      const exists = data.edges.some(
                        (e) => e.mapId === selectedMap.id && e.from === from && e.to === to,
                      );
                      if (!exists) {
                        put('edges', { id: uid(), mapId: selectedMap.id, from, to });
                        touchMap(selectedMap.id);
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
                <div className="quiet-empty center">
                  <p>Nothing here yet — a map is where an idea becomes visible.</p>
                  <div className="row-gap center">
                    <button type="button" className="primary" onClick={() => createMap()}>Create a map</button>
                    <button type="button" className="text-btn" onClick={loadDemo}>Load the demo</button>
                  </div>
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
            onDeleteNote={(note) =>
              setConfirmRequest({
                title: `Delete “${note.title}”?`,
                body: 'Cards made from it are kept, unlinked.',
                confirmLabel: 'Delete note',
                onConfirm: () => {
                  data.cards
                    .filter((c) => c.noteId === note.id)
                    .forEach((c) => put('cards', { ...c, noteId: undefined }));
                  remove('notes', note.id);
                  setSelectedNoteId(data.notes.find((n) => n.id !== note.id)?.id ?? null);
                },
              })
            }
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

        <div hidden={view !== 'review'}>
          <ReviewView
            active={view === 'review'}
            data={data}
            now={now}
            onGrade={gradeCard}
            onNewCard={() => setCardDraft({ front: '', back: '', tags: '' })}
            onEditCard={(card) =>
              setCardDraft({ id: card.id, front: card.front, back: card.back, tags: card.tags.join(' ') })
            }
            onDeleteCard={(card) =>
              setConfirmRequest({
                title: 'Delete this card?',
                body: 'Its review history goes too.',
                confirmLabel: 'Delete card',
                onConfirm: () => {
                  data.reviews.filter((r) => r.cardId === card.id).forEach((r) => remove('reviews', r.id));
                  remove('cards', card.id);
                },
              })
            }
          />
        </div>

        <div hidden={view !== 'focus'}>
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
        </div>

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
            askConfirm={setConfirmRequest}
          />
        )}
      </main>


      {paletteOpen && (
        <CommandPalette
          getItems={getPaletteItems}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {confirmRequest && (
        <ConfirmDialog
          request={confirmRequest}
          onClose={() => setConfirmRequest(null)}
        />
      )}

      {cardDraft && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={cardDraft.id ? 'Edit flashcard' : 'New flashcard'}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setCardDraft(null); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setCardDraft(null); }}
        >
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
          <CheckIcon size={15} /> {toast}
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
  onOpenNote: (id: string) => void;
  onReview: () => void;
  onFocus: () => void;
  onNewNote: () => void;
  onNewCard: () => void;
}) {
  const { data, stats } = props;
  const isEmpty = data.maps.length === 0 && data.notes.length === 0 && data.cards.length === 0;
  const today = new Date(props.now).toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  });

  if (isEmpty) {
    return (
      <section className="home first-run">
        <Logo />
        <h1>Learn it visually.<br />Remember it for good.</h1>
        <p className="home-sub">
          Mind maps, linked notes and spaced-repetition flashcards — free, private,
          and yours. Everything stays in this browser.
        </p>
        <div className="row-gap center">
          <button type="button" className="primary big" onClick={props.onDemo}>Try the demo map</button>
          <button type="button" className="big" onClick={props.onCreateMap}>Start your own</button>
        </div>
        <button type="button" className="text-btn" onClick={props.onNewCard}>
          or just make a flashcard
        </button>
        <p className="home-flow" aria-hidden="true">Create · Connect · Consolidate</p>
      </section>
    );
  }

  const recent = [
    ...data.maps.map((m) => ({
      kind: 'map' as const, id: m.id, title: m.title, at: m.updatedAt,
      meta: `${data.nodes.filter((n) => n.mapId === m.id).length} {data.nodes.filter((n) => n.mapId === m.id).length === 1 ? 'node' : 'nodes'}`,
    })),
    ...data.notes.map((n) => ({
      kind: 'note' as const, id: n.id, title: n.title, at: n.updatedAt,
      meta: n.tags.map((t) => '#' + t).join(' '),
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 6);

  const quietStats = [
    stats.reviewedToday > 0 ? `${stats.reviewedToday} reviewed today` : null,
    stats.streak > 1 ? `${stats.streak}-day streak` : null,
    stats.mastered > 0 ? `${stats.mastered} mastered` : null,
    stats.focusToday > 0 ? `${stats.focusToday}m focused` : null,
    `${data.maps.length} map${data.maps.length === 1 ? '' : 's'}`,
    `${data.notes.length} note${data.notes.length === 1 ? '' : 's'}`,
    `${data.cards.length} card${data.cards.length === 1 ? '' : 's'}`,
  ].filter(Boolean);

  return (
    <section className="home">
      <p className="home-date">{today}</p>
      {props.dueCount > 0 ? (
        <>
          <h1>
            {props.dueCount} card{props.dueCount === 1 ? '' : 's'} to review
          </h1>
          <p className="home-sub">A few honest minutes now beats re-reading later.</p>
          <div className="row-gap">
            <button type="button" className="primary big" onClick={props.onReview}>Start review</button>
            <button type="button" className="text-btn" onClick={props.onFocus}>Focus timer instead</button>
          </div>
        </>
      ) : (
        <>
          <h1>All caught up.</h1>
          <p className="home-sub">Nothing due. Pick up where you left off, or start something new.</p>
          <div className="row-gap">
            <button type="button" className="primary big" onClick={props.onCreateMap}>New map</button>
            <button type="button" className="text-btn" onClick={props.onFocus}>Focus timer</button>
          </div>
        </>
      )}

      {recent.length > 0 && (
        <div className="home-section">
          <div className="section-head">
            <h2>Continue</h2>
            <div className="row-gap tight">
              <button type="button" className="text-btn" onClick={props.onCreateMap}>＋ Map</button>
              <button type="button" className="text-btn" onClick={props.onNewNote}>＋ Note</button>
              <button type="button" className="text-btn" onClick={props.onNewCard}>＋ Card</button>
            </div>
          </div>
          <ul className="recent-list">
            {recent.map((item) => (
              <li key={`${item.kind}-${item.id}`}>
                <button
                  type="button"
                  className="recent-item"
                  onClick={() => (item.kind === 'map' ? props.onOpenMap(item.id) : props.onOpenNote(item.id))}
                >
                  <span className="recent-kind">{item.kind === 'map' ? 'Map' : 'Note'}</span>
                  <span className="recent-title">{item.title}</span>
                  {item.meta && <span className="recent-meta">{item.meta}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {stats.difficult.length > 0 && (
        <div className="home-section">
          <h2>Needs attention</h2>
          <ul className="recent-list">
            {stats.difficult.slice(0, 3).map((c) => (
              <li key={c.id}>
                <button type="button" className="recent-item" onClick={props.onReview}>
                  <span className="recent-kind">Card</span>
                  <span className="recent-title">
                    {c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '…').slice(0, 80)}
                  </span>
                  <span className="recent-meta">{c.lapses} lapses · {dueLabel(c, props.now)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="quiet-stats">{quietStats.join('  ·  ')}</p>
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
  const [showList, setShowList] = useState(true);
  const liveRef = useRef({ draft, note: selectedNote, notes: data.notes, put: props.onPutNote });
  liveRef.current = { draft, note: selectedNote, notes: data.notes, put: props.onPutNote };

  // Flush a pending autosave when switching notes or leaving the view, so a
  // fast click-away inside the debounce window never loses typing. Guarded
  // against resurrecting a note that was just deleted/replaced.
  useEffect(() => {
    return () => {
      const { draft: d, note, notes, put } = liveRef.current;
      if (!note || draftNoteId.current !== note.id) return;
      if (!notes.some((n) => n.id === note.id)) return;
      const tags = d.tags.split(/[\s,]+/).filter(Boolean);
      if (d.title !== note.title || d.body !== note.body || tags.join(' ') !== note.tags.join(' ')) {
        put({ ...note, title: d.title || 'Untitled note', body: d.body, tags, updatedAt: Date.now() });
      }
    };
  }, [selectedNote?.id]);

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
    if (target) pick(target.id);
    else {
      props.onCreateNote(title);
      setShowList(false);
    }
  };

  const pick = (id: string) => {
    props.onSelect(id);
    setShowList(false);
  };

  return (
    <section className={`notes-view ${showList ? 'show-list' : 'show-editor'}`}>
      <div className="notes-sidebar">
        <div className="row-between">
          <h2>Notes</h2>
          <button
            type="button"
            className="icon-btn subtle"
            onClick={() => { props.onCreateNote(); setShowList(false); }}
            aria-label="New note"
          >
            <PlusIcon size={17} />
          </button>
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
        {visible.length === 0 && <p className="quiet-empty-text">No notes match.</p>}
        <ul className="map-list">
          {visible.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className={selectedNote?.id === n.id ? 'map-item active' : 'map-item'}
                onClick={() => pick(n.id)}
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
            <div className="note-topbar">
              <button type="button" className="text-btn back-btn" onClick={() => setShowList(true)}>
                <BackIcon size={15} /> Notes
              </button>
              <div className="row-gap tight">
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => props.onMakeCard({ ...selectedNote, title: draft.title, body: draft.body })}
                >
                  ＋ Flashcard
                </button>
                <button
                  type="button"
                  className="icon-btn subtle danger-hover"
                  onClick={() => props.onDeleteNote(selectedNote)}
                  aria-label="Delete note"
                  title="Delete note"
                >
                  <TrashIcon size={16} />
                </button>
              </div>
            </div>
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
            <p className="note-meta">
              Edited {new Date(selectedNote.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              {' · '}autosaves as you type
            </p>

            <div className="note-preview">
              <h3 className="section-label">Links</h3>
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
              <h3 className="section-label">Backlinks</h3>
              {backlinks(data.notes, selectedNote).length === 0 ? (
                <p className="quiet-empty-text">No backlinks yet.</p>
              ) : (
                <ul className="plain-list">
                  {backlinks(data.notes, selectedNote).map((n) => (
                    <li key={n.id}>
                      <button type="button" className="list-link" onClick={() => pick(n.id)}>
                        {n.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <div className="quiet-empty center">
            <p>One idea per note. Link them with [[double brackets]].</p>
            <button type="button" className="primary" onClick={() => { props.onCreateNote(); setShowList(false); }}>
              Create a note
            </button>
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
  active: boolean;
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
      if (!sessionActive || !props.active) return;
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
  }, [sessionActive, revealed, current?.id, index, queue, props.active]);

  return (
    <section className="review-view">
      <div className="row-between view-head">
        <h2>Review</h2>
        <button type="button" className="text-btn" onClick={props.onNewCard}>＋ New card</button>
      </div>

      {sessionActive && current ? (
        <div className="review-card">
          <p className="review-meta">
            {queue.length - index} remaining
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
              Show answer <kbd>Space</kbd>
            </button>
          ) : (
            <div className="grade-row" role="group" aria-label="Grade your recall">
              {(['again', 'hard', 'good', 'easy'] as Grade[]).map((g, i) => (
                <button key={g} type="button" className={`grade ${g}`} onClick={() => grade(g)}>
                  <strong>{g[0].toUpperCase() + g.slice(1)}</strong>
                  <span>{intervalLabel(current, g, now)} <kbd>{i + 1}</kbd></span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="text-btn"
            onClick={() => { setQueue(null); setIndex(0); }}
          >
            End session
          </button>
        </div>
      ) : (
        <div className="quiet-empty center review-empty">
          {sessionDone ? (
            <>
              <span className="done-mark"><CheckIcon size={22} /></span>
              <h2>Session complete</h2>
              <p>{doneCount} card{doneCount === 1 ? '' : 's'} reviewed. Future you says thanks.</p>
            </>
          ) : due.length > 0 ? (
            <>
              <h2>{due.length} card{due.length === 1 ? '' : 's'} due</h2>
              <p>Recall first, then reveal. Honest grading makes the schedule smart.</p>
              <button type="button" className="primary big" onClick={start}>Start review</button>
            </>
          ) : data.cards.length > 0 ? (
            <>
              <span className="done-mark"><CheckIcon size={22} /></span>
              <h2>All caught up</h2>
              <p>Next card returns {dueLabel([...data.cards].sort((a, b) => a.dueAt - b.dueAt)[0], now)}.</p>
            </>
          ) : (
            <>
              <h2>No flashcards yet</h2>
              <p>Make one from a node, a note, or right here — new cards are due immediately.</p>
              <button type="button" className="primary big" onClick={props.onNewCard}>Create a flashcard</button>
            </>
          )}
          {sessionDone && due.length > 0 && (
            <button type="button" className="primary" onClick={start}>Review {due.length} more due</button>
          )}
        </div>
      )}

      {data.cards.length > 0 && (
        <details className="all-cards">
          <summary>All cards ({data.cards.length})</summary>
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
                  <div className="row-gap tight">
                    <button type="button" className="text-btn" onClick={() => props.onEditCard(c)}>Edit</button>
                    <button
                      type="button"
                      className="icon-btn subtle danger-hover"
                      onClick={() => props.onDeleteCard(c)}
                      aria-label="Delete card"
                    >
                      <TrashIcon size={15} />
                    </button>
                  </div>
                </li>
              ))}
          </ul>
          {data.cards.length > 100 && <p className="muted small">Showing the 100 soonest due.</p>}
        </details>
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
          <button type="button" className="text-btn" onClick={reset}>Reset</button>
        </div>
        <div className="segmented" role="group" aria-label="Timer presets">
          {[15, 25, 50].map((min) => (
            <button
              key={min}
              type="button"
              className={phase === 'focus' && durationMin === min ? 'segment active' : 'segment'}
              onClick={() => setPreset(min, 'focus')}
            >
              {min}m focus
            </button>
          ))}
          {[5, 10].map((min) => (
            <button
              key={min}
              type="button"
              className={phase === 'break' && durationMin === min ? 'segment active' : 'segment'}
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
      <p className="quiet-stats">
        {todayMinutes > 0 ? `${todayMinutes} focused minutes today` : 'One map, one note, one queue at a time.'}
      </p>
      {todaySessions.length > 0 && (
        <div className="home-section">
          <h2>Today</h2>
          <ul className="plain-list">
            {todaySessions.map((f) => (
              <li key={f.id}>
                {new Date(f.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — {f.minutes} minutes{f.completed ? ' · completed' : ''}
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
  askConfirm: (req: ConfirmRequest) => void;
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
        props.askConfirm({
          title: 'Replace all current data?',
          body: `This backup holds ${summary}. Everything currently in this browser will be replaced. This cannot be undone.`,
          confirmLabel: 'Replace everything',
          onConfirm: async () => {
            await props.onReplace(incoming);
            report(`Restored backup: ${summary}.`);
          },
        });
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
      <h2 className="view-title">Data</h2>
      <p className="view-sub">
        Everything lives in this browser — no account, no server, nothing uploaded.
        Clearing this site's browser data deletes it, so export a backup now and then.
        Moving devices? Export here, import there.
      </p>
      <p className="quiet-stats">
        {data.maps.length} maps · {data.notes.length} notes · {data.cards.length} cards · {data.reviews.length} reviews
      </p>

      {message && <p className="alert success" role="status">{message}</p>}
      {error && <p className="alert" role="alert">{error}</p>}

      <div className="data-section">
        <h3>Full backup</h3>
        <p className="muted">Maps, nodes, notes, cards, scheduling and history — everything.</p>
        <div className="row-gap">
          <button type="button" className="primary" onClick={exportBackup}><DownloadIcon size={16} /> Download backup</button>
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

      <div className="data-section">
        <h3>Flashcards</h3>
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

      <div className="data-section danger-zone">
        <h3>Delete everything</h3>
        <p className="muted">Remove all maps, notes and cards from this browser. Export a backup first.</p>
        <button
          type="button"
          className="text-btn danger-text"
          onClick={() =>
            props.askConfirm({
              title: 'Delete all local data?',
              body: 'Every map, note and card in this browser will be removed. This cannot be undone.',
              confirmLabel: 'Delete everything',
              onConfirm: async () => {
                await props.onReplace(emptyData());
                report('All local data deleted.');
              },
            })
          }
        >
          Delete all local data
        </button>
      </div>
    </section>
  );
}

/* ================= Command palette & dialogs ================= */

function CommandPalette(props: {
  getItems: (query: string) => PaletteItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const items = useMemo(() => props.getItems(query), [props, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    props.onClose();
    item.action();
  };

  let lastGroup = '';
  return (
    <div
      className="palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Search and commands"
      onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}
    >
      <div className="palette">
        <div className="palette-input-row">
          <SearchIcon size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search maps, notes, cards — or type a command"
            aria-label="Search and commands"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[active] ? `palette-${items[active].id}` : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(items.length - 1, a + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(items[active]);
              } else if (e.key === 'Escape') {
                props.onClose();
              }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {items.length === 0 && <li className="palette-empty">No matches.</li>}
          {items.map((item, i) => {
            const showGroup = item.group !== lastGroup;
            lastGroup = item.group;
            return (
              <li key={item.id}>
                {showGroup && <p className="palette-group">{item.group}</p>}
                <button
                  type="button"
                  id={`palette-${item.id}`}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'palette-item active' : 'palette-item'}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => run(item)}
                >
                  <span className="palette-label">{item.label}</span>
                  {item.hint && <span className="palette-hint">{item.hint}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="palette-foot">
          <kbd>↑↓</kbd> navigate <kbd>↵</kbd> open
        </p>
      </div>
    </div>
  );
}

function ShortcutsDialog(props: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['⌘K / Ctrl+K', 'Search & commands'],
    ['/', 'Search & commands'],
    ['?', 'This dialog'],
    ['Space', 'Reveal answer (review)'],
    ['1 – 4', 'Grade Again / Hard / Good / Easy'],
    ['Double-click', 'Add a node on the canvas'],
    ['Delete', 'Remove selected node or connection'],
    ['+ / −', 'Zoom the canvas'],
    ['Esc', 'Cancel / deselect / close'],
  ];
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') props.onClose(); }}
    >
      <div className="modal narrow">
        <div className="row-between">
          <h2>Shortcuts</h2>
          <button type="button" className="icon-btn subtle" onClick={props.onClose} aria-label="Close">
            <XIcon size={17} />
          </button>
        </div>
        <ul className="shortcut-list">
          {rows.map(([keys, what]) => (
            <li key={keys}>
              <span>{what}</span>
              <kbd>{keys}</kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ConfirmDialog(props: { request: ConfirmRequest; onClose: () => void }) {
  const { request } = props;
  const [busy, setBusy] = useState(false);
  return (
    <div
      className="modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label={request.title}
      onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') props.onClose(); }}
    >
      <div className="modal narrow">
        <h2>{request.title}</h2>
        <p className="muted">{request.body}</p>
        <div className="modal-actions">
          <button type="button" autoFocus onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="danger-solid"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await request.onConfirm();
              } finally {
                props.onClose();
              }
            }}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
