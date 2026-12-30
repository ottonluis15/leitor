use std::fs::File;
use std::path::Path;
use std::time::UNIX_EPOCH;

use walkdir::WalkDir;

use super::{is_supported_or_image_extension, FolderEntry, PlatformStorage, ReadSeek, StorageError};

pub struct DesktopStorage;

impl DesktopStorage {
    pub fn new() -> Self {
        Self
    }
}

impl Default for DesktopStorage {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformStorage for DesktopStorage {
    fn list_folder_recursive(
        &self,
        folder_uri: &str,
        _bookmark_blob: Option<&[u8]>,
        include_subdirs: bool,
    ) -> Result<Vec<FolderEntry>, StorageError> {
        let root = Path::new(folder_uri);
        if !root.exists() || !root.is_dir() {
            return Err(StorageError::NotFound(folder_uri.to_string()));
        }

        let max_depth = if include_subdirs { usize::MAX } else { 1 };
        let mut entries = Vec::new();

        for item in WalkDir::new(root).max_depth(max_depth).follow_links(false) {
            let entry = match item {
                Ok(e) => e,
                Err(_) => continue,
            };
            if !entry.file_type().is_file() {
                continue;
            }

            let path = entry.path();
            let file_name = path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            let extension = path
                .extension()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_default();

            let metadata = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };

            let modified_at = metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64);

            let relative_dir = path
                .parent()
                .and_then(|p| p.strip_prefix(root).ok())
                .map(|rel| rel.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();

            entries.push(FolderEntry {
                uri: path.to_string_lossy().to_string(),
                file_name,
                supported: is_supported_or_image_extension(&extension),
                extension,
                size: metadata.len(),
                modified_at,
                relative_dir,
            });
        }

        entries.sort_by_key(|a| a.uri.to_lowercase());
        Ok(entries)
    }

    fn open_stream(
        &self,
        source_uri: &str,
        _bookmark_blob: Option<&[u8]>,
    ) -> Result<Box<dyn ReadSeek>, StorageError> {
        let path = Path::new(source_uri);
        if !path.exists() {
            return Err(StorageError::NotFound(source_uri.to_string()));
        }
        let file = File::open(path)?;
        Ok(Box::new(file))
    }

    fn verify_access(
        &self,
        folder_uri: &str,
        _bookmark_blob: Option<&[u8]>,
    ) -> Result<(), StorageError> {
        let path = Path::new(folder_uri);
        if !path.exists() || !path.is_dir() {
            return Err(StorageError::NotFound(folder_uri.to_string()));
        }
        let _ = std::fs::read_dir(path)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_recursively_and_flags_supported_formats() {
        let dir = tempfile::tempdir().expect("tempdir");
        let sub = dir.path().join("mangas");
        std::fs::create_dir_all(&sub).expect("mkdir");
        std::fs::write(dir.path().join("livro.epub"), b"epub").expect("write epub");
        std::fs::write(sub.join("vol01.cbz"), b"cbz").expect("write cbz");
        std::fs::write(sub.join("notas.docx"), b"doc").expect("write docx");

        let storage = DesktopStorage::new();
        let all = storage
            .list_folder_recursive(dir.path().to_str().unwrap(), None, true)
            .expect("scan");
        assert_eq!(all.len(), 3);
        assert_eq!(all.iter().filter(|e| e.supported).count(), 2);

        let shallow = storage
            .list_folder_recursive(dir.path().to_str().unwrap(), None, false)
            .expect("shallow scan");
        assert_eq!(shallow.len(), 1);
    }
}
