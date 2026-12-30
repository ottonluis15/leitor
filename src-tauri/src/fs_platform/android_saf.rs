//! Adaptador Android Storage Access Framework (SAF) via `tauri-plugin-android-fs` 31.0.1.
//! Compilado apenas em alvos Android (`#[cfg(target_os = "android")]`).
//! Garante acesso persistente a pastas e arquivos selecionados pelo usuário no Android 10+ (API 29+).

use std::time::UNIX_EPOCH;

use tauri::AppHandle;
use tauri_plugin_android_fs::{AndroidFsExt, Entry, FsUri};

use super::{is_supported_or_image_extension, FolderEntry, PlatformStorage, ReadSeek, StorageError};

pub fn parse_fs_uri(raw: &str) -> Result<FsUri, StorageError> {
    let trimmed = raw.trim();
    if trimmed.starts_with('{') {
        FsUri::from_json_str(trimmed)
            .map_err(|e| StorageError::PermissionLost(format!("URI SAF inválido: {e}")))
    } else {
        Ok(FsUri::from_uri(trimmed))
    }
}

pub struct AndroidSafStorage {
    app: AppHandle,
}

impl AndroidSafStorage {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// Solicita permissão persistente de leitura para um Tree URI selecionado pelo usuário.
    pub fn persist_folder_uri(&self, tree_uri: &str) -> Result<(), StorageError> {
        let uri = parse_fs_uri(tree_uri)?;
        self.app
            .android_fs()
            .picker()
            .persist_uri_permission(&uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
        Ok(())
    }

    /// Abre um arquivo SAF em modo leitura retornando um `std::fs::File` com `Read + Seek`.
    pub fn open_file(&self, source_uri: &str) -> Result<std::fs::File, StorageError> {
        let uri = parse_fs_uri(source_uri)?;
        self.app
            .android_fs()
            .open_file_readable(&uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))
    }

    pub fn open_file_readable_uri(&self, uri: &FsUri) -> Result<std::fs::File, StorageError> {
        self.app
            .android_fs()
            .open_file_readable(uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))
    }

    pub fn open_file_writable(&self, uri: &FsUri) -> Result<std::fs::File, StorageError> {
        self.app
            .android_fs()
            .open_file_writable(uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))
    }

    /// Abre o seletor nativo Android para salvar arquivo de backup `.zip`.
    pub fn pick_save_backup_file(
        &self,
        suggested_name: &str,
    ) -> Result<Option<(FsUri, String)>, StorageError> {
        let api = self.app.android_fs();
        let Some(uri) = api
            .picker()
            .save_file(None, suggested_name, Some("application/zip"), false)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?
        else {
            return Ok(None);
        };
        let label = api.get_name_or_last_path_segment(&uri);
        Ok(Some((uri, label)))
    }

    /// Abre o seletor nativo Android para escolher arquivo de backup `.zip`.
    pub fn pick_open_backup_file(&self) -> Result<Option<(FsUri, String)>, StorageError> {
        let api = self.app.android_fs();
        let Some(uri) = api
            .picker()
            .pick_file(None, &["application/zip", "application/octet-stream", "*/*"], false)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?
        else {
            return Ok(None);
        };
        let label = api.get_name_or_last_path_segment(&uri);
        Ok(Some((uri, label)))
    }

    /// Abre o seletor nativo de pastas do Android (ACTION_OPEN_DOCUMENT_TREE),
    /// persiste a permissão e retorna `(uri_json, display_name)`.
    pub fn pick_dir_and_persist(&self) -> Result<Option<(String, String)>, StorageError> {
        let api = self.app.android_fs();
        let Some(uri) = api
            .picker()
            .pick_dir(None, false)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?
        else {
            return Ok(None);
        };

        api.picker()
            .persist_uri_permission(&uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;

        let display_name = api.get_name_or_last_path_segment(&uri);
        let serialized_uri = uri
            .to_json_string()
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;

        Ok(Some((serialized_uri, display_name)))
    }

    /// Abre o seletor nativo de múltiplos arquivos do Android (ACTION_OPEN_DOCUMENT),
    /// tenta persistir a permissão de leitura e retorna as entradas selecionadas.
    pub fn pick_files_and_persist(&self) -> Result<Vec<FolderEntry>, StorageError> {
        let api = self.app.android_fs();
        let uris = api
            .picker()
            .pick_files(None, &["*/*"], false)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;

        let mut out = Vec::with_capacity(uris.len());
        for uri in uris {
            let _ = api.picker().persist_uri_permission(&uri);
            let name = api.get_name_or_last_path_segment(&uri);
            let len = api.get_len(&uri).unwrap_or(0);
            let extension = std::path::Path::new(&name)
                .extension()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let serialized_uri = uri
                .to_json_string()
                .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
            out.push(FolderEntry {
                uri: serialized_uri,
                file_name: name,
                supported: is_supported_or_image_extension(&extension),
                extension,
                size: len,
                modified_at: None,
                relative_dir: String::new(),
            });
        }
        Ok(out)
    }

    fn walk_dir_uri(
        &self,
        uri: &FsUri,
        include_subdirs: bool,
        rel_prefix: &str,
        out: &mut Vec<FolderEntry>,
    ) -> Result<(), StorageError> {
        let api = self.app.android_fs();
        let entries = api
            .read_dir(uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;

        for entry in entries {
            match entry {
                Entry::File {
                    name,
                    uri,
                    len,
                    last_modified,
                    ..
                } => {
                    let extension = std::path::Path::new(&name)
                        .extension()
                        .map(|s| s.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    let serialized_uri = uri
                        .to_json_string()
                        .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
                    let modified_at = last_modified
                        .duration_since(UNIX_EPOCH)
                        .ok()
                        .map(|d| d.as_millis() as i64);
                    out.push(FolderEntry {
                        uri: serialized_uri,
                        file_name: name,
                        supported: is_supported_or_image_extension(&extension),
                        extension,
                        size: len,
                        modified_at,
                        relative_dir: rel_prefix.to_string(),
                    });
                }
                Entry::Dir {
                    uri: sub_uri,
                    name: dir_name,
                    ..
                } if include_subdirs => {
                    let next_prefix = if rel_prefix.is_empty() {
                        dir_name
                    } else {
                        format!("{rel_prefix}/{dir_name}")
                    };
                    self.walk_dir_uri(&sub_uri, true, &next_prefix, out)?;
                }
                Entry::Dir { .. } => {}
            }
        }
        Ok(())
    }
}

impl PlatformStorage for AndroidSafStorage {
    fn list_folder_recursive(
        &self,
        folder_uri: &str,
        _bookmark_blob: Option<&[u8]>,
        include_subdirs: bool,
    ) -> Result<Vec<FolderEntry>, StorageError> {
        let uri = parse_fs_uri(folder_uri)?;
        let mut results = Vec::new();
        self.walk_dir_uri(&uri, include_subdirs, "", &mut results)?;
        Ok(results)
    }

    fn open_stream(
        &self,
        source_uri: &str,
        _bookmark_blob: Option<&[u8]>,
    ) -> Result<Box<dyn ReadSeek>, StorageError> {
        let file = self.open_file(source_uri)?;
        Ok(Box::new(file))
    }

    fn verify_access(
        &self,
        folder_uri: &str,
        _bookmark_blob: Option<&[u8]>,
    ) -> Result<(), StorageError> {
        let uri = parse_fs_uri(folder_uri)?;
        let _ = self
            .app
            .android_fs()
            .read_dir(&uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
        Ok(())
    }
}
