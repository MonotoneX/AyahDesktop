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
  Menu,
  Settings,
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
import { type Verse } from "@/lib/tauri";
import { useResolvedTheme } from "@/lib/theme";
import { useUpdaterStore } from "@/lib/updater";
import { toAr } from "@/lib/utils";
import { bootstrapAtom, pageAtomFamily } from "@/state/atoms";
import { useAyahStore } from "@/store/useAyahStore";

function RootShell() {
  const bootResult = useAtomValue(bootstrapAtom);
  const initialized = useAyahStore((s) => s.initialized);
  const startupError = useAyahStore((s) => s.startupError);
  const settings = useAyahStore((s) => s.settings);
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

  const resolvedTheme = useResolvedTheme(settings.theme);

  // Apply CSS theme (including live "system" preference), font scale, and Mushaf zoom
  React.useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.setProperty(
      "--font-scale",
      String(settings.font_scale || 1.05)
    );
    document.documentElement.style.setProperty(
      "--mushaf-zoom",
      String(settings.mushaf_zoom || 1.0)
    );
  }, [resolvedTheme, settings.font_scale, settings.mushaf_zoom]);

  if (AsyncResult.isWaiting(bootResult) && !initialized) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--bg)] text-[1.05rem] text-[var(--text-muted)]">
        جاري تحميل المصحف الشريف...
      </div>
    );
  }

  if (startupError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--bg)] p-6">
        <div className="max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-[var(--text)] shadow-lg">
          {startupError}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {renderedToast && (
        <div
          role="status"
          className={
            toast
              ? "pointer-events-none fixed top-16 left-1/2 z-50 -translate-x-1/2 translate-y-0 rounded-full bg-[var(--accent)] px-5 py-2 text-[0.86rem] font-bold text-[var(--accent-text)] opacity-100 shadow-xl transition-all duration-250 ease-out"
              : "pointer-events-none fixed top-16 left-1/2 z-50 -translate-x-1/2 -translate-y-2 rounded-full bg-[var(--accent)] px-5 py-2 text-[0.86rem] font-bold text-[var(--accent-text)] opacity-0 shadow-xl transition-all duration-250 ease-out"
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

function ReaderPage() {
  const { pageNumber: rawPage } = useParams({ from: "/page/$pageNumber" });
  const pageNumber = Math.max(1, Math.min(604, parseInt(rawPage, 10) || 1));
  const navigate = useNavigate();

  const pageResult = useAtomValue(pageAtomFamily(pageNumber));
  const pageData = AsyncResult.isSuccess(pageResult) ? pageResult.value : null;

  const sidebarOpen = useAyahStore((s) => s.sidebarOpen);
  const tafsirOpen = useAyahStore((s) => s.tafsirOpen);
  const settings = useAyahStore((s) => s.settings);
  const setSidebarOpen = useAyahStore((s) => s.setSidebarOpen);
  const setTafsirOpen = useAyahStore((s) => s.setTafsirOpen);
  const restorePreferredSidebars = useAyahStore((s) => s.restorePreferredSidebars);
  const setSettingsOpen = useAyahStore((s) => s.setSettingsOpen);
  const updateStatus = useUpdaterStore((s) => s.status);
  const hasUpdateBadge = updateStatus === "available" || updateStatus === "ready";
  const selectVerse = useAyahStore((s) => s.selectVerse);
  const updateSettings = useAyahStore((s) => s.updateSettings);

  const [pageInput, setPageInput] = React.useState(String(pageNumber));
  const [windowWidth, setWindowWidth] = React.useState(() => window.innerWidth);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  // Responsive breakpoint: hide sidebars into overlay mode when space is too narrow for page + sidebars
  const compactThreshold = settings.dual_page ? 1520 : 1220;
  const isCompact = windowWidth < compactThreshold;
  const prevCompactRef = React.useRef(isCompact);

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
    if (settings.last_page !== pageNumber) {
      updateSettings({ last_page: pageNumber });
    }
  }, [pageNumber]);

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
  }, [pageNumber, goToPage, setSidebarOpen, setTafsirOpen, selectVerse, updateSettings]);

  const firstCh = pageData?.chapters?.[0];
  const headerSura = firstCh ? `سورة ${firstCh.arabic_title}` : "المصحف الشريف";
  const headerSub = pageData
    ? `الجزء ${toAr(pageData.info.part_number)} • صفحة ${toAr(pageNumber)}`
    : `صفحة ${toAr(pageNumber)}`;

  const step = settings.dual_page ? 2 : 1;

  return (
    <>
      {/* Clean Minimal Topbar (responsive for desktop & touch tablets) */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 sm:gap-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Button
            variant={sidebarOpen ? "accent" : "default"}
            size="sm"
            onClick={handleToggleSidebar}
            title="الفهرس"
          >
            <Menu className="h-4 w-4" />
            <span className="hidden sm:inline">الفهرس</span>
          </Button>
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <span className="text-[1.3rem] font-extrabold leading-none text-[var(--accent)] sm:text-[1.4rem]">
              آية
            </span>
            <div className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-[0.88rem] font-bold sm:text-[0.94rem]">
                {headerSura}
              </span>
              <span className="truncate text-[0.72rem] text-[var(--text-muted)] sm:text-[0.76rem]">
                {headerSub}
              </span>
            </div>
          </div>
        </div>

        {/* Center RTL Page Switcher */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Button
            size="sm"
            onClick={() => goToPage(pageNumber - step)}
            title="الصفحة السابقة (سهم يمين أو سحب لليسار)"
          >
            <ChevronRight className="h-4 w-4" />
            <span className="hidden md:inline">السابقة</span>
          </Button>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput.trim(), 10);
              if (!Number.isNaN(parsed)) goToPage(parsed);
            }}
          >
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              className="h-8 w-12 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] text-center text-[0.9rem] font-bold focus:border-[var(--accent)] focus:outline-none sm:w-14"
            />
            <span className="hidden text-[0.82rem] text-[var(--text-muted)] sm:inline">
              من 604
            </span>
          </form>
          <Button
            size="sm"
            onClick={() => goToPage(pageNumber + step)}
            title="الصفحة التالية (سهم يسار أو سحب لليمين)"
          >
            <span className="hidden md:inline">التالية</span>
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </div>

        {/* Left Controls: Single/Double Page Toggle, Tafsir & Settings */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Button
            variant={settings.dual_page ? "accent" : "default"}
            size="sm"
            onClick={() => updateSettings({ dual_page: !settings.dual_page })}
            title="التبديل بين عرض صفحة واحدة أو صفحتين"
          >
            {settings.dual_page ? (
              <Columns2 className="h-4 w-4" />
            ) : (
              <FileText className="h-4 w-4" />
            )}
            <span className="hidden md:inline">
              {settings.dual_page ? "صفحتان" : "صفحة"}
            </span>
          </Button>
          <Button
            variant={tafsirOpen ? "accent" : "default"}
            size="sm"
            onClick={handleToggleTafsir}
            title="التفسير"
          >
            <BookOpen className="h-4 w-4" />
            <span className="hidden sm:inline">التفسير</span>
          </Button>
          <Button
            size="sm"
            onClick={() => setSettingsOpen(true)}
            title={hasUpdateBadge ? "الإعدادات (يتوفر تحديث جديد)" : "الإعدادات"}
            className="relative"
          >
            <Settings className="h-4 w-4" />
            <span className="hidden md:inline">الإعدادات</span>
            {hasUpdateBadge && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[var(--accent)] ring-2 ring-[var(--surface)]"
              />
            )}
          </Button>
        </div>
      </header>

      {/* Main 3-Pane RTL Workspace (Animated transitions + compact overlays) */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          onClick={() => {
            setSidebarOpen(false, false);
            setTafsirOpen(false, false);
          }}
          className={
            isCompact && (sidebarOpen || tafsirOpen)
              ? "absolute inset-0 z-30 bg-black/45 backdrop-blur-[1px] opacity-100 transition-opacity duration-200"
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
          footer={
            <AudioPlayerBar
              currentPage={pageNumber}
              currentPageFirstChapter={firstCh?.number ?? 1}
              currentPageFirstVerseId={pageData?.verses?.[0]?.verse_id ?? null}
              onGoToPage={(p) => goToPage(p)}
            />
          }
        />

        <MushafView
          pageNumber={pageNumber}
          onNextPage={() => goToPage(pageNumber + step)}
          onPrevPage={() => goToPage(pageNumber - step)}
        />

        <TafsirPanel
          currentPage={pageNumber}
          open={tafsirOpen}
          overlay={isCompact}
          onClose={() => setTafsirOpen(false, !isCompact)}
        />
      </main>
    </>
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
