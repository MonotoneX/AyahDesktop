use std::io::Cursor;
use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use reqwest::Client;

use crate::models::{BookType, QcfVersion};

pub const BOOKS_CDN_BASE: &str = "https://cdn.ayah.app/books";
pub const AUDIO_CDN_BASE: &str = "https://audio.ayah.app";
pub const QCF_FONTS_CDN_BASE: &str = "https://verses.quran.foundation/fonts/quran/hafs";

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

    /// Builds the official Ayah CDN URL for a Surah MP3 track.
    /// Matches `J0/C0280d0.java`: `https://audio.ayah.app/{reciterId}/{chapter:03}-{version}.mp3`.
    pub fn audio_track_url(reciter_id: &str, chapter_number: i32, version: i32) -> String {
        format!("{AUDIO_CDN_BASE}/{reciter_id}/{chapter_number:03}-{version}.mp3")
    }

    /// Builds the Quran Foundation CDN URL for a King Fahd Complex per-page QCF WOFF2 font.
    pub fn qcf_font_url(version: QcfVersion, page_number: i32) -> String {
        let ver = version.as_str();
        let page = page_number.clamp(1, 604);
        format!("{QCF_FONTS_CDN_BASE}/{ver}/woff2/p{page}.woff2")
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

    /// Downloads (or returns cached) Surah MP3 file in `cache_dir/{reciter_id}/{chapter:03}_{version}.mp3`.
    pub async fn ensure_audio_cached(
        &self,
        reciter_id: &str,
        chapter_number: i32,
        version: i32,
        cache_dir: &Path,
    ) -> Result<PathBuf> {
        let reciter_dir = cache_dir.join(reciter_id);
        let file_path = reciter_dir.join(format!("{chapter_number:03}_{version}.mp3"));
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
        let tmp_path = reciter_dir.join(format!("{chapter_number:03}_{version}.mp3.part"));
        tokio::fs::write(&tmp_path, &bytes).await?;
        tokio::fs::rename(&tmp_path, &file_path).await?;
        Ok(file_path)
    }

    /// Downloads (or returns cached) King Fahd Complex QCF WOFF2 font in
    /// `cache_dir/{version}/p{page}.woff2`, validating the `wOF2` header before caching.
    pub async fn ensure_qcf_font_cached(
        &self,
        version: QcfVersion,
        page_number: i32,
        cache_dir: &Path,
    ) -> Result<PathBuf> {
        let page = page_number.clamp(1, 604);
        let ver_dir = cache_dir.join(version.as_str());
        let file_path = ver_dir.join(format!("p{page}.woff2"));
        if file_path.exists() {
            return Ok(file_path);
        }

        tokio::fs::create_dir_all(&ver_dir).await?;
        let url = Self::qcf_font_url(version, page);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .with_context(|| format!("Failed to download QCF font from {url}"))?
            .error_for_status()
            .with_context(|| format!("QCF font CDN error for {url}"))?;

        let bytes = resp.bytes().await?;
        if bytes.len() < 4 || &bytes[..4] != b"wOF2" {
            return Err(anyhow!(
                "Invalid WOFF2 payload from {url} ({} bytes)",
                bytes.len()
            ));
        }

        let tmp_path = ver_dir.join(format!(
            "p{page}.woff2.{}.part",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        tokio::fs::write(&tmp_path, &bytes).await?;
        tokio::fs::rename(&tmp_path, &file_path).await?;
        Ok(file_path)
    }
}
