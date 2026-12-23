use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::db::{NewBookInput, WatchedFolderRecord};
use crate::formats::metadata::{extract_book_metadata, MetadataError};
use crate::fs_platform::desktop::DesktopStorage;
use crate::fs_platform::{is_supported_extension, PlatformStorage};
use crate::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgressEvent {
    pub run_id: String,
    pub current: usize,
    pub total: usize,
    pub current_file: String,
    pub added: usize,
    pub skipped: usize,
    pub errors: usize,
    pub done: bool,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub run_id: String,
    pub source_label: String,
    pub added: usize,
    pub skipped: usize,
    pub errors: usize,
    pub missing_marked: usize,
    pub cancelled: bool,
    pub folder: Option<WatchedFolderRecord>,
}

/// Hash rápido BLAKE3 (primeiros 64 KB + últimos 64 KB + tamanho).
pub fn fast_file_hash(path: &Path) -> Result<(String, u64), String> {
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

/// Hash completo BLAKE3 em streaming (usado para confirmar colisões ou auditoria).
pub fn full_file_hash(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

fn process_candidate_paths<F>(
    state: &Arc<AppState>,
    run_id: &str,
    candidates: &[String],
    folder_id: Option<&str>,
    cancel_flag: &AtomicBool,
    mut on_progress: F,
) -> (usize, usize, usize, bool)
where
    F: FnMut(ImportProgressEvent),
{
    let total = candidates.len();
    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut errors = 0usize;
    let mut cancelled = false;

    for (idx, uri) in candidates.iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }

        let path = Path::new(uri);
        let file_name = path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| uri.clone());

        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();

        if !is_supported_extension(&ext) {
            skipped += 1;
            let _ = state.db.record_import_item(
                run_id,
                &file_name,
                uri,
                "unsupported",
                Some("format_unsupported"),
                Some(&format!(
                    "Formato '.{ext}' não é suportado. Aceitos: EPUB, PDF, MOBI, AZW3, FB2, TXT, CBZ, CBR e CB7."
                )),
                None,
            );
        } else if let Ok(Some(existing_id)) = state.db.find_existing_by_source_uri(uri) {
            skipped += 1;
            let _ = state.db.mark_book_available_if_exists(&existing_id);
            let _ = state.db.record_import_item(
                run_id,
                &file_name,
                uri,
                "duplicate",
                Some("already_indexed_path"),
                Some("Este arquivo já está na sua biblioteca."),
                Some(&existing_id),
            );
        } else {
            match import_single_book(state, path, uri, &file_name, &ext, folder_id) {
                SingleOutcome::Added(book_id) => {
                    added += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &file_name,
                        uri,
                        "added",
                        None,
                        Some("Obra adicionada à biblioteca."),
                        Some(&book_id),
                    );
                }
                SingleOutcome::Duplicate(existing_id) => {
                    skipped += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &file_name,
                        uri,
                        "duplicate",
                        Some("duplicate_content_hash"),
                        Some("Conteúdo idêntico a outra obra já importada (duplicado)."),
                        Some(&existing_id),
                    );
                }
                SingleOutcome::Drm(msg) => {
                    errors += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &file_name,
                        uri,
                        "drm",
                        Some("drm_unsupported"),
                        Some(&msg),
                        None,
                    );
                }
                SingleOutcome::Error(msg) => {
                    errors += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &file_name,
                        uri,
                        "error",
                        Some("read_error"),
                        Some(&msg),
                        None,
                    );
                }
            }
        }

        on_progress(ImportProgressEvent {
            run_id: run_id.to_string(),
            current: idx + 1,
            total,
            current_file: file_name,
            added,
            skipped,
            errors,
            done: false,
            cancelled: false,
        });
    }

    on_progress(ImportProgressEvent {
        run_id: run_id.to_string(),
        current: if cancelled { added + skipped + errors } else { total },
        total,
        current_file: String::new(),
        added,
        skipped,
        errors,
        done: true,
        cancelled,
    });

    (added, skipped, errors, cancelled)
}

enum SingleOutcome {
    Added(String),
    Duplicate(String),
    Drm(String),
    Error(String),
}

