#!/usr/bin/env python3
"""
Detects exact normalized bounding boxes for all quarter star markers (۞)
baked into the 1440x232 Mushaf line PNGs, using exact template matching
anchored around each quarter's `first_verse_id` highlight in `quran.db`.

Outputs `src/data/quarterMarkers.json`.
"""
import json
import math
import os
import sqlite3
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(ROOT, "assets", "databases", "quran.db")
IMG_DIR = os.path.join(ROOT, "assets", "quran-images")
OUT_PATH = os.path.join(ROOT, "src", "data", "quarterMarkers.json")


def decode_png_alpha(path: str):
    with open(path, "rb") as f:
        if f.read(8) != b"\x89PNG\r\n\x1a\n":
            raise ValueError(f"Not a PNG: {path}")
        idat = bytearray()
        trns = None
        w = h = bd = ct = 0
        while True:
            hdr = f.read(8)
            if not hdr:
                break
            ln, ctype = struct.unpack(">I4s", hdr)
            data = f.read(ln)
            f.read(4)
            if ctype == b"IHDR":
                w, h, bd, ct = struct.unpack(">IIBB", data[:10])
            elif ctype == b"tRNS":
                trns = data
            elif ctype == b"IDAT":
                idat.extend(data)
            elif ctype == b"IEND":
                break
    raw = zlib.decompress(bytes(idat))
    bpp = {3: 1, 4: 2, 6: 4}[ct]
    stride = w * bpp
    recon = bytearray(h * stride)
    pos = 0
    for y in range(h):
        ft = raw[pos]
        pos += 1
        row_start = y * stride
        prev_start = (y - 1) * stride
        for x in range(stride):
            v = raw[pos]
            pos += 1
            a = recon[row_start + x - bpp] if x >= bpp else 0
            b = recon[prev_start + x] if y > 0 else 0
            c = recon[prev_start + x - bpp] if (y > 0 and x >= bpp) else 0
            if ft == 0:
                val = v
            elif ft == 1:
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
                raise ValueError(f"Unknown PNG filter: {ft}")
            recon[row_start + x] = val

    alpha = bytearray(w * h)
    if ct == 3:
        for i in range(w * h):
            idx = recon[i]
            alpha[i] = trns[idx] if (trns is not None and idx < len(trns)) else 255
    elif ct == 6:
        for i in range(w * h):
            alpha[i] = recon[i * 4 + 3]
    elif ct == 4:
        for i in range(w * h):
            alpha[i] = recon[i * 2 + 1]
    return w, h, alpha


def extract_template():
    """Extract the exact star template from page 7, line 9 (x=634..664, y=120..150)."""
    w, h, alpha = decode_png_alpha(os.path.join(IMG_DIR, "7", "9.png"))
    tx0, tx1, ty0, ty1 = 634, 665, 120, 151
    tw, th = tx1 - tx0, ty1 - ty0
    tmpl = [alpha[y * w + x] for y in range(ty0, ty1) for x in range(tx0, tx1)]
    norm = math.sqrt(sum(v * v for v in tmpl))
    return tw, th, tmpl, norm


