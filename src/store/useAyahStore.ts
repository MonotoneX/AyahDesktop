import { create } from "zustand";
import {
  type AppSettings,
  type AudioStreamInfo,
  type Bookmark,
  type BookStatus,
  type BootstrapPayload,
  type Chapter,
  type FavoriteWithVerse,
  type KhatmahPlan,
  type MushafDownloadProgress,
  type MushafLayoutStatus,
  type NoteWithVerse,
  type Part,
  type Quarter,
  type Reciter,
  type SetLayoutPayload,
  type Timing,
  type Verse,
  tauriInvoke,
} from "@/lib/tauri";
import { clearPageCache } from "@/lib/pageCache";

export type SidebarTab =
  | "suras"
  | "parts"
  | "bookmarks"
  | "favorites"
  | "notes"
  | "khatmah";

export interface VerseRef {
  verse_id: number;
  chapter_number: number;
  verse_number: number;
  page_number: number;
}

export interface PlaybackConfig {
  /** Start of recitation range (`بداية النطاق`). */
  startVerse: VerseRef | null;
  /** End of recitation range (`نهاية النطاق`). `null` means continuous (`تلاوة مستمرة`). */
  endVerse: VerseRef | null;
  /** Per-verse repeat count (`تكرار الآية`): 1 = once, 2..N = N times, 0 = infinite (∞). */
  verseRepeat: number;
  /** Per-range repeat count (`تكرار النطاق`): 1 = once, 2..N = N times, 0 = infinite (∞). */
  rangeRepeat: number;
}

export interface AudioPlayRequest {
  chapterNumber: number;
  targetVerseId: number | null;
  nonce: number;
}

export interface VerseContextMenuState {
  verse: Verse;
  x: number;
  y: number;
}

interface AyahStoreState {
  initialized: boolean;
  startupError: string | null;
  chapters: Chapter[];
  parts: Part[];
  quarters: Quarter[];
  reciters: Reciter[];
  books: BookStatus[];
  mushaf1405Status: MushafLayoutStatus;
  isDownloadingMushaf: boolean;
  mushafDownloadProgress: MushafDownloadProgress | null;
  settings: AppSettings;
  bookmarks: Bookmark[];
  favorites: FavoriteWithVerse[];
  notes: NoteWithVerse[];
  khatmah: KhatmahPlan | null;

  sidebarOpen: boolean;
  tafsirOpen: boolean;
  preferredSidebarOpen: boolean;
  preferredTafsirOpen: boolean;
  autoHideFloatingControls: boolean;
  coloredChapterHeaders: boolean;
  settingsOpen: boolean;
  playbackConfigOpen: boolean;
  playUntilVerse: Verse | null;
  playbackConfig: PlaybackConfig;
  activeTab: SidebarTab;
  selectedVerse: Verse | null;
  verseContextMenu: VerseContextMenuState | null;
  toast: string | null;
  pageHistory: number[];
  pageHistoryIndex: number;

  // Audio state
  playingChapter: number | null;
  playingVerseId: number | null;
  activeTimings: Timing[];
  isPlaying: boolean;
  isLocalAudio: boolean;
  isDownloadingAudio: boolean;
  playRequest: AudioPlayRequest | null;

  hydrate: (payload: BootstrapPayload) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  saveLastPage: (page: number) => void;
  setBooks: (books: BookStatus[]) => void;
  setMushaf1405Status: (status: MushafLayoutStatus) => void;
  setIsDownloadingMushaf: (downloading: boolean) => void;
  setMushafDownloadProgress: (progress: MushafDownloadProgress | null) => void;
  applyLayoutSwitch: (payload: SetLayoutPayload) => void;
  setBookmarks: (bookmarks: Bookmark[]) => void;
  setFavorites: (favorites: FavoriteWithVerse[]) => void;
  setNotes: (notes: NoteWithVerse[]) => void;
  setKhatmah: (khatmah: KhatmahPlan | null) => void;

