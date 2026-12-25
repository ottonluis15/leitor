use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use thiserror::Error;
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::cache::covers::CoverCache;
use crate::db::{now_millis, Database, DbError, LATEST_SCHEMA_VERSION};
use crate::fs_platform::{is_supported_extension, open_source_file};
use crate::security::archive_guard::{
    read_bounded, validate_entry_path, validate_entry_size, ArchiveGuardError,
};

const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;
const MAX_DB_BYTES: u64 = 256 * 1024 * 1024;
const MAX_COVER_BYTES: u64 = 10 * 1024 * 1024;
const MAX_BOOK_FILE_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 2 GB por obra

pub const BACKUP_WARNING_WITHOUT_BOOKS: &str = "Este backup contém o banco SQLite (biblioteca, progresso, favoritos, notas, resenhas, grifos, desenhos, coleções, aparências e histórico do dicionário) e as capas em cache. Os arquivos originais das obras NÃO são incluídos — ao restaurar em outro dispositivo, importe/reescaneie a pasta das obras para religá-las automaticamente pelo hash BLAKE3.";
pub const BACKUP_WARNING_WITH_BOOKS: &str = "Este backup completo inclui o banco SQLite (incluindo histórico do dicionário), capas em cache, configurações/aparências e uma cópia dos arquivos das obras disponíveis.";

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
pub struct BackupBookEntry {
    pub book_id: String,
    pub zip_path: String,
    pub file_name: String,
    pub format: String,
    pub content_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub schema_version: i64,
    pub app_version: String,
    pub created_at: i64,
    pub includes_book_files: bool,
    pub books_count: usize,
    #[serde(default)]
    pub included_books_count: usize,
    pub annotations_count: usize,
    pub covers_count: usize,
    pub warning: String,
    #[serde(default)]
    pub book_entries: Vec<BackupBookEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportSummary {
    pub output_path: String,
    pub size_bytes: u64,
    pub includes_book_files: bool,
    pub books_count: usize,
    pub included_books_count: usize,
    pub annotations_count: usize,
    pub covers_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRestoreSummary {
    pub includes_book_files: bool,
    pub books_count: usize,
    pub books_files_restored: usize,
    pub relinked_books_count: usize,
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

fn sanitize_book_id(raw: &str) -> Option<String> {
    if raw.is_empty() || raw.len() > 128 {
        return None;
    }
    if raw
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Some(raw.to_string())
    } else {
        None
    }
}

fn sanitize_extension(raw: &str) -> Option<String> {
    let lower = raw.trim().to_lowercase();
    if is_supported_extension(&lower) {
        Some(lower)
    } else {
        None
    }
}

/// Exporta banco SQLite consistente (`VACUUM INTO`), configurações/aparências, capas WebP
/// e, opcionalmente (`include_books = true`), cópia em streaming de cada obra disponível.
pub fn export_backup_zip(
    app: Option<&AppHandle>,
    db: &Database,
    cover_cache: &CoverCache,
    target_zip: &Path,
    include_books: bool,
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

    if let Some(parent) = target_zip.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(target_zip)?;
    let mut writer = ZipWriter::new(file);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

    let mut book_entries: Vec<BackupBookEntry> = Vec::new();
    if include_books {
        let books = db.list_books_for_backup()?;
        for book in books {
            let Some(safe_id) = sanitize_book_id(&book.id) else {
                continue;
            };
            let Some(safe_ext) = sanitize_extension(&book.format) else {
                continue;
            };
            let Ok(mut src_file) = open_source_file(app, &book.source_uri) else {
                continue;
            };
            let zip_path = format!("books/{safe_id}.{safe_ext}");
            writer.start_file(&zip_path, stored)?;
            std::io::copy(&mut src_file, &mut writer)?;
            book_entries.push(BackupBookEntry {
                book_id: safe_id,
                zip_path,
                file_name: book.file_name,
                format: safe_ext,
                content_hash: book.content_hash,
            });
        }
    }

    let included_books_count = book_entries.len();
    let manifest = BackupManifest {
        schema_version,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        created_at: now_millis(),
        includes_book_files: include_books,
        books_count,
        included_books_count,
        annotations_count,
        covers_count: cover_files.len(),
        warning: if include_books {
            BACKUP_WARNING_WITH_BOOKS.to_string()
        } else {
            BACKUP_WARNING_WITHOUT_BOOKS.to_string()
        },
        book_entries,
    };

    let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
    writer.start_file("manifest.json", deflated)?;
    writer.write_all(&manifest_bytes)?;

    let settings_bytes = serde_json::to_vec_pretty(&settings)?;
    writer.start_file("settings.json", deflated)?;
    writer.write_all(&settings_bytes)?;

    let db_bytes = fs::read(&snapshot_path)?;
    writer.start_file("leitor.db", deflated)?;
    writer.write_all(&db_bytes)?;

    for (name, path) in &cover_files {
        let bytes = fs::read(path)?;
        writer.start_file(format!("covers/{name}"), stored)?;
        writer.write_all(&bytes)?;
    }

    writer.finish()?;

    let size_bytes = fs::metadata(target_zip)?.len();
    Ok(BackupExportSummary {
        output_path: target_zip.to_string_lossy().into_owned(),
        size_bytes,
        includes_book_files: include_books,
        books_count,
        included_books_count,
        annotations_count,
        covers_count: cover_files.len(),
    })
}

/// Valida e restaura um backup `.zip` (SQLite + capas WebP + configurações + livros opcionais).
/// No modo sem livros, tenta religar automaticamente pelo hash BLAKE3 obras que já existam
/// localmente neste dispositivo antes da troca do banco.
pub fn restore_backup_zip(
    app: Option<&AppHandle>,
    db: &Database,
    cover_cache: &CoverCache,
    data_dir: &Path,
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

    // Captura caminhos disponíveis atualmente neste dispositivo para religação por hash após restaurar.
    let existing_local_by_hash = db.snapshot_available_files_by_hash().unwrap_or_default();

    let file = File::open(source_zip)?;
    let mut archive = ZipArchive::new(file)?;

    let mut has_db = false;
    let mut manifest_opt: Option<BackupManifest> = None;
    let mut staged_covers: Vec<String> = Vec::new();
    let mut book_zip_indices: Vec<(usize, String)> = Vec::new();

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
            manifest_opt = Some(manifest);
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
        } else if safe_name.starts_with("books/") {
            if uncompressed_size > MAX_BOOK_FILE_BYTES {
                return Err(BackupError::Invalid(format!(
                    "Arquivo de obra no backup excede o limite de 2 GB: {safe_name}"
                )));
            }
            book_zip_indices.push((idx, safe_name));
        }
    }

