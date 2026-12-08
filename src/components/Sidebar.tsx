import * as React from "react";
import { useAtom, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Search, Trash2, X } from "lucide-react";
import {
  type BookmarkColor,
  type Chapter,
  type Verse,
  tauriInvoke,
} from "@/lib/tauri";
import { cn, formatQuarter, normalizeArabic, toAr } from "@/lib/utils";
import { searchQueryAtom, searchResultsAtom } from "@/state/atoms";
import { type SidebarTab, useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface SidebarProps {
  currentPage: number;
  currentPageChapters: number[];
  onGoToPage: (page: number, verse?: Verse | null) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  hidden?: boolean;
  overlay?: boolean;
  onClose?: () => void;
}

const TABS: { id: SidebarTab; label: string }[] = [
  { id: "suras", label: "السور" },
  { id: "parts", label: "الأجزاء" },
  { id: "bookmarks", label: "الفواصل" },
  { id: "favorites", label: "المفضلة" },
  { id: "notes", label: "الملاحظات" },
  { id: "khatmah", label: "الختمة" },
];

export const Sidebar = React.memo(function Sidebar({
  currentPage,
  currentPageChapters,
  onGoToPage,
  searchInputRef,
  header,
  footer,
  hidden = false,
  overlay = false,
  onClose,
}: SidebarProps) {
  const chapters = useAyahStore((s) => s.chapters);
  const parts = useAyahStore((s) => s.parts);
  const quarters = useAyahStore((s) => s.quarters);
  const bookmarks = useAyahStore((s) => s.bookmarks);
  const favorites = useAyahStore((s) => s.favorites);
  const notes = useAyahStore((s) => s.notes);
  const khatmah = useAyahStore((s) => s.khatmah);
  const activeTab = useAyahStore((s) => s.activeTab);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);
  const setActiveTab = useAyahStore((s) => s.setActiveTab);
  const setBookmarks = useAyahStore((s) => s.setBookmarks);
  const setNotes = useAyahStore((s) => s.setNotes);
  const setKhatmah = useAyahStore((s) => s.setKhatmah);
  const showToast = useAyahStore((s) => s.showToast);

  const [searchQuery, setSearchQuery] = useAtom(searchQueryAtom);
  const searchResult = useAtomValue(searchResultsAtom);
  const searchHits = AsyncResult.isSuccess(searchResult)
    ? searchResult.value
    : [];

  const [clickedChapter, setClickedChapter] = React.useState<{
    chapterNumber: number;
    page: number;
  } | null>(null);
  const prevPageRef = React.useRef(currentPage);
  const prevSelectedVerseIdRef = React.useRef<number | null>(
    selectedVerse?.verse_id ?? null
  );

  React.useEffect(() => {
    if (prevPageRef.current !== currentPage) {
      prevPageRef.current = currentPage;
      setClickedChapter((prev) =>
        prev && prev.page !== currentPage ? null : prev
      );
    }
  }, [currentPage]);

  React.useEffect(() => {
    const nextVerseId = selectedVerse?.verse_id ?? null;
    if (prevSelectedVerseIdRef.current !== nextVerseId) {
      prevSelectedVerseIdRef.current = nextVerseId;
      if (selectedVerse && selectedVerse.page_number === currentPage) {
        setClickedChapter((prev) =>
          prev && prev.chapterNumber !== selectedVerse.chapter_number
            ? null
            : prev
        );
      }
    }
  }, [selectedVerse, currentPage]);

  const activeChapters = React.useMemo(() => {
    if (clickedChapter && clickedChapter.page === currentPage) {
      return [clickedChapter.chapterNumber];
    }
    if (selectedVerse && selectedVerse.page_number === currentPage) {
      return [selectedVerse.chapter_number];
    }
    return currentPageChapters;
  }, [clickedChapter, currentPage, selectedVerse, currentPageChapters]);

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  const handleAddBookmark = async (color: BookmarkColor) => {
    let target = selectedVerse;
    if (!target) {
      const pg = await tauriInvoke<{ verses: Verse[] }>("get_page", {
        pageNumber: currentPage,
      }).catch(() => null);
      target = pg?.verses?.[0] ?? null;
    }
    if (!target) return;
    const updated = await tauriInvoke<typeof bookmarks>("set_bookmark", {
      color,
      verseId: target.verse_id,
      pageNumber: target.page_number,
      chapterNumber: target.chapter_number,
      verseNumber: target.verse_number,
    });
    setBookmarks(updated);
    showToast(`تم حفظ الفاصل عند صفحة ${toAr(target.page_number)}`);
  };

  const renderSuraItem = (ch: Chapter) => {
    const isCurrent = activeChapters.includes(ch.number);
    return (
      <button
        key={ch.number}
        type="button"
        data-chapter-number={ch.number}
        aria-current={isCurrent ? "true" : undefined}
        onClick={() => {
          setClickedChapter({ chapterNumber: ch.number, page: ch.start_page });
          onGoToPage(ch.start_page);
        }}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-transparent px-3 py-2.5 text-right transition-colors hover:bg-[var(--surface-alt)]",
          isCurrent && "border-[var(--accent)] bg-[var(--accent-soft)]"
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[0.86rem] font-bold text-[var(--accent)]">
            {toAr(ch.number)}
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-[0.98rem] font-bold text-[var(--text)]">
              {ch.arabic_title}
            </span>
            <span className="truncate text-[0.78rem] text-[var(--text-muted)]">
              الصفحة {toAr(ch.start_page)} - آياتها {toAr(ch.verse_count)} -{" "}
              {ch.is_meccan ? "مكية" : "مدنية"}
            </span>
          </div>
        </div>
      </button>
    );
  };

  const trimmedQuery = searchQuery.trim();
  const normQuery = normalizeArabic(trimmedQuery);
  const matchingSuras = trimmedQuery
    ? chapters.filter(
        (c) =>
          normalizeArabic(c.arabic_title).includes(normQuery) ||
          String(c.number) === trimmedQuery
      )
    : [];

  const swipeStartRef = React.useRef<{ x: number; y: number } | null>(null);

  return (
    <aside
      aria-hidden={hidden}
      onTouchStart={(e) => {
        if (!overlay || e.touches.length !== 1) return;
        swipeStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        };
      }}
      onTouchEnd={(e) => {
        const s = swipeStartRef.current;
        swipeStartRef.current = null;
        if (!overlay || !s || !onClose) return;
        const t = e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - s.x;
        const dy = t.clientY - s.y;
        // Right sidebar slides out to the right when swiped right
        if (dx > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          onClose();
        }
      }}
      className={cn(
        "flex h-full w-[335px] max-w-[88vw] shrink-0 flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--surface)] transition-[margin,transform,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform",
        overlay
          ? cn(
              "absolute top-0 right-0 bottom-0 z-40 shadow-2xl",
              hidden
                ? "translate-x-full opacity-0 pointer-events-none"
                : "translate-x-0 opacity-100"
            )
          : hidden
            ? "-mr-[335px] translate-x-3 opacity-0 pointer-events-none"
            : "mr-0 translate-x-0 opacity-100"
      )}
    >
      <div className="flex h-full w-[335px] max-w-[88vw] flex-col overflow-hidden">
      {header}
      {/* Always-Ready Universal Search */}
      <div className="p-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث في الآيات أو السور... (Ctrl+F)"
            className="pr-9 pl-8"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                searchInputRef.current?.focus();
              }}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-[var(--text-muted)] hover:text-[var(--text)]"
              title="مسح البحث"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Ergonomic Tab Grid */}
      <nav className="grid grid-cols-3 gap-1.5 border-b border-[var(--border)] px-3 pb-2.5">
        {TABS.map((t) => {
          const isActive = !trimmedQuery && activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSearchQuery("");
                setActiveTab(t.id);
              }}
              className={cn(
                "cursor-pointer rounded-lg border px-2 py-1.5 text-[0.82rem] font-semibold transition-colors",
                isActive
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-transparent bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text)]"
              )}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      {/* Scrollable Content (skipped while hidden so collapsed sidebar doesn't re-render 114+ rows on page turns) */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden px-3 py-2.5">
        {hidden ? null : trimmedQuery ? (
          <>
            {matchingSuras.length > 0 && (
              <>
                <div className="px-1 pt-1 text-[0.8rem] font-bold text-[var(--accent)]">
                  السور ({toAr(matchingSuras.length)})
                </div>
                {matchingSuras.slice(0, 8).map(renderSuraItem)}
              </>
            )}

            {trimmedQuery.length >= 2 && (
              <>
                <div className="px-1 pt-2 text-[0.8rem] font-bold text-[var(--accent)]">
                  الآيات ({toAr(searchHits.length)})
                </div>
                {AsyncResult.isWaiting(searchResult) ? (
                  <div className="py-6 text-center text-[0.86rem] text-[var(--text-muted)]">
                    جاري البحث...
                  </div>
                ) : searchHits.length === 0 ? (
                  <div className="py-6 text-center text-[0.86rem] text-[var(--text-muted)]">
                    لا توجد آيات مطابقة لبحثك.
                  </div>
                ) : (
                  searchHits.map((hit) => (
                    <button
                      key={hit.verse_id}
                      type="button"
                      onClick={async () => {
                        const pg = await tauriInvoke<{ verses: Verse[] }>(
                          "get_page",
                          { pageNumber: hit.page_number }
                        ).catch(() => null);
                        const v =
                          pg?.verses?.find((x) => x.verse_id === hit.verse_id) ??
                          null;
                        onGoToPage(hit.page_number, v);
                      }}
                      className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-transparent px-3 py-2.5 text-right transition-colors hover:bg-[var(--surface-alt)]"
                    >
                      <span className="text-[0.78rem] font-bold text-[var(--accent)]">
                        سورة {hit.chapter_arabic_title} • آية{" "}
                        {toAr(hit.verse_number)} • ص {toAr(hit.page_number)}
                      </span>
                      <span className="text-[0.92rem] leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]">
                        {hit.text}
                      </span>
                    </button>
                  ))
                )}
              </>
            )}
          </>
        ) : activeTab === "suras" ? (
          chapters.map(renderSuraItem)
        ) : activeTab === "parts" ? (
          parts.map((part) => (
            <div key={part.number} className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => onGoToPage(part.start_page)}
                className="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-right hover:bg-[var(--surface-alt)]"
              >
                <span className="text-[0.94rem] font-bold text-[var(--accent)]">
                  الجزء {toAr(part.number)} — {part.arabic_title}
                </span>
                <span className="text-[0.78rem] text-[var(--text-muted)]">
                  ص {toAr(part.start_page)}
                </span>
              </button>
              {quarters
                .filter((q) => q.part_number === part.number)
                .map((q) => (
                  <button
                    key={q.identifier}
                    type="button"
                    onClick={() => onGoToPage(q.start_page)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-lg py-1.5 pr-7 pl-3 text-right text-[0.82rem] text-[var(--text-muted)] hover:bg-[var(--surface-alt)] hover:text-[var(--text)]"
                  >
                    <span>{formatQuarter(q.hizb_number, q.hizb_fraction)}</span>
                    <span>ص {toAr(q.start_page)}</span>
                  </button>
                ))}
            </div>
          ))
        ) : activeTab === "bookmarks" ? (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  ["blue", "الأزرق", "bg-[#0085cc]"],
                  ["red", "الأحمر", "bg-[#d64545]"],
                  ["green", "الأخضر", "bg-[#2e9e62]"],
                  ["amber", "الذهبي", "bg-[#d99b26]"],
                ] as const
              ).map(([col, lbl, cls]) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => handleAddBookmark(col)}
                  className={cn(
                    "cursor-pointer rounded-lg py-1.5 text-[0.78rem] font-bold text-white transition-opacity hover:opacity-90",
                    cls
                  )}
                >
                  + {lbl}
                </button>
              ))}
            </div>
            {bookmarks.length === 0 ? (
              <div className="py-8 text-center text-[0.88rem] text-[var(--text-muted)]">
                لا توجد فواصل محفوظة بعد.
              </div>
            ) : (
              bookmarks.map((bm) => (
                <div
                  key={bm.color}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onGoToPage(bm.page_number)}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col text-right"
                  >
                    <span className="text-[0.9rem] font-bold text-[var(--text)]">
                      {bm.name}
                    </span>
                    <span className="text-[0.78rem] text-[var(--text-muted)]">
                      سورة {chapterName(bm.chapter_number)} • آية{" "}
                      {toAr(bm.verse_number)} • ص {toAr(bm.page_number)}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={async () => {
                      const next = await tauriInvoke<typeof bookmarks>(
                        "remove_bookmark",
                        { color: bm.color }
                      );
                      setBookmarks(next);
                    }}
                    title="حذف الفاصل"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))
            )}
          </div>
        ) : activeTab === "favorites" ? (
          favorites.length === 0 ? (
            <div className="py-8 text-center text-[0.88rem] leading-relaxed text-[var(--text-muted)]">
              لا توجد آيات مفضلة بعد.
              <br />
              اضغط على أي آية لإضافتها للمفضلة.
            </div>
          ) : (
            favorites.map(({ favorite, verse }) =>
              verse ? (
                <button
                  key={favorite.ayah_id}
                  type="button"
                  onClick={() => onGoToPage(verse.page_number, verse)}
                  className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-transparent px-3 py-2.5 text-right hover:bg-[var(--surface-alt)]"
                >
                  <span className="text-[0.78rem] font-bold text-[var(--accent)]">
                    سورة {chapterName(verse.chapter_number)} • آية{" "}
                    {toAr(verse.verse_number)} • ص {toAr(verse.page_number)}
                  </span>
                  <span className="text-[0.92rem] leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]">
                    {verse.text}
                  </span>
                </button>
              ) : null
            )
          )
        ) : activeTab === "notes" ? (
          notes.length === 0 ? (
            <div className="py-8 text-center text-[0.88rem] leading-relaxed text-[var(--text-muted)]">
              لا توجد ملاحظات بعد.
              <br />
              اختر أي آية لكتابة فائدة أو ملاحظة.
            </div>
          ) : (
            notes.map(({ note, verse }) => (
              <div
                key={note.ayah_id}
                className="flex flex-col gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[0.78rem] font-bold text-[var(--accent)]">
                    {verse
                      ? `سورة ${chapterName(verse.chapter_number)} • آية ${toAr(verse.verse_number)}`
                      : `آية #${toAr(note.ayah_id)}`}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={async () => {
                      const next = await tauriInvoke<typeof notes>(
                        "delete_note",
                        { ayahId: note.ayah_id }
                      );
                      setNotes(next);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <button
                  type="button"
                  onClick={() => verse && onGoToPage(verse.page_number, verse)}
                  className="cursor-pointer text-right text-[0.88rem] leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]"
                >
                  {note.note}
                </button>
              </div>
            ))
          )
        ) : khatmah ? (
          (() => {
            const ppd = 604 / Math.max(1, khatmah.total_days);
            const day = Math.min(khatmah.completed_days + 1, khatmah.total_days);
            const startP = Math.max(1, Math.floor((day - 1) * ppd) + 1);
            const endP =
              day >= khatmah.total_days
                ? 604
                : Math.min(604, Math.floor(day * ppd));
            const pct = Math.round(
              (khatmah.completed_days / Math.max(1, khatmah.total_days)) * 100
            );
            return (
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3.5">
                <div className="text-[1rem] font-bold text-[var(--accent)]">
                  ختمة {toAr(khatmah.total_days)} يومًا
                </div>
                <div className="text-[0.84rem] text-[var(--text)]">
                  أتممت {toAr(khatmah.completed_days)} من{" "}
                  {toAr(khatmah.total_days)} ورد ({toAr(pct)}٪)
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="text-[0.82rem] text-[var(--text-muted)]">
                  الورد الحالي: من صفحة {toAr(startP)} إلى صفحة {toAr(endP)}
                </div>
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    onClick={() => onGoToPage(startP)}
                  >
                    اقرأ الورد
                  </Button>
                  <Button
                    variant="accent"
                    className="flex-1"
                    onClick={async () => {
                      const next = await tauriInvoke<typeof khatmah>(
                        "complete_khatmah_day"
                      );
                      setKhatmah(next);
                      showToast("تقبل الله! تم إتمام الورد اليومي");
                    }}
                  >
                    أكملت الورد
                  </Button>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    await tauriInvoke("clear_khatmah");
                    setKhatmah(null);
                  }}
                >
                  إلغاء الختمة
                </Button>
              </div>
            );
          })()
        ) : (
          <div className="flex flex-col gap-1.5">
            {(
              [
                [7, "ختمة أسبوع (7 أيام)", "الورد اليومي: ~86 صفحة"],
                [15, "ختمة 15 يومًا", "الورد اليومي: جزءان"],
                [30, "ختمة شهر (30 يومًا)", "الورد اليومي: جزء (~20 صفحة)"],
                [60, "ختمة شهرين (60 يومًا)", "الورد اليومي: حزب (~10 صفحات)"],
                [90, "ختمة 3 أشهر (90 يومًا)", "الورد اليومي: ~7 صفحات"],
                [120, "ختمة 120 يومًا", "الورد اليومي: ربعان (~5 صفحات)"],
              ] as const
            ).map(([days, title, sub]) => (
              <button
                key={days}
                type="button"
                onClick={async () => {
                  const plan = await tauriInvoke<typeof khatmah>(
                    "start_khatmah",
                    { days }
                  );
                  setKhatmah(plan);
                  showToast(`تم بدء ${title}`);
                }}
                className="flex w-full cursor-pointer flex-col rounded-xl px-3 py-2.5 text-right hover:bg-[var(--surface-alt)]"
              >
                <span className="text-[0.94rem] font-bold text-[var(--text)]">
                  {title}
                </span>
                <span className="text-[0.78rem] text-[var(--text-muted)]">
                  {sub}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Audio Player Dock pinned to lower section of the Right Column */}
      {footer}
      </div>
    </aside>
  );
});