  setSidebarOpen: (open: boolean, remember?: boolean) => void;
  setTafsirOpen: (open: boolean, remember?: boolean) => void;
  restorePreferredSidebars: () => void;
  setAutoHideFloatingControls: (enabled: boolean) => void;
  setColoredChapterHeaders: (enabled: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setPlaybackConfigOpen: (open: boolean) => void;
  setPlayUntilVerse: (verse: Verse | null) => void;
  setPlaybackConfig: (patch: Partial<PlaybackConfig>) => void;
  resetPlaybackConfig: () => void;
  setActiveTab: (tab: SidebarTab) => void;
  selectVerse: (verse: Verse | null) => void;
  openVerseContextMenu: (verse: Verse, x: number, y: number) => void;
  closeVerseContextMenu: () => void;
  showToast: (msg: string) => void;
  recordPageVisit: (page: number) => void;
  goHistoryBack: () => number | null;
  goHistoryForward: () => number | null;
  jumpToHistoryIndex: (index: number) => number | null;

  requestPlayChapter: (chapterNumber: number, targetVerseId?: number | null) => void;
  requestPlayRange: (
    startVerse: VerseRef,
    endVerse: VerseRef | null,
    repeatPatch?: Partial<Pick<PlaybackConfig, "verseRepeat" | "rangeRepeat">>
  ) => void;
  setAudioState: (patch: {
    playingChapter?: number | null;
    playingVerseId?: number | null;
    activeTimings?: Timing[];
    isPlaying?: boolean;
    isLocalAudio?: boolean;
    isDownloadingAudio?: boolean;
  }) => void;
  applyDownloadedAudio: (info: AudioStreamInfo) => void;
}

const DEFAULT_SETTINGS: AppSettings = {
  last_page: 1,
  theme: "light",
  render_mode: "mushaf_images",
  mushaf_layout: "king_abdullah",
  dual_page: false,
  selected_book_id: "ar-mokhtasar",
  selected_book_ids: ["ar-mokhtasar"],
  selected_reciter_id: "husary",
  continuous_playback: true,
  section_highlighting: false,
  font_scale: 1.05,
  mushaf_zoom: 1.0,
};

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let saveSettingsTimer: ReturnType<typeof setTimeout> | null = null;
let saveLastPageTimer: ReturnType<typeof setTimeout> | null = null;

function persistThemeToStorage(theme: string) {
  try {
    localStorage.setItem("ayah_theme", theme);
  } catch {
    // ignore storage errors
  }
}

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    if (v === "true") return true;
    if (v === "false") return false;
  } catch {
    // ignore
  }
  return fallback;
}

function writeBoolPref(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // ignore
  }
}

const initSidebarPref = readBoolPref("ayah_pref_sidebar", true);
const initTafsirPref = readBoolPref("ayah_pref_tafsir", true);
const initAutoHideFloatingPref = readBoolPref("ayah_pref_autohide_controls", true);
const initColoredChapterHeadersPref = readBoolPref(
  "ayah_pref_colored_chapter_headers",
  true
);

