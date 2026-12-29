use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use rusqlite::{Connection, OpenFlags};

use crate::assets::BOOKS_CATALOG_JSON;
use crate::models::{BookCategory, BookEntry, BookType, Emphasis};

/// Manages the Tafsir & Translation catalog and SQLite book databases.
pub struct TafsirRepository {
    bundled_db_dir: PathBuf,
    downloaded_books_dir: PathBuf,
    categories: Vec<BookCategory>,
}

impl TafsirRepository {
    pub fn new(bundled_db_dir: PathBuf, downloaded_books_dir: PathBuf) -> Result<Self> {
        let _ = std::fs::create_dir_all(&downloaded_books_dir);
        let categories: Vec<BookCategory> = serde_json::from_str(BOOKS_CATALOG_JSON)
            .context("Failed to parse bundled books.json catalog")?;
        Ok(Self {
            bundled_db_dir,
            downloaded_books_dir,
            categories,
        })
    }

    pub fn categories(&self) -> &[BookCategory] {
        &self.categories
    }

    pub fn all_books(&self) -> Vec<&BookType> {
        self.categories
            .iter()
            .flat_map(|c| c.books.iter())
            .collect()
    }

    pub fn find_book(&self, book_id: &str) -> Option<&BookType> {
        self.all_books().into_iter().find(|b| b.id == book_id)
    }

    /// Resolves the SQLite `.db` path for a book if bundled or downloaded.
    pub fn resolve_book_db_path(&self, book_id: &str) -> Option<PathBuf> {
        let downloaded = self.downloaded_books_dir.join(format!("{book_id}.db"));
        if downloaded.exists() {
            return Some(downloaded);
        }
        let bundled = self.bundled_db_dir.join(format!("{book_id}.db"));
        if bundled.exists() {
            return Some(bundled);
        }
        None
    }

    pub fn is_book_available(&self, book_id: &str) -> bool {
        self.resolve_book_db_path(book_id).is_some()
    }

    pub fn downloaded_books_dir(&self) -> &Path {
        &self.downloaded_books_dir
    }

    /// Queries Tafsir / Translation entries for a specific `verse_id`.
    pub fn entries_for_verse(&self, book_id: &str, verse_id: i32) -> Result<Vec<BookEntry>> {
        let Some(db_path) = self.resolve_book_db_path(book_id) else {
            return Ok(Vec::new());
        };
        let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open book DB {}", db_path.display()))?;
        let mut stmt = conn.prepare(
            "SELECT id, kind, text, emphases, chapterNumber, pageNumber, verseNumber, verseID
             FROM bookEntry
             WHERE verseID = ?1 AND kind != 'verse' AND kind != 'chapter' AND kind != 'basmalah'
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([verse_id], map_book_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Queries all Tafsir entries on a given Mushaf page (Ayah / King Abdullah pagination).
    pub fn entries_for_page(&self, book_id: &str, page_number: i32) -> Result<Vec<BookEntry>> {
        let Some(db_path) = self.resolve_book_db_path(book_id) else {
            return Ok(Vec::new());
        };
        let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open book DB {}", db_path.display()))?;
        let mut stmt = conn.prepare(
            "SELECT id, kind, text, emphases, chapterNumber, pageNumber, verseNumber, verseID
             FROM bookEntry
             WHERE pageNumber = ?1 AND kind != 'chapter' AND kind != 'basmalah'
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([page_number], map_book_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Queries all Tafsir entries matching an explicit list of `verse_id`s (layout-agnostic page query).
    pub fn entries_for_verses(&self, book_id: &str, verse_ids: &[i32]) -> Result<Vec<BookEntry>> {
        if verse_ids.is_empty() {
            return Ok(Vec::new());
        }
        let Some(db_path) = self.resolve_book_db_path(book_id) else {
            return Ok(Vec::new());
        };
        let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open book DB {}", db_path.display()))?;
        let placeholders = vec!["?"; verse_ids.len()].join(", ");
        let sql = format!(
            "SELECT id, kind, text, emphases, chapterNumber, pageNumber, verseNumber, verseID
             FROM bookEntry
             WHERE verseID IN ({placeholders}) AND kind != 'chapter' AND kind != 'basmalah'
             ORDER BY id ASC"
        );
        let mut stmt = conn.prepare(&sql)?;
        let params_iter = rusqlite::params_from_iter(verse_ids.iter());
        let rows = stmt.query_map(params_iter, map_book_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }
}

fn map_book_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<BookEntry> {
    let emphases_raw: Option<String> = row.get(3)?;
    let emphases: Vec<Emphasis> = emphases_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    Ok(BookEntry {
        id: row.get(0)?,
        kind: row.get(1)?,
        text: row.get(2)?,
        emphases,
        chapter_number: row.get(4)?,
        page_number: row.get(5)?,
        verse_number: row.get(6)?,
        verse_id: row.get(7)?,
    })
}
