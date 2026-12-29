# AGENTS.md — AyahDesktop

This file captures the architecture, domain conventions, build workflows, and technical gotchas for **AyahDesktop**, an Arabic-first cross-platform desktop port of the Android **Ayah** (`com.ayah` v7.8.2) Quran application built with **Rust + Tauri v2 + React 19**.

> **Agent Responsibility — Keep `AGENTS.md` Up to Date:**
> Every agent working in this repository is responsible for keeping this file accurate and current. Whenever your changes add, modify, or remove features, architecture, IPC commands, asset packs, UX conventions, build workflows, or technical gotchas, **update `AGENTS.md` in the same task before finishing** so it always reflects the live codebase.

---

## 1. Repository Layout & Architecture

This workspace uses the standard **Tauri v2 CLI layout** with a thin `src-tauri/` shell and all Rust logic cleanly separated under `crates/`:

```text
AyahDesktop/
├── Cargo.toml                  # Rust workspace root (members: ayah-core, ayah-desktop, src-tauri)
├── package.json                # Root frontend package (Vite, React 19, Tauri CLI)
├── vite.config.ts              # Vite + React Compiler + Tailwind v4
├── index.html                  # RTL Arabic shell + theme-aware splash before hydration
├── src/                        # Frontend application (TypeScript + React 19)
│   ├── router.tsx              # TanStack Router (memory history) + RootShell & ReaderPage
│   ├── index.css               # Themes, Noto Naskh Arabic fonts, Mushaf fonts, touch CSS
│   ├── lib/
│   │   ├── mushafImageCache.ts # Single-`<canvas>` compositors for both King Abdullah 15-line PNGs (`MushafPageCanvas`) and King Fahd 1405H full-page PNGs (`KingFahdPageCanvas`)
│   │   ├── pageCache.ts        # Shared JS layout-keyed (`${layout}:${page}`) LRU page metadata cache + batch `get_pages` preloader
│   │   ├── tauri.ts            # Typed Tauri `invoke()` wrappers + `assetBaseUrl()`
│   │   ├── theme.ts            # `useResolvedTheme()` (live `prefers-color-scheme` for `system` mode)
│   │   ├── updater.ts          # Zustand updater manager (`tauri-plugin-updater` + `tauri-plugin-process`)
│   │   └── utils.ts            # `cn()`, Western Arabic numeral formatter (`toAr`), time formatting
│   ├── state/atoms.ts          # Effect Atoms (`bootstrapAtom`, layout-keyed `pageAtomFamily`, `tafsirEntriesAtom`, `searchResultsAtom`)
│   ├── store/useAyahStore.ts   # Zustand global store (settings, active Mushaf layout & download progress, debounced `saveLastPage`, bookmarks, playbackConfig, UI state)
│   ├── components/
│   │   ├── MushafView.tsx      # Dual-layout single-`<canvas>` Mushaf (`king_abdullah` 15-line & `king_fahd_1405` full-page) & reflow renderer, sliding spread window, CSS `cqw` ornaments, RTL touch swipe, context menu triggers
│   │   ├── VerseContextMenu.tsx # Android-style right-click / long-touch verse menu (bookmarks, play, play until, tafsir, notes)
│   │   ├── Sidebar.tsx         # Right column: docked top controls + Search, Suras, Parts, Bookmarks, Favorites, Notes, Khatmah + Audio dock
│   │   ├── TafsirPanel.tsx     # Left column: docked utility controls + multi-Tafsir picker/reorder and rich formatted Tafsir content (selectable text)
│   │   ├── AudioPlayerBar.tsx  # Right-column audio dock + range/repeat playback engine
│   │   ├── PlayUntilDialog.tsx # "تشغيل إلى…" stop-target dialog (page/sura/continuous/custom)
│   │   ├── PlaybackConfigDialog.tsx # "إعدادات التلاوة" range + per-verse & per-range repeat dialog
│   │   ├── SettingsDialog.tsx  # Theme, Mushaf edition switcher (on-demand King Fahd 1405H download/delete), colored chapter headers toggle & legend, zoom, font scale, render mode, auto-hide toggle, backup import/export, in-app updates
│   │   └── ui/                 # shadcn-style themed primitives (`button`, `dialog`, `input`, `select`, `slider`, `switch`)
├── crates/
│   ├── ayah-core/              # Pure Rust data layer (SQLite repos, CDN/GitHub downloaders, asset discovery, models)
│   │   ├── src/
│   │   │   ├── assets.rs       # Bundled font bytes, `locate_assets_dir()`, `user_data_dir()`, and `king_fahd_1405_dir()` helpers
│   │   │   ├── quran_repo.rs   # `quran.db` queries (`QuranRepository`) + King Fahd 1405H overlay (`Madani1405Overlay` backed by `madani_1405.db`)
│   │   │   ├── tafsir_repo.rs  # `ar-mokhtasar.db`, `en-saheeh.db`, downloaded tafsir books + `emphases` + layout-agnostic `entries_for_verses`
│   │   │   ├── audio.rs        # `audio.db` queries (reciters, tracks, 249k verse timings)
│   │   │   ├── user_repo.rs    # User SQLite DB (settings, 4-color bookmarks, favorites, notes, khatmah)
│   │   │   ├── cdn.rs          # Ayah CDN URL builders (MP3 audio, Tafsir zips) + streaming GitHub `assets-v1` King Fahd 1405H pack downloader
│   │   │   └── models.rs       # Shared serde DTOs (including `MushafLayout`, `MushafLayoutStatus`, `PageQuarterMarker`)
│   │   └── tests/core_tests.rs # Integration tests against bundled SQLite DBs
│   └── ayah-desktop/           # Tauri backend logic (async IPC commands, async cached `ayah://` asset protocol, loopback HTTP Range audio server, debug MCP bridge)
│       └── src/
│           ├── lib.rs          # `run(tauri::Context)`, async `ayah://` handler (`quran-images/` & `king-fahd-1405/`) + PNG LRU cache, `127.0.0.1:0` HTTP 206 Range server, updater & debug `mcp-bridge`
│           └── commands.rs     # All `#[tauri::command]` handlers (layout-aware `get_bootstrap`/`get_page`/`get_pages`/`get_tafsir`/`search_verses`, `download_mushaf_layout`, `set_mushaf_layout`, `delete_mushaf_layout`, etc.)
├── src-tauri/                  # Thin Tauri v2 CLI shell
│   ├── tauri.conf.json         # App metadata, `withGlobalTauri`, devUrl, frontendDist, icons, updater config, bundled `resources`
│   ├── capabilities/default.json # Grants `core:default`, `mcp-bridge:default`, `updater:default`, `process:allow-restart`
│   ├── icons/                  # Desktop `.ico`, `.icns`, and PNG icon set
│   └── src/
│       ├── lib.rs              # Calls `ayah_desktop::run(tauri::generate_context!())`
│       └── main.rs             # Desktop entry point
├── assets/                     # Runtime & embedded assets
│   ├── databases/              # `quran.db`, `audio.db`, `ar-mokhtasar.db`, `en-saheeh.db`, `quran-text.db`
│   ├── fonts/                  # `NotoNaskhArabic-*`, `hafs_smart_08.ttf`, `quran_numbers.ttf`, `quran_titles.ttf`
│   ├── books/books.json        # Tafsir & translation catalog
│   └── quran-images/           # GITIGNORED: 604 folders × 15 Mushaf line PNGs (~113 MiB)
└── scripts/                    # Asset extraction (`prepare_assets.sh`), Realm→SQLite export, quarter detection (`detect_quarter_markers.py`), and King Fahd 1405H pack builder (`build_king_fahd_assets.py`)
```

---

## 2. Git & Asset Hygiene Rules

- **Commit incrementally** in logical chunks — avoid giant monolithic commits.
- **Never commit** gitignored / generated / proprietary binaries:
  - `./decompiled/` and `./research/` reference APKs (`*.apk`, kept locally as reference only)
  - `/assets/quran-images/` (~113 MiB of extracted PNGs; bundled at build time via `tauri.conf.json`)
  - `king-fahd-1405.zip` (~114 MiB; hosted on the GitHub `assets-v1` prerelease and downloaded on-demand into `<user_data_dir>/mushaf/king_fahd_1405/`)
  - `/target/`, `/dist/`, `node_modules/`
- **On-demand King Fahd 1405H asset pack:** Generated by `scripts/build_king_fahd_assets.py` (packages `pack_v2.json`, `madani_1405.db`, and 604 lossless true-alpha `1920×3106` PNGs converted from `images_1920.zip` + `ayahinfo_1024.zip` into `king-fahd-1405.zip`) and uploaded to `MonotoneX/AyahDesktop`'s `assets-v1` prerelease (`https://github.com/MonotoneX/AyahDesktop/releases/download/assets-v1/king-fahd-1405.zip`). At runtime, `AYAH_MUSHAF_DIR` and `AYAH_KING_FAHD_URL` env vars can override the local pack directory and download URL for testing.
- **Bundled resources at runtime:** `src-tauri/tauri.conf.json` bundles `../assets/databases` and `../assets/quran-images` into `assets/databases` and `assets/quran-images`. `ayah_core::assets::locate_assets_dir()` checks:
  1. `AYAH_ASSETS_DIR` env var
  2. `./assets`
  3. `$APPDIR/usr/lib/Ayah/assets` (Linux AppImage)
  4. `<exe_dir>/assets` (Windows NSIS), `<exe_dir>/../lib/Ayah/assets` (Linux AppImage/`.deb`), `<exe_dir>/../Resources/assets` (macOS `.app`)
  5. `CARGO_MANIFEST_DIR/../../assets` (dev runs)

