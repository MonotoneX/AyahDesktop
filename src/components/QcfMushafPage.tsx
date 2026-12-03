import * as React from "react";
import chapterHeaderLight from "@/assets/ornaments/chapter_header_light.png";
import chapterHeaderDark from "@/assets/ornaments/chapter_header_dark.png";
import {
  fetchQcfPageData,
  getCachedQcfPageData,
  isQcfFontLoaded,
  loadQcfPageFont,
  qcfFontFamily,
} from "@/lib/qcf";
import {
  type Chapter,
  type MushafPageData,
  type QcfLine,
  type QcfPageData,
  type QcfVersion,
  type QcfWord,
  type Verse,
  tauriInvoke,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";

const BASMALLAH_TEXT = "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ";

interface VerseSegment {
  verseId: number;
  chapterNumber: number;
  verseNumber: number;
  words: QcfWord[];
}

function groupWordsByVerse(words: QcfWord[]): VerseSegment[] {
  const segments: VerseSegment[] = [];
  for (const w of words) {
    const prev = segments[segments.length - 1];
    if (prev && prev.verseId === w.verse_id) {
      prev.words.push(w);
    } else {
      segments.push({
        verseId: w.verse_id,
        chapterNumber: w.chapter_number,
        verseNumber: w.verse_number,
        words: [w],
      });
    }
  }
  return segments;
}

interface QcfAyahLineProps {
  line: QcfLine;
  fontFamily: string;
  baseFontSizePx: number;
  containerWidthPx: number;
  verseById: Map<number, Verse>;
  selectedVerseId: number | null;
  playingVerseId: number | null;
  hoveredVerseId: number | null;
  setHoveredVerseId: React.Dispatch<React.SetStateAction<number | null>>;
  favoriteIds: Set<number>;
  bmByVerse: Map<number, string>;
  onSelectVerse: (v: Verse) => void;
  onOpenContextMenu: (v: Verse, x: number, y: number) => void;
  onStartLongPress: (v: Verse, e: React.TouchEvent) => void;
  onMoveLongPress: (e: React.TouchEvent) => void;
  onCancelLongPress: () => void;
  suppressVerseClickUntilRef: React.RefObject<number>;
}

function QcfAyahLine({
  line,
  fontFamily,
  baseFontSizePx,
  containerWidthPx,
  verseById,
  selectedVerseId,
  playingVerseId,
  hoveredVerseId,
  setHoveredVerseId,
  favoriteIds,
  bmByVerse,
  onSelectVerse,
  onOpenContextMenu,
  onStartLongPress,
  onMoveLongPress,
  onCancelLongPress,
  suppressVerseClickUntilRef,
}: QcfAyahLineProps) {
  const outerRef = React.useRef<HTMLDivElement>(null);
  const innerRef = React.useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = React.useState(1);

  const segments = React.useMemo(
    () => groupWordsByVerse(line.words),
    [line.words]
  );

  // Measure natural glyph width and gently scale down if a dense line ever exceeds container width.
  React.useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const avail = outer.clientWidth;
    const needed = inner.scrollWidth;
    if (avail > 20 && needed > avail * 0.995) {
      const next = Math.max(0.72, (avail * 0.99) / needed);
      setFitScale((prev) => (Math.abs(prev - next) > 0.005 ? next : prev));
    } else {
      setFitScale((prev) => (prev !== 1 ? 1 : prev));
    }
  }, [fontFamily, baseFontSizePx, containerWidthPx, line.words]);

  return (
    <div
      ref={outerRef}
      className="relative flex h-full w-full items-center justify-center overflow-visible"
    >
      <div
        ref={innerRef}
        dir="rtl"
        style={{
          fontFamily: `"${fontFamily}", serif`,
          fontSize: `${baseFontSizePx}px`,
          lineHeight: 1.05,
          transform: fitScale < 1 ? `scaleX(${fitScale})` : undefined,
          transformOrigin: "center center",
        }}
        className="inline-flex items-center whitespace-nowrap text-[var(--ink-color)]"
      >
        {segments.map((seg, segIdx) => {
          const isPlaying = playingVerseId === seg.verseId;
          const isSelected = selectedVerseId === seg.verseId;
          const isHovered = hoveredVerseId === seg.verseId;
          const bmColor = bmByVerse.get(seg.verseId);
          const isFav = favoriteIds.has(seg.verseId);
          const verse = verseById.get(seg.verseId);

          return (
            <span
              key={`${seg.verseId}-${segIdx}`}
              data-verse-id={seg.verseId}
              role="button"
              tabIndex={-1}
              aria-label={
                verse
                  ? `آية ${verse.verse_number}`
                  : `آية ${seg.verseNumber}`
              }
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") {
                  setHoveredVerseId(seg.verseId);
                }
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === "mouse") {
                  setHoveredVerseId((cur) =>
                    cur === seg.verseId ? null : cur
                  );
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (performance.now() < suppressVerseClickUntilRef.current) {
                  return;
                }
                if (verse) onSelectVerse(verse);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (verse) onOpenContextMenu(verse, e.clientX, e.clientY);
              }}
              onTouchStart={(e) => {
                if (verse) onStartLongPress(verse, e);
              }}
              onTouchMove={onMoveLongPress}
              onTouchEnd={onCancelLongPress}
              onTouchCancel={onCancelLongPress}
              className={cn(
                "cursor-pointer rounded-md px-[1px] transition-colors",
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
            >
              {seg.words.map((w, wIdx) => (
                <span
                  key={wIdx}
                  className={cn(
                    w.is_end && isFav && "text-[#d96b00]",
                    w.is_end && !isFav && "text-[var(--accent)]"
                  )}
                >
                  {w.glyph_code}
                </span>
              ))}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export interface QcfMushafPageProps {
  pageData: MushafPageData;
  version: QcfVersion;
  chapters: Chapter[];
  isDark: boolean;
  selectedVerseId: number | null;
  playingVerseId: number | null;
  hoveredVerseId: number | null;
  setHoveredVerseId: React.Dispatch<React.SetStateAction<number | null>>;
  favoriteIds: Set<number>;
  bmByVerse: Map<number, string>;
  onSelectVerse: (v: Verse) => void;
  onOpenContextMenu: (v: Verse, x: number, y: number) => void;
  onStartLongPress: (v: Verse, e: React.TouchEvent) => void;
  onMoveLongPress: (e: React.TouchEvent) => void;
  onCancelLongPress: () => void;
  suppressVerseClickUntilRef: React.RefObject<number>;
}

export function QcfMushafPage({
  pageData,
  version,
  chapters,
  isDark,
  selectedVerseId,
  playingVerseId,
  hoveredVerseId,
  setHoveredVerseId,
  favoriteIds,
  bmByVerse,
  onSelectVerse,
  onOpenContextMenu,
  onStartLongPress,
  onMoveLongPress,
  onCancelLongPress,
  suppressVerseClickUntilRef,
}: QcfMushafPageProps) {
  const pageNum = pageData.info.number;
  const updateSettings = useAyahStore((s) => s.updateSettings);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [containerWidthPx, setContainerWidthPx] = React.useState(520);
  const [qcfData, setQcfData] = React.useState<QcfPageData | null>(() =>
    getCachedQcfPageData(version, pageNum)
  );
  const [fontReady, setFontReady] = React.useState(() =>
    isQcfFontLoaded(version, pageNum)
  );
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [retryToken, setRetryToken] = React.useState(0);
  const [extraVerses, setExtraVerses] = React.useState<Map<number, Verse>>(
    () => new Map()
  );

  React.useEffect(() => {
    let cancelled = false;
    const cachedData = getCachedQcfPageData(version, pageNum);
    const cachedFont = isQcfFontLoaded(version, pageNum);
    setQcfData(cachedData);
    setFontReady(cachedFont);
    setLoadError(null);
    setExtraVerses(new Map());

    Promise.all([
      fetchQcfPageData(version, pageNum),
      loadQcfPageFont(version, pageNum),
    ])
      .then(([data]) => {
        if (cancelled) return;
        setQcfData(data);
        setFontReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [version, pageNum, retryToken]);

  // Resolve any cross-page verse continuations (verses starting on the previous page)
  // so clicking or right-clicking them is always instant and accurate.
  React.useEffect(() => {
    if (!qcfData) return;
    const pageVerseIds = new Set(pageData.verses.map((v) => v.verse_id));
    const missingRefs = new Map<number, { ch: number; vs: number }>();
    for (const line of qcfData.lines) {
      for (const w of line.words) {
        if (!pageVerseIds.has(w.verse_id) && !missingRefs.has(w.verse_id)) {
          missingRefs.set(w.verse_id, {
            ch: w.chapter_number,
            vs: w.verse_number,
          });
        }
      }
    }
    if (missingRefs.size === 0) return;

    let cancelled = false;
    Promise.all(
      [...missingRefs.entries()].map(async ([vid, ref]) => {
        const v = await tauriInvoke<Verse | null>("get_verse_by_ref", {
          chapterNumber: ref.ch,
          verseNumber: ref.vs,
        }).catch(() => null);
        return [vid, v] as const;
      })
    ).then((pairs) => {
      if (cancelled) return;
      const next = new Map<number, Verse>();
      for (const [vid, v] of pairs) {
        if (v) next.set(vid, v);
      }
      if (next.size > 0) setExtraVerses(next);
    });

    return () => {
      cancelled = true;
    };
  }, [qcfData, pageData.verses]);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 40) {
        setContainerWidthPx((prev) => (Math.abs(prev - w) > 1 ? w : prev));
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [qcfData, fontReady]);

  const verseById = React.useMemo(() => {
    const m = new Map<number, Verse>();
    for (const v of pageData.verses) {
      m.set(v.verse_id, v);
    }
    for (const [vid, v] of extraVerses) {
      if (!m.has(vid)) m.set(vid, v);
    }
    return m;
  }, [pageData.verses, extraVerses]);

  const chapterByNum = React.useMemo(() => {
    const m = new Map<number, Chapter>();
    for (const c of chapters) {
      m.set(c.number, c);
    }
    return m;
  }, [chapters]);

  const chapterHeaderImg = isDark ? chapterHeaderDark : chapterHeaderLight;
  const fontFamily = qcfFontFamily(version, pageNum);
  const isOpeningPage = pageNum === 1 || pageNum === 2;

  // Calibrated responsive vector font size relative to page inner width.
  // QCF v1 glyphs are slightly wider per em than QCF v2 glyphs.
  const baseScale =
    version === "v1"
      ? isOpeningPage
        ? 0.058
        : 0.053
      : isOpeningPage
        ? 0.055
        : 0.049;
  const baseFontSizePx = Math.max(14, containerWidthPx * baseScale);

  if (loadError) {
    return (
      <div
        className="flex w-full flex-col items-center justify-center gap-3 px-4 text-center"
        style={{ aspectRatio: "1440 / 2400" }}
      >
        <div className="text-[0.95rem] font-bold text-[var(--text)]">
          تعذر تحميل خط الصفحة المتجه ({version.toUpperCase()})
        </div>
        <div className="max-w-xs text-[0.8rem] text-[var(--text-muted)]">
          تأكد من اتصالك بالإنترنت لتحميل خطوط الصفحات، أو بدّل مؤقتًا إلى صور
          المصحف المدمجة.
        </div>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          <Button
            size="sm"
            variant="accent"
            onClick={() => setRetryToken((n) => n + 1)}
          >
            إعادة المحاولة
          </Button>
          <Button
            size="sm"
            onClick={() => updateSettings({ render_mode: "mushaf_images" })}
          >
            استخدام صور المصحف
          </Button>
        </div>
      </div>
    );
  }

  if (!qcfData || !fontReady) {
    return (
      <div
        className="grid w-full grid-rows-15 gap-0.5 py-1"
        style={{ aspectRatio: "1440 / 2400" }}
      >
        {Array.from({ length: 15 }, (_, idx) => (
          <div key={idx} className="flex items-center justify-center px-2">
            <div
              className="h-[58%] animate-pulse rounded-md bg-[var(--border)]/45"
              style={{ width: idx === 0 || idx === 14 ? "76%" : "96%" }}
            />
          </div>
        ))}
      </div>
    );
  }

  // Build 15-slot grid (on pages 1 & 2, vertically center the 8 lines inside the 15-row frame)
  const lineByNum = new Map<number, QcfLine>();
  for (const l of qcfData.lines) {
    lineByNum.set(l.line_number, l);
  }

  const slotLines: (QcfLine | null)[] = isOpeningPage
    ? Array.from({ length: 15 }, (_, idx) => {
        // Place lines 1..8 into rows 3..10 (centered inside 15 rows)
        const target = idx - 2;
        return target >= 1 && target <= 8 ? (lineByNum.get(target) ?? null) : null;
      })
    : Array.from({ length: 15 }, (_, idx) => lineByNum.get(idx + 1) ?? null);

  return (
    <div
      key={`${version}-${pageNum}`}
      ref={containerRef}
      data-qcf-version={version}
      data-qcf-page={pageNum}
      className="page-fade-in relative grid w-full select-none grid-rows-15 py-1"
      style={{ aspectRatio: "1440 / 2400" }}
      onMouseLeave={() => setHoveredVerseId(null)}
    >
      {slotLines.map((line, idx) => {
        if (!line) {
          return <div key={idx} className="h-full w-full" />;
        }

        if (line.line_type === "surah_name") {
          const ch = line.chapter_number
            ? chapterByNum.get(line.chapter_number)
            : undefined;
          return (
            <div
              key={idx}
              className="relative flex h-full w-full items-center justify-center overflow-visible"
            >
              <img
                src={chapterHeaderImg}
                alt=""
                draggable={false}
                className="pointer-events-none absolute top-1/2 left-0 z-10 h-[122%] w-full -translate-y-1/2 object-contain opacity-95"
              />
              {ch?.title_code_point ? (
                <span
                  className="font-titles relative z-20 leading-none text-[var(--ink-color)]"
                  style={{ fontSize: `${containerWidthPx * 0.068}px` }}
                >
                  {ch.title_code_point}
                </span>
              ) : (
                <span
                  className="relative z-20 font-bold text-[var(--ink-color)]"
                  style={{ fontSize: `${containerWidthPx * 0.036}px` }}
                >
                  {ch ? `سورة ${ch.arabic_title}` : ""}
                </span>
              )}
            </div>
          );
        }

        if (line.line_type === "basmallah") {
          return (
            <div
              key={idx}
              className="flex h-full w-full items-center justify-center"
            >
              <span
                dir="rtl"
                className="font-quran whitespace-nowrap leading-none text-[var(--ink-color)]"
                style={{ fontSize: `${containerWidthPx * 0.044}px` }}
              >
                {BASMALLAH_TEXT}
              </span>
            </div>
          );
        }

        return (
          <QcfAyahLine
            key={idx}
            line={line}
            fontFamily={fontFamily}
            baseFontSizePx={baseFontSizePx}
            containerWidthPx={containerWidthPx}
            verseById={verseById}
            selectedVerseId={selectedVerseId}
            playingVerseId={playingVerseId}
            hoveredVerseId={hoveredVerseId}
            setHoveredVerseId={setHoveredVerseId}
            favoriteIds={favoriteIds}
            bmByVerse={bmByVerse}
            onSelectVerse={onSelectVerse}
            onOpenContextMenu={onOpenContextMenu}
            onStartLongPress={onStartLongPress}
            onMoveLongPress={onMoveLongPress}
            onCancelLongPress={onCancelLongPress}
            suppressVerseClickUntilRef={suppressVerseClickUntilRef}
          />
        );
      })}
    </div>
  );
}
