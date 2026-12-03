use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

use ayah_core::assets::{
    count_cached_qcf_fonts, locate_assets_dir, locate_qcf_font, user_data_dir,
};
use ayah_core::audio::AudioRepository;
use ayah_core::cdn::CdnClient;
use ayah_core::models::{
    AppSettings, AudioStreamInfo, BackupData, BookCategory, BookEntry, Bookmark, BookmarkColor,
    Chapter, Favorite, KhatmahPlan, MushafPageData, Note, Part, QcfCacheStatus, QcfPageData,
    QcfVersion, Quarter, Reciter, SearchResult, Verse,
};
use ayah_core::qcf_repo::QcfRepository;
use ayah_core::quran_repo::QuranRepository;
use ayah_core::tafsir_repo::TafsirRepository;
use ayah_core::user_repo::UserRepository;
use serde::Serialize;
use tauri::{Emitter, State};

pub struct AppState {
    pub assets_dir: PathBuf,
    pub data_dir: PathBuf,
    pub audio_cache_dir: PathBuf,
    pub qcf_cache_dir: PathBuf,
    pub local_audio_port: u16,
    pub quran: Mutex<Option<QuranRepository>>,
    pub qcf: Mutex<Option<QcfRepository>>,
    pub tafsir: Mutex<TafsirRepository>,
    pub audio: Mutex<Option<AudioRepository>>,
    pub user: Mutex<UserRepository>,
    pub cdn: CdnClient,
    pub startup_error: Option<String>,
}

