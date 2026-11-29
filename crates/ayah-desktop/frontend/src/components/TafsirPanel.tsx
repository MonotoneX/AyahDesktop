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
  Play,
  Star,
  X,
} from "lucide-react";
import { type BookmarkColor, type BookStatus, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { tafsirEntriesAtom, tafsirQueryAtom } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface TafsirPanelProps {
  currentPage: number;
  overlay?: boolean;
}

const BOOKMARK_SLOTS: { color: BookmarkColor; label: string; dotClass: string }[] = [
  { color: "blue", label: "الفاصل الأزرق", dotClass: "bg-[#0085cc]" },
  { color: "red", label: "الفاصل الأحمر", dotClass: "bg-[#d64545]" },
  { color: "green", label: "الفاصل الأخضر", dotClass: "bg-[#2e9e62]" },
  { color: "amber", label: "الفاصل الذهبي", dotClass: "bg-[#d99b26]" },
];

export function TafsirPanel({ currentPage, overlay = false }: TafsirPanelProps) {
  const books = useAyahStore((s) => s.books);
  const chapters = useAyahStore((s) => s.chapters);
  const selectedBookIds = useAyahStore((s) => s.settings.selected_book_ids);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);
  const bookmarks = useAyahStore((s) => s.bookmarks);
  const favorites = useAyahStore((s) => s.favorites);
  const notes = useAyahStore((s) => s.notes);

  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setTafsirOpen = useAyahStore((s) => s.setTafsirOpen);
  const setBooks = useAyahStore((s) => s.setBooks);
  const setFavorites = useAyahStore((s) => s.setFavorites);
  const setBookmarks = useAyahStore((s) => s.setBookmarks);
  const setNotes = useAyahStore((s) => s.setNotes);
  const requestPlayChapter = useAyahStore((s) => s.requestPlayChapter);
  const showToast = useAyahStore((s) => s.showToast);

  const [booksManagerOpen, setBooksManagerOpen] = React.useState(false);
  const [bmMenuOpen, setBmMenuOpen] = React.useState(false);
  const bmMenuRef = React.useRef<HTMLDivElement>(null);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [noteDraft, setNoteDraft] = React.useState("");
  const [reloadVersion, setReloadVersion] = React.useState(0);

  // Dismiss bookmark chooser dropdown on clicking empty space or pressing Escape
  React.useEffect(() => {
    if (!bmMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (bmMenuRef.current && !bmMenuRef.current.contains(e.target as Node)) {
        setBmMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBmMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [bmMenuOpen]);

  const setTafsirQuery = useAtomSet(tafsirQueryAtom);
  const tafsirResult = useAtomValue(tafsirEntriesAtom);

  const activeBookIds =
    selectedBookIds && selectedBookIds.length > 0
      ? selectedBookIds
      : ["ar-mokhtasar"];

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

  return (
    <aside
      className={cn(
        "flex h-full w-[400px] max-w-[90vw] shrink-0 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)]",
        overlay && "absolute top-0 left-0 bottom-0 z-40 shadow-2xl"
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <h2 className="text-[1rem] font-bold text-[var(--accent)]">
          التفسير والفوائد
        </h2>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => setTafsirOpen(false)}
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
            <span>
              التفاسير المختارة ({toAr(activeBookIds.length)})
            </span>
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
            {/* Active ordered list */}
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

            {/* All available books to toggle */}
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
              className="leading-[1.9] text-[var(--text)] [overflow-wrap:anywhere]"
            >
              {selectedVerse.uthmanic_hafs_text} ﴿{toAr(selectedVerse.verse_number)}﴾
            </div>

            <div className="relative flex flex-wrap gap-1.5">
              <Button
                variant="accent"
                size="sm"
                onClick={() =>
                  requestPlayChapter(
                    selectedVerse.chapter_number,
                    selectedVerse.verse_id
                  )
                }
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                استماع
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

              {/* Bookmark slot picker button */}
              <div ref={bmMenuRef} className="relative">
                <Button
                  size="sm"
                  onClick={() => setBmMenuOpen((v) => !v)}
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  فاصل
                  <ChevronDown className="h-3 w-3" />
                </Button>
                {bmMenuOpen && (
                  <div className="absolute right-0 top-full z-40 mt-1.5 w-60 rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1.5 shadow-xl">
                    {BOOKMARK_SLOTS.map((slot) => {
                      const existing = bookmarks.find(
                        (b) => b.color === slot.color
                      );
                      return (
                        <button
                          key={slot.color}
                          type="button"
                          onClick={() => assignBookmark(slot.color, slot.label)}
                          className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-right transition-colors hover:bg-[var(--surface-alt)]"
                        >
                          <span
                            className={cn(
                              "mt-1 h-3 w-3 shrink-0 rounded-full",
                              slot.dotClass
                            )}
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
              </div>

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

        {/* Stacked Multi-Tafsir Sections in user-chosen order */}
        {AsyncResult.isWaiting(tafsirResult) ? (
          <div className="py-8 text-center text-[0.88rem] text-[var(--text-muted)]">
            جاري تحميل التفسير...
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-5">
            {activeBookIds.map((bookId) => {
              const book = books.find((b) => b.id === bookId);
              const sec = sections.find((s) => s.bookId === bookId);
              const entries = sec?.entries ?? [];

              return (
                <section
                  key={bookId}
                  className="flex min-w-0 flex-col gap-2.5 border-b border-[var(--border)] pb-4 last:border-b-0"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-[0.9rem] font-bold text-[var(--accent)]">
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
                    <div className="text-[0.84rem] text-[var(--text-muted)]">
                      اضغط على أي آية لعرض تفسيرها في هذا الكتاب.
                    </div>
                  ) : (
                    entries.map((entry) => (
                      <div
                        key={entry.id}
                        style={{ fontSize: "calc(15.5px * var(--font-scale))" }}
                        className={cn(
                          "whitespace-pre-wrap leading-[1.9] text-[var(--text)] [overflow-wrap:anywhere]",
                          entry.kind === "heading" &&
                            "pt-1.5 text-[1.04em] font-bold text-[var(--accent)]",
                          entry.kind === "verse" &&
                            "rounded-lg bg-[var(--accent-soft)] px-3 py-2 font-semibold text-[var(--accent)]"
                        )}
                      >
                        {entry.text}
                      </div>
                    ))
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