    if !has_db {
        return Err(BackupError::Invalid(
            "Arquivo de backup inválido: banco leitor.db ausente.".to_string(),
        ));
    }

    let includes_book_files = manifest_opt
        .as_ref()
        .map(|m| m.includes_book_files)
        .unwrap_or(!book_zip_indices.is_empty());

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

    // Extrai obras incluídas no backup para <data_dir>/books/ em streaming
    let mut books_files_restored = 0usize;
    if !book_zip_indices.is_empty() {
        let books_dir = data_dir.join("books");
        fs::create_dir_all(&books_dir)?;

        let manifest_map: std::collections::HashMap<String, BackupBookEntry> = manifest_opt
            .as_ref()
            .map(|m| {
                m.book_entries
                    .iter()
                    .cloned()
                    .map(|e| (e.zip_path.clone(), e))
                    .collect()
            })
            .unwrap_or_default();

        for (idx, safe_name) in book_zip_indices {
            let Some(rel_name) = safe_name.strip_prefix("books/") else {
                continue;
            };
            let entry_meta = manifest_map.get(&safe_name);
            let (book_id, file_name, ext) = if let Some(meta) = entry_meta {
                let Some(safe_id) = sanitize_book_id(&meta.book_id) else {
                    continue;
                };
                let Some(safe_ext) = sanitize_extension(&meta.format) else {
                    continue;
                };
                (safe_id, meta.file_name.clone(), safe_ext)
            } else {
                let path_obj = Path::new(rel_name);
                let Some(stem) = path_obj.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                let Some(safe_id) = sanitize_book_id(stem) else {
                    continue;
                };
                let Some(ext_raw) = path_obj.extension().and_then(|s| s.to_str()) else {
                    continue;
                };
                let Some(safe_ext) = sanitize_extension(ext_raw) else {
                    continue;
                };
                (safe_id, rel_name.to_string(), safe_ext)
            };

            let target_path = books_dir.join(format!("{book_id}.{ext}"));
            let entry = archive.by_index(idx)?;
            let mut limited = entry.take(MAX_BOOK_FILE_BYTES + 1);
            let mut out_file = File::create(&target_path)?;
            let written = std::io::copy(&mut limited, &mut out_file)?;
            drop(out_file);
            if written > MAX_BOOK_FILE_BYTES {
                let _ = fs::remove_file(&target_path);
                return Err(BackupError::Invalid(format!(
                    "Arquivo de obra no backup excede o limite de 2 GB: {safe_name}"
                )));
            }

            let target_str = target_path.to_string_lossy().into_owned();
            let _ = db.update_restored_internal_book(&book_id, &target_str, &file_name, written);
            books_files_restored += 1;
        }
    }