fn import_single_book(
    state: &Arc<AppState>,
    path: &Path,
    uri: &str,
    file_name: &str,
    ext: &str,
    folder_id: Option<&str>,
) -> SingleOutcome {
    let (fast_hash, file_size) = match fast_file_hash(path) {
        Ok(res) => res,
        Err(e) => return SingleOutcome::Error(e),
    };

    // Deduplicação em 2 estágios: se houver colisão no hash rápido, confirma com hash completo
    if let Ok(Some((existing_id, existing_uri))) = state.db.find_by_content_hash(&fast_hash) {
        let existing_full = full_file_hash(Path::new(&existing_uri));
        let candidate_full = full_file_hash(path);
        match (existing_full, candidate_full) {
            (Ok(a), Ok(b)) if a == b => return SingleOutcome::Duplicate(existing_id),
            (Err(_), _) => return SingleOutcome::Duplicate(existing_id),
            _ => {}
        }
    }

    let meta = match extract_book_metadata(path, ext) {
        Ok(m) => m,
        Err(MetadataError::DrmProtected(msg)) => return SingleOutcome::Drm(msg),
        Err(e) => return SingleOutcome::Error(e.to_string()),
    };

    let (cover_hash, cover_ratio) = match meta.cover_bytes.as_deref() {
        Some(raw) => match state.cover_cache.store(raw) {
            Ok((h, r)) => (Some(h), Some(r)),
            Err(_) => (None, None),
        },
        None => (None, None),
    };

    let file_mtime = std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);

    let input = NewBookInput {
        title: meta.title,
        author: meta.author,
        series: meta.series,
        series_index: meta.series_index,
        publisher: meta.publisher,
        language: meta.language,
        description: meta.description,
        isbn: meta.isbn,
        published_year: meta.published_year,
        format: ext.to_string(),
        media_type: meta.media_type,
        layout_type: meta.layout_type,
        source_uri: uri.to_string(),
        source_bookmark: None,
        is_internal_copy: false,
        folder_id: folder_id.map(|s| s.to_string()),
        file_name: file_name.to_string(),
        file_size,
        file_mtime,
        content_hash: fast_hash,
        cover_hash,
        cover_ratio,
        page_count: meta.page_count,
    };

    match state.db.register_or_get_book(&input) {
        Ok((record, true)) => SingleOutcome::Duplicate(record.id),
        Ok((record, false)) => SingleOutcome::Added(record.id),
        Err(e) => SingleOutcome::Error(e.to_string()),
    }
}

pub fn run_import_files<F>(
    state: &Arc<AppState>,
    paths: Vec<String>,
    on_progress: F,
) -> Result<ImportSummary, String>
where
    F: FnMut(ImportProgressEvent),
{
    state.import_cancel.store(false, Ordering::Relaxed);
    let source_label = if paths.len() == 1 {
        Path::new(&paths[0])
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "Arquivo avulso".to_string())
    } else {
        format!("{} arquivos selecionados", paths.len())
    };

    let run_id = state
        .db
        .create_import_run(&source_label)
        .map_err(|e| e.to_string())?;

    let (added, skipped, errors, cancelled) = process_candidate_paths(
        state,
        &run_id,
        &paths,
        None,
        &state.import_cancel,
        on_progress,
    );

    state
        .db
        .finish_import_run(&run_id, added, skipped, errors)
        .map_err(|e| e.to_string())?;

    Ok(ImportSummary {
        run_id,
        source_label,
        added,
        skipped,
        errors,
        missing_marked: 0,
        cancelled,
        folder: None,
    })
}

