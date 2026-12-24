use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::AppHandle;

use crate::db::{NewBookInput, WatchedFolderRecord};
use crate::formats::metadata::{extract_book_metadata_from_file, MetadataError};
use crate::fs_platform::desktop::DesktopStorage;
use crate::fs_platform::{is_android_saf_uri, is_supported_extension, open_source_file, PlatformStorage};
use crate::AppState;

#[derive(Debug, Clone)]
pub struct ImportCandidate {
    pub uri: String,
    pub file_name: String,
    pub extension: String,
    pub file_mtime: Option<i64>,
}

impl ImportCandidate {
    pub fn from_path(uri: String) -> Self {
        let path = Path::new(&uri);
        let file_name = path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| uri.clone());
        let extension = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        let file_mtime = std::fs::metadata(path)
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64);
        Self {
            uri,
            file_name,
            extension,
            file_mtime,
        }
    }
}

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
    pub relinked: usize,
    pub skipped: usize,
    pub errors: usize,
    pub missing_marked: usize,
    pub cancelled: bool,
    pub folder: Option<WatchedFolderRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReprocessSummary {
    pub total_checked: usize,
    pub metadata_updated: usize,
    pub covers_generated: usize,
    pub errors: usize,
}

/// Hash rápido BLAKE3 a partir de um `File` já aberto (primeiros 64 KB + últimos 64 KB + tamanho).
pub fn fast_file_hash_from_file(file: &mut File) -> Result<(String, u64), String> {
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

/// Hash completo BLAKE3 em streaming a partir de um `File`.
pub fn full_file_hash_from_file(file: &mut File) -> Result<String, String> {
    file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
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

/// Hash rápido BLAKE3 a partir de caminho local.
pub fn fast_file_hash(path: &Path) -> Result<(String, u64), String> {
    let mut file = File::open(path).map_err(|e| format!("Falha ao abrir arquivo: {e}"))?;
    fast_file_hash_from_file(&mut file)
}

/// Hash completo BLAKE3 em streaming (usado para confirmar colisões ou auditoria).
pub fn full_file_hash(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    full_file_hash_from_file(&mut file)
}

fn process_candidates<F>(
    app: Option<&AppHandle>,
    state: &Arc<AppState>,
    run_id: &str,
    candidates: &[ImportCandidate],
    folder_id: Option<&str>,
    cancel_flag: &AtomicBool,
    mut on_progress: F,
) -> (usize, usize, usize, usize, bool)
where
    F: FnMut(ImportProgressEvent),
{
    let total = candidates.len();
    let mut added = 0usize;
    let mut relinked = 0usize;
    let mut skipped = 0usize;
    let mut errors = 0usize;
    let mut cancelled = false;

    for (idx, candidate) in candidates.iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }

        if !is_supported_extension(&candidate.extension) {
            skipped += 1;
            let _ = state.db.record_import_item(
                run_id,
                &candidate.file_name,
                &candidate.uri,
                "unsupported",
                Some("format_unsupported"),
                Some(&format!(
                    "Formato '.{}' não é suportado. Aceitos: EPUB, PDF, MOBI, AZW3, FB2, TXT, CBZ, CBR e CB7.",
                    candidate.extension
                )),
                None,
            );
        } else if let Ok(Some(existing_id)) = state.db.find_existing_by_source_uri(&candidate.uri) {
            skipped += 1;
            let _ = state.db.mark_book_available_if_exists(&existing_id);
            let _ = state.db.record_import_item(
                run_id,
                &candidate.file_name,
                &candidate.uri,
                "duplicate",
                Some("already_indexed_path"),
                Some("Este arquivo já está na sua biblioteca."),
                Some(&existing_id),
            );
        } else {
            match import_single_book(app, state, candidate, folder_id) {
                SingleOutcome::Added(book_id) => {
                    added += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &candidate.file_name,
                        &candidate.uri,
                        "added",
                        None,
                        Some("Obra adicionada à biblioteca."),
                        Some(&book_id),
                    );
                }
                SingleOutcome::Relinked(book_id) => {
                    relinked += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &candidate.file_name,
                        &candidate.uri,
                        "added",
                        Some("relinked_by_hash"),
                        Some("Arquivo religado automaticamente pelo hash (progresso, notas e coleções preservados)."),
                        Some(&book_id),
                    );
                }
                SingleOutcome::Duplicate(existing_id) => {
                    skipped += 1;
                    let _ = state.db.record_import_item(
                        run_id,
                        &candidate.file_name,
                        &candidate.uri,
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
                        &candidate.file_name,
                        &candidate.uri,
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
                        &candidate.file_name,
                        &candidate.uri,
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
            current_file: candidate.file_name.clone(),
            added,
            skipped,
            errors,
            done: false,
            cancelled: false,
        });
    }

    on_progress(ImportProgressEvent {
        run_id: run_id.to_string(),
        current: if cancelled {
            added + relinked + skipped + errors
        } else {
            total
        },
        total,
        current_file: String::new(),
        added: added + relinked,
        skipped,
        errors,
        done: true,
        cancelled,
    });

    (added, relinked, skipped, errors, cancelled)
}

