use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::db::{BookSourceRecord, NewBookInput, WatchedFolderRecord};
use crate::formats::comic::{inspect_comic_archive, ComicMetadata};
use crate::formats::epub_sample::write_security_test_epub;
use crate::fs_platform::desktop::DesktopStorage;
use crate::fs_platform::{FolderEntry, PlatformStorage};
use crate::security::html_sanitizer::sanitize_markup;
use crate::AppState;

/// Calcula hash rápido BLAKE3 (primeiros 64 KB + últimos 64 KB + tamanho total).
/// Na Fase 1, colisões desse hash rápido disparam o hash completo do arquivo.
fn fast_file_hash(path: &Path) -> Result<(String, u64), String> {
    let mut file = File::open(path).map_err(|e| format!("Falha ao abrir arquivo: {e}"))?;
    let size = file.seek(SeekFrom::End(0)).map_err(|e| e.to_string())?;
    let mut hasher = blake3::Hasher::new();
    hasher.update(&size.to_le_bytes());

    const CHUNK: u64 = 64 * 1024;
    let mut buf = vec![0u8; CHUNK.min(size) as usize];
    file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let n = file.read(&mut buf).map_err(|e| e.to_string())?;
    hasher.update(&buf[..n]);

    if size > CHUNK {
        let tail_start = size.saturating_sub(CHUNK);
        file.seek(SeekFrom::Start(tail_start))
            .map_err(|e| e.to_string())?;
        let m = file.read(&mut buf).map_err(|e| e.to_string())?;
        hasher.update(&buf[..m]);
    }

    Ok((hasher.finalize().to_hex().to_string(), size))
}

