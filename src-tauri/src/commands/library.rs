use std::path::Path;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use tauri::State;

use crate::db::books::{BookItem, HomeSummary, LibraryPage, LibraryQuery};
use crate::AppState;

#[tauri::command]
pub fn list_books(
    state: State<'_, Arc<AppState>>,
    query: LibraryQuery,
) -> Result<LibraryPage, String> {
    state.db.list_books(&query).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_home_summary(state: State<'_, Arc<AppState>>) -> Result<HomeSummary, String> {
    state.db.get_home_summary().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn toggle_favorite(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<bool, String> {
    state.db.toggle_favorite(&book_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_book_media_type(
    state: State<'_, Arc<AppState>>,
    book_id: String,
    media_type: String,
) -> Result<(), String> {
    state
        .db
        .update_book_media_type(&book_id, &media_type)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn soft_delete_book(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<(), String> {
    state
        .db
        .soft_delete_book(&book_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restore_book(state: State<'_, Arc<AppState>>, book_id: String) -> Result<(), String> {
    state.db.restore_book(&book_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn relocate_book_file(
    state: State<'_, Arc<AppState>>,
    book_id: String,
    new_path: String,
) -> Result<BookItem, String> {
    let path = Path::new(&new_path);
    if !path.is_file() {
        return Err("O arquivo selecionado não existe ou não pode ser acessado.".to_string());
    }
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Nome de arquivo inválido.".to_string())?;
    let mtime = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);

    state
        .db
        .relocate_book_file(&book_id, &new_path, file_name, metadata.len(), mtime)
        .map_err(|e| e.to_string())
}
