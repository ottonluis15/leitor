use std::path::Path;
use std::sync::Arc;

use tauri::State;

use crate::db::annotations::{
    AnnotationItem, AnnotationQuery, CreateAnnotationInput, UpdateAnnotationInput,
};
use crate::export::markdown::{render_annotations_markdown, write_markdown_file};
use crate::AppState;

#[tauri::command]
pub fn list_annotations(
    state: State<'_, Arc<AppState>>,
    query: AnnotationQuery,
) -> Result<Vec<AnnotationItem>, String> {
    state.db.list_annotations(&query).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_annotation(
    state: State<'_, Arc<AppState>>,
    input: CreateAnnotationInput,
) -> Result<AnnotationItem, String> {
    state
        .db
        .create_annotation(&input)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_annotation(
    state: State<'_, Arc<AppState>>,
    input: UpdateAnnotationInput,
) -> Result<AnnotationItem, String> {
    state
        .db
        .update_annotation(&input)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn soft_delete_annotation(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state
        .db
        .soft_delete_annotation(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restore_annotation(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.db.restore_annotation(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn export_annotations_markdown(
    state: State<'_, Arc<AppState>>,
    query: AnnotationQuery,
    target_path: Option<String>,
) -> Result<String, String> {
    let items = state.db.list_annotations(&query).map_err(|e| e.to_string())?;
    let markdown = render_annotations_markdown(&items);
    if let Some(ref path_str) = target_path {
        write_markdown_file(Path::new(path_str), &markdown)?;
    }
    Ok(markdown)
}
