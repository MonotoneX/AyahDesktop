#!/usr/bin/env python3
"""
Builds the self-contained high-resolution King Fahd 1405H (Classic Madani) Mushaf
asset pack (`king-fahd-1405.zip`, v2) for on-demand download from GitHub Releases (`assets-v1`).

Sources (matching Quran for Android `madani` 1405H provider):
  - https://files.quran.app/hafs/madani/zips/images_1920.zip (604 1920x3106 PNGs)
  - https://files.quran.app/hafs/madani/databases/ayahinfo/ayahinfo_1024.zip (88,246 glyph boxes aligned to width_1920)
  - assets/databases/quran.db (AyahDesktop's canonical verse_id / chapter / part / quarter metadata)

Key image processing step (lossless, zero recompression):
  Quran Android's `madani` PNGs store anti-aliasing as opaque gray palette shades
  (alpha=255) on transparent white (`tRNS=[0]`), which causes canvas `source-in`
  ink tinting to turn faint gray edges into solid bold ink. This script losslessly
  rewrites each PNG's `PLTE` + `tRNS` chunks (and converts the 4 8-bit grayscale
  pages to indexed color type 3 with identical `IDAT` stream) so every pixel uses
  pure-black RGB `(0,0,0)` with smooth anti-aliasing in the alpha channel (`tRNS`),
  matching Ayah's native PNG format.

Output zip layout (`king-fahd-1405.zip`):
  - pack_v2.json
  - madani_1405.db
  - pages/page001.png .. pages/page604.png (1920x3106 true-alpha anti-aliased PNGs)
"""
import argparse
import concurrent.futures
import json
import math
import os
import sqlite3
import struct
import urllib.request
import zipfile
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QURAN_DB_PATH = os.path.join(ROOT, "assets", "databases", "quran.db")

IMAGES_1920_URL = "https://files.quran.app/hafs/madani/zips/images_1920.zip"
AYAHINFO_1024_URL = "https://files.quran.app/hafs/madani/databases/ayahinfo/ayahinfo_1024.zip"

IMG_W = 1920
IMG_H = 3106
INFO_W = 1024.0
INFO_H = 1656.0
# Pages 1 & 2 in width_1920 are shifted upward by 0.0271 relative to ayahinfo_1024
PAGE_1_2_DY = -0.0271


def download_if_missing(url: str, dest: str) -> None:
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    print(f"Downloading {url} -> {dest} ...")
    tmp = dest + ".part"
    urllib.request.urlretrieve(url, tmp)
    os.replace(tmp, dest)


