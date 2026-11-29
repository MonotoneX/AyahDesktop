import * as React from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  Download,
  Library,
  ListEnd,
  Play,
  Star,
  X,
} from "lucide-react";
import {
  type BookEntry,
  type BookmarkColor,
  type BookStatus,
  tauriInvoke,
} from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { tafsirEntriesAtom, tafsirQueryAtom } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface TafsirPanelProps {
  currentPage: number;
  open: boolean;
  overlay?: boolean;
  onClose: () => void;
}

const BOOKMARK_SLOTS: { color: BookmarkColor; label: string; dotClass: string }[] = [
  { color: "blue", label: "الفاصل الأزرق", dotClass: "bg-[#0085cc]" },
  { color: "red", label: "الفاصل الأحمر", dotClass: "bg-[#d64545]" },
  { color: "green", label: "الفاصل الأخضر", dotClass: "bg-[#2e9e62]" },
  { color: "amber", label: "الفاصل الذهبي", dotClass: "bg-[#d99b26]" },
];

/**
 * Renders inline Quranic quotes (`{...}`, `﴿...﴾`), footnote markers (`[1]`, `[١]`),
 * and Ayah database `emphases` spans (`style: "color" | "bold" | "italic"`),
 * matching the Android app's rich Tafsir formatting & teal colouring.
 */
