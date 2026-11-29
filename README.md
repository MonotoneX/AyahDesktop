# آية — Ayah Desktop (Rust + Tauri v2)

Cross-platform Arabic-first desktop client for **Ayah** (المصحف الشريف), built with **Rust** (`ayah-core` + **Tauri v2**), `rusqlite`, `tokio`, `reqwest`, and a native RTL Arabic WebView UI.

## Features
- **Authentic 604-Page Madinah Mushaf:** Renders all 15 line PNGs per page locked to their native `1440×3480` aspect ratio (zero stretching), with overlaid `QuranNumbers` verse markers, `QuranTitles` Surah calligraphy headers, interactive verse click & highlight bands, Dark/Night ink inversion, single/two-page RTL spread, and a zoomable Uthmanic text mode (`hafs_smart_08.ttf`).
- **Tafsir & Translations:** Bundled *المختصر في التفسير* (`ar-mokhtasar.db`) and *Saheeh International* (`en-saheeh.db`), plus one-click async downloads for *السعدي*, *ابن كثير*, *الطبري*, *البغوي*, *الإعراب*, *الصرف*, etc. from `cdn.ayah.app`.
- **Direct HTTP Audio Streaming:** Streams recitation directly from `audio.ayah.app` across all 40 reciters without waiting to download the whole chapter, with seek bar, verse-level highlight synchronization, auto page-turning, and continuous Surah playback.
- **Ergonomic Arabic RTL Navigation & Universal Search:** Always-ready search bar at the top of the right sidebar searches both Suras and all 6,236 verses (insensitive to tashkil/hamza), alongside clean tabs for السور، الأجزاء، الفواصل، المفضلة، الملاحظات، والختمة.
- **Settings Modal (`الإعدادات`):** Adjustable font size (`أ-` / `أ+` / `Ctrl+=` / `Ctrl+-`), Mushaf page zoom, Light/Dark/Darker Night themes, Mushaf Images vs Uthmanic Text mode, Dual-page spread, Continuous playback, and `.ayah` JSON backup export/import.

## Keyboard Shortcuts
| Shortcut | Action |
| :--- | :--- |
| `←` / `→` | Next / Previous page (RTL Mushaf direction) |
| `Ctrl + F` | Focus universal search |
| `Ctrl + T` | Toggle Tafsir panel |
| `Ctrl + +` / `Ctrl + -` / `Ctrl + 0` | Increase / Decrease / Reset font size |
| `Space` | Play / Pause audio streaming |
| `Esc` | Close settings modal or clear verse selection |

## Assets Setup
Fonts (`assets/fonts/`) and `assets/books/books.json` are embedded in the binary and served over the `ayah://` custom protocol. Mushaf line PNGs (`assets/quran-images/`) and SQLite databases (`assets/databases/`) live in `./assets/` and can be extracted from the APK via:

```bash
./scripts/prepare_assets.sh ./ayah-7-8-2.apk
```

## Build & Run
On Ubuntu/Debian Linux, Tauri v2 requires:
```bash
sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf
```

Then:
```bash
cargo test --workspace
cargo run -p ayah-desktop
```
