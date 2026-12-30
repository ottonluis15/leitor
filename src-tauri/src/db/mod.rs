pub mod annotations;
pub mod books;
pub mod collections;
pub mod dictionary;
pub mod image_books;
pub mod imports;
pub mod reader;
pub mod reviews;
pub mod settings;
pub mod tables;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

const MIGRATION_0001: &str = include_str!("../../migrations/0001_init.sql");
const MIGRATION_0002: &str = include_str!("../../migrations/0002_soft_delete_books.sql");
const MIGRATION_0003: &str = include_str!("../../migrations/0003_annotation_rects.sql");
const MIGRATION_0004: &str = include_str!("../../migrations/0004_book_metadata_edited.sql");
const MIGRATION_0005: &str = include_str!("../../migrations/0005_dictionary_history.sql");
const MIGRATION_0006: &str = include_str!("../../migrations/0006_v060_images_and_tables.sql");
pub const LATEST_SCHEMA_VERSION: i64 = 6;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("Erro no banco de dados SQLite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("Erro de serialização JSON: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("Erro ao bloquear conexão com o banco de dados")]
    LockPoisoned,
    #[error("Registro não encontrado: {0}")]
    NotFound(String),
    #[error("Valor inválido: {0}")]
    InvalidInput(String),
}

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn normalize_sort_title(title: &str) -> String {
    let lower = title.trim().to_lowercase();
    let trimmed = ["o ", "a ", "os ", "as ", "um ", "uma ", "the ", "an "]
        .iter()
        .find_map(|prefix| lower.strip_prefix(prefix))
        .unwrap_or(&lower);
    trimmed.to_string()
}

/// Converte texto livre do usuário em consulta FTS5 segura por prefixo (sem risco de syntax error).
pub fn build_fts_prefix_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{}\"*", t.to_lowercase()))
        .collect();

    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchedFolderRecord {
    pub id: String,
    pub display_name: String,
    pub platform_uri: String,
    pub has_bookmark: bool,
    pub include_subdirs: bool,
    pub last_scanned_at: Option<i64>,
    pub status: String,
    pub created_at: i64,
    pub book_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookSourceRecord {
    pub id: String,
    pub title: String,
    pub format: String,
    pub media_type: String,
    pub layout_type: String,
    pub source_uri: String,
    pub file_name: String,
    pub file_size: u64,
    pub content_hash: String,
    pub cover_hash: Option<String>,
    pub is_internal_copy: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewBookInput {
    pub title: String,
    pub author: Option<String>,
    pub series: Option<String>,
    pub series_index: Option<f64>,
    pub publisher: Option<String>,
    pub language: Option<String>,
    pub description: Option<String>,
    pub isbn: Option<String>,
    pub published_year: Option<i32>,
    pub format: String,
    pub media_type: String,
    pub layout_type: String,
    pub source_uri: String,
    pub source_bookmark: Option<Vec<u8>>,
    pub is_internal_copy: bool,
    pub folder_id: Option<String>,
    pub file_name: String,
    pub file_size: u64,
    pub file_mtime: Option<i64>,
    pub content_hash: String,
    pub cover_hash: Option<String>,
    pub cover_ratio: Option<f64>,
    pub page_count: Option<i32>,
}

pub struct Database {
    pub(crate) conn: Mutex<Connection>,
    db_path: Option<PathBuf>,
}

fn apply_pragmas_and_migrations(conn: &Connection) -> Result<(), DbError> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA synchronous = NORMAL;
         PRAGMA busy_timeout = 5000;",
    )?;

    let current_version: i64 = conn.query_row("PRAGMA user_version;", [], |row| row.get(0))?;

    if current_version < 1 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_0001)?;
        tx.execute_batch("PRAGMA user_version = 1;")?;
        tx.commit()?;
    }

    if current_version < 2 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_0002)?;
        tx.execute_batch("PRAGMA user_version = 2;")?;
        tx.commit()?;
    }

    if current_version < 3 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_0003)?;
        tx.execute_batch("PRAGMA user_version = 3;")?;
        tx.commit()?;
    }

    if current_version < 4 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_0004)?;
        tx.execute_batch("PRAGMA user_version = 4;")?;
        tx.commit()?;
    }

    if current_version < 5 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_0005)?;
        tx.execute_batch("PRAGMA user_version = 5;")?;
        tx.commit()?;
    }

    if current_version < 6 {
        // Desativa foreign_keys fora da transação para recriar `books` com novo CHECK de format.
        conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
        let res = (|| -> Result<(), DbError> {
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(MIGRATION_0006)?;
            tx.execute_batch("PRAGMA user_version = 6;")?;
            tx.commit()?;
            Ok(())
        })();
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        res?;
    }

    Ok(())
}

