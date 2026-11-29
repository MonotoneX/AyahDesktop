import * as React from "react";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import verseMarkerLight from "@/assets/ornaments/verse_marker_light.png";
import verseMarkerDark from "@/assets/ornaments/verse_marker_dark.png";
import pageMarkerLight from "@/assets/ornaments/page_marker_light.png";
import pageMarkerDark from "@/assets/ornaments/page_marker_dark.png";
import chapterHeaderLight from "@/assets/ornaments/chapter_header_light.png";
import chapterHeaderDark from "@/assets/ornaments/chapter_header_dark.png";
import { assetBaseUrl, type MushafPageData, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { pageAtomFamily } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";

const preloadedPages = new Set<number>();

/** Preloads the 15 Mushaf line PNGs and warms SQLite page cache for adjacent pages. */
function preloadMushafPage(pageNum: number) {
  if (pageNum < 1 || pageNum > 604 || preloadedPages.has(pageNum)) return;
  preloadedPages.add(pageNum);

  // Warm Rust/SQLite cache
  void tauriInvoke<MushafPageData>("get_page", { pageNumber: pageNum }).catch(
    () => {}
  );

  // Preload all 15 line PNGs into browser image cache
  const baseUrl = assetBaseUrl();
  for (let line = 1; line <= 15; line++) {
    const img = new Image();
    img.decoding = "async";
    img.src = `${baseUrl}/quran-images/${pageNum}/${line}.png`;
  }
}

interface MushafPageCardProps {
  pageNumber: number;
  dualPage: boolean;
}

function MushafPageCard({ pageNumber, dualPage }: MushafPageCardProps) {
  const pageResult = useAtomValue(pageAtomFamily(pageNumber));
  const chapters = useAyahStore((s) => s.chapters);
  const parts = useAyahStore((s) => s.parts);
  const theme = useAyahStore((s) => s.settings.theme);
  const renderMode = useAyahStore((s) => s.settings.render_mode);
  const mushafZoom = useAyahStore((s) => s.settings.mushaf_zoom || 1);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);
  const playingVerseId = useAyahStore((s) => s.playingVerseId);
  const bookmarks = useAyahStore((s) => s.bookmarks);
  const selectVerse = useAyahStore((s) => s.selectVerse);

  const gridRef = React.useRef<HTMLDivElement>(null);
  const [lineHeightPx, setLineHeightPx] = React.useState(38);
  const [hoveredVerseId, setHoveredVerseId] = React.useState<number | null>(null);

  // Keep previous page painted while next page resolves so page turns NEVER flash blank
  const [shownPage, setShownPage] = React.useState<MushafPageData | null>(null);

  React.useEffect(() => {
    if (AsyncResult.isSuccess(pageResult)) {
      setShownPage(pageResult.value);
    }
  }, [pageResult]);

  const pageData: MushafPageData | null = AsyncResult.isSuccess(pageResult)
    ? pageResult.value
    : shownPage;

  React.useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const lh = entry.contentRect.height / 15;
        if (lh > 6) setLineHeightPx(lh);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageData?.info.number, renderMode]);

  if (!pageData) {
    return (
      <div className="flex h-[78vh] w-[520px] items-center justify-center rounded-2xl border border-[var(--page-frame)] bg-[var(--page-bg)] text-[var(--text-muted)]">
        جاري تحميل الصفحة...
      </div>
    );
  }

  const isDark = theme === "dark" || theme === "darker_night";
  const verseMarkerImg = isDark ? verseMarkerDark : verseMarkerLight;
  const pageMarkerImg = isDark ? pageMarkerDark : pageMarkerLight;
  const chapterHeaderImg = isDark ? chapterHeaderDark : chapterHeaderLight;

  const baseUrl = assetBaseUrl();
  const suraNames = pageData.chapters
    .map((c) => `سورة ${c.arabic_title}`)
    .join(" • ");
  const writtenJuz =
    parts.find((p) => p.number === pageData.info.part_number)?.arabic_title ??
    `الجزء ${toAr(pageData.info.part_number)}`;

  const isOddPage = pageData.info.number % 2 === 1;

  const bmByVerse = new Map<number, string>();
  for (const bm of bookmarks) {
    if (bm.page_number === pageData.info.number) {
      bmByVerse.set(bm.verse_id, bm.color);
    }
  }

  const chapterByNum = (num: number) => chapters.find((c) => c.number === num);

  const baseWidthPx = dualPage ? 480 : 580;
  const targetWidthPx = Math.round(baseWidthPx * mushafZoom);

  return (
    <article
      style={
        renderMode === "mushaf_images"
          ? { width: `min(${targetWidthPx}px, 100%)` }
          : { width: `min(${Math.round(740 * mushafZoom)}px, 100%)` }
      }
      className="flex shrink-0 flex-col rounded-2xl border border-[var(--page-frame)] bg-[var(--page-bg)] px-5 py-3 shadow-lg"
    >
      {/* Top Page Header (RTL: Juz written title on RIGHT, Chapter name on LEFT) */}
      <div className="mb-2 flex items-center justify-between border-b border-[var(--border)] px-1 pb-2 text-[0.86rem]">
        <span className="text-[var(--text-muted)]">{writtenJuz}</span>
        <span className="font-bold text-[var(--accent)]">{suraNames}</span>
      </div>

      {renderMode === "mushaf_images" ? (
        <div
          key={pageData.info.number}
          ref={gridRef}
          className="page-fade-in relative grid w-full select-none grid-rows-15"
          style={{ aspectRatio: "1440 / 3480" }}
          onMouseLeave={() => setHoveredVerseId(null)}
        >
          {Array.from({ length: 15 }, (_, lineIdx) => {
            const lineHls = pageData.highlights.filter((h) => h.line === lineIdx);
            const lineHeaders = pageData.chapter_headers.filter(
              (ch) => ch.line === lineIdx
            );
            const lineMarkers = pageData.verses.filter(
              (v) =>
                v.marker_line === lineIdx &&
                v.marker_code_point &&
                v.marker_x != null &&
                v.marker_y != null
            );

            return (
              <div key={lineIdx} className="relative h-full w-full overflow-visible">
                {/* Clickable verse highlight bands — hovering highlights ALL rows of the verse */}
                {lineHls.map((hl, idx) => {
                  const isPlaying = playingVerseId === hl.verse_id;
                  const isSelected = selectedVerse?.verse_id === hl.verse_id;
                  const isHovered = hoveredVerseId === hl.verse_id;
                  const bmColor = bmByVerse.get(hl.verse_id);
                  return (
                    <div
                      key={`${hl.verse_id}-${idx}`}
                      style={{
                        left: `${hl.left_x * 100}%`,
                        width: `${Math.max(0.5, (hl.right_x - hl.left_x) * 100)}%`,
                      }}
                      onMouseEnter={() => setHoveredVerseId(hl.verse_id)}
                      onMouseLeave={() =>
                        setHoveredVerseId((cur) =>
                          cur === hl.verse_id ? null : cur
                        )
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        const v = pageData.verses.find(
                          (x) => x.verse_id === hl.verse_id
                        );
                        if (v) selectVerse(v);
                      }}
                      className={cn(
                        "absolute top-[4%] bottom-[4%] z-10 cursor-pointer rounded-md transition-colors",
                        isPlaying && "bg-[var(--hl-playing)]",
                        !isPlaying && isSelected && "bg-[var(--hl-selected)]",
                        !isPlaying &&
                          !isSelected &&
                          isHovered &&
                          "bg-[var(--accent-soft)]",
                        !isPlaying &&
                          !isSelected &&
                          !isHovered &&
                          bmColor === "blue" &&
                          "bg-[#0085cc]/25",
                        !isPlaying &&
                          !isSelected &&
                          !isHovered &&
                          bmColor === "red" &&
                          "bg-[#d64545]/25",
                        !isPlaying &&
                          !isSelected &&
                          !isHovered &&
                          bmColor === "green" &&
                          "bg-[#2e9e62]/25",
                        !isPlaying &&
                          !isSelected &&
                          !isHovered &&
                          bmColor === "amber" &&
                          "bg-[#d99b26]/25"
                      )}
                    />
                  );
                })}

                {/* Authentic Surah Header Ornate Banner Frame:
                    Only render on genuine empty header lines whose Surah actually starts on this page
                    (filters out 1405H line-14 fallback headers that overlap the last verse of the previous Surah). */}
                {lineHls.length === 0 &&
                  lineHeaders.some((h) =>
                    pageData.verses.some(
                      (v) => v.chapter_number === h.chapter_number
                    )
                  ) && (
                    <img
                      src={chapterHeaderImg}
                      alt=""
                      draggable={false}
                      className="pointer-events-none absolute inset-0 z-10 h-full w-full object-contain opacity-95"
                    />
                  )}

                {/* Native aspect-ratio Mushaf line PNG */}
                <img
                  src={`${baseUrl}/quran-images/${pageData.info.number}/${lineIdx + 1}.png`}
                  alt=""
                  draggable={false}
                  decoding="async"
                  className="mushaf-line-img pointer-events-none relative z-20 block h-full w-full object-contain"
                />

                {/* Authentic Compact Verse Number Rosette Ornament with horizontal padding */}
                {lineMarkers.map((v) => {
                  const markerSize = lineHeightPx * 0.48;
                  return (
                    <span
                      key={`mk-${v.verse_id}`}
                      className="pointer-events-none absolute z-30 inline-flex -translate-x-1/2 -translate-y-1/2 items-center justify-center px-[3px]"
                      style={{
                        left: `${(v.marker_x ?? 0.5) * 100}%`,
                        top: `${(v.marker_y ?? 0.5) * 100}%`,
                        height: `${markerSize}px`,
                      }}
                    >
                      <span
                        className="relative inline-flex items-center justify-center"
                        style={{
                          width: `${markerSize}px`,
                          height: `${markerSize}px`,
                        }}
                      >
                        <img
                          src={verseMarkerImg}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 h-full w-full object-contain opacity-90"
                        />
                        <span
                          className="font-numbers relative z-10 whitespace-nowrap leading-none text-[var(--ink-color)]"
                          style={{ fontSize: `${lineHeightPx * 0.31}px` }}
                        >
                          {v.marker_code_point}
                        </span>
                      </span>
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        /* Uthmanic Text Reflow Mode */
        <div className="flex flex-col gap-2.5 py-2">
          {pageData.verses.map((v, i) => {
            const showHeader =
              i === 0 || pageData.verses[i - 1].chapter_number !== v.chapter_number;
            const ch = chapterByNum(v.chapter_number);
            const isPlaying = playingVerseId === v.verse_id;
            const isSelected = selectedVerse?.verse_id === v.verse_id;

            return (
              <React.Fragment key={v.verse_id}>
                {showHeader && ch && (
                  <div className="rounded-xl bg-[var(--accent-soft)] py-2 text-center text-[1.12rem] font-bold text-[var(--accent)]">
                    سورة {ch.arabic_title}
                  </div>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    selectVerse(v);
                  }}
                  style={{ fontSize: "calc(25px * var(--font-scale))" }}
                  className={cn(
                    "font-quran w-full cursor-pointer rounded-xl border border-transparent px-3.5 py-2.5 text-right leading-[2.1] text-[var(--text)] transition-colors hover:bg-[var(--surface-alt)]",
                    isPlaying && "border-[var(--accent)] bg-[var(--hl-playing)]",
                    !isPlaying &&
                      isSelected &&
                      "border-[var(--accent)] bg-[var(--hl-selected)]"
                  )}
                >
                  {v.hafs_smart_text || (
                    <>
                      {v.uthmanic_hafs_text}{" "}
                      <span className="text-[0.75em] text-[var(--accent)]">
                        ﴿{toAr(v.verse_number)}﴾
                      </span>
                    </>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Authentic Ornate Page Number Footer: RIGHT for odd pages, LEFT for even pages */}
      <div
        className={cn(
          "mt-2 flex items-center border-t border-[var(--border)] px-1 pt-2",
          isOddPage ? "justify-start" : "justify-end"
        )}
      >
        <div className="relative inline-flex h-10 w-24 items-center justify-center">
          <img
            src={pageMarkerImg}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-90"
          />
          <span className="relative z-10 text-[0.82rem] font-bold text-[var(--text)]">
            {toAr(pageData.info.number)}
          </span>
        </div>
      </div>
    </article>
  );
}

interface MushafViewProps {
  pageNumber: number;
}

export function MushafView({ pageNumber }: MushafViewProps) {
  const dualPage = useAyahStore((s) => s.settings.dual_page);
  const selectVerse = useAyahStore((s) => s.selectVerse);
  const rightNum =
    dualPage && pageNumber % 2 === 0 ? Math.max(1, pageNumber - 1) : pageNumber;
  const leftNum = dualPage && rightNum < 604 ? rightNum + 1 : null;

  // Preload adjacent pages (images + SQLite metadata) for instant, zero-flash page turns
  React.useEffect(() => {
    const timer = setTimeout(() => {
      preloadMushafPage(rightNum + 1);
      preloadMushafPage(rightNum + 2);
      preloadMushafPage(rightNum + 3);
      preloadMushafPage(rightNum - 1);
      preloadMushafPage(rightNum - 2);
    }, 60);
    return () => clearTimeout(timer);
  }, [rightNum]);

  return (
    <section
      onClick={() => selectVerse(null)}
      className="flex min-h-0 min-w-0 flex-1 items-start justify-center overflow-y-auto overflow-x-auto px-5 py-5"
    >
      <div className="flex flex-wrap items-start justify-center gap-5 pb-6">
        <MushafPageCard pageNumber={rightNum} dualPage={dualPage} />
        {leftNum && <MushafPageCard pageNumber={leftNum} dualPage={dualPage} />}
      </div>
    </section>
  );
}
