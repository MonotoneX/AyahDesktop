#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use ayah_core::assets::{
    mushaf_line_image_path, FONT_HAFS_SMART, FONT_NOTO_SANS_ARABIC, FONT_QURAN_NUMBERS,
    FONT_QURAN_TITLES,
};
use commands::AppState;
use tauri::http::{header, Request, Response, StatusCode};

fn serve_mp3_with_range(file_path: &Path, range_header: Option<&str>) -> Response<Vec<u8>> {
    let Ok(mut file) = std::fs::File::open(file_path) else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(b"Audio file not found".to_vec())
            .unwrap();
    };
    let Ok(meta) = file.metadata() else {
        return Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .body(Vec::new())
            .unwrap();
    };
    let total_len = meta.len();

    if let Some(range_str) = range_header.and_then(|r| r.strip_prefix("bytes=")) {
        let mut parts = range_str.split('-');
        let start: u64 = parts
            .next()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0);
        let end: u64 = parts
            .next()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or_else(|| total_len.saturating_sub(1))
            .min(total_len.saturating_sub(1));

        if start <= end && start < total_len {
            let chunk_len = (end - start + 1) as usize;
            let mut buf = vec![0u8; chunk_len];
            if file.seek(SeekFrom::Start(start)).is_ok() && file.read_exact(&mut buf).is_ok() {
                return Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_TYPE, "audio/mpeg")
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total_len}"),
                    )
                    .header(header::CONTENT_LENGTH, chunk_len.to_string())
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(buf)
                    .unwrap();
            }
        }
    }

    let mut buf = Vec::with_capacity(total_len as usize);
    let _ = file.read_to_end(&mut buf);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "audio/mpeg")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(buf)
        .unwrap()
}

fn serve_ayah_asset(
    assets_dir: &Path,
    audio_cache_dir: &Path,
    request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let trimmed = request.uri().path().trim_start_matches('/');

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

    // 3. Cached local audio MP3s with HTTP Range support:
    //    ayah://localhost/audio-cache/<reciter_id>/<chapter>_<version>.mp3
    if let Some(rest) = trimmed.strip_prefix("audio-cache/") {
        let mut parts = rest.split('/');
        if let (Some(reciter_id), Some(file_name), None) =
            (parts.next(), parts.next(), parts.next())
        {
            if !reciter_id.contains("..")
                && !file_name.contains("..")
                && file_name.ends_with(".mp3")
            {
                let file_path = audio_cache_dir.join(reciter_id).join(file_name);
                let range_hdr = request
                    .headers()
                    .get(header::RANGE)
                    .and_then(|v| v.to_str().ok());
                return serve_mp3_with_range(&file_path, range_hdr);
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
    let audio_cache_dir = app_state.audio_cache_dir.clone();

    tauri::Builder::default()
        .manage(app_state)
        .register_uri_scheme_protocol("ayah", move |_ctx, request| {
            serve_ayah_asset(&assets_dir, &audio_cache_dir, &request)
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_page,
            commands::search_verses,
            commands::get_tafsir,
            commands::download_book,
            commands::get_audio_stream,
            commands::download_chapter_audio,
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