impl Database {
    pub fn open_file(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        apply_pragmas_and_migrations(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            db_path: Some(path.to_path_buf()),
        })
    }

    pub fn open_in_memory() -> Result<Self, DbError> {
        let conn = Connection::open_in_memory()?;
        apply_pragmas_and_migrations(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            db_path: None,
        })
    }

    /// Gera um snapshot consistente e compactado do banco atual usando `VACUUM INTO`.
    pub fn export_snapshot(&self, dest_path: &Path) -> Result<(), DbError> {
        let _ = std::fs::remove_file(dest_path);
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let dest_str = dest_path.to_string_lossy().into_owned();
        conn.execute("VACUUM INTO ?1", params![dest_str])?;
        Ok(())
    }

    pub fn count_books_and_annotations(&self) -> Result<(usize, usize), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let books: i64 = conn.query_row(
            "SELECT COUNT(*) FROM books WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;
        let annotations: i64 = conn.query_row(
            "SELECT COUNT(*) FROM annotations WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;
        Ok((books.max(0) as usize, annotations.max(0) as usize))
    }

    /// Valida e substitui o banco em disco pelo arquivo restaurado, fechando o handle
    /// antes da cópia (essencial no Windows) e realizando rollback em caso de erro.
    pub fn replace_from_file(&self, source_db: &Path) -> Result<i64, DbError> {
        // 1. Valida o banco recebido em uma conexão isolada antes de tocar no banco atual.
        {
            let check = Connection::open(source_db)?;
            let integrity: String =
                check.query_row("PRAGMA integrity_check;", [], |row| row.get(0))?;
            if integrity.to_lowercase() != "ok" {
                return Err(DbError::InvalidInput(format!(
                    "Falha na verificação de integridade do backup SQLite: {integrity}"
                )));
            }
            let has_books: Option<String> = check
                .query_row(
                    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'books'",
                    [],
                    |row| row.get(0),
                )
                .optional()?;
            if has_books.is_none() {
                return Err(DbError::InvalidInput(
                    "Arquivo de backup inválido: tabela 'books' não encontrada.".to_string(),
                ));
            }
            let version: i64 = check.query_row("PRAGMA user_version;", [], |row| row.get(0))?;
            if !(1..=LATEST_SCHEMA_VERSION).contains(&version) {
                return Err(DbError::InvalidInput(format!(
                    "Versão de esquema incompatível no backup: {version} (máximo suportado: {LATEST_SCHEMA_VERSION})."
                )));
            }
        }

        let target_path = self.db_path.as_ref().ok_or_else(|| {
            DbError::InvalidInput("Restauração requer banco de dados em disco.".to_string())
        })?;

        let mut guard = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        // Fecha o handle atual no arquivo (Windows bloqueia substituição de arquivo aberto).
        *guard = Connection::open_in_memory()?;

        let pre_restore = target_path.with_extension("db.pre_restore");
        let wal_path = PathBuf::from(format!("{}-wal", target_path.display()));
        let shm_path = PathBuf::from(format!("{}-shm", target_path.display()));

        if target_path.exists() {
            let _ = std::fs::remove_file(&pre_restore);
            std::fs::copy(target_path, &pre_restore).map_err(|e| {
                DbError::InvalidInput(format!(
                    "Não foi possível preparar cópia de segurança antes da restauração: {e}"
                ))
            })?;
        }

        let _ = std::fs::remove_file(&wal_path);
        let _ = std::fs::remove_file(&shm_path);

        let restore_result: Result<(Connection, i64), DbError> = (|| {
            std::fs::copy(source_db, target_path).map_err(|e| {
                DbError::InvalidInput(format!(
                    "Não foi possível copiar o banco restaurado: {e}"
                ))
            })?;
            let new_conn = Connection::open(target_path)?;
            apply_pragmas_and_migrations(&new_conn)?;
            let version: i64 = new_conn.query_row("PRAGMA user_version;", [], |row| row.get(0))?;
            Ok((new_conn, version))
        })();

        match restore_result {
            Ok((new_conn, version)) => {
                let _ = std::fs::remove_file(&pre_restore);
                *guard = new_conn;
                Ok(version)
            }
            Err(err) => {
                let _ = std::fs::remove_file(&wal_path);
                let _ = std::fs::remove_file(&shm_path);
                if pre_restore.exists() {
                    let _ = std::fs::copy(&pre_restore, target_path);
                    let _ = std::fs::remove_file(&pre_restore);
                }
                if let Ok(reopened) = Connection::open(target_path) {
                    let _ = apply_pragmas_and_migrations(&reopened);
                    *guard = reopened;
                }
                Err(err)
            }
        }
    }

    /// Reconcilia a disponibilidade de arquivos locais/SAF após restaurar um backup.
    /// Retorna `(total_books, annotations_count, missing_books_count)`.
    pub fn reconcile_local_file_availability(
        &self,
        app: Option<&tauri::AppHandle>,
    ) -> Result<(usize, usize, usize), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, source_uri, format FROM books WHERE deleted_at IS NULL",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let now = now_millis();
        let total_books = rows.len();
        let mut missing_count = 0usize;

        for (id, source_uri, format) in rows {
            let effective_uri = if format == "imgdir" || format == "image" {
                conn.query_row(
                    "SELECT source_uri FROM book_image_pages WHERE book_id = ?1 ORDER BY page_index ASC LIMIT 1",
                    params![id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .unwrap_or_else(|| source_uri.clone())
            } else {
                source_uri.clone()
            };

            let is_saf = effective_uri.starts_with("content://")
                || effective_uri.trim_start().starts_with('{');
            let exists = if is_saf {
                #[cfg(target_os = "android")]
                {
                    use std::io::{Seek, SeekFrom};
                    crate::fs_platform::open_source_file(app, &effective_uri)
                        .and_then(|mut f| {
                            f.seek(SeekFrom::End(0))
                                .map(|n| n > 0)
                                .map_err(crate::fs_platform::StorageError::Io)
                        })
                        .unwrap_or(false)
                }
                #[cfg(not(target_os = "android"))]
                {
                    let _ = app;
                    false
                }
            } else if effective_uri.starts_with("file://") || effective_uri.starts_with("imgdir://") {
                false
            } else {
                std::fs::metadata(&effective_uri)
                    .map(|m| m.is_file() && m.len() > 0)
                    .unwrap_or(false)
            };

            let next_status = if exists { "available" } else { "missing" };
            if !exists {
                missing_count += 1;
            }
            conn.execute(
                "UPDATE books SET file_status = ?1, updated_at = ?2 WHERE id = ?3",
                params![next_status, now, id],
            )?;
        }

        let annotations_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM annotations WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;

        Ok((total_books, annotations_count.max(0) as usize, missing_count))
    }

    pub fn schema_version(&self) -> Result<i64, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let version: i64 = conn.query_row("PRAGMA user_version;", [], |row| row.get(0))?;
        Ok(version)
    }

    pub fn journal_mode(&self) -> Result<String, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mode: String = conn.query_row("PRAGMA journal_mode;", [], |row| row.get(0))?;
        Ok(mode)
    }

    pub fn upsert_watched_folder(
        &self,
        display_name: &str,
        platform_uri: &str,
        bookmark_blob: Option<&[u8]>,
        include_subdirs: bool,
    ) -> Result<WatchedFolderRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();

        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM watched_folders WHERE platform_uri = ?1",
                params![platform_uri],
                |row| row.get(0),
            )
            .optional()?;

        let id = if let Some(existing) = existing_id {
            conn.execute(
                "UPDATE watched_folders
                 SET display_name = ?1, bookmark_blob = ?2, include_subdirs = ?3, status = 'ok'
                 WHERE id = ?4",
                params![display_name, bookmark_blob, include_subdirs as i32, existing],
            )?;
            existing
        } else {
            let new_id = Uuid::now_v7().to_string();
            conn.execute(
                "INSERT INTO watched_folders
                 (id, display_name, platform_uri, bookmark_blob, include_subdirs, status, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'ok', ?6)",
                params![
                    new_id,
                    display_name,
                    platform_uri,
                    bookmark_blob,
                    include_subdirs as i32,
                    now
                ],
            )?;
            new_id
        };

        conn.query_row(
            "SELECT wf.id, wf.display_name, wf.platform_uri, wf.bookmark_blob IS NOT NULL,
                    wf.include_subdirs, wf.last_scanned_at, wf.status, wf.created_at,
                    (SELECT COUNT(*) FROM books b WHERE b.folder_id = wf.id AND b.deleted_at IS NULL)
             FROM watched_folders wf WHERE wf.id = ?1",
            params![id],
            |row| {
                Ok(WatchedFolderRecord {
                    id: row.get(0)?,
                    display_name: row.get(1)?,
                    platform_uri: row.get(2)?,
                    has_bookmark: row.get::<_, i32>(3)? != 0,
                    include_subdirs: row.get::<_, i32>(4)? != 0,
                    last_scanned_at: row.get(5)?,
                    status: row.get(6)?,
                    created_at: row.get(7)?,
                    book_count: row.get::<_, i64>(8)? as usize,
                })
            },
        )
        .map_err(DbError::from)
    }

    pub fn list_watched_folders(&self) -> Result<Vec<WatchedFolderRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT wf.id, wf.display_name, wf.platform_uri, wf.bookmark_blob IS NOT NULL,
                    wf.include_subdirs, wf.last_scanned_at, wf.status, wf.created_at,
                    (SELECT COUNT(*) FROM books b WHERE b.folder_id = wf.id AND b.deleted_at IS NULL)
             FROM watched_folders wf ORDER BY wf.created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(WatchedFolderRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
                platform_uri: row.get(2)?,
                has_bookmark: row.get::<_, i32>(3)? != 0,
                include_subdirs: row.get::<_, i32>(4)? != 0,
                last_scanned_at: row.get(5)?,
                status: row.get(6)?,
                created_at: row.get(7)?,
                book_count: row.get::<_, i64>(8)? as usize,
            })
        })?;

        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn get_watched_folder_with_bookmark(
        &self,
        folder_id: &str,
    ) -> Result<(WatchedFolderRecord, Option<Vec<u8>>), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT wf.id, wf.display_name, wf.platform_uri, wf.bookmark_blob IS NOT NULL,
                    wf.include_subdirs, wf.last_scanned_at, wf.status, wf.created_at,
                    (SELECT COUNT(*) FROM books b WHERE b.folder_id = wf.id AND b.deleted_at IS NULL),
                    wf.bookmark_blob
             FROM watched_folders wf WHERE wf.id = ?1",
            params![folder_id],
            |row| {
                let record = WatchedFolderRecord {
                    id: row.get(0)?,
                    display_name: row.get(1)?,
                    platform_uri: row.get(2)?,
                    has_bookmark: row.get::<_, i32>(3)? != 0,
                    include_subdirs: row.get::<_, i32>(4)? != 0,
                    last_scanned_at: row.get(5)?,
                    status: row.get(6)?,
                    created_at: row.get(7)?,
                    book_count: row.get::<_, i64>(8)? as usize,
                };
                let bookmark: Option<Vec<u8>> = row.get(9)?;
                Ok((record, bookmark))
            },
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Pasta {folder_id}")))
    }

    pub fn mark_folder_scanned(&self, folder_id: &str, status: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        conn.execute(
            "UPDATE watched_folders SET last_scanned_at = ?1, status = ?2 WHERE id = ?3",
            params![now, status, folder_id],
        )?;
        Ok(())
    }

    pub fn remove_watched_folder(&self, folder_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "DELETE FROM watched_folders WHERE id = ?1",
            params![folder_id],
        )?;
        Ok(())
    }

    pub fn register_or_get_book(
        &self,
        input: &NewBookInput,
    ) -> Result<(BookSourceRecord, bool), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        if let Some(existing) = conn
            .query_row(
                "SELECT id, title, format, media_type, layout_type, source_uri,
                        file_name, file_size, content_hash, cover_hash, is_internal_copy
                 FROM books
                 WHERE (source_uri = ?1 OR content_hash = ?2) AND deleted_at IS NULL
                 LIMIT 1",
                params![input.source_uri, input.content_hash],
                |row| {
                    Ok(BookSourceRecord {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        format: row.get(2)?,
                        media_type: row.get(3)?,
                        layout_type: row.get(4)?,
                        source_uri: row.get(5)?,
                        file_name: row.get(6)?,
                        file_size: row.get::<_, i64>(7)? as u64,
                        content_hash: row.get(8)?,
                        cover_hash: row.get(9)?,
                        is_internal_copy: row.get::<_, i32>(10)? != 0,
                    })
                },
            )
            .optional()?
        {
            return Ok((existing, true));
        }

        // Remove possível registro soft-deleted com mesmo source_uri antes de reinserir
        conn.execute(
            "DELETE FROM books WHERE source_uri = ?1 AND deleted_at IS NOT NULL",
            params![input.source_uri],
        )?;

        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        let sort_title = normalize_sort_title(&input.title);

        conn.execute(
            "INSERT INTO books (
                id, title, sort_title, author, series, series_index, publisher, language,
                description, isbn, published_year,
                format, media_type, layout_type,
                source_uri, source_bookmark, is_internal_copy, folder_id,
                file_name, file_size, file_mtime, content_hash, file_status,
                cover_hash, cover_ratio, page_count,
                added_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                ?9, ?10, ?11,
                ?12, ?13, ?14,
                ?15, ?16, ?17, ?18,
                ?19, ?20, ?21, ?22, 'available',
                ?23, ?24, ?25,
                ?26, ?26
            )",
            params![
                id,
                input.title,
                sort_title,
                input.author,
                input.series,
                input.series_index,
                input.publisher,
                input.language,
                input.description,
                input.isbn,
                input.published_year,
                input.format,
                input.media_type,
                input.layout_type,
                input.source_uri,
                input.source_bookmark,
                input.is_internal_copy as i32,
                input.folder_id,
                input.file_name,
                input.file_size as i64,
                input.file_mtime,
                input.content_hash,
                input.cover_hash,
                input.cover_ratio,
                input.page_count,
                now
            ],
        )?;

        Ok((
            BookSourceRecord {
                id,
                title: input.title.clone(),
                format: input.format.clone(),
                media_type: input.media_type.clone(),
                layout_type: input.layout_type.clone(),
                source_uri: input.source_uri.clone(),
                file_name: input.file_name.clone(),
                file_size: input.file_size,
                content_hash: input.content_hash.clone(),
                cover_hash: input.cover_hash.clone(),
                is_internal_copy: input.is_internal_copy,
            },
            false,
        ))
    }

    pub fn get_book_source(&self, book_id: &str) -> Result<BookSourceRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT id, title, format, media_type, layout_type, source_uri,
                    file_name, file_size, content_hash, cover_hash, is_internal_copy
             FROM books WHERE id = ?1 AND deleted_at IS NULL",
            params![book_id],
            |row| {
                Ok(BookSourceRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    format: row.get(2)?,
                    media_type: row.get(3)?,
                    layout_type: row.get(4)?,
                    source_uri: row.get(5)?,
                    file_name: row.get(6)?,
                    file_size: row.get::<_, i64>(7)? as u64,
                    content_hash: row.get(8)?,
                    cover_hash: row.get(9)?,
                    is_internal_copy: row.get::<_, i32>(10)? != 0,
                })
            },
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Obra {book_id}")))
    }

    pub fn search_books_fts(&self, query: &str) -> Result<Vec<String>, DbError> {
        let Some(safe_query) = build_fts_prefix_query(query) else {
            return Ok(Vec::new());
        };
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT b.id
             FROM books_fts f
             JOIN books b ON b.rowid = f.rowid
             WHERE books_fts MATCH ?1 AND b.deleted_at IS NULL
             ORDER BY rank",
        )?;
        let rows = stmt.query_map(params![safe_query], |row| row.get(0))?;
        rows.collect::<Result<Vec<String>, _>>()
            .map_err(DbError::from)
    }

    pub fn upsert_reading_progress(
        &self,
        book_id: &str,
        locator_type: &str,
        locator_value: &str,
        percentage: f64,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        conn.execute(
            "INSERT INTO reading_progress (book_id, locator_type, locator_value, percentage, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(book_id) DO UPDATE SET
               locator_type = excluded.locator_type,
               locator_value = excluded.locator_value,
               percentage = excluded.percentage,
               updated_at = excluded.updated_at",
            params![book_id, locator_type, locator_value, percentage, now],
        )?;
        Ok(())
    }

    pub fn get_book_status(&self, book_id: &str) -> Result<(String, f64), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT read_status, progress_pct FROM books WHERE id = ?1",
            params![book_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Obra {book_id}")))
    }

    pub fn insert_annotation_for_test(
        &self,
        book_id: &str,
        kind: &str,
        quote_exact: Option<&str>,
        note_text: Option<&str>,
        locator_value: &str,
    ) -> Result<String, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        conn.execute(
            "INSERT INTO annotations (
                id, book_id, kind, color, locator_type, locator_value,
                quote_exact, note_text, created_at, updated_at
            ) VALUES (?1, ?2, ?3, 'amber', 'cfi', ?4, ?5, ?6, ?7, ?7)",
            params![id, book_id, kind, locator_value, quote_exact, note_text, now],
        )?;
        Ok(id)
    }

    pub fn search_annotations_fts(&self, query: &str) -> Result<Vec<String>, DbError> {
        let Some(safe_query) = build_fts_prefix_query(query) else {
            return Ok(Vec::new());
        };
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT a.id
             FROM annotations_fts f
             JOIN annotations a ON a.rowid = f.rowid
             WHERE annotations_fts MATCH ?1 AND a.deleted_at IS NULL
             ORDER BY rank",
        )?;
        let rows = stmt.query_map(params![safe_query], |row| row.get(0))?;
        rows.collect::<Result<Vec<String>, _>>()
            .map_err(DbError::from)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn sample_book(source: &str, hash: &str, title: &str) -> NewBookInput {
        NewBookInput {
            title: title.to_string(),
            author: Some("Machado de Assis".to_string()),
            series: None,
            series_index: None,
            publisher: None,
            language: Some("pt-BR".to_string()),
            description: None,
            isbn: None,
            published_year: None,
            format: "epub".to_string(),
            media_type: "book".to_string(),
            layout_type: "reflowable".to_string(),
            source_uri: source.to_string(),
            source_bookmark: None,
            is_internal_copy: false,
            folder_id: None,
            file_name: "obra.epub".to_string(),
            file_size: 2048,
            file_mtime: Some(1_700_000_000_000),
            content_hash: hash.to_string(),
            cover_hash: None,
            cover_ratio: None,
            page_count: None,
        }
    }

    #[test]
    fn migration_sets_schema_version_v6_and_wal() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = Database::open_file(&dir.path().join("leitor.db")).expect("open db");
        assert_eq!(db.schema_version().expect("version"), LATEST_SCHEMA_VERSION);
        assert_eq!(db.journal_mode().expect("journal").to_lowercase(), "wal");
    }

    #[test]
    fn migrates_from_v1_to_v5_preserving_existing_books() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("legacy_v1.db");
        {
            let conn = Connection::open(&db_path).expect("create v1");
            conn.execute_batch(MIGRATION_0001).expect("apply v1");
            conn.execute_batch("PRAGMA user_version = 1;").expect("set v1");
            conn.execute(
                "INSERT INTO books (
                    id, title, sort_title, format, media_type, layout_type,
                    source_uri, file_name, file_size, content_hash, added_at, updated_at
                ) VALUES ('id-1', 'O Cortiço', 'cortiço', 'epub', 'book', 'reflowable',
                    '/cortico.epub', 'cortico.epub', 100, 'hash-1', 1, 1)",
                [],
            )
            .expect("insert v1 row");
        }

        let db = Database::open_file(&db_path).expect("upgrade to v5");
        assert_eq!(db.schema_version().expect("v6"), 6);
        let source = db.get_book_source("id-1").expect("preserved row");
        assert_eq!(source.title, "O Cortiço");

        // Confirma integridade referencial, FTS5 e novos formatos imgdir/image após recriação da tabela books.
        let conn = db.conn.lock().expect("lock");
        let fk_violations: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check;", [], |r| r.get(0))
            .expect("fk check");
        assert_eq!(fk_violations, 0);
        drop(conn);

        let mut imgdir = sample_book("imgdir:///hq/vol1::", "h-imgdir", "HQ em Pasta");
        imgdir.format = "imgdir".to_string();
        imgdir.media_type = "comic".to_string();
        imgdir.layout_type = "comic".to_string();
        let (created_img, _) = db.register_or_get_book(&imgdir).expect("insert imgdir");
        assert_eq!(created_img.format, "imgdir");

        let fts_hits = db.search_books_fts("cortico").expect("fts rebuilt");
        assert_eq!(fts_hits, vec!["id-1".to_string()]);
    }

    #[test]
    fn detects_duplicates_and_supports_accent_insensitive_fts5() {
        let db = Database::open_in_memory().expect("db in memory");
        let input = sample_book(
            "/livros/memorias.epub",
            "blake3-abc",
            "Memórias Póstumas de Brás Cubas",
        );
        let (book, dup1) = db.register_or_get_book(&input).expect("insert");
        assert!(!dup1);

        let input_dup = sample_book("/outro/copia.epub", "blake3-abc", "Cópia");
        let (existing, dup2) = db.register_or_get_book(&input_dup).expect("dedup");
        assert!(dup2);
        assert_eq!(existing.id, book.id);

        let hits = db.search_books_fts("memorias").expect("fts query");
        assert_eq!(hits, vec![book.id.clone()]);

        // Garante que caracteres especiais não causam erro de sintaxe FTS5
        let weird = db.search_books_fts("C++ \"teste\" -foo").expect("safe fts");
        assert!(weird.is_empty());

        let hits_author = db.search_books_fts("machado").expect("fts author");
        assert_eq!(hits_author, vec![book.id]);
    }

    #[test]
    fn reading_progress_trigger_syncs_book_status() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/a.epub", "h1", "Dom Casmurro"))
            .expect("insert");

        db.upsert_reading_progress(&book.id, "cfi", "epubcfi(/6/4!/4/2)", 42.5)
            .expect("progress 42.5");
        let (status, pct) = db.get_book_status(&book.id).expect("status");
        assert_eq!(status, "reading");
        assert!((pct - 42.5).abs() < 0.01);

        db.upsert_reading_progress(&book.id, "cfi", "epubcfi(/6/20!/4/2)", 100.0)
            .expect("progress 100");
        let (status, pct) = db.get_book_status(&book.id).expect("status finished");
        assert_eq!(status, "finished");
        assert!((pct - 100.0).abs() < 0.01);
    }

    #[test]
    fn annotations_fts_indexes_portuguese_accents() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/b.epub", "h2", "A Hora da Estrela"))
            .expect("insert");

        let ann_id = db
            .insert_annotation_for_test(
                &book.id,
                "highlight",
                Some("Não é fácil escrever sobre o silêncio."),
                Some("Reflexão inicial"),
                "epubcfi(/6/2!/4/1)",
            )
            .expect("insert annotation");

        let hits = db.search_annotations_fts("silencio").expect("search");
        assert_eq!(hits, vec![ann_id.clone()]);

        let note_hits = db.search_annotations_fts("reflexao").expect("search note");
        assert_eq!(note_hits, vec![ann_id]);
    }
}
