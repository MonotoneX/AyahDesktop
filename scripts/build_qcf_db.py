#!/usr/bin/env python3
"""
Builds `assets/databases/qcf.db` containing King Fahd Complex QCF v1 (1405H) and
QCF v2 (1423H/1441H) per-page line & word glyph mappings for all 604 Mushaf pages.

Data source: Quran Foundation / Quran.com v4 API (`mushaf=2` for QCF v1, `mushaf=1` for QCF v2),
joined against local `assets/databases/quran.db` so `verse_id` matches AyahDesktop 1:1.

Usage:
    python3 scripts/build_qcf_db.py
"""

import concurrent.futures
import json
import os
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QURAN_DB = ROOT / "assets" / "databases" / "quran.db"
OUT_DB = ROOT / "assets" / "databases" / "qcf.db"

API_BASE = "https://api.quran.com/api/v4/verses/by_page"
USER_AGENT = "AyahDesktop/0.1 (QCF-Builder)"


def load_verse_id_map(quran_db_path: Path) -> dict[tuple[int, int], int]:
    con = sqlite3.connect(str(quran_db_path))
    mapping: dict[tuple[int, int], int] = {}
    for verse_id, ch, vs in con.execute(
        "SELECT verse_id, chapter_number, verse_number FROM verses"
    ):
        mapping[(ch, vs)] = verse_id
    con.close()
    return mapping


def fetch_page(version: str, page: int) -> tuple[str, int, list[dict]]:
    # Quran.com v4 API mushaf IDs:
    #   mushaf=2 -> QCF v1 (1405H Madinah Mushaf, 15 lines)
    #   mushaf=1 -> QCF v2 (1423H/1441H Madinah Mushaf, 15 lines)
    mushaf_id = 2 if version == "v1" else 1
    code_field = "code_v1" if version == "v1" else "code_v2"
    url = (
        f"{API_BASE}/{page}"
        f"?words=true&per_page=50&mushaf={mushaf_id}"
        f"&word_fields={code_field},line_number"
    )
    last_err = None
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=20) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                return (version, page, payload["verses"])
        except Exception as e:
            last_err = e
            time.sleep(0.4 * (attempt + 1))
    raise RuntimeError(f"Failed fetching {version} page {page}: {last_err}")


