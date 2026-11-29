use std::path::Path;

use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection};

use crate::models::{
    AppSettings, BackupData, BackupFavorite, BackupNote, Bookmark, BookmarkColor, Favorite,
    KhatmahPlan, Note,
};

/// Local SQLite repository for user state: favorites, notes, bookmarks, khatmah, and settings.
/// Table schemas for `favorites` and `notes` mirror Ayah Android's Room `AyahDatabase`.
pub struct UserRepository {
    conn: Connection,
}

impl UserRepository {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        let path = db_path.as_ref();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)
            .with_context(|| format!("Failed to open user database at {}", path.display()))?;
        let repo = Self { conn };
        repo.migrate()?;
        Ok(repo)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let repo = Self { conn };
        repo.migrate()?;
        Ok(repo)
    }

    fn migrate(&self) -> Result<()> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS favorites (
                _id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                ayah_id INTEGER NOT NULL UNIQUE,
                timestamp INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notes (
                _id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                ayah_id INTEGER NOT NULL UNIQUE,
                note TEXT NOT NULL,
                timestamp INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS bookmarks (
                color TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                verse_id INTEGER NOT NULL,
                page_number INTEGER NOT NULL,
                chapter_number INTEGER NOT NULL,
                verse_number INTEGER NOT NULL,
                timestamp INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS kv_store (
                key TEXT PRIMARY KEY NOT NULL,
                value TEXT NOT NULL
            );
            ",
        )?;
        Ok(())
    }

    // ---- Favorites ----

    pub fn list_favorites(&self) -> Result<Vec<Favorite>> {
        let mut stmt = self
            .conn
            .prepare("SELECT ayah_id, timestamp FROM favorites ORDER BY timestamp DESC")?;
        let rows = stmt.query_map([], |row| {
            Ok(Favorite {
                ayah_id: row.get(0)?,
                timestamp: row.get(1)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    pub fn is_favorite(&self, ayah_id: i32) -> Result<bool> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM favorites WHERE ayah_id = ?1",
            [ayah_id],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn toggle_favorite(&self, ayah_id: i32) -> Result<bool> {
        if self.is_favorite(ayah_id)? {
            self.conn
                .execute("DELETE FROM favorites WHERE ayah_id = ?1", [ayah_id])?;
            Ok(false)
        } else {
            let now = Utc::now().timestamp();
            self.conn.execute(
                "INSERT OR REPLACE INTO favorites (ayah_id, timestamp) VALUES (?1, ?2)",
                params![ayah_id, now],
            )?;
            Ok(true)
        }
    }

    // ---- Notes ----

    pub fn list_notes(&self) -> Result<Vec<Note>> {
        let mut stmt = self
            .conn
            .prepare("SELECT ayah_id, note, timestamp FROM notes ORDER BY timestamp DESC")?;
        let rows = stmt.query_map([], |row| {
            Ok(Note {
                ayah_id: row.get(0)?,
                note: row.get(1)?,
                timestamp: row.get(2)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    pub fn get_note(&self, ayah_id: i32) -> Result<Option<Note>> {
        let mut stmt = self
            .conn
            .prepare("SELECT ayah_id, note, timestamp FROM notes WHERE ayah_id = ?1")?;
        let mut rows = stmt.query_map([ayah_id], |row| {
            Ok(Note {
                ayah_id: row.get(0)?,
                note: row.get(1)?,
                timestamp: row.get(2)?,
            })
        })?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    pub fn save_note(&self, ayah_id: i32, text: &str) -> Result<()> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            self.conn
                .execute("DELETE FROM notes WHERE ayah_id = ?1", [ayah_id])?;
        } else {
            let now = Utc::now().timestamp();
            self.conn.execute(
                "INSERT OR REPLACE INTO notes (ayah_id, note, timestamp) VALUES (?1, ?2, ?3)",
                params![ayah_id, trimmed, now],
            )?;
        }
        Ok(())
    }

    pub fn delete_note(&self, ayah_id: i32) -> Result<()> {
        self.conn
            .execute("DELETE FROM notes WHERE ayah_id = ?1", [ayah_id])?;
        Ok(())
    }

    // ---- Bookmarks ----

    pub fn list_bookmarks(&self) -> Result<Vec<Bookmark>> {
        let mut stmt = self.conn.prepare(
            "SELECT color, name, verse_id, page_number, chapter_number, verse_number, timestamp
             FROM bookmarks ORDER BY timestamp DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let color_str: String = row.get(0)?;
            Ok(Bookmark {
                color: BookmarkColor::from_str(&color_str),
                name: row.get(1)?,
                verse_id: row.get(2)?,
                page_number: row.get(3)?,
                chapter_number: row.get(4)?,
                verse_number: row.get(5)?,
                timestamp: row.get(6)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    pub fn set_bookmark(&self, bookmark: &Bookmark) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO bookmarks
             (color, name, verse_id, page_number, chapter_number, verse_number, timestamp)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                bookmark.color.as_str(),
                bookmark.name,
                bookmark.verse_id,
                bookmark.page_number,
                bookmark.chapter_number,
                bookmark.verse_number,
                bookmark.timestamp
            ],
        )?;
        Ok(())
    }

    pub fn remove_bookmark(&self, color: BookmarkColor) -> Result<()> {
        self.conn
            .execute("DELETE FROM bookmarks WHERE color = ?1", [color.as_str()])?;
        Ok(())
    }

    // ---- Khatmah ----

    pub fn load_khatmah(&self) -> Result<Option<KhatmahPlan>> {
        self.get_json("khatmah")
    }

    pub fn save_khatmah(&self, plan: &KhatmahPlan) -> Result<()> {
        self.set_json("khatmah", plan)
    }

    pub fn clear_khatmah(&self) -> Result<()> {
        self.conn
            .execute("DELETE FROM kv_store WHERE key = 'khatmah'", [])?;
        Ok(())
    }

    // ---- App Settings ----

    pub fn load_settings(&self) -> Result<AppSettings> {
        Ok(self.get_json("settings")?.unwrap_or_default())
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        self.set_json("settings", settings)
    }

    // ---- `.ayah` Backup Export / Import ----

    pub fn export_backup(&self) -> Result<BackupData> {
        let favorites = self
            .list_favorites()?
            .into_iter()
            .map(|f| BackupFavorite { ayah_id: f.ayah_id })
            .collect();
        let notes = self
            .list_notes()?
            .into_iter()
            .map(|n| BackupNote {
                ayah_id: n.ayah_id,
                note: n.note,
            })
            .collect();
        Ok(BackupData { favorites, notes })
    }

    pub fn import_backup(&self, data: &BackupData) -> Result<(usize, usize)> {
        let now = Utc::now().timestamp();
        let mut fav_count = 0;
        for fav in &data.favorites {
            self.conn.execute(
                "INSERT OR IGNORE INTO favorites (ayah_id, timestamp) VALUES (?1, ?2)",
                params![fav.ayah_id, now],
            )?;
            fav_count += 1;
        }
        let mut note_count = 0;
        for note in &data.notes {
            if !note.note.trim().is_empty() {
                self.conn.execute(
                    "INSERT OR REPLACE INTO notes (ayah_id, note, timestamp) VALUES (?1, ?2, ?3)",
                    params![note.ayah_id, note.note.trim(), now],
                )?;
                note_count += 1;
            }
        }
        Ok((fav_count, note_count))
    }

    fn get_json<T: serde::de::DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM kv_store WHERE key = ?1")?;
        let mut rows = stmt.query_map([key], |row| row.get::<_, String>(0))?;
        if let Some(val) = rows.next() {
            let raw = val?;
            let parsed = serde_json::from_str(&raw)?;
            Ok(Some(parsed))
        } else {
            Ok(None)
        }
    }

    fn set_json<T: serde::Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let raw = serde_json::to_string(value)?;
        self.conn.execute(
            "INSERT OR REPLACE INTO kv_store (key, value) VALUES (?1, ?2)",
            params![key, raw],
        )?;
        Ok(())
    }
}
