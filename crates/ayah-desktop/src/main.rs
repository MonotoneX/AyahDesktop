#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use ayah_core::assets::{
    mushaf_line_image_path, FONT_HAFS_SMART, FONT_NOTO_SANS_ARABIC, FONT_QURAN_NUMBERS,
    FONT_QURAN_TITLES,
};
use commands::AppState;
use tauri::http::{header, Response, StatusCode};

fn serve_ayah_asset(assets_dir: &std::path::Path, path: &str) -> Response<Vec<u8>> {
    let trimmed = path.trim_start_matches('/');

    // 1. Embedded fonts: ayah://localhost/fonts/<name>.ttf
    if let Some(font_name) = trimmed.strip_prefix("fonts/") {
        let bytes: Option<&'static [u8]> = match font_name {
            "NotoSansArabic.ttf" => Some(FONT_NOTO_SANS_ARABIC),
            "hafs_smart_08.ttf" => Some(FONT_HAFS_SMART),
            "quran_numbers.ttf" => Some(FONT_QURAN_NUMBERS),
            "quran_titles.ttf" => Some(FONT_QURAN_TITLES),
            _ => None,
        };
        if let Some(data) = bytes {
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "font/ttf")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                .body(data.to_vec())
                .unwrap();
        }
    }

    // 2. Mushaf line PNGs: ayah://localhost/quran-images/<page>/<line>.png
    if let Some(rest) = trimmed.strip_prefix("quran-images/") {
        let mut parts = rest.split('/');
        if let (Some(page_s), Some(file_s), None) = (parts.next(), parts.next(), parts.next()) {
            if let (Ok(page), Some(line_s)) = (page_s.parse::<i32>(), file_s.strip_suffix(".png")) {
                if let Ok(line) = line_s.parse::<i32>() {
                    if (1..=604).contains(&page) && (1..=15).contains(&line) {
                        let img_path = mushaf_line_image_path(assets_dir, page, line);
                        if let Ok(data) = std::fs::read(&img_path) {
                            return Response::builder()
                                .status(StatusCode::OK)
                                .header(header::CONTENT_TYPE, "image/png")
                                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                                .header(header::CACHE_CONTROL, "public, max-age=86400")
                                .body(data)
                                .unwrap();
                        }
                    }
                }
            }
        }
    }

    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain")
        .body(b"Not Found".to_vec())
        .unwrap()
}

fn main() {
    let app_state = AppState::init();
    let assets_dir = app_state.assets_dir.clone();

    tauri::Builder::default()
        .manage(app_state)
        .register_uri_scheme_protocol("ayah", move |_ctx, request| {
            serve_ayah_asset(&assets_dir, request.uri().path())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_page,
            commands::search_verses,
            commands::get_tafsir,
            commands::download_book,
            commands::get_audio_stream,
            commands::toggle_favorite,
            commands::set_bookmark,
            commands::remove_bookmark,
            commands::save_note,
            commands::delete_note,
            commands::start_khatmah,
            commands::complete_khatmah_day,
            commands::clear_khatmah,
            commands::save_settings,
            commands::export_backup,
            commands::import_backup,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ayah Desktop");
}
