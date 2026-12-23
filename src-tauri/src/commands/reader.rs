use std::path::Path;
use std::sync::Arc;

use tauri::State;

use crate::db::reader::{
    AddBookmarkInput, BookmarkRecord, ReadingProgressRecord, SaveReadingProgressInput,
};
use crate::formats::comic::{inspect_comic_archive, ComicMetadata};
use crate::formats::txt::{read_txt_document as parse_txt_document, TxtDocument};
use crate::AppState;

#[tauri::command]
pub fn get_reading_progress(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<Option<ReadingProgressRecord>, String> {
    state
        .db
        .get_reading_progress(&book_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_reading_progress(
    state: State<'_, Arc<AppState>>,
    input: SaveReadingProgressInput,
) -> Result<ReadingProgressRecord, String> {
    state
        .db
        .save_reading_progress(&input)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_bookmarks(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<Vec<BookmarkRecord>, String> {
    state
        .db
        .list_bookmarks(&book_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_bookmark(
    state: State<'_, Arc<AppState>>,
    input: AddBookmarkInput,
) -> Result<BookmarkRecord, String> {
    state.db.add_bookmark(&input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_bookmark(
    state: State<'_, Arc<AppState>>,
    bookmark_id: String,
) -> Result<(), String> {
    state
        .db
        .delete_bookmark(&bookmark_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_book_reader_prefs(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<Option<String>, String> {
    state
        .db
        .get_book_reader_prefs(&book_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_book_reader_prefs(
    state: State<'_, Arc<AppState>>,
    book_id: String,
    prefs_json: String,
) -> Result<(), String> {
    state
        .db
        .save_book_reader_prefs(&book_id, &prefs_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_comic_metadata(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<ComicMetadata, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let book = shared
            .db
            .get_book_source(&book_id)
            .map_err(|e| e.to_string())?;
        inspect_comic_archive(Path::new(&book.source_uri), &book.format).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_txt_document(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<TxtDocument, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let book = shared
            .db
            .get_book_source(&book_id)
            .map_err(|e| e.to_string())?;
        parse_txt_document(Path::new(&book.source_uri)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
