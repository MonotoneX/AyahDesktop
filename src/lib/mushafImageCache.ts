import { assetBaseUrl } from "@/lib/tauri";

export type DecodedLineImage = ImageBitmap | HTMLImageElement;
export type DecodedPageLines = Array<DecodedLineImage | null>;

/** Native Mushaf PNG dimensions & layout math (matches 15-line 1440x2400 grid with 36px top/bottom overlap). */
export const MUSHAF_NATIVE_WIDTH = 1440;
export const MUSHAF_ROW_STEP = 160;
export const MUSHAF_LINE_HEIGHT = 232;
/** 14 * 160 + 232 = 2472 logical px (36px above row 0 and 36px below row 14). */
export const MUSHAF_CANVAS_HEIGHT = 2472;

const MAX_DECODED_PAGES = 16;
/** Empty transparent 1440x232 Mushaf line PNGs are ~148 bytes. */
const EMPTY_PNG_BYTE_THRESHOLD = 200;

const decodedPageCache = new Map<string, DecodedPageLines>();
const inFlightLoads = new Map<string, Promise<DecodedPageLines>>();

let supportsFetchCustomScheme = true;
let supportsBitmapResize = typeof createImageBitmap === "function";
let headerScratchCanvas: HTMLCanvasElement | null = null;

function cacheKey(pageNumber: number, bucketWidth: number): string {
  return `${pageNumber}@${bucketWidth}`;
}

/**
 * Quantizes target CSS width * DPR into 160px buckets (480..1440) so decoded
 * bitmaps stay Retina-crisp while avoiding cache invalidation on minor resizes.
 */
export function quantizeMushafWidth(targetCssWidthPx: number): number {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const physical = Math.max(480, Math.ceil(targetCssWidthPx * dpr));
  return Math.min(MUSHAF_NATIVE_WIDTH, Math.ceil(physical / 160) * 160);
}

function closeDecodedLines(lines: DecodedPageLines) {
  for (const item of lines) {
    if (item && typeof ImageBitmap !== "undefined" && item instanceof ImageBitmap) {
      try {
        item.close();
      } catch {
        // ignore already-closed bitmap
      }
    }
  }
}

function isLineUsable(item: DecodedLineImage | null): item is DecodedLineImage {
  if (!item) return false;
  if (typeof ImageBitmap !== "undefined" && item instanceof ImageBitmap) {
    return item.width > 0 && item.height > 0;
  }
  return (item as HTMLImageElement).naturalWidth > 0;
}

function storeDecodedPage(key: string, lines: DecodedPageLines) {
  const existing = decodedPageCache.get(key);
  if (existing && existing !== lines) {
    closeDecodedLines(existing);
    decodedPageCache.delete(key);
  }
  while (decodedPageCache.size >= MAX_DECODED_PAGES) {
    const oldestKey = decodedPageCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = decodedPageCache.get(oldestKey);
    decodedPageCache.delete(oldestKey);
    if (evicted) closeDecodedLines(evicted);
  }
  decodedPageCache.set(key, lines);
}

function loadViaImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (typeof img.decode === "function") {
        img
          .decode()
          .then(() => resolve(img))
          .catch(() => resolve(img));
      } else {
        resolve(img);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function loadSingleLine(
  url: string,
  bucketWidth: number
): Promise<DecodedLineImage | null> {
  if (supportsFetchCustomScheme && typeof createImageBitmap === "function") {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      // Skip completely blank transparent line PNGs (~148 bytes) with zero decode cost
      if (blob.size <= EMPTY_PNG_BYTE_THRESHOLD) {
        return null;
      }
      if (supportsBitmapResize && bucketWidth < MUSHAF_NATIVE_WIDTH) {
        try {
          return await createImageBitmap(blob, {
            resizeWidth: bucketWidth,
            resizeQuality: "high",
          });
        } catch {
          supportsBitmapResize = false;
        }
      }
      return await createImageBitmap(blob);
    } catch {
      // Custom scheme fetch may be disallowed on some platforms; fall back permanently
      supportsFetchCustomScheme = false;
    }
  }
  return loadViaImageElement(url);
}

/** Synchronous LRU lookup (touches recency) so preloaded pages paint on frame 0. */
export function getCachedPageLinesSync(
  pageNumber: number,
  bucketWidth: number
): DecodedPageLines | null {
  const key = cacheKey(pageNumber, bucketWidth);
  const hit = decodedPageCache.get(key);
  if (!hit) return null;
  // Touch LRU recency
  decodedPageCache.delete(key);
  decodedPageCache.set(key, hit);
  return hit;
}

