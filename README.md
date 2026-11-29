# آية — Ayah Desktop (Rust + Tauri v2)

Cross-platform Arabic-first desktop client for **Ayah** (المصحف الشريف), built with **Tauri v2**, **Rust** (`crates/ayah-core` + `src-tauri`), **React 19** (React Compiler + Vite), **Tailwind CSS v4** (shadcn-style `src/components/ui`), **TanStack Router**, **Zustand**, and **Effect Atoms** (`@effect/atom-react`).

## Project Structure (Standard Tauri v2 CLI Layout)
```text
├── package.json            # Frontend + Tauri CLI (`npm run tauri dev` / `build`)
├── vite.config.ts          # Vite + React Compiler + Tailwind v4
├── src/                    # React Arabic RTL frontend
├── src-tauri/              # Tauri v2 Rust backend (`tauri.conf.json`, `lib.rs`, `commands.rs`)
├── crates/ayah-core/       # Shared Rust library (SQLite repos, Arabic search, CDN, audio)
├── assets/                 # Extracted Mushaf PNGs & SQLite databases
└── scripts/                # APK asset extraction & Realm-to-SQLite conversion
```

## Features
- **Authentic 604-Page Madinah Mushaf:** 15 line PNGs per page locked to native `1440×3480` aspect ratio, authentic Surah header banners (`chapter_header.png`), compact verse number rosettes (`verse_marker.png` + `QuranNumbers`), favorite verse star indicator, ornate page footer (`page_marker.png`, right-aligned on odd pages / left-aligned on even pages), written Juz header, multi-row verse hover highlight, single/dual-page toggle, and Uthmanic text mode (`hafs_smart_08.ttf`).
- **Multi-Tafsir with Rich Formatting:** Select & reorder multiple Tafsirs simultaneously (*المختصر*, *السعدي*, *ابن كثير*, *الطبري*, *البغوي*, *الإعراب*, *الصرف*, etc.) with teal Quranic quote highlighting, `emphases` spans, and muted footnotes.
- **Direct Streaming & Local Chapter Audio:** Streams all 40 reciters grouped by category (`تلاوات`, `التفسير الصوتي`, `ترجمة إنجليزية`) with instant verse-level seeking, accurate track duration, and one-click local chapter download served over an embedded loopback HTTP Range server.
- **Ergonomic RTL Workspace & Settings:** Always-ready universal search (`Ctrl+F`), 4-color bookmark slot picker showing linked verses, responsive overlay sidebars that remember your desktop layout across resizes, theme-aware startup, and `.ayah` backup export/import.

## Development & Build (Tauri CLI)
On Ubuntu/Debian Linux, install Tauri v2 system prerequisites (or enter `nix-shell`):
```bash
sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf
```

Install frontend dependencies once:
```bash
npm install
```

Run in development mode (automatically starts Vite dev server + compiles & launches Tauri with hot reload):
```bash
npm run tauri dev
```

Build production desktop app & installers (automatically runs `npm run build` and bundles `dist/`):
```bash
npm run tauri build
```

Run Rust unit & integration tests:
```bash
cargo test --workspace
```
