use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OpenFlags};

use crate::models::{Reciter, Timing, Track};

/// Read-only repository backed by `assets/databases/audio.db`.
pub struct AudioRepository {
    conn: Connection,
}

impl AudioRepository {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        let path = db_path.as_ref();
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("Failed to open audio database at {}", path.display()))?;
        Ok(Self { conn })
    }

    /// Lists all public reciters ordered by Arabic title.
    pub fn list_reciters(&self) -> Result<Vec<Reciter>> {
        let mut stmt = self.conn.prepare(
            "SELECT reciter_id, is_private, category, ar_title, en_title,
                    ar_subtitle, en_subtitle, ar_info, en_info, searchable_text
             FROM reciters
             WHERE is_private = 0
             ORDER BY ar_title ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Reciter {
                reciter_id: row.get(0)?,
                is_private: row.get::<_, i32>(1)? != 0,
                category: row.get(2)?,
                ar_title: row.get(3)?,
                en_title: row.get(4)?,
                ar_subtitle: row.get(5)?,
                en_subtitle: row.get(6)?,
                ar_info: row.get(7)?,
                en_info: row.get(8)?,
                searchable_text: row.get(9)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Looks up a reciter's track metadata for a specific Surah.
    pub fn get_track(&self, reciter_id: &str, chapter_number: i32) -> Result<Option<Track>> {
        let mut stmt = self.conn.prepare(
            "SELECT track_id, reciter_id, chapter_number, version, start_time, end_time
             FROM tracks
             WHERE reciter_id = ?1 AND chapter_number = ?2
             LIMIT 1",
        )?;
        let mut rows = stmt.query_map(params![reciter_id, chapter_number], |row| {
            Ok(Track {
                track_id: row.get(0)?,
                reciter_id: row.get(1)?,
                chapter_number: row.get(2)?,
                version: row.get(3)?,
                start_time: row.get(4)?,
                end_time: row.get(5)?,
            })
        })?;
        match rows.next() {
            Some(r) => Ok(Some(r?)),
            None => Ok(None),
        }
    }

    /// Loads ordered verse start timestamps for a Surah track.
    pub fn get_timings(&self, track_id: &str) -> Result<Vec<Timing>> {
        let mut stmt = self.conn.prepare(
            "SELECT verse_id, start_time
             FROM timings
             WHERE track_id = ?1
             ORDER BY start_time ASC",
        )?;
        let rows = stmt.query_map([track_id], |row| {
            Ok(Timing {
                verse_id: row.get(0)?,
                start_time: row.get(1)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    /// Resolves which `verse_id` is currently being recited at `position_secs`.
    pub fn verse_at_position(timings: &[Timing], position_secs: f64) -> Option<i32> {
        let mut active = None;
        for t in timings {
            if t.start_time <= position_secs + 0.05 {
                active = Some(t.verse_id);
            } else {
                break;
            }
        }
        active
    }
}

enum AudioCommand {
    PlayFile { path: PathBuf, start_secs: f64 },
    Pause,
    Resume,
    Stop,
    Seek(f64),
}

/// Non-blocking cross-platform audio player.
/// Uses `rodio` natively on Windows/macOS (and Linux when `--features native-audio` is enabled),
/// with an automatic `ffplay` / `mpv` fallback on Linux systems without `libasound2-dev`.
pub struct AudioPlayer {
    tx: Sender<AudioCommand>,
    is_playing: Arc<AtomicBool>,
    is_finished: Arc<AtomicBool>,
    position_ms: Arc<AtomicU64>,
}

impl Default for AudioPlayer {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioPlayer {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel::<AudioCommand>();
        let is_playing = Arc::new(AtomicBool::new(false));
        let is_finished = Arc::new(AtomicBool::new(false));
        let position_ms = Arc::new(AtomicU64::new(0));

        let playing_flag = Arc::clone(&is_playing);
        let finished_flag = Arc::clone(&is_finished);
        let pos_ms = Arc::clone(&position_ms);

        std::thread::Builder::new()
            .name("ayah-audio".to_string())
            .spawn(move || {
                #[cfg(any(not(target_os = "linux"), feature = "native-audio"))]
                run_rodio_loop(rx, playing_flag, finished_flag, pos_ms);

                #[cfg(all(target_os = "linux", not(feature = "native-audio")))]
                run_process_fallback_loop(rx, playing_flag, finished_flag, pos_ms);
            })
            .ok();

        Self {
            tx,
            is_playing,
            is_finished,
            position_ms,
        }
    }

    pub fn play_file(&self, path: PathBuf, start_secs: f64) {
        let _ = self.tx.send(AudioCommand::PlayFile { path, start_secs });
    }

    pub fn pause(&self) {
        let _ = self.tx.send(AudioCommand::Pause);
    }

    pub fn resume(&self) {
        let _ = self.tx.send(AudioCommand::Resume);
    }

    pub fn stop(&self) {
        let _ = self.tx.send(AudioCommand::Stop);
    }

    pub fn seek(&self, secs: f64) {
        let _ = self.tx.send(AudioCommand::Seek(secs));
    }

    pub fn is_playing(&self) -> bool {
        self.is_playing.load(Ordering::Relaxed)
    }

    pub fn take_finished(&self) -> bool {
        self.is_finished.swap(false, Ordering::Relaxed)
    }

    pub fn position_secs(&self) -> f64 {
        self.position_ms.load(Ordering::Relaxed) as f64 / 1000.0
    }
}

#[cfg(any(not(target_os = "linux"), feature = "native-audio"))]
fn run_rodio_loop(
    rx: mpsc::Receiver<AudioCommand>,
    playing_flag: Arc<AtomicBool>,
    finished_flag: Arc<AtomicBool>,
    pos_ms: Arc<AtomicU64>,
) {
    use std::fs::File;
    use std::io::BufReader;

    let Ok((_stream, handle)) = rodio::OutputStream::try_default() else {
        while rx.recv().is_ok() {}
        return;
    };

    let mut sink: Option<rodio::Sink> = None;
    let mut had_track = false;

    loop {
        match rx.recv_timeout(Duration::from_millis(120)) {
            Ok(AudioCommand::PlayFile { path, start_secs }) => {
                if let Some(old) = sink.take() {
                    old.stop();
                }
                if let Ok(file) = File::open(&path) {
                    if let Ok(source) = rodio::Decoder::new(BufReader::new(file)) {
                        if let Ok(new_sink) = rodio::Sink::try_new(&handle) {
                            new_sink.append(source);
                            if start_secs > 0.05 {
                                let _ = new_sink.try_seek(Duration::from_secs_f64(start_secs));
                            }
                            new_sink.play();
                            pos_ms.store((start_secs * 1000.0) as u64, Ordering::Relaxed);
                            playing_flag.store(true, Ordering::Relaxed);
                            finished_flag.store(false, Ordering::Relaxed);
                            had_track = true;
                            sink = Some(new_sink);
                        }
                    }
                }
            }
            Ok(AudioCommand::Pause) => {
                if let Some(ref s) = sink {
                    s.pause();
                    playing_flag.store(false, Ordering::Relaxed);
                }
            }
            Ok(AudioCommand::Resume) => {
                if let Some(ref s) = sink {
                    s.play();
                    playing_flag.store(true, Ordering::Relaxed);
                }
            }
            Ok(AudioCommand::Stop) => {
                if let Some(s) = sink.take() {
                    s.stop();
                }
                had_track = false;
                playing_flag.store(false, Ordering::Relaxed);
                finished_flag.store(false, Ordering::Relaxed);
                pos_ms.store(0, Ordering::Relaxed);
            }
            Ok(AudioCommand::Seek(secs)) => {
                if let Some(ref s) = sink {
                    let _ = s.try_seek(Duration::from_secs_f64(secs.max(0.0)));
                    pos_ms.store((secs.max(0.0) * 1000.0) as u64, Ordering::Relaxed);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Some(ref s) = sink {
                    let current_ms = s.get_pos().as_millis() as u64;
                    pos_ms.store(current_ms, Ordering::Relaxed);
                    if s.empty() && had_track {
                        had_track = false;
                        playing_flag.store(false, Ordering::Relaxed);
                        finished_flag.store(true, Ordering::Relaxed);
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

#[cfg(all(target_os = "linux", not(feature = "native-audio")))]
fn spawn_external_player(path: &Path, start_secs: f64) -> Option<std::process::Child> {
    use std::process::{Command, Stdio};

    // Try ffplay first, then mpv
    let ffplay = Command::new("ffplay")
        .args([
            "-nodisp",
            "-autoexit",
            "-loglevel",
            "quiet",
            "-ss",
            &format!("{start_secs:.2}"),
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    if let Ok(child) = ffplay {
        return Some(child);
    }

    Command::new("mpv")
        .args([
            "--no-video",
            "--really-quiet",
            &format!("--start={start_secs:.2}"),
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()
}

#[cfg(all(target_os = "linux", not(feature = "native-audio")))]
fn run_process_fallback_loop(
    rx: mpsc::Receiver<AudioCommand>,
    playing_flag: Arc<AtomicBool>,
    finished_flag: Arc<AtomicBool>,
    pos_ms: Arc<AtomicU64>,
) {
    let mut child: Option<std::process::Child> = None;
    let mut current_path: Option<PathBuf> = None;
    let mut base_secs: f64 = 0.0;
    let mut started_at: Option<Instant> = None;

    let stop_child = |c: &mut Option<std::process::Child>| {
        if let Some(mut ch) = c.take() {
            let _ = ch.kill();
            let _ = ch.wait();
        }
    };

    loop {
        match rx.recv_timeout(Duration::from_millis(120)) {
            Ok(AudioCommand::PlayFile { path, start_secs }) => {
                stop_child(&mut child);
                base_secs = start_secs.max(0.0);
                current_path = Some(path.clone());
                child = spawn_external_player(&path, base_secs);
                started_at = Some(Instant::now());
                pos_ms.store((base_secs * 1000.0) as u64, Ordering::Relaxed);
                playing_flag.store(true, Ordering::Relaxed);
                finished_flag.store(false, Ordering::Relaxed);
            }
            Ok(AudioCommand::Pause) => {
                if let Some(t) = started_at.take() {
                    base_secs += t.elapsed().as_secs_f64();
                    pos_ms.store((base_secs * 1000.0) as u64, Ordering::Relaxed);
                }
                stop_child(&mut child);
                playing_flag.store(false, Ordering::Relaxed);
            }
            Ok(AudioCommand::Resume) => {
                if let Some(ref path) = current_path {
                    stop_child(&mut child);
                    child = spawn_external_player(path, base_secs);
                    started_at = Some(Instant::now());
                    playing_flag.store(true, Ordering::Relaxed);
                }
            }
            Ok(AudioCommand::Stop) => {
                stop_child(&mut child);
                current_path = None;
                base_secs = 0.0;
                started_at = None;
                playing_flag.store(false, Ordering::Relaxed);
                finished_flag.store(false, Ordering::Relaxed);
                pos_ms.store(0, Ordering::Relaxed);
            }
            Ok(AudioCommand::Seek(secs)) => {
                base_secs = secs.max(0.0);
                pos_ms.store((base_secs * 1000.0) as u64, Ordering::Relaxed);
                if playing_flag.load(Ordering::Relaxed) {
                    if let Some(ref path) = current_path {
                        stop_child(&mut child);
                        child = spawn_external_player(path, base_secs);
                        started_at = Some(Instant::now());
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Some(t) = started_at {
                    let cur = base_secs + t.elapsed().as_secs_f64();
                    pos_ms.store((cur * 1000.0) as u64, Ordering::Relaxed);
                }
                if let Some(ref mut ch) = child {
                    if let Ok(Some(_)) = ch.try_wait() {
                        child = None;
                        started_at = None;
                        playing_flag.store(false, Ordering::Relaxed);
                        finished_flag.store(true, Ordering::Relaxed);
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                stop_child(&mut child);
                break;
            }
        }
    }
}
