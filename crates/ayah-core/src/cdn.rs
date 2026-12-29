use std::io::Cursor;
use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use reqwest::Client;
use serde::Serialize;
use tokio::io::AsyncWriteExt;

use crate::assets::{is_king_fahd_1405_installed, king_fahd_1405_db_path};
use crate::models::BookType;

pub const BOOKS_CDN_BASE: &str = "https://cdn.ayah.app/books";
pub const AUDIO_CDN_BASE: &str = "https://audio.ayah.app";
/// Official AyahDesktop GitHub release URL hosting the on-demand King Fahd 1405H Mushaf pack.
pub const KING_FAHD_1405_PACK_URL: &str =
    "https://github.com/MonotoneX/AyahDesktop/releases/download/assets-v1/king-fahd-1405.zip";

/// Streaming download/extraction progress payload for large optional asset packs.
#[derive(Debug, Clone, Serialize)]
pub struct DownloadProgress {
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
}

/// HTTP client for Ayah's static CDN endpoints (Tafsir `.db.zip` books and reciter `.mp3` tracks).
#[derive(Clone)]
pub struct CdnClient {
    http: Client,
}

impl Default for CdnClient {
    fn default() -> Self {
        Self::new()
    }
}

impl CdnClient {
    pub fn new() -> Self {
        let http = Client::builder()
            .user_agent("AyahDesktop/0.1")
            .build()
            .expect("Failed to build reqwest HTTP client");
        Self { http }
    }

    /// Builds the official Ayah CDN URL for a downloadable Tafsir/Translation `.db.zip`.
    /// Matches `p174r3/l.java`: `https://cdn.ayah.app/books/{id}/{id}-{date}.db.zip`.
    pub fn book_download_url(book: &BookType) -> String {
        format!("{BOOKS_CDN_BASE}/{0}/{0}-{1}.db.zip", book.id, book.date)
    }

    /// Builds the local/CDN filename for a Surah MP3 track: `{chapter:03}-{version}.mp3`.
    pub fn audio_track_filename(chapter_number: i32, version: i32) -> String {
        format!("{chapter_number:03}-{version}.mp3")
    }

    /// Builds the official Ayah CDN URL for a Surah MP3 track.
    /// Matches `J0/C0280d0.java`: `https://audio.ayah.app/{reciterId}/{chapter:03}-{version}.mp3`.
    pub fn audio_track_url(reciter_id: &str, chapter_number: i32, version: i32) -> String {
        format!(
            "{AUDIO_CDN_BASE}/{reciter_id}/{}",
            Self::audio_track_filename(chapter_number, version)
        )
    }

    /// Downloads and extracts a Tafsir SQLite database into `dest_dir/{book.id}.db`.
    pub async fn download_book(&self, book: &BookType, dest_dir: &Path) -> Result<PathBuf> {
        tokio::fs::create_dir_all(dest_dir).await?;
        let url = Self::book_download_url(book);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .with_context(|| format!("Failed to fetch book from {url}"))?
            .error_for_status()
            .with_context(|| format!("CDN returned error for {url}"))?;

        let bytes = resp.bytes().await?;
        let dest_path = dest_dir.join(format!("{}.db", book.id));
        let dest_clone = dest_path.clone();

        tokio::task::spawn_blocking(move || -> Result<()> {
            let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
            for i in 0..archive.len() {
                let mut entry = archive.by_index(i)?;
                if entry.name().ends_with(".db") {
                    let mut out = std::fs::File::create(&dest_clone)?;
                    std::io::copy(&mut entry, &mut out)?;
                    return Ok(());
                }
            }
            Err(anyhow!("No .db file found inside downloaded book archive"))
        })
        .await??;

        Ok(dest_path)
    }

    /// Downloads (or returns cached) Surah MP3 file in `cache_dir/{reciter_id}/{chapter:03}-{version}.mp3`.
    pub async fn ensure_audio_cached(
        &self,
        reciter_id: &str,
        chapter_number: i32,
        version: i32,
        cache_dir: &Path,
    ) -> Result<PathBuf> {
        let reciter_dir = cache_dir.join(reciter_id);
        let file_name = Self::audio_track_filename(chapter_number, version);
        let file_path = reciter_dir.join(&file_name);
        if file_path.exists() {
            return Ok(file_path);
        }

        tokio::fs::create_dir_all(&reciter_dir).await?;
        let url = Self::audio_track_url(reciter_id, chapter_number, version);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .with_context(|| format!("Failed to download audio from {url}"))?
            .error_for_status()
            .with_context(|| format!("Audio CDN error for {url}"))?;

        let bytes = resp.bytes().await?;
        let tmp_path = reciter_dir.join(format!("{file_name}.part"));
        tokio::fs::write(&tmp_path, &bytes).await?;
        tokio::fs::rename(&tmp_path, &file_path).await?;
        Ok(file_path)
    }

