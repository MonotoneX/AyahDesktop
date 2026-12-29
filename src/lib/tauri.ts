export interface Chapter {
  identifier: number;
  number: number;
  title: string;
  arabic_title: string;
  english_title: string;
  title_code_point: string;
  is_meccan: boolean;
  searchable_text: string;
  searchable_keywords: string;
  start_page: number;
  verse_count: number;
}

export interface Part {
  identifier: number;
  number: number;
  arabic_title: string;
  english_title: string;
  start_page: number;
  first_verse_id: number;
}

export interface Quarter {
  identifier: number;
  hizb_number: number;
  hizb_fraction: number;
  arabic_title: string;
  english_title: string;
  part_number: number;
  start_page: number;
  first_verse_id: number;
}

export interface PageInfo {
  number: number;
  is_right: boolean;
  part_number: number;
  quarter_id: number | null;
  chapter_numbers: number[];
}

export interface ChapterHeader {
  page_number: number;
  chapter_number: number;
  line: number;
  center_x: number;
  center_y: number;
  left_x?: number;
  top_y?: number;
  right_x?: number;
  bottom_y?: number;
}

export interface Verse {
  verse_id: number;
  human_readable_id: string;
  chapter_number: number;
  verse_number: number;
  page_number: number;
  part_number: number;
  quarter_id: number;
  section_id: number;
  text: string;
  text_without_tashkil: string;
  uthmanic_hafs_text: string;
  hafs_smart_text: string;
  searchable_text: string;
  marker_line: number | null;
  marker_x: number | null;
  marker_y: number | null;
  marker_code_point: string | null;
}

export interface VerseHighlight {
  verse_id: number;
  page_number: number;
  line: number;
  left_x: number;
  right_x: number;
  top_y?: number;
  bottom_y?: number;
}

export interface PageQuarterMarker {
  quarter_id: number;
  hizb_number: number;
  hizb_fraction: number;
  line: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface MushafPageData {
  info: PageInfo;
  chapters: Chapter[];
  chapter_headers: ChapterHeader[];
  verses: Verse[];
  highlights: VerseHighlight[];
  quarter_marker?: PageQuarterMarker | null;
}

export interface BookStatus {
  id: string;
  title: string;
  subtitle: string;
  date: string;
  category_id: string;
  category_title: string;
  available: boolean;
}

export interface Emphasis {
  style: string;
  location: number;
  length: number;
}

export interface BookEntry {
  id: number;
  kind: string;
  text: string;
  emphases?: Emphasis[];
  chapter_number: number;
  page_number: number;
  verse_number: number | null;
  verse_id: number | null;
}

export interface Reciter {
  reciter_id: string;
  is_private: boolean;
  category: string;
  ar_title: string;
  en_title: string;
  ar_subtitle: string;
  en_subtitle: string;
  ar_info: string;
  en_info: string;
  searchable_text: string;
}

export interface Track {
  track_id: string;
  reciter_id: string;
  chapter_number: number;
  version: number;
  start_time: number;
  end_time: number;
}

export interface Timing {
  verse_id: number;
  start_time: number;
}

export interface AudioStreamInfo {
  stream_url: string;
  local_path_url: string | null;
  is_downloaded: boolean;
  track: Track;
  timings: Timing[];
}

export type BookmarkColor = "blue" | "red" | "green" | "amber";

export interface Bookmark {
  color: BookmarkColor;
  name: string;
  verse_id: number;
  page_number: number;
  chapter_number: number;
  verse_number: number;
  timestamp: number;
}

export interface Favorite {
  ayah_id: number;
  timestamp: number;
}

export interface Note {
  ayah_id: number;
  note: string;
  timestamp: number;
}

export interface FavoriteWithVerse {
  favorite: Favorite;
  verse: Verse | null;
}

export interface NoteWithVerse {
  note: Note;
  verse: Verse | null;
}

export interface KhatmahPlan {
  total_days: number;
  completed_days: number;
  start_page: number;
  current_page: number;
  updated_at: number;
}

export type ThemeMode = "system" | "light" | "dark" | "darker_night";
export type MushafRenderMode = "mushaf_images" | "uthmanic_text";
export type MushafLayout = "king_abdullah" | "king_fahd_1405";

export interface MushafLayoutStatus {
  layout: MushafLayout;
  downloaded: boolean;
  size_bytes: number | null;
}

export interface MushafDownloadProgress {
  phase: "downloading" | "extracting" | "ready";
  downloaded_bytes: number;
  total_bytes: number | null;
  percent: number;
}

export interface SetLayoutPayload {
  layout: MushafLayout;
  mushaf_1405_status: MushafLayoutStatus;
  quarters: Quarter[];
  bookmarks: Bookmark[];
  favorites: FavoriteWithVerse[];
  notes: NoteWithVerse[];
}

export interface AppSettings {
  last_page: number;
  theme: ThemeMode;
  render_mode: MushafRenderMode;
  mushaf_layout: MushafLayout;
  dual_page: boolean;
  selected_book_id: string;
  selected_book_ids: string[];
  selected_reciter_id: string;
  continuous_playback: boolean;
  section_highlighting: boolean;
  font_scale: number;
  mushaf_zoom: number;
}

export interface SearchResult {
  verse_id: number;
  chapter_number: number;
  chapter_arabic_title: string;
  verse_number: number;
  page_number: number;
  text: string;
}

export interface BootstrapPayload {
  startup_error: string | null;
  chapters: Chapter[];
  parts: Part[];
  quarters: Quarter[];
  reciters: Reciter[];
  books: BookStatus[];
  mushaf_1405_status: MushafLayoutStatus;
  settings: AppSettings;
  bookmarks: Bookmark[];
  favorites: FavoriteWithVerse[];
  notes: NoteWithVerse[];
  khatmah: KhatmahPlan | null;
}

export interface ImportBackupResult {
  message: string;
  favorites: FavoriteWithVerse[];
  notes: NoteWithVerse[];
}

import { invoke } from "@tauri-apps/api/core";

export function assetBaseUrl(): string {
  return navigator.userAgent.includes("Windows")
    ? "http://ayah.localhost"
    : "ayah://localhost";
}

export function tauriInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  return invoke<T>(cmd, args);
}
