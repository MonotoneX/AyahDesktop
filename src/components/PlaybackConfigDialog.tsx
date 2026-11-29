import * as React from "react";
import { Infinity as InfinityIcon, Play, RotateCcw } from "lucide-react";
import { type MushafPageData, type Verse, tauriInvoke } from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { useAyahStore, type VerseRef } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Select } from "./ui/select";

const REPEAT_PRESETS = [
  { val: 1, label: "1" },
  { val: 2, label: "2" },
  { val: 3, label: "3" },
  { val: 5, label: "5" },
  { val: 7, label: "7" },
  { val: 10, label: "10" },
  { val: 0, label: "∞" },
];

function toVerseRef(v: Verse): VerseRef {
  return {
    verse_id: v.verse_id,
    chapter_number: v.chapter_number,
    verse_number: v.verse_number,
    page_number: v.page_number,
  };
}

export function PlaybackConfigDialog() {
  const open = useAyahStore((s) => s.playbackConfigOpen);
  const config = useAyahStore((s) => s.playbackConfig);
  const chapters = useAyahStore((s) => s.chapters);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);
  const playingChapter = useAyahStore((s) => s.playingChapter);
  const lastPage = useAyahStore((s) => s.settings.last_page);

  const setPlaybackConfigOpen = useAyahStore((s) => s.setPlaybackConfigOpen);
  const setPlaybackConfig = useAyahStore((s) => s.setPlaybackConfig);
  const resetPlaybackConfig = useAyahStore((s) => s.resetPlaybackConfig);
  const requestPlayRange = useAyahStore((s) => s.requestPlayRange);
  const showToast = useAyahStore((s) => s.showToast);

  const [startCh, setStartCh] = React.useState(1);
  const [startV, setStartV] = React.useState(1);
  const [hasEnd, setHasEnd] = React.useState(false);
  const [endCh, setEndCh] = React.useState(1);
  const [endV, setEndV] = React.useState(7);
  const [verseRepeat, setVerseRepeat] = React.useState(1);
  const [rangeRepeat, setRangeRepeat] = React.useState(1);

  // Sync draft fields whenever dialog opens
  React.useEffect(() => {
    if (!open) return;
    const initStartCh =
      config.startVerse?.chapter_number ?? selectedVerse?.chapter_number ?? 1;
    const initStartV =
      config.startVerse?.verse_number ?? selectedVerse?.verse_number ?? 1;
    setStartCh(initStartCh);
    setStartV(initStartV);

    if (config.endVerse) {
      setHasEnd(true);
      setEndCh(config.endVerse.chapter_number);
      setEndV(config.endVerse.verse_number);
    } else {
      setHasEnd(false);
      const ch = chapters.find((c) => c.number === initStartCh);
      setEndCh(initStartCh);
      setEndV(ch?.verse_count ?? initStartV);
    }

    setVerseRepeat(config.verseRepeat);
    setRangeRepeat(config.rangeRepeat);
  }, [open]);

  const chapterOptions = chapters.map((c) => ({
    value: String(c.number),
    label: `${c.number}. سورة ${c.arabic_title}`,
    sublabel: `${toAr(c.verse_count)} آية`,
  }));

  const startMaxV = chapters.find((c) => c.number === startCh)?.verse_count ?? 1;
  const endMaxV = chapters.find((c) => c.number === endCh)?.verse_count ?? 1;

  const setEndToCurrentPage = async () => {
    const startResolved = await tauriInvoke<Verse | null>("get_verse_by_ref", {
      chapterNumber: startCh,
      verseNumber: startV,
    }).catch(() => null);
    const pgNum = startResolved?.page_number ?? lastPage ?? 1;
    const pg = await tauriInvoke<MushafPageData>("get_page", {
      pageNumber: pgNum,
    }).catch(() => null);
    const last = pg?.verses?.[pg.verses.length - 1];
    if (last) {
      setHasEnd(true);
      setEndCh(last.chapter_number);
      setEndV(last.verse_number);
    }
  };

  const setEndToCurrentSura = () => {
    const ch = chapters.find((c) => c.number === startCh);
    if (!ch) return;
    setHasEnd(true);
    setEndCh(ch.number);
    setEndV(ch.verse_count);
  };

  const applyAndOptionallyPlay = async (shouldPlay: boolean) => {
    const startResolved = await tauriInvoke<Verse | null>("get_verse_by_ref", {
      chapterNumber: startCh,
      verseNumber: Math.max(1, Math.min(startMaxV, startV)),
    }).catch(() => null);

    if (!startResolved) {
      showToast("تعذر العثور على آية البداية");
      return;
    }

    let endRef: VerseRef | null = null;
    if (hasEnd) {
      const endResolved = await tauriInvoke<Verse | null>("get_verse_by_ref", {
        chapterNumber: endCh,
        verseNumber: Math.max(1, Math.min(endMaxV, endV)),
      }).catch(() => null);
      if (!endResolved) {
        showToast("تعذر العثور على آية النهاية");
        return;
      }
      if (endResolved.verse_id < startResolved.verse_id) {
        showToast("يجب أن تكون نهاية النطاق بعد بدايته");
        return;
      }
      endRef = toVerseRef(endResolved);
    }

    const startRef = toVerseRef(startResolved);
    if (shouldPlay) {
      requestPlayRange(startRef, endRef, { verseRepeat, rangeRepeat });
    } else {
      setPlaybackConfig({
        startVerse: startRef,
        endVerse: endRef,
        verseRepeat,
        rangeRepeat,
      });
      showToast("تم حفظ إعدادات التلاوة");
    }
    setPlaybackConfigOpen(false);
  };

  const renderRepeatRow = (
    title: string,
    subtitle: string,
    value: number,
    onChange: (n: number) => void
  ) => (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[0.9rem] font-bold">{title}</div>
          <div className="text-[0.76rem] text-[var(--text-muted)]">{subtitle}</div>
        </div>
        <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[0.8rem] font-bold text-[var(--accent)]">
          {value === 0 ? "بلا توقف (∞)" : value === 1 ? "بدون تكرار" : `${value} مرات`}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {REPEAT_PRESETS.map((p) => (
          <button
            key={p.val}
            type="button"
            onClick={() => onChange(p.val)}
            className={cn(
              "min-w-9 cursor-pointer rounded-lg border px-2.5 py-1.5 text-[0.84rem] font-bold transition-colors",
              value === p.val
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-text)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-alt)]"
            )}
          >
            {p.label}
          </button>
        ))}
        <div className="mr-auto flex items-center gap-1">
          <Button
            size="sm"
            onClick={() => onChange(value === 0 ? 10 : Math.max(1, value - 1))}
          >
            -
          </Button>
          <Button
            size="sm"
            onClick={() => onChange(value === 0 ? 1 : Math.min(99, value + 1))}
          >
            +
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <Dialog
      open={open}
      onClose={() => setPlaybackConfigOpen(false)}
      title="إعدادات التلاوة"
    >
      <div className="flex flex-col gap-5">
        {/* Range Section */}
        <section className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/50 p-3.5">
          <div className="text-[0.94rem] font-bold text-[var(--accent)]">
            نطاق التلاوة
          </div>

          {/* Start Verse */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[0.82rem] font-semibold text-[var(--text-muted)]">
              بداية النطاق
            </label>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  value={String(startCh)}
                  options={chapterOptions}
                  searchable
                  searchPlaceholder="ابحث عن سورة..."
                  onChange={(val) => {
                    const ch = parseInt(val, 10);
                    setStartCh(ch);
                    setStartV(1);
                  }}
                />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="text-[0.8rem] text-[var(--text-muted)]">آية</span>
                <input
                  type="number"
                  min={1}
                  max={startMaxV}
                  value={startV}
                  onChange={(e) =>
                    setStartV(
                      Math.max(1, Math.min(startMaxV, parseInt(e.target.value, 10) || 1))
                    )
                  }
                  className="h-9 w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-center font-bold focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* End Verse */}
          <div className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[0.82rem] font-semibold text-[var(--text-muted)]">
                نهاية النطاق
              </label>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" onClick={setEndToCurrentPage}>
                  نهاية الصفحة
                </Button>
                <Button size="sm" onClick={setEndToCurrentSura}>
                  نهاية السورة
                </Button>
                <Button
                  size="sm"
                  variant={!hasEnd ? "accent" : "default"}
                  onClick={() => setHasEnd(false)}
                >
                  <InfinityIcon className="h-3.5 w-3.5" />
                  تلاوة مستمرة
                </Button>
              </div>
            </div>

            {hasEnd ? (
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Select
                    value={String(endCh)}
                    options={chapterOptions}
                    searchable
                    searchPlaceholder="ابحث عن سورة..."
                    onChange={(val) => {
                      const ch = parseInt(val, 10);
                      setEndCh(ch);
                      const maxV =
                        chapters.find((c) => c.number === ch)?.verse_count ?? 1;
                      setEndV(maxV);
                    }}
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-[0.8rem] text-[var(--text-muted)]">آية</span>
                  <input
                    type="number"
                    min={1}
                    max={endMaxV}
                    value={endV}
                    onChange={(e) =>
                      setEndV(
                        Math.max(1, Math.min(endMaxV, parseInt(e.target.value, 10) || 1))
                      )
                    }
                    className="h-9 w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-center font-bold focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-[0.82rem] text-[var(--text-muted)]">
                التلاوة مستمرة بدون تحديد آية نهاية.
              </div>
            )}
          </div>
        </section>

        {/* Repeat Section */}
        <section className="flex flex-col gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/50 p-3.5">
          <div className="text-[0.94rem] font-bold text-[var(--accent)]">
            التكرار
          </div>
          {renderRepeatRow(
            "تكرار الآية",
            "عدد مرات تكرار كل آية قبل الانتقال للآية التالية",
            verseRepeat,
            setVerseRepeat
          )}
          <div className="border-t border-[var(--border)] pt-3">
            {renderRepeatRow(
              "تكرار النطاق",
              "عدد مرات إعادة النطاق المحدد بالكامل من بدايته إلى نهايته",
              rangeRepeat,
              setRangeRepeat
            )}
          </div>
        </section>

        {/* Actions */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              resetPlaybackConfig();
              setHasEnd(false);
              setVerseRepeat(1);
              setRangeRepeat(1);
              showToast("تمت إعادة ضبط إعدادات التلاوة");
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            إعادة ضبط
          </Button>
          <div className="flex items-center gap-2">
            <Button
              variant={playingChapter == null ? "accent" : "default"}
              onClick={() => applyAndOptionallyPlay(false)}
            >
              حفظ
            </Button>
            {playingChapter != null && (
              <Button variant="accent" onClick={() => applyAndOptionallyPlay(true)}>
                <Play className="h-4 w-4 fill-current" />
                تطبيق وتشغيل
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
