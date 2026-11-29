# آية — Ayah Desktop (Rust + Iced)

Cross-platform Arabic-first desktop client for **Ayah** (المصحف الشريف), built in pure Rust with [`iced`](https://iced.rs) (`cosmic-text` + HarfBuzz Arabic shaping), `rusqlite`, `tokio`, and `reqwest`.

## Features
- **Authentic 604-Page Madinah Mushaf:** Renders the bundled 15-line Mushaf pages with interactive verse click hit-testing, verse highlights (selected, bookmarked, audio-playing), theme-aware ink tinting for Dark / Darker Night modes, single-page & two-page RTL spread, plus a toggleable Uthmanic text reflow mode.
- **Full Arabic RTL Interface & Typography:** Bundled `Noto Sans Arabic`, `KFGQPC Hafs Smart` (`hafs_smart_08.ttf`), `QuranTitles`, and `QuranNumbers` fonts with HarfBuzz `Shaping::Advanced`.
- **Tafsir & Translations:** Bundled *المختصر في التفسير* (`ar-mokhtasar.db`) and *Saheeh International* (`en-saheeh.db`), plus one-click async downloading of additional books (*السعدي*, *ابن كثير*, *الطبري*, *البغوي*, *الإعراب*, *الصرف*, etc.) from `cdn.ayah.app`.
- **Audio Recitation:** All 40 reciters with verse-level timing synchronization, auto page-turning, continuous Surah playback, and offline MP3 caching from `audio.ayah.app`.
- **Study Tools:** 4 colored bookmarks (أزرق، أحمر، أخضر، ذهبي), Favorites, Verse Notes, Daily Khatmah planner (7–120 days), instant diacritic-insensitive Arabic full-text search across all 6,236 verses, and `.ayah` JSON backup export/import compatible with Ayah Android.

## Keyboard Shortcuts
| Shortcut | Action |
| :--- | :--- |
| `←` (Left Arrow) | Next page (RTL Mushaf direction) |
| `→` (Right Arrow) | Previous page |
| `Ctrl + F` | Open Quran Search |
| `Ctrl + T` | Toggle Tafsir panel |
| `Ctrl + B` | Save Blue bookmark at current verse/page |
| `Ctrl + D` | Cycle Theme (Light → Dark → Darker Night) |
| `Esc` | Clear verse selection |

## Assets Setup
Fonts (`assets/fonts/`) and the books catalog (`assets/books/books.json`) are embedded directly into the binary. Large Mushaf line images (`assets/quran-images/`) and SQLite databases (`assets/databases/`) live in `./assets/` and can be extracted from the APK at any time via:

```bash
./scripts/prepare_assets.sh ./ayah-7-8-2.apk
```

## Build & Run
```bash
# Run all unit & integration tests
cargo test --workspace

# Run the desktop application
cargo run -p ayah-desktop

# Release build (enable native ALSA audio on Linux if libasound2-dev is installed)
cargo build --release
```
