use std::sync::Arc;

use tauri::State;

use crate::db::settings::AppSettings;
use crate::AppState;

#[tauri::command]
pub fn get_app_settings(state: State<'_, Arc<AppState>>) -> Result<AppSettings, String> {
    state.db.get_app_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_app_settings(
    state: State<'_, Arc<AppState>>,
    settings: AppSettings,
) -> Result<(), String> {
    state
        .db
        .save_app_settings(&settings)
        .map_err(|e| e.to_string())
}