fn infer_media_and_layout(format: &str, is_manga: bool) -> (&'static str, &'static str) {
    match format {
        "cbz" | "cbr" | "cb7" => {
            if is_manga {
                ("manga", "comic")
            } else {
                ("comic", "comic")
            }
        }
        "pdf" => ("book", "fixed"),
        _ => ("book", "reflowable"),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScanResult {
    pub folder: WatchedFolderRecord,
    pub total_files: usize,
    pub supported_files: usize,
    pub sample_entries: Vec<FolderEntry>,
    pub elapsed_ms: u128,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredBookResult {
    pub book: BookSourceRecord,
    pub was_duplicate: bool,
    pub comic_metadata: Option<ComicMetadata>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDiagnostics {
    pub os: String,
    pub schema_version: i64,
    pub journal_mode: String,
    pub cache_dir: String,
    pub cache_bytes: u64,
    pub persistent_folder_strategy: String,
}

#[tauri::command]
pub fn poc_get_diagnostics(state: State<'_, Arc<AppState>>) -> Result<SystemDiagnostics, String> {
    let schema_version = state.db.schema_version().map_err(|e| e.to_string())?;
    let journal_mode = state.db.journal_mode().map_err(|e| e.to_string())?;
    let cache_bytes = state.page_cache.total_bytes().map_err(|e| e.to_string())?;

    let strategy = if cfg!(target_os = "android") {
        "Android SAF (tauri-plugin-android-fs)"
    } else if cfg!(target_os = "ios") {
        "iOS Security-Scoped Bookmarks (tauri-plugin-scoped-bookmarks)"
    } else if cfg!(target_os = "macos") {
        "macOS FS / Security-Scoped Bookmarks"
    } else {
        "Desktop FS (std::fs + walkdir)"
    };

    Ok(SystemDiagnostics {
        os: std::env::consts::OS.to_string(),
        schema_version,
        journal_mode,
        cache_dir: state.page_cache.root_dir().to_string_lossy().to_string(),
        cache_bytes,
        persistent_folder_strategy: strategy.to_string(),
    })
}

#[tauri::command]
pub fn poc_register_folder(
    state: State<'_, Arc<AppState>>,
    path: String,
    include_subdirs: bool,
) -> Result<FolderScanResult, String> {
    let storage = DesktopStorage::new();
    let started = std::time::Instant::now();
    let entries = storage
        .list_folder_recursive(&path, None, include_subdirs)
        .map_err(|e| e.to_string())?;

    let display_name = Path::new(&path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| path.clone());

    let folder = state
        .db
        .upsert_watched_folder(&display_name, &path, None, include_subdirs)
        .map_err(|e| e.to_string())?;

    state
        .db
        .mark_folder_scanned(&folder.id, "ok")
        .map_err(|e| e.to_string())?;

    let supported_files = entries.iter().filter(|e| e.supported).count();
    let sample_entries = entries.iter().take(40).cloned().collect();

    Ok(FolderScanResult {
        folder,
        total_files: entries.len(),
        supported_files,
        sample_entries,
        elapsed_ms: started.elapsed().as_millis(),
    })
}

#[tauri::command]
pub fn poc_list_watched_folders(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<WatchedFolderRecord>, String> {
    state.db.list_watched_folders().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn poc_rescan_folder(
    state: State<'_, Arc<AppState>>,
    folder_id: String,
) -> Result<FolderScanResult, String> {
    let (folder, _bookmark) = state
        .db
        .get_watched_folder_with_bookmark(&folder_id)
        .map_err(|e| e.to_string())?;

    let storage = DesktopStorage::new();
    let started = std::time::Instant::now();
    let entries = match storage.list_folder_recursive(&folder.platform_uri, None, folder.include_subdirs) {
        Ok(list) => {
            state
                .db
                .mark_folder_scanned(&folder.id, "ok")
                .map_err(|e| e.to_string())?;
            list
        }
        Err(e) => {
            state
                .db
                .mark_folder_scanned(&folder.id, "missing")
                .map_err(|err| err.to_string())?;
            return Err(e.to_string());
        }
    };

    let supported_files = entries.iter().filter(|e| e.supported).count();
    let sample_entries = entries.iter().take(40).cloned().collect();

    Ok(FolderScanResult {
        folder,
        total_files: entries.len(),
        supported_files,
        sample_entries,
        elapsed_ms: started.elapsed().as_millis(),
    })
}

#[tauri::command]
pub fn poc_register_file(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<RegisteredBookResult, String> {
    let file_path = Path::new(&path);
    if !file_path.exists() || !file_path.is_file() {
        return Err(format!("Arquivo não encontrado: {path}"));
    }

    let extension = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .ok_or_else(|| "O arquivo não possui extensão.".to_string())?;

    if !crate::fs_platform::is_supported_extension(&extension) {
        return Err(format!("Formato não suportado: .{extension}"));
    }

    let file_name = file_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());

    let title_fallback = file_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| file_name.clone());

    let (content_hash, file_size) = fast_file_hash(file_path)?;
    let file_mtime = std::fs::metadata(file_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);

    let comic_metadata = if matches!(extension.as_str(), "cbz" | "cbr" | "cb7") {
        Some(inspect_comic_archive(file_path, &extension).map_err(|e| e.to_string())?)
    } else {
        None
    };

    let is_manga = comic_metadata
        .as_ref()
        .and_then(|m| m.info.as_ref())
        .map(|info| info.is_manga)
        .unwrap_or(false);

    let title = comic_metadata
        .as_ref()
        .and_then(|m| m.info.as_ref())
        .and_then(|info| info.title.clone())
        .unwrap_or(title_fallback);

    let author = comic_metadata
        .as_ref()
        .and_then(|m| m.info.as_ref())
        .and_then(|info| info.writer.clone());

    let (media_type, layout_type) = infer_media_and_layout(&extension, is_manga);

    let (book, was_duplicate) = state
        .db
        .register_or_get_book(&NewBookInput {
            title,
            author,
            series: None,
            series_index: None,
            publisher: None,
            language: None,
            description: None,
            isbn: None,
            published_year: None,
            format: extension,
            media_type: media_type.to_string(),
            layout_type: layout_type.to_string(),
            source_uri: path,
            source_bookmark: None,
            is_internal_copy: false,
            folder_id: None,
            file_name,
            file_size,
            file_mtime,
            content_hash,
            cover_hash: None,
            cover_ratio: None,
            page_count: comic_metadata.as_ref().map(|m| m.page_count as i32),
        })
        .map_err(|e| e.to_string())?;

    Ok(RegisteredBookResult {
        book,
        was_duplicate,
        comic_metadata,
    })
}

#[tauri::command]
pub fn poc_create_security_test_epub(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<BookSourceRecord, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("poc_samples");
    let epub_path = dir.join("xss_security_test.epub");
    write_security_test_epub(&epub_path)?;

    let (content_hash, file_size) = fast_file_hash(&epub_path)?;
    let (book, _) = state
        .db
        .register_or_get_book(&NewBookInput {
            title: "EPUB de Teste — Segurança XSS".to_string(),
            author: Some("PoC Leitor".to_string()),
            series: None,
            series_index: None,
            publisher: None,
            language: Some("pt-BR".to_string()),
            description: None,
            isbn: None,
            published_year: None,
            format: "epub".to_string(),
            media_type: "book".to_string(),
            layout_type: "reflowable".to_string(),
            source_uri: epub_path.to_string_lossy().to_string(),
            source_bookmark: None,
            is_internal_copy: true,
            folder_id: None,
            file_name: "xss_security_test.epub".to_string(),
            file_size,
            file_mtime: None,
            content_hash,
            cover_hash: None,
            cover_ratio: None,
            page_count: Some(2),
        })
        .map_err(|e| e.to_string())?;

    Ok(book)
}

#[tauri::command]
pub fn poc_sanitize_preview(html: String) -> Result<String, String> {
    sanitize_markup(&html)
}