def convert_png_to_true_alpha(in_path: str, out_path: str) -> None:
    """
    Losslessly converts opaque-gray indexed PNGs (ct=3) and 8-bit grayscale PNGs
    (ct=0, bd=8, tRNS=(0,255)) into pure-black true-alpha indexed PNGs (ct=3,
    PLTE=(0,0,0)..., tRNS=[255 - luma]) without touching `IDAT`.
    """
    with open(in_path, "rb") as f:
        sig = f.read(8)
        assert sig == b"\x89PNG\r\n\x1a\n", f"Not a PNG: {in_path}"
        chunks = []
        while True:
            hdr = f.read(8)
            if not hdr:
                break
            ln, ct_b = struct.unpack(">I4s", hdr)
            data = f.read(ln)
            f.read(4)
            chunks.append((ct_b, data))

    ihdr = next(d for c, d in chunks if c == b"IHDR")
    w, h, bd, ct, comp, flt, interl = struct.unpack(">IIBBBBB", ihdr[:13])
    assert (w, h) == (IMG_W, IMG_H), f"Unexpected dimensions in {in_path}: {w}x{h}"

    out_chunks = []

    if ct == 0 and bd == 8:
        # 8-bit grayscale IDAT has 1 byte/pixel (0=black .. 255=white), identical to 8-bit indexed IDAT!
        new_ihdr = struct.pack(">IIBBBBB", w, h, 8, 3, comp, flt, interl)
        black_plte = b"\x00\x00\x00" * 256
        alpha_trns = bytes(255 - i for i in range(256))
        inserted = False
        for c, d in chunks:
            if c == b"IHDR":
                out_chunks.append((b"IHDR", new_ihdr))
            elif c == b"tRNS":
                # Replaced by full 256-entry alpha tRNS
                continue
            elif c == b"IDAT" and not inserted:
                out_chunks.append((b"PLTE", black_plte))
                out_chunks.append((b"tRNS", alpha_trns))
                out_chunks.append((c, d))
                inserted = True
            else:
                out_chunks.append((c, d))
    elif ct == 3 and bd in (4, 8):
        has_trns = any(c == b"tRNS" for c, _ in chunks)
        computed_trns = None
        for c, d in chunks:
            if c == b"PLTE":
                n = len(d) // 3
                new_plte = b"\x00\x00\x00" * n
                trns_bytes = bytearray(n)
                for i in range(n):
                    r, g, b = d[i * 3], d[i * 3 + 1], d[i * 3 + 2]
                    luma = int(round(0.299 * r + 0.587 * g + 0.114 * b))
                    trns_bytes[i] = max(0, min(255, 255 - luma))
                computed_trns = bytes(trns_bytes)
                out_chunks.append((b"PLTE", new_plte))
                if not has_trns:
                    out_chunks.append((b"tRNS", computed_trns))
            elif c == b"tRNS":
                assert computed_trns is not None
                merged = bytearray(computed_trns)
                for i, orig_a in enumerate(d):
                    if i < len(merged):
                        merged[i] = min(merged[i], orig_a)
                out_chunks.append((b"tRNS", bytes(merged)))
            else:
                out_chunks.append((c, d))
    else:
        raise ValueError(f"Unsupported PNG color type in {in_path}: ct={ct}, bd={bd}")

    with open(out_path, "wb") as f:
        f.write(sig)
        for c, d in out_chunks:
            f.write(struct.pack(">I", len(d)))
            f.write(c)
            f.write(d)
            f.write(struct.pack(">I", zlib.crc32(c + d) & 0xFFFFFFFF))


def _unfilter_scanlines(raw: bytes, pos: int, h: int, stride: int, bpp: int):
    recon = bytearray(h * stride)
    for y in range(h):
        ft = raw[pos]
        pos += 1
        rs = y * stride
        ps = (y - 1) * stride
        if ft == 0:
            recon[rs : rs + stride] = raw[pos : pos + stride]
            pos += stride
        else:
            for x in range(stride):
                v = raw[pos]
                pos += 1
                a = recon[rs + x - bpp] if x >= bpp else 0
                b = recon[ps + x] if y > 0 else 0
                c = recon[ps + x - bpp] if (y > 0 and x >= bpp) else 0
                if ft == 1:
                    val = (v + a) & 0xFF
                elif ft == 2:
                    val = (v + b) & 0xFF
                elif ft == 3:
                    val = (v + ((a + b) >> 1)) & 0xFF
                elif ft == 4:
                    p = a + b - c
                    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                    pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                    val = (v + pr) & 0xFF
                else:
                    raise ValueError(f"Unknown PNG filter {ft}")
                recon[rs + x] = val
    return recon, pos


