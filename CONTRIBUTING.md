# Contributing to Open Mind Maps

Thanks for helping make free learning tools better. Bug reports, ideas, docs
fixes and code are all welcome — you don't need to be an expert.

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer. Then:

```bash
git clone https://github.com/jae-red21/open-mind-maps.git
cd open-mind-maps
npm install
npm run dev
```

Open the address Vite prints (usually http://localhost:5173). That's it —
there is no backend, database, account or API key to configure. Your test
data lives in your browser's IndexedDB, separate from any real data you keep
on the live site.

## Before you open a pull request

```bash
npm test        # unit tests (Vitest) — scheduler, cloze, import/export
npm run build   # type-check + production build
```

Both must pass. If you change the spaced-repetition scheduler, cloze parsing,
or import/export, please add or update tests in `src/lib/*.test.ts`.

## Project layout

```
src/
  App.tsx              views: dashboard, maps, notes, review, focus, data
  components/
    MapCanvas.tsx      the SVG mind-map canvas (pan/zoom/drag/connect/sketch)
  lib/
    srs.ts             SM-2 spaced-repetition scheduler (pure, tested)
    cloze.ts           {{c1::...}} cloze parsing (pure, tested)
    importExport.ts    JSON backup + Anki TSV/CSV (pure, tested)
    links.ts           [[wiki links]] and backlinks
    db.ts              Dexie / IndexedDB persistence
    demo.ts            the optional starter map
public/
  manifest.webmanifest PWA manifest (installable, offline)
  sw.js                service worker
```

## Ground rules

- **Local-first stays.** Features must work with no server and no account.
  If something truly needs a backend, open an issue to discuss first.
- **No artificial limits.** Unlimited maps, notes and cards is the point.
- **Your data is yours.** Anything that stores data must be exportable.
- **Mobile matters.** Test narrow screens and touch, not just desktop.
- Keep the design calm and readable; light and dark themes both count.

## Reporting bugs

Use the bug-report template and include your device and browser. A screenshot
of the exact broken spot helps more than a long description.
