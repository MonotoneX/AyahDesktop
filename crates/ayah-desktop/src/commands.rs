use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};

use ayah_core::assets::{locate_assets_dir, user_data_dir};
use ayah_core::audio::AudioRepository;
use ayah_core::cdn::CdnClient;
use ayah_core::models::{
    AppSettings, AudioStreamInfo, BackupData, BookCategory, BookEntry, Bookmark, BookmarkColor,
    Chapter, Favorite, KhatmahPlan, MushafPageData, Note, Part, Quarter, Reciter, SearchResult,
    Verse,
};
use ayah_core::quran_repo::QuranRepository;
use ayah_core::tafsir_repo::TafsirRepository;
use ayah_core::user_repo::UserRepository;
use serde::Serialize;
use tauri::State;

pub struct AppState {
    pub assets_dir: PathBuf,
    pub audio_cache_dir: PathBuf,
    pub local_audio_port: u16,
    pub quran: Arc<Mutex<Option<QuranRepository>>>,
    pub page_cache: Arc<RwLock<Vec<Option<Arc<MushafPageData>>>>>,
    pub tafsir: Arc<Mutex<TafsirRepository>>,
    pub audio: Arc<Mutex<Option<AudioRepository>>>,
    pub user: Arc<Mutex<UserRepository>>,
    pub cdn: CdnClient,
    pub startup_error: Option<String>,
}

impl AppState {
    pub fn init(audio_cache_dir: PathBuf, local_audio_port: u16) -> Self {
        let assets_dir = locate_assets_dir();
        let data_dir = user_data_dir();
        let books_dir = data_dir.join("books");
        let _ = std::fs::create_dir_all(&audio_cache_dir);
        let user_db_path = data_dir.join("user.db");

        let user = UserRepository::open(&user_db_path)
            .unwrap_or_else(|_| UserRepository::open_in_memory().expect("in-memory user db"));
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
        let audio = AudioRepository::open(assets_dir.join("databases/audio.db")).ok();

        Self {
            assets_dir,
            audio_cache_dir,
            local_audio_port,
            quran: Arc::new(Mutex::new(quran)),
            page_cache: Arc::new(RwLock::new(vec![None; 605])),
            tafsir: Arc::new(Mutex::new(tafsir)),
            audio: Arc::new(Mutex::new(audio)),
            user: Arc::new(Mutex::new(user)),
            cdn: CdnClient::new(),
            startup_error,
        }
    }
}

#[derive(Serialize)]
pub struct BookStatus {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub date: String,
    pub category_id: String,
    pub category_title: String,
    pub available: bool,
}

#[derive(Serialize)]
pub struct FavoriteWithVerse {
    pub favorite: Favorite,
    pub verse: Option<Verse>,
}

#[derive(Serialize)]
pub struct NoteWithVerse {
    pub note: Note,
    pub verse: Option<Verse>,
}

#[derive(Serialize)]
pub struct BootstrapPayload {
    pub startup_error: Option<String>,
    pub chapters: Vec<Chapter>,
    pub parts: Vec<Part>,
    pub quarters: Vec<Quarter>,
    pub reciters: Vec<Reciter>,
    pub book_categories: Vec<BookCategory>,
    pub books: Vec<BookStatus>,
    pub settings: AppSettings,
    pub bookmarks: Vec<Bookmark>,
    pub favorites: Vec<FavoriteWithVerse>,
    pub notes: Vec<NoteWithVerse>,
    pub khatmah: Option<KhatmahPlan>,
}

fn map_books(tafsir: &TafsirRepository) -> Vec<BookStatus> {
    tafsir
        .categories()
        .iter()
        .flat_map(|cat| {
            cat.books.iter().map(move |b| BookStatus {
                id: b.id.clone(),
                title: b.title.clone(),
                subtitle: b.subtitle.clone(),
                date: b.date.clone(),
                category_id: cat.id.clone(),
                category_title: cat.title.clone(),
                available: tafsir.is_book_available(&b.id),
            })
        })
        .collect()
}

