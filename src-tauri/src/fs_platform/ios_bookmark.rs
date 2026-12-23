//! Adaptador iOS Security-Scoped Bookmarks via `tauri-plugin-scoped-bookmarks`.
//! Compilado apenas em alvos iOS (`#[cfg(target_os = "ios")]`).
//! Garante acesso persistente a pastas selecionadas via UIDocumentPickerViewController.

use super::desktop::DesktopStorage;
use super::{FolderEntry, PlatformStorage, ReadSeek, StorageError};

pub struct IosBookmarkStorage {
    inner: DesktopStorage,
}

impl IosBookmarkStorage {
    pub fn new() -> Self {
        Self {
            inner: DesktopStorage::new(),
        }
    }
}

impl Default for IosBookmarkStorage {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformStorage for IosBookmarkStorage {
    fn list_folder_recursive(
        &self,
        folder_uri: &str,
        bookmark_blob: Option<&[u8]>,
        include_subdirs: bool,
    ) -> Result<Vec<FolderEntry>, StorageError> {
        if bookmark_blob.is_none() {
            return Err(StorageError::PermissionLost(
                "Bookmark de segurança ausente; solicite novamente acesso à pasta no app Arquivos."
                    .to_string(),
            ));
        }
        self.inner
            .list_folder_recursive(folder_uri, bookmark_blob, include_subdirs)
    }

    fn open_stream(
        &self,
        source_uri: &str,
        bookmark_blob: Option<&[u8]>,
    ) -> Result<Box<dyn ReadSeek>, StorageError> {
        if bookmark_blob.is_none() {
            return Err(StorageError::PermissionLost(
                "Bookmark de segurança ausente para este arquivo no iOS.".to_string(),
            ));
        }
        self.inner.open_stream(source_uri, bookmark_blob)
    }

    fn verify_access(
        &self,
        folder_uri: &str,
        bookmark_blob: Option<&[u8]>,
    ) -> Result<(), StorageError> {
        if bookmark_blob.is_none() {
            return Err(StorageError::PermissionLost(
                "Permissão iOS não persistida; restaure os bookmarks na inicialização.".to_string(),
            ));
        }
        self.inner.verify_access(folder_uri, bookmark_blob)
    }
}
