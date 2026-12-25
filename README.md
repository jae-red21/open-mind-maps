# Open Mind Maps

**Mind maps + linked notes + spaced-repetition flashcards. Free, private, and
yours — no account, no subscription, no limits.**

Open Mind Maps is a learning app built around a simple loop, inspired by the
*Create → Connect → Consolidate* workflow:

1. **Create** — dump a topic onto a visual mind map until the big picture clicks.
2. **Connect** — write notes and link them with `[[double brackets]]`.
3. **Consolidate** — turn nodes and notes into flashcards, and review each one
   just before you'd forget it.

It runs entirely in your browser. There is no server and no sign-up: your
maps, notes and cards are stored on your own device, work offline after the
first load, and can be exported any time.

## Features

- **Unlimited everything** — maps, notes, flashcards, imports. No free-tier caps.
- **Mind-map canvas** — pan, zoom, drag nodes, connect ideas, color-code,
  group related nodes, sketch freehand, and a **Recall mode** that hides node
  labels so you can test yourself on the map itself.
- **Linked notes** — `[[wiki-style links]]` with backlinks, tags, autosave,
  and one-click note creation from a link that doesn't exist yet.
- **Flashcards that schedule themselves** — Q/A and cloze cards
  (`{{c1::answer}}`, Anki syntax) with SM-2 spaced repetition
  (Again / Hard / Good / Easy, with interval previews). New cards are due
  immediately.
- **Calm home** — today's due reviews first, then your recent maps and
  notes. Stats stay a quiet one-liner, computed from your real data.
- **Focus timer** — pomodoro sessions (15/25/50 min + breaks) with a log.
- **Command palette** (⌘K / Ctrl+K) — search maps, nodes, notes and cards,
  or run actions (new map, review, export…) without touching the mouse.
- **Import / export** — full JSON backup & restore, plus Anki-compatible
  TSV/CSV card import (paste or file) and export.
- **Offline & installable** — a PWA: add it to your home screen and use it
  with no connection.
- **Light & dark themes**, keyboard shortcuts, mobile-first layout, and full
  Unicode support (中文 characters, pinyin tone marks, አማርኛ, …).

## Use it — three ways, easiest first

### 1. Just open the link (zero setup) ✅ recommended

> **Live app:** <https://jae-red21.github.io/open-mind-maps/>

Open it in any modern browser and start learning. Nothing to install, no
account to create. To keep it like a real app:

- **Android / Chrome:** menu (⋮) → *Add to Home screen* / *Install app*.
- **iPhone / Safari:** Share button → *Add to Home Screen*.
- **Desktop Chrome/Edge:** install icon in the address bar.

After the first visit it also works **offline**.

### 2. Self-host with Docker (one command)

If you have [Docker](https://www.docker.com/get-started/) installed:

```bash
git clone https://github.com/jae-red21/open-mind-maps.git
cd open-mind-maps
docker compose up --build
```

Then open <http://localhost:8080>. That's the whole setup — the app is static
files, so the container is just a tiny web server.

### 3. Run from source (for developers)

You need [Node.js](https://nodejs.org) 18+:

```bash
git clone https://github.com/jae-red21/open-mind-maps.git
cd open-mind-maps
npm install
npm run dev
```

Open the address Vite prints (usually <http://localhost:5173>).
Other commands: `npm test` (unit tests), `npm run build` (production build
into `dist/`), `npm run preview` (serve that build locally).

## Your data, plainly

- Everything is stored **in your browser** (IndexedDB) on the device and
  browser profile where you use the app. Nothing is uploaded anywhere.
- Different browser or device = separate data. To move, use **Data →
  Download backup** on one device and **Import backup** on the other.
- ⚠️ **Clearing your browser's site data deletes your maps.** Export a backup
  from the Data tab now and then — it takes two seconds and contains
  everything, including your review scheduling.
- Card import/export speaks Anki's TSV/CSV format, so your decks are never
  locked in.

## Quick start inside the app

- First visit? Tap **Load demo map** to see the whole loop (a tiny Chinese
  greetings map with 3 due flashcards), or **Create my first map**.
- On a map: double-click/tap to add a node, drag to move, **Connect** to draw
  links, select a node to color/group it or turn it into a note or card.
- In notes, type `[[Some Title]]` to link; clicking a dashed link creates
  that note.
- Review with the keyboard: **Space** reveals, **1–4** grades.
- Press **/** anywhere to search.

## Roadmap

Deliberately not in v1, welcome as contributions or future work:

- Live collaboration / shared maps
- File & image uploads inside notes and cards
- Optional encrypted sync between devices
- FSRS scheduler option alongside SM-2
- More card types (image occlusion, typing answers)

## Tech

Vite + React + TypeScript, Dexie (IndexedDB) for storage, a hand-rolled SVG
canvas (no heavy graph library), and a small service worker for offline use.
Deploys free to GitHub Pages via the included GitHub Actions workflow on every
push to `main`. (Maintainers: in the repo settings, set **Pages → Source** to
**GitHub Actions** once.)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and ideas are as welcome
as code.

## License

[MIT](LICENSE) — free to use, copy, modify and share. If it helps you learn
something, it did its job. 🎓
