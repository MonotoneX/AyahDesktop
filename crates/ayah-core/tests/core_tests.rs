use ayah_core::assets::locate_assets_dir;
use ayah_core::audio::AudioRepository;
use ayah_core::cdn::CdnClient;
use ayah_core::models::{
    AppSettings, BackupData, BackupFavorite, BackupNote, BookType, Bookmark, BookmarkColor,
    KhatmahPlan, MushafRenderMode, QcfVersion, ThemeMode, Timing, VerseHighlight,
};
use ayah_core::qcf_repo::QcfRepository;
use ayah_core::quran_repo::QuranRepository;
use ayah_core::tafsir_repo::TafsirRepository;
use ayah_core::user_repo::UserRepository;

#[test]
fn cdn_urls_match_android_apk() {
    let book = BookType {
        id: "ar-ibn-kathir".into(),
        date: "2024-04-21".into(),
        title: "تفسير ابن كثير".into(),
        subtitle: String::new(),
        is_concise: false,
        footnote_pattern: None,
        src: Some("b".into()),
    };
    assert_eq!(
        CdnClient::book_download_url(&book),
        "https://cdn.ayah.app/books/ar-ibn-kathir/ar-ibn-kathir-2024-04-21.db.zip"
    );
    assert_eq!(
        CdnClient::audio_track_url("husary", 2, 1),
        "https://audio.ayah.app/husary/002-1.mp3"
    );
    assert_eq!(
        CdnClient::audio_track_url("abdulsamad", 114, 2),
        "https://audio.ayah.app/abdulsamad/114-2.mp3"
    );
    assert_eq!(
        CdnClient::qcf_font_url(QcfVersion::V1, 1),
        "https://verses.quran.foundation/fonts/quran/hafs/v1/woff2/p1.woff2"
    );
    assert_eq!(
        CdnClient::qcf_font_url(QcfVersion::V2, 604),
        "https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/p604.woff2"
    );
}

#[test]
fn user_repo_persistence_and_backup_roundtrip() {
    let repo = UserRepository::open_in_memory().expect("in-memory user repo");

    // Favorites
    assert!(!repo.is_favorite(261).unwrap());
    assert!(repo.toggle_favorite(261).unwrap());
    assert!(repo.is_favorite(261).unwrap());
    assert_eq!(repo.list_favorites().unwrap().len(), 1);

    // Notes
    repo.save_note(261, "آية الكرسي - أعظم آية في كتاب الله")
        .unwrap();
    let note = repo.get_note(261).unwrap().expect("note saved");
    assert!(note.note.contains("آية الكرسي"));

    // Bookmarks
    let bm = Bookmark {
        color: BookmarkColor::Blue,
        name: "الورد اليومي".into(),
        verse_id: 261,
        page_number: 42,
        chapter_number: 2,
        verse_number: 255,
        timestamp: 1_700_000_000,
    };
    repo.set_bookmark(&bm).unwrap();
    let loaded_bms = repo.list_bookmarks().unwrap();
    assert_eq!(loaded_bms.len(), 1);
    assert_eq!(loaded_bms[0].page_number, 42);

    // Khatmah
    let mut plan = KhatmahPlan::new(30);
    assert_eq!(plan.next_wird_range(), (1, 20));
    plan.completed_days = 1;
    repo.save_khatmah(&plan).unwrap();
    let loaded_plan = repo.load_khatmah().unwrap().expect("khatmah saved");
    assert_eq!(loaded_plan.completed_days, 1);

    // Settings
    let mut settings = AppSettings::default();
    settings.last_page = 42;
    settings.theme = ThemeMode::Dark;
    repo.save_settings(&settings).unwrap();
    assert_eq!(repo.load_settings().unwrap().last_page, 42);

    // Backup JSON round-trip (compatible with Android `.ayah` files)
    let exported = repo.export_backup().unwrap();
    let json = serde_json::to_string(&exported).unwrap();
    let parsed: BackupData = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.favorites, vec![BackupFavorite { ayah_id: 261 }]);
    assert_eq!(
        parsed.notes,
        vec![BackupNote {
            ayah_id: 261,
            note: "آية الكرسي - أعظم آية في كتاب الله".into()
        }]
    );

    let repo2 = UserRepository::open_in_memory().unwrap();
    let (favs, notes) = repo2.import_backup(&parsed).unwrap();
    assert_eq!((favs, notes), (1, 1));
    assert!(repo2.is_favorite(261).unwrap());
}

