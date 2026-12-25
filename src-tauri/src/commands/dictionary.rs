use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::db::dictionary::{DictionaryHistoryItem, DictionaryHistoryQuery};
use crate::dictionary::{
    download_and_install_dictionary, list_dictionaries, lookup_word, remove_dictionary,
    DictionaryLookupInput, DictionaryLookupResult, DictionaryPairInfo,
};
use crate::AppState;

#[tauri::command]
pub fn list_dictionary_pairs(state: State<'_, Arc<AppState>>) -> Vec<DictionaryPairInfo> {
    list_dictionaries(&state.data_dir)
}

#[tauri::command]
pub async fn download_dictionary(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    pair: String,
) -> Result<DictionaryPairInfo, String> {
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        download_and_install_dictionary(Some(&app), &data_dir, &pair).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Falha ao executar tarefa de download: {e}"))?
}

#[tauri::command]
pub fn remove_dictionary_pair(
    state: State<'_, Arc<AppState>>,
    pair: String,
) -> Result<(), String> {
    remove_dictionary(&state.data_dir, &pair).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lookup_dictionary_word(
    state: State<'_, Arc<AppState>>,
    input: DictionaryLookupInput,
) -> Result<DictionaryLookupResult, String> {
    lookup_word(&state.data_dir, &state.db, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_dictionary_history(
    state: State<'_, Arc<AppState>>,
    query: Option<DictionaryHistoryQuery>,
) -> Result<Vec<DictionaryHistoryItem>, String> {
    state
        .db
        .list_dictionary_history(&query.unwrap_or_default())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_dictionary_history_item(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .db
        .delete_dictionary_history_item(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_dictionary_history(state: State<'_, Arc<AppState>>) -> Result<usize, String> {
    state
        .db
        .clear_dictionary_history()
        .map_err(|e| e.to_string())
}