export const useAyahStore = create<AyahStoreState>((set, get) => ({
  initialized: false,
  startupError: null,
  chapters: [],
  parts: [],
  quarters: [],
  reciters: [],
  books: [],
  mushaf1405Status: {
    layout: "king_fahd_1405",
    downloaded: false,
    size_bytes: null,
  },
  isDownloadingMushaf: false,
  mushafDownloadProgress: null,
  settings: DEFAULT_SETTINGS,
  bookmarks: [],
  favorites: [],
  notes: [],
  khatmah: null,

  sidebarOpen: initSidebarPref,
  tafsirOpen: initTafsirPref,
  preferredSidebarOpen: initSidebarPref,
  preferredTafsirOpen: initTafsirPref,
  autoHideFloatingControls: initAutoHideFloatingPref,
  coloredChapterHeaders: initColoredChapterHeadersPref,
  settingsOpen: false,
  playbackConfigOpen: false,
  playUntilVerse: null,
  playbackConfig: {
    startVerse: null,
    endVerse: null,
    verseRepeat: 1,
    rangeRepeat: 1,
  },
  activeTab: "suras",
  selectedVerse: null,
  verseContextMenu: null,
  toast: null,
  pageHistory: [],
  pageHistoryIndex: -1,

  playingChapter: null,
  playingVerseId: null,
  activeTimings: [],
  isPlaying: false,
  isLocalAudio: false,
  isDownloadingAudio: false,
  playRequest: null,

  hydrate: (payload) => {
    const rawIds = payload.settings?.selected_book_ids;
    const bookIds =
      Array.isArray(rawIds) && rawIds.length > 0
        ? rawIds
        : [payload.settings?.selected_book_id || "ar-mokhtasar"];
    const mergedSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...payload.settings,
      selected_book_ids: bookIds,
      font_scale: payload.settings?.font_scale || 1.05,
      mushaf_zoom: payload.settings?.mushaf_zoom || 1.0,
    };
    persistThemeToStorage(mergedSettings.theme);
    set({
      initialized: true,
      startupError: payload.startup_error,
      chapters: payload.chapters,
      parts: payload.parts,
      quarters: payload.quarters,
      reciters: payload.reciters,
      books: payload.books,
      mushaf1405Status: payload.mushaf_1405_status ?? {
        layout: "king_fahd_1405",
        downloaded: false,
        size_bytes: null,
      },
      settings: mergedSettings,
      bookmarks: payload.bookmarks,
      favorites: payload.favorites,
      notes: payload.notes,
      khatmah: payload.khatmah,
    });
  },

  updateSettings: (patch) => {
    const next = { ...get().settings, ...patch };
    if (patch.theme) {
      persistThemeToStorage(patch.theme);
    }
    set({ settings: next });
    if (saveSettingsTimer) clearTimeout(saveSettingsTimer);
    saveSettingsTimer = setTimeout(() => {
      void tauriInvoke("save_settings", { settings: get().settings }).catch(console.error);
    }, 250);
  },

  saveLastPage: (page) => {
    if (saveLastPageTimer) clearTimeout(saveLastPageTimer);
    saveLastPageTimer = setTimeout(() => {
      const cur = get().settings;
      if (cur.last_page === page) return;
      const next = { ...cur, last_page: page };
      set({ settings: next });
      void tauriInvoke("save_settings", { settings: next }).catch(console.error);
    }, 450);
  },

  setBooks: (books) => set({ books }),
  setMushaf1405Status: (mushaf1405Status) => set({ mushaf1405Status }),
  setIsDownloadingMushaf: (isDownloadingMushaf) => set({ isDownloadingMushaf }),
  setMushafDownloadProgress: (mushafDownloadProgress) =>
    set({ mushafDownloadProgress }),
  applyLayoutSwitch: (payload) => {
    clearPageCache();
    set((s) => ({
      settings: { ...s.settings, mushaf_layout: payload.layout },
      mushaf1405Status: payload.mushaf_1405_status,
      quarters: payload.quarters,
      bookmarks: payload.bookmarks,
      favorites: payload.favorites,
      notes: payload.notes,
      selectedVerse: null,
      verseContextMenu: null,
    }));
  },
  setBookmarks: (bookmarks) => set({ bookmarks }),
  setFavorites: (favorites) => set({ favorites }),
  setNotes: (notes) => set({ notes }),
  setKhatmah: (khatmah) => set({ khatmah }),

  setSidebarOpen: (sidebarOpen, remember = false) =>
    set((s) => {
      if (remember) writeBoolPref("ayah_pref_sidebar", sidebarOpen);
      return {
        sidebarOpen,
        preferredSidebarOpen: remember ? sidebarOpen : s.preferredSidebarOpen,
      };
    }),
  setTafsirOpen: (tafsirOpen, remember = false) =>
    set((s) => {
      if (remember) writeBoolPref("ayah_pref_tafsir", tafsirOpen);
      return {
        tafsirOpen,
        preferredTafsirOpen: remember ? tafsirOpen : s.preferredTafsirOpen,
      };
    }),
  restorePreferredSidebars: () =>
    set((s) => ({
      sidebarOpen: s.preferredSidebarOpen,
      tafsirOpen: s.preferredTafsirOpen,
    })),
  setAutoHideFloatingControls: (autoHideFloatingControls) => {
    writeBoolPref("ayah_pref_autohide_controls", autoHideFloatingControls);
    set({ autoHideFloatingControls });
  },
  setColoredChapterHeaders: (coloredChapterHeaders) => {
    writeBoolPref("ayah_pref_colored_chapter_headers", coloredChapterHeaders);
    set({ coloredChapterHeaders });
  },
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setPlaybackConfigOpen: (playbackConfigOpen) => set({ playbackConfigOpen }),
  setPlayUntilVerse: (playUntilVerse) => set({ playUntilVerse }),
  setPlaybackConfig: (patch) =>
    set((s) => ({
      playbackConfig: { ...s.playbackConfig, ...patch },
    })),
  resetPlaybackConfig: () =>
    set({
      playbackConfig: {
        startVerse: null,
        endVerse: null,
        verseRepeat: 1,
        rangeRepeat: 1,
      },
    }),
  setActiveTab: (activeTab) => set({ activeTab }),

  selectVerse: (verse) =>
    set((s) => ({
      selectedVerse: verse,
      verseContextMenu: verse ? s.verseContextMenu : null,
    })),

  openVerseContextMenu: (verse, x, y) =>
    set({
      selectedVerse: verse,
      verseContextMenu: { verse, x, y },
    }),

  closeVerseContextMenu: () => set({ verseContextMenu: null }),

  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = setTimeout(() => set({ toast: null }), 2800);
  },

  recordPageVisit: (page) =>
    set((s) => {
      if (s.pageHistory[s.pageHistoryIndex] === page) return s;
      const base =
        s.pageHistoryIndex >= 0
          ? s.pageHistory.slice(0, s.pageHistoryIndex + 1)
          : [];
      const next = [...base, page].slice(-10);
      return {
        pageHistory: next,
        pageHistoryIndex: next.length - 1,
      };
    }),

  goHistoryBack: () => {
    const s = get();
    if (s.pageHistoryIndex <= 0) return null;
    const nextIdx = s.pageHistoryIndex - 1;
    set({ pageHistoryIndex: nextIdx });
    return s.pageHistory[nextIdx] ?? null;
  },

  goHistoryForward: () => {
    const s = get();
    if (s.pageHistoryIndex < 0 || s.pageHistoryIndex >= s.pageHistory.length - 1) {
      return null;
    }
    const nextIdx = s.pageHistoryIndex + 1;
    set({ pageHistoryIndex: nextIdx });
    return s.pageHistory[nextIdx] ?? null;
  },

  jumpToHistoryIndex: (index) => {
    const s = get();
    if (index < 0 || index >= s.pageHistory.length) return null;
    set({ pageHistoryIndex: index });
    return s.pageHistory[index] ?? null;
  },

  requestPlayChapter: (chapterNumber, targetVerseId = null) =>
    set({
      playRequest: {
        chapterNumber,
        targetVerseId,
        nonce: Date.now() + Math.random(),
      },
    }),

  requestPlayRange: (startVerse, endVerse, repeatPatch) =>
    set((s) => ({
      playbackConfig: {
        ...s.playbackConfig,
        ...repeatPatch,
        startVerse,
        endVerse,
      },
      playRequest: {
        chapterNumber: startVerse.chapter_number,
        targetVerseId: startVerse.verse_id,
        nonce: Date.now() + Math.random(),
      },
    })),

  setAudioState: (patch) => set((s) => ({ ...s, ...patch })),

  applyDownloadedAudio: (info) =>
    set({
      isLocalAudio: info.is_downloaded,
      activeTimings: info.timings,
    }),
}));
