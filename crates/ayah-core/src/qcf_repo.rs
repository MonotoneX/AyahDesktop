use std::collections::BTreeMap;
use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OpenFlags};

use crate::models::{QcfLine, QcfPageData, QcfVersion, QcfWord};

/// Read-only repository backed by `assets/databases/qcf.db`.
pub struct QcfRepository {
    conn: Connection,
}

impl QcfRepository {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        let path = db_path.as_ref();
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open QCF database at {}", path.display()))?;
        Ok(Self { conn })
    }

    /// Loads the per-line QCF glyph layout for a given version (`v1` or `v2`) and page (`1..=604`).
    pub fn get_page(&self, version: QcfVersion, page_number: i32) -> Result<QcfPageData> {
        let page_num = page_number.clamp(1, 604);
        let ver_str = version.as_str();

        let mut words_by_line: BTreeMap<i32, Vec<QcfWord>> = BTreeMap::new();
        {
            let mut stmt = self.conn.prepare(
                "SELECT line_number, verse_id, chapter_number, verse_number, glyph_code, is_end
                 FROM qcf_words
                 WHERE version = ?1 AND page_number = ?2
                 ORDER BY line_number ASC, word_index ASC",
            )?;
            let rows = stmt.query_map(params![ver_str, page_num], |row| {
                Ok((
                    row.get::<_, i32>(0)?,
                    QcfWord {
                        verse_id: row.get(1)?,
                        chapter_number: row.get(2)?,
                        verse_number: row.get(3)?,
                        glyph_code: row.get(4)?,
                        is_end: row.get::<_, i32>(5)? != 0,
                    },
                ))
            })?;
            for item in rows {
                let (line_num, word) = item?;
                words_by_line.entry(line_num).or_default().push(word);
            }
        }

        let mut line_stmt = self.conn.prepare(
            "SELECT line_number, line_type, chapter_number, is_centered
             FROM qcf_lines
             WHERE version = ?1 AND page_number = ?2
             ORDER BY line_number ASC",
        )?;
        let lines = line_stmt
            .query_map(params![ver_str, page_num], |row| {
                let line_number: i32 = row.get(0)?;
                let line_type: String = row.get(1)?;
                let chapter_number: Option<i32> = row.get(2)?;
                let is_centered: bool = row.get::<_, i32>(3)? != 0;
                Ok((line_number, line_type, chapter_number, is_centered))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(|(line_number, line_type, chapter_number, is_centered)| {
                let words = words_by_line.remove(&line_number).unwrap_or_default();
                QcfLine {
                    line_number,
                    line_type,
                    chapter_number,
                    is_centered,
                    words,
                }
            })
            .collect();

        Ok(QcfPageData {
            version,
            page_number: page_num,
            lines,
        })
    }
}