def find_star(alpha, w, h, tw, th, tmpl, tmpl_norm, x_min, x_max, y_min, y_max):
    best_score = -1.0
    best_xy = (0, 0)
    x_min = max(0, x_min)
    x_max = min(w - tw, x_max)
    y_min = max(0, y_min)
    y_max = min(h - th, y_max)

    # Precompute nonzero indices of template and 5-point coarse probe for fast rejection
    nz = [(dy * tw + dx, dy, dx, tmpl[dy * tw + dx]) for dy in range(th) for dx in range(tw) if tmpl[dy * tw + dx] > 0]
    probes = [(dy, dx) for dy in range(th) for dx in range(tw) if tmpl[dy * tw + dx] >= 220][:: max(1, len(nz) // 8)][:6]

    for y in range(y_min, y_max + 1):
        for x in range(x_min, x_max + 1):
            # Fast coarse check: at least 4 of 6 strong template pixels must be opaque
            hits = 0
            for pdy, pdx in probes:
                if alpha[(y + pdy) * w + (x + pdx)] > 64:
                    hits += 1
            if hits < 4:
                continue
            dot = 0
            for _, dy, dx, tv in nz:
                dot += alpha[(y + dy) * w + (x + dx)] * tv
            if dot <= 0:
                continue
            patch_sq = 0
            for dy in range(th):
                row_off = (y + dy) * w + x
                for dx in range(tw):
                    av = alpha[row_off + dx]
                    patch_sq += av * av
            score = dot / (tmpl_norm * math.sqrt(patch_sq))
            if score > best_score:
                best_score = score
                best_xy = (x, y)
    return best_score, best_xy[0], best_xy[1]


def refine_star_bbox(alpha, w, h, bx, by, tw, th):
    """
    Given a template match at (bx, by, tw, th), collect all 8-connected
    nonzero-alpha (alpha > 0) components whose pixels intersect the template
    core, and return their exact tight bounding box with 1px transparent padding.
    """
    cx = bx + tw / 2.0
    cy = by + th / 2.0
    # Search window generously covers any slight glyph size variation
    sx0 = max(0, bx - 10)
    sy0 = max(0, by - 10)
    sx1 = min(w, bx + tw + 10)
    sy1 = min(h, by + th + 10)

    visited = set()
    min_x, min_y = w, h
    max_x, max_y = -1, -1

    for sy in range(sy0, sy1):
        for sx in range(sx0, sx1):
            if (sx, sy) in visited or alpha[sy * w + sx] == 0:
                continue
            # BFS connected component (clamped to a reasonable radius around the star)
            queue = [(sx, sy)]
            visited.add((sx, sy))
            comp = []
            c_min_x = c_max_x = sx
            c_min_y = c_max_y = sy
            hits_core = False
            while queue:
                px, py = queue.pop()
                comp.append((px, py))
                if px < c_min_x: c_min_x = px
                if px > c_max_x: c_max_x = px
                if py < c_min_y: c_min_y = py
                if py > c_max_y: c_max_y = py
                if bx - 2 <= px <= bx + tw + 1 and by - 2 <= py <= by + th + 1:
                    hits_core = True
                for ny in (py - 1, py, py + 1):
                    if ny < sy0 or ny >= sy1:
                        continue
                    for nx in (px - 1, px, px + 1):
                        if nx < sx0 or nx >= sx1:
                            continue
                        if (nx, ny) not in visited and alpha[ny * w + nx] > 0:
                            visited.add((nx, ny))
                            queue.append((nx, ny))

            # Include component if it overlaps the star core and isn't a huge adjacent Arabic word
            comp_w = c_max_x - c_min_x + 1
            comp_h = c_max_y - c_min_y + 1
            comp_cx = (c_min_x + c_max_x) / 2.0
            comp_cy = (c_min_y + c_max_y) / 2.0
            if hits_core and comp_w <= tw + 12 and comp_h <= th + 12 and abs(comp_cx - cx) <= tw * 0.65 and abs(comp_cy - cy) <= th * 0.65:
                if c_min_x < min_x: min_x = c_min_x
                if c_min_y < min_y: min_y = c_min_y
                if c_max_x > max_x: max_x = c_max_x
                if c_max_y > max_y: max_y = c_max_y

    if max_x < min_x:
        min_x, min_y, max_x, max_y = bx, by, bx + tw - 1, by + th - 1

    # Add up to 2px padding per side without stepping onto non-star pixels
    x0, y0, x1, y1 = min_x, min_y, max_x + 1, max_y + 1
    for _ in range(2):
        if x0 > 0 and all(alpha[y * w + (x0 - 1)] == 0 for y in range(y0, y1)):
            x0 -= 1
        if x1 < w and all(alpha[y * w + x1] == 0 for y in range(y0, y1)):
            x1 += 1
        if y0 > 0 and all(alpha[(y0 - 1) * w + x] == 0 for x in range(x0, x1)):
            y0 -= 1
        if y1 < h and all(alpha[y1 * w + x] == 0 for x in range(x0, x1)):
            y1 += 1
    return x0, y0, x1, y1


def main():
    tw, th, tmpl, tmpl_norm = extract_template()
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    quarters = cur.execute(
        "SELECT identifier, hizb_number, hizb_fraction, start_page, first_verse_id "
        "FROM quarters ORDER BY identifier ASC"
    ).fetchall()

    results = {}
    low_scores = []

    for qid, hizb_num, hizb_frac, start_page, first_verse_id in quarters:
        if qid == 0:
            # Quarter 0 (Al-Fatihah 1:1) has no star marker on page 1
            continue

        hl = cur.execute(
            "SELECT line, left_x, right_x FROM verse_highlights "
            "WHERE page_number = ? AND verse_id = ? "
            "ORDER BY line ASC, right_x DESC LIMIT 1",
            (start_page, first_verse_id),
        ).fetchone()
        if not hl:
            print(f"WARNING: No highlight for qid={qid} page={start_page} verse={first_verse_id}")
            continue

        line, left_x, right_x = hl
        img_path = os.path.join(IMG_DIR, str(start_page), f"{line + 1}.png")
        w, h, alpha = decode_png_alpha(img_path)

        rx_px = int(round(right_x * w))
        # Narrow search around the right edge of the quarter's first verse
        score, bx, by = find_star(
            alpha, w, h, tw, th, tmpl, tmpl_norm,
            rx_px - 140, rx_px + 40, 80, 175
        )
        # Fallback: full-line scan if narrow search didn't find a strong match
        if score < 0.85:
            score, bx, by = find_star(
                alpha, w, h, tw, th, tmpl, tmpl_norm,
                0, w - tw, 50, h - th
            )

        if score < 0.85:
            low_scores.append((qid, start_page, line, score, bx, by))
        else:
            x0, y0, x1, y1 = refine_star_bbox(alpha, w, h, bx, by, tw, th)
            results[str(start_page)] = {
                "quarterId": qid,
                "hizbNumber": hizb_num,
                "hizbFraction": hizb_frac,
                "line": line,
                "left": round(x0 / w, 6),
                "top": round(y0 / h, 6),
                "right": round(x1 / w, 6),
                "bottom": round(y1 / h, 6),
            }

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(f"Detected {len(results)} / {len(quarters) - 1} quarter stars.")
    if low_scores:
        print(f"Low-score entries ({len(low_scores)}):")
        for item in low_scores:
            print(" ", item)


if __name__ == "__main__":
    main()