function renderFormattedEntry(entry: BookEntry): React.ReactNode {
  const text = entry.text;
  const emphases = entry.emphases ?? [];

  // Helper to highlight inline Quranic braces `{...}` / `﴿...﴾` and footnote brackets `[1]`
  const renderPlainWithQuotes = (chunk: string, keyPrefix: string) => {
    const pattern = /(﴿[^﴾]+﴾|·?\{[^}]+\}·?|\[\s*[0-9٠-٩]+\s*\])/g;
    const parts = chunk.split(pattern);
    if (parts.length === 1) return chunk;
    return parts.map((part, i) => {
      if (!part) return null;
      if (part.startsWith("﴿") || part.includes("{")) {
        return (
          <span
            key={`${keyPrefix}-q-${i}`}
            className="font-semibold text-[var(--accent)]"
          >
            {part}
          </span>
        );
      }
      if (part.startsWith("[") && part.endsWith("]")) {
        return (
          <span
            key={`${keyPrefix}-fn-${i}`}
            className="text-[0.86em] text-[var(--text-muted)]"
          >
            {part}
          </span>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${i}`}>{part}</React.Fragment>;
    });
  };

  if (!emphases.length) {
    return renderPlainWithQuotes(text, "raw");
  }

  // Sort valid UTF-16 emphasis spans cleanly and merge non-overlapping segments
  const sorted = [...emphases]
    .filter((e) => e.length > 0 && e.location >= 0 && e.location < text.length)
    .sort((a, b) => a.location - b.location);

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    const start = Math.max(cursor, e.location);
    const end = Math.min(text.length, e.location + e.length);
    if (start > cursor) {
      nodes.push(
        <React.Fragment key={`pre-${i}`}>
          {renderPlainWithQuotes(text.slice(cursor, start), `pre-${i}`)}
        </React.Fragment>
      );
    }
    if (end > start) {
      const slice = text.slice(start, end);
      const cls = cn(
        e.style === "color" && "font-semibold text-[var(--accent)]",
        e.style === "bold" && "font-bold text-[var(--text)]",
        e.style === "italic" && "italic",
        e.style === "muted" && "text-[var(--text-muted)]"
      );
      nodes.push(
        <span key={`emp-${i}`} className={cls || "font-semibold text-[var(--accent)]"}>
          {slice}
        </span>
      );
      cursor = end;
    }
  }

  if (cursor < text.length) {
    nodes.push(
      <React.Fragment key="tail">
        {renderPlainWithQuotes(text.slice(cursor), "tail")}
      </React.Fragment>
    );
  }

  return nodes;
}

export function TafsirPanel({
  currentPage,
  open,
  overlay = false,
  onClose,
}: TafsirPanelProps) {
  const books = useAyahStore((s) => s.books);
  const chapters = useAyahStore((s) => s.chapters);
  const selectedBookIds = useAyahStore((s) => s.settings.selected_book_ids);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);
  const bookmarks = useAyahStore((s) => s.bookmarks);
  const favorites = useAyahStore((s) => s.favorites);
  const notes = useAyahStore((s) => s.notes);

  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setBooks = useAyahStore((s) => s.setBooks);
  const setFavorites = useAyahStore((s) => s.setFavorites);
  const setBookmarks = useAyahStore((s) => s.setBookmarks);
  const setNotes = useAyahStore((s) => s.setNotes);
  const requestPlayRange = useAyahStore((s) => s.requestPlayRange);
  const setPlayUntilVerse = useAyahStore((s) => s.setPlayUntilVerse);
  const showToast = useAyahStore((s) => s.showToast);

  const [booksManagerOpen, setBooksManagerOpen] = React.useState(false);
  const [bmMenuOpen, setBmMenuOpen] = React.useState(false);
  const [bmMenuPos, setBmMenuPos] = React.useState<{ top: number; left: number }>({
    top: 0,
    left: 12,
  });
  const bmBtnRef = React.useRef<HTMLButtonElement>(null);
  const bmPopoverRef = React.useRef<HTMLDivElement>(null);

  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [noteDraft, setNoteDraft] = React.useState("");
  const [reloadVersion, setReloadVersion] = React.useState(0);

  const setTafsirQuery = useAtomSet(tafsirQueryAtom);
  const tafsirResult = useAtomValue(tafsirEntriesAtom);

  const activeBookIds =
    selectedBookIds && selectedBookIds.length > 0
      ? selectedBookIds
      : ["ar-mokhtasar"];

  // Compute viewport-clamped fixed coordinates so the bookmark menu is NEVER clipped at large font sizes
  const openBmMenu = () => {
    if (bmMenuOpen) {
      setBmMenuOpen(false);
      return;
    }
    const btn = bmBtnRef.current;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const menuW = 260;
      const menuH = 220;
      const clampedLeft = Math.max(
        12,
        Math.min(rect.right - menuW, window.innerWidth - menuW - 12)
      );
      const top =
        rect.bottom + menuH + 12 > window.innerHeight
          ? Math.max(12, rect.top - menuH - 6)
          : rect.bottom + 6;
      setBmMenuPos({ top, left: clampedLeft });
    }
    setBmMenuOpen(true);
  };

  // Capture-phase outside click dismissal:
  // 1st click on blank space ONLY dismisses the bookmark dropdown (verse stays selected);
  // 2nd click on blank space reaches MushafView and deselects the verse.
  React.useEffect(() => {
    if (!bmMenuOpen) return;
    const onCaptureClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideBtn = bmBtnRef.current?.contains(target);
      const insidePop = bmPopoverRef.current?.contains(target);
      if (!insideBtn && !insidePop) {
        e.stopPropagation();
        e.preventDefault();
        setBmMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setBmMenuOpen(false);
      }
    };
    window.addEventListener("click", onCaptureClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("click", onCaptureClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [bmMenuOpen]);

  // Keep Effect atom synced with ordered multi-Tafsir selection
  React.useEffect(() => {
    setTafsirQuery({
      bookIds: activeBookIds,
      verseId: selectedVerse?.verse_id ?? null,
      pageNumber: currentPage,
      version: reloadVersion,
    });
  }, [activeBookIds.join(","), selectedVerse?.verse_id, currentPage, reloadVersion, setTafsirQuery]);

  // Sync note draft & close bookmark menu when selected verse changes
  React.useEffect(() => {
    setBmMenuOpen(false);
    if (!selectedVerse) {
      setNoteDraft("");
      return;
    }
    const existing = notes.find((n) => n.note.ayah_id === selectedVerse.verse_id);
    setNoteDraft(existing?.note.note ?? "");
  }, [selectedVerse?.verse_id, notes]);

  const sections = AsyncResult.isSuccess(tafsirResult) ? tafsirResult.value : [];

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  const isFav = selectedVerse
    ? favorites.some((f) => f.favorite.ayah_id === selectedVerse.verse_id)
    : false;

  const setOrderedBooks = (next: string[]) => {
    const safe = next.length > 0 ? next : ["ar-mokhtasar"];
    updateSettings({
      selected_book_ids: safe,
      selected_book_id: safe[0],
    });
  };

  const toggleBook = (bookId: string) => {
    if (activeBookIds.includes(bookId)) {
      if (activeBookIds.length === 1) {
        showToast("يجب إبقاء كتاب تفسير واحد على الأقل");
        return;
      }
      setOrderedBooks(activeBookIds.filter((id) => id !== bookId));
    } else {
      setOrderedBooks([...activeBookIds, bookId]);
    }
  };

  const moveBook = (bookId: string, dir: -1 | 1) => {
    const idx = activeBookIds.indexOf(bookId);
    if (idx === -1) return;
    const target = idx + dir;
    if (target < 0 || target >= activeBookIds.length) return;
    const copy = [...activeBookIds];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setOrderedBooks(copy);
  };

  const handleDownloadBook = async (book: BookStatus) => {
    if (downloadingId) return;
    setDownloadingId(book.id);
    try {
      const updated = await tauriInvoke<BookStatus[]>("download_book", {
        bookId: book.id,
      });
      setBooks(updated);
      setReloadVersion((v) => v + 1);
      showToast(`تم تحميل ${book.title} بنجاح`);
    } catch (err) {
      showToast(String(err));
    } finally {
      setDownloadingId(null);
    }
  };

  const assignBookmark = async (color: BookmarkColor, label: string) => {
    if (!selectedVerse) return;
    const next = await tauriInvoke<
      ReturnType<typeof useAyahStore.getState>["bookmarks"]
    >("set_bookmark", {
      color,
      verseId: selectedVerse.verse_id,
      pageNumber: selectedVerse.page_number,
      chapterNumber: selectedVerse.chapter_number,
      verseNumber: selectedVerse.verse_number,
    });
    setBookmarks(next);
    setBmMenuOpen(false);
    showToast(`تم حفظ ${label}`);
  };

  const swipeStartRef = React.useRef<{ x: number; y: number } | null>(null);

  return (
    <aside
      aria-hidden={!open}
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
        if (!overlay || !s) return;
        const t = e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - s.x;
        const dy = t.clientY - s.y;
        // Left Tafsir panel slides out to the left when swiped left
        if (dx < -65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          onClose();
        }
      }}
      className={cn(
        "flex h-full w-[405px] max-w-[90vw] shrink-0 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)] transition-[margin,transform,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform",
        overlay
          ? cn(
              "absolute top-0 left-0 bottom-0 z-40 shadow-2xl",
              open
                ? "translate-x-0 opacity-100"
                : "-translate-x-full opacity-0 pointer-events-none"
            )
          : open
            ? "ml-0 translate-x-0 opacity-100"
            : "-ml-[405px] -translate-x-3 opacity-0 pointer-events-none"
      )}
    >
      <div className="flex h-full w-[405px] max-w-[90vw] flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-3 pb-2">
          <h2 className="text-[1rem] font-bold text-[var(--accent)]">
            التفسير والفوائد
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={onClose}
            title="إغلاق"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Multi-Tafsir Picker & Reorder Drawer */}
        <div className="border-b border-[var(--border)] px-4 pb-3">
          <button
            type="button"
            onClick={() => setBooksManagerOpen((v) => !v)}
            className="flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-[0.86rem] font-semibold text-[var(--text)] hover:border-[var(--accent)]"
          >
            <span className="flex items-center gap-2 truncate">
              <Library className="h-4 w-4 text-[var(--accent)]" />
              <span>التفاسير المختارة ({toAr(activeBookIds.length)})</span>
            </span>
            <ChevronDown
              className={cn(
                "h-4 w-4 text-[var(--text-muted)] transition-transform",
                booksManagerOpen && "rotate-180"
              )}
            />
          </button>

          {booksManagerOpen && (
            <div className="mt-2 flex max-h-72 flex-col gap-2 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--popover)] p-2.5 shadow-lg">
              <div className="text-[0.76rem] font-bold text-[var(--accent)]">
                ترتيب العرض الحالي:
              </div>
              <div className="flex flex-col gap-1">
                {activeBookIds.map((id, idx) => {
                  const b = books.find((x) => x.id === id);
                  if (!b) return null;
                  return (
                    <div
                      key={id}
                      className="flex items-center justify-between gap-1.5 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1.5 text-[0.82rem]"
                    >
                      <span className="truncate font-semibold text-[var(--text)]">
                        {idx + 1}. {b.title}
                      </span>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveBook(id, -1)}
                          className="cursor-pointer rounded p-1 text-[var(--text)] hover:bg-[var(--surface)] disabled:opacity-30"
                          title="تحريك للأعلى"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeBookIds.length - 1}
                          onClick={() => moveBook(id, 1)}
                          className="cursor-pointer rounded p-1 text-[var(--text)] hover:bg-[var(--surface)] disabled:opacity-30"
                          title="تحريك للأسفل"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleBook(id)}
                          className="cursor-pointer rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
                          title="إزالة"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-1 border-t border-[var(--border)] pt-2 text-[0.76rem] font-bold text-[var(--text-muted)]">
                إضافة أو إزالة كتب التفسير:
              </div>
              <div className="flex flex-col gap-1">
                {books.map((b) => {
                  const selected = activeBookIds.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleBook(b.id)}
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-right text-[0.83rem] transition-colors hover:bg-[var(--surface-alt)]",
                        selected && "font-semibold text-[var(--accent)]"
                      )}
                    >
                      <span className="truncate">{b.title}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {!b.available && (
                          <span className="rounded bg-[var(--surface-alt)] px-1.5 py-0.5 text-[0.7rem] text-[var(--text-muted)]">
                            تحميل
                          </span>
                        )}
                        {selected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overflow-x-hidden px-4 py-3.5">
          {selectedVerse && (
            <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3.5">
              <div className="text-[0.82rem] font-bold text-[var(--accent)]">
                سورة {chapterName(selectedVerse.chapter_number)} • آية{" "}
                {toAr(selectedVerse.verse_number)}
              </div>
              <div
                style={{ fontSize: "calc(18px * var(--font-scale))" }}
                className="leading-[1.9] text-[var(--accent)] [overflow-wrap:anywhere]"
              >
                {selectedVerse.uthmanic_hafs_text} ﴿{toAr(selectedVerse.verse_number)}﴾
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant="accent"
                  size="sm"
                  onClick={() =>
                    requestPlayRange(
                      {
                        verse_id: selectedVerse.verse_id,
                        chapter_number: selectedVerse.chapter_number,
                        verse_number: selectedVerse.verse_number,
                        page_number: selectedVerse.page_number,
                      },
                      null
                    )
                  }
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  استماع
                </Button>
                <Button
                  size="sm"
                  onClick={() => setPlayUntilVerse(selectedVerse)}
                  title="تشغيل من هذه الآية إلى نهاية صفحة أو سورة أو آية محددة"
                >
                  <ListEnd className="h-3.5 w-3.5" />
                  تشغيل إلى…
                </Button>
                <Button
                  variant={isFav ? "accent" : "default"}
                  size="sm"
                  onClick={async () => {
                    const next = await tauriInvoke<typeof favorites>(
                      "toggle_favorite",
                      { ayahId: selectedVerse.verse_id }
                    );
                    setFavorites(next);
                    showToast(
                      next.some((f) => f.favorite.ayah_id === selectedVerse.verse_id)
                        ? "تمت الإضافة للمفضلة"
                        : "تمت الإزالة من المفضلة"
                    );
                  }}
                >
                  <Star className={cn("h-3.5 w-3.5", isFav && "fill-current")} />
                  مفضلة
                </Button>

                {/* Bookmark slot picker button (fixed viewport-clamped popover — never clipped!) */}
                <Button ref={bmBtnRef} size="sm" onClick={openBmMenu}>
                  <Bookmark className="h-3.5 w-3.5" />
                  فاصل
                  <ChevronDown className="h-3 w-3" />
                </Button>

                <Button
                  size="sm"
                  onClick={async () => {
                    const txt = `﴿${selectedVerse.uthmanic_hafs_text}﴾\n[سورة ${chapterName(selectedVerse.chapter_number)} : ${toAr(selectedVerse.verse_number)}]`;
                    await navigator.clipboard.writeText(txt);
                    showToast("تم نسخ الآية");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  نسخ
                </Button>
              </div>

              <form
                className="flex gap-1.5"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const next = await tauriInvoke<typeof notes>("save_note", {
                    ayahId: selectedVerse.verse_id,
                    text: noteDraft,
                  });
                  setNotes(next);
                  showToast("تم حفظ الملاحظة");
                }}
              >
                <Input
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="أضف فائدة أو ملاحظة..."
                  className="h-8 bg-[var(--surface)] text-[0.84rem]"
                />
                <Button type="submit" size="sm">
                  حفظ
                </Button>
              </form>
            </div>
          )}

          {/* Stacked Multi-Tafsir Cards with Rich Android-Style Formatting & Colouring */}
          {AsyncResult.isWaiting(tafsirResult) ? (
            <div className="py-8 text-center text-[0.88rem] text-[var(--text-muted)]">
              جاري تحميل التفسير...
            </div>
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              {activeBookIds.map((bookId) => {
                const book = books.find((b) => b.id === bookId);
                const sec = sections.find((s) => s.bookId === bookId);
                const entries = sec?.entries ?? [];

                return (
                  <section
                    key={bookId}
                    className="flex min-w-0 flex-col gap-2"
                  >
                    <div className="flex items-center justify-between px-1">
                      <h3 className="text-[0.86rem] font-bold text-[var(--text-muted)]">
                        {book?.title ?? bookId}
                      </h3>
                    </div>

                    {book && !book.available ? (
                      <div className="flex flex-col items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 text-center">
                        <p className="text-[0.84rem] text-[var(--text-muted)]">
                          هذا التفسير غير محمّل محليًا بعد.
                        </p>
                        <Button
                          variant="accent"
                          size="sm"
                          className="w-full"
                          disabled={downloadingId === book.id}
                          onClick={() => handleDownloadBook(book)}
                        >
                          <Download className="h-4 w-4" />
                          {downloadingId === book.id
                            ? "جاري التحميل..."
                            : `تحميل ${book.title}`}
                        </Button>
                      </div>
                    ) : entries.length === 0 ? (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/50 p-3.5 text-[0.84rem] text-[var(--text-muted)]">
                        اضغط على أي آية لعرض تفسيرها في هذا الكتاب.
                      </div>
                    ) : (
                      <div className="flex min-w-0 flex-col divide-y divide-[var(--border)]/70 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/45 px-4 py-1">
                        {entries.map((entry) => {
                          const isRef = entry.kind === "reference";
                          const isVerse = entry.kind === "verse";
                          const isHeading = entry.kind === "heading";
                          return (
                            <div
                              key={entry.id}
                              style={{
                                fontSize: isRef
                                  ? "calc(13.5px * var(--font-scale))"
                                  : isVerse
                                    ? "calc(16.5px * var(--font-scale))"
                                    : "calc(15.5px * var(--font-scale))",
                              }}
                              className={cn(
                                "whitespace-pre-wrap py-3 leading-[1.9] [overflow-wrap:anywhere]",
                                isRef && "text-[var(--text-muted)]",
                                isVerse && "font-semibold text-[var(--accent)]",
                                isHeading && "font-bold text-[var(--accent)]",
                                !isRef && !isVerse && !isHeading && "text-[var(--text)]"
                              )}
                            >
                              {isRef
                                ? entry.text
                                : renderFormattedEntry(entry)}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Fixed Viewport-Clamped Bookmark Popover (never clipped by overflow or large font) */}
      {bmMenuOpen && (
        <div
          ref={bmPopoverRef}
          style={{ top: `${bmMenuPos.top}px`, left: `${bmMenuPos.left}px` }}
          className="fixed z-50 w-[260px] max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1.5 shadow-2xl"
        >
          {BOOKMARK_SLOTS.map((slot) => {
            const existing = bookmarks.find((b) => b.color === slot.color);
            return (
              <button
                key={slot.color}
                type="button"
                onClick={() => assignBookmark(slot.color, slot.label)}
                className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-right transition-colors hover:bg-[var(--surface-alt)]"
              >
                <span
                  className={cn("mt-1 h-3 w-3 shrink-0 rounded-full", slot.dotClass)}
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[0.83rem] font-semibold text-[var(--text)]">
                    {slot.label}
                  </span>
                  <span className="truncate text-[0.72rem] text-[var(--text-muted)]">
                    {existing
                      ? `سورة ${chapterName(existing.chapter_number)} • آية ${toAr(existing.verse_number)} • ص ${toAr(existing.page_number)}`
                      : "غير مرتبط"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
