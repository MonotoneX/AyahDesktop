import * as React from "react";
import {
  CheckCircle2,
  Download,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
} from "lucide-react";
import {
  type AudioStreamInfo,
  type MushafPageData,
  tauriInvoke,
} from "@/lib/tauri";
import { formatTime } from "@/lib/utils";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import { Slider } from "./ui/slider";

interface AudioPlayerBarProps {
  currentPage: number;
  currentPageFirstChapter: number;
  currentPageFirstVerseId: number | null;
  onGoToPage: (page: number) => void;
}

/**
 * Compact Audio Player Dock positioned in the lower section of the Right Column.
 * - Streams directly over HTTPS OR plays locally downloaded MP3s via loopback HTTP Range server
 * - Uses `track.end_time` from `audio.db` whenever `<audio>.duration` is unavailable/Infinity
 */
export function AudioPlayerBar({
  currentPage,
  currentPageFirstChapter,
  currentPageFirstVerseId,
  onGoToPage,
}: AudioPlayerBarProps) {
  const reciters = useAyahStore((s) => s.reciters);
  const chapters = useAyahStore((s) => s.chapters);
  const selectedReciterId = useAyahStore((s) => s.settings.selected_reciter_id);
  const continuousPlayback = useAyahStore((s) => s.settings.continuous_playback);
  const selectedVerse = useAyahStore((s) => s.selectedVerse);

  const playingChapter = useAyahStore((s) => s.playingChapter);
  const playingVerseId = useAyahStore((s) => s.playingVerseId);
  const activeTimings = useAyahStore((s) => s.activeTimings);
  const isPlaying = useAyahStore((s) => s.isPlaying);
  const isLocalAudio = useAyahStore((s) => s.isLocalAudio);
  const isDownloadingAudio = useAyahStore((s) => s.isDownloadingAudio);
  const playRequest = useAyahStore((s) => s.playRequest);

  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setAudioState = useAyahStore((s) => s.setAudioState);
  const showToast = useAyahStore((s) => s.showToast);

  const audioRef = React.useRef<HTMLAudioElement>(null);
  const pendingSeekRef = React.useRef<number | null>(null);
  const isSeekingRef = React.useRef(false);

  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [trackEndTime, setTrackEndTime] = React.useState(0);
  const [statusText, setStatusText] = React.useState("جاهز للتلاوة");

  const activeChapter =
    playingChapter ?? selectedVerse?.chapter_number ?? currentPageFirstChapter;

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  // Check download status & metadata duration when chapter or reciter changes
  React.useEffect(() => {
    if (!selectedReciterId || !activeChapter) return;
    let cancelled = false;
    void tauriInvoke<AudioStreamInfo>("get_audio_stream", {
      reciterId: selectedReciterId,
      chapterNumber: activeChapter,
    })
      .then((info) => {
        if (!cancelled) {
          setAudioState({ isLocalAudio: info.is_downloaded });
          if (info.track.end_time > 0) {
            setTrackEndTime(info.track.end_time);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedReciterId, activeChapter, setAudioState]);

  const resolveAudioSrc = (info: AudioStreamInfo): string => {
    // Local files are served from our loopback http://127.0.0.1:<port>/audio-cache/... server
    // so WebKitGTK/GStreamer plays and seeks them natively!
    if (info.is_downloaded && info.local_path_url) {
      return info.local_path_url;
    }
    return info.stream_url;
  };

  const startPlayback = React.useCallback(
    async (chapterNum: number, targetVerseId: number | null) => {
      const el = audioRef.current;
      if (!el) return;

      setStatusText("جاري الاتصال...");
      try {
        const info = await tauriInvoke<AudioStreamInfo>("get_audio_stream", {
          reciterId: selectedReciterId,
          chapterNumber: chapterNum,
        });

        const src = resolveAudioSrc(info);
        if (info.track.end_time > 0) {
          setTrackEndTime(info.track.end_time);
          setDuration(info.track.end_time);
        }

        let startSecs = info.track.start_time || 0;
        if (targetVerseId != null) {
          const match = info.timings.find((t) => t.verse_id === targetVerseId);
          if (match) startSecs = match.start_time;
        }

        setAudioState({
          playingChapter: chapterNum,
          playingVerseId: targetVerseId ?? info.timings[0]?.verse_id ?? null,
          activeTimings: info.timings,
          isLocalAudio: info.is_downloaded,
        });

        const sameSource = el.src === src && el.readyState >= 2;
        if (sameSource) {
          pendingSeekRef.current = null;
          el.currentTime = Math.max(0, startSecs);
          setCurrentTime(Math.max(0, startSecs));
          await el.play();
        } else {
          pendingSeekRef.current = startSecs > 0.05 ? startSecs : null;
          el.pause();
          el.src = src;
          el.load();

          await new Promise<void>((resolve, reject) => {
            const onReady = () => {
              cleanup();
              resolve();
            };
            const onErr = () => {
              cleanup();
              reject(new Error("تعذر فتح ملف الصوت"));
            };
            const cleanup = () => {
              el.removeEventListener("canplay", onReady);
              el.removeEventListener("loadeddata", onReady);
              el.removeEventListener("error", onErr);
            };
            el.addEventListener("canplay", onReady, { once: true });
            el.addEventListener("loadeddata", onReady, { once: true });
            el.addEventListener("error", onErr, { once: true });
          });

          if (pendingSeekRef.current != null) {
            el.currentTime = pendingSeekRef.current;
            setCurrentTime(pendingSeekRef.current);
          }
          await el.play();

          if (
            pendingSeekRef.current != null &&
            Math.abs(el.currentTime - pendingSeekRef.current) > 0.6
          ) {
            el.currentTime = pendingSeekRef.current;
          }
        }

        setStatusText(
          `${info.is_downloaded ? "محلي" : "بث مباشر"} • سورة ${chapterName(chapterNum)}`
        );
      } catch (err) {
        showToast(`تعذر تشغيل التلاوة: ${err}`);
        setStatusText("جاهز للتلاوة");
      }
    },
    [selectedReciterId, setAudioState, showToast, chapters]
  );

  React.useEffect(() => {
    if (!playRequest) return;
    void startPlayback(playRequest.chapterNumber, playRequest.targetVerseId);
  }, [playRequest?.nonce]);

  const handleDownloadChapter = async () => {
    if (isDownloadingAudio || !activeChapter) return;
    if (isLocalAudio) {
      showToast("هذه السورة محمّلة مسبقًا");
      return;
    }
    setAudioState({ isDownloadingAudio: true });
    showToast(`جاري تحميل سورة ${chapterName(activeChapter)}...`);
    try {
      const info = await tauriInvoke<AudioStreamInfo>("download_chapter_audio", {
        reciterId: selectedReciterId,
        chapterNumber: activeChapter,
      });
      setAudioState({
        isLocalAudio: true,
        isDownloadingAudio: false,
        activeTimings: info.timings,
      });
      if (info.track.end_time > 0) setTrackEndTime(info.track.end_time);
      showToast(`تم تحميل سورة ${chapterName(activeChapter)} بنجاح`);

      // Seamlessly switch to local playback if currently playing this chapter
      const el = audioRef.current;
      if (el && playingChapter === activeChapter && info.local_path_url) {
        const resumeAt = el.currentTime;
        const wasPlaying = !el.paused;
        pendingSeekRef.current = resumeAt > 0.05 ? resumeAt : null;
        el.src = info.local_path_url;
        el.load();
        if (wasPlaying) {
          await new Promise<void>((resolve) => {
            el.addEventListener("canplay", () => resolve(), { once: true });
          });
          if (pendingSeekRef.current != null) el.currentTime = pendingSeekRef.current;
          await el.play();
        }
        setStatusText(`محلي • سورة ${chapterName(activeChapter)}`);
      }
    } catch (err) {
      setAudioState({ isDownloadingAudio: false });
      showToast(String(err));
    }
  };

  const handleTogglePlayPause = () => {
    const el = audioRef.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
    } else if (el.src && playingChapter != null) {
      void el.play();
    } else {
      const ch = selectedVerse?.chapter_number ?? currentPageFirstChapter;
      const vid = selectedVerse?.verse_id ?? currentPageFirstVerseId;
      void startPlayback(ch, vid);
    }
  };

  const handleStop = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    pendingSeekRef.current = null;
    setCurrentTime(0);
    setAudioState({
      playingChapter: null,
      playingVerseId: null,
      isPlaying: false,
    });
    setStatusText("جاهز للتلاوة");
  };

  const seekRelativeVerse = (delta: number) => {
    const el = audioRef.current;
    if (!el || !activeTimings.length) return;
    const idx = activeTimings.findIndex((t) => t.verse_id === playingVerseId);
    const nextIdx = Math.max(
      0,
      Math.min(activeTimings.length - 1, (idx === -1 ? 0 : idx) + delta)
    );
    const target = activeTimings[nextIdx];
    if (target) {
      pendingSeekRef.current = null;
      el.currentTime = target.start_time;
      setCurrentTime(target.start_time);
      setAudioState({ playingVerseId: target.verse_id });
    }
  };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === " ") {
        e.preventDefault();
        handleTogglePlayPause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const categoryOrder: Record<string, number> = {
    "quran-hafs": 0,
    ar: 1,
    en: 2,
  };
  const categoryLabel = (cat: string) => {
    if (cat === "quran-hafs") return "تلاوات";
    if (cat === "ar") return "التفسير الصوتي";
    if (cat === "en") return "ترجمة إنجليزية";
    return cat || "أخرى";
  };

  const reciterOptions = [...reciters]
    .sort((a, b) => {
      const ca = categoryOrder[a.category] ?? 99;
      const cb = categoryOrder[b.category] ?? 99;
      if (ca !== cb) return ca - cb;
      return a.ar_title.localeCompare(b.ar_title, "ar");
    })
    .map((r) => ({
      value: r.reciter_id,
      label: r.ar_title,
      sublabel: r.ar_subtitle || undefined,
      group: categoryLabel(r.category),
    }));

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0 ? duration : trackEndTime;

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-[var(--border)] bg-[var(--surface-alt)]/55 px-3 py-2.5">
      {/* Reciter selector + Download button */}
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Select
            value={selectedReciterId}
            options={reciterOptions}
            direction="up"
            searchable
            searchPlaceholder="ابحث عن قارئ..."
            onChange={(id) => {
              updateSettings({ selected_reciter_id: id });
              if (isPlaying && playingChapter) {
                void startPlayback(playingChapter, playingVerseId);
              }
            }}
          />
        </div>
        <Button
          variant={isLocalAudio ? "secondary" : "default"}
          size="icon"
          disabled={isDownloadingAudio}
          onClick={handleDownloadChapter}
          title={
            isLocalAudio
              ? "السورة محمّلة محليًا"
              : `تحميل سورة ${chapterName(activeChapter)} للاستماع المحلي`
          }
          className="h-9 w-9 shrink-0"
        >
          {isDownloadingAudio ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : isLocalAudio ? (
            <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
          ) : (
            <Download className="h-4 w-4" />
          )}
        </Button>
      </div>

      {/* Controls + Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={() => seekRelativeVerse(-1)}
            title="الآية السابقة"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="accent"
            size="icon"
            className="h-9 w-9 rounded-full"
            onClick={handleTogglePlayPause}
            title="تشغيل / إيقاف مؤقت (Space)"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={handleStop}
            title="إيقاف"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={() => seekRelativeVerse(1)}
            title="الآية التالية"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </Button>
        </div>

        <span className="truncate text-[0.76rem] font-medium text-[var(--text-muted)]">
          {statusText}
        </span>
      </div>

      {/* Progress / Seek Bar with accurate total duration */}
      <div className="flex items-center gap-2" dir="ltr">
        <span className="w-10 text-center text-[0.72rem] tabular-nums text-[var(--text-muted)]">
          {formatTime(currentTime)}
        </span>
        <Slider
          min={0}
          max={effectiveDuration || 100}
          step={0.1}
          value={Math.min(currentTime, effectiveDuration || currentTime)}
          className="flex-1"
          onChange={(e) => {
            isSeekingRef.current = true;
            setCurrentTime(Number(e.target.value));
          }}
          onMouseUp={(e) => {
            const val = Number((e.target as HTMLInputElement).value);
            if (audioRef.current) {
              pendingSeekRef.current = null;
              audioRef.current.currentTime = val;
            }
            isSeekingRef.current = false;
          }}
        />
        <span className="w-10 text-center text-[0.72rem] tabular-nums text-[var(--text-muted)]">
          {formatTime(effectiveDuration)}
        </span>
      </div>

      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
          if (pendingSeekRef.current != null) {
            el.currentTime = pendingSeekRef.current;
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
          }
        }}
        onPlaying={(e) => {
          const el = e.currentTarget;
          if (pendingSeekRef.current != null) {
            const target = pendingSeekRef.current;
            if (Math.abs(el.currentTime - target) > 0.6) {
              el.currentTime = target;
            } else {
              pendingSeekRef.current = null;
            }
          }
          setAudioState({ isPlaying: true });
        }}
        onPause={() => setAudioState({ isPlaying: false })}
        onEnded={() => {
          setAudioState({ isPlaying: false });
          if (continuousPlayback && playingChapter && playingChapter < 114) {
            void startPlayback(playingChapter + 1, null);
          } else {
            setAudioState({ playingVerseId: null });
          }
        }}
        onTimeUpdate={async (e) => {
          const el = e.currentTarget;
          if (pendingSeekRef.current != null) {
            if (Math.abs(el.currentTime - pendingSeekRef.current) > 0.75) {
              el.currentTime = pendingSeekRef.current;
              return;
            }
            pendingSeekRef.current = null;
          }
          if (!isSeekingRef.current) {
            setCurrentTime(el.currentTime || 0);
          }
          if (!activeTimings.length || el.paused) return;

          let activeVid: number | null = null;
          for (const t of activeTimings) {
            if (t.start_time <= el.currentTime + 0.08) activeVid = t.verse_id;
            else break;
          }
          if (activeVid != null && activeVid !== playingVerseId) {
            setAudioState({ playingVerseId: activeVid });
            if (currentPage < 604) {
              const nextP = await tauriInvoke<MushafPageData>("get_page", {
                pageNumber: currentPage + 1,
              }).catch(() => null);
              if (nextP?.verses?.some((v) => v.verse_id === activeVid)) {
                onGoToPage(currentPage + 1);
              }
            }
          }
        }}
      />
    </div>
  );
}
