use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::backup::{self, BackupExportSummary, BackupRestoreSummary};
use crate::AppState;

#[tauri::command]
pub async fn export_backup_zip(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    target_path: String,
    include_books: bool,
) -> Result<BackupExportSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(target_path);
        backup::export_backup_zip(
            Some(&app),
            &shared.db,
            &shared.cover_cache,
            &path,
            include_books,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_backup_zip(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    source_path: String,
) -> Result<BackupRestoreSummary, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(source_path);
        backup::restore_backup_zip(
            Some(&app),
            &shared.db,
            &shared.cover_cache,
            &shared.data_dir,
            &path,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pick_and_export_backup_zip(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    include_books: bool,
) -> Result<Option<BackupExportSummary>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let shared = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let saf = crate::fs_platform::android_saf::AndroidSafStorage::new(app.clone());
            let suggested = if include_books {
                "leitor-backup-completo.zip"
            } else {
                "leitor-backup.zip"
            };
            let Some((target_uri, label)) = saf
                .pick_save_backup_file(suggested)
                .map_err(|e| e.to_string())?
            else {
                return Ok(None);
            };

            let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
            let tmp_zip = cache_dir.join(format!("backup_export_{}.zip", uuid::Uuid::now_v7()));
            let mut summary = backup::export_backup_zip(
                Some(&app),
                &shared.db,
                &shared.cover_cache,
                &tmp_zip,
                include_books,
            )
            .map_err(|e| e.to_string())?;

            let copy_res = (|| -> Result<(), String> {
                use std::io::Write;
                let expected_size = std::fs::metadata(&tmp_zip)
                    .map_err(|e| format!("Falha ao verificar backup gerado: {e}"))?
                    .len();
                if expected_size == 0 {
                    return Err("O arquivo de backup gerado está vazio (0 bytes).".to_string());
                }
                let mut reader = std::fs::File::open(&tmp_zip).map_err(|e| e.to_string())?;
                let mut writer = saf
                    .open_file_writable(&target_uri)
                    .map_err(|e| e.to_string())?;
                let copied = std::io::copy(&mut reader, &mut writer).map_err(|e| e.to_string())?;
                writer.flush().map_err(|e| format!("Falha ao concluir gravação do backup: {e}"))?;
                let _ = writer.sync_all();
                if copied == 0 || copied != expected_size {
                    return Err(format!(
                        "Gravação incompleta do backup no Android ({copied} de {expected_size} bytes)."
                    ));
                }
                Ok(())
            })();
            let _ = std::fs::remove_file(&tmp_zip);
            copy_res?;

            summary.output_path = label;
            Ok(Some(summary))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, state, include_books);
        Err("Use o diálogo de salvar padrão no desktop.".to_string())
    }
}

#[tauri::command]
pub async fn pick_and_restore_backup_zip(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<BackupRestoreSummary>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let shared = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let saf = crate::fs_platform::android_saf::AndroidSafStorage::new(app.clone());
            let Some((source_uri, _label)) = saf
                .pick_open_backup_file()
                .map_err(|e| e.to_string())?
            else {
                return Ok(None);
            };

            let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
            let tmp_zip = cache_dir.join(format!("backup_restore_{}.zip", uuid::Uuid::now_v7()));

            let copy_res = (|| -> Result<(), String> {
                use std::io::Write;
                let mut reader = saf
                    .open_file_readable_uri(&source_uri)
                    .map_err(|e| e.to_string())?;
                let mut writer = std::fs::File::create(&tmp_zip).map_err(|e| e.to_string())?;
                let copied = std::io::copy(&mut reader, &mut writer).map_err(|e| e.to_string())?;
                writer.flush().map_err(|e| e.to_string())?;
                let _ = writer.sync_all();
                if copied == 0 {
                    return Err("O arquivo de backup selecionado está vazio (0 bytes).".to_string());
                }
                Ok(())
            })();
            if let Err(err) = copy_res {
                let _ = std::fs::remove_file(&tmp_zip);
                return Err(err);
            }

            let res = backup::restore_backup_zip(
                Some(&app),
                &shared.db,
                &shared.cover_cache,
                &shared.data_dir,
                &tmp_zip,
            )
            .map_err(|e| e.to_string());
            let _ = std::fs::remove_file(&tmp_zip);
            res.map(Some)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, state);
        Err("Use o diálogo de abrir padrão no desktop.".to_string())
    }
}
