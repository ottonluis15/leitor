use std::sync::Arc;

use tauri::State;

use crate::db::reviews::{BookDetails, BookReviewRecord};
use crate::AppState;

#[tauri::command]
pub fn get_book_details(
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<BookDetails, String> {
    state.db.get_book_details(&book_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_book_review(
    state: State<'_, Arc<AppState>>,
    book_id: String,
    rating: Option<i32>,
    review_text: Option<String>,
) -> Result<BookReviewRecord, String> {
    state
        .db
        .save_book_review(&book_id, rating, review_text.as_deref())
        .map_err(|e| e.to_string())
}
