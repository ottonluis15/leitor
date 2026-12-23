pub mod desktop;

#[cfg(target_os = "android")]
pub mod android_saf;

#[cfg(target_os = "ios")]
pub mod ios_bookmark;

use std::io::{Read, Seek};

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub trait ReadSeek: Read + Seek + Send {}
impl<T: Read + Seek + Send> ReadSeek for T {}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub uri: String,
    pub file_name: String,
    pub extension: String,
    pub size: u64,
    pub modified_at: Option<i64>,
    pub supported: bool,
}

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("Permissão de acesso à pasta foi revogada ou expirou: {0}")]
    PermissionLost(String),
    #[error("Pasta ou arquivo não encontrado: {0}")]
    NotFound(String),
    #[error("Operação não suportada nesta plataforma: {0}")]
    Unsupported(String),
    #[error("Erro de E/S: {0}")]
    Io(#[from] std::io::Error),
}

pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "epub", "pdf", "mobi", "azw3", "fb2", "txt", "cbz", "cbr", "cb7",
];

pub fn is_supported_extension(ext: &str) -> bool {
    SUPPORTED_EXTENSIONS.contains(&ext.to_lowercase().as_str())
}

pub trait PlatformStorage {
    fn list_folder_recursive(
        &self,
        folder_uri: &str,
        bookmark_blob: Option<&[u8]>,
        include_subdirs: bool,
    ) -> Result<Vec<FolderEntry>, StorageError>;

    fn open_stream(
        &self,
        source_uri: &str,
        bookmark_blob: Option<&[u8]>,
    ) -> Result<Box<dyn ReadSeek>, StorageError>;

    fn verify_access(&self, folder_uri: &str, bookmark_blob: Option<&[u8]>) -> Result<(), StorageError>;
}
