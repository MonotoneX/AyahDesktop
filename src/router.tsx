import * as React from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  History,
  Menu,
  PanelRightClose,
  Settings,
  Undo2,
} from "lucide-react";
import { AudioPlayerBar } from "@/components/AudioPlayerBar";
import { MushafView } from "@/components/MushafView";
import { PlaybackConfigDialog } from "@/components/PlaybackConfigDialog";
import { PlayUntilDialog } from "@/components/PlayUntilDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import { Sidebar } from "@/components/Sidebar";
import { TafsirPanel } from "@/components/TafsirPanel";
import { VerseContextMenu } from "@/components/VerseContextMenu";
import { Button } from "@/components/ui/button";
import { getCachedPageSync } from "@/lib/pageCache";
import { type Verse } from "@/lib/tauri";
import { useResolvedTheme } from "@/lib/theme";
import { useUpdaterStore } from "@/lib/updater";
import { cn, toAr } from "@/lib/utils";
import { bootstrapAtom, pageAtomFamily, pageAtomKey } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";

function RootShell() {
  const bootResult = useAtomValue(bootstrapAtom);
  const initialized = useAyahStore((s) => s.initialized);
  const startupError = useAyahStore((s) => s.startupError);
  const theme = useAyahStore((s) => s.settings.theme);
  const fontScale = useAyahStore((s) => s.settings.font_scale);
  const mushafZoom = useAyahStore((s) => s.settings.mushaf_zoom);
  const toast = useAyahStore((s) => s.toast);
  const hydrate = useAyahStore((s) => s.hydrate);
  const showToast = useAyahStore((s) => s.showToast);
  const loadCurrentVersion = useUpdaterStore((s) => s.loadCurrentVersion);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const navigate = useNavigate();
  const [renderedToast, setRenderedToast] = React.useState<string | null>(null);

  // Silent background update check shortly after hydration (production builds only)
  React.useEffect(() => {
    if (!initialized) return;
    void loadCurrentVersion();
    if (import.meta.env.DEV) return;
    const timer = setTimeout(() => {
      void checkForUpdates({ silent: true }).then((found) => {
        if (found) {
          const ver = useUpdaterStore.getState().availableUpdate?.version;
          showToast(
            ver
              ? `يتوفر تحديث جديد (${ver}) في الإعدادات`
              : "يتوفر تحديث جديد في الإعدادات"
          );
        }
      });
    }, 3000);
    return () => clearTimeout(timer);
  }, [initialized, loadCurrentVersion, checkForUpdates, showToast]);

  React.useEffect(() => {
    if (toast) {
      setRenderedToast(toast);
    } else if (renderedToast) {
      const t = setTimeout(() => setRenderedToast(null), 260);
      return () => clearTimeout(t);
    }
  }, [toast]);

  React.useEffect(() => {
    if (AsyncResult.isSuccess(bootResult) && !initialized) {
      hydrate(bootResult.value);
      const startPage = Math.max(
        1,
        Math.min(604, bootResult.value.settings.last_page || 1)
      );
      void navigate({
        to: "/page/$pageNumber",
        params: { pageNumber: String(startPage) },
        replace: true,
      });
    }
  }, [bootResult, initialized, hydrate, navigate]);

  const resolvedTheme = useResolvedTheme(theme);

  // Apply CSS theme (including live "system" preference), font scale, and Mushaf zoom
  React.useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.setProperty(
      "--font-scale",
      String(fontScale || 1.05)
    );
    document.documentElement.style.setProperty(
      "--mushaf-zoom",
      String(mushafZoom || 1.0)
    );
  }, [resolvedTheme, fontScale, mushafZoom]);

  if (AsyncResult.isWaiting(bootResult) && !initialized) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-[1.05rem] text-muted-foreground">
        جاري تحميل المصحف الشريف...
      </div>
    );
  }

  if (startupError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background p-6">
        <div className="max-w-lg rounded-2xl border border-line bg-surface p-6 text-center text-foreground shadow-lg">
          {startupError}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      {renderedToast && (
        <div
          role="status"
          className={
            toast
              ? "pointer-events-none fixed top-4 left-1/2 z-50 -translate-x-1/2 translate-y-0 rounded-full bg-primary px-5 py-2 text-[0.86rem] font-bold text-primary-foreground opacity-100 shadow-xl transition-all duration-250 ease-out"
              : "pointer-events-none fixed top-4 left-1/2 z-50 -translate-x-1/2 -translate-y-2 rounded-full bg-primary px-5 py-2 text-[0.86rem] font-bold text-primary-foreground opacity-0 shadow-xl transition-all duration-250 ease-out"
          }
        >
          {renderedToast}
        </div>
      )}
      <Outlet />
      <SettingsDialog />
      <PlayUntilDialog />
      <PlaybackConfigDialog />
      <VerseContextMenu />
    </div>
  );
}

