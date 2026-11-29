import * as React from "react";
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  Copy,
  ListEnd,
  PenLine,
  Play,
  Star,
  Trash2,
} from "lucide-react";
import { type BookmarkColor, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const BOOKMARK_SLOTS: {
  color: BookmarkColor;
  label: string;
  iconColor: string;
}[] = [
  { color: "amber", label: "الفاصل الأصفر", iconColor: "#d99b26" },
  { color: "blue", label: "الفاصل الأزرق", iconColor: "#0085cc" },
  { color: "red", label: "الفاصل الأحمر", iconColor: "#d64545" },
  { color: "green", label: "الفاصل الأخضر", iconColor: "#2e9e62" },
];

export function VerseContextMenu() {
  const menu = useAyahStore((s) => s.verseContextMenu);
  const chapters = useAyahStore((s) => s.chapters);
  const bookmarks = useAyahStore((s) => s.bookmarks);
  const favorites = useAyahStore((s) => s.favorites);
  const notes = useAyahStore((s) => s.notes);
  const dualPage = useAyahStore((s) => s.settings.dual_page);

  const closeVerseContextMenu = useAyahStore((s) => s.closeVerseContextMenu);
  const setBookmarks = useAyahStore((s) => s.setBookmarks);
  const setFavorites = useAyahStore((s) => s.setFavorites);
  const setNotes = useAyahStore((s) => s.setNotes);
  const setTafsirOpen = useAyahStore((s) => s.setTafsirOpen);
  const setPlayUntilVerse = useAyahStore((s) => s.setPlayUntilVerse);
  const requestPlayRange = useAyahStore((s) => s.requestPlayRange);
  const showToast = useAyahStore((s) => s.showToast);

  const panelRef = React.useRef<HTMLDivElement>(null);
  const [otherBookmarksOpen, setOtherBookmarksOpen] = React.useState(false);
  const [noteEditorOpen, setNoteEditorOpen] = React.useState(false);
  const [noteDraft, setNoteDraft] = React.useState("");
  const [pos, setPos] = React.useState<{ left: number; top: number }>({
    left: 16,
    top: 16,
  });

  // Reset sub-panels & sync note draft whenever a new verse menu opens
  React.useEffect(() => {
    if (!menu) return;
    setOtherBookmarksOpen(false);
    setNoteEditorOpen(false);
    const existing = notes.find((n) => n.note.ayah_id === menu.verse.verse_id);
    setNoteDraft(existing?.note.note ?? "");
  }, [menu?.verse.verse_id, menu?.x, menu?.y, notes]);

  // Clamp fixed position inside viewport cleanly (re-clamps when sub-panels expand)
  React.useLayoutEffect(() => {
    if (!menu) return;
    const el = panelRef.current;
    const w = el?.offsetWidth || 310;
    const h = el?.offsetHeight || 420;
    const pad = 12;
    const maxLeft = Math.max(pad, window.innerWidth - w - pad);
    const maxTop = Math.max(pad, window.innerHeight - h - pad);
    const left = Math.max(pad, Math.min(menu.x - w / 2, maxLeft));
    const top = Math.max(pad, Math.min(menu.y, maxTop));
    setPos({ left, top });
  }, [menu, otherBookmarksOpen, noteEditorOpen]);

  // Capture-phase outside click & Escape dismissal:
  // 1st outside click dismisses the context menu while keeping the verse selected.
  React.useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current && !panelRef.current.contains(target)) {
        e.stopPropagation();
        e.preventDefault();
        closeVerseContextMenu();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeVerseContextMenu();
      }
    };
    window.addEventListener("click", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("click", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menu, closeVerseContextMenu]);

  if (!menu) return null;

  const { verse } = menu;
  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  const isFav = favorites.some((f) => f.favorite.ayah_id === verse.verse_id);
  const existingNote = notes.find((n) => n.note.ayah_id === verse.verse_id);

  // Pick primary bookmark slot (bookmark on this verse -> most recent bookmark -> amber default)
  const verseBm = bookmarks.find((b) => b.verse_id === verse.verse_id);
  const mostRecentBm = [...bookmarks].sort((a, b) => b.timestamp - a.timestamp)[0];
  const primaryColor: BookmarkColor =
    verseBm?.color ?? mostRecentBm?.color ?? "amber";
  const primarySlot =
    BOOKMARK_SLOTS.find((s) => s.color === primaryColor) ?? BOOKMARK_SLOTS[0];
  const primaryExisting = bookmarks.find((b) => b.color === primarySlot.color);

  const assignBookmark = async (color: BookmarkColor, label: string) => {
    const next = await tauriInvoke<typeof bookmarks>("set_bookmark", {
      color,
      verseId: verse.verse_id,
      pageNumber: verse.page_number,
      chapterNumber: verse.chapter_number,
      verseNumber: verse.verse_number,
    });
    setBookmarks(next);
    showToast(`تم حفظ ${label}`);
    closeVerseContextMenu();
  };

  const handleToggleFavorite = async () => {
    const next = await tauriInvoke<typeof favorites>("toggle_favorite", {
      ayahId: verse.verse_id,
    });
    setFavorites(next);
    showToast(
      next.some((f) => f.favorite.ayah_id === verse.verse_id)
        ? "تمت الإضافة للمفضلة"
        : "تمت الإزالة من المفضلة"
    );
  };

  const handleCopyVerse = async () => {
    const txt = `﴿${verse.uthmanic_hafs_text}﴾\n[سورة ${chapterName(verse.chapter_number)} : ${toAr(verse.verse_number)}]`;
    await navigator.clipboard.writeText(txt);
    showToast("تم نسخ الآية");
    closeVerseContextMenu();
  };

  const handlePlay = () => {
    requestPlayRange(
      {
        verse_id: verse.verse_id,
        chapter_number: verse.chapter_number,
        verse_number: verse.verse_number,
        page_number: verse.page_number,
      },
      null
    );
    closeVerseContextMenu();
  };

  const handlePlayUntil = () => {
    setPlayUntilVerse(verse);
    closeVerseContextMenu();
  };

  const handleOpenTafsir = () => {
    const isCompact = window.innerWidth < (dualPage ? 1520 : 1220);
    setTafsirOpen(true, !isCompact);
    closeVerseContextMenu();
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = await tauriInvoke<typeof notes>("save_note", {
      ayahId: verse.verse_id,
      text: noteDraft,
    });
    setNotes(next);
    showToast("تم حفظ الملاحظة");
    setNoteEditorOpen(false);
  };

  const handleDeleteNote = async () => {
    const next = await tauriInvoke<typeof notes>("delete_note", {
      ayahId: verse.verse_id,
    });
    setNotes(next);
    setNoteDraft("");
    showToast("تم حذف الملاحظة");
    setNoteEditorOpen(false);
  };

  return (
    <div
      ref={panelRef}
      role="menu"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 flex w-[310px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)] flex-col gap-2.5 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--popover)] p-3 shadow-2xl"
    >
      {/* Top Header: Chapter:Verse + Favorite + Copy/Share */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-1 pb-2.5">
        <span className="truncate text-[1.02rem] font-bold text-[var(--text)]">
          {chapterName(verse.chapter_number)}: {toAr(verse.verse_number)}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleToggleFavorite}
            title={isFav ? "إزالة من المفضلة" : "إضافة إلى المفضلة"}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--accent)] transition-colors hover:bg-[var(--surface-alt)]"
          >
            <Star className={cn("h-5 w-5", isFav && "fill-current")} />
          </button>
          <button
            type="button"
            onClick={handleCopyVerse}
            title="نسخ الآية"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--accent)] transition-colors hover:bg-[var(--surface-alt)]"
          >
            <Copy className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>

      {/* Group 1: Bookmarks */}
      <div className="flex flex-col overflow-hidden rounded-xl bg-[var(--surface-alt)]">
        <button
          type="button"
          onClick={() => assignBookmark(primarySlot.color, primarySlot.label)}
          className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-right transition-colors hover:bg-[var(--accent-soft)]"
        >
          <Bookmark
            className="h-5 w-5 shrink-0"
            style={{
              color: primarySlot.iconColor,
              fill: primarySlot.iconColor,
            }}
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[0.92rem] font-bold text-[var(--text)]">
              {primarySlot.label}
            </span>
            <span className="truncate text-[0.74rem] text-[var(--text-muted)]">
              {primaryExisting
                ? `${chapterName(primaryExisting.chapter_number)}: ${toAr(primaryExisting.verse_number)} - الصفحة ${toAr(primaryExisting.page_number)}`
                : "غير مرتبط"}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setOtherBookmarksOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between gap-3 border-t border-[var(--border)]/70 px-3.5 py-2.5 text-right transition-colors hover:bg-[var(--accent-soft)]"
        >
          <span className="flex items-center gap-3">
            <Bookmark className="h-5 w-5 shrink-0 text-[var(--accent)]" />
            <span className="text-[0.92rem] font-bold text-[var(--text)]">
              فاصل آخر…
            </span>
          </span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-[var(--text-muted)] transition-transform",
              otherBookmarksOpen && "rotate-180"
            )}
          />
        </button>

        {otherBookmarksOpen && (
          <div className="flex flex-col border-t border-[var(--border)]/70 bg-[var(--surface)]/70 p-1.5">
            {BOOKMARK_SLOTS.map((slot) => {
              const ex = bookmarks.find((b) => b.color === slot.color);
              return (
                <button
                  key={slot.color}
                  type="button"
                  onClick={() => assignBookmark(slot.color, slot.label)}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-right transition-colors hover:bg-[var(--surface-alt)]"
                >
                  <Bookmark
                    className="h-4 w-4 shrink-0"
                    style={{ color: slot.iconColor, fill: slot.iconColor }}
                  />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[0.84rem] font-semibold text-[var(--text)]">
                      {slot.label}
                    </span>
                    <span className="truncate text-[0.72rem] text-[var(--text-muted)]">
                      {ex
                        ? `${chapterName(ex.chapter_number)}: ${toAr(ex.verse_number)} - الصفحة ${toAr(ex.page_number)}`
                        : "غير مرتبط"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Group 2: Playback (Play & Play Until) */}
      <div className="flex flex-col overflow-hidden rounded-xl bg-[var(--surface-alt)]">
        <button
          type="button"
          onClick={handlePlay}
          className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-right transition-colors hover:bg-[var(--accent-soft)]"
        >
          <Play className="h-5 w-5 shrink-0 text-[var(--accent)]" />
          <span className="text-[0.92rem] font-bold text-[var(--text)]">
            تلاوة
          </span>
        </button>
        <button
          type="button"
          onClick={handlePlayUntil}
          className="flex w-full cursor-pointer items-center gap-3 border-t border-[var(--border)]/70 px-3.5 py-2.5 text-right transition-colors hover:bg-[var(--accent-soft)]"
        >
          <ListEnd className="h-5 w-5 shrink-0 text-[var(--accent)]" />
          <span className="text-[0.92rem] font-bold text-[var(--text)]">
            تشغيل إلى…
          </span>
        </button>
      </div>

      {/* Group 3: Library / Tafsir */}
      <div className="overflow-hidden rounded-xl bg-[var(--surface-alt)]">
        <button
          type="button"
          onClick={handleOpenTafsir}
          className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-right transition-colors hover:bg-[var(--accent-soft)]"
        >
          <BookOpen className="h-5 w-5 shrink-0 text-[var(--accent)]" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[0.92rem] font-bold text-[var(--text)]">
              المكتبة
            </span>
            <span className="text-[0.74rem] text-[var(--text-muted)]">
              التفسير ومعاني الكلمات
            </span>
          </div>
        </button>
      </div>

      {/* Group 4: Notes */}
      <div className="flex flex-col overflow-hidden rounded-xl bg-[var(--surface-alt)]">
        <button
          type="button"
          onClick={() => setNoteEditorOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-right transition-colors hover:bg-[var(--accent-soft)]"
        >
          <PenLine className="h-5 w-5 shrink-0 text-[var(--accent)]" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[0.92rem] font-bold text-[var(--text)]">
              الملاحظات
            </span>
            {existingNote?.note.note && !noteEditorOpen && (
              <span className="truncate text-[0.74rem] text-[var(--text-muted)]">
                {existingNote.note.note}
              </span>
            )}
          </div>
        </button>

        {noteEditorOpen && (
          <form
            onSubmit={handleSaveNote}
            className="flex flex-col gap-2 border-t border-[var(--border)]/70 p-2.5"
          >
            <Input
              autoFocus
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="أضف فائدة أو ملاحظة..."
              className="h-9 bg-[var(--surface)] text-[0.84rem]"
            />
            <div className="flex items-center justify-end gap-1.5">
              {existingNote && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleDeleteNote}
                  title="حذف الملاحظة"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  حذف
                </Button>
              )}
              <Button type="submit" size="sm" variant="accent">
                حفظ
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
