//! Adaptador Android Storage Access Framework (SAF) via `tauri-plugin-android-fs`.
//! Compilado apenas em alvos Android (`#[cfg(target_os = "android")]`).
//! Garante acesso persistente a pastas selecionadas pelo usuário no Android 10+ (API 29+).

use tauri::AppHandle;
use tauri_plugin_android_fs::{AndroidFsExt, Entry, FileAccessMode, FileUri, PersistableAccessMode};

use super::{is_supported_extension, FolderEntry, PlatformStorage, ReadSeek, StorageError};

pub struct AndroidSafStorage {
    app: AppHandle,
}

impl AndroidSafStorage {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// Solicita permissão persistente de leitura para um Tree URI selecionado pelo usuário.
    pub fn persist_folder_uri(&self, tree_uri: &str) -> Result<(), StorageError> {
        let uri: FileUri = serde_json::from_str(tree_uri)
            .map_err(|e| StorageError::PermissionLost(format!("URI SAF inválido: {e}")))?;
        self.app
            .android_fs()
            .take_persistable_uri_permission(&uri, PersistableAccessMode::Read)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
        Ok(())
    }

    fn walk_dir_uri(
        &self,
        uri: &FileUri,
        include_subdirs: bool,
        out: &mut Vec<FolderEntry>,
    ) -> Result<(), StorageError> {
        let api = self.app.android_fs();
        let entries = api
            .read_dir(uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;

        for entry in entries {
            match entry {
                Entry::File { name, uri, len, .. } => {
                    let extension = std::path::Path::new(&name)
                        .extension()
                        .map(|s| s.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    let serialized_uri = serde_json::to_string(&uri)
                        .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
                    out.push(FolderEntry {
                        uri: serialized_uri,
                        file_name: name,
                        supported: is_supported_extension(&extension),
                        extension,
                        size: len,
                        modified_at: None,
                    });
                }
                Entry::Dir { uri: sub_uri, .. } if include_subdirs => {
                    self.walk_dir_uri(&sub_uri, true, out)?;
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
        let uri: FileUri = serde_json::from_str(folder_uri)
            .map_err(|e| StorageError::PermissionLost(format!("URI SAF inválido: {e}")))?;
        let mut results = Vec::new();
        self.walk_dir_uri(&uri, include_subdirs, &mut results)?;
        Ok(results)
    }

    fn open_stream(
        &self,
        source_uri: &str,
        _bookmark_blob: Option<&[u8]>,
    ) -> Result<Box<dyn ReadSeek>, StorageError> {
        let uri: FileUri = serde_json::from_str(source_uri)
            .map_err(|e| StorageError::PermissionLost(format!("URI SAF inválido: {e}")))?;
        let file = self
            .app
            .android_fs()
            .open_file(&uri, FileAccessMode::Read)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
        Ok(Box::new(file))
    }

    fn verify_access(
        &self,
        folder_uri: &str,
        _bookmark_blob: Option<&[u8]>,
    ) -> Result<(), StorageError> {
        let uri: FileUri = serde_json::from_str(folder_uri)
            .map_err(|e| StorageError::PermissionLost(format!("URI SAF inválido: {e}")))?;
        let _ = self
            .app
            .android_fs()
            .read_dir(&uri)
            .map_err(|e| StorageError::PermissionLost(e.to_string()))?;
        Ok(())
    }
}