def decode_png_alpha(path: str):
    """Pure-Python PNG decoder returning (w, h, alpha_bytes) supporting non-interlaced & Adam7 PNGs."""
    with open(path, "rb") as f:
        if f.read(8) != b"\x89PNG\r\n\x1a\n":
            raise ValueError(f"Not a PNG: {path}")
        idat = bytearray()
        trns = None
        w = h = bd = ct = interlace = 0
        while True:
            hdr = f.read(8)
            if not hdr:
                break
            ln, ctype = struct.unpack(">I4s", hdr)
            data = f.read(ln)
            f.read(4)
            if ctype == b"IHDR":
                w, h, bd, ct, _, _, interlace = struct.unpack(">IIBBBBB", data[:13])
            elif ctype == b"tRNS":
                trns = data
            elif ctype == b"IDAT":
                idat.extend(data)
            elif ctype == b"IEND":
                break

    raw = zlib.decompress(bytes(idat))
    if ct == 0 and bd == 8:
        bpp = 1
    elif ct == 3 and bd in (4, 8):
        bpp = 1
    elif ct == 4 and bd == 8:
        bpp = 2
    elif ct == 6 and bd == 8:
        bpp = 4
    else:
        raise ValueError(f"Unsupported PNG format in {path}: ct={ct}, bd={bd}")

    def row_stride(pw: int) -> int:
        if ct == 3 and bd == 4:
            return (pw + 1) // 2
        return pw * bpp

    trns_len = len(trns) if trns else 0
    trans_gray = (
        struct.unpack(">H", trns[:2])[0]
        if (ct == 0 and trns is not None and len(trns) >= 2)
        else -1
    )

    def pixel_alpha(recon: bytearray, rs: int, x: int) -> int:
        if ct == 0 and bd == 8:
            v = recon[rs + x]
            return 0 if v == trans_gray else (255 - v if trans_gray == 255 else 255)
        if ct == 3 and bd == 4:
            byte = recon[rs + (x >> 1)]
            idx = (byte >> 4) if (x & 1) == 0 else (byte & 0x0F)
            return trns[idx] if (trns is not None and idx < trns_len) else 255
        if ct == 3 and bd == 8:
            idx = recon[rs + x]
            return trns[idx] if (trns is not None and idx < trns_len) else 255
        if ct == 4:
            return recon[rs + x * 2 + 1]
        return recon[rs + x * 4 + 3]

    alpha = bytearray(w * h)
    if interlace == 0:
        stride = row_stride(w)
        recon, _ = _unfilter_scanlines(raw, 0, h, stride, bpp)
        for y in range(h):
            rs = y * stride
            ao = y * w
            for x in range(w):
                alpha[ao + x] = pixel_alpha(recon, rs, x)
    elif interlace == 1:
        adam7 = [
            (0, 0, 8, 8),
            (4, 0, 8, 8),
            (0, 4, 4, 8),
            (2, 0, 4, 4),
            (0, 2, 2, 4),
            (1, 0, 2, 2),
            (0, 1, 1, 2),
        ]
        pos = 0
        for x0, y0, dx, dy in adam7:
            pw = (w - x0 + dx - 1) // dx
            ph = (h - y0 + dy - 1) // dy
            if pw <= 0 or ph <= 0:
                continue
            stride = row_stride(pw)
            recon, pos = _unfilter_scanlines(raw, pos, ph, stride, bpp)
            for py in range(ph):
                rs = py * stride
                ao = (y0 + py * dy) * w
                for px in range(pw):
                    alpha[ao + x0 + px * dx] = pixel_alpha(recon, rs, px)
    else:
        raise ValueError(f"Unsupported interlace method {interlace} in {path}")

    return w, h, alpha


def detect_banner_title_boxes(w: int, h: int, alpha: bytearray):
    """
    Detects Surah header banners on a 1920x3106 1405H page PNG and returns tight
    bounding boxes around ONLY the centered Surah calligraphy title inside each
    banner (leaving the outer ornate border untouched).
    """
    scale_x = w / 1260.0
    scale_y = h / 2038.0
    min_wide_px = int(round(1000 * scale_x))
    max_gap_y = int(round(180 * scale_y))
    min_band_h = int(round(110 * scale_y))
    max_band_h = int(round(170 * scale_y))
    pad_y = int(round(22 * scale_y))
    ix0 = int(round(405 * scale_x))
    ix1 = int(round(855 * scale_x))
    pad_box = int(round(3 * scale_x))

    wide_rows = []
    for y in range(h):
        row = alpha[y * w : (y + 1) * w]
        if row.count(0) < (w - min_wide_px):
            wide_rows.append(y)

    bands = []
    for y in wide_rows:
        if not bands or y - bands[-1][1] > max_gap_y:
            bands.append([y, y])
        else:
            bands[-1][1] = y

    boxes = []
    for y0, y1 in bands:
        band_h = y1 - y0
        if not (min_band_h <= band_h <= max_band_h):
            continue
        iy0 = y0 + pad_y
        iy1 = y1 - pad_y

        min_x, max_x = ix1, ix0
        min_y, max_y = iy1, iy0
        for y in range(iy0, iy1):
            ro = y * w
            for x in range(ix0, ix1):
                if alpha[ro + x] > 16:
                    if x < min_x:
                        min_x = x
                    if x > max_x:
                        max_x = x
                    if y < min_y:
                        min_y = y
                    if y > max_y:
                        max_y = y

        if max_x <= min_x or max_y <= min_y:
            min_x, max_x, min_y, max_y = ix0, ix1, iy0, iy1

        bx0 = max(ix0, min_x - pad_box)
        bx1 = min(ix1, max_x + pad_box + 1)
        by0 = max(iy0, min_y - pad_box)
        by1 = min(iy1, max_y + pad_box + 1)
        approx_line = max(0, min(14, int(round(((y0 + y1) / 2.0) / (h / 15.0) - 0.5))))
        boxes.append((approx_line, bx0 / w, by0 / h, bx1 / w, by1 / h))
    return boxes