    // Religa automaticamente obras cujo hash já estava acessível localmente neste dispositivo
    let mut relinked_books_count = 0usize;
    if !existing_local_by_hash.is_empty() {
        if let Ok(restored_books) = db.list_books_for_backup() {
            for b in restored_books {
                if b.is_internal_copy && Path::new(&b.source_uri).exists() {
                    continue;
                }
                let local_exists = !b.source_uri.starts_with("content://")
                    && !b.source_uri.trim_start().starts_with('{')
                    && Path::new(&b.source_uri).exists();
                if local_exists {
                    continue;
                }
                if let Some(loc) = existing_local_by_hash.get(&b.content_hash) {
                    if open_source_file(app, &loc.source_uri).is_ok()
                        && db
                            .relink_book_by_hash(
                                &b.id,
                                &loc.source_uri,
                                &loc.file_name,
                                loc.file_size,
                                loc.file_mtime,
                                None,
                                loc.is_internal_copy,
                            )
                            .unwrap_or(false)
                    {
                        relinked_books_count += 1;
                    }
                }
            }
        }
    }

    let (books_count, annotations_count, missing_books_count) =
        db.reconcile_local_file_availability(app)?;

    Ok(BackupRestoreSummary {
        includes_book_files,
        books_count,
        books_files_restored,
        relinked_books_count,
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
    use crate::db::settings::{AppSettings, CustomThemeColors, ReaderPreferences, SavedAppearancePreset};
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
    fn roundtrip_without_books_relinks_matching_hash_and_preserves_presets() {
        let src_dir = tempfile::tempdir().expect("src dir");
        let dst_dir = tempfile::tempdir().expect("dst dir");
        let zip_path = src_dir.path().join("leitor-backup-sem-livros.zip");

        let src_db = Database::open_file(&src_dir.path().join("leitor.db")).expect("src db");
        let src_covers = CoverCache::new(src_dir.path().join("covers")).expect("src covers");
        let (cover_hash, ratio) = src_covers.store(&sample_png()).expect("store cover");

        let mut input = sample_book("/origem_desktop/vidas_secas.txt", "hash-bkp-1", "Vidas Secas");
        input.format = "txt".to_string();
        input.cover_hash = Some(cover_hash.clone());
        input.cover_ratio = Some(ratio);
        let (book, _) = src_db.register_or_get_book(&input).expect("insert book");
        src_db
            .upsert_reading_progress(&book.id, "txt_offset", "10", 63.0)
            .expect("progress");
        src_db
            .insert_annotation_for_test(
                &book.id,
                "highlight",
                Some("Baleia olhou para Fabiano."),
                Some("Cena marcante"),
                "10",
            )
            .expect("annotation");

        let custom_settings = AppSettings {
            theme_id: "oled".to_string(),
            onboarding_completed: true,
            saved_appearances: vec![SavedAppearancePreset {
                id: "p1".to_string(),
                name: "Leitura Noturna".to_string(),
                theme_id: "custom".to_string(),
                custom_theme: CustomThemeColors {
                    bg: "#101214".to_string(),
                    text: "#E5E7EB".to_string(),
                    accent: "#D97757".to_string(),
                },
                reader_prefs: ReaderPreferences::default(),
                created_at: 100,
            }],
            active_appearance_id: Some("p1".to_string()),
            ..Default::default()
        };
        src_db.save_app_settings(&custom_settings).expect("settings");
        src_db
            .add_dictionary_history(&crate::db::dictionary::AddDictionaryHistoryInput {
                word: "went".to_string(),
                lemma: Some("go".to_string()),
                pair: "en-pt".to_string(),
                book_id: Some(book.id.clone()),
                book_title: Some("Vidas Secas".to_string()),
                definition_preview: Some("ir".to_string()),
            })
            .expect("add dict history");

        let exported =
            export_backup_zip(None, &src_db, &src_covers, &zip_path, false).expect("export");
        assert!(!exported.includes_book_files);
        assert_eq!(exported.included_books_count, 0);
        assert_eq!(exported.books_count, 1);
        assert_eq!(exported.annotations_count, 1);
        assert_eq!(exported.covers_count, 2);

        // No dispositivo de destino, o mesmo livro já existe em outro caminho (mesmo hash)
        let dst_db = Database::open_file(&dst_dir.path().join("leitor.db")).expect("dst db");
        let dst_covers = CoverCache::new(dst_dir.path().join("covers")).expect("dst covers");
        let local_copy = dst_dir.path().join("vidas_mobile.txt");
        fs::write(&local_copy, b"texto").unwrap();
        let mut dst_input = sample_book(
            local_copy.to_str().unwrap(),
            "hash-bkp-1",
            "Vidas Secas (local)",
        );
        dst_input.format = "txt".to_string();
        dst_db.register_or_get_book(&dst_input).expect("dst book");

        let restored =
            restore_backup_zip(None, &dst_db, &dst_covers, dst_dir.path(), &zip_path)
                .expect("restore");
        assert!(!restored.includes_book_files);
        assert_eq!(restored.books_count, 1);
        assert_eq!(restored.books_files_restored, 0);
        assert_eq!(restored.relinked_books_count, 1);
        assert_eq!(restored.missing_books_count, 0);
        assert_eq!(restored.covers_restored, 2);
        assert_eq!(restored.schema_version, LATEST_SCHEMA_VERSION);

        let restored_settings = dst_db.get_app_settings().expect("restored settings");
        assert_eq!(restored_settings.theme_id, "oled");
        assert_eq!(restored_settings.saved_appearances.len(), 1);
        assert_eq!(restored_settings.saved_appearances[0].name, "Leitura Noturna");

        let details = dst_db.get_book_details(&book.id).expect("details");
        assert_eq!(details.book.file_status, "available");
        assert_eq!(details.book.source_uri, local_copy.to_string_lossy());
        assert!((details.book.progress_pct - 63.0).abs() < 0.01);
        assert!(dst_covers.get(&cover_hash, CoverSize::Thumb).unwrap().is_some());
        let restored_hist = dst_db
            .list_dictionary_history(&Default::default())
            .expect("dict history restored");
        assert_eq!(restored_hist.len(), 1);
        assert_eq!(restored_hist[0].word, "went");
        assert_eq!(restored_hist[0].lemma.as_deref(), Some("go"));
    }

    #[test]
    fn roundtrip_with_books_extracts_internal_copies_and_marks_available() {
        let src_dir = tempfile::tempdir().expect("src dir");
        let dst_dir = tempfile::tempdir().expect("dst dir");
        let zip_path = src_dir.path().join("leitor-backup-completo.zip");

        let src_book_path = src_dir.path().join("memorias.txt");
        let original_bytes = b"Capitulo 1 - Ao verme que primeiro roeu as frias carnes.";
        fs::write(&src_book_path, original_bytes).unwrap();

        let src_db = Database::open_file(&src_dir.path().join("leitor.db")).expect("src db");
        let src_covers = CoverCache::new(src_dir.path().join("covers")).expect("src covers");
        let mut input = sample_book(src_book_path.to_str().unwrap(), "hash-full-1", "Memórias");
        input.format = "txt".to_string();
        input.file_name = "memorias.txt".to_string();
        input.file_size = original_bytes.len() as u64;
        let (book, _) = src_db.register_or_get_book(&input).expect("insert");

        let exported =
            export_backup_zip(None, &src_db, &src_covers, &zip_path, true).expect("export full");
        assert!(exported.includes_book_files);
        assert_eq!(exported.included_books_count, 1);

        // Remove arquivo original para simular outro dispositivo
        fs::remove_file(&src_book_path).unwrap();

        let dst_db = Database::open_file(&dst_dir.path().join("leitor.db")).expect("dst db");
        let dst_covers = CoverCache::new(dst_dir.path().join("covers")).expect("dst covers");

        let restored =
            restore_backup_zip(None, &dst_db, &dst_covers, dst_dir.path(), &zip_path)
                .expect("restore full");
        assert!(restored.includes_book_files);
        assert_eq!(restored.books_files_restored, 1);
        assert_eq!(restored.missing_books_count, 0);

        let details = dst_db.get_book_details(&book.id).expect("details");
        assert!(details.book.is_internal_copy);
        assert_eq!(details.book.file_status, "available");
        let restored_bytes = fs::read(&details.book.source_uri).expect("read restored file");
        assert_eq!(restored_bytes, original_bytes);
    }

    #[test]
    fn restore_rejects_zip_slip_and_missing_db_without_corrupting_current_db() {
        let dir = tempfile::tempdir().expect("dir");
        let db = Database::open_file(&dir.path().join("leitor.db")).expect("db");
        let covers = CoverCache::new(dir.path().join("covers")).expect("covers");
        let (book, _) = db
            .register_or_get_book(&sample_book("/a.epub", "h-safe", "Livro Seguro"))
            .expect("insert");

        let evil_zip = dir.path().join("evil.zip");
        {
            let mut writer = ZipWriter::new(File::create(&evil_zip).expect("create evil"));
            writer
                .start_file("../evil.txt", SimpleFileOptions::default())
                .expect("start");
            writer.write_all(b"nope").expect("write");
            writer.finish().expect("finish");
        }
        assert!(restore_backup_zip(None, &db, &covers, dir.path(), &evil_zip).is_err());

        let incomplete_zip = dir.path().join("incomplete.zip");
        {
            let mut writer = ZipWriter::new(File::create(&incomplete_zip).expect("create inc"));
            writer
                .start_file("settings.json", SimpleFileOptions::default())
                .expect("start");
            writer.write_all(b"{}").expect("write");
            writer.finish().expect("finish");
        }
        assert!(restore_backup_zip(None, &db, &covers, dir.path(), &incomplete_zip).is_err());

        let existing = db.get_book_source(&book.id).expect("still intact");
        assert_eq!(existing.title, "Livro Seguro");
    }
}
