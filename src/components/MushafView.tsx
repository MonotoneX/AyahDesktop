import * as React from "react";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import verseMarkerLight from "@/assets/ornaments/verse_marker_light.png";
import verseMarkerDark from "@/assets/ornaments/verse_marker_dark.png";
import pageMarkerLight from "@/assets/ornaments/page_marker_light.png";
import pageMarkerDark from "@/assets/ornaments/page_marker_dark.png";
import chapterHeaderLight from "@/assets/ornaments/chapter_header_light.png";
import chapterHeaderDark from "@/assets/ornaments/chapter_header_dark.png";
import quarterMarkersData from "@/data/quarterMarkers.json";
import {
  type CanvasNormalizedBox,
  type CanvasQuarterStar,
  KING_FAHD_NATIVE_WIDTH,
  loadKingFahdPageImage,
  loadPageLines,
  MUSHAF_NATIVE_WIDTH,
  paintKingFahdPageCanvas,
  paintMushafPageCanvas,
  quantizeMushafWidth,
  releaseDecodedLines,
} from "@/lib/mushafImageCache";
import { getCachedPageSync, preloadPagesData } from "@/lib/pageCache";
import {
  type ChapterHeader,
  type MushafLayout,
  type MushafPageData,
  type Verse,
  type VerseHighlight,
} from "@/lib/tauri";
import { type ResolvedTheme, useResolvedTheme } from "@/lib/theme";
import {
  CHAPTER_REVELATION_COLORS,
  cn,
  formatQuarterShort,
  QUARTER_FRACTION_COLORS,
  toAr,
} from "@/lib/utils";
import { pageAtomFamily, pageAtomKey } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";

