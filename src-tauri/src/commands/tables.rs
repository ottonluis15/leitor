use std::sync::Arc;

use tauri::State;

use crate::db::tables::{
    ImportHistoryCandidate, ImportHistoryResult, ReadingTableRecord, ReadingTableRowRecord,
};
use crate::AppState;

#[tauri::command]
pub fn list_reading_tables(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<ReadingTableRecord>, String> {
    state.db.list_reading_tables().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ensure_default_reading_table(
    state: State<'_, Arc<AppState>>,
) -> Result<ReadingTableRecord, String> {
    state
        .db
        .ensure_default_reading_table()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_reading_table(
    state: State<'_, Arc<AppState>>,
    name: String,
    fields_json: Option<String>,
) -> Result<ReadingTableRecord, String> {
    state
        .db
        .create_reading_table(&name, fields_json.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_reading_table(
    state: State<'_, Arc<AppState>>,
    id: String,
    name: Option<String>,
    fields_json: Option<String>,
) -> Result<ReadingTableRecord, String> {
    state
        .db
        .update_reading_table(&id, name.as_deref(), fields_json.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn duplicate_reading_table(
    state: State<'_, Arc<AppState>>,
    id: String,
    new_name: Option<String>,
) -> Result<ReadingTableRecord, String> {
    state
        .db
        .duplicate_reading_table(&id, new_name.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn soft_delete_reading_table(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .db
        .soft_delete_reading_table(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restore_reading_table(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .db
        .restore_reading_table(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_reading_table_rows(
    state: State<'_, Arc<AppState>>,
    table_id: String,
) -> Result<Vec<ReadingTableRowRecord>, String> {
    state
        .db
        .list_reading_table_rows(&table_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_reading_table_row(
    state: State<'_, Arc<AppState>>,
    table_id: String,
    book_id: Option<String>,
    values_json: String,
) -> Result<ReadingTableRowRecord, String> {
    state
        .db
        .create_reading_table_row(&table_id, book_id.as_deref(), &values_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_reading_table_row(
    state: State<'_, Arc<AppState>>,
    row_id: String,
    values_json: String,
    edited_fields_json: Option<String>,
) -> Result<ReadingTableRowRecord, String> {
    state
        .db
        .update_reading_table_row(&row_id, &values_json, edited_fields_json.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn soft_delete_reading_table_row(
    state: State<'_, Arc<AppState>>,
    row_id: String,
) -> Result<(), String> {
    state
        .db
        .soft_delete_reading_table_row(&row_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restore_reading_table_row(
    state: State<'_, Arc<AppState>>,
    row_id: String,
) -> Result<(), String> {
    state
        .db
        .restore_reading_table_row(&row_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_history_books_for_table(
    state: State<'_, Arc<AppState>>,
    table_id: String,
) -> Result<Vec<ImportHistoryCandidate>, String> {
    state
        .db
        .list_history_books_for_table(&table_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_history_books_into_table(
    state: State<'_, Arc<AppState>>,
    table_id: String,
    book_ids: Vec<String>,
) -> Result<ImportHistoryResult, String> {
    state
        .db
        .import_history_books_into_table(&table_id, &book_ids)
        .map_err(|e| e.to_string())
}
