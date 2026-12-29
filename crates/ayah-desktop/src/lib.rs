mod commands;

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use ayah_core::assets::{
    audio_cache_dir, king_fahd_1405_dir, king_fahd_1405_page_image_path, mushaf_line_image_path,
    FONT_HAFS_SMART, FONT_NOTO_SANS_ARABIC, FONT_QURAN_NUMBERS, FONT_QURAN_TITLES,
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

/// Bounded in-memory LRU cache of Mushaf PNG bytes (keyed by `(layout_tag, page, line)`).
/// `layout_tag = 0` for Ayah 15-line PNGs, `1` for King Fahd 1405H full-page PNGs.
struct PngLruCache {
    capacity: usize,
    tick: u64,
    entries: HashMap<(u8, i32, i32), (u64, Vec<u8>)>,
}

impl PngLruCache {
    fn new(capacity: usize) -> Self {
        Self {
            capacity,
            tick: 0,
            entries: HashMap::with_capacity(capacity),
        }
    }

    fn get(&mut self, key: (u8, i32, i32)) -> Option<Vec<u8>> {
        self.tick = self.tick.wrapping_add(1);
        let tick = self.tick;
        if let Some(entry) = self.entries.get_mut(&key) {
            entry.0 = tick;
            return Some(entry.1.clone());
        }
        None
    }

    fn insert(&mut self, key: (u8, i32, i32), data: Vec<u8>) {
        self.tick = self.tick.wrapping_add(1);
        let tick = self.tick;
        if self.entries.len() >= self.capacity && !self.entries.contains_key(&key) {
            if let Some(&evict_key) = self
                .entries
                .iter()
                .min_by_key(|(_, (t, _))| *t)
                .map(|(k, _)| k)
            {
                self.entries.remove(&evict_key);
            }
        }
        self.entries.insert(key, (tick, data));
    }
}

fn build_png_response(data: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "image/png")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::CACHE_CONTROL,
            "public, max-age=31536000, immutable",
        )
        .body(data)
        .unwrap()
}

fn not_found_response() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(b"Not Found".to_vec())
        .unwrap()
}

fn serve_ayah_asset_async(
    assets_dir: Arc<PathBuf>,
    king_fahd_dir: Arc<PathBuf>,
    png_cache: Arc<Mutex<PngLruCache>>,
    request: Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let trimmed = request.uri().path().trim_start_matches('/');

    // 1. Embedded fonts (static bytes — respond immediately)
    if let Some(font_name) = trimmed.strip_prefix("fonts/") {
        let bytes: Option<&'static [u8]> = match font_name {
            "NotoSansArabic.ttf" => Some(FONT_NOTO_SANS_ARABIC),
            "hafs_smart_08.ttf" => Some(FONT_HAFS_SMART),
            "quran_numbers.ttf" => Some(FONT_QURAN_NUMBERS),
            "quran_titles.ttf" => Some(FONT_QURAN_TITLES),
            _ => None,
        };
        if let Some(data) = bytes {
            responder.respond(
                Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "font/ttf")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(
                        header::CACHE_CONTROL,
                        "public, max-age=31536000, immutable",
                    )
                    .body(data.to_vec())
                    .unwrap(),
            );
            return;
        }
    }

    // 2. Ayah (King Abdullah) 15-line Mushaf PNGs
    if let Some(rest) = trimmed.strip_prefix("quran-images/") {
        let mut parts = rest.split('/');
        if let (Some(page_s), Some(file_s), None) = (parts.next(), parts.next(), parts.next()) {
            if let (Ok(page), Some(line_s)) = (page_s.parse::<i32>(), file_s.strip_suffix(".png")) {
                if let Ok(line) = line_s.parse::<i32>() {
                    if (1..=604).contains(&page) && (1..=15).contains(&line) {
                        if let Ok(mut cache) = png_cache.lock() {
                            if let Some(cached) = cache.get((0, page, line)) {
                                responder.respond(build_png_response(cached));
                                return;
                            }
                        }

                        tauri::async_runtime::spawn_blocking(move || {
                            let img_path = mushaf_line_image_path(&assets_dir, page, line);
                            match std::fs::read(&img_path) {
                                Ok(data) => {
                                    if let Ok(mut cache) = png_cache.lock() {
                                        cache.insert((0, page, line), data.clone());
                                    }
                                    responder.respond(build_png_response(data));
                                }
                                Err(_) => {
                                    responder.respond(not_found_response());
                                }
                            }
                        });
                        return;
                    }
                }
            }
        }
    }

    // 3. On-demand King Fahd 1405H full-page Mushaf PNGs
    if let Some(rest) = trimmed.strip_prefix("king-fahd-1405/") {
        if let Some(page_s) = rest.strip_suffix(".png") {
            if let Ok(page) = page_s.parse::<i32>() {
                if (1..=604).contains(&page) {
                    if let Ok(mut cache) = png_cache.lock() {
                        if let Some(cached) = cache.get((1, page, 0)) {
                            responder.respond(build_png_response(cached));
                            return;
                        }
                    }

                    tauri::async_runtime::spawn_blocking(move || {
                        let img_path = king_fahd_1405_page_image_path(&king_fahd_dir, page);
                        match std::fs::read(&img_path) {
                            Ok(data) => {
                                if let Ok(mut cache) = png_cache.lock() {
                                    cache.insert((1, page, 0), data.clone());
                                }
                                responder.respond(build_png_response(data));
                            }
                            Err(_) => {
                                responder.respond(not_found_response());
                            }
                        }
                    });
                    return;
                }
            }
        }
    }

    responder.respond(not_found_response());
}

pub fn run(context: tauri::Context) {
    let audio_dir = audio_cache_dir();
    let kf_dir = king_fahd_1405_dir();
    let local_audio_port = start_local_audio_server(audio_dir.clone());

    let app_state = AppState::init(audio_dir, kf_dir.clone(), local_audio_port);
    let assets_dir = Arc::new(app_state.assets_dir.clone());
    let king_fahd_dir_arc = Arc::new(kf_dir);
    let png_cache = Arc::new(Mutex::new(PngLruCache::new(450)));

    let mut builder = tauri::Builder::default()
        .manage(app_state)
        .plugin(tauri_plugin_process::init())
        .register_asynchronous_uri_scheme_protocol("ayah", move |_ctx, request, responder| {
            serve_ayah_asset_async(
                Arc::clone(&assets_dir),
                Arc::clone(&king_fahd_dir_arc),
                Arc::clone(&png_cache),
                request,
                responder,
            );
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_page,
            commands::get_pages,
            commands::get_verse_by_ref,
            commands::search_verses,
            commands::get_tafsir,
            commands::download_book,
            commands::get_mushaf_layout_status,
            commands::download_mushaf_layout,
            commands::set_mushaf_layout,
            commands::delete_mushaf_layout,
            commands::get_audio_download_status,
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

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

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
