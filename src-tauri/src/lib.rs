pub mod backup;
pub mod cache;
pub mod commands;
pub mod db;
pub mod dictionary;
pub mod export;
pub mod formats;
pub mod fs_platform;
pub mod importer;
pub mod protocol;
pub mod security;

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use cache::covers::CoverCache;
use cache::{DiskLruCache, DEFAULT_CACHE_MAX_BYTES};
use db::Database;
use tauri::Manager;

pub struct AppState {
    pub data_dir: PathBuf,
    pub db: Database,
    pub page_cache: DiskLruCache,
    pub cover_cache: CoverCache,
    pub import_cancel: AtomicBool,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());

    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_android_fs::init());

    #[cfg(any(target_os = "ios", target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_scoped_bookmarks::init());

    builder
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let cache_root = app.path().app_cache_dir()?;

            let db = Database::open_file(&data_dir.join("leitor.db"))?;
            let _ = db.purge_deleted_books();
            let _ = db.purge_deleted_annotations();

            let page_cache = DiskLruCache::new(cache_root.join("comic_pages"), DEFAULT_CACHE_MAX_BYTES)?;
            let cover_cache = CoverCache::new(cache_root.join("covers"))?;

            app.manage(Arc::new(AppState {
                data_dir,
                db,
                page_cache,
                cover_cache,
                import_cancel: AtomicBool::new(false),
            }));
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("book", |ctx, request, responder| {
            let app_handle = ctx.app_handle().clone();
            let state = app_handle.state::<Arc<AppState>>().inner().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let response = protocol::handle_book_request(app_handle, state, request);
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            // Biblioteca
            commands::library::list_books,
            commands::library::get_home_summary,
            commands::library::toggle_favorite,
            commands::library::update_book_media_type,
            commands::library::update_book_metadata,
            commands::library::save_book_cover,
            commands::library::list_books_missing_covers,
            commands::library::soft_delete_book,
            commands::library::restore_book,
            commands::library::relocate_book_file,
            // Coleções
            commands::collections::list_collections,
            commands::collections::create_collection,
            commands::collections::rename_collection,
            commands::collections::delete_collection,
            commands::collections::add_book_to_collection,
            commands::collections::remove_book_from_collection,
            commands::collections::get_book_collections,
            // Importação e pastas monitoradas
            commands::import::import_files,
            commands::import::import_folder,
            commands::import::inspect_folder_image_structure,
            commands::import::pick_folder_for_import,
            commands::import::pick_and_import_folder,
            commands::import::pick_and_import_files,
            commands::import::reprocess_library_books,
            commands::import::cancel_import,
            commands::import::list_import_runs,
            commands::import::get_import_run_items,
            commands::import::list_watched_folders,
            commands::import::rescan_watched_folder,
            commands::import::remove_watched_folder,
            // Detalhes e avaliação
            commands::reviews::get_book_details,
            commands::reviews::save_book_review,
            // Leitor, progresso e marcadores
            commands::reader::get_reading_progress,
            commands::reader::save_reading_progress,
            commands::reader::list_bookmarks,
            commands::reader::add_bookmark,
            commands::reader::delete_bookmark,
            commands::reader::get_book_reader_prefs,
            commands::reader::save_book_reader_prefs,
            commands::reader::get_comic_metadata,
            commands::reader::get_epub_entry_sizes,
            commands::reader::read_txt_document,
            // Anotações e exportação Markdown
            commands::annotations::list_annotations,
            commands::annotations::create_annotation,
            commands::annotations::update_annotation,
            commands::annotations::soft_delete_annotation,
            commands::annotations::restore_annotation,
            commands::annotations::export_annotations_markdown,
            // Ajustes
            commands::settings::get_app_settings,
            commands::settings::save_app_settings,
            // Backup e restauração
            commands::backup::export_backup_zip,
            commands::backup::restore_backup_zip,
            commands::backup::pick_and_export_backup_zip,
            commands::backup::pick_and_restore_backup_zip,
            // Dicionários offline (WikDict) e histórico
            commands::dictionary::list_dictionary_pairs,
            commands::dictionary::download_dictionary,
            commands::dictionary::remove_dictionary_pair,
            commands::dictionary::lookup_dictionary_word,
            commands::dictionary::list_dictionary_history,
            commands::dictionary::delete_dictionary_history_item,
            commands::dictionary::clear_dictionary_history,
            // Tabelas de leitura
            commands::tables::list_reading_tables,
            commands::tables::ensure_default_reading_table,
            commands::tables::create_reading_table,
            commands::tables::update_reading_table,
            commands::tables::duplicate_reading_table,
            commands::tables::soft_delete_reading_table,
            commands::tables::restore_reading_table,
            commands::tables::list_reading_table_rows,
            commands::tables::create_reading_table_row,
            commands::tables::update_reading_table_row,
            commands::tables::soft_delete_reading_table_row,
            commands::tables::restore_reading_table_row,
            commands::tables::list_history_books_for_table,
            commands::tables::import_history_books_into_table,
            // PoCs / Diagnóstico (Fase 0)
            commands::poc::poc_get_diagnostics,
            commands::poc::poc_register_folder,
            commands::poc::poc_list_watched_folders,
            commands::poc::poc_rescan_folder,
            commands::poc::poc_register_file,
            commands::poc::poc_create_security_test_epub,
            commands::poc::poc_sanitize_preview,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao executar o aplicativo Leitor");
}
