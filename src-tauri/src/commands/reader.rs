use std::collections::HashMap;
use std::sync::Arc;

use tauri::{AppHandle, State};
use zip::ZipArchive;

use crate::db::reader::{
    AddBookmarkInput, BookmarkRecord, ReadingProgressRecord, SaveReadingProgressInput,
};
use crate::formats::comic::{inspect_comic_from_file, ComicChapter, ComicMetadata};
use crate::formats::txt::{read_txt_document_from_file, TxtDocument};
use crate::fs_platform::open_source_file;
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
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<ComicMetadata, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let book = shared
            .db
            .get_book_source(&book_id)
            .map_err(|e| e.to_string())?;
        if book.format == "imgdir" || book.format == "image" {
            let pages = shared
                .db
                .list_book_image_pages(&book_id)
                .map_err(|e| e.to_string())?;
            let page_names: Vec<String> = pages.iter().map(|p| p.page_name.clone()).collect();
            let mut chapters: Vec<ComicChapter> = Vec::new();
            for page in &pages {
                if let Some(ch_name) = page.chapter_name.as_deref().filter(|s| !s.trim().is_empty()) {
                    if let Some(last) = chapters.last_mut().filter(|c| c.title == ch_name) {
                        last.page_count += 1;
                    } else {
                        chapters.push(ComicChapter {
                            title: ch_name.to_string(),
                            start_page: page.page_index,
                            page_count: 1,
                        });
                    }
                }
            }
            return Ok(ComicMetadata {
                format: book.format,
                page_count: page_names.len(),
                page_names,
                info: None,
                chapters,
            });
        }
        let file = open_source_file(Some(&app), &book.source_uri).map_err(|e| e.to_string())?;
        inspect_comic_from_file(file, &book.format).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_epub_entry_sizes(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<HashMap<String, u64>, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let book = shared
            .db
            .get_book_source(&book_id)
            .map_err(|e| e.to_string())?;
        let file = open_source_file(Some(&app), &book.source_uri).map_err(|e| e.to_string())?;
        read_epub_entry_sizes_from_file(file)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lê os tamanhos descomprimidos diretamente do Central Directory do ZIP (zero descompressão),
/// garantindo cálculo real de progresso em capítulos e livro inteiro no `foliate-js`.
pub fn read_epub_entry_sizes_from_file(file: std::fs::File) -> Result<HashMap<String, u64>, String> {
    let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
    let mut sizes = HashMap::with_capacity(archive.len());
    for idx in 0..archive.len() {
        if let Ok(entry) = archive.by_index_raw(idx) {
            if let Ok(name) = entry.name() {
                let key = name.into_owned();
                sizes.insert(key.to_lowercase(), entry.size());
                sizes.insert(key, entry.size());
            }
        }
    }
    Ok(sizes)
}

#[tauri::command]
pub async fn read_txt_document(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    book_id: String,
) -> Result<TxtDocument, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let book = shared
            .db
            .get_book_source(&book_id)
            .map_err(|e| e.to_string())?;
        let file = open_source_file(Some(&app), &book.source_uri).map_err(|e| e.to_string())?;
        read_txt_document_from_file(file).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn reads_epub_entry_sizes_from_central_directory() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("sizes.epub");
        let file = std::fs::File::create(&path).expect("create");
        let mut writer = zip::ZipWriter::new(file);
        writer
            .start_file("OEBPS/Ch1.xhtml", SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"<html><body>Hello World!</body></html>").unwrap();
        writer.finish().unwrap();

        let reader = std::fs::File::open(&path).expect("open");
        let sizes = read_epub_entry_sizes_from_file(reader).expect("sizes");
        assert_eq!(sizes.get("OEBPS/Ch1.xhtml").copied(), Some(38));
        assert_eq!(sizes.get("oebps/ch1.xhtml").copied(), Some(38));
    }
}
