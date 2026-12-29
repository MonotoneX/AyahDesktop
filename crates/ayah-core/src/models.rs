use serde::{Deserialize, Serialize};

/// A Surah (Chapter) of the Quran (1..=114).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Chapter {
    pub identifier: i64,
    pub number: i32,
    pub title: String,
    pub arabic_title: String,
    pub english_title: String,
    pub title_code_point: String,
    pub is_meccan: bool,
    pub searchable_text: String,
    pub searchable_keywords: String,
    pub start_page: i32,
    pub verse_count: i32,
}

/// A Juz (Part) of the Quran (1..=30).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Part {
    pub identifier: i64,
    pub number: i32,
    pub arabic_title: String,
    pub english_title: String,
    pub start_page: i32,
    pub first_verse_id: i32,
}

/// A Hizb Quarter (1..=240).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Quarter {
    pub identifier: i64,
    pub hizb_number: i32,
    pub hizb_fraction: i32,
    pub arabic_title: String,
    pub english_title: String,
    pub part_number: i32,
    pub start_page: i32,
    pub first_verse_id: i32,
}

/// Metadata for a single Mushaf page (1..=604).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PageInfo {
    pub number: i32,
    pub is_right: bool,
    pub part_number: i32,
    pub quarter_id: Option<i64>,
    pub chapter_numbers: Vec<i32>,
}

/// Ornamental Surah header placement on a Mushaf page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChapterHeader {
    pub page_number: i32,
    pub chapter_number: i32,
    pub line: i32,
    pub center_x: f32,
    pub center_y: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_x: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top_y: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right_x: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom_y: Option<f32>,
}

/// A single Ayah (Verse) of the Quran.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Verse {
    pub verse_id: i32,
    pub human_readable_id: String,
    pub chapter_number: i32,
    pub verse_number: i32,
    pub page_number: i32,
    pub part_number: i32,
    pub quarter_id: i64,
    pub section_id: i64,
    pub text: String,
    pub text_without_tashkil: String,
    pub uthmanic_hafs_text: String,
    pub hafs_smart_text: String,
    pub searchable_text: String,
    pub marker_line: Option<i32>,
    pub marker_x: Option<f32>,
    pub marker_y: Option<f32>,
    pub marker_code_point: Option<String>,
}

/// Bounding rectangle on a specific Mushaf line (0..14) in normalized [0..1] coordinates.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VerseHighlight {
    pub verse_id: i32,
    pub page_number: i32,
    pub line: i32,
    pub left_x: f32,
    pub right_x: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top_y: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom_y: Option<f32>,
}

/// Exact normalized bounding box for a quarter star (`۞`) on a Mushaf page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PageQuarterMarker {
    pub quarter_id: i64,
    pub hizb_number: i32,
    pub hizb_fraction: i32,
    pub line: i32,
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

/// Complete renderable data for a single Mushaf page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MushafPageData {
    pub info: PageInfo,
    pub chapters: Vec<Chapter>,
    pub chapter_headers: Vec<ChapterHeader>,
    pub verses: Vec<Verse>,
    pub highlights: Vec<VerseHighlight>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quarter_marker: Option<PageQuarterMarker>,
}

/// Category in `assets/books/books.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BookCategory {
    pub id: String,
    pub title: String,
    pub books: Vec<BookType>,
}

/// A Tafsir or translation book entry from `assets/books/books.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BookType {
    pub id: String,
    pub date: String,
    pub title: String,
    pub subtitle: String,
    #[serde(default)]
    pub is_concise: bool,
    #[serde(default)]
    pub footnote_pattern: Option<String>,
    #[serde(default)]
    pub src: Option<String>,
}

/// Inline text highlight/emphasis inside a `BookEntry`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Emphasis {
    pub style: String,
    pub location: usize,
    pub length: usize,
}

/// A single row from a Tafsir / Translation SQLite database (`bookEntry`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BookEntry {
    pub id: i64,
    pub kind: String,
    pub text: String,
    pub emphases: Vec<Emphasis>,
    pub chapter_number: i32,
    pub page_number: i32,
    pub verse_number: Option<i32>,
    pub verse_id: Option<i32>,
}

