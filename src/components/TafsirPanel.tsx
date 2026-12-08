import * as React from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Download,
  Library,
  X,
} from "lucide-react";
import { type BookEntry, type BookStatus, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { tafsirEntriesAtom, tafsirQueryAtom } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";

interface TafsirPanelProps {
  currentPage: number;
  open: boolean;
  overlay?: boolean;
  onClose: () => void;
  headerActions?: React.ReactNode;
}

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
  headerActions,
}: TafsirPanelProps) {
  const books = useAyahStore((s) => s.books);
  const chapters = useAyahStore((s) => s.chapters);
  const selectedBookIds = useAyahStore((s) => s.settings.selected_book_ids);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);

  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setBooks = useAyahStore((s) => s.setBooks);
  const showToast = useAyahStore((s) => s.showToast);

  const [booksManagerOpen, setBooksManagerOpen] = React.useState(false);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = React.useState(0);

  const setTafsirQuery = useAtomSet(tafsirQueryAtom);
  const tafsirResult = useAtomValue(tafsirEntriesAtom);

  const activeBookIds =
    selectedBookIds && selectedBookIds.length > 0
      ? selectedBookIds
      : ["ar-mokhtasar"];

  // Keep Effect atom synced with ordered multi-Tafsir selection ONLY when panel is open
  React.useEffect(() => {
    if (!open) return;
    setTafsirQuery({
      bookIds: activeBookIds,
      verseId: selectedVerse?.verse_id ?? null,
      pageNumber: currentPage,
      version: reloadVersion,
    });
  }, [open, activeBookIds.join(","), selectedVerse?.verse_id, currentPage, reloadVersion, setTafsirQuery]);

  const sections = open && AsyncResult.isSuccess(tafsirResult) ? tafsirResult.value : [];

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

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
        <div className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-2">
          <h2 className="truncate text-[1rem] font-bold text-[var(--accent)]">
            التفسير والفوائد
          </h2>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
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
            <div className="flex flex-col gap-1.5 border-b border-[var(--border)]/60 pb-3">
              <div className="text-center text-[0.78rem] font-bold text-[var(--accent)]">
                سورة {chapterName(selectedVerse.chapter_number)} • آية{" "}
                {toAr(selectedVerse.verse_number)}
              </div>
              <p
                dir="rtl"
                style={{ fontSize: "calc(22px * var(--font-scale))" }}
                className="font-quran select-text px-2 py-1 text-center leading-[1.9] text-[var(--text)]"
              >
                {selectedVerse.hafs_smart_text || (
                  <>
                    {selectedVerse.uthmanic_hafs_text}{" "}
                    <span className="text-[0.75em] text-[var(--accent)]">
                      ﴿{toAr(selectedVerse.verse_number)}﴾
                    </span>
                  </>
                )}
              </p>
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
                      <div className="select-text flex min-w-0 flex-col divide-y divide-[var(--border)]/70 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/45 px-4 py-1">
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
    </aside>
  );
}