fn load_favorites_with_verses(
    user: &UserRepository,
    quran: Option<&QuranRepository>,
) -> Vec<FavoriteWithVerse> {
    let favs = user.list_favorites().unwrap_or_default();
    favs.into_iter()
        .map(|favorite| {
            let verse = quran.and_then(|q| q.get_verse(favorite.ayah_id).ok().flatten());
            FavoriteWithVerse { favorite, verse }
        })
        .collect()
}

fn load_notes_with_verses(
    user: &UserRepository,
    quran: Option<&QuranRepository>,
) -> Vec<NoteWithVerse> {
    let notes = user.list_notes().unwrap_or_default();
    notes
        .into_iter()
        .map(|note| {
            let verse = quran.and_then(|q| q.get_verse(note.ayah_id).ok().flatten());
            NoteWithVerse { note, verse }
        })
        .collect()
}

#[tauri::command]
pub fn get_bootstrap(state: State<'_, AppState>) -> Result<BootstrapPayload, String> {
    let quran_guard = state.quran.lock().map_err(|e| e.to_string())?;
    let tafsir_guard = state.tafsir.lock().map_err(|e| e.to_string())?;
    let audio_guard = state.audio.lock().map_err(|e| e.to_string())?;
    let user_guard = state.user.lock().map_err(|e| e.to_string())?;

    let chapters = quran_guard
        .as_ref()
        .and_then(|q| q.list_chapters().ok())
        .unwrap_or_default();
    let parts = quran_guard
        .as_ref()
        .and_then(|q| q.list_parts().ok())
        .unwrap_or_default();
    let quarters = quran_guard
        .as_ref()
        .and_then(|q| q.list_quarters().ok())
        .unwrap_or_default();
    let reciters = audio_guard
        .as_ref()
        .and_then(|a| a.list_reciters().ok())
        .unwrap_or_default();

    let mut settings = user_guard.load_settings().unwrap_or_default();
    if !reciters
        .iter()
        .any(|r| r.reciter_id == settings.selected_reciter_id)
    {
        if let Some(first) = reciters.first() {
            settings.selected_reciter_id = first.reciter_id.clone();
        }
    }

    let bookmarks = user_guard.list_bookmarks().unwrap_or_default();
    let favorites = load_favorites_with_verses(&user_guard, quran_guard.as_ref());
    let notes = load_notes_with_verses(&user_guard, quran_guard.as_ref());
    let khatmah = user_guard.load_khatmah().unwrap_or(None);

    Ok(BootstrapPayload {
        startup_error: state.startup_error.clone(),
        chapters,
        parts,
        quarters,
        reciters,
        book_categories: tafsir_guard.categories().to_vec(),
        books: map_books(&tafsir_guard),
        settings,
        bookmarks,
        favorites,
        notes,
        khatmah,
    })
}