/// A Quran reciter from `audio.db`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Reciter {
    pub reciter_id: String,
    pub is_private: bool,
    pub category: String,
    pub ar_title: String,
    pub en_title: String,
    pub ar_subtitle: String,
    pub en_subtitle: String,
    pub ar_info: String,
    pub en_info: String,
    pub searchable_text: String,
}

/// A reciter's audio track for a single Surah.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Track {
    pub track_id: String,
    pub reciter_id: String,
    pub chapter_number: i32,
    pub version: i32,
    pub start_time: f64,
    pub end_time: f64,
}

/// Verse start timestamp inside a Surah audio track.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Timing {
    pub verse_id: i32,
    pub start_time: f64,
}

/// Bookmark color slot (mirrors Ayah Android's colored bookmarks).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum BookmarkColor {
    Blue,
    Red,
    Green,
    Amber,
}

impl BookmarkColor {
    pub const ALL: [BookmarkColor; 4] = [
        BookmarkColor::Blue,
        BookmarkColor::Red,
        BookmarkColor::Green,
        BookmarkColor::Amber,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            BookmarkColor::Blue => "blue",
            BookmarkColor::Red => "red",
            BookmarkColor::Green => "green",
            BookmarkColor::Amber => "amber",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s.to_lowercase().as_str() {
            "red" => BookmarkColor::Red,
            "green" => BookmarkColor::Green,
            "amber" | "yellow" => BookmarkColor::Amber,
            _ => BookmarkColor::Blue,
        }
    }

    pub fn arabic_name(&self) -> &'static str {
        match self {
            BookmarkColor::Blue => "الفاصل الأزرق",
            BookmarkColor::Red => "الفاصل الأحمر",
            BookmarkColor::Green => "الفاصل الأخضر",
            BookmarkColor::Amber => "الفاصل الذهبي",
        }
    }
}

/// User bookmark saved to a specific verse & page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Bookmark {
    pub color: BookmarkColor,
    pub name: String,
    pub verse_id: i32,
    pub page_number: i32,
    pub chapter_number: i32,
    pub verse_number: i32,
    pub timestamp: i64,
}

/// Starred / favorite verse (matches Room `favorites` table).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Favorite {
    pub ayah_id: i32,
    pub timestamp: i64,
}

/// Personal study note attached to a verse (matches Room `notes` table).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Note {
    pub ayah_id: i32,
    pub note: String,
    pub timestamp: i64,
}

/// Ayah `.ayah` JSON backup format (compatible with `com.ayah.dao.backup.BackupData`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupData {
    #[serde(default)]
    pub favorites: Vec<BackupFavorite>,
    #[serde(default)]
    pub notes: Vec<BackupNote>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupFavorite {
    pub ayah_id: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupNote {
    pub ayah_id: i32,
    pub note: String,
}

/// Khatmah (daily Quran completion plan) configuration and progress.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KhatmahPlan {
    pub total_days: i32,
    pub completed_days: i32,
    pub start_page: i32,
    pub current_page: i32,
    pub updated_at: i64,
}

impl KhatmahPlan {
    pub fn new(total_days: i32) -> Self {
        Self {
            total_days: total_days.clamp(3, 120),
            completed_days: 0,
            start_page: 1,
            current_page: 1,
            updated_at: chrono::Utc::now().timestamp(),
        }
    }

    pub fn pages_per_day(&self) -> f32 {
        604.0 / (self.total_days.max(1) as f32)
    }

    /// Returns the inclusive (start_page, end_page) range for the next incomplete day.
    pub fn next_wird_range(&self) -> (i32, i32) {
        let day = (self.completed_days + 1).min(self.total_days);
        let start = (((day - 1) as f32) * self.pages_per_day()).floor() as i32 + 1;
        let end = if day >= self.total_days {
            604
        } else {
            ((day as f32) * self.pages_per_day()).floor() as i32
        };
        (start.clamp(1, 604), end.clamp(1, 604))
    }

    pub fn progress_ratio(&self) -> f32 {
        (self.completed_days as f32 / self.total_days.max(1) as f32).clamp(0.0, 1.0)
    }
}

/// App visual theme (mirrors Ayah's System / Light / Dark / Darker Night modes).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    System,
    #[default]
    Light,
    Dark,
    DarkerNight,
}