interface QuarterStarBox {
  quarterId: number;
  hizbNumber: number;
  hizbFraction: number;
  line: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const QUARTER_STAR_BY_PAGE = quarterMarkersData as Record<string, QuarterStarBox>;

const THEME_INK_COLORS: Record<ResolvedTheme, string> = {
  light: "#1a1612",
  dark: "#eae4d8",
  darker_night: "#c8c2b8",
};

interface IndexedLineData {
  lineIdx: number;
  highlights: VerseHighlight[];
  activeHeader: ChapterHeader | null;
  headerColor: string | null;
  markers: Verse[];
}

function MushafPageSkeleton({
  widthPx,
  mushafLayout,
}: {
  widthPx: number;
  mushafLayout: MushafLayout;
}) {
  return (
    <article
      style={{ width: `min(${widthPx}px, 100%)` }}
      className="flex shrink-0 flex-col rounded-2xl border border-mushaf-frame bg-mushaf-paper px-6 py-2.5 shadow-lg"
    >
      {/* Header skeleton */}
      <div className="mb-1.5 flex items-center justify-between border-b border-line px-1 pb-1.5">
        <div className="h-4 w-24 animate-pulse rounded bg-line/60" />
        <div className="h-4 w-28 animate-pulse rounded bg-line/60" />
      </div>

      {/* 15-line Mushaf skeleton matching compact page aspect ratio */}
      <div
        className="grid w-full grid-rows-15 gap-0.5 py-1"
        style={{
          aspectRatio:
            mushafLayout === "king_fahd_1405" ? "1920 / 3106" : "1440 / 2400",
        }}
      >
        {Array.from({ length: 15 }, (_, idx) => (
          <div key={idx} className="flex items-center justify-center px-2">
            <div
              className="h-[58%] animate-pulse rounded-md bg-line/45"
              style={{ width: idx === 0 || idx === 14 ? "76%" : "96%" }}
            />
          </div>
        ))}
      </div>

      {/* Footer skeleton */}
      <div className="mt-1.5 flex items-center justify-center border-t border-line pt-1.5">
        <div className="h-7 w-20 animate-pulse rounded-full bg-line/50" />
      </div>
    </article>
  );
}

const BOOKMARK_ICON_COLORS: Record<string, string> = {
  blue: "#0085cc",
  red: "#d64545",
  green: "#2e9e62",
  amber: "#d99b26",
};

interface MushafPageCanvasProps {
  pageNumber: number;
  bucketWidth: number;
  inkColor: string;
  coloredHeaderLines: Map<number, string>;
  quarterStar: (CanvasQuarterStar & { hizbFraction: number }) | null;
  isActive: boolean;
}

/**
 * Single `<canvas>` compositor for all 15 Mushaf line PNGs (mirroring Android's
 * `QuranPageImageView.onDraw()` + `ALPHA_8` hardware tinting):
 * - Relies on the mounted `[prev, current, next]` sliding spread canvases and Rust's
 *   compressed `PngLruCache` so decoded line bitmaps are released immediately after paint
 * - Eliminates 15 DOM `<img>` nodes, 15 dark-mode CSS filters, and duplicate mask fetches
 */
const MushafPageCanvas = React.memo(function MushafPageCanvas({
  pageNumber,
  bucketWidth,
  inkColor,
  coloredHeaderLines,
  quarterStar,
  isActive,
}: MushafPageCanvasProps) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    const paintOptions = {
      bucketWidth,
      inkColor,
      coloredHeaderLines,
      quarterStar,
    };

    void loadPageLines(pageNumber, bucketWidth).then((lines) => {
      try {
        if (cancelled) return;
        const el = canvasRef.current;
        if (!el) return;
        paintMushafPageCanvas(el, lines, paintOptions);
      } finally {
        releaseDecodedLines(lines);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [pageNumber, bucketWidth, inkColor, coloredHeaderLines, quarterStar]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid={isActive ? "mushaf-page-canvas" : undefined}
      data-page={pageNumber}
      data-layout="king_abdullah"
      data-has-colored-header={coloredHeaderLines.size > 0 ? "true" : undefined}
      data-quarter-fraction={quarterStar ? String(quarterStar.hizbFraction) : undefined}
      className="pointer-events-none absolute top-[-1.5%] left-0 z-20 h-[103%] w-full"
    />
  );
});

interface KingFahdPageCanvasProps {
  pageNumber: number;
  bucketWidth: number;
  inkColor: string;
  coloredHeaderBoxes: CanvasNormalizedBox[];
  quarterStar: (CanvasNormalizedBox & { hizbFraction: number }) | null;
  isActive: boolean;
}

/**
 * Single `<canvas>` renderer for full-page King Fahd 1405H transparent PNGs (`1260x2038`),
 * applying hardware-accelerated `source-in` ink tinting + clipped `source-atop` tints
 * for optional Meccan/Medinan Surah calligraphy titles and quarter stars (`۞`).
 */
const KingFahdPageCanvas = React.memo(function KingFahdPageCanvas({
  pageNumber,
  bucketWidth,
  inkColor,
  coloredHeaderBoxes,
  quarterStar,
  isActive,
}: KingFahdPageCanvasProps) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    const paintOptions = {
      bucketWidth,
      inkColor,
      coloredHeaderBoxes,
      quarterStar,
    };

    void loadKingFahdPageImage(pageNumber, bucketWidth).then((img) => {
      try {
        if (cancelled) return;
        const el = canvasRef.current;
        if (!el) return;
        paintKingFahdPageCanvas(el, img, paintOptions);
      } finally {
        releaseDecodedLines([img]);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [pageNumber, bucketWidth, inkColor, coloredHeaderBoxes, quarterStar]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid={isActive ? "mushaf-page-canvas" : undefined}
      data-page={pageNumber}
      data-layout="king_fahd_1405"
      data-has-colored-header={coloredHeaderBoxes.length > 0 ? "true" : undefined}
      data-quarter-fraction={quarterStar ? String(quarterStar.hizbFraction) : undefined}
      className="pointer-events-none absolute inset-0 z-20 h-full w-full"
    />
  );
});

interface MushafPageCardProps {
  pageNumber: number;
  dualPage: boolean;
  isActive: boolean;
}

const MushafPageCard = React.memo(function MushafPageCard({
  pageNumber,
  dualPage,
  isActive,
}: MushafPageCardProps) {
  const mushafLayout = useAyahStore(
    (s) => s.settings.mushaf_layout || "king_abdullah"
  );
  const pageResult = useAtomValue(
    pageAtomFamily(pageAtomKey(mushafLayout, pageNumber))
  );
  const chapters = useAyahStore((s) => s.chapters);
  const parts = useAyahStore((s) => s.parts);
  const quarters = useAyahStore((s) => s.quarters);
  const favorites = useAyahStore((s) => s.favorites);
  const theme = useAyahStore((s) => s.settings.theme);
  const renderMode = useAyahStore((s) => s.settings.render_mode);
  const mushafZoom = useAyahStore((s) => s.settings.mushaf_zoom || 1);
  const coloredChapterHeaders = useAyahStore((s) => s.coloredChapterHeaders);
  // Offscreen mounted pages return null for volatile selection/playback state so they never re-render
  const selectedVerseId = useAyahStore((s) =>
    isActive ? (s.selectedVerse?.verse_id ?? null) : null
  );
  const playingVerseId = useAyahStore((s) =>
    isActive ? s.playingVerseId : null
  );
  const bookmarks = useAyahStore((s) => s.bookmarks);
  const selectVerse = useAyahStore((s) => s.selectVerse);
  const openVerseContextMenu = useAyahStore((s) => s.openVerseContextMenu);
  const resolvedTheme = useResolvedTheme(theme);

  const gridRef = React.useRef<HTMLDivElement>(null);
  const hoveredNodesRef = React.useRef<Element[]>([]);
  const hoveredVerseIdRef = React.useRef<number | null>(null);
  const longPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOriginRef = React.useRef<{ x: number; y: number } | null>(null);
  const suppressVerseClickUntilRef = React.useRef(0);

  const clearDomHover = React.useCallback(() => {
    for (const el of hoveredNodesRef.current) {
      el.classList.remove("mushaf-hl-hover");
    }
    hoveredNodesRef.current = [];
    hoveredVerseIdRef.current = null;
  }, []);

  const setDomHover = React.useCallback(
    (verseId: number | null) => {
      if (hoveredVerseIdRef.current === verseId) return;
      clearDomHover();
      if (verseId == null || !gridRef.current) return;
      const nodes = Array.from(
        gridRef.current.querySelectorAll(`[data-verse-id="${verseId}"]`)
      );
      for (const el of nodes) {
        el.classList.add("mushaf-hl-hover");
      }
      hoveredNodesRef.current = nodes;
      hoveredVerseIdRef.current = verseId;
    },
    [clearDomHover]
  );

  React.useEffect(() => {
    if (!isActive) clearDomHover();
  }, [isActive, clearDomHover]);

  const cancelLongPress = React.useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);

  React.useEffect(() => cancelLongPress, [cancelLongPress]);

  const startLongPress = React.useCallback(
    (v: Verse, e: React.TouchEvent) => {
      if (e.touches.length !== 1) {
        cancelLongPress();
        return;
      }
      const t = e.touches[0];
      const x = t.clientX;
      const y = t.clientY;
      cancelLongPress();
      longPressOriginRef.current = { x, y };
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        longPressOriginRef.current = null;
        suppressVerseClickUntilRef.current = performance.now() + 350;
        openVerseContextMenu(v, x, y);
      }, 420);
    },
    [cancelLongPress, openVerseContextMenu]
  );

  const moveLongPress = React.useCallback(
    (e: React.TouchEvent) => {
      const origin = longPressOriginRef.current;
      if (!origin || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - origin.x, t.clientY - origin.y) > 10) {
        cancelLongPress();
      }
    },
    [cancelLongPress]
  );