#[tauri::command]
pub async fn get_page(
    page_number: i32,
    state: State<'_, AppState>,
) -> Result<MushafPageData, String> {
    let page_num = page_number.clamp(1, 604) as usize;
    if let Ok(cache) = state.page_cache.read() {
        if let Some(cached) = &cache[page_num] {
            return Ok((**cached).clone());
        }
    }

    let quran_arc = Arc::clone(&state.quran);
    let cache_arc = Arc::clone(&state.page_cache);
    tokio::task::spawn_blocking(move || {
        let quran_guard = quran_arc.lock().map_err(|e| e.to_string())?;
        let quran = quran_guard
            .as_ref()
            .ok_or_else(|| "قاعدة بيانات القرآن غير متوفرة".to_string())?;
        let data = quran.get_page(page_num as i32).map_err(|e| e.to_string())?;
        if let Ok(mut cache) = cache_arc.write() {
            cache[page_num] = Some(Arc::new(data.clone()));
        }
        Ok(data)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_pages(
    page_numbers: Vec<i32>,
    state: State<'_, AppState>,
) -> Result<Vec<MushafPageData>, String> {
    let clamped: Vec<usize> = page_numbers
        .into_iter()
        .map(|p| p.clamp(1, 604) as usize)
        .collect();
    if clamped.is_empty() {
        return Ok(Vec::new());
    }

    let mut missing = Vec::new();
    let mut results: Vec<Option<Arc<MushafPageData>>> = Vec::with_capacity(clamped.len());
    {
        let cache = state.page_cache.read().map_err(|e| e.to_string())?;
        for &p in &clamped {
            if let Some(cached) = &cache[p] {
                results.push(Some(Arc::clone(cached)));
            } else {
                results.push(None);
                if !missing.contains(&p) {
                    missing.push(p);
                }
            }
        }
    }

    if missing.is_empty() {
        return Ok(results
            .into_iter()
            .flatten()
            .map(|arc| (*arc).clone())
            .collect());
    }

    let quran_arc = Arc::clone(&state.quran);
    let cache_arc = Arc::clone(&state.page_cache);
    tokio::task::spawn_blocking(move || {
        let mut loaded = Vec::with_capacity(missing.len());
        {
            let quran_guard = quran_arc.lock().map_err(|e| e.to_string())?;
            let quran = quran_guard
                .as_ref()
                .ok_or_else(|| "قاعدة بيانات القرآن غير متوفرة".to_string())?;
            for &p in &missing {
                let data = quran.get_page(p as i32).map_err(|e| e.to_string())?;
                loaded.push((p, Arc::new(data)));
            }
        }
        let mut cache = cache_arc.write().map_err(|e| e.to_string())?;
        for (p, arc) in loaded {
            cache[p] = Some(arc);
        }
        let mut out = Vec::with_capacity(clamped.len());
        for &p in &clamped {
            if let Some(arc) = &cache[p] {
                out.push((**arc).clone());
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_verse_by_ref(
    chapter_number: i32,
    verse_number: i32,
    state: State<'_, AppState>,
) -> Result<Option<Verse>, String> {
    let quran_guard = state.quran.lock().map_err(|e| e.to_string())?;
    let quran = quran_guard
        .as_ref()
        .ok_or_else(|| "قاعدة بيانات القرآن غير متوفرة".to_string())?;
    quran
        .get_verse_by_ref(chapter_number, verse_number)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_verses(
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<SearchResult>, String> {
    let quran_guard = state.quran.lock().map_err(|e| e.to_string())?;
    let Some(quran) = quran_guard.as_ref() else {
        return Ok(Vec::new());
    };
    quran
        .search_verses(&query, limit.unwrap_or(80))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_tafsir(
    book_id: String,
    verse_id: Option<i32>,
    page_number: i32,
    state: State<'_, AppState>,
) -> Result<Vec<BookEntry>, String> {
    let tafsir_arc = Arc::clone(&state.tafsir);
    tokio::task::spawn_blocking(move || {
        let tafsir = tafsir_arc.lock().map_err(|e| e.to_string())?;
        if let Some(vid) = verse_id {
            tafsir
                .entries_for_verse(&book_id, vid)
                .map_err(|e| e.to_string())
        } else {
            tafsir
                .entries_for_page(&book_id, page_number)
                .map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn download_book(
    book_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BookStatus>, String> {
    let (book, dest_dir) = {
        let tafsir = state.tafsir.lock().map_err(|e| e.to_string())?;
        let book = tafsir
            .find_book(&book_id)
            .cloned()
            .ok_or_else(|| "الكتاب غير موجود في الفهرس".to_string())?;
        let dest_dir = tafsir.downloaded_books_dir().to_path_buf();
        (book, dest_dir)
    };

    state
        .cdn
        .download_book(&book, &dest_dir)
        .await
        .map_err(|e| format!("فشل تحميل الكتاب: {e}"))?;

    let tafsir = state.tafsir.lock().map_err(|e| e.to_string())?;
    Ok(map_books(&tafsir))
}

#[tauri::command]
pub async fn get_audio_download_status(
    reciter_id: String,
    chapter_number: i32,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let audio_arc = Arc::clone(&state.audio);
    let cache_dir = state.audio_cache_dir.clone();
    tokio::task::spawn_blocking(move || {
        let audio_guard = audio_arc.lock().map_err(|e| e.to_string())?;
        let Some(audio) = audio_guard.as_ref() else {
            return Ok(false);
        };
        let Some(track) = audio
            .get_track(&reciter_id, chapter_number)
            .map_err(|e| e.to_string())?
        else {
            return Ok(false);
        };
        let file_name = CdnClient::audio_track_filename(chapter_number, track.version);
        Ok(cache_dir.join(&reciter_id).join(&file_name).exists())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_audio_stream(
    reciter_id: String,
    chapter_number: i32,
    state: State<'_, AppState>,
) -> Result<AudioStreamInfo, String> {
    let audio_arc = Arc::clone(&state.audio);
    let cache_dir = state.audio_cache_dir.clone();
    let local_audio_port = state.local_audio_port;
    tokio::task::spawn_blocking(move || {
        let audio_guard = audio_arc.lock().map_err(|e| e.to_string())?;
        let audio = audio_guard
            .as_ref()
            .ok_or_else(|| "قاعدة بيانات الصوتيات غير متوفرة".to_string())?;
        let track = audio
            .get_track(&reciter_id, chapter_number)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "لا يتوفر تسجيل لهذه السورة للقارئ المختار".to_string())?;
        let timings = audio
            .get_timings(&track.track_id)
            .map_err(|e| e.to_string())?;
        let file_name = CdnClient::audio_track_filename(chapter_number, track.version);
        let stream_url = CdnClient::audio_track_url(&reciter_id, chapter_number, track.version);
        let local_file = cache_dir.join(&reciter_id).join(&file_name);
        let is_downloaded = local_file.exists();
        let local_path_url = if is_downloaded {
            Some(format!(
                "http://127.0.0.1:{local_audio_port}/audio-cache/{reciter_id}/{file_name}"
            ))
        } else {
            None
        };
        Ok(AudioStreamInfo {
            stream_url,
            local_path_url,
            is_downloaded,
            track,
            timings,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn download_chapter_audio(
    reciter_id: String,
    chapter_number: i32,
    state: State<'_, AppState>,
) -> Result<AudioStreamInfo, String> {
    let (track, timings) = {
        let audio_guard = state.audio.lock().map_err(|e| e.to_string())?;
        let audio = audio_guard
            .as_ref()
            .ok_or_else(|| "قاعدة بيانات الصوتيات غير متوفرة".to_string())?;
        let track = audio
            .get_track(&reciter_id, chapter_number)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "لا يتوفر تسجيل لهذه السورة للقارئ المختار".to_string())?;
        let timings = audio
            .get_timings(&track.track_id)
            .map_err(|e| e.to_string())?;
        (track, timings)
    };

    state
        .cdn
        .ensure_audio_cached(
            &reciter_id,
            chapter_number,
            track.version,
            &state.audio_cache_dir,
        )
        .await
        .map_err(|e| format!("فشل تحميل السورة: {e}"))?;

    let file_name = CdnClient::audio_track_filename(chapter_number, track.version);
    let stream_url = CdnClient::audio_track_url(&reciter_id, chapter_number, track.version);
    let local_path_url = Some(format!(
        "http://127.0.0.1:{}/audio-cache/{reciter_id}/{file_name}",
        state.local_audio_port
    ));
    Ok(AudioStreamInfo {
        stream_url,
        local_path_url,
        is_downloaded: true,
        track,
        timings,
    })
}

#[tauri::command]
pub fn toggle_favorite(
    ayah_id: i32,
    state: State<'_, AppState>,
) -> Result<Vec<FavoriteWithVerse>, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    let quran = state.quran.lock().map_err(|e| e.to_string())?;
    user.toggle_favorite(ayah_id).map_err(|e| e.to_string())?;
    Ok(load_favorites_with_verses(&user, quran.as_ref()))
}

#[tauri::command]
pub fn set_bookmark(
    color: String,
    verse_id: i32,
    page_number: i32,
    chapter_number: i32,
    verse_number: i32,
    state: State<'_, AppState>,
) -> Result<Vec<Bookmark>, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    let c = BookmarkColor::from_str(&color);
    let bm = Bookmark {
        color: c,
        name: c.arabic_name().to_string(),
        verse_id,
        page_number,
        chapter_number,
        verse_number,
        timestamp: chrono::Utc::now().timestamp(),
    };
    user.set_bookmark(&bm).map_err(|e| e.to_string())?;
    user.list_bookmarks().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_bookmark(
    color: String,
    state: State<'_, AppState>,
) -> Result<Vec<Bookmark>, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    user.remove_bookmark(BookmarkColor::from_str(&color))
        .map_err(|e| e.to_string())?;
    user.list_bookmarks().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_note(
    ayah_id: i32,
    text: String,
    state: State<'_, AppState>,
) -> Result<Vec<NoteWithVerse>, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    let quran = state.quran.lock().map_err(|e| e.to_string())?;
    user.save_note(ayah_id, &text).map_err(|e| e.to_string())?;
    Ok(load_notes_with_verses(&user, quran.as_ref()))
}

#[tauri::command]
pub fn delete_note(
    ayah_id: i32,
    state: State<'_, AppState>,
) -> Result<Vec<NoteWithVerse>, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    let quran = state.quran.lock().map_err(|e| e.to_string())?;
    user.delete_note(ayah_id).map_err(|e| e.to_string())?;
    Ok(load_notes_with_verses(&user, quran.as_ref()))
}

#[tauri::command]
pub fn start_khatmah(
    days: i32,
    state: State<'_, AppState>,
) -> Result<KhatmahPlan, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    let plan = KhatmahPlan::new(days);
    user.save_khatmah(&plan).map_err(|e| e.to_string())?;
    Ok(plan)
}

#[tauri::command]
pub fn complete_khatmah_day(
    state: State<'_, AppState>,
) -> Result<Option<KhatmahPlan>, String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    let Some(mut plan) = user.load_khatmah().map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    plan.completed_days = (plan.completed_days + 1).min(plan.total_days);
    let (next_start, _) = plan.next_wird_range();
    plan.current_page = next_start;
    plan.updated_at = chrono::Utc::now().timestamp();
    user.save_khatmah(&plan).map_err(|e| e.to_string())?;
    Ok(Some(plan))
}

#[tauri::command]
pub fn clear_khatmah(state: State<'_, AppState>) -> Result<(), String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    user.clear_khatmah().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_settings(
    settings: AppSettings,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let user = state.user.lock().map_err(|e| e.to_string())?;
    user.save_settings(&settings).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_backup(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let json = {
        let user = state.user.lock().map_err(|e| e.to_string())?;
        let data = user.export_backup().map_err(|e| e.to_string())?;
        serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?
    };

    let dialog = rfd::AsyncFileDialog::new()
        .set_file_name("backup.ayah")
        .add_filter("Ayah Backup", &["ayah", "json"])
        .save_file()
        .await;

    let Some(file) = dialog else {
        return Ok(None);
    };

    tokio::fs::write(file.path(), json)
        .await
        .map_err(|e| format!("فشل حفظ النسخة الاحتياطية: {e}"))?;
    Ok(Some("تم تصدير النسخة الاحتياطية (.ayah) بنجاح".to_string()))
}

#[derive(Serialize)]
pub struct ImportBackupResult {
    pub message: String,
    pub favorites: Vec<FavoriteWithVerse>,
    pub notes: Vec<NoteWithVerse>,
}

#[tauri::command]
pub async fn import_backup(
    state: State<'_, AppState>,
) -> Result<Option<ImportBackupResult>, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .add_filter("Ayah Backup", &["ayah", "json"])
        .pick_file()
        .await;

    let Some(file) = dialog else {
        return Ok(None);
    };

    let raw = tokio::fs::read_to_string(file.path())
        .await
        .map_err(|e| format!("تعذر قراءة الملف: {e}"))?;
    let parsed: BackupData =
        serde_json::from_str(&raw).map_err(|e| format!("تنسيق الملف غير صالح: {e}"))?;

    let user = state.user.lock().map_err(|e| e.to_string())?;
    let quran = state.quran.lock().map_err(|e| e.to_string())?;
    let (favs, notes) = user.import_backup(&parsed).map_err(|e| e.to_string())?;

    Ok(Some(ImportBackupResult {
        message: format!("تم استيراد {favs} مفضلة و {notes} ملاحظة بنجاح"),
        favorites: load_favorites_with_verses(&user, quran.as_ref()),
        notes: load_notes_with_verses(&user, quran.as_ref()),
    }))
}
