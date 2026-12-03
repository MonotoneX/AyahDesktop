<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="Ayah Desktop Icon" width="88" height="88" />

# آية | Ayah Desktop

**English · [العربية](README.ar.md)**

**The cross-platform desktop version of the mobile [Ayah](https://ayahapp.com/) Quran app (المصحف الشريف)**

Built with **Rust**, **Tauri v2**, and **React 19** for Linux, Windows, and macOS (both `x86_64` and `ARM64`), offering full **feature parity and data compatibility** with the mobile Ayah app.

[![Release](https://img.shields.io/github/v/release/MonotoneX/AyahDesktop?include_prereleases&style=flat-square&color=0e7c66&label=Release)](https://github.com/MonotoneX/AyahDesktop/releases)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-Workspace-DEA584?style=flat-square&logo=rust&logoColor=black)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Platforms](https://img.shields.io/badge/Platforms-Linux%20%7C%20Windows%20%7C%20macOS%20(x64%20%26%20ARM64)-1c8572?style=flat-square)](#download--install)

[Features](#feature-tour) · [Themes](#distraction-free-reading--themes) · [Download](#download--install) · [Architecture](#architecture) · [Development](#development--build) · [Credits](#credits)

<br />

<img src="docs/images/hero.png" alt="Ayah Desktop Light and Dark Madinah Mushaf Dual-Page Spread" width="100%" />

</div>

---

## Mobile App Parity & Compatibility

Ayah Desktop brings the complete experience of the mobile [Ayah](https://ayahapp.com/) app to desktop screens with full feature parity and cross-device compatibility:

- **Direct `.ayah` Backup Compatibility:** Export your `.ayah` backup from the mobile Ayah app and import it straight into Ayah Desktop (and vice versa) to carry over bookmarks, favorites, verse notes, and Khatmah progress.
- **Same Authentic Content & Library:** Uses the same 604-page Madinah Mushaf, 40 reciters, 249,000+ verse timings, and downloadable Tafsir catalog as the mobile app.
- **Familiar RTL Workflow:** Preserves the mobile app's Arabic terminology, 4-color bookmarks, verse context menu, Play Until (`تشغيل إلى…`), and Recitation Settings (`إعدادات التلاوة`), tailored for widescreen dual-page reading and keyboard navigation.

---

## Feature Tour

### Authentic Madinah Mushaf & Multi-Tafsir Study Workspace

<p align="center">
  <img src="docs/images/feature-workspace.png" alt="Ayah Desktop full workspace with Dual-Page Mushaf, Multi-Tafsir panel, and Index sidebar" width="100%" />
</p>

- **604-Page Madinah Mushaf:** Crisp 15-line calligraphy rendered at native aspect ratio with authentic Surah header banners, Quranic verse rosettes (`QuranNumbers`), favorite verse stars, alternating odd/even ornate page footers, and written Juz headers.
- **Flexible Reading Modes:** Switch effortlessly between **dual-page** and **single-page** spreads, adjust zoom and font scale, or toggle **Uthmanic reflow text mode** (`hafs_smart_08`).
- **Multi-Tafsir Library (`التفسير والفوائد`):** Read, download, and reorder multiple Tafsirs and translations simultaneously (including *المختصر*, *السعدي*, *ابن كثير*, *الطبري*, *البغوي*, *الإعراب*, *الصرف*, and *Saheeh International*) with teal Quranic phrase highlights, `emphases` formatting, and selectable text for copying notes.
- **Rich Verse Context Menu:** Right-click (or long-press on touch) any verse to toggle favorites, assign **4-color bookmarks**, add personal notes, copy verse text, open Tafsir, or start recitation directly from that verse.

---

### Verse-Synced Recitation & 40 Categorized Reciters

<p align="center">
  <img src="docs/images/feature-recitation.png" alt="Ayah Desktop live recitation with verse highlighting, audio player dock, and searchable reciter picker" width="100%" />
</p>

- **40 Reciters & Audio Tafsirs:** Searchable reciter selector organized into **Recitations** (`تلاوات`), **Audio Tafsir** (`التفسير الصوتي`), and **English Audio Translation** (`ترجمة إنجليزية`).
- **Real-Time Verse Highlighting:** Synchronized across 249,000+ verse timestamps (`audio.db`) with instant verse-to-verse seeking and smooth auto-pagination.
- **Stream or Download Offline:** Stream directly over HTTPS or download full Surahs with one click for instant offline playback via an embedded local HTTP Range server.
- **Precision Memorization & Listening Controls:**
  - **Play Until (`تشغيل إلى…`):** Stop automatically at the end of the page, end of the Surah, a custom target verse, or play continuously.
  - **Recitation Settings (`إعدادات التلاوة`):** Configure custom verse ranges (`نطاق التلاوة`), per-verse repeat counts (`تكرار الآية`), and full-range loops (`تكرار النطاق`).

---

### Instant Universal Arabic Search & RTL Index

<p align="center">
  <img src="docs/images/feature-search.png" alt="Ayah Desktop instant Arabic verse search with Surah and page results" width="100%" />
</p>

- **Always-Ready Search (`Ctrl+F`):** Diacritic-tolerant Arabic search across all 6,236 verses and 114 Surahs with instant Surah, verse, and page previews.
- **Complete Quranic Index:** Navigate cleanly across **Surahs** (`السور`), **Parts / Juz** (`الأجزاء`), **Bookmarks** (`الفواصل`), **Favorites** (`المفضلة`), **Notes** (`الملاحظات`), and your **Khatmah** (`الختمة`) reading plan.
- **Backup & Restore:** Export and import your bookmarks, favorites, notes, Khatmah progress, and preferences anytime with mobile-compatible `.ayah` backup files.

---

## Distraction-Free Reading & Themes

Ayah Desktop gives the Mushaf 100% of the vertical viewport with **no cluttered top toolbar**. When sidebars are collapsed, compact floating corner pills handle page navigation, view toggles, and settings, and **auto-hide** while you read.

Choose from four built-in themes: **System** (`النظام`), **Light** (`نهاري`), **Dark** (`ليلي`), and **Darker Night** (`ليلي داكن`).

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/theme-light.png" alt="Ayah Desktop Light Parchment Theme" width="100%" />
      <br />
      <sub><b>Light Mode (نهاري):</b> Warm parchment &amp; illuminated gold ornaments</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/theme-dark.png" alt="Ayah Desktop Dark Obsidian Theme" width="100%" />
      <br />
      <sub><b>Dark Mode (ليلي):</b> High-contrast obsidian slate &amp; emerald accents</sub>
    </td>
  </tr>
</table>

- **Responsive & Touch-Friendly:** Sidebars collapse into swipe-to-dismiss overlay drawers on narrower windows and restore your desktop workspace automatically when resized. Supports **RTL touch swipe** page turning on touchscreens.

---

## Download & Install

Pre-built signed binaries with **built-in in-app auto-updates** are published on the [GitHub Releases](https://github.com/MonotoneX/AyahDesktop/releases/latest) page:

| Platform | Package | Architectures |
| :--- | :--- | :--- |
| **Linux** | `.AppImage` / `.deb` | `x86_64`, `ARM64` (`aarch64`) |
| **Windows** | NSIS Installer (`-setup.exe`) | `x86_64`, `ARM64` (`aarch64`) |
| **macOS** | `.dmg` / `.app` | Apple Silicon (`aarch64`), Intel (`x86_64`) |

---

## Architecture

Ayah Desktop separates its pure-Rust data engine, Tauri backend, and React 19 UI cleanly across a Rust workspace:

```text
AyahDesktop/
├── crates/
│   ├── ayah-core/          # Pure Rust SQLite repos (Mushaf, Tafsir, 249k audio timings, user data, CDN)
│   └── ayah-desktop/       # Tauri backend (IPC commands, ayah:// protocol, loopback HTTP 206 audio server)
├── src-tauri/              # Thin Tauri v2 shell, window config, capabilities, icons, updater config
├── src/                    # Arabic RTL React 19 + Tailwind CSS v4 + TanStack Router + Zustand + Effect Atoms
├── assets/                 # Bundled SQLite databases, Arabic/Mushaf fonts, Tafsir catalog, Mushaf page PNGs
└── scripts/                # Asset extraction & database preparation scripts
```

| Layer | Technologies |
| :--- | :--- |
| **Desktop Shell & Backend** | Rust, Tauri v2, `rusqlite`, embedded loopback HTTP Range server, `tauri-plugin-updater` |
| **Frontend UI** | React 19 (React Compiler), TypeScript, Vite, Tailwind CSS v4, Lucide Icons |
| **State & Routing** | Effect Atoms (`@effect/atom-react`), Zustand, TanStack Router |
| **Typography** | Noto Naskh Arabic (UI), Hafs Smart Uthmanic, QuranNumbers & QuranTitles glyph fonts |

---

## Development & Build

### Prerequisites
- **Rust** (stable toolchain) & **Node.js 22+**
- On **Ubuntu / Debian Linux**, install Tauri v2 system dependencies (or enter `nix-shell`):

```bash
sudo apt install -y \
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2-dev patchelf libasound2-dev libssl-dev pkg-config
```

### Run Locally

```bash
# Install frontend dependencies
npm install

# Launch desktop app with Vite HMR
npx tauri dev
```

### Build & Test

```bash
# Type-check & build frontend bundle
npm run build

# Run Rust workspace checks & integration tests
cargo test --workspace

# Build self-contained Linux AppImage (native host or ARM64)
npm run build:linux
npm run build:linux:arm64

# Cross-compile Windows NSIS installers from Linux (requires cargo-xwin & nsis)
npm run build:windows
npm run build:windows:arm64
```

---

## Credits

Ayah Desktop is an unofficial desktop port inspired by and built for compatibility with the original **Ayah (آية)** mobile application. All credit for the original app design, curation, and Quranic experience goes to the Ayah team:

- **Original Ayah App:** [https://ayahapp.com/](https://ayahapp.com/)
