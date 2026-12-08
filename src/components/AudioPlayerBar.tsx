import * as React from "react";
import {
  CheckCircle2,
  Download,
  Loader2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Square,
  X,
} from "lucide-react";
import {
  type AudioStreamInfo,
  type MushafPageData,
  tauriInvoke,
} from "@/lib/tauri";
import { formatTime, toAr } from "@/lib/utils";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import { Slider } from "./ui/slider";

const audioDownloadStatusCache = new Map<string, boolean>();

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
  const playbackConfig = useAyahStore((s) => s.playbackConfig);

  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setAudioState = useAyahStore((s) => s.setAudioState);
  const setPlaybackConfigOpen = useAyahStore((s) => s.setPlaybackConfigOpen);
  const resetPlaybackConfig = useAyahStore((s) => s.resetPlaybackConfig);
  const showToast = useAyahStore((s) => s.showToast);

  const audioRef = React.useRef<HTMLAudioElement>(null);
  const pendingSeekRef = React.useRef<number | null>(null);
  const isSeekingRef = React.useRef(false);
  const playbackConfigRef = React.useRef(playbackConfig);
  playbackConfigRef.current = playbackConfig;

  const verseRepeatDoneRef = React.useRef(1);
  const rangeRepeatDoneRef = React.useRef(1);
  const repeatSeekCooldownRef = React.useRef(0);

  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [trackEndTime, setTrackEndTime] = React.useState(0);
  const [statusText, setStatusText] = React.useState("جاهز للتلاوة");
  const [verseRepeatIdx, setVerseRepeatIdx] = React.useState(1);
  const [rangeRepeatIdx, setRangeRepeatIdx] = React.useState(1);

  const hasCustomPlaybackConfig =
    playbackConfig.endVerse != null ||
    playbackConfig.verseRepeat !== 1 ||
    playbackConfig.rangeRepeat !== 1;

  const activeChapter =
    playingChapter ?? selectedVerse?.chapter_number ?? currentPageFirstChapter;

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  // Lightweight download-status check when chapter or reciter changes (debounced & cached; avoids fetching full timings while idle)
  React.useEffect(() => {
    if (!selectedReciterId || !activeChapter) return;
    const cacheKey = `${selectedReciterId}:${activeChapter}`;
    const cached = audioDownloadStatusCache.get(cacheKey);
    if (cached !== undefined) {
      if (useAyahStore.getState().isLocalAudio !== cached) {
        setAudioState({ isLocalAudio: cached });
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void tauriInvoke<boolean>("get_audio_download_status", {
        reciterId: selectedReciterId,
        chapterNumber: activeChapter,
      })
        .then((isDownloaded) => {
          audioDownloadStatusCache.set(cacheKey, isDownloaded);
          if (!cancelled && useAyahStore.getState().isLocalAudio !== isDownloaded) {
            setAudioState({ isLocalAudio: isDownloaded });
          }
        })
        .catch(() => {});
    }, playingChapter != null ? 0 : 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedReciterId, activeChapter, playingChapter, setAudioState]);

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
        audioDownloadStatusCache.set(
          `${selectedReciterId}:${chapterNum}`,
          info.is_downloaded
        );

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
    verseRepeatDoneRef.current = 1;
    rangeRepeatDoneRef.current = 1;
    setVerseRepeatIdx(1);
    setRangeRepeatIdx(1);
    const cfg = playbackConfigRef.current;
    if (
      cfg.startVerse &&
      cfg.startVerse.verse_id === playRequest.targetVerseId &&
      cfg.startVerse.page_number !== currentPage
    ) {
      onGoToPage(cfg.startVerse.page_number);
    }
    void startPlayback(playRequest.chapterNumber, playRequest.targetVerseId);
  }, [playRequest?.nonce]);

  // Reset repeat counters if the user edits repeat counts mid-session
  React.useEffect(() => {
    verseRepeatDoneRef.current = 1;
    setVerseRepeatIdx(1);
  }, [playbackConfig.verseRepeat]);

  React.useEffect(() => {
    rangeRepeatDoneRef.current = 1;
    setRangeRepeatIdx(1);
  }, [playbackConfig.rangeRepeat, playbackConfig.startVerse?.verse_id, playbackConfig.endVerse?.verse_id]);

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
      audioDownloadStatusCache.set(`${selectedReciterId}:${activeChapter}`, true);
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
    if (!el || playingChapter == null) return;
    if (!el.paused) {
      el.pause();
    } else if (el.src) {
      void el.play();
    }
  };

  const handleStop = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    pendingSeekRef.current = null;
    verseRepeatDoneRef.current = 1;
    rangeRepeatDoneRef.current = 1;
    setVerseRepeatIdx(1);
    setRangeRepeatIdx(1);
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
      verseRepeatDoneRef.current = 1;
      setVerseRepeatIdx(1);
      el.currentTime = target.start_time;
      setCurrentTime(target.start_time);
      setAudioState({ playingVerseId: target.verse_id });
    }
  };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (playingChapter == null) return;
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

  const hasActiveTrack = playingChapter != null;

  const commitSeek = (val: number) => {
    if (audioRef.current) {
      pendingSeekRef.current = null;
      audioRef.current.currentTime = val;
    }
    isSeekingRef.current = false;
  };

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
        <Button
          variant={hasCustomPlaybackConfig ? "accent" : "default"}
          size="icon"
          onClick={() => setPlaybackConfigOpen(true)}
          title="إعدادات التلاوة (النطاق والتكرار)"
          className="h-9 w-9 shrink-0"
        >
          <Repeat className="h-4 w-4" />
        </Button>
      </div>

      {/* Active Range / Repeat Summary Strip */}
      {hasCustomPlaybackConfig && (
        <div className="flex items-center justify-between gap-1.5 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-1 text-[0.72rem]">
          <button
            type="button"
            onClick={() => setPlaybackConfigOpen(true)}
            className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 text-right text-[var(--text)] hover:opacity-85"
            title="تعديل نطاق التلاوة والتكرار"
          >
            {playbackConfig.endVerse && (
              <span className="truncate font-semibold text-[var(--accent)]">
                {playbackConfig.startVerse
                  ? `${chapterName(playbackConfig.startVerse.chapter_number)} ${toAr(playbackConfig.startVerse.verse_number)}`
                  : "البداية"}{" "}
                ← {chapterName(playbackConfig.endVerse.chapter_number)}{" "}
                {toAr(playbackConfig.endVerse.verse_number)}
              </span>
            )}
            {playbackConfig.verseRepeat !== 1 && (
              <span className="shrink-0 rounded bg-[var(--surface)]/80 px-1.5 py-0.5 font-semibold text-[var(--text)]">
                آية{" "}
                {playbackConfig.verseRepeat === 0
                  ? `${toAr(verseRepeatIdx)}/∞`
                  : `${toAr(verseRepeatIdx)}/${toAr(playbackConfig.verseRepeat)}`}
              </span>
            )}
            {playbackConfig.rangeRepeat !== 1 && (
              <span className="shrink-0 rounded bg-[var(--surface)]/80 px-1.5 py-0.5 font-semibold text-[var(--text)]">
                نطاق{" "}
                {playbackConfig.rangeRepeat === 0
                  ? `${toAr(rangeRepeatIdx)}/∞`
                  : `${toAr(rangeRepeatIdx)}/${toAr(playbackConfig.rangeRepeat)}`}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              resetPlaybackConfig();
              showToast("تم إلغاء نطاق التلاوة والتكرار");
            }}
            className="shrink-0 cursor-pointer rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
            title="إلغاء النطاق والتكرار"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Playback Controls + Seek Bar: ONLY visible and clickable while a track is active */}
      {hasActiveTrack && (
        <>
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

          {/* Progress / Seek Bar with accurate total duration & touch support */}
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
              onPointerUp={(e) =>
                commitSeek(Number((e.target as HTMLInputElement).value))
              }
              onTouchEnd={(e) =>
                commitSeek(Number((e.target as HTMLInputElement).value))
              }
              onPointerCancel={() => {
                isSeekingRef.current = false;
              }}
            />
            <span className="w-10 text-center text-[0.72rem] tabular-nums text-[var(--text-muted)]">
              {formatTime(effectiveDuration)}
            </span>
          </div>
        </>
      )}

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
          const el = audioRef.current;
          const cfg = playbackConfigRef.current;

          // 1) Check per-verse repeat on the last verse of the chapter
          if (el && activeTimings.length > 0) {
            const lastTiming = activeTimings[activeTimings.length - 1];
            if (
              cfg.verseRepeat === 0 ||
              verseRepeatDoneRef.current < cfg.verseRepeat
            ) {
              repeatSeekCooldownRef.current = performance.now();
              verseRepeatDoneRef.current += 1;
              setVerseRepeatIdx(verseRepeatDoneRef.current);
              el.currentTime = lastTiming.start_time;
              setCurrentTime(lastTiming.start_time);
              setAudioState({ playingVerseId: lastTiming.verse_id });
              void el.play();
              return;
            }
          }

          verseRepeatDoneRef.current = 1;
          setVerseRepeatIdx(1);

          // 2) Check end-of-range reached at chapter end
          const reachedEndChapter =
            cfg.endVerse != null &&
            playingChapter != null &&
            playingChapter >= cfg.endVerse.chapter_number;

          if (reachedEndChapter) {
            if (
              cfg.rangeRepeat === 0 ||
              rangeRepeatDoneRef.current < cfg.rangeRepeat
            ) {
              rangeRepeatDoneRef.current += 1;
              setRangeRepeatIdx(rangeRepeatDoneRef.current);
              const restart = cfg.startVerse;
              if (restart && el && restart.chapter_number === playingChapter) {
                const startT =
                  activeTimings.find((t) => t.verse_id === restart.verse_id) ??
                  activeTimings[0];
                if (startT) {
                  repeatSeekCooldownRef.current = performance.now();
                  el.currentTime = startT.start_time;
                  setCurrentTime(startT.start_time);
                  setAudioState({ playingVerseId: startT.verse_id });
                  if (restart.page_number !== currentPage) {
                    onGoToPage(restart.page_number);
                  }
                  void el.play();
                  return;
                }
              } else if (restart) {
                if (restart.page_number !== currentPage) {
                  onGoToPage(restart.page_number);
                }
                void startPlayback(restart.chapter_number, restart.verse_id);
                return;
              } else if (el && activeTimings[0]) {
                repeatSeekCooldownRef.current = performance.now();
                el.currentTime = activeTimings[0].start_time;
                setCurrentTime(activeTimings[0].start_time);
                setAudioState({ playingVerseId: activeTimings[0].verse_id });
                void el.play();
                return;
              }
            }
            setAudioState({
              playingChapter: null,
              playingVerseId: null,
              isPlaying: false,
            });
            rangeRepeatDoneRef.current = 1;
            setRangeRepeatIdx(1);
            showToast("انتهى نطاق التلاوة");
            return;
          }

          // 3) Advance to next chapter if inside multi-chapter range OR continuous playback
          setAudioState({ isPlaying: false });
          if (
            cfg.endVerse != null &&
            playingChapter &&
            playingChapter < cfg.endVerse.chapter_number
          ) {
            void startPlayback(playingChapter + 1, null);
          } else if (
            cfg.endVerse == null &&
            continuousPlayback &&
            playingChapter &&
            playingChapter < 114
          ) {
            void startPlayback(playingChapter + 1, null);
          } else {
            setAudioState({
              playingChapter: null,
              playingVerseId: null,
              isPlaying: false,
            });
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

          const now = performance.now();
          const cfg = playbackConfigRef.current;

          // Check boundary of the currently playing verse for per-verse repeat & range end
          const playingIdx =
            playingVerseId != null
              ? activeTimings.findIndex((t) => t.verse_id === playingVerseId)
              : -1;

          if (playingIdx !== -1 && now - repeatSeekCooldownRef.current > 350) {
            const curTiming = activeTimings[playingIdx];
            const nextTiming = activeTimings[playingIdx + 1];
            const verseEnd = nextTiming
              ? nextTiming.start_time
              : effectiveDuration > 0
                ? effectiveDuration
                : Number.POSITIVE_INFINITY;

            if (el.currentTime >= verseEnd - 0.14) {
              // 1) Per-verse repeat
              if (
                cfg.verseRepeat === 0 ||
                verseRepeatDoneRef.current < cfg.verseRepeat
              ) {
                repeatSeekCooldownRef.current = now;
                verseRepeatDoneRef.current += 1;
                setVerseRepeatIdx(verseRepeatDoneRef.current);
                el.currentTime = curTiming.start_time;
                setCurrentTime(curTiming.start_time);
                return;
              }

              // 2) End of range on this verse
              if (
                cfg.endVerse != null &&
                curTiming.verse_id === cfg.endVerse.verse_id
              ) {
                repeatSeekCooldownRef.current = now;
                verseRepeatDoneRef.current = 1;
                setVerseRepeatIdx(1);

                if (
                  cfg.rangeRepeat === 0 ||
                  rangeRepeatDoneRef.current < cfg.rangeRepeat
                ) {
                  rangeRepeatDoneRef.current += 1;
                  setRangeRepeatIdx(rangeRepeatDoneRef.current);
                  const restart = cfg.startVerse;
                  if (restart && restart.chapter_number === playingChapter) {
                    const startT =
                      activeTimings.find(
                        (t) => t.verse_id === restart.verse_id
                      ) ?? activeTimings[0];
                    if (startT) {
                      el.currentTime = startT.start_time;
                      setCurrentTime(startT.start_time);
                      setAudioState({ playingVerseId: startT.verse_id });
                      if (restart.page_number !== currentPage) {
                        onGoToPage(restart.page_number);
                      }
                      return;
                    }
                  } else if (restart) {
                    if (restart.page_number !== currentPage) {
                      onGoToPage(restart.page_number);
                    }
                    void startPlayback(
                      restart.chapter_number,
                      restart.verse_id
                    );
                    return;
                  } else if (activeTimings[0]) {
                    el.currentTime = activeTimings[0].start_time;
                    setCurrentTime(activeTimings[0].start_time);
                    setAudioState({
                      playingVerseId: activeTimings[0].verse_id,
                    });
                    return;
                  }
                } else {
                  el.pause();
                  setAudioState({
                    playingChapter: null,
                    playingVerseId: null,
                    isPlaying: false,
                  });
                  rangeRepeatDoneRef.current = 1;
                  setRangeRepeatIdx(1);
                  showToast("انتهى نطاق التلاوة");
                  return;
                }
              }
            }
          }

          let activeVid: number | null = null;
          for (const t of activeTimings) {
            if (t.start_time <= el.currentTime + 0.08) activeVid = t.verse_id;
            else break;
          }
          if (activeVid != null && activeVid !== playingVerseId) {
            verseRepeatDoneRef.current = 1;
            setVerseRepeatIdx(1);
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
