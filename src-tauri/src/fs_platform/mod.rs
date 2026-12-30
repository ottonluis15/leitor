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
    #[serde(default)]
    pub relative_dir: String,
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

pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif"];

pub fn is_supported_extension(ext: &str) -> bool {
    SUPPORTED_EXTENSIONS.contains(&ext.to_lowercase().as_str())
}

pub fn is_image_extension(ext: &str) -> bool {
    IMAGE_EXTENSIONS.contains(&ext.to_lowercase().as_str())
}

pub fn is_supported_or_image_extension(ext: &str) -> bool {
    is_supported_extension(ext) || is_image_extension(ext)
}

pub fn is_android_saf_uri(uri: &str) -> bool {
    let trimmed = uri.trim_start();
    trimmed.starts_with("content://") || trimmed.starts_with('{')
}

/// Abre um arquivo de leitura unificando caminhos Desktop (`std::fs::File`)
/// e URIs Android SAF (`FsUri` em JSON ou `content://`) via `tauri-plugin-android-fs`.
pub fn open_source_file(
    app: Option<&tauri::AppHandle>,
    source_uri: &str,
) -> Result<std::fs::File, StorageError> {
    #[cfg(target_os = "android")]
    {
        if is_android_saf_uri(source_uri) {
            let handle = app.ok_or_else(|| {
                StorageError::PermissionLost(
                    "Contexto do aplicativo indisponível para abrir URI Android SAF.".to_string(),
                )
            })?;
            return android_saf::AndroidSafStorage::new(handle.clone()).open_file(source_uri);
        }
    }
    let _ = app;
    std::fs::File::open(source_uri).map_err(StorageError::Io)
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