  const baseWidthPx = dualPage ? 480 : 580;
  const targetWidthPx = Math.round(baseWidthPx * mushafZoom);
  const bucketWidth = quantizeMushafWidth(
    targetWidthPx,
    mushafLayout === "king_fahd_1405"
      ? KING_FAHD_NATIVE_WIDTH
      : MUSHAF_NATIVE_WIDTH
  );

  // Check shared synchronous page cache first so preloaded pages render on frame 0 without skeleton flash
  const pageData: MushafPageData | null = AsyncResult.isSuccess(pageResult)
    ? pageResult.value
    : getCachedPageSync(pageNumber, mushafLayout) ?? null;

  const chapterByNumMap = React.useMemo(() => {
    const m = new Map<number, (typeof chapters)[number]>();
    for (const c of chapters) m.set(c.number, c);
    return m;
  }, [chapters]);

  const favoriteIds = React.useMemo(
    () => new Set(favorites.map((f) => f.favorite.ayah_id)),
    [favorites]
  );

  const bmByVerse = React.useMemo(() => {
    const m = new Map<number, string>();
    for (const bm of bookmarks) {
      if (bm.page_number === pageNumber) {
        m.set(bm.verse_id, bm.color);
      }
    }
    return m;
  }, [bookmarks, pageNumber]);

  const indexed = React.useMemo(() => {
    if (!pageData) return null;

    const versesById = new Map<number, Verse>();
    const chapterNumbersWithVerses = new Set<number>();
    const markersByLine: Verse[][] = Array.from({ length: 15 }, () => []);
    for (const v of pageData.verses) {
      versesById.set(v.verse_id, v);
      chapterNumbersWithVerses.add(v.chapter_number);
      if (
        v.marker_line != null &&
        v.marker_line >= 0 &&
        v.marker_line < 15 &&
        v.marker_code_point &&
        v.marker_x != null &&
        v.marker_y != null
      ) {
        markersByLine[v.marker_line].push(v);
      }
    }

    const highlightsByLine: VerseHighlight[][] = Array.from({ length: 15 }, () => []);
    for (const hl of pageData.highlights) {
      if (hl.line >= 0 && hl.line < 15) {
        highlightsByLine[hl.line].push(hl);
      }
    }

    const headersByLine: ChapterHeader[][] = Array.from({ length: 15 }, () => []);
    for (const ch of pageData.chapter_headers) {
      if (ch.line >= 0 && ch.line < 15) {
        headersByLine[ch.line].push(ch);
      }
    }

    const pageChaptersByNum = new Map<number, (typeof pageData.chapters)[number]>();
    for (const c of pageData.chapters) pageChaptersByNum.set(c.number, c);

    const coloredHeaderLines = new Map<number, string>();
    const lines: IndexedLineData[] = Array.from({ length: 15 }, (_, lineIdx) => {
      const lineHls = highlightsByLine[lineIdx];
      const activeHeader =
        lineHls.length === 0
          ? headersByLine[lineIdx].find((h) =>
              chapterNumbersWithVerses.has(h.chapter_number)
            ) ?? null
          : null;

      const headerChapter = activeHeader
        ? chapterByNumMap.get(activeHeader.chapter_number) ??
          pageChaptersByNum.get(activeHeader.chapter_number) ??
          null
        : null;

      const headerColor =
        coloredChapterHeaders && headerChapter
          ? headerChapter.is_meccan
            ? CHAPTER_REVELATION_COLORS.meccan
            : CHAPTER_REVELATION_COLORS.medinan
          : null;

      if (activeHeader && headerColor) {
        coloredHeaderLines.set(lineIdx, headerColor);
      }

      return {
        lineIdx,
        highlights: lineHls,
        activeHeader,
        headerColor,
        markers: markersByLine[lineIdx],
      };
    });

    const isKingFahd = mushafLayout === "king_fahd_1405";

    const coloredHeaderBoxes: CanvasNormalizedBox[] = [];
    if (isKingFahd && coloredChapterHeaders) {
      for (const ch of pageData.chapter_headers) {
        if (
          ch.left_x != null &&
          ch.top_y != null &&
          ch.right_x != null &&
          ch.bottom_y != null
        ) {
          const headerChapter =
            chapterByNumMap.get(ch.chapter_number) ??
            pageChaptersByNum.get(ch.chapter_number) ??
            null;
          if (headerChapter) {
            coloredHeaderBoxes.push({
              left: ch.left_x,
              top: ch.top_y,
              right: ch.right_x,
              bottom: ch.bottom_y,
              color: headerChapter.is_meccan
                ? CHAPTER_REVELATION_COLORS.meccan
                : CHAPTER_REVELATION_COLORS.medinan,
            });
          }
        }
      }
    }

    const rawStar = QUARTER_STAR_BY_PAGE[String(pageData.info.number)] ?? null;
    const quarterStar =
      !isKingFahd && rawStar && !coloredHeaderLines.has(rawStar.line)
        ? {
            line: rawStar.line,
            left: rawStar.left,
            top: rawStar.top,
            right: rawStar.right,
            bottom: rawStar.bottom,
            hizbFraction: rawStar.hizbFraction,
            color: QUARTER_FRACTION_COLORS[rawStar.hizbFraction] ?? "#2e9e62",
          }
        : null;

    const kingFahdQuarterStar =
      isKingFahd && pageData.quarter_marker
        ? {
            left: pageData.quarter_marker.left,
            top: pageData.quarter_marker.top,
            right: pageData.quarter_marker.right,
            bottom: pageData.quarter_marker.bottom,
            hizbFraction: pageData.quarter_marker.hizb_fraction,
            color:
              QUARTER_FRACTION_COLORS[pageData.quarter_marker.hizb_fraction] ??
              "#2e9e62",
          }
        : null;

    return {
      versesById,
      lines,
      coloredHeaderLines,
      coloredHeaderBoxes,
      quarterStar,
      kingFahdQuarterStar,
    };
  }, [pageData, chapterByNumMap, coloredChapterHeaders, mushafLayout]);