function PageHistoryControl({
  onBack,
  onJumpToIndex,
}: {
  onBack: () => void;
  onJumpToIndex: (index: number) => void;
}) {
  const pageHistory = useAyahStore((s) => s.pageHistory);
  const pageHistoryIndex = useAyahStore((s) => s.pageHistoryIndex);
  const chapters = useAyahStore((s) => s.chapters);
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const canGoBack = pageHistoryIndex > 0;

  const chapterForPage = React.useCallback(
    (page: number) => {
      let match = chapters[0]?.arabic_title ?? "";
      for (const ch of chapters) {
        if (ch.start_page <= page) {
          match = ch.arabic_title;
        } else {
          break;
        }
      }
      return match;
    },
    [chapters]
  );

  return (
    <div ref={containerRef} className="relative flex shrink-0 items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        disabled={!canGoBack}
        onClick={onBack}
        title="الرجوع في السجل (Alt+→)"
        aria-label="الرجوع في السجل"
      >
        <Undo2 className="h-3.5 w-3.5" />
      </Button>
      <Button
        variant={open ? "accent" : "ghost"}
        size="icon"
        className="h-7 w-7"
        disabled={pageHistory.length === 0}
        onClick={() => setOpen((v) => !v)}
        title="سجل الصفحات (آخر 10)"
        aria-label="سجل الصفحات"
        aria-expanded={open}
      >
        <History className="h-3.5 w-3.5" />
      </Button>
      {open && pageHistory.length > 0 && (
        <div
          role="menu"
          className="absolute top-full left-0 z-50 mt-1.5 w-52 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-xl"
        >
          <div className="px-2.5 py-1.5 text-[0.74rem] font-bold text-muted-foreground">
            سجل الصفحات ({toAr(pageHistory.length)}/10)
          </div>
          <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
            {[...pageHistory]
              .map((page, idx) => ({ page, idx }))
              .reverse()
              .map(({ page, idx }) => {
                const isCurrent = idx === pageHistoryIndex;
                const sura = chapterForPage(page);
                return (
                  <button
                    key={`${idx}-${page}`}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      onJumpToIndex(idx);
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-right text-[0.82rem] transition-colors",
                      isCurrent
                        ? "bg-primary-soft font-bold text-primary"
                        : "text-foreground hover:bg-surface-muted"
                    )}
                  >
                    <span className="truncate">
                      {sura ? `سورة ${sura}` : `صفحة ${toAr(page)}`}
                    </span>
                    <span className="shrink-0 text-[0.76rem] text-muted-foreground">
                      ص {toAr(page)}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

interface PageSwitcherProps {
  pageInput: string;
  onPageInputChange: (value: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onSubmitPage: (page: number) => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  showTotal?: boolean;
}

function PageSwitcher({
  pageInput,
  onPageInputChange,
  onPrev,
  onNext,
  onSubmitPage,
  onInputFocus,
  onInputBlur,
  showTotal = true,
}: PageSwitcherProps) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onPrev}
        title="الصفحة السابقة (سهم يمين أو سحب لليسار)"
        aria-label="الصفحة السابقة"
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseInt(pageInput.trim(), 10);
          if (!Number.isNaN(parsed)) onSubmitPage(parsed);
        }}
      >
        <input
          type="text"
          inputMode="numeric"
          aria-label="رقم الصفحة"
          value={pageInput}
          onChange={(e) => onPageInputChange(e.target.value)}
          onFocus={onInputFocus}
          onBlur={onInputBlur}
          className="h-7 w-11 rounded-md border border-line bg-surface-muted text-center text-[0.84rem] font-bold focus:border-primary focus:outline-none"
        />
        {showTotal && (
          <span className="text-[0.76rem] text-muted-foreground">
            / {toAr(604)}
          </span>
        )}
      </form>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onNext}
        title="الصفحة التالية (سهم يسار أو سحب لليمين)"
        aria-label="الصفحة التالية"
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
    </div>
  );
}

function ReaderPage() {
  const { pageNumber: rawPage } = useParams({ from: "/page/$pageNumber" });
  const pageNumber = Math.max(1, Math.min(604, parseInt(rawPage, 10) || 1));
  const navigate = useNavigate();

  const mushafLayout = useAyahStore(
    (s) => s.settings.mushaf_layout || "king_abdullah"
  );
  const pageResult = useAtomValue(
    pageAtomFamily(pageAtomKey(mushafLayout, pageNumber))
  );
  const pageData = AsyncResult.isSuccess(pageResult)
    ? pageResult.value
    : getCachedPageSync(pageNumber, mushafLayout) ?? null;

  const sidebarOpen = useAyahStore((s) => s.sidebarOpen);
  const tafsirOpen = useAyahStore((s) => s.tafsirOpen);
  const autoHideFloatingControls = useAyahStore((s) => s.autoHideFloatingControls);
  const dualPage = useAyahStore((s) => s.settings.dual_page);
  const setSidebarOpen = useAyahStore((s) => s.setSidebarOpen);
  const setTafsirOpen = useAyahStore((s) => s.setTafsirOpen);
  const restorePreferredSidebars = useAyahStore((s) => s.restorePreferredSidebars);
  const setSettingsOpen = useAyahStore((s) => s.setSettingsOpen);
  const updateStatus = useUpdaterStore((s) => s.status);
  const hasUpdateBadge = updateStatus === "available" || updateStatus === "ready";
  const selectVerse = useAyahStore((s) => s.selectVerse);
  const updateSettings = useAyahStore((s) => s.updateSettings);
  const saveLastPage = useAyahStore((s) => s.saveLastPage);
  const recordPageVisit = useAyahStore((s) => s.recordPageVisit);
  const goHistoryBack = useAyahStore((s) => s.goHistoryBack);
  const goHistoryForward = useAyahStore((s) => s.goHistoryForward);
  const jumpToHistoryIndex = useAyahStore((s) => s.jumpToHistoryIndex);

  const [pageInput, setPageInput] = React.useState(String(pageNumber));
  const skipHistoryRecordRef = React.useRef(false);
  const [windowWidth, setWindowWidth] = React.useState(() => window.innerWidth);
  const [floatingVisible, setFloatingVisible] = React.useState(true);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const floatingHoveredRef = React.useRef(false);
  const floatingFocusedRef = React.useRef(false);
  const floatingIdleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointerWakeRef = React.useRef(0);

  // Responsive breakpoint: hide sidebars into overlay mode when space is too narrow for page + sidebars
  const compactThreshold = dualPage ? 1520 : 1220;
  const isCompact = windowWidth < compactThreshold;
  const prevCompactRef = React.useRef(isCompact);

  const clearFloatingTimer = React.useCallback(() => {
    if (floatingIdleTimerRef.current) {
      clearTimeout(floatingIdleTimerRef.current);
      floatingIdleTimerRef.current = null;
    }
  }, []);

  const scheduleFloatingHide = React.useCallback(() => {
    clearFloatingTimer();
    if (!autoHideFloatingControls) {
      setFloatingVisible(true);
      return;
    }
    if (floatingHoveredRef.current || floatingFocusedRef.current) return;
    floatingIdleTimerRef.current = setTimeout(() => {
      floatingIdleTimerRef.current = null;
      if (!floatingHoveredRef.current && !floatingFocusedRef.current) {
        setFloatingVisible(false);
      }
    }, 2800);
  }, [autoHideFloatingControls, clearFloatingTimer]);

  const wakeFloatingControls = React.useCallback(() => {
    setFloatingVisible(true);
    scheduleFloatingHide();
  }, [scheduleFloatingHide]);

  React.useEffect(() => {
    const hasFloating = !sidebarOpen || !tafsirOpen;
    if (!autoHideFloatingControls || !hasFloating) {
      clearFloatingTimer();
      setFloatingVisible(true);
      return;
    }

    wakeFloatingControls();

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const now = performance.now();
      if (now - lastPointerWakeRef.current < 250) return;
      lastPointerWakeRef.current = now;
      wakeFloatingControls();
    };

    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (t && t.clientY <= 96) {
        wakeFloatingControls();
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    return () => {
      clearFloatingTimer();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("touchstart", onTouchStart);
    };
  }, [autoHideFloatingControls, sidebarOpen, tafsirOpen, clearFloatingTimer, wakeFloatingControls]);

  const handleFloatingPointerEnter = () => {
    floatingHoveredRef.current = true;
    clearFloatingTimer();
    setFloatingVisible(true);
  };

  const handleFloatingPointerLeave = () => {
    floatingHoveredRef.current = false;
    scheduleFloatingHide();
  };

  const handleFloatingInputFocus = () => {
    floatingFocusedRef.current = true;
    clearFloatingTimer();
    setFloatingVisible(true);
  };

  const handleFloatingInputBlur = () => {
    floatingFocusedRef.current = false;
    scheduleFloatingHide();
  };

  React.useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  React.useEffect(() => {
    if (isCompact && !prevCompactRef.current) {
      // Entering narrow mode: temporarily hide without forgetting desktop preferences
      setSidebarOpen(false, false);
      setTafsirOpen(false, false);
    } else if (!isCompact && prevCompactRef.current) {
      // Returning to wide/maximized mode: restore remembered sidebar setup!
      restorePreferredSidebars();
    }
    prevCompactRef.current = isCompact;
  }, [isCompact, setSidebarOpen, setTafsirOpen, restorePreferredSidebars]);

  // On initial mount in a narrow window, start with sidebars hidden (preserving saved preferences)
  React.useEffect(() => {
    if (window.innerWidth < compactThreshold) {
      setSidebarOpen(false, false);
      setTafsirOpen(false, false);
    }
  }, []);

  React.useEffect(() => {
    setPageInput(String(pageNumber));
    saveLastPage(pageNumber);
    if (skipHistoryRecordRef.current) {
      skipHistoryRecordRef.current = false;
    } else {
      recordPageVisit(pageNumber);
    }
  }, [pageNumber, saveLastPage, recordPageVisit]);

  const navigateFromHistory = React.useCallback(
    (targetPage: number | null) => {
      if (targetPage == null) return;
      skipHistoryRecordRef.current = true;
      void navigate({
        to: "/page/$pageNumber",
        params: { pageNumber: String(targetPage) },
      });
    },
    [navigate]
  );

  const handleHistoryBack = React.useCallback(() => {
    navigateFromHistory(goHistoryBack());
  }, [goHistoryBack, navigateFromHistory]);

  const handleHistoryForward = React.useCallback(() => {
    navigateFromHistory(goHistoryForward());
  }, [goHistoryForward, navigateFromHistory]);

  const handleHistoryJump = React.useCallback(
    (index: number) => {
      navigateFromHistory(jumpToHistoryIndex(index));
    },
    [jumpToHistoryIndex, navigateFromHistory]
  );

  const goToPage = React.useCallback(
    (targetPage: number, verse?: Verse | null) => {
      const clamped = Math.max(1, Math.min(604, targetPage));
      void navigate({
        to: "/page/$pageNumber",
        params: { pageNumber: String(clamped) },
      });
      if (verse !== undefined) {
        selectVerse(verse);
      }
      // In compact overlay mode, dismiss sidebar after choosing a page so the page is visible
      if (window.innerWidth < (useAyahStore.getState().settings.dual_page ? 1520 : 1220)) {
        setSidebarOpen(false);
      }
    },
    [navigate, selectVerse, setSidebarOpen]
  );

  const handleToggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarOpen(next, !isCompact);
    if (isCompact && next) setTafsirOpen(false, false);
  };

  const handleToggleTafsir = () => {
    const next = !tafsirOpen;
    setTafsirOpen(next, !isCompact);
    if (isCompact && next) setSidebarOpen(false, false);
  };

  // Global keyboard shortcuts
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === "f") {
          e.preventDefault();
          setSidebarOpen(true);
          setTimeout(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          }, 20);
        } else if (k === "t") {
          e.preventDefault();
          setTafsirOpen(!useAyahStore.getState().tafsirOpen);
        } else if (k === "=" || k === "+") {
          e.preventDefault();
          const cur = useAyahStore.getState().settings.font_scale || 1.05;
          updateSettings({ font_scale: Math.min(1.6, Math.round((cur + 0.05) * 20) / 20) });
        } else if (k === "-") {
          e.preventDefault();
          const cur = useAyahStore.getState().settings.font_scale || 1.05;
          updateSettings({ font_scale: Math.max(0.85, Math.round((cur - 0.05) * 20) / 20) });
        } else if (k === "0") {
          e.preventDefault();
          updateSettings({ font_scale: 1.05 });
        }
        return;
      }

      if (e.key === "Escape") {
        const st = useAyahStore.getState();
        if (
          !st.settingsOpen &&
          !st.playbackConfigOpen &&
          !st.playUntilVerse &&
          !st.verseContextMenu
        ) {
          if (isCompact && (st.sidebarOpen || st.tafsirOpen)) {
            setSidebarOpen(false);
            setTafsirOpen(false);
          } else {
            selectVerse(null);
          }
        }
        return;
      }

      if (isTyping) return;
      if (e.altKey) {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          handleHistoryBack();
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          handleHistoryForward();
          return;
        }
      }
      const step = useAyahStore.getState().settings.dual_page ? 2 : 1;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goToPage(pageNumber + step);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goToPage(pageNumber - step);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    pageNumber,
    goToPage,
    handleHistoryBack,
    handleHistoryForward,
    setSidebarOpen,
    setTafsirOpen,
    selectVerse,
    updateSettings,
  ]);

  const firstCh = pageData?.chapters?.[0];
  const step = dualPage ? 2 : 1;
  const hideFloating = autoHideFloatingControls && !floatingVisible;

  const sidebarHeader = (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          onClick={handleToggleSidebar}
          title="إخفاء الفهرس"
          aria-label="إخفاء الفهرس"
        >
          <PanelRightClose className="h-4 w-4" />
        </Button>
        <span className="text-[1.2rem] font-extrabold leading-none text-primary">
          آية
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <PageHistoryControl
          onBack={handleHistoryBack}
          onJumpToIndex={handleHistoryJump}
        />
        <PageSwitcher
          pageInput={pageInput}
          onPageInputChange={setPageInput}
          onPrev={() => goToPage(pageNumber - step)}
          onNext={() => goToPage(pageNumber + step)}
          onSubmitPage={(p) => goToPage(p)}
        />
      </div>
    </div>
  );

  const tafsirHeaderActions = (
    <>
      <Button
        variant={dualPage ? "accent" : "ghost"}
        size="icon"
        className="h-8 w-8"
        onClick={() => updateSettings({ dual_page: !dualPage })}
        title={
          dualPage
            ? "صفحتان — التبديل إلى صفحة واحدة"
            : "صفحة واحدة — التبديل إلى صفحتين"
        }
        aria-label="التبديل بين عرض صفحة واحدة أو صفحتين"
      >
        {dualPage ? (
          <Columns2 className="h-4 w-4" />
        ) : (
          <FileText className="h-4 w-4" />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="relative h-8 w-8"
        onClick={() => setSettingsOpen(true)}
        title={hasUpdateBadge ? "الإعدادات (يتوفر تحديث جديد)" : "الإعدادات"}
        aria-label="الإعدادات"
      >
        <Settings className="h-4 w-4" />
        {hasUpdateBadge && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 h-2 w-2 rounded-full bg-primary ring-2 ring-surface"
          />
        )}
      </Button>
    </>
  );

  return (
    /* Main Full-Height 3-Pane RTL Workspace (No full-width topbar — controls split left & right) */
    <main className="relative flex min-h-0 flex-1 overflow-hidden">
      <div
        onClick={() => {
          setSidebarOpen(false, false);
          setTafsirOpen(false, false);
        }}
        className={
          isCompact && (sidebarOpen || tafsirOpen)
            ? "absolute inset-0 z-30 bg-black/45 opacity-100 transition-opacity duration-200"
            : "pointer-events-none absolute inset-0 z-30 bg-black/45 opacity-0 transition-opacity duration-200"
        }
      />

      <Sidebar
        hidden={!sidebarOpen}
        overlay={isCompact}
        onClose={() => setSidebarOpen(false, false)}
        currentPage={pageNumber}
        currentPageChapters={pageData?.info.chapter_numbers ?? []}
        onGoToPage={goToPage}
        searchInputRef={searchInputRef}
        header={sidebarHeader}
        footer={
          <AudioPlayerBar
            currentPage={pageNumber}
            currentPageFirstChapter={firstCh?.number ?? 1}
            currentPageFirstVerseId={pageData?.verses?.[0]?.verse_id ?? null}
            onGoToPage={(p) => goToPage(p)}
          />
        }
      />

      <div className="relative flex min-h-0 min-w-0 flex-1">
        {/* Top-Right Floating Pill (shown when Index Sidebar is closed) */}
        {!sidebarOpen && (
          <div
            data-testid="floating-right-controls"
            onPointerEnter={handleFloatingPointerEnter}
            onPointerLeave={handleFloatingPointerLeave}
            className={cn(
              "absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-xl border border-line bg-surface/92 p-1 shadow-md backdrop-blur-md transition-[opacity,transform] duration-200 ease-out",
              hideFloating
                ? "pointer-events-none -translate-y-2 opacity-0"
                : "translate-y-0 opacity-100"
            )}
          >
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 px-2"
              onClick={handleToggleSidebar}
              title="الفهرس"
            >
              <Menu className="h-4 w-4" />
              <span className="hidden sm:inline">الفهرس</span>
            </Button>
            <div className="h-4 w-px bg-line" aria-hidden="true" />
            <PageHistoryControl
              onBack={handleHistoryBack}
              onJumpToIndex={handleHistoryJump}
            />
            <div className="h-4 w-px bg-line" aria-hidden="true" />
            <PageSwitcher
              pageInput={pageInput}
              onPageInputChange={setPageInput}
              onPrev={() => goToPage(pageNumber - step)}
              onNext={() => goToPage(pageNumber + step)}
              onSubmitPage={(p) => goToPage(p)}
              onInputFocus={handleFloatingInputFocus}
              onInputBlur={handleFloatingInputBlur}
              showTotal={false}
            />
          </div>
        )}

        {/* Top-Left Floating Pill (shown when Tafsir Panel is closed) */}
        {!tafsirOpen && (
          <div
            data-testid="floating-left-controls"
            onPointerEnter={handleFloatingPointerEnter}
            onPointerLeave={handleFloatingPointerLeave}
            className={cn(
              "absolute top-3 left-3 z-20 flex items-center gap-1 rounded-xl border border-line bg-surface/92 p-1 shadow-md backdrop-blur-md transition-[opacity,transform] duration-200 ease-out",
              hideFloating
                ? "pointer-events-none -translate-y-2 opacity-0"
                : "translate-y-0 opacity-100"
            )}
          >
            <Button
              variant={dualPage ? "accent" : "ghost"}
              size="icon"
              className="h-7 w-7"
              onClick={() => updateSettings({ dual_page: !dualPage })}
              title={
                dualPage
                  ? "صفحتان — التبديل إلى صفحة واحدة"
                  : "صفحة واحدة — التبديل إلى صفحتين"
              }
              aria-label="التبديل بين عرض صفحة واحدة أو صفحتين"
            >
              {dualPage ? (
                <Columns2 className="h-4 w-4" />
              ) : (
                <FileText className="h-4 w-4" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 px-2"
              onClick={handleToggleTafsir}
              title="التفسير"
            >
              <BookOpen className="h-4 w-4" />
              <span className="hidden sm:inline">التفسير</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="relative h-7 w-7"
              onClick={() => setSettingsOpen(true)}
              title={hasUpdateBadge ? "الإعدادات (يتوفر تحديث جديد)" : "الإعدادات"}
              aria-label="الإعدادات"
            >
              <Settings className="h-4 w-4" />
              {hasUpdateBadge && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-primary ring-2 ring-surface"
                />
              )}
            </Button>
          </div>
        )}

        <MushafView
          pageNumber={pageNumber}
          onNextPage={() => goToPage(pageNumber + step)}
          onPrevPage={() => goToPage(pageNumber - step)}
          onBackgroundClick={wakeFloatingControls}
        />
      </div>

      <TafsirPanel
        currentPage={pageNumber}
        open={tafsirOpen}
        overlay={isCompact}
        onClose={() => setTafsirOpen(false, !isCompact)}
        headerActions={tafsirHeaderActions}
      />
    </main>
  );
}

const rootRoute = createRootRoute({
  component: RootShell,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => null,
});

const pageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/page/$pageNumber",
  component: ReaderPage,
});

const routeTree = rootRoute.addChildren([indexRoute, pageRoute]);

export const router = createRouter({
  routeTree,
  history: createMemoryHistory({ initialEntries: ["/page/1"] }),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
