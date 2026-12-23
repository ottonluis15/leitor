use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;

use crate::backup::{self, BackupExportSummary, BackupRestoreSummary};
use crate::AppState;

#[tauri::command]
pub fn export_backup_zip(
    state: State<'_, Arc<AppState>>,
    target_path: String,
) -> Result<BackupExportSummary, String> {
    let path = PathBuf::from(target_path);
    backup::export_backup_zip(&state.db, &state.cover_cache, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restore_backup_zip(
    state: State<'_, Arc<AppState>>,
    source_path: String,
) -> Result<BackupRestoreSummary, String> {
    let path = PathBuf::from(source_path);
    backup::restore_backup_zip(&state.db, &state.cover_cache, &path).map_err(|e| e.to_string())
}
