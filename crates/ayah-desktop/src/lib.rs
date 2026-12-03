mod commands;

use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};

use ayah_core::assets::{
    locate_qcf_font, mushaf_line_image_path, user_data_dir, FONT_HAFS_SMART,
    FONT_NOTO_SANS_ARABIC, FONT_QURAN_NUMBERS, FONT_QURAN_TITLES,
};
use commands::AppState;
use tauri::http::{header, Request, Response, StatusCode};

/// Starts a tiny loopback HTTP/1.1 server on `127.0.0.1:0` with full `Range` (`206 Partial Content`)
/// support so WebKitGTK/GStreamer, WKWebView, and WebView2 can natively play & seek downloaded MP3s
/// (GStreamer cannot play custom URI schemes like `ayah://` inside `<audio>`).
fn start_local_audio_server(audio_cache_dir: PathBuf) -> u16 {
    let listener = match TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(_) => return 0,
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

    std::thread::Builder::new()
        .name("ayah-local-audio-http".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let dir = audio_cache_dir.clone();
                std::thread::spawn(move || {
                    let _ = handle_audio_http_conn(stream, &dir);
                });
            }
        })
        .ok();

    port
}

fn handle_audio_http_conn(mut stream: TcpStream, audio_cache_dir: &Path) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("");
    let path = raw_path.split('?').next().unwrap_or("");

    let mut range_header: Option<String> = None;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line)?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            }
        }
    }

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nConnection: close\r\n\r\n";
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }

    if method != "GET" && method != "HEAD" {
        stream.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    }

    let Some(rest) = path.strip_prefix("/audio-cache/") else {
        stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    };

    let mut segs = rest.split('/');
    let (Some(reciter_id), Some(file_name), None) = (segs.next(), segs.next(), segs.next()) else {
        stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    };

    if reciter_id.contains("..") || file_name.contains("..") || !file_name.ends_with(".mp3") {
        stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    }

    let file_path = audio_cache_dir.join(reciter_id).join(file_name);
    let Ok(mut file) = std::fs::File::open(&file_path) else {
        stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    };
    let total_len = file.metadata()?.len();

    let (status_line, start, end) =
        if let Some(range_str) = range_header.as_deref().and_then(|r| r.strip_prefix("bytes=")) {
            let mut rp = range_str.split('-');
            let s: u64 = rp.next().and_then(|v| v.trim().parse().ok()).unwrap_or(0);
            let e: u64 = rp
                .next()
                .and_then(|v| v.trim().parse().ok())
                .unwrap_or_else(|| total_len.saturating_sub(1))
                .min(total_len.saturating_sub(1));
            if s <= e && s < total_len {
                ("HTTP/1.1 206 Partial Content", s, e)
            } else {
                ("HTTP/1.1 200 OK", 0, total_len.saturating_sub(1))
            }
        } else {
            ("HTTP/1.1 200 OK", 0, total_len.saturating_sub(1))
        };

    let content_len = if total_len == 0 { 0 } else { end - start + 1 };
    let mut header_buf = format!(
        "{status_line}\r\n\
         Content-Type: audio/mpeg\r\n\
         Accept-Ranges: bytes\r\n\
         Content-Length: {content_len}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Connection: close\r\n"
    );
    if status_line.starts_with("HTTP/1.1 206") {
        header_buf.push_str(&format!("Content-Range: bytes {start}-{end}/{total_len}\r\n"));
    }
    header_buf.push_str("\r\n");
    stream.write_all(header_buf.as_bytes())?;

    if method == "HEAD" || content_len == 0 {
        return Ok(());
    }

    file.seek(SeekFrom::Start(start))?;
    let mut remaining = content_len;
    let mut buf = [0u8; 32 * 1024];
    while remaining > 0 {
        let to_read = (remaining as usize).min(buf.len());
        let n = file.read(&mut buf[..to_read])?;
        if n == 0 {
            break;
        }
        if stream.write_all(&buf[..n]).is_err() {
            break;
        }
        remaining -= n as u64;
    }

    Ok(())
}

fn serve_ayah_asset(
    assets_dir: &Path,
    data_dir: &Path,
    request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let trimmed = request.uri().path().trim_start_matches('/');

    // 1. Embedded fonts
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

    // 2. Per-page QCF v1/v2 WOFF2 vector fonts (`qcf-fonts/{v1|v2}/p{page}.woff2`)
    if let Some(rest) = trimmed.strip_prefix("qcf-fonts/") {
        let mut parts = rest.split('/');
        if let (Some(ver), Some(file_s), None) = (parts.next(), parts.next(), parts.next()) {
            if matches!(ver, "v1" | "v2") {
                if let Some(page_s) = file_s
                    .strip_prefix('p')
                    .and_then(|s| s.strip_suffix(".woff2"))
                {
                    if let Ok(page) = page_s.parse::<i32>() {
                        if (1..=604).contains(&page) {
                            if let Some(font_path) =
                                locate_qcf_font(assets_dir, data_dir, ver, page)
                            {
                                if let Ok(data) = std::fs::read(&font_path) {
                                    return Response::builder()
                                        .status(StatusCode::OK)
                                        .header(header::CONTENT_TYPE, "font/woff2")
                                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                                        .header(
                                            header::CACHE_CONTROL,
                                            "public, max-age=31536000, immutable",
                                        )
                                        .body(data)
                                        .unwrap();
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Mushaf line PNGs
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

pub fn run(context: tauri::Context) {
    let audio_cache_dir = user_data_dir().join("audio");
    let _ = std::fs::create_dir_all(&audio_cache_dir);
    let local_audio_port = start_local_audio_server(audio_cache_dir);

    let app_state = AppState::init(local_audio_port);
    let assets_dir = app_state.assets_dir.clone();
    let data_dir = app_state.data_dir.clone();

    let mut builder = tauri::Builder::default()
        .manage(app_state)
        .register_uri_scheme_protocol("ayah", move |_ctx, request| {
            serve_ayah_asset(&assets_dir, &data_dir, &request)
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_page,
            commands::get_qcf_page,
            commands::ensure_qcf_font,
            commands::get_qcf_cache_status,
            commands::download_all_qcf_fonts,
            commands::get_verse_by_ref,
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
        ]);

    #[cfg(debug_assertions)]
    {
        builder = builder.plugin(
            tauri_plugin_mcp_bridge::Builder::new()
                .bind_address("127.0.0.1")
                .build(),
        );
    }

    builder
        .run(context)
        .expect("error while running Ayah Desktop");
}
