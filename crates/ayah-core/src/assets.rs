//! Bundled fonts, books catalog, and runtime asset directory discovery.

use std::path::{Path, PathBuf};

/// Embedded Noto Sans Arabic UI font (supports full Arabic shaping & bold weights).
pub const FONT_NOTO_SANS_ARABIC: &[u8] =
    include_bytes!("../../../assets/fonts/NotoSansArabic.ttf");

/// Embedded Ayah Uthmanic Hafs Quran font (`hafs_smart_08.ttf`).
pub const FONT_HAFS_SMART: &[u8] = include_bytes!("../../../assets/fonts/hafs_smart_08.ttf");

/// Embedded Ayah Mushaf verse-number ornament font (`quran_numbers.ttf`).
pub const FONT_QURAN_NUMBERS: &[u8] = include_bytes!("../../../assets/fonts/quran_numbers.ttf");

/// Embedded Ayah Mushaf Surah title calligraphy font (`quran_titles.ttf`).
pub const FONT_QURAN_TITLES: &[u8] = include_bytes!("../../../assets/fonts/quran_titles.ttf");

/// Embedded `books.json` Tafsir & Translation catalog.
pub const BOOKS_CATALOG_JSON: &str = include_str!("../../../assets/books/books.json");

/// Locates the `assets/` directory containing `databases/` and `quran-images/`.
///
/// Search order:
/// 1. `AYAH_ASSETS_DIR` environment variable
/// 2. `./assets` (current working directory)
/// 3. `<exe_dir>/assets` (packaged desktop bundle)
/// 4. `<exe_dir>/../Resources/assets` (macOS `.app` bundle)
/// 5. Workspace root relative to `CARGO_MANIFEST_DIR` (development runs)
pub fn locate_assets_dir() -> PathBuf {
    if let Ok(env_dir) = std::env::var("AYAH_ASSETS_DIR") {
        let p = PathBuf::from(env_dir);
        if p.exists() {
            return p;
        }
    }

    let cwd_assets = PathBuf::from("assets");
    if cwd_assets.join("databases").exists() {
        return cwd_assets;
    }

    if let Ok(appdir) = std::env::var("APPDIR") {
        let base = PathBuf::from(appdir);
        for rel in [
            "usr/lib/Ayah/assets",
            "usr/lib/ayah-desktop-app/assets",
            "usr/share/Ayah/assets",
        ] {
            let candidate = base.join(rel);
            if candidate.join("databases").exists() {
                return candidate;
            }
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for rel in [
                "assets",
                "../lib/Ayah/assets",
                "../lib/ayah-desktop-app/assets",
                "../Resources/assets",
            ] {
                let candidate = dir.join(rel);
                if candidate.join("databases").exists() {
                    return candidate;
                }
            }
        }
    }

    // Fallback for `cargo run` / `cargo test` from inside a workspace member crate
    let manifest_assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets");
    if manifest_assets.join("databases").exists() {
        return manifest_assets;
    }

    cwd_assets
}

/// Returns the platform-appropriate user data directory for AyahDesktop
/// (stores user SQLite DB, downloaded Tafsir books, and cached MP3 audio).
pub fn user_data_dir() -> PathBuf {
    if let Some(proj) = directories::ProjectDirs::from("com", "ayah", "AyahDesktop") {
        let dir = proj.data_dir().to_path_buf();
        let _ = std::fs::create_dir_all(&dir);
        return dir;
    }
    let fallback = PathBuf::from(".ayah-data");
    let _ = std::fs::create_dir_all(&fallback);
    fallback
}

/// Returns the directory used to store downloaded MP3 audio files.
///
/// Honors the `AYAH_AUDIO_DIR` environment variable when set and non-empty;
/// otherwise defaults to `<user_data_dir>/audio`.
pub fn audio_cache_dir() -> PathBuf {
    let dir = resolve_audio_cache_dir(std::env::var("AYAH_AUDIO_DIR").ok().as_deref());
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn resolve_audio_cache_dir(env_override: Option<&str>) -> PathBuf {
    env_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| user_data_dir().join("audio"))
}

/// Path to a specific Mushaf line PNG (`assets/quran-images/{page}/{line_1_based}.png`).
pub fn mushaf_line_image_path(assets_dir: &Path, page_number: i32, line_1_based: i32) -> PathBuf {
    assets_dir
        .join("quran-images")
        .join(page_number.to_string())
        .join(format!("{line_1_based}.png"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_audio_cache_dir_respects_env_override() {
        assert_eq!(
            resolve_audio_cache_dir(Some("/tmp/custom-ayah-audio")),
            PathBuf::from("/tmp/custom-ayah-audio")
        );
        assert_eq!(
            resolve_audio_cache_dir(Some("  /tmp/trimmed-audio  ")),
            PathBuf::from("/tmp/trimmed-audio")
        );
        assert_eq!(resolve_audio_cache_dir(Some("")), user_data_dir().join("audio"));
        assert_eq!(
            resolve_audio_cache_dir(Some("   ")),
            user_data_dir().join("audio")
        );
        assert_eq!(resolve_audio_cache_dir(None), user_data_dir().join("audio"));
    }
}
