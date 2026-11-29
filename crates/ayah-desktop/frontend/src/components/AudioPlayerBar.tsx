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
  assetBaseUrl,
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
  const [statusText, setStatusText] = React.useState("جاهز للتلاوة المباشرة");

  const activeChapter = playingChapter ?? selectedVerse?.chapter_number ?? currentPageFirstChapter;

  const chapterName = (num: number) =>
    chapters.find((c) => c.number === num)?.arabic_title ?? "";

  // Check if activeChapter is already downloaded locally whenever chapter or reciter changes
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
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedReciterId, activeChapter, setAudioState]);

  const resolveAudioSrc = (info: AudioStreamInfo): string => {
    if (info.is_downloaded && info.local_path_url) {
      return `${assetBaseUrl()}/${info.local_path_url}`;
    }
    return info.stream_url;
  };

  /**
   * Starts streaming (or playing locally cached MP3) for a chapter and reliably
   * seeks to `targetVerseId`'s exact start timestamp even on the very first play
   * (works around WebKitGTK/GStreamer resetting `currentTime` during initial stream open).
   */
  const startPlayback = React.useCallback(
    async (chapterNum: number, targetVerseId: number | null) => {
      const el = audioRef.current;
      if (!el) return;

      setStatusText("جاري الاتصال بالتلاوة...");
      try {
        const info = await tauriInvoke<AudioStreamInfo>("get_audio_stream", {
          reciterId: selectedReciterId,
          chapterNumber: chapterNum,
        });

        const src = resolveAudioSrc(info);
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
          await el.play();
        } else {
          // Arm pending seek so loadeddata/canplay/playing enforces exact startSecs
          pendingSeekRef.current = startSecs > 0.05 ? startSecs : null;
          el.pause();
          el.src = src;
          el.load();

          await new Promise<void>((resolve) => {
            const done = () => {
              el.removeEventListener("canplay", done);
              el.removeEventListener("loadeddata", done);
              resolve();
            };
            el.addEventListener("canplay", done, { once: true });
            el.addEventListener("loadeddata", done, { once: true });
          });

          if (pendingSeekRef.current != null) {
            el.currentTime = pendingSeekRef.current;
          }
          await el.play();

          // Re-verify once playback begins in case GStreamer reset position to 0
          if (
            pendingSeekRef.current != null &&
            Math.abs(el.currentTime - pendingSeekRef.current) > 0.6
          ) {
            el.currentTime = pendingSeekRef.current;
          }
        }

        setStatusText(
          `${info.is_downloaded ? "تشغيل محلي" : "بث مباشر"} • سورة ${chapterName(chapterNum)}`
        );
      } catch (err) {
        showToast(`تعذر تشغيل التلاوة: ${err}`);
        setStatusText("جاهز للتلاوة المباشرة");
      }
    },
    [selectedReciterId, setAudioState, showToast, chapters]
  );

  // React to external play requests (e.g. clicking "استماع" on a verse in TafsirPanel)
  React.useEffect(() => {
    if (!playRequest) return;
    void startPlayback(playRequest.chapterNumber, playRequest.targetVerseId);
  }, [playRequest?.nonce]);

  const handleDownloadChapter = async () => {
    if (isDownloadingAudio || !activeChapter) return;
    setAudioState({ isDownloadingAudio: true });
    showToast(`جاري تحميل سورة ${chapterName(activeChapter)} للاستماع المحلي...`);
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
      showToast(`تم تحميل سورة ${chapterName(activeChapter)} بنجاح`);

      // If currently playing this chapter over network, seamlessly switch to local file at same time
      const el = audioRef.current;
      if (el && playingChapter === activeChapter && info.local_path_url) {
        const resumeAt = el.currentTime;
        const wasPlaying = !el.paused;
        pendingSeekRef.current = resumeAt > 0.05 ? resumeAt : null;
        el.src = `${assetBaseUrl()}/${info.local_path_url}`;
        el.load();
        if (wasPlaying) {
          await new Promise<void>((resolve) => {
            el.addEventListener("canplay", () => resolve(), { once: true });
          });
          if (pendingSeekRef.current != null) el.currentTime = pendingSeekRef.current;
          await el.play();
        }
        setStatusText(`تشغيل محلي • سورة ${chapterName(activeChapter)}`);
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
    setStatusText("جاهز للتلاوة المباشرة");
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

  // Spacebar shortcut for play/pause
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

  const reciterOptions = reciters.map((r) => ({
    value: r.reciter_id,
    label: r.ar_title,
    sublabel: r.ar_subtitle || undefined,
  }));

  return (
    <footer className="flex shrink-0 items-center gap-4 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-2">
      {/* Custom Searchable Reciter Select (opens upward, themed cleanly!) */}
      <div className="flex w-[280px] shrink-0 items-center gap-2">
        <span className="shrink-0 text-[0.82rem] text-[var(--text-muted)]">
          القارئ:
        </span>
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

      {/* Download Chapter for Local Playback */}
      <Button
        variant={isLocalAudio ? "secondary" : "default"}
        size="sm"
        disabled={isDownloadingAudio}
        onClick={handleDownloadChapter}
        title={
          isLocalAudio
            ? "هذه السورة محمّلة محليًا وتُشغّل بدون إنترنت"
            : "تحميل هذه السورة للتشغيل المحلي بدون إنترنت"
        }
        className="shrink-0"
      >
        {isDownloadingAudio ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : isLocalAudio ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent)]" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        <span>{isLocalAudio ? "محمّلة محليًا" : "تحميل السورة"}</span>
      </Button>

      {/* Playback Controls */}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="secondary"
          size="icon"
          className="h-9 w-9 rounded-full"
          onClick={() => seekRelativeVerse(-1)}
          title="الآية السابقة"
        >
          <SkipForward className="h-4 w-4" />
        </Button>
        <Button
          variant="accent"
          size="icon"
          className="h-10 w-10 rounded-full"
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
          variant="secondary"
          size="icon"
          className="h-9 w-9 rounded-full"
          onClick={handleStop}
          title="إيقاف"
        >
          <Square className="h-3.5 w-3.5 fill-current" />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          className="h-9 w-9 rounded-full"
          onClick={() => seekRelativeVerse(1)}
          title="الآية التالية"
        >
          <SkipBack className="h-4 w-4" />
        </Button>
      </div>

      {/* Progress & Status */}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[0.8rem] text-[var(--text-muted)]">
          {statusText}
        </span>
        <div className="flex items-center gap-2.5" dir="ltr">
          <span className="w-10 text-center text-[0.76rem] text-[var(--text-muted)]">
            {formatTime(currentTime)}
          </span>
          <Slider
            min={0}
            max={duration || 100}
            step={0.1}
            value={currentTime}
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
          <span className="w-10 text-center text-[0.76rem] text-[var(--text-muted)]">
            {formatTime(duration)}
          </span>
        </div>
      </div>

      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          setDuration(el.duration || 0);
          if (pendingSeekRef.current != null) {
            el.currentTime = pendingSeekRef.current;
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
    </footer>
  );
}