enum SingleOutcome {
    Added(String),
    Relinked(String),
    Duplicate(String),
    Drm(String),
    Error(String),
}

fn import_single_book(
    app: Option<&AppHandle>,
    state: &Arc<AppState>,
    candidate: &ImportCandidate,
    folder_id: Option<&str>,
) -> SingleOutcome {
    let mut hash_file = match open_source_file(app, &candidate.uri) {
        Ok(f) => f,
        Err(e) => return SingleOutcome::Error(e.to_string()),
    };

    let (fast_hash, file_size) = match fast_file_hash_from_file(&mut hash_file) {
        Ok(res) => res,
        Err(e) => return SingleOutcome::Error(e),
    };

    // Deduplicação em 2 estágios + religação automática pelo hash quando a obra existente está ausente
    if let Ok(Some((existing_id, existing_uri, existing_status))) =
        state.db.find_book_by_content_hash_with_status(&fast_hash)
    {
        let existing_open = open_source_file(app, &existing_uri);
        if existing_status == "missing" || existing_open.is_err() {
            if state
                .db
                .relink_book_by_hash(
                    &existing_id,
                    &candidate.uri,
                    &candidate.file_name,
                    file_size,
                    candidate.file_mtime,
                    folder_id,
                    false,
                )
                .unwrap_or(false)
            {
                return SingleOutcome::Relinked(existing_id);
            }
            return SingleOutcome::Duplicate(existing_id);
        }

        let existing_full = existing_open
            .map_err(|e| e.to_string())
            .and_then(|mut f| full_file_hash_from_file(&mut f));
        let candidate_full = full_file_hash_from_file(&mut hash_file);
        match (existing_full, candidate_full) {
            (Ok(a), Ok(b)) if a == b => return SingleOutcome::Duplicate(existing_id),
            (Err(_), _) => return SingleOutcome::Duplicate(existing_id),
            _ => {}
        }
    }

    let meta_file = match open_source_file(app, &candidate.uri) {
        Ok(f) => f,
        Err(e) => return SingleOutcome::Error(e.to_string()),
    };

    let meta = match extract_book_metadata_from_file(meta_file, &candidate.file_name, &candidate.extension) {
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
        format: candidate.extension.clone(),
        media_type: meta.media_type,
        layout_type: meta.layout_type,
        source_uri: candidate.uri.clone(),
        source_bookmark: None,
        is_internal_copy: false,
        folder_id: folder_id.map(|s| s.to_string()),
        file_name: candidate.file_name.clone(),
        file_size,
        file_mtime: candidate.file_mtime,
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

pub fn run_import_candidates<F>(
    app: Option<&AppHandle>,
    state: &Arc<AppState>,
    source_label: String,
    candidates: Vec<ImportCandidate>,
    folder_id: Option<&str>,
    on_progress: F,
) -> Result<ImportSummary, String>
where
    F: FnMut(ImportProgressEvent),
{
    state.import_cancel.store(false, Ordering::Relaxed);
    let run_id = state
        .db
        .create_import_run(&source_label)
        .map_err(|e| e.to_string())?;

    let (added, relinked, skipped, errors, cancelled) = process_candidates(
        app,
        state,
        &run_id,
        &candidates,
        folder_id,
        &state.import_cancel,
        on_progress,
    );

    state
        .db
        .finish_import_run(&run_id, added + relinked, skipped, errors)
        .map_err(|e| e.to_string())?;

    Ok(ImportSummary {
        run_id,
        source_label,
        added,
        relinked,
        skipped,
        errors,
        missing_marked: 0,
        cancelled,
        folder: None,
    })
}

pub fn run_import_files<F>(
    app: Option<&AppHandle>,
    state: &Arc<AppState>,
    paths: Vec<String>,
    on_progress: F,
) -> Result<ImportSummary, String>
where
    F: FnMut(ImportProgressEvent),
{
    let candidates: Vec<ImportCandidate> = paths.into_iter().map(ImportCandidate::from_path).collect();
    let source_label = if candidates.len() == 1 {
        candidates[0].file_name.clone()
    } else {
        format!("{} arquivos selecionados", candidates.len())
    };
    run_import_candidates(app, state, source_label, candidates, None, on_progress)
}

pub fn run_import_folder<F>(
    app: Option<&AppHandle>,
    state: &Arc<AppState>,
    folder_uri: &str,
    display_name_override: Option<String>,
    include_subdirs: bool,
    on_progress: F,
) -> Result<ImportSummary, String>
where
    F: FnMut(ImportProgressEvent),
{
    state.import_cancel.store(false, Ordering::Relaxed);

    #[cfg(target_os = "android")]
    let entries = if is_android_saf_uri(folder_uri) {
        let handle = app
            .ok_or_else(|| "Contexto Android indisponível para ler pasta SAF.".to_string())?;
        let storage = crate::fs_platform::android_saf::AndroidSafStorage::new(handle.clone());
        storage
            .list_folder_recursive(folder_uri, None, include_subdirs)
            .map_err(|e| e.to_string())?
    } else {
        let storage = DesktopStorage::new();
        storage
            .list_folder_recursive(folder_uri, None, include_subdirs)
            .map_err(|e| e.to_string())?
    };

    #[cfg(not(target_os = "android"))]
    let entries = {
        let _ = is_android_saf_uri(folder_uri);
        let storage = DesktopStorage::new();
        storage
            .list_folder_recursive(folder_uri, None, include_subdirs)
            .map_err(|e| e.to_string())?
    };

    let display_name = display_name_override
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            Path::new(folder_uri)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| folder_uri.to_string())
        });

    let folder = state
        .db
        .upsert_watched_folder(&display_name, folder_uri, None, include_subdirs)
        .map_err(|e| e.to_string())?;

    let run_id = state
        .db
        .create_import_run(&display_name)
        .map_err(|e| e.to_string())?;

    let present_uris: HashSet<String> = entries.iter().map(|e| e.uri.clone()).collect();
    let candidates: Vec<ImportCandidate> = entries
        .into_iter()
        .map(|e| ImportCandidate {
            uri: e.uri,
            file_name: e.file_name,
            extension: e.extension,
            file_mtime: e.modified_at,
        })
        .collect();

    let (added, relinked, skipped, errors, cancelled) = process_candidates(
        app,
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
        .finish_import_run(&run_id, added + relinked, skipped, errors)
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
        relinked,
        skipped,
        errors,
        missing_marked,
        cancelled,
        folder: refreshed_folder,
    })
}