---

## 3. Product & UX Conventions (User Requirements)

Keep these user-specified requirements intact when modifying the UI:

1. **Arabic RTL UI & Typography:**
   - UI font: **`Noto Naskh Arabic`** (`NotoNaskhArabic-Regular.ttf` / `NotoNaskhArabic-Bold.ttf`).
   - Numerals: **Western Arabic numerals (`0-9`)** everywhere in UI (`toAr()` returns `String(n)`), while Mushaf verse rosettes use the authentic `QuranNumbers` glyph font (`marker_code_point`).
   - Authentic Android Ayah terminology: `تشغيل إلى…`, `إعدادات التلاوة`, `نطاق التلاوة`, `بداية النطاق`, `نهاية النطاق`, `التكرار`, `تكرار الآية`, `تكرار النطاق`, `نهاية الصفحة`, `نهاية السورة`, `تلاوة مستمرة`.
2. **Mushaf Editions & Rendering (`MushafView.tsx`, `mushafImageCache.ts`, `pageCache.ts`, `quran_repo.rs`):**
   - **Two Mushaf Editions (`settings.mushaf_layout`):**
     - **`king_abdullah` (default, bundled — Ayah's New Madani 1421H–1441H):** Compact 15-line Mushaf grid (`1440 / 2400` page ratio) compositing all 15 `1440 × 232` line PNGs onto a single `<canvas>` per page (`MushafPageCanvas`, logical `1440 × 2472` spanning `top: -1.5%; height: 103%`). Separate `verse_marker` rosettes sized via CSS container queries (`cqw`), `chapter_header` banners on empty lines whose chapter has verses on that page, and `quarterMarkers.json` star tinting.
     - **`king_fahd_1405` (on-demand download from GitHub `assets-v1` — Classic Madani 1405H):** Full-page `1920 × 3106` pure-black true-alpha anti-aliased PNGs (`1920 / 3106` ratio, matching Ayah's native alpha-channel PNG format so `source-in` ink tinting stays razor-sharp without bold halos) served via `ayah://king-fahd-1405/{page}.png` and rendered onto a single `<canvas>` (`KingFahdPageCanvas`). Backed by `Madani1405Overlay` (`madani_1405.db`), which remaps the 25 shifted page boundaries (56 verses) and Quarter 239 (`100:9`, p. 599 vs p. 600), supplies exact per-line highlight boxes (`top_y`/`bottom_y`), baked-in Surah calligraphy title boxes (respecting the optional `coloredChapterHeaders` toggle via canvas `source-atop`), quarter star (`۞`) boxes, and verse rosette centers for paper-backed bookmark/favorite badges. All Ayah features (audio timings, auto-page-turn, layout-agnostic `entries_for_verses` page Tafsir, bookmarks, favorites, notes, search, `.ayah` backups, Uthmanic text reflow) stay 100% consistent across switches.
   - Direct canvas tinting via `source-in` (`--ink-color` per theme) and clipped `source-atop` coloring for quarter stars (`۞`) and Surah titles — zero per-image CSS `filter`s and zero duplicate `mask-image` fetches.
   - `page_marker` footer is aligned **right on odd pages, left on even pages**.
   - Multi-row verse hover highlights all line segments of that verse together via zero-re-render DOM class toggling (`.mushaf-hl-hover`), restricted to mouse pointers (`pointerType === "mouse"`) so touch taps don't leave sticky hover states.
   - Sliding mounted spread window (`[prev, current, next]` with `aria-hidden` + `inert` on offscreen spreads, mirroring Android's `ViewPager2`) backed by a layout-keyed JS page cache (`pageCache.ts` + batch `get_pages`) and quantized Retina-aware `ImageBitmap` decoding (`mushafImageCache.ts`). Show `MushafPageSkeleton` only if a page isn't cached yet.
3. **Playback Rules (`AudioPlayerBar.tsx`, `TafsirPanel.tsx`, `PlaybackConfigDialog.tsx`):**
   - **Playback controls (Play/Pause, Stop, Prev/Next verse, Seek bar, Status) are ONLY visible and clickable when a track is active (`playingChapter != null`).**
   - **The ONLY way to start a track is via `استماع` (Play) or `تشغيل إلى…` (Play Until) after selecting a verse.** Neither `Space` nor `PlaybackConfigDialog` may start a track when idle.
   - Pressing download on an already-downloaded chapter must **not** interrupt playback — only show the toast `"هذه السورة محمّلة مسبقًا"`.
   - Reciter dropdown is grouped by `category`: `تلاوات` (`quran-hafs`), `التفسير الصوتي` (`ar`), `ترجمة إنجليزية` (`en`).
4. **Verse Context Menu, Tafsir & Text Selection (`VerseContextMenu.tsx`, `TafsirPanel.tsx`, `index.css`):**
   - Selecting a verse highlights it without auto-opening the Tafsir panel.
   - Right-clicking or long-touching (420ms) a verse opens `VerseContextMenu` (matching Android Ayah's grouped card menu: header with Surah:Verse, Favorite ★, Copy; Bookmarks card with primary slot + expandable `فاصل آخر…`; Playback card with `تلاوة` & `تشغيل إلى…`; Library card `المكتبة — التفسير ومعاني الكلمات` to open the Tafsir panel; Notes card `الملاحظات` with inline editor).
   - `TafsirPanel` shows only the multi-Tafsir picker/reorder drawer and formatted Tafsir entries (no verse action properties).
   - UI text and titles are `user-select: none` globally; **only Tafsir entry text** (and form inputs) is user-selectable.
5. **Full-Height Layout, Split Right/Left Controls & Auto-Hide (`router.tsx`, `Sidebar.tsx`, `TafsirPanel.tsx`):**
   - **No full-width top bar:** `<main>` occupies 100% of the vertical viewport height so Mushaf pages get maximum vertical space.
   - **Right controls (Index & Page Navigation):** When `Sidebar` is open, `آية` brand, collapse button, and the RTL page switcher (`>` `[page] / 604` `<`) live in `Sidebar`'s header. When `Sidebar` is closed, they appear in a compact floating pill anchored at `top-3 right-3` (`data-testid="floating-right-controls"`).
   - **Left controls (View Mode, Tafsir & Settings):** When `TafsirPanel` is open, the single/dual page toggle and Settings button (with update badge dot) live in `TafsirPanel`'s header alongside the close button. When `TafsirPanel` is closed, they appear with the `التفسير` toggle in a compact floating pill anchored at `top-3 left-3` (`data-testid="floating-left-controls"`).
   - **Auto-hide when idle:** Floating corner pills fade out after ~2.8s of inactivity and reappear on mouse movement, hover, page-input focus, top-edge touch, or background tap. Controlled by `"إخفاء أزرار الزوايا تلقائيًا"` in Settings (stored in `localStorage` under `ayah_pref_autohide_controls`, default `true`).
6. **Themes, Responsive Sidebars & Touch Support:**
   - Theme modes: `system` (`النظام`, live `prefers-color-scheme`), `light` (`نهاري`), `dark` (`ليلي`), `darker_night` (`ليلي داكن`).
   - Remember desktop sidebar open/closed preferences in `localStorage` (`ayah_pref_sidebar`, `ayah_pref_tafsir`); collapse into overlay drawers on narrow screens and restore desktop layout when maximized again.
   - When either overlay sidebar (`Sidebar` or `TafsirPanel`) opens in compact mode, the backdrop scrim **dims (`bg-black/45`) without blurring** (no `backdrop-blur`).
   - **RTL touch swipe** on `MushafView`: swipe right (`dx > 0`) → next page, swipe left (`dx < 0`) → previous page, with damped live drag feedback and synthetic click suppression.
   - Overlay sidebars support swipe-to-dismiss; `@media (pointer: coarse)` enlarges tap targets (`min-height: 42px`) and slider thumbs (`20×20px`).

---

## 4. Technical Gotchas & Platform Notes

- **WebKitGTK / GStreamer `<audio>` cannot play custom URI schemes (`ayah://`):**
  - `crates/ayah-desktop/src/lib.rs` spawns a lightweight loopback HTTP/1.1 server on `127.0.0.1:0` with full `206 Partial Content` Range support to serve locally downloaded MP3s (`http://127.0.0.1:<port>/audio-cache/{reciter}/{chapter:03}-{version}.mp3`). Do not switch local audio back to `ayah://`.
- **Windows WebView2 custom protocol origin:**
  - `assetBaseUrl()` in `src/lib/tauri.ts` returns `http://ayah.localhost` on Windows and `ayah://localhost` on Linux/macOS.
- **WebKitGTK streaming audio quirks (`AudioPlayerBar.tsx`):**
  - Streaming MP3s over HTTPS often report `duration = 0/NaN/Infinity` initially — always fall back to `track.end_time` from `audio.db`.
  - WebKitGTK resets `currentTime` to `0` on initial stream start — `pendingSeekRef` re-applies the target verse timestamp across `loadedmetadata`, `playing`, and `timeupdate`.
- **Page-turn performance conventions (keep intact):**
  - Keep `ayah://` registered via `register_asynchronous_uri_scheme_protocol` (never synchronous main-thread `std::fs::read`), backed by the Rust `PngLruCache` and `Cache-Control: public, max-age=31536000, immutable`.
  - Keep read IPC commands (`get_page`, `get_pages`, `get_tafsir`, `get_audio_stream`, `get_audio_download_status`) `async` via `spawn_blocking`, with `AppState.page_cache` caching immutable `MushafPageData`.
  - Do not query Tafsir when `TafsirPanel` is closed (`open === false`), do not fetch full Surah audio timings on page turns when audio is idle (use cached `get_audio_download_status`), and keep `Sidebar`'s scrollable list skipped when `hidden` while keeping `<AudioPlayerBar>` mounted so playback continues uninterrupted.
  - Keep Zustand selectors in `RootShell` and `ReaderPage` granular and persist `last_page` via debounced `saveLastPage()` so page turns never trigger unnecessary full-tree re-renders.
- **Native `<select>` on Linux GTK dark mode:**
  - Never use raw `<select>` — GTK renders white-on-white dropdowns in dark themes. Always use our themed `src/components/ui/select.tsx`.
- **Vite file watcher ignores (`vite.config.ts`):**
  - `server.watch.ignored` excludes `**/target/**`, `**/assets/quran-images/**`, `**/assets/qcf-fonts/**`, and `**/decompiled/**` to avoid inotify exhaustion during `tauri dev`.
- **Cargo build speed:**
  - Root `Cargo.toml` sets `[profile.dev.package."*"] debug = false; opt-level = 1` to keep incremental dev builds fast. Avoid switching between host shell and `nix-shell` in the same `target/` dir, as changing `CC`/`PKG_CONFIG_PATH` invalidates all crate caches.

---

## 5. Development, Testing & Packaging Commands

Make sure `$HOME/.cargo/bin` is on `PATH`.

### Development & Verification

```bash
# Run full desktop app with Vite HMR dev server
pnpm tauri dev

# Frontend type-check + production bundle
pnpm build

# Rust workspace check & unit/integration tests (8 tests in ayah-core)
cargo check --workspace
cargo test --workspace
```

### Testing & Automating the Running App with Tauri MCP (`tauri-mcp`)

Debug builds (`#[cfg(debug_assertions)]` in `crates/ayah-desktop/src/lib.rs`) automatically start `tauri-plugin-mcp-bridge` on `127.0.0.1:9223` (excluded from release builds). `src-tauri/tauri.conf.json` enables `"withGlobalTauri": true` and `src-tauri/capabilities/default.json` grants `"mcp-bridge:default"`.

> **Important:** Do **not** assume the app is already running. If `127.0.0.1:9223` is not listening, **start the app yourself** (e.g., `pnpm tauri dev` in the background, or `pnpm dev` + `./target/debug/ayah-desktop-app` when Rust hasn't changed), wait for port `9223` to come up, run your `tauri-mcp` checks, and stop both the session and any processes you started when finished.

```bash
# 1. Start the app yourself in dev mode (or run Vite + target/debug/ayah-desktop-app)
pnpm tauri dev

# 2. Connect a stateful automation session via the tauri-mcp CLI
tauri-mcp driver-session start --host 127.0.0.1 --port 9223

# 3. Inspect, interact, capture logs/screenshots, or invoke IPC commands
tauri-mcp webview-dom-snapshot --type accessibility --selector "main"
tauri-mcp webview-find-element --selector "[data-testid='floating-right-controls']" --json
tauri-mcp webview-interact --action click --selector "button[title='الفهرس']"
tauri-mcp webview-execute-js --script "return { w: window.innerWidth, h: window.innerHeight }"
tauri-mcp webview-screenshot --file-path /tmp/ayah-check.png
tauri-mcp read-logs --source console --lines 50
tauri-mcp manage-window --action resize --width 1400 --height 880

# 4. Always clean up the session when finished
tauri-mcp driver-session stop
```

> **Headless Linux note (no X11/Wayland display):** If `DISPLAY` and `WAYLAND_DISPLAY` are unset and `Xvfb` is unavailable, you can still launch the debug binary and run DOM/JS/IPC/console tests via GTK's `broadwayd`:
>
> ```bash
> broadwayd :5 &
> pnpm dev &
> GDK_BACKEND=broadway BROADWAY_DISPLAY=:5 WEBKIT_DISABLE_DMABUF_RENDERER=1 ./target/debug/ayah-desktop-app &
> ```
>
> Note that `broadwayd` without a connected browser client reports an unset DPI to WebKitGTK (causing negative `devicePixelRatio` / collapsed CSS `100vw` in screenshots), so use `broadwayd` for DOM, accessibility, JS state, console, and IPC verification, and a real display (or `Xvfb`) for visual pixel screenshots.

### Build Self-Contained Linux AppImage

> **Important on Ubuntu 24.04+ / 26.04+:** `NO_STRIP=true` is set in `build:linux` so `linuxdeploy`'s bundled `strip` does not fail on `.relr.dyn` sections.

```bash
pnpm build:linux
# Equivalent: NO_STRIP=true pnpm tauri build --bundles appimage
# Output: target/release/bundle/appimage/Ayah_0.1.0_amd64.AppImage
```

### Cross-Compile Windows Installer (NSIS `.exe`) from Linux

Requires `nsis`, `lld`, `llvm`, `clang` (`sudo apt-get install -y nsis lld llvm clang`), `rustup target add x86_64-pc-windows-msvc`, and `cargo install --locked cargo-xwin`:

```bash
pnpm build:windows
# Equivalent: pnpm tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis
# Output: target/x86_64-pc-windows-msvc/release/bundle/nsis/Ayah_0.1.0_x64-setup.exe
```

### Automated Signed Releases & In-App Updates

- Publishing a GitHub Release triggers `.github/workflows/release.yml`, which downloads the coupled Quran assets (`ayah-assets.tar.gz`) from the `assets-v1` prerelease, builds signed artifacts for Linux (`x86_64`, `aarch64`), Windows (`x86_64`, `aarch64` NSIS), and macOS (`universal`), and uploads them alongside `latest.json`. The `assets-v1` prerelease also hosts `king-fahd-1405.zip` for on-demand in-app download.
- Signing uses minisign (`pnpm tauri signer generate`) with `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` stored as GitHub Actions secrets, and the matching public key embedded in `src-tauri/tauri.conf.json`. Never commit `*.key` files.