    /// Streams and extracts the King Fahd 1405H Mushaf pack (`king-fahd-1405.zip`) from GitHub
    /// Releases into `dest_dir`, reporting download and extraction progress via `on_progress`.
    pub async fn download_king_fahd_1405<F>(
        &self,
        dest_dir: &Path,
        mut on_progress: F,
    ) -> Result<()>
    where
        F: FnMut(DownloadProgress) + Send + 'static,
    {
        tokio::fs::create_dir_all(dest_dir).await?;
        let tmp_zip = dest_dir.join("king-fahd-1405.zip.part");

        let url = std::env::var("AYAH_KING_FAHD_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| KING_FAHD_1405_PACK_URL.to_string());

        let mut resp = self
            .http
            .get(&url)
            .send()
            .await
            .with_context(|| format!("فشل الاتصال بالخادم لتحميل مصحف الملك فهد: {url}"))?
            .error_for_status()
            .with_context(|| format!("تعذر تحميل ملفات مصحف الملك فهد من {url}"))?;

        let total_bytes = resp.content_length();
        let mut downloaded_bytes: u64 = 0;
        let mut last_emitted_pct: i16 = -1;

        on_progress(DownloadProgress {
            phase: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
        });

        {
            let mut file = tokio::fs::File::create(&tmp_zip).await?;
            while let Some(chunk) = resp.chunk().await? {
                file.write_all(&chunk).await?;
                downloaded_bytes += chunk.len() as u64;
                let pct = total_bytes
                    .filter(|&t| t > 0)
                    .map(|t| ((downloaded_bytes.saturating_mul(90)) / t).min(90) as u8)
                    .unwrap_or(0);
                if pct as i16 != last_emitted_pct {
                    last_emitted_pct = pct as i16;
                    on_progress(DownloadProgress {
                        phase: "downloading".to_string(),
                        downloaded_bytes,
                        total_bytes,
                        percent: pct,
                    });
                }
            }
            file.flush().await?;
        }

        on_progress(DownloadProgress {
            phase: "extracting".to_string(),
            downloaded_bytes,
            total_bytes,
            percent: 92,
        });

        let dest_owned = dest_dir.to_path_buf();
        let zip_owned = tmp_zip.clone();
        let extract_result = tokio::task::spawn_blocking(move || -> Result<()> {
            let file = std::fs::File::open(&zip_owned)?;
            let mut archive = zip::ZipArchive::new(file)?;
            let pages_dir = dest_owned.join("pages");
            std::fs::create_dir_all(&pages_dir)?;

            for i in 0..archive.len() {
                let mut entry = archive.by_index(i)?;
                let name = entry.name().to_string();
                if name.contains("..") {
                    continue;
                }
                if name == "pack_v2.json" {
                    let meta_tmp = dest_owned.join("pack_v2.json.part");
                    let mut out = std::fs::File::create(&meta_tmp)?;
                    std::io::copy(&mut entry, &mut out)?;
                    drop(out);
                    std::fs::rename(&meta_tmp, dest_owned.join("pack_v2.json"))?;
                } else if name == "madani_1405.db" {
                    let db_tmp = dest_owned.join("madani_1405.db.part");
                    let mut out = std::fs::File::create(&db_tmp)?;
                    std::io::copy(&mut entry, &mut out)?;
                    drop(out);
                    std::fs::rename(&db_tmp, king_fahd_1405_db_path(&dest_owned))?;
                } else if let Some(file_name) = name.strip_prefix("pages/") {
                    if !file_name.is_empty()
                        && !file_name.contains('/')
                        && file_name.ends_with(".png")
                    {
                        let out_path = pages_dir.join(file_name);
                        let mut out = std::fs::File::create(&out_path)?;
                        std::io::copy(&mut entry, &mut out)?;
                    }
                }
            }

            if !is_king_fahd_1405_installed(&dest_owned) {
                return Err(anyhow!(
                    "الأرشيف المحمّل لا يحتوي على ملفات مصحف الملك فهد الكاملة"
                ));
            }
            Ok(())
        })
        .await;

        let _ = tokio::fs::remove_file(&tmp_zip).await;
        extract_result??;

        on_progress(DownloadProgress {
            phase: "ready".to_string(),
            downloaded_bytes,
            total_bytes,
            percent: 100,
        });

        Ok(())
    }
}