#[test]
fn hit_test_and_audio_timing_lookup() {
    let highlights = vec![
        VerseHighlight {
            verse_id: 0,
            page_number: 1,
            line: 5,
            left_x: 0.24,
            right_x: 0.76,
        },
        VerseHighlight {
            verse_id: 1,
            page_number: 1,
            line: 6,
            left_x: 0.15,
            right_x: 0.85,
        },
    ];
    assert_eq!(QuranRepository::hit_test_verse(&highlights, 5, 0.5), Some(0));
    assert_eq!(QuranRepository::hit_test_verse(&highlights, 5, 0.1), None);
    assert_eq!(QuranRepository::hit_test_verse(&highlights, 6, 0.8), Some(1));

    let timings = vec![
        Timing {
            verse_id: 0,
            start_time: 0.0,
        },
        Timing {
            verse_id: 1,
            start_time: 4.5,
        },
        Timing {
            verse_id: 2,
            start_time: 9.2,
        },
    ];
    assert_eq!(AudioRepository::verse_at_position(&timings, 2.0), Some(0));
    assert_eq!(AudioRepository::verse_at_position(&timings, 5.0), Some(1));
    assert_eq!(AudioRepository::verse_at_position(&timings, 12.0), Some(2));
}

#[test]
fn bundled_databases_load_and_query_arabic_quran_and_tafsir() {
    let assets = locate_assets_dir();
    let quran_db = assets.join("databases/quran.db");
    if !quran_db.exists() {
        return; // Skip if assets haven't been extracted yet
    }

    let quran = QuranRepository::open(&quran_db).expect("open quran.db");
    let chapters = quran.list_chapters().unwrap();
    assert_eq!(chapters.len(), 114);
    assert_eq!(chapters[0].arabic_title, "الفاتحة");
    assert_eq!(chapters[113].arabic_title, "الناس");

    let parts = quran.list_parts().unwrap();
    assert_eq!(parts.len(), 30);

    let quarters = quran.list_quarters().unwrap();
    assert_eq!(quarters.len(), 240);

    let page1 = quran.get_page(1).unwrap();
    assert_eq!(page1.info.number, 1);
    assert_eq!(page1.verses.len(), 7);
    assert!(!page1.highlights.is_empty());

    // Search without tashkil
    let hits = quran.search_verses("الله لا اله الا هو الحي القيوم", 10).unwrap();
    assert!(!hits.is_empty());
    assert_eq!(hits[0].chapter_number, 2);
    assert_eq!(hits[0].verse_number, 255);

    // Tafsir
    let tmp = tempfile::tempdir().unwrap();
    let tafsir = TafsirRepository::new(assets.join("databases"), tmp.path().to_path_buf()).unwrap();
    assert!(tafsir.is_book_available("ar-mokhtasar"));
    let entries = tafsir.entries_for_verse("ar-mokhtasar", 0).unwrap();
    assert!(!entries.is_empty());

    // Audio DB
    let audio_db = assets.join("databases/audio.db");
    if audio_db.exists() {
        let audio = AudioRepository::open(&audio_db).unwrap();
        let reciters = audio.list_reciters().unwrap();
        assert!(!reciters.is_empty());
        let first_id = &reciters[0].reciter_id;
        let track = audio.get_track(first_id, 1).unwrap().expect("Fatiha track");
        let timings = audio.get_timings(&track.track_id).unwrap();
        assert!(!timings.is_empty());
    }

    // QCF v1/v2 DB
    let qcf_db = assets.join("databases/qcf.db");
    if qcf_db.exists() {
        let qcf = QcfRepository::open(&qcf_db).expect("open qcf.db");
        for ver in [QcfVersion::V1, QcfVersion::V2] {
            let p1 = qcf.get_page(ver, 1).unwrap();
            assert_eq!(p1.lines.len(), 8);
            assert_eq!(p1.lines[0].line_type, "surah_name");
            assert_eq!(p1.lines[0].chapter_number, Some(1));
            assert_eq!(p1.lines[1].line_type, "ayah");
            assert!(!p1.lines[1].words.is_empty());

            // Surah At-Tawbah (page 187) must NOT have a basmallah line
            let p187 = qcf.get_page(ver, 187).unwrap();
            assert_eq!(p187.lines[0].line_type, "surah_name");
            assert_eq!(p187.lines[0].chapter_number, Some(9));
            assert_eq!(p187.lines[1].line_type, "ayah");

            // Page 604 has 3 surah headers (112, 113, 114) and 3 basmallahs
            let p604 = qcf.get_page(ver, 604).unwrap();
            let headers = p604
                .lines
                .iter()
                .filter(|l| l.line_type == "surah_name")
                .count();
            let basmallahs = p604
                .lines
                .iter()
                .filter(|l| l.line_type == "basmallah")
                .count();
            assert_eq!(headers, 3);
            assert_eq!(basmallahs, 3);
        }
    }

    // Ensure new MushafRenderMode variants serialize cleanly
    let mode_json = serde_json::to_string(&MushafRenderMode::QcfV2).unwrap();
    assert_eq!(mode_json, "\"qcf_v2\"");
}
