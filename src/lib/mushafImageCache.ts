import { assetBaseUrl } from "@/lib/tauri";

export type DecodedLineImage = ImageBitmap | HTMLImageElement | HTMLCanvasElement;
export type DecodedPageLines = Array<DecodedLineImage | null>;

/** Native Mushaf PNG dimensions & layout math (matches 15-line 1440x2400 grid with 36px top/bottom overlap). */
export const MUSHAF_NATIVE_WIDTH = 1440;
export const MUSHAF_ROW_STEP = 160;
export const MUSHAF_LINE_HEIGHT = 232;
/** 14 * 160 + 232 = 2472 logical px (36px above row 0 and 36px below row 14). */
export const MUSHAF_CANVAS_HEIGHT = 2472;

/** Native King Fahd 1405H full-page PNG dimensions (1920x3106 true-alpha anti-aliased PNGs). */
export const KING_FAHD_NATIVE_WIDTH = 1920;
export const KING_FAHD_NATIVE_HEIGHT = 3106;

/** Empty transparent 1440x232 Mushaf line PNGs are ~148 bytes. */
const EMPTY_PNG_BYTE_THRESHOLD = 200;

let supportsFetchCustomScheme = true;
let headerScratchCanvas: HTMLCanvasElement | null = null;
let downscaleMidCanvas: HTMLCanvasElement | null = null;

/**
 * Quantizes target CSS width * effective DPR into 160px buckets (480..1440).
 * Enforces at least 1.5x supersampling on 1x displays so the final CSS canvas
 * downscale stays strictly below 2x (preventing aliasing on older WebKitGTK/Skia
 * compositors such as Ubuntu 22.04 AppImages) while keeping memory bounded.
 */
export function quantizeMushafWidth(
  targetCssWidthPx: number,
  maxNativeWidth: number = MUSHAF_NATIVE_WIDTH
): number {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const effectiveScale = Math.max(dpr, 1.5);
  const physical = Math.max(480, Math.ceil(targetCssWidthPx * effectiveScale));
  return Math.min(maxNativeWidth, Math.ceil(physical / 160) * 160);
}

export function releaseDecodedLines(lines: DecodedPageLines): void {
  for (const item of lines) {
    if (!item) continue;
    if (typeof ImageBitmap !== "undefined" && item instanceof ImageBitmap) {
      try {
        item.close();
      } catch {
        // ignore already-closed bitmap
      }
    } else if (item instanceof HTMLCanvasElement) {
      item.width = 0;
      item.height = 0;
    }
  }
}

function isLineUsable(item: DecodedLineImage | null): item is DecodedLineImage {
  if (!item) return false;
  if (item instanceof HTMLImageElement) {
    return item.naturalWidth > 0;
  }
  return item.width > 0 && item.height > 0;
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

/**
 * Progressively downscales a native 1440x232 Mushaf line bitmap in <=2x steps
 * using Canvas2D (`imageSmoothingQuality = "high"`), avoiding single-pass >2x
 * downscales and WebKitGTK 2.50's `createImageBitmap({ resizeWidth })` aliasing.
 * Closes the full-resolution source bitmap immediately once downscaled.
 */
function downscaleLineBitmap(
  source: ImageBitmap,
  bucketWidth: number
): DecodedLineImage {
  if (bucketWidth >= source.width) {
    return source;
  }

  const targetW = bucketWidth;
  const targetH = Math.max(
    1,
    Math.round((source.height * bucketWidth) / source.width)
  );

  try {
    let curSource: CanvasImageSource = source;
    let curW = source.width;
    let curH = source.height;

    // Step down by at most 2x per pass so bilinear/Skia sampling never aliases
    while (curW > targetW * 2) {
      const nextW = Math.max(targetW, Math.ceil(curW / 2));
      const nextH = Math.max(targetH, Math.ceil(curH / 2));
      const mid: HTMLCanvasElement =
        curSource === downscaleMidCanvas
          ? document.createElement("canvas")
          : (downscaleMidCanvas ??= document.createElement("canvas"));
      if (mid.width < nextW || mid.height < nextH) {
        mid.width = nextW;
        mid.height = nextH;
      }
      const mctx = mid.getContext("2d");
      if (!mctx) return source;
      mctx.clearRect(0, 0, nextW, nextH);
      mctx.imageSmoothingEnabled = true;
      mctx.imageSmoothingQuality = "high";
      mctx.drawImage(curSource, 0, 0, curW, curH, 0, 0, nextW, nextH);
      curSource = mid;
      curW = nextW;
      curH = nextH;
    }

    const dst = document.createElement("canvas");
    dst.width = targetW;
    dst.height = targetH;
    const dctx = dst.getContext("2d");
    if (!dctx) return source;
    dctx.imageSmoothingEnabled = true;
    dctx.imageSmoothingQuality = "high";
    dctx.drawImage(curSource, 0, 0, curW, curH, 0, 0, targetW, targetH);

    try {
      source.close();
    } catch {
      // ignore already-closed bitmap
    }
    return dst;
  } catch {
    return source;
  }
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
      const decoded = await createImageBitmap(blob);
      return downscaleLineBitmap(decoded, bucketWidth);
    } catch {
      // Custom scheme fetch may be disallowed on some platforms; fall back permanently
      supportsFetchCustomScheme = false;
    }
  }
  return loadViaImageElement(url);
}

