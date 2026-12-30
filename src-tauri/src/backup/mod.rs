use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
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
use crate::importer::{fast_file_hash_from_file, full_file_hash_from_file};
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
pub struct BackupFileWarning {
    pub book_id: String,
    pub file_name: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupImagePageEntry {
    pub page_index: usize,
    pub page_name: String,
    pub zip_path: String,
    #[serde(default)]
    pub chapter_name: Option<String>,
    pub file_size: u64,
    #[serde(default)]
    pub full_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupBookEntry {
    pub book_id: String,
    pub zip_path: String,
    pub file_name: String,
    pub format: String,
    pub content_hash: String,
    #[serde(default)]
    pub file_size: u64,
    #[serde(default)]
    pub full_hash: Option<String>,
    #[serde(default)]
    pub image_pages: Vec<BackupImagePageEntry>,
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
    pub failed_books: Vec<BackupFileWarning>,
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
    pub skipped_corrupt_files: usize,
    pub warnings: Vec<BackupFileWarning>,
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
    if is_supported_extension(&lower) || lower == "imgdir" || lower == "image" {
        Some(lower)
    } else {
        None
    }
}

fn sanitize_page_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').trim();
    if trimmed.is_empty() {
        "page.bin".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn is_blake3_hex(raw: &str) -> bool {
    raw.len() == 64 && raw.chars().all(|c| c.is_ascii_hexdigit())
}

fn replace_file_atomically(tmp_path: &Path, target_path: &Path) -> Result<(), std::io::Error> {
    if fs::rename(tmp_path, target_path).is_ok() {
        return Ok(());
    }
    // No Windows, rename não substitui destino existente: troca segura com backup .bak.
    let backup_path = target_path.with_extension("restore_prev_bak");
    let had_existing = target_path.exists();
    if had_existing {
        let _ = fs::remove_file(&backup_path);
        fs::rename(target_path, &backup_path)?;
    }
    match fs::rename(tmp_path, target_path) {
        Ok(()) => {
            if had_existing {
                let _ = fs::remove_file(&backup_path);
            }
            Ok(())
        }
        Err(err) => {
            if had_existing && backup_path.exists() {
                let _ = fs::rename(&backup_path, target_path);
            }
            Err(err)
        }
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
    let mut failed_books: Vec<BackupFileWarning> = Vec::new();
    if include_books {
        let books = db.list_books_for_backup()?;
        for book in books {
            let Some(safe_id) = sanitize_book_id(&book.id) else {
                failed_books.push(BackupFileWarning {
                    book_id: book.id,
                    file_name: book.file_name,
                    reason: "Identificador de obra inválido.".to_string(),
                });
                continue;
            };
            let Some(safe_ext) = sanitize_extension(&book.format) else {
                failed_books.push(BackupFileWarning {
                    book_id: book.id,
                    file_name: book.file_name,
                    reason: format!("Formato não suportado para backup: {}", book.format),
                });
                continue;
            };

            if safe_ext == "imgdir" || safe_ext == "image" {
                let pages = match db.list_book_image_pages(&safe_id) {
                    Ok(p) => p,
                    Err(e) => {
                        failed_books.push(BackupFileWarning {
                            book_id: safe_id,
                            file_name: book.file_name,
                            reason: format!("Falha ao listar páginas da obra de imagens: {e}"),
                        });
                        continue;
                    }
                };
                if pages.is_empty() {
                    failed_books.push(BackupFileWarning {
                        book_id: safe_id,
                        file_name: book.file_name,
                        reason: "Obra de imagens sem páginas registradas.".to_string(),
                    });
                    continue;
                }
                let mut exported_pages: Vec<BackupImagePageEntry> = Vec::new();
                let mut total_written = 0u64;
                for page in pages {
                    let safe_page_name = sanitize_page_filename(&page.page_name);
                    let mut p_file = match open_source_file(app, &page.source_uri) {
                        Ok(f) => f,
                        Err(e) => {
                            failed_books.push(BackupFileWarning {
                                book_id: safe_id.clone(),
                                file_name: page.page_name,
                                reason: format!("Página inacessível: {e}"),
                            });
                            continue;
                        }
                    };
                    let staged = tmp
                        .path
                        .join(format!("export_{safe_id}_{:05}_{safe_page_name}", page.page_index));
                    let stage_res: Result<(u64, String), String> = (|| {
                        p_file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
                        let mut out = File::create(&staged).map_err(|e| e.to_string())?;
                        let written = std::io::copy(&mut p_file, &mut out).map_err(|e| e.to_string())?;
                        out.flush()
                            .and_then(|_| out.sync_all())
                            .map_err(|e| e.to_string())?;
                        drop(out);
                        if written == 0 {
                            return Err("Imagem vazia (0 bytes).".to_string());
                        }
                        if written > MAX_BOOK_FILE_BYTES {
                            return Err("Imagem excede limite permitido.".to_string());
                        }
                        let mut check = File::open(&staged).map_err(|e| e.to_string())?;
                        let full_hash = full_file_hash_from_file(&mut check)?;
                        Ok((written, full_hash))
                    })();
                    let (written, full_hash) = match stage_res {
                        Ok(v) => v,
                        Err(reason) => {
                            let _ = fs::remove_file(&staged);
                            failed_books.push(BackupFileWarning {
                                book_id: safe_id.clone(),
                                file_name: page.page_name,
                                reason,
                            });
                            continue;
                        }
                    };
                    let zip_path = format!("books/{safe_id}/{:05}_{safe_page_name}", page.page_index);
                    let mut reader = File::open(&staged)?;
                    writer.start_file(&zip_path, stored)?;
                    let copied = std::io::copy(&mut reader, &mut writer)?;
                    drop(reader);
                    let _ = fs::remove_file(&staged);
                    if copied != written {
                        return Err(BackupError::Invalid(format!(
                            "Cópia incompleta de '{}' para o ZIP ({copied} de {written} bytes).",
                            page.page_name
                        )));
                    }
                    total_written = total_written.saturating_add(written);
                    exported_pages.push(BackupImagePageEntry {
                        page_index: page.page_index,
                        page_name: page.page_name,
                        zip_path,
                        chapter_name: page.chapter_name,
                        file_size: written,
                        full_hash: Some(full_hash),
                    });
                }
                if !exported_pages.is_empty() {
                    book_entries.push(BackupBookEntry {
                        book_id: safe_id,
                        zip_path: String::new(),
                        file_name: book.file_name,
                        format: safe_ext,
                        content_hash: book.content_hash,
                        file_size: total_written,
                        full_hash: None,
                        image_pages: exported_pages,
                    });
                }
                continue;
            }

            let mut src_file = match open_source_file(app, &book.source_uri) {
                Ok(f) => f,
                Err(e) => {
                    failed_books.push(BackupFileWarning {
                        book_id: safe_id,
                        file_name: book.file_name,
                        reason: format!("Arquivo inacessível: {e}"),
                    });
                    continue;
                }
            };

            let staged_path = tmp.path.join(format!("export_{safe_id}.{safe_ext}"));
            let stage_res: Result<(u64, String, String), String> = (|| {
                src_file
                    .seek(SeekFrom::Start(0))
                    .map_err(|e| format!("Falha ao posicionar leitura no início: {e}"))?;
                let mut staged_out =
                    File::create(&staged_path).map_err(|e| format!("Falha ao criar staging: {e}"))?;
                let written = std::io::copy(&mut src_file, &mut staged_out)
                    .map_err(|e| format!("Falha ao copiar arquivo para backup: {e}"))?;
                staged_out
                    .flush()
                    .and_then(|_| staged_out.sync_all())
                    .map_err(|e| format!("Falha ao sincronizar staging: {e}"))?;
                drop(staged_out);

                if written == 0 {
                    return Err("Arquivo está vazio (0 bytes) e não foi incluído.".to_string());
                }
                if written > MAX_BOOK_FILE_BYTES {
                    return Err("Arquivo excede o limite de 2 GB por obra.".to_string());
                }

                let mut verify_file =
                    File::open(&staged_path).map_err(|e| format!("Falha ao reabrir staging: {e}"))?;
                let (fast_hash, fast_size) = fast_file_hash_from_file(&mut verify_file)?;
                if fast_size != written {
                    return Err("Tamanho inconsistente após cópia de staging.".to_string());
                }
                if is_blake3_hex(&book.content_hash) && fast_hash != book.content_hash {
                    return Err(
                        "Hash do arquivo diverge da biblioteca (possível leitura incompleta ou arquivo alterado)."
                            .to_string(),
                    );
                }
                let full_hash = full_file_hash_from_file(&mut verify_file)?;
                Ok((written, fast_hash, full_hash))
            })();

            let (written, _fast_hash, full_hash) = match stage_res {
                Ok(v) => v,
                Err(reason) => {
                    let _ = fs::remove_file(&staged_path);
                    failed_books.push(BackupFileWarning {
                        book_id: safe_id,
                        file_name: book.file_name,
                        reason,
                    });
                    continue;
                }
            };

            let zip_path = format!("books/{safe_id}.{safe_ext}");
            let mut staged_reader = File::open(&staged_path)?;
            writer.start_file(&zip_path, stored)?;
            let copied_to_zip = std::io::copy(&mut staged_reader, &mut writer)?;
            drop(staged_reader);
            let _ = fs::remove_file(&staged_path);

            if copied_to_zip != written {
                return Err(BackupError::Invalid(format!(
                    "Cópia incompleta de '{}' para o ZIP ({copied_to_zip} de {written} bytes).",
                    book.file_name
                )));
            }

            book_entries.push(BackupBookEntry {
                book_id: safe_id,
                zip_path,
                file_name: book.file_name,
                format: safe_ext,
                content_hash: book.content_hash,
                file_size: written,
                full_hash: Some(full_hash),
                image_pages: Vec::new(),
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

    let mut inner_file = writer.finish()?;
    inner_file.flush()?;
    inner_file.sync_all()?;
    drop(inner_file);

    let size_bytes = fs::metadata(target_zip)?.len();
    Ok(BackupExportSummary {
        output_path: target_zip.to_string_lossy().into_owned(),
        size_bytes,
        includes_book_files: include_books,
        books_count,
        included_books_count,
        annotations_count,
        covers_count: cover_files.len(),
        failed_books,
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

    // Extrai obras incluídas no backup para <data_dir>/books/ em streaming com validação
    // de tamanho (> 0) e hash BLAKE3 antes de substituir qualquer arquivo válido existente.
    let mut books_files_restored = 0usize;
    let mut skipped_corrupt_files = 0usize;
    let mut warnings: Vec<BackupFileWarning> = Vec::new();
    if !book_zip_indices.is_empty() {
        let books_dir = data_dir.join("books");
        fs::create_dir_all(&books_dir)?;

        let manifest_map: std::collections::HashMap<String, BackupBookEntry> = manifest_opt
            .as_ref()
            .map(|m| {
                m.book_entries
                    .iter()
                    .filter(|e| !e.zip_path.is_empty())
                    .cloned()
                    .map(|e| (e.zip_path.clone(), e))
                    .collect()
            })
            .unwrap_or_default();

        let image_page_map: std::collections::HashMap<String, (String, BackupImagePageEntry)> =
            manifest_opt
                .as_ref()
                .map(|m| {
                    let mut map = std::collections::HashMap::new();
                    for entry in &m.book_entries {
                        for p in &entry.image_pages {
                            map.insert(p.zip_path.clone(), (entry.book_id.clone(), p.clone()));
                        }
                    }
                    map
                })
                .unwrap_or_default();

        let mut restored_image_books = std::collections::HashSet::<String>::new();

        for (idx, safe_name) in book_zip_indices {
            // Tratamento dedicado para páginas de obras `imgdir`/`image`
            if let Some((raw_book_id, img_meta)) = image_page_map.get(&safe_name) {
                let Some(safe_id) = sanitize_book_id(raw_book_id) else {
                    continue;
                };
                let safe_page = sanitize_page_filename(&img_meta.page_name);
                let book_folder = books_dir.join(&safe_id);
                fs::create_dir_all(&book_folder)?;
                let target_path =
                    book_folder.join(format!("{:05}_{safe_page}", img_meta.page_index));
                let tmp_target =
                    book_folder.join(format!(".{:05}_{safe_page}.restore.tmp", img_meta.page_index));

                let entry = archive.by_index(idx)?;
                if entry.size() == 0 {
                    skipped_corrupt_files += 1;
                    warnings.push(BackupFileWarning {
                        book_id: safe_id,
                        file_name: img_meta.page_name.clone(),
                        reason: "Imagem no backup está vazia (0 bytes).".to_string(),
                    });
                    continue;
                }
                let mut limited = entry.take(MAX_BOOK_FILE_BYTES + 1);
                let mut out_file = File::create(&tmp_target)?;
                let written = std::io::copy(&mut limited, &mut out_file)?;
                out_file.flush()?;
                out_file.sync_all()?;
                drop(out_file);

                let bad_reason = (|| -> Option<String> {
                    if written == 0 {
                        return Some("Extração da imagem resultou em 0 bytes.".to_string());
                    }
                    if img_meta.file_size > 0 && written != img_meta.file_size {
                        return Some("Tamanho da imagem diverge do manifesto.".to_string());
                    }
                    if let Some(expected) = img_meta.full_hash.as_deref() {
                        let mut f = File::open(&tmp_target).ok()?;
                        let actual = full_file_hash_from_file(&mut f).ok()?;
                        if actual != expected {
                            return Some("Hash BLAKE3 da imagem diverge do manifesto.".to_string());
                        }
                    }
                    None
                })();

                if let Some(reason) = bad_reason {
                    let _ = fs::remove_file(&tmp_target);
                    skipped_corrupt_files += 1;
                    warnings.push(BackupFileWarning {
                        book_id: safe_id,
                        file_name: img_meta.page_name.clone(),
                        reason,
                    });
                    continue;
                }

                replace_file_atomically(&tmp_target, &target_path)?;
                let _ = db.update_restored_image_page(
                    &safe_id,
                    img_meta.page_index,
                    &target_path.to_string_lossy(),
                    written,
                );
                if restored_image_books.insert(safe_id) {
                    books_files_restored += 1;
                }
                continue;
            }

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
            let tmp_target = books_dir.join(format!(".{book_id}.{ext}.restore.tmp"));
            let entry = archive.by_index(idx)?;
            let declared_size = entry.size();
            if declared_size == 0 {
                skipped_corrupt_files += 1;
                warnings.push(BackupFileWarning {
                    book_id,
                    file_name,
                    reason: "Arquivo no backup está vazio (0 bytes). Nenhum arquivo válido foi substituído.".to_string(),
                });
                continue;
            }

            let mut limited = entry.take(MAX_BOOK_FILE_BYTES + 1);
            let mut out_file = File::create(&tmp_target)?;
            let written = std::io::copy(&mut limited, &mut out_file)?;
            out_file.flush()?;
            out_file.sync_all()?;
            drop(out_file);

            if written > MAX_BOOK_FILE_BYTES {
                let _ = fs::remove_file(&tmp_target);
                return Err(BackupError::Invalid(format!(
                    "Arquivo de obra no backup excede o limite de 2 GB: {safe_name}"
                )));
            }

            let validation_err = (|| -> Option<String> {
                if written == 0 {
                    return Some("Extração resultou em arquivo vazio (0 bytes).".to_string());
                }
                if let Some(meta) = entry_meta {
                    if meta.file_size > 0 && written != meta.file_size {
                        return Some(format!(
                            "Tamanho extraído ({written} bytes) diverge do manifesto ({} bytes).",
                            meta.file_size
                        ));
                    }
                    let mut check_file = match File::open(&tmp_target) {
                        Ok(f) => f,
                        Err(e) => return Some(format!("Falha ao verificar arquivo restaurado: {e}")),
                    };
                    if let Some(expected_full) = meta.full_hash.as_deref() {
                        match full_file_hash_from_file(&mut check_file) {
                            Ok(actual_full) if actual_full != expected_full => {
                                return Some(
                                    "Hash completo BLAKE3 diverge do manifesto (arquivo corrompido)."
                                        .to_string(),
                                );
                            }
                            Err(e) => return Some(format!("Falha ao calcular hash: {e}")),
                            _ => {}
                        }
                    } else if is_blake3_hex(&meta.content_hash) {
                        match fast_file_hash_from_file(&mut check_file) {
                            Ok((actual_fast, _)) if actual_fast != meta.content_hash => {
                                return Some(
                                    "Hash rápido BLAKE3 diverge da obra registrada (arquivo corrompido)."
                                        .to_string(),
                                );
                            }
                            Err(e) => return Some(format!("Falha ao calcular hash: {e}")),
                            _ => {}
                        }
                    }
                }
                None
            })();

            if let Some(reason) = validation_err {
                let _ = fs::remove_file(&tmp_target);
                skipped_corrupt_files += 1;
                warnings.push(BackupFileWarning {
                    book_id,
                    file_name,
                    reason,
                });
                continue;
            }

            replace_file_atomically(&tmp_target, &target_path)?;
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
                if b.is_internal_copy
                    && fs::metadata(&b.source_uri)
                        .map(|m| m.is_file() && m.len() > 0)
                        .unwrap_or(false)
                {
                    continue;
                }
                let local_exists = !b.source_uri.starts_with("content://")
                    && !b.source_uri.trim_start().starts_with('{')
                    && fs::metadata(&b.source_uri)
                        .map(|m| m.is_file() && m.len() > 0)
                        .unwrap_or(false);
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
        skipped_corrupt_files,
        warnings,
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

    #[test]
    fn roundtrip_with_books_all_9_formats_preserves_size_and_hash() {
        let src_dir = tempfile::tempdir().expect("src dir");
        let dst_dir = tempfile::tempdir().expect("dst dir");
        let zip_path = src_dir.path().join("all-formats.zip");

        let src_db = Database::open_file(&src_dir.path().join("leitor.db")).expect("src db");
        let src_covers = CoverCache::new(src_dir.path().join("covers")).expect("src covers");

        let formats = [
            ("epub", "book", "reflowable"),
            ("pdf", "book", "fixed"),
            ("mobi", "book", "reflowable"),
            ("azw3", "book", "reflowable"),
            ("fb2", "book", "reflowable"),
            ("txt", "book", "reflowable"),
            ("cbz", "comic", "comic"),
            ("cbr", "comic", "comic"),
            ("cb7", "comic", "comic"),
        ];

        let mut expected = Vec::new();
        for (idx, (ext, media_type, layout_type)) in formats.iter().enumerate() {
            let file_name = format!("obra_{idx}.{ext}");
            let path = src_dir.path().join(&file_name);
            let payload = format!("%PDF-1.7 conteúdo válido #{idx} formato {ext}").into_bytes();
            fs::write(&path, &payload).expect("write book");
            let mut f = File::open(&path).expect("open book");
            let (fast_hash, size) = fast_file_hash_from_file(&mut f).expect("fast hash");
            let full_hash = full_file_hash_from_file(&mut f).expect("full hash");

            let mut input = sample_book(path.to_str().unwrap(), &fast_hash, &format!("Obra {ext}"));
            input.format = (*ext).to_string();
            input.media_type = (*media_type).to_string();
            input.layout_type = (*layout_type).to_string();
            input.file_name = file_name;
            input.file_size = size;
            let (book, _) = src_db.register_or_get_book(&input).expect("register");
            expected.push((book.id, payload, full_hash));
        }

        let exported =
            export_backup_zip(None, &src_db, &src_covers, &zip_path, true).expect("export all");
        assert_eq!(exported.included_books_count, 9);
        assert!(exported.failed_books.is_empty());

        let dst_db = Database::open_file(&dst_dir.path().join("leitor.db")).expect("dst db");
        let dst_covers = CoverCache::new(dst_dir.path().join("covers")).expect("dst covers");
        let restored =
            restore_backup_zip(None, &dst_db, &dst_covers, dst_dir.path(), &zip_path)
                .expect("restore all");

        assert_eq!(restored.books_files_restored, 9);
        assert_eq!(restored.missing_books_count, 0);
        assert_eq!(restored.skipped_corrupt_files, 0);
        assert!(restored.warnings.is_empty());

        for (id, payload, expected_full_hash) in expected {
            let details = dst_db.get_book_details(&id).expect("details");
            assert_eq!(details.book.file_status, "available");
            assert_eq!(details.book.file_size, payload.len() as u64);
            let mut rf = File::open(&details.book.source_uri).expect("open restored");
            let actual_full_hash = full_file_hash_from_file(&mut rf).expect("hash restored");
            assert_eq!(actual_full_hash, expected_full_hash);
        }
    }

    #[test]
    fn restore_skips_zero_byte_entry_without_overwriting_valid_file() {
        let src_dir = tempfile::tempdir().expect("src dir");
        let dst_dir = tempfile::tempdir().expect("dst dir");
        let bad_zip = src_dir.path().join("corrupt.zip");

        let db = Database::open_file(&dst_dir.path().join("leitor.db")).expect("db");
        let covers = CoverCache::new(dst_dir.path().join("covers")).expect("covers");

        let mut input = sample_book("/origem/livro.pdf", "hash-keep-valid", "PDF Válido");
        input.format = "pdf".to_string();
        input.layout_type = "fixed".to_string();
        input.file_name = "livro.pdf".to_string();
        let (book, _) = db.register_or_get_book(&input).expect("insert");

        // Simula arquivo interno válido já existente no dispositivo de destino
        let books_dir = dst_dir.path().join("books");
        fs::create_dir_all(&books_dir).expect("mkdir books");
        let existing_internal = books_dir.join(format!("{}.pdf", book.id));
        let valid_bytes = b"%PDF-1.7 valido existente que nunca pode ser apagado";
        fs::write(&existing_internal, valid_bytes).expect("write existing");

        let snap_db = src_dir.path().join("leitor.db");
        db.export_snapshot(&snap_db).expect("snapshot");

        let manifest = BackupManifest {
            schema_version: LATEST_SCHEMA_VERSION,
            app_version: "0.5.0".to_string(),
            created_at: now_millis(),
            includes_book_files: true,
            books_count: 1,
            included_books_count: 1,
            annotations_count: 0,
            covers_count: 0,
            warning: BACKUP_WARNING_WITH_BOOKS.to_string(),
            book_entries: vec![BackupBookEntry {
                book_id: book.id.clone(),
                zip_path: format!("books/{}.pdf", book.id),
                file_name: "livro.pdf".to_string(),
                format: "pdf".to_string(),
                content_hash: "hash-keep-valid".to_string(),
                file_size: valid_bytes.len() as u64,
                full_hash: None,
                image_pages: Vec::new(),
            }],
        };

        {
            let mut writer = ZipWriter::new(File::create(&bad_zip).expect("create bad zip"));
            writer
                .start_file("manifest.json", SimpleFileOptions::default())
                .expect("manifest");
            writer
                .write_all(&serde_json::to_vec(&manifest).expect("json"))
                .expect("write manifest");
            writer
                .start_file("leitor.db", SimpleFileOptions::default())
                .expect("db");
            writer
                .write_all(&fs::read(&snap_db).expect("read snap"))
                .expect("write db");
            // Entrada vazia (0 bytes)!
            writer
                .start_file(format!("books/{}.pdf", book.id), SimpleFileOptions::default())
                .expect("empty pdf");
            writer.finish().expect("finish");
        }

        let summary =
            restore_backup_zip(None, &db, &covers, dst_dir.path(), &bad_zip).expect("restore");
        assert_eq!(summary.books_files_restored, 0);
        assert_eq!(summary.skipped_corrupt_files, 1);
        assert_eq!(summary.warnings.len(), 1);
        assert!(summary.warnings[0].reason.contains("vazio"));
        // O arquivo válido já existente NÃO foi sobrescrito!
        assert_eq!(fs::read(&existing_internal).expect("still valid"), valid_bytes);
    }

    #[test]
    fn export_skips_empty_book_file_and_reports_warning() {
        let dir = tempfile::tempdir().expect("dir");
        let db = Database::open_file(&dir.path().join("leitor.db")).expect("db");
        let covers = CoverCache::new(dir.path().join("covers")).expect("covers");
        let empty_pdf = dir.path().join("vazio.pdf");
        fs::write(&empty_pdf, b"").expect("write empty");

        let mut input = sample_book(empty_pdf.to_str().unwrap(), "hash-empty-1", "PDF Vazio");
        input.format = "pdf".to_string();
        input.file_name = "vazio.pdf".to_string();
        input.file_size = 0;
        db.register_or_get_book(&input).expect("insert");

        let zip_path = dir.path().join("export-skip-empty.zip");
        let summary = export_backup_zip(None, &db, &covers, &zip_path, true).expect("export");
        assert_eq!(summary.included_books_count, 0);
        assert_eq!(summary.failed_books.len(), 1);
        assert!(summary.failed_books[0].reason.contains("vazio"));
    }

    #[test]
    fn roundtrip_with_books_preserves_imgdir_pages_and_hashes() {
        use crate::db::image_books::BookImagePage;

        let src_dir = tempfile::tempdir().expect("src");
        let dst_dir = tempfile::tempdir().expect("dst");
        let img1 = src_dir.path().join("1.png");
        let img2 = src_dir.path().join("2.png");
        let p1 = sample_png();
        let mut p2 = sample_png();
        p2.push(0x42);
        fs::write(&img1, &p1).expect("write img1");
        fs::write(&img2, &p2).expect("write img2");

        let src_db = Database::open_file(&src_dir.path().join("leitor.db")).expect("src db");
        let src_covers = CoverCache::new(src_dir.path().join("covers")).expect("src covers");
        let mut input = sample_book("imgdir:///hq/vol1::chapters", "hash-imgdir-bkp", "HQ Imagens");
        input.format = "imgdir".to_string();
        input.media_type = "comic".to_string();
        input.layout_type = "comic".to_string();
        input.page_count = Some(2);
        let (book, _) = src_db.register_or_get_book(&input).expect("insert imgdir");
        src_db
            .replace_book_image_pages(
                &book.id,
                &[
                    BookImagePage {
                        page_index: 0,
                        page_name: "1.png".to_string(),
                        source_uri: img1.to_string_lossy().into_owned(),
                        chapter_name: Some("Cap 1".to_string()),
                        file_size: p1.len() as u64,
                    },
                    BookImagePage {
                        page_index: 1,
                        page_name: "2.png".to_string(),
                        source_uri: img2.to_string_lossy().into_owned(),
                        chapter_name: Some("Cap 1".to_string()),
                        file_size: p2.len() as u64,
                    },
                ],
            )
            .expect("pages");

        let zip_path = src_dir.path().join("backup-imgdir.zip");
        let exp = export_backup_zip(None, &src_db, &src_covers, &zip_path, true).expect("export");
        assert_eq!(exp.included_books_count, 1);
        assert!(exp.failed_books.is_empty());

        let dst_db = Database::open_file(&dst_dir.path().join("leitor.db")).expect("dst db");
        let dst_covers = CoverCache::new(dst_dir.path().join("covers")).expect("dst covers");
        let dst_data = dst_dir.path().join("data");
        let res = restore_backup_zip(None, &dst_db, &dst_covers, &dst_data, &zip_path).expect("restore");
        assert_eq!(res.books_files_restored, 1);
        assert_eq!(res.skipped_corrupt_files, 0);
        assert_eq!(res.missing_books_count, 0);

        let restored_pages = dst_db.list_book_image_pages(&book.id).expect("restored pages");
        assert_eq!(restored_pages.len(), 2);
        assert_eq!(fs::read(&restored_pages[0].source_uri).expect("read p1"), p1);
        assert_eq!(fs::read(&restored_pages[1].source_uri).expect("read p2"), p2);
    }
}