impl AppState {
    pub fn init(local_audio_port: u16) -> Self {
        let assets_dir = locate_assets_dir();
        let data_dir = user_data_dir();
        let books_dir = data_dir.join("books");
        let audio_cache_dir = data_dir.join("audio");
        let qcf_cache_dir = data_dir.join("qcf-fonts");
        let _ = std::fs::create_dir_all(&audio_cache_dir);
        let _ = std::fs::create_dir_all(&qcf_cache_dir);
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
        let qcf = QcfRepository::open(assets_dir.join("databases/qcf.db")).ok();
        let audio = AudioRepository::open(assets_dir.join("databases/audio.db")).ok();

        Self {
            assets_dir,
            data_dir,
            audio_cache_dir,
            qcf_cache_dir,
            local_audio_port,
            quran: Mutex::new(quran),
            qcf: Mutex::new(qcf),
            tafsir: Mutex::new(tafsir),
            audio: Mutex::new(audio),
            user: Mutex::new(user),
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
pub fn get_page(page_number: i32, state: State<'_, AppState>) -> Result<MushafPageData, String> {
    let quran_guard = state.quran.lock().map_err(|e| e.to_string())?;
    let quran = quran_guard
        .as_ref()
        .ok_or_else(|| "قاعدة بيانات القرآن غير متوفرة".to_string())?;
    quran.get_page(page_number).map_err(|e| e.to_string())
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
pub fn get_tafsir(
    book_id: String,
    verse_id: Option<i32>,
    page_number: i32,
    state: State<'_, AppState>,
) -> Result<Vec<BookEntry>, String> {
    let tafsir = state.tafsir.lock().map_err(|e| e.to_string())?;
    if let Some(vid) = verse_id {
        tafsir
            .entries_for_verse(&book_id, vid)
            .map_err(|e| e.to_string())
    } else {
        tafsir
            .entries_for_page(&book_id, page_number)
            .map_err(|e| e.to_string())
    }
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
pub fn get_audio_stream(
    reciter_id: String,
    chapter_number: i32,
    state: State<'_, AppState>,
) -> Result<AudioStreamInfo, String> {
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
    let stream_url = CdnClient::audio_track_url(&reciter_id, chapter_number, track.version);
    let local_file = state
        .audio_cache_dir
        .join(&reciter_id)
        .join(format!("{chapter_number:03}_{}.mp3", track.version));
    let is_downloaded = local_file.exists();
    let local_path_url = if is_downloaded {
        Some(format!(
            "http://127.0.0.1:{}/audio-cache/{reciter_id}/{chapter_number:03}_{}.mp3",
            state.local_audio_port, track.version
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

    let stream_url = CdnClient::audio_track_url(&reciter_id, chapter_number, track.version);
    let local_path_url = Some(format!(
        "http://127.0.0.1:{}/audio-cache/{reciter_id}/{chapter_number:03}_{}.mp3",
        state.local_audio_port, track.version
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

#[tauri::command]
pub fn get_qcf_page(
    version: String,
    page_number: i32,
    state: State<'_, AppState>,
) -> Result<QcfPageData, String> {
    let ver = QcfVersion::parse(&version)
        .ok_or_else(|| format!("إصدار خط QCF غير صالح: {version}"))?;
    let qcf_guard = state.qcf.lock().map_err(|e| e.to_string())?;
    let qcf = qcf_guard
        .as_ref()
        .ok_or_else(|| "قاعدة بيانات خطوط المصحف المتجهة (qcf.db) غير متوفرة".to_string())?;
    qcf.get_page(ver, page_number).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ensure_qcf_font(
    version: String,
    page_number: i32,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let ver = QcfVersion::parse(&version)
        .ok_or_else(|| format!("إصدار خط QCF غير صالح: {version}"))?;
    let page = page_number.clamp(1, 604);

    if locate_qcf_font(&state.assets_dir, &state.data_dir, ver.as_str(), page).is_some() {
        return Ok(true);
    }

    let cdn = state.cdn.clone();
    let cache_dir = state.qcf_cache_dir.clone();
    cdn.ensure_qcf_font_cached(ver, page, &cache_dir)
        .await
        .map_err(|e| format!("فشل تحميل خط الصفحة {page}: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn get_qcf_cache_status(state: State<'_, AppState>) -> Result<QcfCacheStatus, String> {
    let db_available = state
        .qcf
        .lock()
        .map_err(|e| e.to_string())?
        .is_some();
    Ok(QcfCacheStatus {
        v1_cached: count_cached_qcf_fonts(&state.assets_dir, &state.data_dir, "v1"),
        v2_cached: count_cached_qcf_fonts(&state.assets_dir, &state.data_dir, "v2"),
        total_pages: 604,
        db_available,
    })
}

#[derive(Clone, Serialize)]
pub struct QcfDownloadProgress {
    pub version: String,
    pub completed: usize,
    pub total: usize,
}

#[tauri::command]
pub async fn download_all_qcf_fonts(
    version: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<QcfCacheStatus, String> {
    let ver = QcfVersion::parse(&version)
        .ok_or_else(|| format!("إصدار خط QCF غير صالح: {version}"))?;
    let ver_str = ver.as_str().to_string();

    let missing: Vec<i32> = (1..=604)
        .filter(|&p| locate_qcf_font(&state.assets_dir, &state.data_dir, &ver_str, p).is_none())
        .collect();

    let already = 604usize.saturating_sub(missing.len());
    let completed = Arc::new(AtomicUsize::new(already));
    let _ = app.emit(
        "qcf-download-progress",
        QcfDownloadProgress {
            version: ver_str.clone(),
            completed: already,
            total: 604,
        },
    );

    if !missing.is_empty() {
        let sem = Arc::new(tokio::sync::Semaphore::new(8));
        let mut handles = Vec::with_capacity(missing.len());
        for page in missing {
            let sem_clone = Arc::clone(&sem);
            let cdn = state.cdn.clone();
            let cache_dir = state.qcf_cache_dir.clone();
            let completed_clone = Arc::clone(&completed);
            let app_clone = app.clone();
            let ver_s = ver_str.clone();
            handles.push(tokio::spawn(async move {
                let _permit = sem_clone.acquire_owned().await.map_err(|e| e.to_string())?;
                cdn.ensure_qcf_font_cached(ver, page, &cache_dir)
                    .await
                    .map_err(|e| format!("فشل تحميل خط الصفحة {page}: {e}"))?;
                let done = completed_clone.fetch_add(1, Ordering::Relaxed) + 1;
                if done % 4 == 0 || done == 604 {
                    let _ = app_clone.emit(
                        "qcf-download-progress",
                        QcfDownloadProgress {
                            version: ver_s,
                            completed: done,
                            total: 604,
                        },
                    );
                }
                Ok::<(), String>(())
            }));
        }

        let mut first_err: Option<String> = None;
        for h in handles {
            match h.await {
                Ok(Ok(())) => {}
                Ok(Err(e)) if first_err.is_none() => first_err = Some(e),
                Err(e) if first_err.is_none() => first_err = Some(e.to_string()),
                _ => {}
            }
        }
        if let Some(err) = first_err {
            return Err(err);
        }
    }

    get_qcf_cache_status(state)
}
