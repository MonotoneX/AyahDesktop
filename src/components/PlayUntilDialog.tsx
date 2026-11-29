import * as React from "react";
import { BookOpen, FileText, Infinity as InfinityIcon, Play } from "lucide-react";
import { type MushafPageData, type Verse, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { useAyahStore, type VerseRef } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Select } from "./ui/select";

type CustomTab = "verse" | "chapter" | "page";

function toVerseRef(v: Verse): VerseRef {
  return {
    verse_id: v.verse_id,
    chapter_number: v.chapter_number,
    verse_number: v.verse_number,
    page_number: v.page_number,
  };
}

export function PlayUntilDialog() {
  const startVerse = useAyahStore((s) => s.playUntilVerse);
  const chapters = useAyahStore((s) => s.chapters);
  const setPlayUntilVerse = useAyahStore((s) => s.setPlayUntilVerse);
  const requestPlayRange = useAyahStore((s) => s.requestPlayRange);
  const showToast = useAyahStore((s) => s.showToast);

  const [tab, setTab] = React.useState<CustomTab>("verse");
  const [targetChapter, setTargetChapter] = React.useState(1);
  const [targetVerseNum, setTargetVerseNum] = React.useState(1);
  const [targetPage, setTargetPage] = React.useState(1);

  React.useEffect(() => {
    if (!startVerse) return;
    setTab("verse");
    setTargetChapter(startVerse.chapter_number);
    const ch = chapters.find((c) => c.number === startVerse.chapter_number);
    setTargetVerseNum(
      Math.min(startVerse.verse_number + 5, ch?.verse_count ?? startVerse.verse_number)
    );
    setTargetPage(startVerse.page_number);
  }, [startVerse?.verse_id, chapters]);

  const close = () => setPlayUntilVerse(null);

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  const startFromPreset = async (mode: "end_of_page" | "end_of_sura" | "continuous") => {
    if (!startVerse) return;
    const startRef = toVerseRef(startVerse);

    if (mode === "continuous") {
      requestPlayRange(startRef, null);
      close();
      return;
    }

    if (mode === "end_of_page") {
      const pg = await tauriInvoke<MushafPageData>("get_page", {
        pageNumber: startVerse.page_number,
      }).catch(() => null);
      const last = pg?.verses?.[pg.verses.length - 1];
      if (last) {
        requestPlayRange(startRef, toVerseRef(last));
        close();
      }
      return;
    }

    if (mode === "end_of_sura") {
      const ch = chapters.find((c) => c.number === startVerse.chapter_number);
      if (!ch) return;
      const last = await tauriInvoke<Verse | null>("get_verse_by_ref", {
        chapterNumber: ch.number,
        verseNumber: ch.verse_count,
      }).catch(() => null);
      if (last) {
        requestPlayRange(startRef, toVerseRef(last));
        close();
      }
    }
  };

  const startCustom = async () => {
    if (!startVerse) return;
    const startRef = toVerseRef(startVerse);
    let endVerse: Verse | null = null;

    if (tab === "verse") {
      endVerse = await tauriInvoke<Verse | null>("get_verse_by_ref", {
        chapterNumber: targetChapter,
        verseNumber: targetVerseNum,
      }).catch(() => null);
    } else if (tab === "chapter") {
      const ch = chapters.find((c) => c.number === targetChapter);
      if (ch) {
        endVerse = await tauriInvoke<Verse | null>("get_verse_by_ref", {
          chapterNumber: ch.number,
          verseNumber: ch.verse_count,
        }).catch(() => null);
      }
    } else if (tab === "page") {
      const pg = await tauriInvoke<MushafPageData>("get_page", {
        pageNumber: Math.max(startVerse.page_number, Math.min(604, targetPage)),
      }).catch(() => null);
      endVerse = pg?.verses?.[pg.verses.length - 1] ?? null;
    }

    if (!endVerse) {
      showToast("تعذر تحديد آية النهاية");
      return;
    }

    if (endVerse.verse_id < startRef.verse_id) {
      showToast("يجب أن تكون نهاية النطاق بعد بدايته");
      return;
    }

    requestPlayRange(startRef, toVerseRef(endVerse));
    close();
  };

  const availableChapters = startVerse
    ? chapters.filter((c) => c.number >= startVerse.chapter_number)
    : chapters;

  const chapterOptions = availableChapters.map((c) => ({
    value: String(c.number),
    label: `${c.number}. سورة ${c.arabic_title}`,
    sublabel: `${toAr(c.verse_count)} آية • ص ${toAr(c.start_page)}`,
  }));

  const selectedCh = chapters.find((c) => c.number === targetChapter);
  const minVerse =
    startVerse && targetChapter === startVerse.chapter_number
      ? startVerse.verse_number
      : 1;
  const maxVerse = selectedCh?.verse_count ?? 1;

  return (
    <Dialog open={!!startVerse} onClose={close} title="تشغيل إلى…">
      {startVerse && (
        <div className="flex flex-col gap-4">
          {/* Start Verse Summary */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5 text-[0.88rem]">
            <span className="text-[var(--text-muted)]">بداية النطاق: </span>
            <span className="font-bold text-[var(--accent)]">
              سورة {chapterName(startVerse.chapter_number)} • آية{" "}
              {toAr(startVerse.verse_number)} • ص {toAr(startVerse.page_number)}
            </span>
          </div>

          {/* Quick Stop-At Presets */}
          <div className="flex flex-col gap-2">
            <div className="text-[0.82rem] font-bold text-[var(--text-muted)]">
              اختيار سريع:
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Button
                className="h-auto flex-col gap-1 py-3"
                onClick={() => startFromPreset("end_of_page")}
              >
                <FileText className="h-4 w-4 text-[var(--accent)]" />
                <span>نهاية الصفحة</span>
                <span className="text-[0.72rem] font-normal text-[var(--text-muted)]">
                  ص {toAr(startVerse.page_number)}
                </span>
              </Button>
              <Button
                className="h-auto flex-col gap-1 py-3"
                onClick={() => startFromPreset("end_of_sura")}
              >
                <BookOpen className="h-4 w-4 text-[var(--accent)]" />
                <span>نهاية السورة</span>
                <span className="text-[0.72rem] font-normal text-[var(--text-muted)]">
                  {chapterName(startVerse.chapter_number)}
                </span>
              </Button>
              <Button
                className="h-auto flex-col gap-1 py-3"
                onClick={() => startFromPreset("continuous")}
              >
                <InfinityIcon className="h-4 w-4 text-[var(--accent)]" />
                <span>تلاوة مستمرة</span>
                <span className="text-[0.72rem] font-normal text-[var(--text-muted)]">
                  بدون توقف
                </span>
              </Button>
            </div>
          </div>

          {/* Custom Stop-At Picker */}
          <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/50 p-3.5">
            <div className="text-[0.82rem] font-bold text-[var(--text-muted)]">
              أو اختر موضع التوقف يدويًا:
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-[var(--surface)] p-1 border border-[var(--border)]">
              {(
                [
                  ["verse", "آية محددة"],
                  ["chapter", "نهاية سورة"],
                  ["page", "نهاية صفحة"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={cn(
                    "cursor-pointer rounded-md py-1.5 text-[0.82rem] font-semibold transition-colors",
                    tab === id
                      ? "bg-[var(--accent)] text-[var(--accent-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {(tab === "verse" || tab === "chapter") && (
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  <label className="text-[0.8rem] text-[var(--text-muted)]">
                    السورة
                  </label>
                  <Select
                    value={String(targetChapter)}
                    options={chapterOptions}
                    searchable
                    searchPlaceholder="ابحث عن سورة..."
                    onChange={(val) => {
                      const chNum = parseInt(val, 10);
                      setTargetChapter(chNum);
                      const ch = chapters.find((c) => c.number === chNum);
                      const minV =
                        chNum === startVerse.chapter_number
                          ? startVerse.verse_number
                          : 1;
                      setTargetVerseNum(
                        Math.max(minV, Math.min(targetVerseNum, ch?.verse_count ?? 1))
                      );
                    }}
                  />
                </div>

                {tab === "verse" && (
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-[0.82rem] text-[var(--text-muted)]">
                      رقم الآية ({minVerse} - {maxVerse})
                    </label>
                    <input
                      type="number"
                      min={minVerse}
                      max={maxVerse}
                      value={targetVerseNum}
                      onChange={(e) =>
                        setTargetVerseNum(
                          Math.max(
                            minVerse,
                            Math.min(maxVerse, parseInt(e.target.value, 10) || minVerse)
                          )
                        )
                      }
                      className="h-9 w-24 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-center font-bold focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {tab === "page" && (
              <div className="flex items-center justify-between gap-3">
                <label className="text-[0.82rem] text-[var(--text-muted)]">
                  رقم الصفحة ({startVerse.page_number} - 604)
                </label>
                <input
                  type="number"
                  min={startVerse.page_number}
                  max={604}
                  value={targetPage}
                  onChange={(e) =>
                    setTargetPage(
                      Math.max(
                        startVerse.page_number,
                        Math.min(604, parseInt(e.target.value, 10) || startVerse.page_number)
                      )
                    )
                  }
                  className="h-9 w-24 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-center font-bold focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            )}

            <Button variant="accent" className="mt-1 w-full" onClick={startCustom}>
              <Play className="h-4 w-4 fill-current" />
              بدء التلاوة
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