/**
 * Loads & decodes all 15 line images for a page in parallel (backed by Rust's
 * compressed `PngLruCache`). Callers must release the returned bitmaps via
 * `releaseDecodedLines()` immediately after compositing onto `<canvas>`.
 */
export function loadPageLines(
  pageNumber: number,
  bucketWidth: number
): Promise<DecodedPageLines> {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  const baseUrl = assetBaseUrl();
  return Promise.all(
    Array.from({ length: 15 }, (_, idx) =>
      loadSingleLine(`${baseUrl}/quran-images/${clamped}/${idx + 1}.png`, bucketWidth)
    )
  );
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

export interface CanvasNormalizedBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  color: string;
}

export interface PaintKingFahdCanvasOptions {
  bucketWidth: number;
  inkColor: string;
  coloredHeaderBoxes: CanvasNormalizedBox[];
  quarterStar: CanvasNormalizedBox | null;
}

/**
 * Loads and progressively downscales a single full-page King Fahd 1405H PNG (`1920x3106`).
 */
export function loadKingFahdPageImage(
  pageNumber: number,
  bucketWidth: number
): Promise<DecodedLineImage | null> {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  const baseUrl = assetBaseUrl();
  const cappedBucket = Math.min(KING_FAHD_NATIVE_WIDTH, bucketWidth);
  return loadSingleLine(
    `${baseUrl}/king-fahd-1405/${clamped}.png`,
    cappedBucket
  );
}

/**
 * Composites a full-page King Fahd 1405H true-alpha PNG onto a single `<canvas>`:
 * - Single `source-in` pass tints all page ink to `inkColor` (light/dark/darker_night)
 * - Clipped `source-atop` passes color the quarter star (`۞`) and optional Meccan/Medinan
 *   Surah title calligraphy inside each baked-in Surah banner without touching the banner frame
 */
export function paintKingFahdPageCanvas(
  canvas: HTMLCanvasElement,
  pageImage: DecodedLineImage | null,
  options: PaintKingFahdCanvasOptions
): void {
  const { bucketWidth, inkColor, coloredHeaderBoxes, quarterStar } = options;
  const canvasW = Math.min(KING_FAHD_NATIVE_WIDTH, bucketWidth);
  const canvasH = Math.round(
    (KING_FAHD_NATIVE_HEIGHT * canvasW) / KING_FAHD_NATIVE_WIDTH
  );

  if (canvas.width !== canvasW || canvas.height !== canvasH) {
    canvas.width = canvasW;
    canvas.height = canvasH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, canvasW, canvasH);
  if (!isLineUsable(pageImage)) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // 1. Draw full page bitmap
  ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(pageImage, 0, 0, canvasW, canvasH);

  // 2. Single hardware-accelerated ink tint pass
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = inkColor;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // 3. Optional quarter star (`۞`) color tint via clipped destination-alpha mask
  if (quarterStar) {
    const sx = quarterStar.left * canvasW;
    const sy = quarterStar.top * canvasH;
    const sw = (quarterStar.right - quarterStar.left) * canvasW;
    const sh = (quarterStar.bottom - quarterStar.top) * canvasH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = quarterStar.color;
    ctx.fillRect(sx, sy, sw, sh);
    ctx.restore();
  }

  // 4. Optional Meccan/Medinan Surah title calligraphy tint inside each baked-in banner
  if (coloredHeaderBoxes.length > 0) {
    for (const box of coloredHeaderBoxes) {
      const bx = box.left * canvasW;
      const by = box.top * canvasH;
      const bw = (box.right - box.left) * canvasW;
      const bh = (box.bottom - box.top) * canvasH;

      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.clip();
      ctx.globalCompositeOperation = "source-atop";
      ctx.fillStyle = box.color;
      ctx.fillRect(bx, by, bw, bh);
      ctx.restore();
    }
  }

  ctx.globalCompositeOperation = "source-over";
}