  if (!pageData || !indexed) {
    return (
      <MushafPageSkeleton widthPx={targetWidthPx} mushafLayout={mushafLayout} />
    );
  }

  const isKingFahd = mushafLayout === "king_fahd_1405";

  const isDark = resolvedTheme === "dark" || resolvedTheme === "darker_night";
  const inkColor = THEME_INK_COLORS[resolvedTheme];
  const verseMarkerImg = isDark ? verseMarkerDark : verseMarkerLight;
  const pageMarkerImg = isDark ? pageMarkerDark : pageMarkerLight;
  const chapterHeaderImg = isDark ? chapterHeaderDark : chapterHeaderLight;

  const writtenJuz =
    parts.find((p) => p.number === pageData.info.part_number)?.arabic_title ??
    `الجزء ${toAr(pageData.info.part_number)}`;

  const isOddPage = pageData.info.number % 2 === 1;
  const pageQuarter =
    pageData.info.quarter_id != null
      ? quarters.find((q) => q.identifier === pageData.info.quarter_id) ?? null
      : null;

  return (
    <article
      style={
        renderMode === "mushaf_images"
          ? { width: `min(${targetWidthPx}px, 100%)` }
          : { width: `min(${Math.round(740 * mushafZoom)}px, 100%)` }
      }
      className="flex shrink-0 flex-col rounded-2xl border border-mushaf-frame bg-mushaf-paper px-6 py-2.5 shadow-lg"
    >
      {/* Top Page Header (RTL: Juz written title on RIGHT, Chapter name on LEFT) */}
      <div className="mb-1.5 flex items-center justify-between border-b border-line px-1 pb-1.5 text-[0.86rem]">
        <span className="text-muted-foreground">{writtenJuz}</span>
        <span className="font-bold text-primary">
          {pageData.chapters.map((c, idx) => {
            const chColor = coloredChapterHeaders
              ? c.is_meccan
                ? CHAPTER_REVELATION_COLORS.meccan
                : CHAPTER_REVELATION_COLORS.medinan
              : undefined;
            return (
              <React.Fragment key={c.number}>
                {idx > 0 && (
                  <span className="mx-1 text-muted-foreground">•</span>
                )}
                <span style={chColor ? { color: chColor } : undefined}>
                  سورة {c.arabic_title}
                </span>
              </React.Fragment>
            );
          })}
        </span>
      </div>

      {renderMode === "mushaf_images" ? (
        <div
          ref={gridRef}
          className="relative my-1 w-full select-none overflow-visible"
          style={{
            aspectRatio: isKingFahd ? "1920 / 3106" : "1440 / 2400",
            containerType: "inline-size",
          }}
          onMouseLeave={clearDomHover}
        >
          {/* Layer 1: Flattened clickable verse highlight bands (zero per-line wrappers, zero-re-render hover) */}
          {indexed.lines.map(({ lineIdx, highlights, activeHeader }) => (
            <React.Fragment key={lineIdx}>
              {highlights.map((hl, idx) => {
                const isPlaying = playingVerseId === hl.verse_id;
                const isSelected = selectedVerseId === hl.verse_id;
                const bmColor = bmByVerse.get(hl.verse_id);
                const hlState = isPlaying
                  ? "playing"
                  : isSelected
                    ? "selected"
                    : bmColor
                      ? "bookmark"
                      : "idle";
                const topPct =
                  hl.top_y != null
                    ? hl.top_y * 100
                    : ((lineIdx + 0.04) / 15) * 100;
                const heightPct =
                  hl.top_y != null && hl.bottom_y != null
                    ? Math.max(1.2, (hl.bottom_y - hl.top_y) * 100)
                    : (0.92 / 15) * 100;

                return (
                  <div
                    key={`${hl.verse_id}-${idx}`}
                    data-verse-id={hl.verse_id}
                    data-hl-state={hlState}
                    style={{
                      left: `${hl.left_x * 100}%`,
                      width: `${Math.max(0.5, (hl.right_x - hl.left_x) * 100)}%`,
                      top: `${topPct}%`,
                      height: `${heightPct}%`,
                    }}
                    onPointerEnter={(e) => {
                      if (e.pointerType === "mouse") {
                        setDomHover(hl.verse_id);
                      }
                    }}
                    onPointerLeave={(e) => {
                      if (e.pointerType === "mouse" && hoveredVerseIdRef.current === hl.verse_id) {
                        clearDomHover();
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (performance.now() < suppressVerseClickUntilRef.current) {
                        return;
                      }
                      const v = indexed.versesById.get(hl.verse_id);
                      if (v) selectVerse(v);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const v = indexed.versesById.get(hl.verse_id);
                      if (v) openVerseContextMenu(v, e.clientX, e.clientY);
                    }}
                    onTouchStart={(e) => {
                      const v = indexed.versesById.get(hl.verse_id);
                      if (v) startLongPress(v, e);
                    }}
                    onTouchMove={moveLongPress}
                    onTouchEnd={cancelLongPress}
                    onTouchCancel={cancelLongPress}
                    className={cn(
                      "absolute z-10 cursor-pointer rounded-md transition-colors",
                      isPlaying && "bg-highlight-playing",
                      !isPlaying && isSelected && "bg-highlight-selected",
                      !isPlaying &&
                        !isSelected &&
                        bmColor === "blue" &&
                        "bg-[#0085cc]/25",
                      !isPlaying &&
                        !isSelected &&
                        bmColor === "red" &&
                        "bg-[#d64545]/25",
                      !isPlaying &&
                        !isSelected &&
                        bmColor === "green" &&
                        "bg-[#2e9e62]/25",
                      !isPlaying &&
                        !isSelected &&
                        bmColor === "amber" &&
                        "bg-[#d99b26]/25"
                    )}
                  />
                );
              })}

              {/* Authentic Surah Header Ornate Banner Frame (King Abdullah 15-line mode only; 1405H bakes banners into page PNG) */}
              {!isKingFahd && activeHeader && (
                <img
                  src={chapterHeaderImg}
                  alt=""
                  draggable={false}
                  data-testid={isActive ? `chapter-header-${activeHeader.chapter_number}` : undefined}
                  style={{
                    top: `${((lineIdx * 160 - 36 + (activeHeader.center_y ?? 0.5) * 232) / 2400) * 100}%`,
                    height: `${(1.25 / 15) * 100}%`,
                  }}
                  className="pointer-events-none absolute left-0 z-10 w-full -translate-y-1/2 object-contain opacity-95"
                />
              )}
            </React.Fragment>
          ))}

          {/* Layer 2: Single hardware-composited Mushaf `<canvas>` */}
          {isKingFahd ? (
            <KingFahdPageCanvas
              pageNumber={pageData.info.number}
              bucketWidth={bucketWidth}
              inkColor={inkColor}
              coloredHeaderBoxes={indexed.coloredHeaderBoxes}
              quarterStar={indexed.kingFahdQuarterStar}
              isActive={isActive}
            />
          ) : (
            <MushafPageCanvas
              pageNumber={pageData.info.number}
              bucketWidth={bucketWidth}
              inkColor={inkColor}
              coloredHeaderLines={indexed.coloredHeaderLines}
              quarterStar={indexed.quarterStar}
              isActive={isActive}
            />
          )}

          {/* Layer 3: Verse Number Rosettes (King Abdullah) or Bookmark/Favorite badges over baked-in rosettes (King Fahd 1405H) */}
          {isKingFahd
            ? pageData.verses.map((v) => {
                const isFav = favoriteIds.has(v.verse_id);
                const bmColor = bmByVerse.get(v.verse_id);
                if (!isFav && !bmColor) return null;
                if (v.marker_x == null || v.marker_y == null) return null;
                return (
                  <span
                    key={`kf-mk-${v.verse_id}`}
                    className="pointer-events-none absolute z-30 inline-flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-mushaf-paper/95 shadow-sm ring-1 ring-line/70"
                    style={{
                      left: `${v.marker_x * 100}%`,
                      top: `${v.marker_y * 100}%`,
                      width: "4.8cqw",
                      height: "4.8cqw",
                    }}
                  >
                    {bmColor ? (
                      <svg
                        viewBox="0 0 24 24"
                        style={{ width: "2.8cqw", height: "2.8cqw" }}
                      >
                        <path
                          d="M6 3h12a1.5 1.5 0 0 1 1.5 1.5v16.8a.6.6 0 0 1-.95.48L12 17.1l-6.55 4.68a.6.6 0 0 1-.95-.48V4.5A1.5 1.5 0 0 1 6 3z"
                          fill={BOOKMARK_ICON_COLORS[bmColor] ?? "#d99b26"}
                        />
                      </svg>
                    ) : (
                      <svg
                        viewBox="0 0 24 24"
                        style={{ width: "3cqw", height: "3cqw" }}
                      >
                        <path
                          d="M12 2.4l2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 16.94l-5.7 3 1.09-6.35-4.61-4.49 6.37-.93L12 2.4z"
                          fill="#d96b00"
                          stroke="#f59e0b"
                          strokeWidth="1.6"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                );
              })
            : indexed.lines.map(({ lineIdx, markers }) =>
                markers.map((v) => {
                  const isFav = favoriteIds.has(v.verse_id);
                  const bmColor = bmByVerse.get(v.verse_id);
                  const topPct =
                    ((lineIdx * 160 - 36 + (v.marker_y ?? 0.5) * 232) / 2400) * 100;
                  return (
                    <span
                      key={`mk-${v.verse_id}`}
                      className="pointer-events-none absolute z-30 inline-flex -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                      style={{
                        left: `${(v.marker_x ?? 0.5) * 100}%`,
                        top: `${topPct}%`,
                        width: "5.7cqw",
                        height: "5.7cqw",
                      }}
                    >
                      <span
                        className="relative inline-flex h-full w-full items-center justify-center"
                      >
                        <img
                          src={verseMarkerImg}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 h-full w-full object-contain opacity-90"
                        />
                        {bmColor ? (
                          <svg
                            viewBox="0 0 24 24"
                            className="relative z-10"
                            style={{
                              width: "2.5cqw",
                              height: "2.5cqw",
                            }}
                          >
                            <path
                              d="M6 3h12a1.5 1.5 0 0 1 1.5 1.5v16.8a.6.6 0 0 1-.95.48L12 17.1l-6.55 4.68a.6.6 0 0 1-.95-.48V4.5A1.5 1.5 0 0 1 6 3z"
                              fill={BOOKMARK_ICON_COLORS[bmColor] ?? "#d99b26"}
                            />
                          </svg>
                        ) : isFav ? (
                          <svg
                            viewBox="0 0 24 24"
                            className="relative z-10"
                            style={{
                              width: "2.65cqw",
                              height: "2.65cqw",
                            }}
                          >
                            <path
                              d="M12 2.4l2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 16.94l-5.7 3 1.09-6.35-4.61-4.49 6.37-.93L12 2.4z"
                              fill="#d96b00"
                              stroke="#f59e0b"
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : (
                          <span
                            className="font-numbers relative z-10 whitespace-nowrap leading-none text-mushaf-ink"
                            style={{ fontSize: "5.5cqw" }}
                          >
                            {v.marker_code_point}
                          </span>
                        )}
                      </span>
                    </span>
                  );
                })
              )}
        </div>
      ) : (
        /* Uthmanic Text Reflow Mode */
        <div className="flex flex-col gap-0 py-1">
          {pageData.verses.map((v, i) => {
            const showHeader =
              i === 0 || pageData.verses[i - 1].chapter_number !== v.chapter_number;
            const ch = chapterByNumMap.get(v.chapter_number);
            const isPlaying = playingVerseId === v.verse_id;
            const isSelected = selectedVerseId === v.verse_id;

            return (
              <React.Fragment key={v.verse_id}>
                {showHeader && ch && (
                  <div
                    style={
                      coloredChapterHeaders
                        ? {
                            color: ch.is_meccan
                              ? CHAPTER_REVELATION_COLORS.meccan
                              : CHAPTER_REVELATION_COLORS.medinan,
                            backgroundColor: `${
                              ch.is_meccan
                                ? CHAPTER_REVELATION_COLORS.meccan
                                : CHAPTER_REVELATION_COLORS.medinan
                            }20`,
                            borderColor: `${
                              ch.is_meccan
                                ? CHAPTER_REVELATION_COLORS.meccan
                                : CHAPTER_REVELATION_COLORS.medinan
                            }55`,
                          }
                        : undefined
                    }
                    className={cn(
                      "my-1 rounded-xl border border-transparent py-1.5 text-center text-[1.1rem] font-bold",
                      !coloredChapterHeaders &&
                        "bg-primary-soft text-primary"
                    )}
                  >
                    سورة {ch.arabic_title}
                  </div>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (performance.now() < suppressVerseClickUntilRef.current) {
                      return;
                    }
                    selectVerse(v);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openVerseContextMenu(v, e.clientX, e.clientY);
                  }}
                  onTouchStart={(e) => startLongPress(v, e)}
                  onTouchMove={moveLongPress}
                  onTouchEnd={cancelLongPress}
                  onTouchCancel={cancelLongPress}
                  style={{ fontSize: "calc(25px * var(--font-scale))" }}
                  className={cn(
                    "font-quran w-full cursor-pointer rounded-lg border border-transparent px-3 py-0.5 text-right leading-[1.7] text-foreground transition-colors hover:bg-surface-muted",
                    isPlaying && "border-primary bg-highlight-playing",
                    !isPlaying &&
                      isSelected &&
                      "border-primary bg-highlight-selected"
                  )}
                >
                  {(() => {
                    const verseQuarter =
                      pageQuarter && pageQuarter.first_verse_id === v.verse_id
                        ? pageQuarter
                        : null;
                    const qColor = verseQuarter
                      ? QUARTER_FRACTION_COLORS[verseQuarter.hizb_fraction] ??
                        "#2e9e62"
                      : null;
                    const hasStarInUthmanic =
                      v.uthmanic_hafs_text.startsWith("۞");

                    if (v.hafs_smart_text) {
                      return (
                        <>
                          {verseQuarter && hasStarInUthmanic && qColor && (
                            <span
                              style={{ color: qColor }}
                              className="ml-1 inline-block"
                            >
                              ۞
                            </span>
                          )}
                          {v.hafs_smart_text}
                        </>
                      );
                    }
                    return (
                      <>
                        {verseQuarter && hasStarInUthmanic && qColor ? (
                          <>
                            <span style={{ color: qColor }}>۞</span>
                            {v.uthmanic_hafs_text.slice(1)}
                          </>
                        ) : (
                          v.uthmanic_hafs_text
                        )}{" "}
                        <span className="text-[0.75em] text-primary">
                          ﴿{toAr(v.verse_number)}﴾
                        </span>
                      </>
                    );
                  })()}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Authentic Ornate Page Number Footer: RIGHT for odd pages, LEFT for even pages */}
      <div
        className={cn(
          "mt-1.5 flex items-center border-t border-line px-1 pt-1.5",
          isOddPage ? "justify-start" : "justify-end"
        )}
      >
        <div
          data-testid={isActive ? "page-footer-marker" : undefined}
          className="inline-flex h-8 min-w-20 items-center justify-center gap-2 whitespace-nowrap px-1 opacity-95"
          style={{
            borderStyle: "solid",
            borderWidth: "0 26px",
            borderImageSource: `url("${pageMarkerImg}")`,
            borderImageSlice: "0 380 0 380 fill",
            borderImageRepeat: "stretch",
          }}
        >
          <span className="text-[0.82rem] font-bold leading-none text-foreground">
            {toAr(pageData.info.number)}
          </span>
          {pageQuarter && (
            <>
              <span
                aria-hidden="true"
                className="h-3.5 w-px bg-muted-foreground/40"
              />
              <span
                data-testid={isActive ? "page-footer-quarter" : undefined}
                className="text-[0.76rem] font-medium leading-none text-foreground"
              >
                {formatQuarterShort(
                  pageQuarter.hizb_number,
                  pageQuarter.hizb_fraction
                )}
              </span>
            </>
          )}
        </div>
      </div>
    </article>
  );
});

interface SpreadSpec {
  rightNum: number;
  leftNum: number | null;
  isActive: boolean;
}

interface MushafViewProps {
  pageNumber: number;
  onNextPage: () => void;
  onPrevPage: () => void;
  onBackgroundClick?: () => void;
}

export function MushafView({
  pageNumber,
  onNextPage,
  onPrevPage,
  onBackgroundClick,
}: MushafViewProps) {
  const dualPage = useAyahStore((s) => s.settings.dual_page);
  const mushafLayout = useAyahStore(
    (s) => s.settings.mushaf_layout || "king_abdullah"
  );
  const selectVerse = useAyahStore((s) => s.selectVerse);

  const step = dualPage ? 2 : 1;
  const rightNum =
    dualPage && pageNumber % 2 === 0 ? Math.max(1, pageNumber - 1) : pageNumber;
  const leftNum = dualPage && rightNum < 604 ? rightNum + 1 : null;

  // Build sliding window of mounted spreads [prev, current, next] (mirrors Android's ViewPager2)
  const spreads = React.useMemo<SpreadSpec[]>(() => {
    const list: SpreadSpec[] = [];
    const seen = new Set<number>();

    const addSpread = (r: number, isActive: boolean) => {
      if (r < 1 || r > 604 || seen.has(r)) return;
      seen.add(r);
      const l = dualPage && r < 604 ? r + 1 : null;
      list.push({ rightNum: r, leftNum: l, isActive });
    };

    if (rightNum - step >= 1) addSpread(rightNum - step, false);
    addSpread(rightNum, true);
    if (rightNum + step <= 604) addSpread(rightNum + step, false);

    return list;
  }, [rightNum, step, dualPage]);

  // Touch & mouse drag swipe state for RTL Mushaf page turning
  const touchStartRef = React.useRef<{
    x: number;
    y: number;
    time: number;
    axis: "none" | "x" | "y";
  } | null>(null);
  const mouseDragRef = React.useRef<{
    x: number;
    y: number;
    time: number;
    axis: "none" | "x" | "y";
  } | null>(null);
  const suppressClickUntilRef = React.useRef(0);
  const [dragOffsetX, setDragOffsetX] = React.useState(0);
  const [isDragging, setIsDragging] = React.useState(false);

  // Batch-preload page metadata (1 IPC call) for nearby spreads so cards never flash skeletons
  React.useEffect(() => {
    // Preload ±1 and ±2 spreads (skipping pages already displayed in the active spread)
    const candidatePages: number[] = [];
    for (const offset of [step, -step, step * 2, -step * 2]) {
      const r = rightNum + offset;
      if (r >= 1 && r <= 604) candidatePages.push(r);
      if (dualPage && r >= 1 && r < 604) candidatePages.push(r + 1);
    }

    const timer = setTimeout(() => {
      void preloadPagesData(candidatePages, mushafLayout);
    }, 35);

    return () => clearTimeout(timer);
  }, [rightNum, dualPage, step, mushafLayout]);

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1) {
      touchStartRef.current = null;
      setDragOffsetX(0);
      setIsDragging(false);
      return;
    }
    const t = e.touches[0];
    touchStartRef.current = {
      x: t.clientX,
      y: t.clientY,
      time: performance.now(),
      axis: "none",
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (start.axis === "none") {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      start.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
    }

    if (start.axis === "x") {
      setIsDragging(true);
      const damped = Math.max(-130, Math.min(130, dx * 0.45));
      setDragOffsetX(damped);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    setIsDragging(false);
    setDragOffsetX(0);

    if (!start || start.axis !== "x") return;
    const t = e.changedTouches[0];
    if (!t) return;

    const dx = t.clientX - start.x;
    const dt = Math.max(1, performance.now() - start.time);
    const velocity = Math.abs(dx) / dt;

    // Suppress trailing synthetic click after any horizontal swipe
    suppressClickUntilRef.current = performance.now() + 220;

    if (Math.abs(dx) >= 55 || (Math.abs(dx) >= 28 && velocity >= 0.35)) {
      // RTL Mushaf book direction:
      // Swipe right (finger moves left -> right, dx > 0) reveals next page on the left.
      // Swipe left  (finger moves right -> left, dx < 0) reveals previous page on the right.
      if (dx > 0) {
        onNextPage();
      } else {
        onPrevPage();
      }
    }
  };

  const handleTouchCancel = () => {
    touchStartRef.current = null;
    setIsDragging(false);
    setDragOffsetX(0);
  };

  const finishMouseDrag = React.useCallback(
    (clientX: number) => {
      const start = mouseDragRef.current;
      mouseDragRef.current = null;
      setIsDragging(false);
      setDragOffsetX(0);

      if (!start || start.axis !== "x") return;

      const dx = clientX - start.x;
      const dt = Math.max(1, performance.now() - start.time);
      const velocity = Math.abs(dx) / dt;

      // Suppress trailing click after any horizontal mouse drag
      suppressClickUntilRef.current = performance.now() + 220;

      if (Math.abs(dx) >= 55 || (Math.abs(dx) >= 28 && velocity >= 0.35)) {
        if (dx > 0) {
          onNextPage();
        } else {
          onPrevPage();
        }
      }
    },
    [onNextPage, onPrevPage]
  );

  React.useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const start = mouseDragRef.current;
      if (!start) return;
      if ((e.buttons & 1) === 0) {
        finishMouseDrag(e.clientX);
        return;
      }
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;

      if (start.axis === "none") {
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
        start.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
      }

      if (start.axis === "x") {
        setIsDragging(true);
        const damped = Math.max(-130, Math.min(130, dx * 0.45));
        setDragOffsetX(damped);
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (!mouseDragRef.current) return;
      finishMouseDrag(e.clientX);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [finishMouseDrag]);

  const handleMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, button, a")) return;
    mouseDragRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      axis: "none",
    };
  };

  return (
    <section
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      onMouseDown={handleMouseDown}
      onClickCapture={(e) => {
        if (performance.now() < suppressClickUntilRef.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onClick={() => {
        selectVerse(null);
        onBackgroundClick?.();
      }}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 touch-pan-y flex-col overflow-y-auto overflow-x-hidden px-3 py-2.5 sm:px-6 sm:py-3.5",
        isDragging && "cursor-grabbing select-none"
      )}
    >
      <div className="relative my-auto w-full shrink-0">
        {spreads.map((sp) => (
          <div
            key={`${mushafLayout}-${dualPage ? "d" : "s"}-${sp.rightNum}`}
            aria-hidden={!sp.isActive}
            inert={!sp.isActive ? true : undefined}
            style={
              sp.isActive
                ? {
                    transform:
                      dragOffsetX !== 0
                        ? `translate3d(${dragOffsetX}px, 0, 0)`
                        : undefined,
                  }
                : { contain: "layout style" }
            }
            className={cn(
              "flex w-full shrink-0 flex-wrap items-start justify-center gap-5",
              sp.isActive
                ? cn(
                    "relative z-10",
                    !isDragging && "transition-transform duration-200 ease-out"
                  )
                : "pointer-events-none invisible absolute top-0 right-0 left-0 z-0 opacity-0"
            )}
          >
            <MushafPageCard
              pageNumber={sp.rightNum}
              dualPage={dualPage}
              isActive={sp.isActive}
            />
            {sp.leftNum && (
              <MushafPageCard
                pageNumber={sp.leftNum}
                dualPage={dualPage}
                isActive={sp.isActive}
              />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
