use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::db::imports::{ImportItemRecord, ImportRunRecord};
use crate::db::WatchedFolderRecord;
use crate::importer::{
    reprocess_library_books as run_reprocess_library, run_import_files, run_import_folder,
    ImportSummary, ReprocessSummary,
};
#[cfg(target_os = "android")]
use crate::importer::{run_import_candidates, ImportCandidate};
use crate::AppState;

#[tauri::command]
pub async fn import_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<ImportSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let app_for_emit = app.clone();
        run_import_files(Some(&app), &shared, paths, |event| {
            let _ = app_for_emit.emit("import://progress", &event);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn import_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
    include_subdirs: bool,
) -> Result<ImportSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let app_for_emit = app.clone();
        run_import_folder(Some(&app), &shared, &path, None, include_subdirs, |event| {
            let _ = app_for_emit.emit("import://progress", &event);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Seletor nativo Android SAF (`ACTION_OPEN_DOCUMENT_TREE`) com permissão persistente.
#[tauri::command]
pub async fn pick_and_import_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    include_subdirs: bool,
) -> Result<Option<ImportSummary>, String> {
    #[cfg(target_os = "android")]
    {
        let shared = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let storage = crate::fs_platform::android_saf::AndroidSafStorage::new(app.clone());
            let Some((tree_uri_json, display_name)) = storage
                .pick_dir_and_persist()
                .map_err(|e| e.to_string())?
            else {
                return Ok(None);
            };
            let app_for_emit = app.clone();
            let summary = run_import_folder(
                Some(&app),
                &shared,
                &tree_uri_json,
                Some(display_name),
                include_subdirs,
                |event| {
                    let _ = app_for_emit.emit("import://progress", &event);
                },
            )?;
            Ok(Some(summary))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, state, include_subdirs);
        Err("Use o seletor de pastas padrão no desktop.".to_string())
    }
}

/// Seletor nativo Android SAF (`ACTION_OPEN_DOCUMENT`) para múltiplos arquivos avulsos.
#[tauri::command]
pub async fn pick_and_import_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<ImportSummary>, String> {
    #[cfg(target_os = "android")]
    {
        let shared = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let storage = crate::fs_platform::android_saf::AndroidSafStorage::new(app.clone());
            let entries = storage
                .pick_files_and_persist()
                .map_err(|e| e.to_string())?;
            if entries.is_empty() {
                return Ok(None);
            }
            let source_label = if entries.len() == 1 {
                entries[0].file_name.clone()
            } else {
                format!("{} arquivos selecionados", entries.len())
            };
            let candidates: Vec<ImportCandidate> = entries
                .into_iter()
                .map(|e| ImportCandidate {
                    uri: e.uri,
                    file_name: e.file_name,
                    extension: e.extension,
                    file_mtime: e.modified_at,
                })
                .collect();
            let app_for_emit = app.clone();
            let summary =
                run_import_candidates(Some(&app), &shared, source_label, candidates, None, |event| {
                    let _ = app_for_emit.emit("import://progress", &event);
                })?;
            Ok(Some(summary))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, state);
        Err("Use o seletor de arquivos padrão no desktop.".to_string())
    }
}

#[tauri::command]
pub async fn reprocess_library_books(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<ReprocessSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run_reprocess_library(Some(&app), &shared))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_import(state: State<'_, Arc<AppState>>) {
    state.import_cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn list_import_runs(
    state: State<'_, Arc<AppState>>,
    limit: Option<usize>,
) -> Result<Vec<ImportRunRecord>, String> {
    state
        .db
        .list_import_runs(limit.unwrap_or(20))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_import_run_items(
    state: State<'_, Arc<AppState>>,
    run_id: String,
) -> Result<Vec<ImportItemRecord>, String> {
    state
        .db
        .get_import_run_items(&run_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_watched_folders(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<WatchedFolderRecord>, String> {
    state.db.list_watched_folders().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn rescan_watched_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    folder_id: String,
) -> Result<ImportSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (folder, _) = shared
            .db
            .get_watched_folder_with_bookmark(&folder_id)
            .map_err(|e| e.to_string())?;
        let app_for_emit = app.clone();
        run_import_folder(
            Some(&app),
            &shared,
            &folder.platform_uri,
            Some(folder.display_name.clone()),
            folder.include_subdirs,
            |event| {
                let _ = app_for_emit.emit("import://progress", &event);
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn remove_watched_folder(
    state: State<'_, Arc<AppState>>,
    folder_id: String,
) -> Result<(), String> {
    state
        .db
        .remove_watched_folder(&folder_id)
        .map_err(|e| e.to_string())
}
