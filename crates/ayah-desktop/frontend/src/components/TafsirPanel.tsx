import * as React from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Bookmark, Copy, Download, Play, Star, X } from "lucide-react";
import { type BookStatus, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { tafsirEntriesAtom, tafsirQueryAtom } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";

interface TafsirPanelProps {
  currentPage: number;
}

export function TafsirPanel({ currentPage }: TafsirPanelProps) {
  const books = useAyahStore((s) => s.books);
  const chapters = useAyahStore((s) => s.chapters);
  const selectedBookId = useAyahStore((s) => s.settings.selected_book_id);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);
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

  const [downloading, setDownloading] = React.useState(false);
  const [noteDraft, setNoteDraft] = React.useState("");
  const [reloadVersion, setReloadVersion] = React.useState(0);

  const setTafsirQuery = useAtomSet(tafsirQueryAtom);
  const tafsirResult = useAtomValue(tafsirEntriesAtom);

  // Keep Effect atom synced with selected book, verse, and page
  React.useEffect(() => {
    setTafsirQuery({
      bookId: selectedBookId,
      verseId: selectedVerse?.verse_id ?? null,
      pageNumber: currentPage,
      version: reloadVersion,
    });
  }, [selectedBookId, selectedVerse?.verse_id, currentPage, reloadVersion, setTafsirQuery]);

  // Sync note draft when selected verse changes
  React.useEffect(() => {
    if (!selectedVerse) {
      setNoteDraft("");
      return;
    }
    const existing = notes.find((n) => n.note.ayah_id === selectedVerse.verse_id);
    setNoteDraft(existing?.note.note ?? "");
  }, [selectedVerse?.verse_id, notes]);

  const activeBook = books.find((b) => b.id === selectedBookId);
  const entries = AsyncResult.isSuccess(tafsirResult) ? tafsirResult.value : [];

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  const bookOptions = books.map((b) => ({
    value: b.id,
    label: b.title,
    sublabel: b.subtitle.split("\n")[0],
    badge: b.available ? undefined : "تحميل",
  }));

  const isFav = selectedVerse
    ? favorites.some((f) => f.favorite.ayah_id === selectedVerse.verse_id)
    : false;

  const handleDownloadBook = async () => {
    if (!activeBook || downloading) return;
    setDownloading(true);
    try {
      const updated = await tauriInvoke<BookStatus[]>("download_book", {
        bookId: activeBook.id,
      });
      setBooks(updated);
      setReloadVersion((v) => v + 1);
      showToast(`تم تحميل ${activeBook.title} بنجاح`);
    } catch (err) {
      showToast(String(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <aside className="flex h-full w-[395px] shrink-0 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)]">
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

      {/* Custom Themed Book Selector (Zero native white-on-white bug!) */}
      <div className="border-b border-[var(--border)] px-4 pb-3">
        <Select
          value={selectedBookId}
          options={bookOptions}
          onChange={(id) => updateSettings({ selected_book_id: id })}
          placeholder="اختر كتاب التفسير..."
        />
      </div>

      {/* Scrollable Body (Strict zero horizontal overflow) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overflow-x-hidden px-4 py-3.5">
        {selectedVerse && (
          <div className="flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3.5">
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

            <div className="flex flex-wrap gap-1.5">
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
              <Button
                size="sm"
                onClick={async () => {
                  const next = await tauriInvoke<
                    ReturnType<typeof useAyahStore.getState>["bookmarks"]
                  >("set_bookmark", {
                    color: "blue",
                    verseId: selectedVerse.verse_id,
                    pageNumber: selectedVerse.page_number,
                    chapterNumber: selectedVerse.chapter_number,
                    verseNumber: selectedVerse.verse_number,
                  });
                  setBookmarks(next);
                  showToast("تم حفظ الفاصل الأزرق");
                }}
              >
                <Bookmark className="h-3.5 w-3.5" />
                فاصل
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

        {/* Download prompt if book isn't cached yet */}
        {activeBook && !activeBook.available ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-5 text-center">
            <p className="text-[0.88rem] text-[var(--text-muted)]">
              هذا التفسير غير محمّل محليًا بعد.
            </p>
            <Button
              variant="accent"
              className="w-full"
              disabled={downloading}
              onClick={handleDownloadBook}
            >
              <Download className="h-4 w-4" />
              {downloading ? "جاري التحميل..." : `تحميل ${activeBook.title}`}
            </Button>
          </div>
        ) : AsyncResult.isWaiting(tafsirResult) ? (
          <div className="py-8 text-center text-[0.88rem] text-[var(--text-muted)]">
            جاري تحميل التفسير...
          </div>
        ) : entries.length === 0 ? (
          <div className="py-8 text-center text-[0.88rem] leading-relaxed text-[var(--text-muted)]">
            اضغط على أي آية في الصفحة لعرض تفسيرها والفوائد المتعلقة بها.
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            {entries.map((entry) => (
              <div
                key={entry.id}
                style={{ fontSize: "calc(15.5px * var(--font-scale))" }}
                className={cn(
                  "whitespace-pre-wrap leading-[1.9] text-[var(--text)] [overflow-wrap:anywhere]",
                  entry.kind === "heading" &&
                    "border-t border-[var(--border)] pt-2.5 text-[1.06em] font-bold text-[var(--accent)]",
                  entry.kind === "verse" &&
                    "rounded-lg bg-[var(--accent-soft)] px-3 py-2 font-semibold text-[var(--accent)]"
                )}
              >
                {entry.text}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
