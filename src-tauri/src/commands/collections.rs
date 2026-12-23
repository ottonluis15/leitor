use std::sync::Arc;

use tauri::State;

use crate::db::collections::CollectionWithCount;
use crate::AppState;

#[tauri::command]
pub fn list_collections(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<CollectionWithCount>, String> {
    state.db.list_collections().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_collection(
    state: State<'_, Arc<AppState>>,
    name: String,
    description: Option<String>,
) -> Result<CollectionWithCount, String> {
    state
        .db
        .create_collection(&name, description.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_collection(
    state: State<'_, Arc<AppState>>,
    collection_id: String,
    name: String,
    description: Option<String>,
) -> Result<(), String> {
    state
        .db
        .rename_collection(&collection_id, &name, description.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_collection(
    state: State<'_, Arc<AppState>>,
    collection_id: String,
) -> Result<(), String> {
    state
        .db
        .delete_collection(&collection_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_book_to_collection(
    state: State<'_, Arc<AppState>>,
    collection_id: String,
    book_id: String,
) -> Result<(), String> {
    state
        .db
        .add_book_to_collection(&collection_id, &book_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_book_from_collection(
    state: State<'_, Arc<AppState>>,
    collection_id: String,
    book_id: String,
) -> Result<(), String> {
    state
        .db
        .remove_book_from_collection(&collection_id, &book_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_book_collections(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<Vec<String>, String> {
    state
        .db
        .get_book_collections(&book_id)
        .map_err(|e| e.to_string())
}
