use std::path::PathBuf;
use std::time::Duration;

use ayah_core::arabic::{
    format_ayah_end_marker, format_juz_label, format_page_label, format_quarter_label,
    format_verse_ref, to_arabic_digits,
};
use ayah_core::assets::{locate_assets_dir, user_data_dir};
use ayah_core::audio::{AudioPlayer, AudioRepository};
use ayah_core::cdn::CdnClient;
use ayah_core::models::{
    AppSettings, BackupData, BookEntry, BookType, Bookmark, BookmarkColor, Chapter, Favorite,
    KhatmahPlan, MushafPageData, MushafRenderMode, Note, Part, Quarter, Reciter, SearchResult,
    ThemeMode, Timing, Verse,
};
use ayah_core::quran_repo::QuranRepository;
use ayah_core::tafsir_repo::TafsirRepository;
use ayah_core::user_repo::UserRepository;
use iced::alignment::{Horizontal, Vertical};
use iced::keyboard::{self, key::Named, Key, Modifiers};
use iced::widget::{
    button, column, container, pick_list, progress_bar, row, scrollable, text_input, Space,
};
use iced::{clipboard, time, Background, Border, Color, Element, Length, Subscription, Task, Theme};

use crate::mushaf::{mushaf_page_view, PageImageCache};
use crate::theme::{
    ar_center, ar_right, ar_text, bookmark_color_rgb, card_box, list_item_button, pill_button,
    quran_text, styled_input, surface_box, AyahPalette, FONT_UI,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SidebarTab {
    Suras,
    Parts,
    Bookmarks,
    Favorites,
    Notes,
    Khatmah,
    Search,
}

impl SidebarTab {
    const ALL: [SidebarTab; 7] = [
        SidebarTab::Suras,
        SidebarTab::Parts,
        SidebarTab::Bookmarks,
        SidebarTab::Favorites,
        SidebarTab::Notes,
        SidebarTab::Khatmah,
        SidebarTab::Search,
    ];

    fn arabic_label(&self) -> &'static str {
        match self {
            SidebarTab::Suras => "السور",
            SidebarTab::Parts => "الأجزاء",
            SidebarTab::Bookmarks => "الفواصل",
            SidebarTab::Favorites => "المفضلة",
            SidebarTab::Notes => "الملاحظات",
            SidebarTab::Khatmah => "الختمة",
            SidebarTab::Search => "بحث",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReciterOption {
    pub id: String,
    pub label: String,
}

impl std::fmt::Display for ReciterOption {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.label)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BookOption {
    pub id: String,
    pub label: String,
    pub available: bool,
}

impl std::fmt::Display for BookOption {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.available {
            write!(f, "{}", self.label)
        } else {
            write!(f, "{} (تحميل)", self.label)
        }
    }
}

#[derive(Debug, Clone)]
pub enum Message {
    GoToPage(i32),
    NextPage,
    PrevPage,
    PageInputChanged(String),
    PageInputSubmitted,
    SelectVerse(i32),
    ClearSelection,

    ToggleSidebar,
    ToggleTafsir,
    SelectTab(SidebarTab),
    ToggleDualPage,
    ToggleRenderMode,
    CycleTheme,

    SuraFilterChanged(String),
    SearchQueryChanged(String),
    JumpToVerse { page: i32, verse_id: i32 },

    ToggleFavorite(i32),
    SetBookmark(BookmarkColor),
    RemoveBookmark(BookmarkColor),
    NoteInputChanged(String),
    SaveNote,
    DeleteNote(i32),
    CopySelectedVerse,

    SelectBook(BookOption),
    DownloadSelectedBook,
    BookDownloaded(Result<String, String>),

    StartKhatmah(i32),
    CompleteKhatmahDay,
    ClearKhatmah,

    SelectReciter(ReciterOption),
    TogglePlayPause,
    PlayFromVerse(i32),
    StopAudio,
    ToggleContinuousPlayback,
    AudioReady(Result<(PathBuf, i32, f64, Vec<Timing>), String>),
    AudioTick,

    ExportBackup,
    ImportBackup,
    BackupActionDone(Result<String, String>),

    KeyPressed(Key, Modifiers),
    DismissStatus,
}

impl From<i32> for Message {
    fn from(verse_id: i32) -> Self {
        Message::SelectVerse(verse_id)
    }
}

pub struct AyahApp {
    assets_dir: PathBuf,
    audio_cache_dir: PathBuf,

    quran: Option<QuranRepository>,
    tafsir: TafsirRepository,
    audio_repo: Option<AudioRepository>,
    user: UserRepository,
    cdn: CdnClient,
    player: AudioPlayer,
    image_cache: PageImageCache,

    chapters: Vec<Chapter>,
    parts: Vec<Part>,
    quarters: Vec<Quarter>,
    reciters: Vec<Reciter>,

    settings: AppSettings,
    current_page: i32,
    page_input: String,
    right_page_data: Option<MushafPageData>,
    left_page_data: Option<MushafPageData>,

    selected_verse_id: Option<i32>,
    selected_verse: Option<Verse>,
    tafsir_entries: Vec<BookEntry>,
    note_draft: String,

    bookmarks: Vec<Bookmark>,
    favorites: Vec<Favorite>,
    notes: Vec<Note>,
    khatmah: Option<KhatmahPlan>,

    sidebar_open: bool,
    tafsir_open: bool,
    active_tab: SidebarTab,
    sura_filter: String,
    search_query: String,
    search_results: Vec<SearchResult>,

    is_downloading_book: bool,
    is_downloading_audio: bool,
    playing_chapter: Option<i32>,
    playing_verse_id: Option<i32>,
    active_timings: Vec<Timing>,

    status_message: Option<String>,
    startup_error: Option<String>,
}

impl AyahApp {
    pub fn new() -> (Self, Task<Message>) {
        let assets_dir = locate_assets_dir();
        let data_dir = user_data_dir();
        let audio_cache_dir = data_dir.join("audio");
        let books_dir = data_dir.join("books");
        let user_db_path = data_dir.join("user.db");

        let user = UserRepository::open(&user_db_path)
            .unwrap_or_else(|_| UserRepository::open_in_memory().expect("in-memory user db"));
        let settings = user.load_settings().unwrap_or_default();
        let bookmarks = user.list_bookmarks().unwrap_or_default();
        let favorites = user.list_favorites().unwrap_or_default();
        let notes = user.list_notes().unwrap_or_default();
        let khatmah = user.load_khatmah().unwrap_or(None);

        let tafsir = TafsirRepository::new(assets_dir.join("databases"), books_dir)
            .expect("bundled books.json");

        let mut startup_error = None;
        let quran = match QuranRepository::open(assets_dir.join("databases/quran.db")) {
            Ok(repo) => Some(repo),
            Err(e) => {
                startup_error = Some(format!(
                    "تعذر فتح قاعدة بيانات القرآن (quran.db): {e}\nشغّل scripts/prepare_assets.sh لاستخراج ملفات المصحف."
                ));
                None
            }
        };

        let audio_repo = AudioRepository::open(assets_dir.join("databases/audio.db")).ok();

        let chapters = quran
            .as_ref()
            .and_then(|q| q.list_chapters().ok())
            .unwrap_or_default();
        let parts = quran
            .as_ref()
            .and_then(|q| q.list_parts().ok())
            .unwrap_or_default();
        let quarters = quran
            .as_ref()
            .and_then(|q| q.list_quarters().ok())
            .unwrap_or_default();
        let reciters = audio_repo
            .as_ref()
            .and_then(|a| a.list_reciters().ok())
            .unwrap_or_default();

        let current_page = settings.last_page.clamp(1, 604);

        let mut app = Self {
            assets_dir,
            audio_cache_dir,
            quran,
            tafsir,
            audio_repo,
            user,
            cdn: CdnClient::new(),
            player: AudioPlayer::new(),
            image_cache: PageImageCache::default(),
            chapters,
            parts,
            quarters,
            reciters,
            settings,
            current_page,
            page_input: current_page.to_string(),
            right_page_data: None,
            left_page_data: None,
            selected_verse_id: None,
            selected_verse: None,
            tafsir_entries: Vec::new(),
            note_draft: String::new(),
            bookmarks,
            favorites,
            notes,
            khatmah,
            sidebar_open: true,
            tafsir_open: true,
            active_tab: SidebarTab::Suras,
            sura_filter: String::new(),
            search_query: String::new(),
            search_results: Vec::new(),
            is_downloading_book: false,
            is_downloading_audio: false,
            playing_chapter: None,
            playing_verse_id: None,
            active_timings: Vec::new(),
            status_message: None,
            startup_error,
        };

        // Ensure default reciter exists in audio.db
        if !app
            .reciters
            .iter()
            .any(|r| r.reciter_id == app.settings.selected_reciter_id)
        {
            if let Some(first) = app.reciters.first() {
                app.settings.selected_reciter_id = first.reciter_id.clone();
            }
        }

        app.load_current_pages();
        (app, Task::none())
    }

    pub fn title(&self) -> String {
        if let Some(ref page) = self.right_page_data {
            if let Some(ch) = page.chapters.first() {
                return format!(
                    "آية — سورة {} ({})",
                    ch.arabic_title,
                    format_page_label(self.current_page)
                );
            }
        }
        "آية — المصحف الشريف".to_string()
    }

    pub fn theme(&self) -> Theme {
        match self.settings.theme {
            ThemeMode::Light => Theme::Light,
            ThemeMode::Dark | ThemeMode::DarkerNight => Theme::Dark,
        }
    }

    pub fn subscription(&self) -> Subscription<Message> {
        let keys = keyboard::listen().filter_map(|event| match event {
            keyboard::Event::KeyPressed { key, modifiers, .. } => {
                Some(Message::KeyPressed(key, modifiers))
            }
            _ => None,
        });
        if self.player.is_playing() || self.playing_chapter.is_some() {
            let tick = time::every(Duration::from_millis(250)).map(|_| Message::AudioTick);
            Subscription::batch([keys, tick])
        } else {
            keys
        }
    }

    fn load_current_pages(&mut self) {
        let Some(ref quran) = self.quran else {
            return;
        };

        let right_num = if self.settings.dual_page {
            // In a physical RTL Mushaf spread, the right page is odd (1, 3, 5, ...)
            if self.current_page % 2 == 0 {
                (self.current_page - 1).max(1)
            } else {
                self.current_page
            }
        } else {
            self.current_page
        };

        self.right_page_data = quran.get_page(right_num).ok();
        self.image_cache
            .get_or_load(&self.assets_dir, right_num, self.settings.theme);

        if self.settings.dual_page && right_num < 604 {
            let left_num = right_num + 1;
            self.left_page_data = quran.get_page(left_num).ok();
            self.image_cache
                .get_or_load(&self.assets_dir, left_num, self.settings.theme);
        } else {
            self.left_page_data = None;
        }

        self.page_input = self.current_page.to_string();
        self.settings.last_page = self.current_page;
        let _ = self.user.save_settings(&self.settings);

        self.refresh_tafsir();
    }

    fn refresh_tafsir(&mut self) {
        let book_id = &self.settings.selected_book_id;
        if let Some(vid) = self.selected_verse_id {
            self.tafsir_entries = self
                .tafsir
                .entries_for_verse(book_id, vid)
                .unwrap_or_default();
        } else {
            self.tafsir_entries = self
                .tafsir
                .entries_for_page(book_id, self.current_page)
                .unwrap_or_default();
        }
    }

    fn select_verse(&mut self, verse_id: i32) {
        self.selected_verse_id = Some(verse_id);
        self.selected_verse = self
            .quran
            .as_ref()
            .and_then(|q| q.get_verse(verse_id).ok().flatten());
        self.note_draft = self
            .user
            .get_note(verse_id)
            .ok()
            .flatten()
            .map(|n| n.note)
            .unwrap_or_default();
        self.tafsir_open = true;
        self.refresh_tafsir();
    }

    fn start_audio_for_chapter_and_verse(
        &mut self,
        chapter_number: i32,
        target_verse_id: Option<i32>,
    ) -> Task<Message> {
        let Some(ref audio_repo) = self.audio_repo else {
            self.status_message = Some("قاعدة بيانات الصوتيات غير متوفرة.".into());
            return Task::none();
        };

        let reciter_id = self.settings.selected_reciter_id.clone();
        let Ok(Some(track)) = audio_repo.get_track(&reciter_id, chapter_number) else {
            self.status_message = Some("لا يتوفر تسجيل لهذه السورة للقارئ المختار.".into());
            return Task::none();
        };

        let timings = audio_repo.get_timings(&track.track_id).unwrap_or_default();
        let start_secs = target_verse_id
            .and_then(|vid| timings.iter().find(|t| t.verse_id == vid).map(|t| t.start_time))
            .unwrap_or(track.start_time);

        self.is_downloading_audio = true;
        self.status_message = Some("جاري تجهيز التلاوة...".into());

        let cdn = self.cdn.clone();
        let cache_dir = self.audio_cache_dir.clone();
        let version = track.version;

        Task::perform(
            async move {
                let path = cdn
                    .ensure_audio_cached(&reciter_id, chapter_number, version, &cache_dir)
                    .await
                    .map_err(|e| format!("فشل تحميل الصوت: {e}"))?;
                Ok((path, chapter_number, start_secs, timings))
            },
            Message::AudioReady,
        )
    }

    fn chapter_name(&self, chapter_number: i32) -> &str {
        self.chapters
            .iter()
            .find(|c| c.number == chapter_number)
            .map(|c| c.arabic_title.as_str())
            .unwrap_or("")
    }

    pub fn update(&mut self, message: Message) -> Task<Message> {
        match message {
            Message::GoToPage(page) => {
                self.current_page = page.clamp(1, 604);
                self.load_current_pages();
                Task::none()
            }
            Message::NextPage => {
                let step = if self.settings.dual_page { 2 } else { 1 };
                self.current_page = (self.current_page + step).min(604);
                self.load_current_pages();
                Task::none()
            }
            Message::PrevPage => {
                let step = if self.settings.dual_page { 2 } else { 1 };
                self.current_page = (self.current_page - step).max(1);
                self.load_current_pages();
                Task::none()
            }
            Message::PageInputChanged(val) => {
                self.page_input = val;
                Task::none()
            }
            Message::PageInputSubmitted => {
                if let Ok(p) = self.page_input.trim().parse::<i32>() {
                    self.current_page = p.clamp(1, 604);
                    self.load_current_pages();
                } else {
                    self.page_input = self.current_page.to_string();
                }
                Task::none()
            }
            Message::SelectVerse(vid) => {
                self.select_verse(vid);
                Task::none()
            }
            Message::ClearSelection => {
                self.selected_verse_id = None;
                self.selected_verse = None;
                self.note_draft.clear();
                self.refresh_tafsir();
                Task::none()
            }
            Message::ToggleSidebar => {
                self.sidebar_open = !self.sidebar_open;
                Task::none()
            }
            Message::ToggleTafsir => {
                self.tafsir_open = !self.tafsir_open;
                Task::none()
            }
            Message::SelectTab(tab) => {
                self.active_tab = tab;
                self.sidebar_open = true;
                Task::none()
            }
            Message::ToggleDualPage => {
                self.settings.dual_page = !self.settings.dual_page;
                self.load_current_pages();
                Task::none()
            }
            Message::ToggleRenderMode => {
                self.settings.render_mode = match self.settings.render_mode {
                    MushafRenderMode::MushafImages => MushafRenderMode::UthmanicText,
                    MushafRenderMode::UthmanicText => MushafRenderMode::MushafImages,
                };
                let _ = self.user.save_settings(&self.settings);
                Task::none()
            }
            Message::CycleTheme => {
                self.settings.theme = self.settings.theme.next();
                self.image_cache.clear();
                self.load_current_pages();
                Task::none()
            }
            Message::SuraFilterChanged(val) => {
                self.sura_filter = val;
                Task::none()
            }
            Message::SearchQueryChanged(query) => {
                self.search_query = query.clone();
                if query.trim().chars().count() >= 2 {
                    self.search_results = self
                        .quran
                        .as_ref()
                        .and_then(|q| q.search_verses(&query, 60).ok())
                        .unwrap_or_default();
                } else {
                    self.search_results.clear();
                }
                Task::none()
            }
            Message::JumpToVerse { page, verse_id } => {
                self.current_page = page.clamp(1, 604);
                self.load_current_pages();
                self.select_verse(verse_id);
                Task::none()
            }
            Message::ToggleFavorite(ayah_id) => {
                if let Ok(added) = self.user.toggle_favorite(ayah_id) {
                    self.favorites = self.user.list_favorites().unwrap_or_default();
                    self.status_message = Some(if added {
                        "تمت إضافة الآية إلى المفضلة".into()
                    } else {
                        "تمت إزالة الآية من المفضلة".into()
                    });
                }
                Task::none()
            }
            Message::SetBookmark(color) => {
                let target_verse = self.selected_verse.clone().or_else(|| {
                    self.right_page_data
                        .as_ref()
                        .and_then(|p| p.verses.first().cloned())
                });
                if let Some(v) = target_verse {
                    let bm = Bookmark {
                        color,
                        name: color.arabic_name().to_string(),
                        verse_id: v.verse_id,
                        page_number: v.page_number,
                        chapter_number: v.chapter_number,
                        verse_number: v.verse_number,
                        timestamp: chrono::Utc::now().timestamp(),
                    };
                    let _ = self.user.set_bookmark(&bm);
                    self.bookmarks = self.user.list_bookmarks().unwrap_or_default();
                    self.status_message = Some(format!(
                        "تم حفظ {} عند {}",
                        color.arabic_name(),
                        format_page_label(v.page_number)
                    ));
                }
                Task::none()
            }
            Message::RemoveBookmark(color) => {
                let _ = self.user.remove_bookmark(color);
                self.bookmarks = self.user.list_bookmarks().unwrap_or_default();
                Task::none()
            }
            Message::NoteInputChanged(text) => {
                self.note_draft = text;
                Task::none()
            }
            Message::SaveNote => {
                if let Some(vid) = self.selected_verse_id {
                    let _ = self.user.save_note(vid, &self.note_draft);
                    self.notes = self.user.list_notes().unwrap_or_default();
                    self.status_message = Some("تم حفظ الملاحظة".into());
                }
                Task::none()
            }
            Message::DeleteNote(ayah_id) => {
                let _ = self.user.delete_note(ayah_id);
                self.notes = self.user.list_notes().unwrap_or_default();
                if self.selected_verse_id == Some(ayah_id) {
                    self.note_draft.clear();
                }
                Task::none()
            }
            Message::CopySelectedVerse => {
                if let Some(ref v) = self.selected_verse {
                    let ch_name = self.chapter_name(v.chapter_number);
                    let copied = format!(
                        "﴿{}﴾\n[سورة {} : {}]",
                        v.uthmanic_hafs_text,
                        ch_name,
                        to_arabic_digits(v.verse_number)
                    );
                    self.status_message = Some("تم نسخ الآية إلى الحافظة".into());
                    return clipboard::write(copied);
                }
                Task::none()
            }
            Message::SelectBook(opt) => {
                self.settings.selected_book_id = opt.id;
                let _ = self.user.save_settings(&self.settings);
                self.refresh_tafsir();
                Task::none()
            }
            Message::DownloadSelectedBook => {
                if self.is_downloading_book {
                    return Task::none();
                }
                let Some(book) = self.tafsir.find_book(&self.settings.selected_book_id).cloned()
                else {
                    return Task::none();
                };
                self.is_downloading_book = true;
                self.status_message = Some(format!("جاري تحميل {}...", book.title));
                let cdn = self.cdn.clone();
                let dest_dir = self.tafsir.downloaded_books_dir().to_path_buf();
                let title = book.title.clone();
                Task::perform(
                    async move {
                        cdn.download_book(&book, &dest_dir)
                            .await
                            .map(|_| format!("تم تحميل {} بنجاح", title))
                            .map_err(|e| format!("فشل تحميل الكتاب: {e}"))
                    },
                    Message::BookDownloaded,
                )
            }
            Message::BookDownloaded(res) => {
                self.is_downloading_book = false;
                match res {
                    Ok(msg) => {
                        self.status_message = Some(msg);
                        self.refresh_tafsir();
                    }
                    Err(err) => {
                        self.status_message = Some(err);
                    }
                }
                Task::none()
            }
            Message::StartKhatmah(days) => {
                let plan = KhatmahPlan::new(days);
                let _ = self.user.save_khatmah(&plan);
                self.khatmah = Some(plan);
                self.status_message = Some(format!(
                    "تم بدء ختمة {} يومًا",
                    to_arabic_digits(days)
                ));
                Task::none()
            }
            Message::CompleteKhatmahDay => {
                if let Some(ref mut plan) = self.khatmah {
                    plan.completed_days = (plan.completed_days + 1).min(plan.total_days);
                    let (next_start, _) = plan.next_wird_range();
                    plan.current_page = next_start;
                    plan.updated_at = chrono::Utc::now().timestamp();
                    let _ = self.user.save_khatmah(plan);
                    self.status_message = Some("تقبل الله! تم إتمام الورد اليومي".into());
                }
                Task::none()
            }
            Message::ClearKhatmah => {
                let _ = self.user.clear_khatmah();
                self.khatmah = None;
                Task::none()
            }
            Message::SelectReciter(opt) => {
                self.settings.selected_reciter_id = opt.id;
                let _ = self.user.save_settings(&self.settings);
                if self.player.is_playing() {
                    if let Some(ch) = self.playing_chapter {
                        return self.start_audio_for_chapter_and_verse(ch, self.playing_verse_id);
                    }
                }
                Task::none()
            }
            Message::TogglePlayPause => {
                if self.player.is_playing() {
                    self.player.pause();
                    Task::none()
                } else if self.playing_chapter.is_some() {
                    self.player.resume();
                    Task::none()
                } else {
                    let target = self.selected_verse.clone().or_else(|| {
                        self.right_page_data
                            .as_ref()
                            .and_then(|p| p.verses.first().cloned())
                    });
                    if let Some(v) = target {
                        self.start_audio_for_chapter_and_verse(v.chapter_number, Some(v.verse_id))
                    } else {
                        Task::none()
                    }
                }
            }
            Message::PlayFromVerse(verse_id) => {
                if let Some(v) = self
                    .quran
                    .as_ref()
                    .and_then(|q| q.get_verse(verse_id).ok().flatten())
                {
                    return self
                        .start_audio_for_chapter_and_verse(v.chapter_number, Some(v.verse_id));
                }
                Task::none()
            }
            Message::StopAudio => {
                self.player.stop();
                self.playing_chapter = None;
                self.playing_verse_id = None;
                self.active_timings.clear();
                Task::none()
            }
            Message::ToggleContinuousPlayback => {
                self.settings.continuous_playback = !self.settings.continuous_playback;
                let _ = self.user.save_settings(&self.settings);
                Task::none()
            }
            Message::AudioReady(res) => {
                self.is_downloading_audio = false;
                match res {
                    Ok((path, chapter, start_secs, timings)) => {
                        self.playing_chapter = Some(chapter);
                        self.active_timings = timings;
                        self.playing_verse_id =
                            AudioRepository::verse_at_position(&self.active_timings, start_secs);
                        self.player.play_file(path, start_secs);
                        self.status_message = Some(format!(
                            "جاري تلاوة سورة {}",
                            self.chapter_name(chapter)
                        ));
                    }
                    Err(err) => {
                        self.status_message = Some(err);
                    }
                }
                Task::none()
            }
            Message::AudioTick => {
                if self.player.take_finished() {
                    if self.settings.continuous_playback {
                        if let Some(ch) = self.playing_chapter {
                            if ch < 114 {
                                return self.start_audio_for_chapter_and_verse(ch + 1, None);
                            }
                        }
                    }
                    self.playing_chapter = None;
                    self.playing_verse_id = None;
                    return Task::none();
                }

                if self.player.is_playing() {
                    let pos = self.player.position_secs();
                    if let Some(vid) = AudioRepository::verse_at_position(&self.active_timings, pos)
                    {
                        if self.playing_verse_id != Some(vid) {
                            self.playing_verse_id = Some(vid);
                            if let Some(v) = self
                                .quran
                                .as_ref()
                                .and_then(|q| q.get_verse(vid).ok().flatten())
                            {
                                if v.page_number != self.current_page {
                                    self.current_page = v.page_number;
                                    self.load_current_pages();
                                }
                            }
                        }
                    }
                }
                Task::none()
            }
            Message::ExportBackup => {
                let Ok(data) = self.user.export_backup() else {
                    return Task::none();
                };
                let Ok(json) = serde_json::to_string_pretty(&data) else {
                    return Task::none();
                };
                Task::perform(
                    async move {
                        let dialog = rfd::AsyncFileDialog::new()
                            .set_file_name("backup.ayah")
                            .add_filter("Ayah Backup", &["ayah", "json"])
                            .save_file()
                            .await;
                        if let Some(file) = dialog {
                            tokio::fs::write(file.path(), json)
                                .await
                                .map_err(|e| format!("فشل حفظ النسخة الاحتياطية: {e}"))?;
                            Ok("تم تصدير النسخة الاحتياطية (.ayah) بنجاح".to_string())
                        } else {
                            Ok(String::new())
                        }
                    },
                    Message::BackupActionDone,
                )
            }
            Message::ImportBackup => {
                let user_db = user_data_dir().join("user.db");
                Task::perform(
                    async move {
                        let dialog = rfd::AsyncFileDialog::new()
                            .add_filter("Ayah Backup", &["ayah", "json"])
                            .pick_file()
                            .await;
                        let Some(file) = dialog else {
                            return Ok(String::new());
                        };
                        let raw = tokio::fs::read_to_string(file.path())
                            .await
                            .map_err(|e| format!("تعذر قراءة الملف: {e}"))?;
                        let parsed: BackupData = serde_json::from_str(&raw)
                            .map_err(|e| format!("تنسيق ملف النسخة الاحتياطية غير صالح: {e}"))?;
                        let repo = UserRepository::open(&user_db)
                            .map_err(|e| format!("تعذر فتح قاعدة البيانات: {e}"))?;
                        let (favs, notes) = repo
                            .import_backup(&parsed)
                            .map_err(|e| format!("فشل الاستيراد: {e}"))?;
                        Ok(format!(
                            "تم استيراد {} مفضلة و {} ملاحظة بنجاح",
                            to_arabic_digits(favs),
                            to_arabic_digits(notes)
                        ))
                    },
                    Message::BackupActionDone,
                )
            }
            Message::BackupActionDone(res) => {
                self.favorites = self.user.list_favorites().unwrap_or_default();
                self.notes = self.user.list_notes().unwrap_or_default();
                match res {
                    Ok(msg) if !msg.is_empty() => self.status_message = Some(msg),
                    Err(err) => self.status_message = Some(err),
                    _ => {}
                }
                Task::none()
            }
            Message::KeyPressed(key, modifiers) => match key.as_ref() {
                // RTL Mushaf navigation: Left Arrow turns to NEXT page, Right Arrow turns to PREVIOUS page
                Key::Named(Named::ArrowLeft) if !modifiers.control() => {
                    self.update(Message::NextPage)
                }
                Key::Named(Named::ArrowRight) if !modifiers.control() => {
                    self.update(Message::PrevPage)
                }
                Key::Named(Named::Escape) => self.update(Message::ClearSelection),
                Key::Character("f") | Key::Character("F") if modifiers.control() => {
                    self.update(Message::SelectTab(SidebarTab::Search))
                }
                Key::Character("t") | Key::Character("T") if modifiers.control() => {
                    self.update(Message::ToggleTafsir)
                }
                Key::Character("b") | Key::Character("B") if modifiers.control() => {
                    self.update(Message::SetBookmark(BookmarkColor::Blue))
                }
                Key::Character("d") | Key::Character("D") if modifiers.control() => {
                    self.update(Message::CycleTheme)
                }
                _ => Task::none(),
            },
            Message::DismissStatus => {
                self.status_message = None;
                Task::none()
            }
        }
    }

    pub fn view(&self) -> Element<'_, Message> {
        let p = AyahPalette::for_mode(self.settings.theme);

        let top_bar = self.view_top_bar(p);
        let status_bar = self.view_status_banner(p);
        let audio_bar = self.view_audio_bar(p);

        // RTL main workspace: [Tafsir Panel (Left)] | [Mushaf Center] | [Navigation Sidebar (Right)]
        let mut main_row = row![].spacing(0).height(Length::Fill).width(Length::Fill);

        if self.tafsir_open {
            main_row = main_row.push(self.view_tafsir_panel(p));
        }

        main_row = main_row.push(self.view_mushaf_area(p));

        if self.sidebar_open {
            main_row = main_row.push(self.view_sidebar(p));
        }

        let mut root_col = column![top_bar].width(Length::Fill).height(Length::Fill);
        if let Some(banner) = status_bar {
            root_col = root_col.push(banner);
        }
        root_col = root_col.push(main_row).push(audio_bar);

        container(root_col)
            .width(Length::Fill)
            .height(Length::Fill)
            .style(move |_| container::Style {
                background: Some(Background::Color(p.bg)),
                text_color: Some(p.text),
                ..Default::default()
            })
            .into()
    }

    fn view_top_bar(&self, p: AyahPalette) -> Element<'_, Message> {
        let sura_label = self
            .right_page_data
            .as_ref()
            .and_then(|pg| pg.chapters.first())
            .map(|c| format!("سورة {}", c.arabic_title))
            .unwrap_or_else(|| "المصحف الشريف".to_string());

        let juz_label = self
            .right_page_data
            .as_ref()
            .map(|pg| format_juz_label(pg.info.part_number))
            .unwrap_or_default();

        // Left-side controls (in RTL, secondary actions sit on the left)
        let left_controls = row![
            button(ar_center("التفسير").size(13))
                .padding([6, 12])
                .style(pill_button(p, self.tafsir_open))
                .on_press(Message::ToggleTafsir),
            button(ar_center(self.settings.theme.arabic_label()).size(13))
                .padding([6, 12])
                .style(pill_button(p, false))
                .on_press(Message::CycleTheme),
            button(ar_center(self.settings.render_mode.arabic_label()).size(13))
                .padding([6, 12])
                .style(pill_button(p, false))
                .on_press(Message::ToggleRenderMode),
            button(
                ar_center(if self.settings.dual_page {
                    "صفحتان"
                } else {
                    "صفحة"
                })
                .size(13)
            )
            .padding([6, 12])
            .style(pill_button(p, self.settings.dual_page))
            .on_press(Message::ToggleDualPage),
            button(ar_center("تصدير").size(12))
                .padding([6, 10])
                .style(pill_button(p, false))
                .on_press(Message::ExportBackup),
            button(ar_center("استيراد").size(12))
                .padding([6, 10])
                .style(pill_button(p, false))
                .on_press(Message::ImportBackup),
        ]
        .spacing(6)
        .align_y(Vertical::Center);

        // Center RTL page navigation: [< التالية] [صفحة input] [السابقة >]
        let page_nav = row![
            button(ar_center("← التالية").size(13))
                .padding([6, 12])
                .style(pill_button(p, false))
                .on_press(Message::NextPage),
            text_input("١", &self.page_input)
                .font(FONT_UI)
                .size(14)
                .width(Length::Fixed(58.0))
                .padding([5, 8])
                .style(styled_input(p))
                .on_input(Message::PageInputChanged)
                .on_submit(Message::PageInputSubmitted),
            ar_center(format!("من {}", to_arabic_digits(604)))
                .size(13)
                .color(p.text_muted),
            button(ar_center("السابقة →").size(13))
                .padding([6, 12])
                .style(pill_button(p, false))
                .on_press(Message::PrevPage),
        ]
        .spacing(8)
        .align_y(Vertical::Center);

        // Right-side brand & current location + sidebar toggle
        let right_controls = row![
            column![
                ar_text(sura_label).size(15).color(p.text),
                ar_text(format!("{} • {}", juz_label, format_page_label(self.current_page)))
                    .size(12)
                    .color(p.text_muted),
            ]
            .align_x(Horizontal::Right)
            .spacing(1),
            ar_text("آية").size(22).color(p.accent),
            button(ar_center("الفهرس").size(13))
                .padding([6, 12])
                .style(pill_button(p, self.sidebar_open))
                .on_press(Message::ToggleSidebar),
        ]
        .spacing(12)
        .align_y(Vertical::Center);

        container(
            row![
                left_controls,
                Space::new().width(Length::Fill),
                page_nav,
                Space::new().width(Length::Fill),
                right_controls,
            ]
            .align_y(Vertical::Center)
            .padding([8, 14]),
        )
        .width(Length::Fill)
        .style(move |_| surface_box(p))
        .into()
    }

    fn view_status_banner(&self, p: AyahPalette) -> Option<Element<'_, Message>> {
        let msg = self.status_message.as_ref()?;
        Some(
            container(
                row![
                    button(ar_center("✕").size(12))
                        .padding([2, 8])
                        .style(pill_button(p, false))
                        .on_press(Message::DismissStatus),
                    Space::new().width(Length::Fill),
                    ar_text(msg.as_str()).size(13).color(p.accent),
                ]
                .align_y(Vertical::Center)
                .padding([6, 14]),
            )
            .width(Length::Fill)
            .style(move |_| container::Style {
                background: Some(Background::Color(p.accent_soft)),
                border: Border {
                    color: p.border,
                    width: 1.0,
                    radius: 0.0.into(),
                },
                ..Default::default()
            })
            .into(),
        )
    }

    fn view_mushaf_area(&self, p: AyahPalette) -> Element<'_, Message> {
        if let Some(ref err) = self.startup_error {
            return container(
                container(ar_center(err.as_str()).size(16).color(p.text))
                    .padding(24)
                    .max_width(560)
                    .style(move |_| card_box(p, 12.0)),
            )
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .into();
        }

        let Some(ref right_page) = self.right_page_data else {
            return container(ar_center("جاري تحميل المصحف...").size(16))
                .center_x(Length::Fill)
                .center_y(Length::Fill)
                .into();
        };

        let empty_handles: &[Option<iced::widget::image::Handle>] = &[];
        let right_handles = self
            .image_cache
            .get_cached(right_page.info.number, self.settings.theme)
            .unwrap_or(empty_handles);

        let right_view = mushaf_page_view(
            right_page,
            right_handles,
            self.settings.render_mode,
            p,
            self.selected_verse_id,
            self.playing_verse_id,
            &self.bookmarks,
            Message::SelectVerse,
        );

        let pages_row: Element<'_, Message> = if let Some(ref left_page) = self.left_page_data {
            let left_handles = self
                .image_cache
                .get_cached(left_page.info.number, self.settings.theme)
                .unwrap_or(empty_handles);
            let left_view = mushaf_page_view(
                left_page,
                left_handles,
                self.settings.render_mode,
                p,
                self.selected_verse_id,
                self.playing_verse_id,
                &self.bookmarks,
                Message::SelectVerse,
            );
            // RTL spread: Even page on the LEFT, Odd page on the RIGHT
            row![left_view, right_view]
                .spacing(16)
                .height(Length::Fill)
                .into()
        } else {
            right_view
        };

        container(pages_row)
            .center_x(Length::Fill)
            .center_y(Length::Fill)
            .padding([14, 20])
            .width(Length::Fill)
            .height(Length::Fill)
            .into()
    }

    fn view_sidebar(&self, p: AyahPalette) -> Element<'_, Message> {
        let mut tab_row_1 = row![].spacing(4);
        for tab in &SidebarTab::ALL[0..4] {
            tab_row_1 = tab_row_1.push(
                button(ar_center(tab.arabic_label()).size(12))
                    .width(Length::Fill)
                    .padding([6, 4])
                    .style(pill_button(p, self.active_tab == *tab))
                    .on_press(Message::SelectTab(*tab)),
            );
        }
        let mut tab_row_2 = row![].spacing(4);
        for tab in &SidebarTab::ALL[4..7] {
            tab_row_2 = tab_row_2.push(
                button(ar_center(tab.arabic_label()).size(12))
                    .width(Length::Fill)
                    .padding([6, 4])
                    .style(pill_button(p, self.active_tab == *tab))
                    .on_press(Message::SelectTab(*tab)),
            );
        }

        let content: Element<'_, Message> = match self.active_tab {
            SidebarTab::Suras => self.view_suras_tab(p),
            SidebarTab::Parts => self.view_parts_tab(p),
            SidebarTab::Bookmarks => self.view_bookmarks_tab(p),
            SidebarTab::Favorites => self.view_favorites_tab(p),
            SidebarTab::Notes => self.view_notes_tab(p),
            SidebarTab::Khatmah => self.view_khatmah_tab(p),
            SidebarTab::Search => self.view_search_tab(p),
        };

        container(
            column![tab_row_1, tab_row_2, content]
                .spacing(8)
                .padding(10)
                .height(Length::Fill),
        )
        .width(Length::Fixed(315.0))
        .height(Length::Fill)
        .style(move |_| surface_box(p))
        .into()
    }

    fn view_suras_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        let filter_input = text_input("تصفية السور...", &self.sura_filter)
            .font(FONT_UI)
            .size(14)
            .padding([8, 10])
            .style(styled_input(p))
            .on_input(Message::SuraFilterChanged);

        let filter_norm = ayah_core::arabic::normalize_arabic(&self.sura_filter);
        let mut list = column![].spacing(4).width(Length::Fill);

        for ch in &self.chapters {
            if !filter_norm.is_empty()
                && !ayah_core::arabic::normalize_arabic(&ch.arabic_title).contains(&filter_norm)
                && !ch.number.to_string().contains(self.sura_filter.trim())
            {
                continue;
            }
            let kind = if ch.is_meccan { "مكية" } else { "مدنية" };
            let is_current = self
                .right_page_data
                .as_ref()
                .map(|pg| pg.info.chapter_numbers.contains(&ch.number))
                .unwrap_or(false);

            let item = button(
                row![
                    ar_text(format_page_label(ch.start_page))
                        .size(12)
                        .color(p.text_muted),
                    Space::new().width(Length::Fill),
                    column![
                        ar_text(format!("سورة {}", ch.arabic_title))
                            .size(15)
                            .color(p.text),
                        ar_text(format!(
                            "{} • {} آية",
                            kind,
                            to_arabic_digits(ch.verse_count)
                        ))
                        .size(11)
                        .color(p.text_muted),
                    ]
                    .align_x(Horizontal::Right),
                    container(ar_center(to_arabic_digits(ch.number)).size(13).color(p.accent))
                        .width(Length::Fixed(30.0))
                        .padding([4, 2])
                        .style(move |_| container::Style {
                            background: Some(Background::Color(p.accent_soft)),
                            border: Border {
                                radius: 15.0.into(),
                                ..Default::default()
                            },
                            ..Default::default()
                        }),
                ]
                .spacing(8)
                .align_y(Vertical::Center),
            )
            .width(Length::Fill)
            .padding([8, 10])
            .style(list_item_button(p, is_current))
            .on_press(Message::GoToPage(ch.start_page));

            list = list.push(item);
        }

        column![
            filter_input,
            scrollable(list).height(Length::Fill).width(Length::Fill)
        ]
        .spacing(8)
        .height(Length::Fill)
        .into()
    }

    fn view_parts_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        let mut list = column![].spacing(6).width(Length::Fill);

        for part in &self.parts {
            list = list.push(
                button(
                    row![
                        ar_text(format_page_label(part.start_page))
                            .size(12)
                            .color(p.text_muted),
                        Space::new().width(Length::Fill),
                        ar_text(format!(
                            "{} — {}",
                            format_juz_label(part.number),
                            part.arabic_title
                        ))
                        .size(14)
                        .color(p.accent),
                    ]
                    .align_y(Vertical::Center),
                )
                .width(Length::Fill)
                .padding([8, 10])
                .style(list_item_button(p, false))
                .on_press(Message::JumpToVerse {
                    page: part.start_page,
                    verse_id: part.first_verse_id,
                }),
            );

            for q in self.quarters.iter().filter(|q| q.part_number == part.number) {
                list = list.push(
                    button(
                        row![
                            ar_text(format_page_label(q.start_page))
                                .size(11)
                                .color(p.text_muted),
                            Space::new().width(Length::Fill),
                            ar_text(format_quarter_label(q.hizb_number, q.hizb_fraction))
                                .size(12)
                                .color(p.text),
                        ]
                        .align_y(Vertical::Center),
                    )
                    .width(Length::Fill)
                    .padding([5, 16])
                    .style(list_item_button(p, false))
                    .on_press(Message::JumpToVerse {
                        page: q.start_page,
                        verse_id: q.first_verse_id,
                    }),
                );
            }
        }

        scrollable(list).height(Length::Fill).width(Length::Fill).into()
    }

    fn view_bookmarks_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        let mut col = column![
            ar_text("إضافة فاصل للصفحة أو الآية الحالية:")
                .size(13)
                .color(p.text_muted)
                .width(Length::Fill),
        ]
        .spacing(8)
        .width(Length::Fill);

        let mut color_btns = row![].spacing(6);
        for color in BookmarkColor::ALL {
            let swatch = bookmark_color_rgb(color);
            color_btns = color_btns.push(
                button(ar_center(color.arabic_name().replace("الفاصل ", "")).size(12).color(Color::WHITE))
                    .width(Length::Fill)
                    .padding([6, 4])
                    .style(move |_, _| button::Style {
                        background: Some(Background::Color(swatch)),
                        text_color: Color::WHITE,
                        border: Border {
                            radius: 8.0.into(),
                            ..Default::default()
                        },
                        ..Default::default()
                    })
                    .on_press(Message::SetBookmark(color)),
            );
        }
        col = col.push(color_btns);

        if self.bookmarks.is_empty() {
            col = col.push(
                container(
                    ar_center("لا توجد فواصل محفوظة بعد")
                        .size(13)
                        .color(p.text_muted),
                )
                .padding(20)
                .width(Length::Fill),
            );
        } else {
            for bm in &self.bookmarks {
                let swatch = bookmark_color_rgb(bm.color);
                let ch_name = self.chapter_name(bm.chapter_number);
                col = col.push(
                    container(
                        row![
                            button(ar_center("حذف").size(11))
                                .padding([4, 8])
                                .style(pill_button(p, false))
                                .on_press(Message::RemoveBookmark(bm.color)),
                            button(
                                column![
                                    ar_text(&bm.name).size(14).color(swatch),
                                    ar_text(format!(
                                        "{} • {}",
                                        format_verse_ref(ch_name, bm.verse_number),
                                        format_page_label(bm.page_number)
                                    ))
                                    .size(12)
                                    .color(p.text_muted),
                                ]
                                .align_x(Horizontal::Right)
                                .width(Length::Fill)
                            )
                            .width(Length::Fill)
                            .padding([4, 6])
                            .style(list_item_button(p, false))
                            .on_press(Message::JumpToVerse {
                                page: bm.page_number,
                                verse_id: bm.verse_id,
                            }),
                        ]
                        .spacing(6)
                        .align_y(Vertical::Center),
                    )
                    .padding(6)
                    .style(move |_| card_box(p, 8.0)),
                );
            }
        }

        scrollable(col).height(Length::Fill).width(Length::Fill).into()
    }

    fn view_favorites_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        if self.favorites.is_empty() {
            return container(
                ar_center("لا توجد آيات مفضلة بعد.\nاضغط على أي آية لإضافتها للمفضلة.")
                    .size(13)
                    .color(p.text_muted),
            )
            .padding(24)
            .width(Length::Fill)
            .into();
        }

        let mut list = column![].spacing(6).width(Length::Fill);
        for fav in &self.favorites {
            if let Some(v) = self
                .quran
                .as_ref()
                .and_then(|q| q.get_verse(fav.ayah_id).ok().flatten())
            {
                let ch_name = self.chapter_name(v.chapter_number);
                list = list.push(
                    button(
                        column![
                            ar_text(format!(
                                "{} • {}",
                                format_verse_ref(ch_name, v.verse_number),
                                format_page_label(v.page_number)
                            ))
                            .size(12)
                            .color(p.accent)
                            .width(Length::Fill),
                            quran_text(v.text)
                                .size(14)
                                .color(p.text)
                                .width(Length::Fill),
                        ]
                        .spacing(4),
                    )
                    .width(Length::Fill)
                    .padding([8, 10])
                    .style(list_item_button(p, false))
                    .on_press(Message::JumpToVerse {
                        page: v.page_number,
                        verse_id: v.verse_id,
                    }),
                );
            }
        }
        scrollable(list).height(Length::Fill).width(Length::Fill).into()
    }

    fn view_notes_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        if self.notes.is_empty() {
            return container(
                ar_center("لا توجد ملاحظات بعد.\nاختر أي آية لكتابة فائدة أو ملاحظة.")
                    .size(13)
                    .color(p.text_muted),
            )
            .padding(24)
            .width(Length::Fill)
            .into();
        }

        let mut list = column![].spacing(6).width(Length::Fill);
        for note in &self.notes {
            if let Some(v) = self
                .quran
                .as_ref()
                .and_then(|q| q.get_verse(note.ayah_id).ok().flatten())
            {
                let ch_name = self.chapter_name(v.chapter_number);
                list = list.push(
                    container(
                        column![
                            row![
                                button(ar_center("حذف").size(11))
                                    .padding([3, 8])
                                    .style(pill_button(p, false))
                                    .on_press(Message::DeleteNote(note.ayah_id)),
                                Space::new().width(Length::Fill),
                                ar_text(format_verse_ref(ch_name, v.verse_number))
                                    .size(12)
                                    .color(p.accent),
                            ]
                            .align_y(Vertical::Center),
                            button(
                                ar_text(&note.note)
                                    .size(13)
                                    .color(p.text)
                                    .width(Length::Fill)
                            )
                            .width(Length::Fill)
                            .padding([4, 2])
                            .style(list_item_button(p, false))
                            .on_press(Message::JumpToVerse {
                                page: v.page_number,
                                verse_id: v.verse_id,
                            }),
                        ]
                        .spacing(4),
                    )
                    .padding(8)
                    .style(move |_| card_box(p, 8.0)),
                );
            }
        }
        scrollable(list).height(Length::Fill).width(Length::Fill).into()
    }

    fn view_khatmah_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        let mut col = column![].spacing(10).width(Length::Fill);

        if let Some(ref plan) = self.khatmah {
            let (start_p, end_p) = plan.next_wird_range();
            let pct = (plan.progress_ratio() * 100.0).round() as i32;
            col = col
                .push(
                    container(
                        column![
                            ar_text(format!(
                                "ختمة {} يومًا",
                                to_arabic_digits(plan.total_days)
                            ))
                            .size(16)
                            .color(p.accent)
                            .width(Length::Fill),
                            ar_text(format!(
                                "أتممت {} من {} ورد ({}%)",
                                to_arabic_digits(plan.completed_days),
                                to_arabic_digits(plan.total_days),
                                to_arabic_digits(pct)
                            ))
                            .size(13)
                            .color(p.text)
                            .width(Length::Fill),
                            progress_bar(0.0..=1.0, plan.progress_ratio()).girth(8),
                            ar_text(format!(
                                "الورد الحالي: من {} إلى {}",
                                format_page_label(start_p),
                                format_page_label(end_p)
                            ))
                            .size(13)
                            .color(p.text_muted)
                            .width(Length::Fill),
                            row![
                                button(ar_center("أكملت هذا الورد").size(13))
                                    .width(Length::Fill)
                                    .padding([8, 10])
                                    .style(pill_button(p, true))
                                    .on_press(Message::CompleteKhatmahDay),
                                button(ar_center("اقرأ الورد").size(13))
                                    .width(Length::Fill)
                                    .padding([8, 10])
                                    .style(pill_button(p, false))
                                    .on_press(Message::GoToPage(start_p)),
                            ]
                            .spacing(8),
                            button(ar_center("إلغاء الختمة").size(12))
                                .width(Length::Fill)
                                .padding([6, 10])
                                .style(pill_button(p, false))
                                .on_press(Message::ClearKhatmah),
                        ]
                        .spacing(10),
                    )
                    .padding(12)
                    .style(move |_| card_box(p, 10.0)),
                );
        } else {
            col = col.push(
                ar_text("اختر مدة الختمة اليومية:")
                    .size(14)
                    .color(p.text)
                    .width(Length::Fill),
            );
            let presets = [
                (7, "ختمة أسبوع (٧ أيام)", "الورد اليومي: ~٨٦ صفحة"),
                (15, "ختمة ١٥ يومًا", "الورد اليومي: جزءان"),
                (30, "ختمة شهر (٣٠ يومًا)", "الورد اليومي: جزء (~٢٠ صفحة)"),
                (60, "ختمة شهرين (٦٠ يومًا)", "الورد اليومي: حزب (~١٠ صفحات)"),
                (90, "ختمة ٣ أشهر (٩٠ يومًا)", "الورد اليومي: ~٧ صفحات"),
                (120, "ختمة ١٢٠ يومًا", "الورد اليومي: ربعان (~٥ صفحات)"),
            ];
            for (days, title, sub) in presets {
                col = col.push(
                    button(
                        column![
                            ar_text(title).size(14).color(p.text).width(Length::Fill),
                            ar_text(sub).size(12).color(p.text_muted).width(Length::Fill),
                        ]
                        .spacing(2),
                    )
                    .width(Length::Fill)
                    .padding([10, 12])
                    .style(list_item_button(p, false))
                    .on_press(Message::StartKhatmah(days)),
                );
            }
        }

        scrollable(col).height(Length::Fill).width(Length::Fill).into()
    }

    fn view_search_tab(&self, p: AyahPalette) -> Element<'_, Message> {
        let input = text_input("ابحث في القرآن الكريم...", &self.search_query)
            .font(FONT_UI)
            .size(14)
            .padding([8, 10])
            .style(styled_input(p))
            .on_input(Message::SearchQueryChanged);

        let mut list = column![].spacing(6).width(Length::Fill);

        if self.search_query.trim().chars().count() >= 2 && self.search_results.is_empty() {
            list = list.push(
                ar_center("لا توجد نتائج مطابقة")
                    .size(13)
                    .color(p.text_muted)
                    .width(Length::Fill),
            );
        } else {
            for hit in &self.search_results {
                list = list.push(
                    button(
                        column![
                            ar_text(format!(
                                "{} • {}",
                                format_verse_ref(&hit.chapter_arabic_title, hit.verse_number),
                                format_page_label(hit.page_number)
                            ))
                            .size(12)
                            .color(p.accent)
                            .width(Length::Fill),
                            quran_text(&hit.text)
                                .size(14)
                                .color(p.text)
                                .width(Length::Fill),
                        ]
                        .spacing(4),
                    )
                    .width(Length::Fill)
                    .padding([8, 10])
                    .style(list_item_button(p, false))
                    .on_press(Message::JumpToVerse {
                        page: hit.page_number,
                        verse_id: hit.verse_id,
                    }),
                );
            }
        }

        column![
            input,
            scrollable(list).height(Length::Fill).width(Length::Fill)
        ]
        .spacing(8)
        .height(Length::Fill)
        .into()
    }

    fn view_tafsir_panel(&self, p: AyahPalette) -> Element<'_, Message> {
        let book_options: Vec<BookOption> = self
            .tafsir
            .all_books()
            .into_iter()
            .map(|b: &BookType| BookOption {
                id: b.id.clone(),
                label: b.title.clone(),
                available: self.tafsir.is_book_available(&b.id),
            })
            .collect();

        let selected_book = book_options
            .iter()
            .find(|b| b.id == self.settings.selected_book_id)
            .cloned();

        let book_picker = pick_list(book_options, selected_book.clone(), Message::SelectBook)
            .font(FONT_UI)
            .text_shaping(iced::widget::text::Shaping::Advanced)
            .width(Length::Fill);

        let mut col = column![
            row![
                button(ar_center("✕").size(12))
                    .padding([4, 8])
                    .style(pill_button(p, false))
                    .on_press(Message::ToggleTafsir),
                Space::new().width(Length::Fill),
                ar_text("التفسير والفوائد").size(16).color(p.accent),
            ]
            .align_y(Vertical::Center),
            book_picker,
        ]
        .spacing(10)
        .width(Length::Fill);

        // Selected verse card + quick actions + note editor
        if let Some(ref v) = self.selected_verse {
            let ch_name = self.chapter_name(v.chapter_number);
            let is_fav = self.favorites.iter().any(|f| f.ayah_id == v.verse_id);

            let actions = row![
                button(ar_center("نسخ").size(12))
                    .padding([5, 8])
                    .style(pill_button(p, false))
                    .on_press(Message::CopySelectedVerse),
                button(ar_center("فاصل").size(12))
                    .padding([5, 8])
                    .style(pill_button(p, false))
                    .on_press(Message::SetBookmark(BookmarkColor::Blue)),
                button(ar_center(if is_fav { "★ مفضلة" } else { "☆ مفضلة" }).size(12))
                    .padding([5, 8])
                    .style(pill_button(p, is_fav))
                    .on_press(Message::ToggleFavorite(v.verse_id)),
                button(ar_center("▶ استماع").size(12))
                    .padding([5, 8])
                    .style(pill_button(p, true))
                    .on_press(Message::PlayFromVerse(v.verse_id)),
            ]
            .spacing(6);

            let note_row = row![
                button(ar_center("حفظ").size(12))
                    .padding([6, 10])
                    .style(pill_button(p, false))
                    .on_press(Message::SaveNote),
                text_input("أضف ملاحظة لهذه الآية...", &self.note_draft)
                    .font(FONT_UI)
                    .size(13)
                    .padding([6, 10])
                    .style(styled_input(p))
                    .on_input(Message::NoteInputChanged)
                    .on_submit(Message::SaveNote),
            ]
            .spacing(6);

            col = col.push(
                container(
                    column![
                        ar_text(format_verse_ref(ch_name, v.verse_number))
                            .size(13)
                            .color(p.accent)
                            .width(Length::Fill),
                        quran_text(format!(
                            "{} {}",
                            v.uthmanic_hafs_text,
                            format_ayah_end_marker(v.verse_number)
                        ))
                        .size(18)
                        .line_height(1.7)
                        .color(p.text)
                        .width(Length::Fill),
                        actions,
                        note_row,
                    ]
                    .spacing(8),
                )
                .padding(10)
                .style(move |_| card_box(p, 10.0)),
            );
        }

        // If selected book is not downloaded yet, offer one-click download from cdn.ayah.app
        if !self.tafsir.is_book_available(&self.settings.selected_book_id) {
            let btn_label = if self.is_downloading_book {
                "جاري التحميل..."
            } else {
                "تحميل هذا التفسير الآن"
            };
            col = col.push(
                container(
                    column![
                        ar_center("هذا الكتاب غير محمّل محليًا بعد.")
                            .size(13)
                            .color(p.text_muted)
                            .width(Length::Fill),
                        button(ar_center(btn_label).size(13))
                            .width(Length::Fill)
                            .padding([8, 12])
                            .style(pill_button(p, true))
                            .on_press(Message::DownloadSelectedBook),
                    ]
                    .spacing(8),
                )
                .padding(14)
                .style(move |_| card_box(p, 10.0)),
            );
        } else {
            let mut entries_col = column![].spacing(10).width(Length::Fill);
            if self.tafsir_entries.is_empty() {
                entries_col = entries_col.push(
                    ar_center("اضغط على أي آية في الصفحة لعرض تفسيرها.")
                        .size(13)
                        .color(p.text_muted)
                        .width(Length::Fill),
                );
            } else {
                for entry in &self.tafsir_entries {
                    let is_heading = entry.kind == "heading";
                    let color = if is_heading { p.accent } else { p.text };
                    let size = if is_heading { 15 } else { 14 };
                    entries_col = entries_col.push(
                        ar_right(&entry.text)
                            .size(size)
                            .line_height(1.75)
                            .color(color),
                    );
                }
            }
            col = col.push(
                scrollable(entries_col)
                    .height(Length::Fill)
                    .width(Length::Fill),
            );
        }

        container(col.padding(12).height(Length::Fill))
            .width(Length::Fixed(360.0))
            .height(Length::Fill)
            .style(move |_| surface_box(p))
            .into()
    }

    fn view_audio_bar(&self, p: AyahPalette) -> Element<'_, Message> {
        let reciter_options: Vec<ReciterOption> = self
            .reciters
            .iter()
            .map(|r| ReciterOption {
                id: r.reciter_id.clone(),
                label: if r.ar_subtitle.is_empty() {
                    r.ar_title.clone()
                } else {
                    format!("{} ({})", r.ar_title, r.ar_subtitle)
                },
            })
            .collect();

        let selected_reciter = reciter_options
            .iter()
            .find(|r| r.id == self.settings.selected_reciter_id)
            .cloned();

        let reciter_picker = pick_list(reciter_options, selected_reciter, Message::SelectReciter)
            .font(FONT_UI)
            .text_shaping(iced::widget::text::Shaping::Advanced)
            .width(Length::Fixed(260.0));

        let play_label = if self.is_downloading_audio {
            "جاري التحميل..."
        } else if self.player.is_playing() {
            "⏸ إيقاف مؤقت"
        } else {
            "▶ تلاوة"
        };

        let now_playing = if let Some(vid) = self.playing_verse_id {
            self.quran
                .as_ref()
                .and_then(|q| q.get_verse(vid).ok().flatten())
                .map(|v| format_verse_ref(self.chapter_name(v.chapter_number), v.verse_number))
                .unwrap_or_default()
        } else if let Some(ch) = self.playing_chapter {
            format!("سورة {}", self.chapter_name(ch))
        } else {
            "جاهز للتلاوة".to_string()
        };

        container(
            row![
                button(ar_center("تلاوة مستمرة").size(12))
                    .padding([6, 10])
                    .style(pill_button(p, self.settings.continuous_playback))
                    .on_press(Message::ToggleContinuousPlayback),
                Space::new().width(Length::Fill),
                ar_center(now_playing).size(13).color(p.text_muted),
                button(ar_center("⏹ إيقاف").size(13))
                    .padding([6, 12])
                    .style(pill_button(p, false))
                    .on_press(Message::StopAudio),
                button(ar_center(play_label).size(13))
                    .padding([6, 16])
                    .style(pill_button(p, self.player.is_playing()))
                    .on_press(Message::TogglePlayPause),
                Space::new().width(Length::Fill),
                reciter_picker,
                ar_text("القارئ:").size(13).color(p.text_muted),
            ]
            .spacing(10)
            .align_y(Vertical::Center)
            .padding([8, 16]),
        )
        .width(Length::Fill)
        .style(move |_| surface_box(p))
        .into()
    }
}
