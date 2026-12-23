use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::cache::covers::CoverCache;
use crate::db::{now_millis, Database, DbError, LATEST_SCHEMA_VERSION};
use crate::security::archive_guard::{
    read_bounded, validate_entry_path, validate_entry_size, ArchiveGuardError,
};

const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
const MAX_DB_BYTES: u64 = 256 * 1024 * 1024;
const MAX_COVER_BYTES: u64 = 10 * 1024 * 1024;

pub const BACKUP_WARNING_PT_BR: &str = "Este backup contém apenas o banco SQLite, capas em cache e configurações. Os arquivos originais das obras (EPUB, PDF, MOBI, HQs etc.) NÃO são incluídos.";

#[derive(Debug, Error)]
pub enum BackupError {
    #[error("Erro no banco de dados: {0}")]
    Db(#[from] DbError),
    #[error("Erro de E/S no backup: {0}")]
    Io(#[from] std::io::Error),
    #[error("Erro ao processar arquivo ZIP de backup: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("Erro de segurança no backup: {0}")]
    Guard(#[from] ArchiveGuardError),
    #[error("Erro ao serializar/ler JSON do backup: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Invalid(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub schema_version: i64,
    pub app_version: String,
    pub created_at: i64,
    pub includes_book_files: bool,
    pub books_count: usize,
    pub annotations_count: usize,
    pub covers_count: usize,
    pub warning: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportSummary {
    pub output_path: String,
    pub size_bytes: u64,
    pub books_count: usize,
    pub annotations_count: usize,
    pub covers_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRestoreSummary {
    pub books_count: usize,
    pub annotations_count: usize,
    pub covers_restored: usize,
    pub missing_books_count: usize,
    pub schema_version: i64,
}

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn create(prefix: &str) -> Result<Self, std::io::Error> {
        let path = std::env::temp_dir().join(format!("{prefix}_{}", Uuid::now_v7()));
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn is_valid_cover_filename(file_name: &str) -> bool {
    if let Some(stem) = file_name
        .strip_suffix("_thumb.webp")
        .or_else(|| file_name.strip_suffix("_detail.webp"))
    {
        !stem.is_empty() && stem.chars().all(|c| c.is_ascii_hexdigit())
    } else {
        false
    }
}

/// Exporta banco SQLite consistente (`VACUUM INTO`), configurações e capas WebP para um arquivo `.zip`.
/// Os arquivos originais das obras NÃO são incluídos.
pub fn export_backup_zip(
    db: &Database,
    cover_cache: &CoverCache,
    target_zip: &Path,
) -> Result<BackupExportSummary, BackupError> {
    let tmp = TempDirGuard::create("leitor_backup_export")?;
    let snapshot_path = tmp.path.join("leitor.db");
    db.export_snapshot(&snapshot_path)?;

    let (books_count, annotations_count) = db.count_books_and_annotations()?;
    let settings = db.get_app_settings()?;
    let schema_version = db.schema_version()?;

    let mut cover_files: Vec<(String, PathBuf)> = Vec::new();
    if cover_cache.root_dir().exists() {
        for entry in fs::read_dir(cover_cache.root_dir())? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if is_valid_cover_filename(name) {
                    cover_files.push((name.to_string(), path));
                }
            }
        }
    }
    cover_files.sort_by(|a, b| a.0.cmp(&b.0));

    let manifest = BackupManifest {
        schema_version,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        created_at: now_millis(),
        includes_book_files: false,
        books_count,
        annotations_count,
        covers_count: cover_files.len(),
        warning: BACKUP_WARNING_PT_BR.to_string(),
    };

    if let Some(parent) = target_zip.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(target_zip)?;
    let mut writer = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
    writer.start_file("manifest.json", options)?;
    writer.write_all(&manifest_bytes)?;

    let settings_bytes = serde_json::to_vec_pretty(&settings)?;
    writer.start_file("settings.json", options)?;
    writer.write_all(&settings_bytes)?;

    let db_bytes = fs::read(&snapshot_path)?;
    writer.start_file("leitor.db", options)?;
    writer.write_all(&db_bytes)?;

    for (name, path) in &cover_files {
        let bytes = fs::read(path)?;
        writer.start_file(format!("covers/{name}"), options)?;
        writer.write_all(&bytes)?;
    }

    writer.finish()?;

    let size_bytes = fs::metadata(target_zip)?.len();
    Ok(BackupExportSummary {
        output_path: target_zip.to_string_lossy().into_owned(),
        size_bytes,
        books_count,
        annotations_count,
        covers_count: cover_files.len(),
    })
}

/// Valida e restaura um backup `.zip` (SQLite + capas WebP + configurações embutidas no banco).
/// Rejeita caminhos inseguros (Zip Slip), tamanhos abusivos ou banco inválido sem corromper o atual.
pub fn restore_backup_zip(
    db: &Database,
    cover_cache: &CoverCache,
    source_zip: &Path,
) -> Result<BackupRestoreSummary, BackupError> {
    if !source_zip.is_file() {
        return Err(BackupError::Invalid(
            "Arquivo de backup não encontrado.".to_string(),
        ));
    }

    let tmp = TempDirGuard::create("leitor_backup_restore")?;
    let tmp_covers = tmp.path.join("covers");
    fs::create_dir_all(&tmp_covers)?;
    let extracted_db = tmp.path.join("leitor.db");

    let file = File::open(source_zip)?;
    let mut archive = ZipArchive::new(file)?;

    let mut has_db = false;
    let mut staged_covers: Vec<String> = Vec::new();

    for idx in 0..archive.len() {
        let entry = archive.by_index(idx)?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry.name()?.to_string();
        let safe_name = validate_entry_path(&raw_name)?;
        let compressed_size = entry.compressed_size();
        let uncompressed_size = entry.size();

        if safe_name == "manifest.json" {
            validate_entry_size(&safe_name, compressed_size, uncompressed_size, MAX_MANIFEST_BYTES)?;
            let bytes = read_bounded(entry, &safe_name, MAX_MANIFEST_BYTES)?;
            let manifest: BackupManifest = serde_json::from_slice(&bytes)?;
            if manifest.schema_version > LATEST_SCHEMA_VERSION {
                return Err(BackupError::Invalid(format!(
                    "Este backup foi criado por uma versão mais recente do Leitor (esquema v{}, suportado até v{}).",
                    manifest.schema_version, LATEST_SCHEMA_VERSION
                )));
            }
        } else if safe_name == "leitor.db" {
            validate_entry_size(&safe_name, compressed_size, uncompressed_size, MAX_DB_BYTES)?;
            let bytes = read_bounded(entry, &safe_name, MAX_DB_BYTES)?;
            fs::write(&extracted_db, bytes)?;
            has_db = true;
        } else if let Some(cover_name) = safe_name.strip_prefix("covers/") {
            if !is_valid_cover_filename(cover_name) {
                return Err(BackupError::Invalid(format!(
                    "Nome de capa inválido no backup: {cover_name}"
                )));
            }
            validate_entry_size(&safe_name, compressed_size, uncompressed_size, MAX_COVER_BYTES)?;
            let bytes = read_bounded(entry, &safe_name, MAX_COVER_BYTES)?;
            fs::write(tmp_covers.join(cover_name), bytes)?;
            staged_covers.push(cover_name.to_string());
        }
    }

    if !has_db {
        return Err(BackupError::Invalid(
            "Arquivo de backup inválido: banco leitor.db ausente.".to_string(),
        ));
    }

    // Só substitui o banco depois de validar o conteúdo do ZIP; rollback automático se falhar.
    let schema_version = db.replace_from_file(&extracted_db)?;

    fs::create_dir_all(cover_cache.root_dir())?;
    let mut covers_restored = 0usize;
    for cover_name in staged_covers {
        let src = tmp_covers.join(&cover_name);
        let dst = cover_cache.root_dir().join(&cover_name);
        fs::copy(src, dst)?;
        covers_restored += 1;
    }

    let (books_count, annotations_count, missing_books_count) =
        db.reconcile_local_file_availability()?;

    Ok(BackupRestoreSummary {
        books_count,
        annotations_count,
        covers_restored,
        missing_books_count,
        schema_version,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::covers::CoverSize;
    use crate::db::settings::AppSettings;
    use crate::db::tests::sample_book;
    use image::{DynamicImage, ImageBuffer, ImageFormat, Rgba};
    use std::io::Cursor;

    fn sample_png() -> Vec<u8> {
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_fn(200, 300, |x, y| Rgba([(x % 255) as u8, (y % 255) as u8, 80, 255]));
        let mut bytes = Vec::new();
        DynamicImage::ImageRgba8(img)
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .expect("png");
        bytes
    }

    #[test]
    fn roundtrip_export_and_restore_preserves_db_settings_and_covers() {
        let src_dir = tempfile::tempdir().expect("src dir");
        let dst_dir = tempfile::tempdir().expect("dst dir");
        let zip_path = src_dir.path().join("leitor-backup.zip");

        let src_db = Database::open_file(&src_dir.path().join("leitor.db")).expect("src db");
        let src_covers = CoverCache::new(src_dir.path().join("covers")).expect("src covers");
        let (cover_hash, ratio) = src_covers.store(&sample_png()).expect("store cover");

        let mut input = sample_book("/inexistente/livro.epub", "hash-bkp-1", "Vidas Secas");
        input.cover_hash = Some(cover_hash.clone());
        input.cover_ratio = Some(ratio);
        let (book, _) = src_db.register_or_get_book(&input).expect("insert book");
        src_db
            .upsert_reading_progress(&book.id, "cfi", "epubcfi(/6/4!/4/2)", 63.0)
            .expect("progress");
        src_db
            .insert_annotation_for_test(
                &book.id,
                "highlight",
                Some("Baleia olhou para Fabiano."),
                Some("Cena marcante"),
                "epubcfi(/6/4!/4/2)",
            )
            .expect("annotation");

        let custom_settings = AppSettings {
            theme_id: "oled".to_string(),
            onboarding_completed: true,
            ..Default::default()
        };
        src_db.save_app_settings(&custom_settings).expect("settings");

        let exported = export_backup_zip(&src_db, &src_covers, &zip_path).expect("export");
        assert_eq!(exported.books_count, 1);
        assert_eq!(exported.annotations_count, 1);
        assert_eq!(exported.covers_count, 2);
        assert!(exported.size_bytes > 0);

        // Valida manifest.json no ZIP
        {
            let mut archive = ZipArchive::new(File::open(&zip_path).expect("open zip")).expect("zip");
            let entry = archive.by_name("manifest.json").expect("manifest");
            let manifest: BackupManifest = serde_json::from_reader(entry).expect("parse manifest");
            assert!(!manifest.includes_book_files);
            assert_eq!(manifest.books_count, 1);
            assert_eq!(manifest.covers_count, 2);
        }

        // Restaura em um banco e cache completamente novos
        let dst_db = Database::open_file(&dst_dir.path().join("leitor.db")).expect("dst db");
        let dst_covers = CoverCache::new(dst_dir.path().join("covers")).expect("dst covers");

        let restored = restore_backup_zip(&dst_db, &dst_covers, &zip_path).expect("restore");
        assert_eq!(restored.books_count, 1);
        assert_eq!(restored.annotations_count, 1);
        assert_eq!(restored.covers_restored, 2);
        assert_eq!(restored.missing_books_count, 1);
        assert_eq!(restored.schema_version, LATEST_SCHEMA_VERSION);

        let restored_settings = dst_db.get_app_settings().expect("restored settings");
        assert_eq!(restored_settings.theme_id, "oled");
        assert!(restored_settings.onboarding_completed);

        let (status, pct) = dst_db.get_book_status(&book.id).expect("status");
        assert_eq!(status, "reading");
        assert!((pct - 63.0).abs() < 0.01);

        let thumb = dst_covers
            .get(&cover_hash, CoverSize::Thumb)
            .expect("get thumb");
        assert!(thumb.is_some());
    }

    #[test]
    fn restore_rejects_zip_slip_and_missing_db_without_corrupting_current_db() {
        let dir = tempfile::tempdir().expect("dir");
        let db = Database::open_file(&dir.path().join("leitor.db")).expect("db");
        let covers = CoverCache::new(dir.path().join("covers")).expect("covers");
        let (book, _) = db
            .register_or_get_book(&sample_book("/a.epub", "h-safe", "Livro Seguro"))
            .expect("insert");

        // ZIP com Zip Slip
        let evil_zip = dir.path().join("evil.zip");
        {
            let mut writer = ZipWriter::new(File::create(&evil_zip).expect("create evil"));
            writer
                .start_file("../evil.txt", SimpleFileOptions::default())
                .expect("start");
            writer.write_all(b"nope").expect("write");
            writer.finish().expect("finish");
        }
        assert!(restore_backup_zip(&db, &covers, &evil_zip).is_err());

        // ZIP sem leitor.db
        let incomplete_zip = dir.path().join("incomplete.zip");
        {
            let mut writer = ZipWriter::new(File::create(&incomplete_zip).expect("create inc"));
            writer
                .start_file("settings.json", SimpleFileOptions::default())
                .expect("start");
            writer.write_all(b"{}").expect("write");
            writer.finish().expect("finish");
        }
        assert!(restore_backup_zip(&db, &covers, &incomplete_zip).is_err());

        // Banco atual permanece íntegro
        let existing = db.get_book_source(&book.id).expect("still intact");
        assert_eq!(existing.title, "Livro Seguro");
    }
}