/** Loads & decodes all 15 line images for a page in parallel, with deduplication & LRU caching. */
export function loadPageLines(
  pageNumber: number,
  bucketWidth: number
): Promise<DecodedPageLines> {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  const key = cacheKey(clamped, bucketWidth);
  const cached = getCachedPageLinesSync(clamped, bucketWidth);
  if (cached) {
    return Promise.resolve(cached);
  }

  const pending = inFlightLoads.get(key);
  if (pending) {
    return pending;
  }

  const baseUrl = assetBaseUrl();
  const promise = Promise.all(
    Array.from({ length: 15 }, (_, idx) =>
      loadSingleLine(`${baseUrl}/quran-images/${clamped}/${idx + 1}.png`, bucketWidth)
    )
  )
    .then((lines) => {
      storeDecodedPage(key, lines);
      inFlightLoads.delete(key);
      return lines;
    })
    .catch((err) => {
      inFlightLoads.delete(key);
      throw err;
    });

  inFlightLoads.set(key, promise);
  return promise;
}

/** Warms the decoded LRU cache for an adjacent page in the background. */
export function preloadPageLines(pageNumber: number, bucketWidth: number): void {
  if (pageNumber < 1 || pageNumber > 604) return;
  const key = cacheKey(pageNumber, bucketWidth);
  if (decodedPageCache.has(key) || inFlightLoads.has(key)) return;
  void loadPageLines(pageNumber, bucketWidth).catch(() => {});
}

export interface CanvasQuarterStar {
  line: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  color: string;
}

export interface PaintMushafCanvasOptions {
  bucketWidth: number;
  inkColor: string;
  /** Map of line index (0..14) -> hex color for colored chapter titles. */
  coloredHeaderLines: Map<number, string>;
  quarterStar: CanvasQuarterStar | null;
}

/**
 * Composites all 15 decoded Mushaf line bitmaps onto a single `<canvas>` (mirroring
 * Android's `QuranPageImageView.onDraw()` + `ALPHA_8` hardware tinting):
 * - Single `source-in` pass tints all normal lines to `inkColor` (zero CSS filters!)
 * - `source-atop` clipped pass colors the quarter star (`۞`) with zero duplicate fetches
 * - Reusable 1-line scratch canvas tints colored Surah headers cleanly without touching neighbors
 */
export function paintMushafPageCanvas(
  canvas: HTMLCanvasElement,
  lines: DecodedPageLines,
  options: PaintMushafCanvasOptions
): void {
  const { bucketWidth, inkColor, coloredHeaderLines, quarterStar } = options;
  const scale = bucketWidth / MUSHAF_NATIVE_WIDTH;
  const canvasW = bucketWidth;
  const canvasH = Math.round(MUSHAF_CANVAS_HEIGHT * scale);
  const rowStep = MUSHAF_ROW_STEP * scale;
  const lineH = MUSHAF_LINE_HEIGHT * scale;

  if (canvas.width !== canvasW || canvas.height !== canvasH) {
    canvas.width = canvasW;
    canvas.height = canvasH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // 1. Draw all normal lines (skip colored chapter header lines for step 4)
  ctx.globalCompositeOperation = "source-over";
  for (let i = 0; i < 15; i++) {
    if (coloredHeaderLines.has(i)) continue;
    const img = lines[i];
    if (!isLineUsable(img)) continue;
    ctx.drawImage(img, 0, i * rowStep, canvasW, lineH);
  }

  // 2. Tint all normal ink in a single hardware-accelerated pass (replaces 15x CSS filter)
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = inkColor;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // 3. Tint the quarter star (`۞`) in-place using destination alpha mask (zero extra image load)
  if (quarterStar) {
    const sx = quarterStar.left * canvasW;
    const sy = quarterStar.line * rowStep + quarterStar.top * lineH;
    const sw = (quarterStar.right - quarterStar.left) * canvasW;
    const sh = (quarterStar.bottom - quarterStar.top) * lineH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = quarterStar.color;
    ctx.fillRect(sx, sy, sw, sh);
    ctx.restore();
  }

  // 4. Composite any colored chapter title lines using a tiny reusable 1-line scratch canvas
  if (coloredHeaderLines.size > 0) {
    const scratchH = Math.max(1, Math.ceil(lineH));
    if (!headerScratchCanvas) {
      headerScratchCanvas = document.createElement("canvas");
    }
    if (
      headerScratchCanvas.width !== canvasW ||
      headerScratchCanvas.height !== scratchH
    ) {
      headerScratchCanvas.width = canvasW;
      headerScratchCanvas.height = scratchH;
    }
    const sctx = headerScratchCanvas.getContext("2d");
    if (sctx) {
      ctx.globalCompositeOperation = "source-over";
      for (const [lineIdx, color] of coloredHeaderLines) {
        const img = lines[lineIdx];
        if (!isLineUsable(img)) continue;
        sctx.clearRect(0, 0, canvasW, scratchH);
        sctx.globalCompositeOperation = "source-over";
        sctx.imageSmoothingEnabled = true;
        sctx.imageSmoothingQuality = "high";
        sctx.drawImage(img, 0, 0, canvasW, lineH);
        sctx.globalCompositeOperation = "source-in";
        sctx.fillStyle = color;
        sctx.fillRect(0, 0, canvasW, scratchH);
        ctx.drawImage(headerScratchCanvas, 0, lineIdx * rowStep);
      }
    }
  }

  ctx.globalCompositeOperation = "source-over";
}