pub fn run_import_folder<F>(
    state: &Arc<AppState>,
    folder_path: &str,
    include_subdirs: bool,
    on_progress: F,
) -> Result<ImportSummary, String>
where
    F: FnMut(ImportProgressEvent),
{
    state.import_cancel.store(false, Ordering::Relaxed);
    let storage = DesktopStorage::new();
    let entries = storage
        .list_folder_recursive(folder_path, None, include_subdirs)
        .map_err(|e| e.to_string())?;

    let display_name = Path::new(folder_path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| folder_path.to_string());

    let folder = state
        .db
        .upsert_watched_folder(&display_name, folder_path, None, include_subdirs)
        .map_err(|e| e.to_string())?;

    let run_id = state
        .db
        .create_import_run(&display_name)
        .map_err(|e| e.to_string())?;

    let present_uris: HashSet<String> = entries.iter().map(|e| e.uri.clone()).collect();
    let candidates: Vec<String> = entries.into_iter().map(|e| e.uri).collect();

    let (added, skipped, errors, cancelled) = process_candidate_paths(
        state,
        &run_id,
        &candidates,
        Some(&folder.id),
        &state.import_cancel,
        on_progress,
    );

    let missing_marked = if !cancelled {
        state
            .db
            .mark_missing_in_folder(&folder.id, &present_uris)
            .unwrap_or(0)
    } else {
        0
    };

    state
        .db
        .mark_folder_scanned(&folder.id, "ok")
        .map_err(|e| e.to_string())?;
    state
        .db
        .finish_import_run(&run_id, added, skipped, errors)
        .map_err(|e| e.to_string())?;

    let refreshed_folder = state
        .db
        .get_watched_folder_with_bookmark(&folder.id)
        .ok()
        .map(|(f, _)| f);

    Ok(ImportSummary {
        run_id,
        source_label: display_name,
        added,
        skipped,
        errors,
        missing_marked,
        cancelled,
        folder: refreshed_folder,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::covers::CoverCache;
    use crate::cache::{DiskLruCache, DEFAULT_CACHE_MAX_BYTES};
    use crate::db::books::LibraryQuery;
    use crate::db::Database;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn make_test_state(dir: &Path) -> Arc<AppState> {
        let db = Database::open_in_memory().expect("db");
        let page_cache = DiskLruCache::new(dir.join("pages"), DEFAULT_CACHE_MAX_BYTES).expect("pc");
        let cover_cache = CoverCache::new(dir.join("covers")).expect("cc");
        Arc::new(AppState {
            db,
            page_cache,
            cover_cache,
            import_cancel: AtomicBool::new(false),
        })
    }

    #[test]
    fn imports_folder_with_dedup_drm_and_unsupported_without_modifying_originals() {
        let dir = tempfile::tempdir().expect("tempdir");
        let lib_dir = dir.path().join("biblioteca");
        let sub_dir = lib_dir.join("sub");
        std::fs::create_dir_all(&sub_dir).unwrap();

        let txt1 = lib_dir.join("conto.txt");
        let txt_dup = sub_dir.join("conto_copia.txt");
        let unsupported = lib_dir.join("planilha.xlsx");
        let drm_epub = sub_dir.join("protegido.epub");

        std::fs::write(&txt1, b"Era uma vez uma biblioteca offline.").unwrap();
        std::fs::write(&txt_dup, b"Era uma vez uma biblioteca offline.").unwrap();
        std::fs::write(&unsupported, b"nao suportado").unwrap();
        {
            let f = File::create(&drm_epub).unwrap();
            let mut z = ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            z.start_file("META-INF/rights.xml", opts).unwrap();
            z.write_all(b"<rights/>").unwrap();
            z.finish().unwrap();
        }

        let before_hash = full_file_hash(&txt1).unwrap();
        let state = make_test_state(dir.path());
        let mut events = 0usize;
        let summary = run_import_folder(
            &state,
            lib_dir.to_str().unwrap(),
            true,
            |_| {
                events += 1;
            },
        )
        .expect("import ok");

        assert_eq!(summary.added, 1);
        assert_eq!(summary.skipped, 2); // duplicado + xlsx não suportado
        assert_eq!(summary.errors, 1); // drm_epub
        assert!(events >= 4);

        let items = state.db.get_import_run_items(&summary.run_id).expect("items");
        assert!(items.iter().any(|i| i.outcome == "duplicate"));
        assert!(items.iter().any(|i| i.outcome == "unsupported"));
        assert!(items.iter().any(|i| i.outcome == "drm"));

        // Garante que o arquivo original não foi alterado
        let after_hash = full_file_hash(&txt1).unwrap();
        assert_eq!(before_hash, after_hash);

        // Reimportar a mesma pasta não duplica
        let summary2 = run_import_folder(&state, lib_dir.to_str().unwrap(), true, |_| {})
            .expect("reimport");
        assert_eq!(summary2.added, 0);
        assert_eq!(
            state.db.list_books(&LibraryQuery::default()).expect("books").total,
            1
        );
    }
}
