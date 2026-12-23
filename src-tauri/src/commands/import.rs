use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::db::imports::{ImportItemRecord, ImportRunRecord};
use crate::db::WatchedFolderRecord;
use crate::importer::{run_import_files, run_import_folder, ImportSummary};
use crate::AppState;

#[tauri::command]
pub async fn import_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<ImportSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        run_import_files(&shared, paths, |event| {
            let _ = app.emit("import://progress", &event);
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
        run_import_folder(&shared, &path, include_subdirs, |event| {
            let _ = app.emit("import://progress", &event);
        })
    })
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
        run_import_folder(&shared, &folder.platform_uri, folder.include_subdirs, |event| {
            let _ = app.emit("import://progress", &event);
        })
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
