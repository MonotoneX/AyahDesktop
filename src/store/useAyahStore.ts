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
  type NoteWithVerse,
  type Part,
  type Quarter,
  type Reciter,
  type Timing,
  type Verse,
  tauriInvoke,
} from "@/lib/tauri";

export type SidebarTab =
  | "suras"
  | "parts"
  | "bookmarks"
  | "favorites"
  | "notes"
  | "khatmah";

export interface AudioPlayRequest {
  chapterNumber: number;
  targetVerseId: number | null;
  nonce: number;
}

interface AyahStoreState {
  initialized: boolean;
  startupError: string | null;
  chapters: Chapter[];
  parts: Part[];
  quarters: Quarter[];
  reciters: Reciter[];
  books: BookStatus[];
  settings: AppSettings;
  bookmarks: Bookmark[];
  favorites: FavoriteWithVerse[];
  notes: NoteWithVerse[];
  khatmah: KhatmahPlan | null;

  sidebarOpen: boolean;
  tafsirOpen: boolean;
  preferredSidebarOpen: boolean;
  preferredTafsirOpen: boolean;
  settingsOpen: boolean;
  activeTab: SidebarTab;
  selectedVerse: Verse | null;
  toast: string | null;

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
  setBooks: (books: BookStatus[]) => void;
  setBookmarks: (bookmarks: Bookmark[]) => void;
  setFavorites: (favorites: FavoriteWithVerse[]) => void;
  setNotes: (notes: NoteWithVerse[]) => void;
  setKhatmah: (khatmah: KhatmahPlan | null) => void;

  setSidebarOpen: (open: boolean, remember?: boolean) => void;
  setTafsirOpen: (open: boolean, remember?: boolean) => void;
  restorePreferredSidebars: () => void;
  setSettingsOpen: (open: boolean) => void;
  setActiveTab: (tab: SidebarTab) => void;
  selectVerse: (verse: Verse | null) => void;
  showToast: (msg: string) => void;

  requestPlayChapter: (chapterNumber: number, targetVerseId?: number | null) => void;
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

export const useAyahStore = create<AyahStoreState>((set, get) => ({
  initialized: false,
  startupError: null,
  chapters: [],
  parts: [],
  quarters: [],
  reciters: [],
  books: [],
  settings: DEFAULT_SETTINGS,
  bookmarks: [],
  favorites: [],
  notes: [],
  khatmah: null,

  sidebarOpen: initSidebarPref,
  tafsirOpen: initTafsirPref,
  preferredSidebarOpen: initSidebarPref,
  preferredTafsirOpen: initTafsirPref,
  settingsOpen: false,
  activeTab: "suras",
  selectedVerse: null,
  toast: null,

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
      void tauriInvoke("save_settings", { settings: next }).catch(console.error);
    }, 250);
  },

  setBooks: (books) => set({ books }),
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
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setActiveTab: (activeTab) => set({ activeTab }),

  selectVerse: (verse) =>
    set((s) => ({
      selectedVerse: verse,
      tafsirOpen: verse ? true : s.tafsirOpen,
    })),

  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = setTimeout(() => set({ toast: null }), 2800);
  },

  requestPlayChapter: (chapterNumber, targetVerseId = null) =>
    set({
      playRequest: {
        chapterNumber,
        targetVerseId,
        nonce: Date.now() + Math.random(),
      },
    }),

  setAudioState: (patch) => set((s) => ({ ...s, ...patch })),

  applyDownloadedAudio: (info) =>
    set({
      isLocalAudio: info.is_downloaded,
      activeTimings: info.timings,
    }),
}));