def extract_quarter_star_template(img_dir: str, conn_m: sqlite3.Connection):
    """Extract reference ۞ star template from page 5 (2:26, position=1 in ayahinfo_1024)."""
    w, h, alpha = decode_png_alpha(os.path.join(img_dir, "page005.png"))
    gx0, gx1, gy0, gy1 = conn_m.execute(
        "SELECT min_x, max_x, min_y, max_y FROM glyphs WHERE page_number=5 AND sura_number=2 AND ayah_number=26 ORDER BY position ASC LIMIT 1"
    ).fetchone()
    x0 = max(0, int(round((gx0 / INFO_W) * w)) - 8)
    x1 = min(w, int(round((gx1 / INFO_W) * w)) + 8)
    y0 = max(0, int(round((gy0 / INFO_H) * h)) - 8)
    y1 = min(h, int(round((gy1 / INFO_H) * h)) + 8)

    min_x, max_x, min_y, max_y = x1, x0, y1, y0
    for y in range(y0, y1):
        for x in range(x0, x1):
            if alpha[y * w + x] > 16:
                min_x = min(min_x, x)
                max_x = max(max_x, x)
                min_y = min(min_y, y)
                max_y = max(max_y, y)
    tw, th = max_x - min_x + 1, max_y - min_y + 1
    # Downsample template 2x for fast, accurate matching at 1920px
    stw, sth = max(1, tw // 2), max(1, th // 2)
    tmpl = [
        alpha[(min_y + dy * 2) * w + (min_x + dx * 2)]
        for dy in range(sth)
        for dx in range(stw)
    ]
    norm = math.sqrt(sum(v * v for v in tmpl))
    return tw, th, stw, sth, tmpl, norm


def cosine_match_star(alpha, w, h, tw, th, stw, sth, tmpl, tmpl_norm, rx0, ry0, rx1, ry1):
    """Search within (rx0..rx1, ry0..ry1) for the ۞ star template using 2x stride matching."""
    x_min = max(0, rx0 - 20)
    y_min = max(0, ry0 - 20)
    x_max = min(w - tw, rx1 - tw + 20)
    y_max = min(h - th, ry1 - th + 20)
    if x_max < x_min or y_max < y_min:
        return 0.0, rx0, ry0, rx1, ry1

    nz = [(dy, dx, tmpl[dy * stw + dx]) for dy in range(sth) for dx in range(stw) if tmpl[dy * stw + dx] > 16]
    probes = [(dy, dx) for dy, dx, tv in nz if tv >= 200][:: max(1, len(nz) // 8)][:6]

    best_score = -1.0
    best_xy = (rx0, ry0)
    for y in range(y_min, y_max + 1, 2):
        for x in range(x_min, x_max + 1, 2):
            hits = 0
            for pdy, pdx in probes:
                if alpha[(y + pdy * 2) * w + (x + pdx * 2)] > 64:
                    hits += 1
            if hits < 4:
                continue
            dot = 0
            for dy, dx, tv in nz:
                dot += alpha[(y + dy * 2) * w + (x + dx * 2)] * tv
            if dot <= 0:
                continue
            patch_sq = 0
            for dy in range(sth):
                row_off = (y + dy * 2) * w + x
                for dx in range(stw):
                    av = alpha[row_off + dx * 2]
                    patch_sq += av * av
            score = dot / (tmpl_norm * math.sqrt(patch_sq))
            if score > best_score:
                best_score = score
                best_xy = (x, y)

    bx, by = best_xy
    return best_score, max(0, bx - 2), max(0, by - 2), min(w, bx + tw + 2), min(h, by + th + 2)


def _process_single_page(task):
    page_num, raw_png_path, out_png_path, q_tasks, tw, th, stw, sth, star_tmpl, star_norm = task

    # 1. Losslessly rewrite PNG to pure-black true-alpha anti-aliased format
    convert_png_to_true_alpha(raw_png_path, out_png_path)

    # 2. Decode true alpha & detect Surah header calligraphy boxes + quarter stars
    w, h, alpha = decode_png_alpha(out_png_path)
    assert (w, h) == (IMG_W, IMG_H), f"Unexpected dimensions on page {page_num}: {w}x{h}"

    page_banners = [
        (page_num, line0, round(lx, 6), round(ty, 6), round(rx, 6), round(by, 6))
        for line0, lx, ty, rx, by in detect_banner_title_boxes(w, h, alpha)
    ]

    page_qmarkers = []
    page_skipped = []
    dy = PAGE_1_2_DY if page_num in (1, 2) else 0.0
    for qid, hizb_num, hizb_frac, ch, vn, g in q_tasks:
        g_line, gx0, gx1, gy0, gy1 = g
        rx0 = int(round((gx0 / INFO_W) * w))
        rx1 = int(round((gx1 / INFO_W) * w))
        ry0 = int(round(((gy0 / INFO_H) + dy) * h))
        ry1 = int(round(((gy1 / INFO_H) + dy) * h))
        score, sx0, sy0, sx1, sy1 = cosine_match_star(
            alpha, w, h, tw, th, stw, sth, star_tmpl, star_norm, rx0, ry0, rx1, ry1
        )
        if score >= 0.75:
            page_qmarkers.append(
                (
                    page_num,
                    qid,
                    hizb_num,
                    hizb_frac,
                    max(0, min(14, g_line - 1)),
                    round(sx0 / w, 6),
                    round(sy0 / h, 6),
                    round(sx1 / w, 6),
                    round(sy1 / h, 6),
                )
            )
        else:
            page_skipped.append((qid, page_num, f"{ch}:{vn}", round(score, 3)))

    return page_banners, page_qmarkers, page_skipped


def main():
    parser = argparse.ArgumentParser(description="Build King Fahd 1405H v2 (1920px true-alpha) asset pack")
    parser.add_argument(
        "--work-dir",
        default="/tmp/ayah-king-fahd-1405",
        help="Working directory for downloads and extracted files",
    )
    parser.add_argument(
        "--output",
        default="/tmp/ayah-king-fahd-1405/king-fahd-1405.zip",
        help="Output path for king-fahd-1405.zip",
    )
    args = parser.parse_args()

    os.makedirs(args.work_dir, exist_ok=True)
    images_zip = os.path.join(args.work_dir, "images_1920.zip")
    ayahinfo_zip = os.path.join(args.work_dir, "ayahinfo_1024.zip")

    download_if_missing(IMAGES_1920_URL, images_zip)
    download_if_missing(AYAHINFO_1024_URL, ayahinfo_zip)

    ayahinfo_db = os.path.join(args.work_dir, "ayahinfo_1024.db")
    if not os.path.exists(ayahinfo_db):
        with zipfile.ZipFile(ayahinfo_zip) as zf:
            zf.extractall(args.work_dir)

    raw_img_dir = os.path.join(args.work_dir, "images_1920_raw", "width_1920")
    if not os.path.exists(os.path.join(raw_img_dir, "page604.png")):
        with zipfile.ZipFile(images_zip) as zf:
            zf.extractall(os.path.join(args.work_dir, "images_1920_raw"))

    true_alpha_dir = os.path.join(args.work_dir, "pages_1920_true_alpha")
    os.makedirs(true_alpha_dir, exist_ok=True)

    conn_a = sqlite3.connect(QURAN_DB_PATH)
    conn_m = sqlite3.connect(ayahinfo_db)

    # Map (chapter_number, verse_number) -> (verse_id, part_number, quarter_id)
    verse_meta = {}
    verse_by_id = {}
    for vid, ch, vn, part_num, qid in conn_a.execute(
        "SELECT verse_id, chapter_number, verse_number, part_number, quarter_id FROM verses ORDER BY verse_id ASC"
    ):
        verse_meta[(ch, vn)] = (vid, part_num, qid)
        verse_by_id[vid] = (ch, vn, part_num, qid)

    assert len(verse_meta) == 6236, f"Expected 6236 verses in quran.db, got {len(verse_meta)}"

    # 1. Build verse_pages (verse_id -> 1405H page_number)
    verse_pages = {}
    page_verses = {p: [] for p in range(1, 605)}
    for sura, ayah, page_num in conn_m.execute(
        "SELECT sura_number, ayah_number, MIN(page_number) FROM glyphs GROUP BY sura_number, ayah_number"
    ):
        vid, _, _ = verse_meta[(sura, ayah)]
        verse_pages[vid] = page_num
        page_verses[page_num].append((vid, sura, ayah))

    assert len(verse_pages) == 6236, f"Expected 6236 mapped verses, got {len(verse_pages)}"
    for p in range(1, 605):
        page_verses[p].sort(key=lambda x: x[0])

    # 2. Build quarters start_page in 1405H
    quarters_1405 = {}
    quarter_rows = conn_a.execute(
        "SELECT identifier, hizb_number, hizb_fraction, first_verse_id FROM quarters ORDER BY identifier ASC"
    ).fetchall()
    page_quarter_id = {}
    for qid, hizb_num, hizb_frac, fvid in quarter_rows:
        sp = verse_pages[fvid]
        quarters_1405[qid] = sp
        if sp not in page_quarter_id:
            page_quarter_id[sp] = qid

    # 3. Build verse_highlights normalized to [0..1] for width_1920 (using ayahinfo_1024 + exact p.1/2 dy)
    highlights_rows = []
    for page_num, line_num, sura, ayah, min_x, max_x, min_y, max_y in conn_m.execute(
        """
        SELECT page_number, line_number, sura_number, ayah_number,
               MIN(min_x), MAX(max_x), MIN(min_y), MAX(max_y)
        FROM glyphs
        GROUP BY page_number, line_number, sura_number, ayah_number
        ORDER BY page_number ASC, line_number ASC, MAX(max_x) DESC
        """
    ):
        vid, _, _ = verse_meta[(sura, ayah)]
        line0 = max(0, min(14, line_num - 1))
        dy = PAGE_1_2_DY if page_num in (1, 2) else 0.0
        lx = max(0.0, (min_x - 3.0) / INFO_W)
        rx = min(1.0, (max_x + 3.0) / INFO_W)
        ty = max(0.0, (min_y - 5.0) / INFO_H + dy)
        by = min(1.0, (max_y + 5.0) / INFO_H + dy)
        highlights_rows.append((vid, page_num, line0, round(lx, 6), round(rx, 6), round(ty, 6), round(by, 6)))

    # 4. Build verse_markers (center of final rosette glyph MAX(position) per ayah)
    markers_rows = []
    for sura, ayah, page_num, line_num, min_x, max_x, min_y, max_y in conn_m.execute(
        """
        SELECT g.sura_number, g.ayah_number, g.page_number, g.line_number,
               g.min_x, g.max_x, g.min_y, g.max_y
        FROM glyphs g
        INNER JOIN (
            SELECT sura_number, ayah_number, MAX(position) AS max_pos
            FROM glyphs
            GROUP BY sura_number, ayah_number
        ) m ON g.sura_number = m.sura_number
           AND g.ayah_number = m.ayah_number
           AND g.position = m.max_pos
        ORDER BY g.sura_number ASC, g.ayah_number ASC
        """
    ):
        vid, _, _ = verse_meta[(sura, ayah)]
        line0 = max(0, min(14, line_num - 1))
        dy = PAGE_1_2_DY if page_num in (1, 2) else 0.0
        cx = round(((min_x + max_x) / 2.0) / INFO_W, 6)
        cy = round(max(0.0, min(1.0, ((min_y + max_y) / 2.0) / INFO_H + dy)), 6)
        markers_rows.append((vid, page_num, line0, cx, cy))

    assert len(markers_rows) == 6236, f"Expected 6236 verse markers, got {len(markers_rows)}"

    # 5. Convert page 5 first so we can extract the true-alpha ۞ template, then process all 604 pages in parallel
    print("Converting 604 1920x3106 PNGs to true-alpha and scanning for Surah headers & quarter stars...")
    convert_png_to_true_alpha(
        os.path.join(raw_img_dir, "page005.png"),
        os.path.join(true_alpha_dir, "page005.png"),
    )
    tw, th, stw, sth, star_tmpl, star_norm = extract_quarter_star_template(true_alpha_dir, conn_m)

    quarter_tasks_by_page = {}
    for qid, hizb_num, hizb_frac, fvid in quarter_rows:
        if qid == 0:
            continue
        sp = quarters_1405[qid]
        ch, vn, _, _ = verse_by_id[fvid]
        g = conn_m.execute(
            "SELECT line_number, min_x, max_x, min_y, max_y FROM glyphs "
            "WHERE page_number=? AND sura_number=? AND ayah_number=? ORDER BY position ASC LIMIT 1",
            (sp, ch, vn),
        ).fetchone()
        if g:
            quarter_tasks_by_page.setdefault(sp, []).append((qid, hizb_num, hizb_frac, ch, vn, g))

    all_banners = []
    quarter_markers_rows = []
    skipped_quarters = []

    work_items = [
        (
            page_num,
            os.path.join(raw_img_dir, f"page{page_num:03d}.png"),
            os.path.join(true_alpha_dir, f"page{page_num:03d}.png"),
            quarter_tasks_by_page.get(page_num, []),
            tw,
            th,
            stw,
            sth,
            star_tmpl,
            star_norm,
        )
        for page_num in range(1, 605)
    ]

    with concurrent.futures.ProcessPoolExecutor() as pool:
        for page_banners, page_qmarkers, page_skipped in pool.map(_process_single_page, work_items, chunksize=8):
            all_banners.extend(page_banners)
            quarter_markers_rows.extend(page_qmarkers)
            skipped_quarters.extend(page_skipped)

    print(f"Detected {len(all_banners)} Surah banners across 604 pages (expected 114).")
    print(f"Detected {len(quarter_markers_rows)} quarter stars (skipped {len(skipped_quarters)} surah-start quarters without ۞).")
    if skipped_quarters:
        non_v1_skipped = [s for s in skipped_quarters if not s[2].endswith(":1")]
        print(f"  Non-verse-1 skipped quarters: {len(non_v1_skipped)} {non_v1_skipped[:10]}")

    assert len(all_banners) == 114, f"Expected exactly 114 Surah banners, found {len(all_banners)}!"

    chapter_headers_rows = []
    for idx, (page_num, line0, lx, ty, rx, by) in enumerate(all_banners):
        ch_num = idx + 1
        ch_v1_vid, _, _ = verse_meta[(ch_num, 1)]
        ch_start_page = verse_pages[ch_v1_vid]
        assert page_num in (ch_start_page, ch_start_page - 1), (
            f"Surah {ch_num} banner on p.{page_num} doesn't match start page {ch_start_page}"
        )
        chapter_headers_rows.append((page_num, ch_num, line0, lx, ty, rx, by))

    # 6. Build pages table for 1405H
    pages_rows = []
    for page_num in range(1, 605):
        vlist = page_verses[page_num]
        assert len(vlist) > 0, f"Page {page_num} has no verses!"
        first_vid = vlist[0][0]
        _, _, first_part, _ = verse_by_id[first_vid]
        chs = []
        for _, ch, _ in vlist:
            if not chs or chs[-1] != ch:
                chs.append(ch)
        is_right = 1 if (page_num % 2 == 1) else 0
        qid = page_quarter_id.get(page_num)
        pages_rows.append((page_num, is_right, first_part, qid, json.dumps(chs)))

    # 7. Write compact madani_1405.db
    out_db = os.path.join(args.work_dir, "madani_1405.db")
    if os.path.exists(out_db):
        os.remove(out_db)

    dst = sqlite3.connect(out_db)
    dst.executescript(
        """
        PRAGMA user_version = 2;
        CREATE TABLE pages (
            number INTEGER PRIMARY KEY,
            is_right INTEGER NOT NULL,
            part_number INTEGER NOT NULL,
            quarter_id INTEGER,
            chapter_numbers TEXT NOT NULL
        );
        CREATE TABLE quarters (
            identifier INTEGER PRIMARY KEY,
            start_page INTEGER NOT NULL
        );
        CREATE TABLE verse_pages (
            verse_id INTEGER PRIMARY KEY,
            page_number INTEGER NOT NULL
        );
        CREATE TABLE verse_highlights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            verse_id INTEGER NOT NULL,
            page_number INTEGER NOT NULL,
            line INTEGER NOT NULL,
            left_x REAL NOT NULL,
            right_x REAL NOT NULL,
            top_y REAL NOT NULL,
            bottom_y REAL NOT NULL
        );
        CREATE TABLE verse_markers (
            verse_id INTEGER PRIMARY KEY,
            page_number INTEGER NOT NULL,
            line INTEGER NOT NULL,
            center_x REAL NOT NULL,
            center_y REAL NOT NULL
        );
        CREATE TABLE chapter_headers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            page_number INTEGER NOT NULL,
            chapter_number INTEGER NOT NULL,
            line INTEGER NOT NULL,
            left_x REAL NOT NULL,
            top_y REAL NOT NULL,
            right_x REAL NOT NULL,
            bottom_y REAL NOT NULL
        );
        CREATE TABLE quarter_markers (
            page_number INTEGER PRIMARY KEY,
            quarter_id INTEGER NOT NULL,
            hizb_number INTEGER NOT NULL,
            hizb_fraction INTEGER NOT NULL,
            line INTEGER NOT NULL,
            left_x REAL NOT NULL,
            top_y REAL NOT NULL,
            right_x REAL NOT NULL,
            bottom_y REAL NOT NULL
        );
        CREATE INDEX idx_vp_page ON verse_pages(page_number);
        CREATE INDEX idx_vh_page ON verse_highlights(page_number);
        CREATE INDEX idx_vh_verse ON verse_highlights(verse_id);
        CREATE INDEX idx_vm_page ON verse_markers(page_number);
        CREATE INDEX idx_ch_page ON chapter_headers(page_number);
        """
    )

    dst.executemany("INSERT INTO pages VALUES (?, ?, ?, ?, ?)", pages_rows)
    dst.executemany("INSERT INTO quarters VALUES (?, ?)", sorted(quarters_1405.items()))
    dst.executemany("INSERT INTO verse_pages VALUES (?, ?)", sorted(verse_pages.items()))
    dst.executemany(
        "INSERT INTO verse_highlights (verse_id, page_number, line, left_x, right_x, top_y, bottom_y) VALUES (?, ?, ?, ?, ?, ?, ?)",
        highlights_rows,
    )
    dst.executemany("INSERT INTO verse_markers VALUES (?, ?, ?, ?, ?)", markers_rows)
    dst.executemany(
        "INSERT INTO chapter_headers (page_number, chapter_number, line, left_x, top_y, right_x, bottom_y) VALUES (?, ?, ?, ?, ?, ?, ?)",
        chapter_headers_rows,
    )
    dst.executemany("INSERT INTO quarter_markers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", quarter_markers_rows)
    dst.commit()
    dst.execute("VACUUM")
    dst.close()

    db_size = os.path.getsize(out_db)
    print(f"Built {out_db} ({db_size / 1024:.1f} KiB)")

    pack_meta = json.dumps(
        {"version": 2, "width": IMG_W, "height": IMG_H, "true_alpha": True},
        indent=2,
    )

    # 8. Package king-fahd-1405.zip (STORE PNGs since they're already compressed; DEFLATE SQLite DB & JSON)
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    tmp_zip = args.output + ".part"
    with zipfile.ZipFile(tmp_zip, "w") as zf:
        zf.writestr("pack_v2.json", pack_meta, compress_type=zipfile.ZIP_DEFLATED)
        zf.write(out_db, "madani_1405.db", compress_type=zipfile.ZIP_DEFLATED)
        for page_num in range(1, 605):
            src_png = os.path.join(true_alpha_dir, f"page{page_num:03d}.png")
            zf.write(src_png, f"pages/page{page_num:03d}.png", compress_type=zipfile.ZIP_STORED)
    os.replace(tmp_zip, args.output)
    zip_size = os.path.getsize(args.output)
    print(f"Packaged {args.output} ({zip_size / (1024 * 1024):.2f} MiB)")


if __name__ == "__main__":
    main()