/// Reprocessa metadados (respeitando edições manuais) e capas de obras já importadas.
/// Capas de PDF são geradas em segundo plano no frontend via `pdfjs-dist`.
pub fn reprocess_library_books(
    app: Option<&AppHandle>,
    state: &Arc<AppState>,
) -> Result<ReprocessSummary, String> {
    let rows = state
        .db
        .list_books_for_reprocess()
        .map_err(|e| e.to_string())?;

    let mut summary = ReprocessSummary {
        total_checked: rows.len(),
        metadata_updated: 0,
        covers_generated: 0,
        errors: 0,
    };

    for row in rows {
        let file = match open_source_file(app, &row.source_uri) {
            Ok(f) => f,
            Err(_) => {
                summary.errors += 1;
                continue;
            }
        };

        let meta = match extract_book_metadata_from_file(file, &row.file_name, &row.format) {
            Ok(m) => m,
            Err(_) => {
                summary.errors += 1;
                continue;
            }
        };

        let mut new_title: Option<String> = None;
        let mut new_author: Option<Option<String>> = None;
        if !row.metadata_edited {
            if meta.title != row.title {
                new_title = Some(meta.title);
            }
            if meta.author != row.author {
                new_author = Some(meta.author);
            }
        }

        let mut new_cover: Option<(String, f64)> = None;
        if row.cover_hash.as_deref().unwrap_or("").is_empty() {
            if let Some(raw) = meta.cover_bytes.as_deref() {
                if let Ok((hash, ratio)) = state.cover_cache.store(raw) {
                    new_cover = Some((hash, ratio));
                }
            }
        }

        let new_page_count = if row.page_count.is_none() {
            meta.page_count
        } else {
            None
        };

        let did_meta = new_title.is_some() || new_author.is_some();
        let did_cover = new_cover.is_some();

        if did_meta || did_cover || new_page_count.is_some() {
            let author_ref = new_author.as_ref().map(|o| o.as_deref());
            let cover_ref = new_cover.as_ref().map(|(h, r)| (h.as_str(), *r));
            match state.db.apply_reprocessed_book_data(
                &row.id,
                new_title.as_deref(),
                author_ref,
                cover_ref,
                new_page_count,
            ) {
                Ok(true) => {
                    if did_meta {
                        summary.metadata_updated += 1;
                    }
                    if did_cover {
                        summary.covers_generated += 1;
                    }
                }
                Ok(false) => {}
                Err(_) => summary.errors += 1,
            }
        }
    }

    Ok(summary)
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
            data_dir: dir.join("data"),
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
            None,
            &state,
            lib_dir.to_str().unwrap(),
            None,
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
        let summary2 = run_import_folder(None, &state, lib_dir.to_str().unwrap(), None, true, |_| {})
            .expect("reimport");
        assert_eq!(summary2.added, 0);
        assert_eq!(
            state.db.list_books(&LibraryQuery::default()).expect("books").total,
            1
        );
    }

    #[test]
    fn reprocess_fixes_corrupted_pdf_metadata_and_respects_manual_edits() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = make_test_state(dir.path());

        let pdf_fix = dir.path().join("caixa.pdf");
        let pdf_keep = dir.path().join("manual.pdf");

        let bytes_fix = b"%PDF-1.5\n<< /Title <FEFF004400650070006F00690073> /Author <FEFF0052006100660061> >>\n%%EOF";
        let bytes_keep = b"%PDF-1.5\n<< /Title (Titulo PDF Original) /Author (Outro Autor) >>\n%%EOF";
        std::fs::write(&pdf_fix, bytes_fix).unwrap();
        std::fs::write(&pdf_keep, bytes_keep).unwrap();

        let (b_fix, _) = state
            .db
            .register_or_get_book(&NewBookInput {
                title: "D□e□p□o□i□s".to_string(),
                author: Some("R□a□f□a".to_string()),
                series: None,
                series_index: None,
                publisher: None,
                language: None,
                description: None,
                isbn: None,
                published_year: None,
                format: "pdf".to_string(),
                media_type: "book".to_string(),
                layout_type: "fixed".to_string(),
                source_uri: pdf_fix.to_string_lossy().to_string(),
                source_bookmark: None,
                is_internal_copy: false,
                folder_id: None,
                file_name: "caixa.pdf".to_string(),
                file_size: bytes_fix.len() as u64,
                file_mtime: None,
                content_hash: "h_fix".to_string(),
                cover_hash: None,
                cover_ratio: None,
                page_count: None,
            })
            .unwrap();

        let (b_keep, _) = state
            .db
            .register_or_get_book(&NewBookInput {
                title: "Antigo".to_string(),
                author: None,
                series: None,
                series_index: None,
                publisher: None,
                language: None,
                description: None,
                isbn: None,
                published_year: None,
                format: "pdf".to_string(),
                media_type: "book".to_string(),
                layout_type: "fixed".to_string(),
                source_uri: pdf_keep.to_string_lossy().to_string(),
                source_bookmark: None,
                is_internal_copy: false,
                folder_id: None,
                file_name: "manual.pdf".to_string(),
                file_size: bytes_keep.len() as u64,
                file_mtime: None,
                content_hash: "h_keep".to_string(),
                cover_hash: None,
                cover_ratio: None,
                page_count: None,
            })
            .unwrap();

        state
            .db
            .update_book_metadata(&b_keep.id, "Meu Título Escolhido", Some("Meu Autor"))
            .unwrap();

        let summary = reprocess_library_books(None, &state).expect("reprocess");
        assert_eq!(summary.total_checked, 2);
        assert_eq!(summary.metadata_updated, 1);

        let fixed = state.db.get_book_details(&b_fix.id).unwrap();
        assert_eq!(fixed.book.title, "Depois");
        assert_eq!(fixed.book.author.as_deref(), Some("Rafa"));

        let kept = state.db.get_book_details(&b_keep.id).unwrap();
        assert_eq!(kept.book.title, "Meu Título Escolhido");
        assert_eq!(kept.book.author.as_deref(), Some("Meu Autor"));
    }

    #[test]
    fn relinks_missing_book_by_content_hash_preserving_progress_and_annotations() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = make_test_state(dir.path());
        let moved_dir = dir.path().join("nova_pasta");
        std::fs::create_dir_all(&moved_dir).unwrap();
        let moved_file = moved_dir.join("obra_renomeada.txt");
        let payload = b"Conteudo unico para testar religacao automatica por hash BLAKE3.";
        std::fs::write(&moved_file, payload).unwrap();

        let (content_hash, size) = fast_file_hash(&moved_file).unwrap();
        let (book, _) = state
            .db
            .register_or_get_book(&NewBookInput {
                title: "Minha Obra".to_string(),
                author: Some("Autora Teste".to_string()),
                series: None,
                series_index: None,
                publisher: None,
                language: None,
                description: None,
                isbn: None,
                published_year: None,
                format: "txt".to_string(),
                media_type: "book".to_string(),
                layout_type: "reflowable".to_string(),
                source_uri: "/caminho/antigo/inexistente.txt".to_string(),
                source_bookmark: None,
                is_internal_copy: false,
                folder_id: None,
                file_name: "inexistente.txt".to_string(),
                file_size: size,
                file_mtime: None,
                content_hash,
                cover_hash: None,
                cover_ratio: None,
                page_count: Some(1),
            })
            .unwrap();

        state
            .db
            .upsert_reading_progress(&book.id, "txt_offset", "42", 55.0)
            .unwrap();
        state
            .db
            .insert_annotation_for_test(&book.id, "highlight", Some("unico"), Some("Nota"), "42")
            .unwrap();
        let (_, _, missing) = state.db.reconcile_local_file_availability(None).unwrap();
        assert_eq!(missing, 1);

        let summary = run_import_folder(
            None,
            &state,
            moved_dir.to_str().unwrap(),
            None,
            true,
            |_| {},
        )
        .expect("import folder");

        assert_eq!(summary.added, 0);
        assert_eq!(summary.relinked, 1);
        assert_eq!(
            state.db.list_books(&LibraryQuery::default()).unwrap().total,
            1
        );

        let details = state.db.get_book_details(&book.id).unwrap();
        assert_eq!(details.book.file_status, "available");
        assert_eq!(details.book.source_uri, moved_file.to_string_lossy());
        assert_eq!(details.book.file_name, "obra_renomeada.txt");
        assert!((details.book.progress_pct - 55.0).abs() < 0.01);
        assert_eq!(details.annotations_count, 1);
    }
}
