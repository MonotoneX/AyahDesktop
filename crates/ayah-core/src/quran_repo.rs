use std::collections::HashMap;
use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OpenFlags};

use crate::arabic::normalize_arabic;
use crate::models::{
    Bookmark, Chapter, ChapterHeader, MushafPageData, PageInfo, PageQuarterMarker, Part, Quarter,
    SearchResult, Verse, VerseHighlight,
};

/// Read-only repository backed by `assets/databases/quran.db`.
pub struct QuranRepository {
    conn: Connection,
    chapters_by_number: HashMap<i32, Chapter>,
}

impl QuranRepository {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        let path = db_path.as_ref();
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open Quran database at {}", path.display()))?;
        let mut repo = Self {
            conn,
            chapters_by_number: HashMap::with_capacity(114),
        };
        if let Ok(chapters) = repo.list_chapters() {
            for ch in chapters {
                repo.chapters_by_number.insert(ch.number, ch);
            }
        }
        Ok(repo)
    }

    /// Loads all 114 Suras ordered by chapter number.
    pub fn list_chapters(&self) -> Result<Vec<Chapter>> {
        let mut stmt = self.conn.prepare(
            "SELECT identifier, number, title, arabic_title, english_title, title_code_point,
                    is_meccan, searchable_text, searchable_keywords, start_page, verse_count
             FROM chapters
             ORDER BY number ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Chapter {
                identifier: row.get(0)?,
                number: row.get(1)?,
                title: row.get(2)?,
                arabic_title: row.get(3)?,
                english_title: row.get(4)?,
                title_code_point: row.get(5)?,
                is_meccan: row.get::<_, i32>(6)? != 0,
                searchable_text: row.get(7)?,
                searchable_keywords: row.get(8)?,
                start_page: row.get(9)?,
                verse_count: row.get(10)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    pub fn get_chapter(&self, number: i32) -> Result<Option<Chapter>> {
        let mut stmt = self.conn.prepare(
            "SELECT identifier, number, title, arabic_title, english_title, title_code_point,
                    is_meccan, searchable_text, searchable_keywords, start_page, verse_count
             FROM chapters WHERE number = ?1",
        )?;
        let mut rows = stmt.query_map([number], |row| {
            Ok(Chapter {
                identifier: row.get(0)?,
                number: row.get(1)?,
                title: row.get(2)?,
                arabic_title: row.get(3)?,
                english_title: row.get(4)?,
                title_code_point: row.get(5)?,
                is_meccan: row.get::<_, i32>(6)? != 0,
                searchable_text: row.get(7)?,
                searchable_keywords: row.get(8)?,
                start_page: row.get(9)?,
                verse_count: row.get(10)?,
            })
        })?;
        match rows.next() {
            Some(res) => Ok(Some(res?)),
            None => Ok(None),
        }
    }

    /// Loads all 30 Juz (Parts).
    pub fn list_parts(&self) -> Result<Vec<Part>> {
        let mut stmt = self.conn.prepare(
            "SELECT identifier, number, arabic_title, english_title, start_page, first_verse_id
             FROM parts ORDER BY number ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Part {
                identifier: row.get(0)?,
                number: row.get(1)?,
                arabic_title: row.get(2)?,
                english_title: row.get(3)?,
                start_page: row.get(4)?,
                first_verse_id: row.get(5)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Loads all 240 Hizb Quarters.
    pub fn list_quarters(&self) -> Result<Vec<Quarter>> {
        let mut stmt = self.conn.prepare(
            "SELECT identifier, hizb_number, hizb_fraction, arabic_title, english_title,
                    part_number, start_page, first_verse_id
             FROM quarters ORDER BY identifier ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Quarter {
                identifier: row.get(0)?,
                hizb_number: row.get(1)?,
                hizb_fraction: row.get(2)?,
                arabic_title: row.get(3)?,
                english_title: row.get(4)?,
                part_number: row.get(5)?,
                start_page: row.get(6)?,
                first_verse_id: row.get(7)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Loads all data needed to render a Mushaf page (1..=604).
    pub fn get_page(&self, page_number: i32) -> Result<MushafPageData> {
        let page_num = page_number.clamp(1, 604);
        let info: PageInfo = {
            let mut page_stmt = self.conn.prepare_cached(
                "SELECT number, is_right, part_number, quarter_id, chapter_numbers
                 FROM pages WHERE number = ?1",
            )?;
            page_stmt.query_row([page_num], |row| {
                let raw_chapters: String = row.get(4)?;
                let chapter_numbers: Vec<i32> =
                    serde_json::from_str(&raw_chapters).unwrap_or_default();
                Ok(PageInfo {
                    number: row.get(0)?,
                    is_right: row.get::<_, i32>(1)? != 0,
                    part_number: row.get(2)?,
                    quarter_id: row.get(3)?,
                    chapter_numbers,
                })
            })?
        };

        let mut chapters = Vec::with_capacity(info.chapter_numbers.len());
        for &ch_num in &info.chapter_numbers {
            if let Some(ch) = self.chapters_by_number.get(&ch_num) {
                chapters.push(ch.clone());
            } else if let Some(ch) = self.get_chapter(ch_num)? {
                chapters.push(ch);
            }
        }

        let chapter_headers = {
            let mut hdr_stmt = self.conn.prepare_cached(
                "SELECT page_number, chapter_number, line, center_x, center_y
                 FROM chapter_headers WHERE page_number = ?1 ORDER BY line ASC",
            )?;
            let out = hdr_stmt
                .query_map([page_num], |row| {
                    Ok(ChapterHeader {
                        page_number: row.get(0)?,
                        chapter_number: row.get(1)?,
                        line: row.get(2)?,
                        center_x: row.get(3)?,
                        center_y: row.get(4)?,
                        left_x: None,
                        top_y: None,
                        right_x: None,
                        bottom_y: None,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            out
        };

        let verses = {
            let mut v_stmt = self.conn.prepare_cached(
                "SELECT verse_id, human_readable_id, chapter_number, verse_number, page_number,
                        part_number, quarter_id, section_id, text, text_without_tashkil,
                        uthmanic_hafs_text, hafs_smart_text, searchable_text,
                        marker_line, marker_x, marker_y, marker_code_point
                 FROM verses WHERE page_number = ?1 ORDER BY verse_id ASC",
            )?;
            let out = v_stmt
                .query_map([page_num], map_verse_row)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            out
        };

        let highlights = {
            let mut hl_stmt = self.conn.prepare_cached(
                "SELECT verse_id, page_number, line, left_x, right_x
                 FROM verse_highlights WHERE page_number = ?1 ORDER BY line ASC, right_x DESC",
            )?;
            let out = hl_stmt
                .query_map([page_num], |row| {
                    Ok(VerseHighlight {
                        verse_id: row.get(0)?,
                        page_number: row.get(1)?,
                        line: row.get(2)?,
                        left_x: row.get(3)?,
                        right_x: row.get(4)?,
                        top_y: None,
                        bottom_y: None,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            out
        };

        Ok(MushafPageData {
            info,
            chapters,
            chapter_headers,
            verses,
            highlights,
            quarter_marker: None,
        })
    }

    pub fn get_verse(&self, verse_id: i32) -> Result<Option<Verse>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT verse_id, human_readable_id, chapter_number, verse_number, page_number,
                    part_number, quarter_id, section_id, text, text_without_tashkil,
                    uthmanic_hafs_text, hafs_smart_text, searchable_text,
                    marker_line, marker_x, marker_y, marker_code_point
             FROM verses WHERE verse_id = ?1",
        )?;
        let mut rows = stmt.query_map([verse_id], map_verse_row)?;
        match rows.next() {
            Some(res) => Ok(Some(res?)),
            None => Ok(None),
        }
    }

    pub fn get_verse_by_ref(
        &self,
        chapter_number: i32,
        verse_number: i32,
    ) -> Result<Option<Verse>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT verse_id, human_readable_id, chapter_number, verse_number, page_number,
                    part_number, quarter_id, section_id, text, text_without_tashkil,
                    uthmanic_hafs_text, hafs_smart_text, searchable_text,
                    marker_line, marker_x, marker_y, marker_code_point
             FROM verses WHERE chapter_number = ?1 AND verse_number = ?2
             LIMIT 1",
        )?;
        let mut rows = stmt.query_map(params![chapter_number, verse_number], map_verse_row)?;
        match rows.next() {
            Some(res) => Ok(Some(res?)),
            None => Ok(None),
        }
    }

    pub fn get_verses_by_ids(&self, ids: &[i32]) -> Result<Vec<Verse>> {
        let mut out = Vec::with_capacity(ids.len());
        for &id in ids {
            if let Some(v) = self.get_verse(id)? {
                out.push(v);
            }
        }
        Ok(out)
    }

    /// Hit-tests a click at `(line 0..14, norm_x 0.0..1.0)` on a Mushaf page to find the `verse_id`.
    pub fn hit_test_verse(highlights: &[VerseHighlight], line: i32, norm_x: f32) -> Option<i32> {
        highlights
            .iter()
            .find(|h| h.line == line && norm_x >= h.left_x && norm_x <= h.right_x)
            .map(|h| h.verse_id)
    }

    /// Full-text Arabic search across all 6,236 verses (insensitive to tashkil and alef/hamza variants).
    pub fn search_verses(&self, query: &str, limit: usize) -> Result<Vec<SearchResult>> {
        let normalized = normalize_arabic(query);
        if normalized.is_empty() {
            return Ok(Vec::new());
        }

        // First try fast SQL LIKE on searchable_text / text_without_tashkil
        let like_pattern = format!("%{}%", normalized);
        let mut stmt = self.conn.prepare(
            "SELECT v.verse_id, v.chapter_number, c.arabic_title, v.verse_number,
                    v.page_number, v.text, v.searchable_text, v.text_without_tashkil
             FROM verses v
             JOIN chapters c ON c.number = v.chapter_number
             WHERE v.searchable_text LIKE ?1 OR v.text_without_tashkil LIKE ?1
             ORDER BY v.verse_id ASC
             LIMIT ?2",
        )?;
        let mut results: Vec<SearchResult> = stmt
            .query_map(params![like_pattern, limit as i64], |row| {
                Ok(SearchResult {
                    verse_id: row.get(0)?,
                    chapter_number: row.get(1)?,
                    chapter_arabic_title: row.get(2)?,
                    verse_number: row.get(3)?,
                    page_number: row.get(4)?,
                    text: row.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        // Fallback normalized scan if user typed hamza/taa-marbuta variations not in searchable_text
        if results.is_empty() {
            let mut all_stmt = self.conn.prepare(
                "SELECT v.verse_id, v.chapter_number, c.arabic_title, v.verse_number,
                        v.page_number, v.text, v.text_without_tashkil
                 FROM verses v
                 JOIN chapters c ON c.number = v.chapter_number
                 ORDER BY v.verse_id ASC",
            )?;
            let rows = all_stmt.query_map([], |row| {
                Ok((
                    row.get::<_, i32>(0)?,
                    row.get::<_, i32>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i32>(3)?,
                    row.get::<_, i32>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                ))
            })?;
            for row in rows {
                let (verse_id, chapter_number, chapter_arabic_title, verse_number, page_number, text, plain) = row?;
                if normalize_arabic(&plain).contains(&normalized) {
                    results.push(SearchResult {
                        verse_id,
                        chapter_number,
                        chapter_arabic_title,
                        verse_number,
                        page_number,
                        text,
                    });
                    if results.len() >= limit {
                        break;
                    }
                }
            }
        }

        Ok(results)
    }
}

fn map_verse_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Verse> {
    Ok(Verse {
        verse_id: row.get(0)?,
        human_readable_id: row.get(1)?,
        chapter_number: row.get(2)?,
        verse_number: row.get(3)?,
        page_number: row.get(4)?,
        part_number: row.get(5)?,
        quarter_id: row.get(6)?,
        section_id: row.get(7)?,
        text: row.get(8)?,
        text_without_tashkil: row.get(9)?,
        uthmanic_hafs_text: row.get(10)?,
        hafs_smart_text: row.get(11)?,
        searchable_text: row.get(12)?,
        marker_line: row.get(13)?,
        marker_x: row.get(14)?,
        marker_y: row.get(15)?,
        marker_code_point: row.get(16)?,
    })
}

/// Read-only overlay repository backed by `<user_data_dir>/mushaf/king_fahd_1405/madani_1405.db`.
///
/// Remaps page boundaries, highlight bounding rectangles, verse rosette centers, Surah header
/// calligraphy boxes, and quarter star boxes onto Ayah's canonical 6,236 verses so every feature
/// (audio, Tafsir, bookmarks, favorites, notes, search, khatmah) stays 100% consistent.
pub struct Madani1405Overlay {
    conn: Connection,
    verse_page_map: HashMap<i32, i32>,
    quarter_page_map: HashMap<i64, i32>,
}

impl Madani1405Overlay {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        let path = db_path.as_ref();
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| {
                format!(
                    "Failed to open King Fahd 1405H layout DB at {}",
                    path.display()
                )
            })?;

        let mut verse_page_map = HashMap::with_capacity(6236);
        {
            let mut stmt = conn.prepare("SELECT verse_id, page_number FROM verse_pages")?;
            let rows = stmt.query_map([], |row| Ok((row.get::<_, i32>(0)?, row.get::<_, i32>(1)?)))?;
            for r in rows {
                let (vid, p) = r?;
                verse_page_map.insert(vid, p);
            }
        }

        let mut quarter_page_map = HashMap::with_capacity(240);
        {
            let mut stmt = conn.prepare("SELECT identifier, start_page FROM quarters")?;
            let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i32>(1)?)))?;
            for r in rows {
                let (qid, p) = r?;
                quarter_page_map.insert(qid, p);
            }
        }

        Ok(Self {
            conn,
            verse_page_map,
            quarter_page_map,
        })
    }

    pub fn page_for_verse(&self, verse_id: i32) -> Option<i32> {
        self.verse_page_map.get(&verse_id).copied()
    }

    pub fn remap_verse(&self, verse: &mut Verse) {
        if let Some(p) = self.page_for_verse(verse.verse_id) {
            verse.page_number = p;
        }
    }

    pub fn remap_quarters(&self, quarters: &mut [Quarter]) {
        for q in quarters {
            if let Some(&p) = self.quarter_page_map.get(&q.identifier) {
                q.start_page = p;
            }
        }
    }

    pub fn remap_search_results(&self, results: &mut [SearchResult]) {
        for r in results {
            if let Some(p) = self.page_for_verse(r.verse_id) {
                r.page_number = p;
            }
        }
    }

    pub fn remap_bookmarks(&self, bookmarks: &mut [Bookmark]) {
        for bm in bookmarks {
            if let Some(p) = self.page_for_verse(bm.verse_id) {
                bm.page_number = p;
            }
        }
    }

    /// Returns ordered `verse_id`s appearing on a King Fahd 1405H page.
    pub fn verse_ids_on_page(&self, page_number: i32) -> Result<Vec<i32>> {
        let page_num = page_number.clamp(1, 604);
        let mut stmt = self.conn.prepare_cached(
            "SELECT verse_id FROM verse_pages WHERE page_number = ?1 ORDER BY verse_id ASC",
        )?;
        let rows = stmt
            .query_map([page_num], |row| row.get::<_, i32>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Builds complete renderable `MushafPageData` for a King Fahd 1405H page (1..=604).
    pub fn get_page(&self, base: &QuranRepository, page_number: i32) -> Result<MushafPageData> {
        let page_num = page_number.clamp(1, 604);

        let info: PageInfo = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT number, is_right, part_number, quarter_id, chapter_numbers
                 FROM pages WHERE number = ?1",
            )?;
            stmt.query_row([page_num], |row| {
                let raw_chapters: String = row.get(4)?;
                let chapter_numbers: Vec<i32> =
                    serde_json::from_str(&raw_chapters).unwrap_or_default();
                Ok(PageInfo {
                    number: row.get(0)?,
                    is_right: row.get::<_, i32>(1)? != 0,
                    part_number: row.get(2)?,
                    quarter_id: row.get(3)?,
                    chapter_numbers,
                })
            })?
        };

        let mut chapters = Vec::with_capacity(info.chapter_numbers.len());
        for &ch_num in &info.chapter_numbers {
            if let Some(ch) = base.chapters_by_number.get(&ch_num) {
                chapters.push(ch.clone());
            } else if let Some(ch) = base.get_chapter(ch_num)? {
                chapters.push(ch);
            }
        }

        let chapter_headers = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT page_number, chapter_number, line, left_x, top_y, right_x, bottom_y
                 FROM chapter_headers WHERE page_number = ?1 ORDER BY top_y ASC",
            )?;
            let out = stmt
                .query_map([page_num], |row| {
                    let lx: f32 = row.get(3)?;
                    let ty: f32 = row.get(4)?;
                    let rx: f32 = row.get(5)?;
                    let by: f32 = row.get(6)?;
                    Ok(ChapterHeader {
                        page_number: row.get(0)?,
                        chapter_number: row.get(1)?,
                        line: row.get(2)?,
                        center_x: (lx + rx) * 0.5,
                        center_y: (ty + by) * 0.5,
                        left_x: Some(lx),
                        top_y: Some(ty),
                        right_x: Some(rx),
                        bottom_y: Some(by),
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            out
        };

        let marker_map: HashMap<i32, (i32, f32, f32)> = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT verse_id, line, center_x, center_y
                 FROM verse_markers WHERE page_number = ?1",
            )?;
            let mut map = HashMap::new();
            let rows = stmt.query_map([page_num], |row| {
                Ok((
                    row.get::<_, i32>(0)?,
                    row.get::<_, i32>(1)?,
                    row.get::<_, f32>(2)?,
                    row.get::<_, f32>(3)?,
                ))
            })?;
            for r in rows {
                let (vid, line, cx, cy) = r?;
                map.insert(vid, (line, cx, cy));
            }
            map
        };

        let verse_ids = self.verse_ids_on_page(page_num)?;
        let mut verses = base.get_verses_by_ids(&verse_ids)?;
        for v in &mut verses {
            v.page_number = page_num;
            if let Some(&(line, cx, cy)) = marker_map.get(&v.verse_id) {
                v.marker_line = Some(line);
                v.marker_x = Some(cx);
                v.marker_y = Some(cy);
            }
        }

        let highlights = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT verse_id, page_number, line, left_x, right_x, top_y, bottom_y
                 FROM verse_highlights WHERE page_number = ?1 ORDER BY line ASC, right_x DESC",
            )?;
            let out = stmt
                .query_map([page_num], |row| {
                    Ok(VerseHighlight {
                        verse_id: row.get(0)?,
                        page_number: row.get(1)?,
                        line: row.get(2)?,
                        left_x: row.get(3)?,
                        right_x: row.get(4)?,
                        top_y: Some(row.get(5)?),
                        bottom_y: Some(row.get(6)?),
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            out
        };

        let quarter_marker = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT quarter_id, hizb_number, hizb_fraction, line, left_x, top_y, right_x, bottom_y
                 FROM quarter_markers WHERE page_number = ?1",
            )?;
            let mut rows = stmt.query_map([page_num], |row| {
                Ok(PageQuarterMarker {
                    quarter_id: row.get(0)?,
                    hizb_number: row.get(1)?,
                    hizb_fraction: row.get(2)?,
                    line: row.get(3)?,
                    left: row.get(4)?,
                    top: row.get(5)?,
                    right: row.get(6)?,
                    bottom: row.get(7)?,
                })
            })?;
            match rows.next() {
                Some(r) => Some(r?),
                None => None,
            }
        };

        Ok(MushafPageData {
            info,
            chapters,
            chapter_headers,
            verses,
            highlights,
            quarter_marker,
        })
    }
}
