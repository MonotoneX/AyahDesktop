use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OpenFlags};

use crate::models::{Reciter, Timing, Track};

/// Read-only repository backed by `assets/databases/audio.db`.
pub struct AudioRepository {
    conn: Connection,
}

impl AudioRepository {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        let path = db_path.as_ref();
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open audio database at {}", path.display()))?;
        Ok(Self { conn })
    }

    /// Lists all public reciters ordered by Arabic title.
    pub fn list_reciters(&self) -> Result<Vec<Reciter>> {
        let mut stmt = self.conn.prepare(
            "SELECT reciter_id, is_private, category, ar_title, en_title,
                    ar_subtitle, en_subtitle, ar_info, en_info, searchable_text
             FROM reciters
             WHERE is_private = 0
             ORDER BY ar_title ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Reciter {
                reciter_id: row.get(0)?,
                is_private: row.get::<_, i32>(1)? != 0,
                category: row.get(2)?,
                ar_title: row.get(3)?,
                en_title: row.get(4)?,
                ar_subtitle: row.get(5)?,
                en_subtitle: row.get(6)?,
                ar_info: row.get(7)?,
                en_info: row.get(8)?,
                searchable_text: row.get(9)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Looks up a reciter's track metadata for a specific Surah.
    pub fn get_track(&self, reciter_id: &str, chapter_number: i32) -> Result<Option<Track>> {
        let mut stmt = self.conn.prepare(
            "SELECT track_id, reciter_id, chapter_number, version, start_time, end_time
             FROM tracks
             WHERE reciter_id = ?1 AND chapter_number = ?2
             LIMIT 1",
        )?;
        let mut rows = stmt.query_map(params![reciter_id, chapter_number], |row| {
            Ok(Track {
                track_id: row.get(0)?,
                reciter_id: row.get(1)?,
                chapter_number: row.get(2)?,
                version: row.get(3)?,
                start_time: row.get(4)?,
                end_time: row.get(5)?,
            })
        })?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    /// Loads ordered verse start timestamps for a Surah track.
    pub fn get_timings(&self, track_id: &str) -> Result<Vec<Timing>> {
        let mut stmt = self.conn.prepare(
            "SELECT verse_id, start_time
             FROM timings
             WHERE track_id = ?1
             ORDER BY start_time ASC",
        )?;
        let rows = stmt.query_map([track_id], |row| {
            Ok(Timing {
                verse_id: row.get(0)?,
                start_time: row.get(1)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Resolves which `verse_id` is currently being recited at `position_secs`.
    pub fn verse_at_position(timings: &[Timing], position_secs: f64) -> Option<i32> {
        let mut active = None;
        for t in timings {
            if t.start_time <= position_secs + 0.05 {
                active = Some(t.verse_id);
            } else {
                break;
            }
        }
        active
    }
}
