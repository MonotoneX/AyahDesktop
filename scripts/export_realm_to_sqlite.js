#!/usr/bin/env node
/**
 * Converts Ayah's bundled Realm databases (quran.realm, audio.realm)
 * into clean, indexed SQLite databases (quran.db, audio.db) for AyahDesktop.
 *
 * Usage:
 *   NODE_PATH=/tmp/realm-export/node_modules node scripts/export_realm_to_sqlite.js \
 *     <quran.realm> <audio.realm> <output_dir>
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const Realm = require('realm');
const Database = require('better-sqlite3');

const [, , quranRealmSrc, audioRealmSrc, outDir] = process.argv;
if (!quranRealmSrc || !audioRealmSrc || !outDir) {
  console.error('Usage: node export_realm_to_sqlite.js <quran.realm> <audio.realm> <output_dir>');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// Realm v23 files require a writable copy so Realm SDK can upgrade in-place
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayah-realm-'));
const quranRealmPath = path.join(tmpDir, 'quran.realm');
const audioRealmPath = path.join(tmpDir, 'audio.realm');
fs.copyFileSync(quranRealmSrc, quranRealmPath);
fs.copyFileSync(audioRealmSrc, audioRealmPath);

function exportQuran() {
  const dbPath = path.join(outDir, 'quran.db');
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

  const realm = new Realm({ path: quranRealmPath });
  const db = new Database(dbPath);
  db.pragma('journal_mode = OFF');
  db.pragma('synchronous = OFF');

  db.exec(`
    CREATE TABLE chapters (
      identifier INTEGER PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      title TEXT NOT NULL,
      arabic_title TEXT NOT NULL,
      english_title TEXT NOT NULL,
      title_code_point TEXT NOT NULL,
      is_meccan INTEGER NOT NULL,
      searchable_text TEXT NOT NULL,
      searchable_keywords TEXT NOT NULL,
      start_page INTEGER NOT NULL,
      verse_count INTEGER NOT NULL
    );
    CREATE TABLE parts (
      identifier INTEGER PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      arabic_title TEXT NOT NULL,
      english_title TEXT NOT NULL,
      start_page INTEGER NOT NULL,
      first_verse_id INTEGER NOT NULL
    );
    CREATE TABLE quarters (
      identifier INTEGER PRIMARY KEY,
      hizb_number INTEGER NOT NULL,
      hizb_fraction INTEGER NOT NULL,
      arabic_title TEXT NOT NULL,
      english_title TEXT NOT NULL,
      part_number INTEGER NOT NULL,
      start_page INTEGER NOT NULL,
      first_verse_id INTEGER NOT NULL
    );
    CREATE TABLE pages (
      number INTEGER PRIMARY KEY,
      is_right INTEGER NOT NULL,
      part_number INTEGER NOT NULL,
      quarter_id INTEGER,
      chapter_numbers TEXT NOT NULL
    );
    CREATE TABLE chapter_headers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_number INTEGER NOT NULL,
      chapter_number INTEGER NOT NULL,
      line INTEGER NOT NULL,
      center_x REAL NOT NULL,
      center_y REAL NOT NULL
    );
    CREATE TABLE verses (
      verse_id INTEGER PRIMARY KEY,
      human_readable_id TEXT NOT NULL,
      chapter_number INTEGER NOT NULL,
      verse_number INTEGER NOT NULL,
      page_number INTEGER NOT NULL,
      part_number INTEGER NOT NULL,
      quarter_id INTEGER NOT NULL,
      section_id INTEGER NOT NULL,
      text TEXT NOT NULL,
      text_without_tashkil TEXT NOT NULL,
      uthmanic_hafs_text TEXT NOT NULL,
      hafs_smart_text TEXT NOT NULL,
      searchable_text TEXT NOT NULL,
      marker_line INTEGER,
      marker_x REAL,
      marker_y REAL,
      marker_code_point TEXT
    );
    CREATE TABLE verse_highlights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      verse_id INTEGER NOT NULL,
      page_number INTEGER NOT NULL,
      line INTEGER NOT NULL,
      left_x REAL NOT NULL,
      right_x REAL NOT NULL
    );
  `);

  const insertChapter = db.prepare(`
    INSERT INTO chapters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPart = db.prepare(`
    INSERT INTO parts VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertQuarter = db.prepare(`
    INSERT INTO quarters VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPage = db.prepare(`
    INSERT INTO pages VALUES (?, ?, ?, ?, ?)
  `);
  const insertHeader = db.prepare(`
    INSERT INTO chapter_headers (page_number, chapter_number, line, center_x, center_y)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertVerse = db.prepare(`
    INSERT INTO verses VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertHighlight = db.prepare(`
    INSERT INTO verse_highlights (verse_id, page_number, line, left_x, right_x)
    VALUES (?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    for (const c of realm.objects('Chapter').sorted('number')) {
      const firstVerse = c.verses && c.verses.length > 0 ? c.verses[0] : null;
      const startPage = firstVerse && firstVerse.page1441 ? firstVerse.page1441.number : 1;
      insertChapter.run(
        c.identifier,
        c.number,
        c.title || '',
        c.arabicTitle || '',
        c.englishTitle || '',
        c.titleCodePoint || '',
        c.isMeccan ? 1 : 0,
        c.searchableText || '',
        c.searchableKeywords || '',
        startPage,
        c.verses ? c.verses.length : 0
      );
    }

    for (const p of realm.objects('Part').sorted('number')) {
      const firstVerse = p.verses && p.verses.length > 0 ? p.verses[0] : null;
      const startPage = firstVerse && firstVerse.page1441 ? firstVerse.page1441.number : 1;
      const firstVerseId = firstVerse ? firstVerse.verseID : 0;
      insertPart.run(
        p.identifier,
        p.number,
        p.arabicTitle || '',
        p.englishTitle || '',
        startPage,
        firstVerseId
      );
    }

    for (const q of realm.objects('Quarter').sorted('identifier')) {
      const firstVerse = q.verses && q.verses.length > 0 ? q.verses[0] : null;
      const startPage = firstVerse && firstVerse.page1441 ? firstVerse.page1441.number : 1;
      const firstVerseId = firstVerse ? firstVerse.verseID : 0;
      insertQuarter.run(
        q.identifier,
        q.hizbNumber,
        q.hizbFraction,
        q.arabicTitle || '',
        q.englishTitle || '',
        q.part ? q.part.number : 1,
        startPage,
        firstVerseId
      );
    }

    for (const pg of realm.objects('Page').sorted('number')) {
      const hdr = pg.header1441 || pg.header1405;
      const partNum = hdr && hdr.part ? hdr.part.number : 1;
      const quarterId = hdr && hdr.quarter ? hdr.quarter.identifier : null;
      const chNums = hdr && hdr.chapters ? Array.from(hdr.chapters).map((ch) => ch.number) : [];
      insertPage.run(pg.number, pg.isRight ? 1 : 0, partNum, quarterId, JSON.stringify(chNums));

      const chHeaders = pg.chapterHeaders1441 && pg.chapterHeaders1441.length > 0
        ? pg.chapterHeaders1441
        : pg.chapterHeaders1405;
      if (chHeaders) {
        for (const ch of chHeaders) {
          insertHeader.run(
            pg.number,
            ch.chapter ? ch.chapter.number : 0,
            ch.line,
            ch.centerX,
            ch.centerY
          );
        }
      }
    }

    for (const v of realm.objects('Verse').sorted('verseID')) {
      const pg = v.page1441 || v.page1405;
      const pageNum = pg ? pg.number : 1;
      const marker = v.marker1441 || v.marker1405;
      insertVerse.run(
        v.verseID,
        v.humanReadableID || '',
        v.chapter ? v.chapter.number : 1,
        v.number,
        pageNum,
        v.part ? v.part.number : 1,
        v.quarter ? v.quarter.identifier : 1,
        v.section ? v.section.identifier : 0,
        v.text || '',
        v.textWithoutTashkil || '',
        v.uthmanicHafsText || '',
        v.hafsSmartText || '',
        v.searchableText || '',
        marker ? marker.line : null,
        marker ? marker.centerX : null,
        marker ? marker.centerY : null,
        marker ? marker.numberCodePoint : null
      );

      const highlights = v.highlights1441 && v.highlights1441.length > 0
        ? v.highlights1441
        : v.highlights1405;
      if (highlights) {
        for (const h of highlights) {
          insertHighlight.run(v.verseID, pageNum, h.line, h.left, h.right);
        }
      }
    }
  })();

  db.exec(`
    CREATE INDEX idx_verses_page ON verses(page_number);
    CREATE INDEX idx_verses_chapter ON verses(chapter_number, verse_number);
    CREATE INDEX idx_verses_part ON verses(part_number);
    CREATE INDEX idx_verses_quarter ON verses(quarter_id);
    CREATE INDEX idx_highlights_page ON verse_highlights(page_number);
    CREATE INDEX idx_highlights_verse ON verse_highlights(verse_id);
    CREATE INDEX idx_headers_page ON chapter_headers(page_number);
  `);

  realm.close();
  db.close();
  console.log('Exported quran.db successfully.');
}

function exportAudio() {
  const dbPath = path.join(outDir, 'audio.db');
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

  const realm = new Realm({ path: audioRealmPath });
  const db = new Database(dbPath);
  db.pragma('journal_mode = OFF');
  db.pragma('synchronous = OFF');

  db.exec(`
    CREATE TABLE reciters (
      reciter_id TEXT PRIMARY KEY,
      is_private INTEGER NOT NULL,
      category TEXT NOT NULL,
      ar_title TEXT NOT NULL,
      en_title TEXT NOT NULL,
      ar_subtitle TEXT NOT NULL,
      en_subtitle TEXT NOT NULL,
      ar_info TEXT NOT NULL,
      en_info TEXT NOT NULL,
      searchable_text TEXT NOT NULL
    );
    CREATE TABLE tracks (
      track_id TEXT PRIMARY KEY,
      reciter_id TEXT NOT NULL,
      chapter_number INTEGER NOT NULL,
      version INTEGER NOT NULL,
      start_time REAL NOT NULL,
      end_time REAL NOT NULL
    );
    CREATE TABLE timings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL,
      verse_id INTEGER NOT NULL,
      start_time REAL NOT NULL
    );
  `);

  const insertReciter = db.prepare(`
    INSERT INTO reciters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertTrack = db.prepare(`
    INSERT INTO tracks VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertTiming = db.prepare(`
    INSERT INTO timings (track_id, verse_id, start_time) VALUES (?, ?, ?)
  `);

  db.transaction(() => {
    for (const rec of realm.objects('Reciter')) {
      insertReciter.run(
        rec.reciterID,
        rec.isPrivate ? 1 : 0,
        rec.category || '',
        rec.arTitle || '',
        rec.enTitle || '',
        rec.arSubtitle || '',
        rec.enSubtitle || '',
        rec.arInfo || '',
        rec.enInfo || '',
        rec.searchableText || ''
      );
      if (rec.tracks) {
        for (const tr of rec.tracks) {
          insertTrack.run(
            tr.trackID,
            rec.reciterID,
            tr.chapterNumber,
            tr.version,
            tr.startTime,
            tr.endTime
          );
          if (tr.timings) {
            for (const tm of tr.timings) {
              insertTiming.run(tr.trackID, tm.verseID, tm.startTime);
            }
          }
        }
      }
    }
  })();

  db.exec(`
    CREATE INDEX idx_tracks_reciter_chapter ON tracks(reciter_id, chapter_number);
    CREATE INDEX idx_timings_track ON timings(track_id, start_time);
    CREATE INDEX idx_timings_verse ON timings(verse_id);
  `);

  realm.close();
  db.close();
  console.log('Exported audio.db successfully.');
}

try {
  exportQuran();
  exportAudio();
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