def build_db() -> None:
    if not QURAN_DB.exists():
        print(f"ERROR: {QURAN_DB} not found.", file=sys.stderr)
        sys.exit(1)

    verse_map = load_verse_id_map(QURAN_DB)
    print(f"Loaded {len(verse_map)} verse IDs from {QURAN_DB.name}")

    # Fetch all 604 pages for v1 and v2 concurrently (respectful concurrency = 12)
    tasks: list[tuple[str, int]] = [
        (ver, p) for ver in ("v1", "v2") for p in range(1, 605)
    ]
    results: dict[tuple[str, int], list[dict]] = {}
    t0 = time.time()
    done = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        futs = [pool.submit(fetch_page, ver, p) for ver, p in tasks]
        for fut in concurrent.futures.as_completed(futs):
            ver, page, verses = fut.result()
            results[(ver, page)] = verses
            done += 1
            if done % 100 == 0 or done == len(tasks):
                print(
                    f"Fetched {done}/{len(tasks)} pages ({time.time() - t0:.1f}s)...",
                    flush=True,
                )

    tmp_db = OUT_DB.with_suffix(".db.tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    con = sqlite3.connect(str(tmp_db))
    con.executescript(
        """
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;

        CREATE TABLE qcf_words (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            version TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            line_number INTEGER NOT NULL,
            word_index INTEGER NOT NULL,
            verse_id INTEGER NOT NULL,
            chapter_number INTEGER NOT NULL,
            verse_number INTEGER NOT NULL,
            glyph_code TEXT NOT NULL,
            is_end INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE qcf_lines (
            version TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            line_number INTEGER NOT NULL,
            line_type TEXT NOT NULL,
            chapter_number INTEGER,
            is_centered INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (version, page_number, line_number)
        );
        """
    )

    word_rows: list[tuple] = []
    line_rows: list[tuple] = []

    for ver in ("v1", "v2"):
        code_field = "code_v1" if ver == "v1" else "code_v2"
        # Track first line of every chapter across the 604 pages
        # so we can also handle rare cross-page surah headers (header on line 15 of prev page).
        chapter_start: dict[int, tuple[int, int]] = {}  # ch -> (page, first_verse_line)
        page_used_lines: dict[int, set[int]] = {p: set() for p in range(1, 605)}

        for page in range(1, 605):
            verses = results[(ver, page)]
            word_idx = 0
            for v in verses:
                ch_s, vs_s = v["verse_key"].split(":")
                ch_num = int(ch_s)
                vs_num = int(vs_s)
                verse_id = verse_map[(ch_num, vs_num)]

                for w in v["words"]:
                    line_num = int(w["line_number"])
                    glyph = w.get(code_field) or w.get("text") or ""
                    is_end = 1 if w.get("char_type_name") == "end" else 0
                    if vs_num == 1 and ch_num not in chapter_start:
                        chapter_start[ch_num] = (page, line_num)
                    page_used_lines[page].add(line_num)
                    word_rows.append(
                        (
                            ver,
                            page,
                            line_num,
                            word_idx,
                            verse_id,
                            ch_num,
                            vs_num,
                            glyph,
                            is_end,
                        )
                    )
                    word_idx += 1

        # Build line metadata (surah_name, basmallah, ayah) for all 604 pages
        special_lines: dict[tuple[int, int], tuple[str, int | None]] = {}
        for ch_num, (start_page, first_line) in sorted(chapter_start.items()):
            has_basmallah = ch_num not in (1, 9)
            if has_basmallah:
                # Basmallah sits 1 line above verse 1, Surah header sits 2 lines above verse 1.
                if first_line >= 3:
                    special_lines[(start_page, first_line - 1)] = ("basmallah", ch_num)
                    special_lines[(start_page, first_line - 2)] = ("surah_name", ch_num)
                elif first_line == 2:
                    # Basmallah on line 1 of start_page, Surah header on line 15 of start_page - 1
                    special_lines[(start_page, 1)] = ("basmallah", ch_num)
                    if start_page > 1:
                        special_lines[(start_page - 1, 15)] = ("surah_name", ch_num)
                elif first_line == 1:
                    # Both Surah header (line 14) and Basmallah (line 15) on previous page
                    if start_page > 1:
                        special_lines[(start_page - 1, 15)] = ("basmallah", ch_num)
                        special_lines[(start_page - 1, 14)] = ("surah_name", ch_num)
            else:
                # Surah 1 (Al-Fatiha) and Surah 9 (At-Tawbah): only Surah header above verse 1
                if first_line >= 2:
                    special_lines[(start_page, first_line - 1)] = ("surah_name", ch_num)
                elif start_page > 1:
                    special_lines[(start_page - 1, 15)] = ("surah_name", ch_num)

        for page in range(1, 605):
            # Pages 1 and 2 have 8 centered lines; pages 3..604 have 15 lines.
            max_line = 8 if page in (1, 2) else 15
            for line_num in range(1, max_line + 1):
                if (page, line_num) in special_lines:
                    ltype, ch_num = special_lines[(page, line_num)]
                    line_rows.append((ver, page, line_num, ltype, ch_num, 1))
                elif line_num in page_used_lines[page]:
                    is_centered = 1 if page in (1, 2) else 0
                    line_rows.append((ver, page, line_num, "ayah", None, is_centered))

        print(
            f"Prepared {ver}: {len(chapter_start)} chapters mapped, "
            f"{sum(1 for k in special_lines if special_lines[k][0] == 'surah_name')} headers, "
            f"{sum(1 for k in special_lines if special_lines[k][0] == 'basmallah')} basmallahs"
        )

    con.executemany(
        """
        INSERT INTO qcf_words
            (version, page_number, line_number, word_index, verse_id, chapter_number, verse_number, glyph_code, is_end)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        word_rows,
    )
    con.executemany(
        """
        INSERT INTO qcf_lines
            (version, page_number, line_number, line_type, chapter_number, is_centered)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        line_rows,
    )
    con.executescript(
        """
        CREATE INDEX idx_qcf_words_page ON qcf_words (version, page_number, line_number, word_index);
        CREATE INDEX idx_qcf_lines_page ON qcf_lines (version, page_number, line_number);
        VACUUM;
        """
    )
    con.commit()
    con.close()

    os.replace(tmp_db, OUT_DB)
    size_mb = OUT_DB.stat().st_size / (1024 * 1024)
    print(f"Successfully built {OUT_DB} ({size_mb:.2f} MiB, {len(word_rows)} word rows, {len(line_rows)} line rows)")


if __name__ == "__main__":
    build_db()