impl ThemeMode {
    pub fn arabic_label(&self) -> &'static str {
        match self {
            ThemeMode::System => "النظام",
            ThemeMode::Light => "نهاري (ورقي)",
            ThemeMode::Dark => "ليلي",
            ThemeMode::DarkerNight => "ليلي داكن",
        }
    }

    pub fn next(&self) -> Self {
        match self {
            ThemeMode::System => ThemeMode::Light,
            ThemeMode::Light => ThemeMode::Dark,
            ThemeMode::Dark => ThemeMode::DarkerNight,
            ThemeMode::DarkerNight => ThemeMode::System,
        }
    }
}

/// Mushaf display mode: authentic page line PNGs vs Uthmanic text reflow.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum MushafRenderMode {
    #[default]
    MushafImages,
    UthmanicText,
}

impl MushafRenderMode {
    pub fn arabic_label(&self) -> &'static str {
        match self {
            MushafRenderMode::MushafImages => "صفحات المصحف",
            MushafRenderMode::UthmanicText => "النص العثماني",
        }
    }
}

fn default_font_scale() -> f32 {
    1.0
}

fn default_mushaf_zoom() -> f32 {
    1.0
}

fn default_selected_book_ids() -> Vec<String> {
    vec!["ar-mokhtasar".to_string()]
}

/// Mushaf print edition / page layout.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub enum MushafLayout {
    /// Ayah's bundled Madani Mushaf (2nd Edition / 1421H–1441H, commonly called King Abdullah edition).
    #[default]
    #[serde(rename = "king_abdullah")]
    KingAbdullah,
    /// Classic Madani Mushaf 1405H (1st Edition, King Fahd Complex — on-demand download).
    #[serde(rename = "king_fahd_1405")]
    KingFahd1405,
}

impl MushafLayout {
    pub fn as_str(&self) -> &'static str {
        match self {
            MushafLayout::KingAbdullah => "king_abdullah",
            MushafLayout::KingFahd1405 => "king_fahd_1405",
        }
    }

    pub fn arabic_label(&self) -> &'static str {
        match self {
            MushafLayout::KingAbdullah => "طبعة الملك عبدالله",
            MushafLayout::KingFahd1405 => "طبعة الملك فهد (١٤٠٥هـ)",
        }
    }
}

/// Availability and local disk status of an optional Mushaf layout pack.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MushafLayoutStatus {
    pub layout: MushafLayout,
    pub downloaded: bool,
    pub size_bytes: Option<u64>,
}

/// Persistent desktop user settings.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppSettings {
    pub last_page: i32,
    pub theme: ThemeMode,
    pub render_mode: MushafRenderMode,
    #[serde(default)]
    pub mushaf_layout: MushafLayout,
    pub dual_page: bool,
    pub selected_book_id: String,
    #[serde(default = "default_selected_book_ids")]
    pub selected_book_ids: Vec<String>,
    pub selected_reciter_id: String,
    pub continuous_playback: bool,
    pub section_highlighting: bool,
    #[serde(default = "default_font_scale")]
    pub font_scale: f32,
    #[serde(default = "default_mushaf_zoom")]
    pub mushaf_zoom: f32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            last_page: 1,
            theme: ThemeMode::Light,
            render_mode: MushafRenderMode::MushafImages,
            mushaf_layout: MushafLayout::KingAbdullah,
            dual_page: false,
            selected_book_id: "ar-mokhtasar".to_string(),
            selected_book_ids: default_selected_book_ids(),
            selected_reciter_id: "husary".to_string(),
            continuous_playback: true,
            section_highlighting: false,
            font_scale: 1.0,
            mushaf_zoom: 1.0,
        }
    }
}

/// Search hit returned by `QuranRepository::search`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SearchResult {
    pub verse_id: i32,
    pub chapter_number: i32,
    pub chapter_arabic_title: String,
    pub verse_number: i32,
    pub page_number: i32,
    pub text: String,
}

/// Streaming/local audio metadata returned to the desktop frontend for HTML5 `<audio>`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AudioStreamInfo {
    pub stream_url: String,
    pub local_path_url: Option<String>,
    pub is_downloaded: bool,
    pub track: Track,
    pub timings: Vec<Timing>,
}
