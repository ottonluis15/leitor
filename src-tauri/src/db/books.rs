use std::collections::HashSet;

use rusqlite::types::Value;
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::{build_fts_prefix_query, normalize_sort_title, now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookItem {
    pub id: String,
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
    pub file_name: String,
    pub file_size: u64,
    pub file_status: String,
    pub source_uri: String,
    pub is_internal_copy: bool,
    pub cover_hash: Option<String>,
    pub cover_ratio: Option<f64>,
    pub page_count: Option<i32>,
    pub is_favorite: bool,
    pub read_status: String,
    pub progress_pct: f64,
    pub added_at: i64,
    pub last_opened_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub metadata_edited: bool,
}

#[derive(Debug, Clone)]
pub struct BackupBookRow {
    pub id: String,
    pub source_uri: String,
    pub file_name: String,
    pub format: String,
    pub content_hash: String,
    pub file_status: String,
    pub is_internal_copy: bool,
}

#[derive(Debug, Clone)]
pub struct LocalBookLocation {
    pub source_uri: String,
    pub file_name: String,
    pub file_size: u64,
    pub file_mtime: Option<i64>,
    pub is_internal_copy: bool,
}

#[derive(Debug, Clone)]
pub struct ReprocessBookRow {
    pub id: String,
    pub source_uri: String,
    pub format: String,
    pub file_name: String,
    pub title: String,
    pub author: Option<String>,
    pub cover_hash: Option<String>,
    pub page_count: Option<i32>,
    pub metadata_edited: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryQuery {
    pub search: Option<String>,
    pub media_type: Option<String>,
    pub read_status: Option<String>,
    pub only_favorites: Option<bool>,
    pub collection_id: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPage {
    pub items: Vec<BookItem>,
    pub total: usize,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeSummary {
    pub continue_reading: Vec<BookItem>,
    pub recently_added: Vec<BookItem>,
    pub favorites: Vec<BookItem>,
    pub total_count: usize,
}

const BOOK_SELECT_COLUMNS: &str = "
    b.id, b.title, b.author, b.series, b.series_index, b.publisher, b.language,
    b.description, b.isbn, b.published_year, b.format, b.media_type, b.layout_type,
    b.file_name, b.file_size, b.file_status, b.source_uri, b.is_internal_copy,
    b.cover_hash, b.cover_ratio, b.page_count, b.is_favorite, b.read_status,
    b.progress_pct, b.added_at, b.last_opened_at, b.finished_at, b.metadata_edited
";

fn map_book_item(row: &Row<'_>) -> rusqlite::Result<BookItem> {
    Ok(BookItem {
        id: row.get(0)?,
        title: row.get(1)?,
        author: row.get(2)?,
        series: row.get(3)?,
        series_index: row.get(4)?,
        publisher: row.get(5)?,
        language: row.get(6)?,
        description: row.get(7)?,
        isbn: row.get(8)?,
        published_year: row.get(9)?,
        format: row.get(10)?,
        media_type: row.get(11)?,
        layout_type: row.get(12)?,
        file_name: row.get(13)?,
        file_size: row.get::<_, i64>(14)? as u64,
        file_status: row.get(15)?,
        source_uri: row.get(16)?,
        is_internal_copy: row.get::<_, i32>(17)? != 0,
        cover_hash: row.get(18)?,
        cover_ratio: row.get(19)?,
        page_count: row.get(20)?,
        is_favorite: row.get::<_, i32>(21)? != 0,
        read_status: row.get(22)?,
        progress_pct: row.get(23)?,
        added_at: row.get(24)?,
        last_opened_at: row.get(25)?,
        finished_at: row.get(26)?,
        metadata_edited: row.get::<_, i32>(27)? != 0,
    })
}

impl Database {
    pub fn list_books(&self, query: &LibraryQuery) -> Result<LibraryPage, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        let mut joins = String::new();
        let mut conditions = vec!["b.deleted_at IS NULL".to_string()];
        let mut bind_values: Vec<Value> = Vec::new();

        if let Some(ref search_raw) = query.search {
            if let Some(fts_query) = build_fts_prefix_query(search_raw) {
                joins.push_str(" JOIN books_fts f ON f.rowid = b.rowid");
                conditions.push("books_fts MATCH ?".to_string());
                bind_values.push(Value::Text(fts_query));
            }
        }

        if let Some(ref collection_id) = query.collection_id {
            if !collection_id.is_empty() {
                joins.push_str(" JOIN collection_books cb ON cb.book_id = b.id");
                conditions.push("cb.collection_id = ?".to_string());
                bind_values.push(Value::Text(collection_id.clone()));
            }
        }

        if let Some(ref media_type) = query.media_type {
            if matches!(media_type.as_str(), "book" | "comic" | "manga") {
                conditions.push("b.media_type = ?".to_string());
                bind_values.push(Value::Text(media_type.clone()));
            }
        }

        if let Some(ref read_status) = query.read_status {
            if matches!(read_status.as_str(), "unread" | "reading" | "finished") {
                conditions.push("b.read_status = ?".to_string());
                bind_values.push(Value::Text(read_status.clone()));
            }
        }

        if query.only_favorites.unwrap_or(false) {
            conditions.push("b.is_favorite = 1".to_string());
        }

        let where_sql = conditions.join(" AND ");

        let count_sql = format!("SELECT COUNT(*) FROM books b{joins} WHERE {where_sql}");
        let total: i64 = conn.query_row(
            &count_sql,
            rusqlite::params_from_iter(bind_values.iter()),
            |row| row.get(0),
        )?;

        let dir = if query.sort_dir.as_deref() == Some("asc") {
            "ASC"
        } else {
            "DESC"
        };

        let order_sql = match query.sort_by.as_deref() {
            Some("title") => format!("b.sort_title COLLATE NOCASE {dir}, b.added_at DESC"),
            Some("author") => format!(
                "CASE WHEN b.author IS NULL OR b.author = '' THEN 1 ELSE 0 END ASC, b.author COLLATE NOCASE {dir}, b.sort_title ASC"
            ),
            Some("progress") => format!("b.progress_pct {dir}, b.sort_title ASC"),
            Some("added") => format!("b.added_at {dir}, b.sort_title ASC"),
            _ => format!("COALESCE(b.last_opened_at, b.added_at) {dir}, b.sort_title ASC"),
        };

        let limit = query.limit.unwrap_or(200).clamp(1, 2000);
        let offset = query.offset.unwrap_or(0);

        let mut list_params = bind_values;
        list_params.push(Value::Integer(limit as i64));
        list_params.push(Value::Integer(offset as i64));

        let data_sql = format!(
            "SELECT {BOOK_SELECT_COLUMNS}
             FROM books b{joins}
             WHERE {where_sql}
             ORDER BY {order_sql}
             LIMIT ? OFFSET ?"
        );

        let mut stmt = conn.prepare(&data_sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(list_params.iter()), map_book_item)?;
        let items = rows.collect::<Result<Vec<_>, _>>()?;

        Ok(LibraryPage {
            items,
            total: total as usize,
            offset,
            limit,
        })
    }

    pub fn get_home_summary(&self) -> Result<HomeSummary, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        let total_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM books WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;

        let mut continue_stmt = conn.prepare(&format!(
            "SELECT {BOOK_SELECT_COLUMNS}
             FROM books b
             WHERE b.deleted_at IS NULL AND b.read_status = 'reading'
             ORDER BY COALESCE(b.last_opened_at, b.updated_at) DESC
             LIMIT 6"
        ))?;
        let continue_reading = continue_stmt
            .query_map([], map_book_item)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut recent_stmt = conn.prepare(&format!(
            "SELECT {BOOK_SELECT_COLUMNS}
             FROM books b
             WHERE b.deleted_at IS NULL
             ORDER BY b.added_at DESC
             LIMIT 12"
        ))?;
        let recently_added = recent_stmt
            .query_map([], map_book_item)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut fav_stmt = conn.prepare(&format!(
            "SELECT {BOOK_SELECT_COLUMNS}
             FROM books b
             WHERE b.deleted_at IS NULL AND b.is_favorite = 1
             ORDER BY COALESCE(b.last_opened_at, b.added_at) DESC
             LIMIT 12"
        ))?;
        let favorites = fav_stmt
            .query_map([], map_book_item)?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(HomeSummary {
            continue_reading,
            recently_added,
            favorites,
            total_count: total_count as usize,
        })
    }

    pub fn toggle_favorite(&self, book_id: &str) -> Result<bool, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        let current: i32 = conn
            .query_row(
                "SELECT is_favorite FROM books WHERE id = ?1 AND deleted_at IS NULL",
                params![book_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| DbError::NotFound(format!("Obra {book_id}")))?;
        let next = if current == 0 { 1 } else { 0 };
        conn.execute(
            "UPDATE books SET is_favorite = ?1, updated_at = ?2 WHERE id = ?3",
            params![next, now, book_id],
        )?;
        Ok(next != 0)
    }

    pub fn update_book_media_type(&self, book_id: &str, media_type: &str) -> Result<(), DbError> {
        if !matches!(media_type, "book" | "comic" | "manga") {
            return Err(DbError::InvalidInput(format!(
                "Tipo de mídia inválido: {media_type}"
            )));
        }
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        let updated = conn.execute(
            "UPDATE books SET media_type = ?1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
            params![media_type, now, book_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }
        Ok(())
    }

    pub fn soft_delete_book(&self, book_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        let updated = conn.execute(
            "UPDATE books SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, book_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }
        Ok(())
    }

    pub fn restore_book(&self, book_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        let updated = conn.execute(
            "UPDATE books SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NOT NULL",
            params![now, book_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }
        Ok(())
    }

    pub fn purge_deleted_books(&self) -> Result<usize, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let removed = conn.execute("DELETE FROM books WHERE deleted_at IS NOT NULL", [])?;
        Ok(removed)
    }

    pub fn find_existing_by_source_uri(&self, source_uri: &str) -> Result<Option<String>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT id FROM books WHERE source_uri = ?1 AND deleted_at IS NULL LIMIT 1",
            params![source_uri],
            |row| row.get(0),
        )
        .optional()
        .map_err(DbError::from)
    }

    pub fn find_by_content_hash(&self, hash: &str) -> Result<Option<(String, String)>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT id, source_uri FROM books WHERE content_hash = ?1 AND deleted_at IS NULL LIMIT 1",
            params![hash],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(DbError::from)
    }

    pub fn find_book_by_content_hash_with_status(
        &self,
        hash: &str,
    ) -> Result<Option<(String, String, String)>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT id, source_uri, file_status
             FROM books
             WHERE content_hash = ?1 AND deleted_at IS NULL
             ORDER BY CASE WHEN file_status = 'available' THEN 0 ELSE 1 END
             LIMIT 1",
            params![hash],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(DbError::from)
    }

    pub fn list_books_for_backup(&self) -> Result<Vec<BackupBookRow>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, source_uri, file_name, format, content_hash, file_status, is_internal_copy
             FROM books
             WHERE deleted_at IS NULL
             ORDER BY added_at ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(BackupBookRow {
                    id: row.get(0)?,
                    source_uri: row.get(1)?,
                    file_name: row.get(2)?,
                    format: row.get(3)?,
                    content_hash: row.get(4)?,
                    file_status: row.get(5)?,
                    is_internal_copy: row.get::<_, i32>(6)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn snapshot_available_files_by_hash(
        &self,
    ) -> Result<std::collections::HashMap<String, LocalBookLocation>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT content_hash, source_uri, file_name, file_size, file_mtime, is_internal_copy
             FROM books
             WHERE deleted_at IS NULL AND file_status = 'available'",
        )?;
        let mut map = std::collections::HashMap::new();
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                LocalBookLocation {
                    source_uri: row.get(1)?,
                    file_name: row.get(2)?,
                    file_size: row.get::<_, i64>(3)? as u64,
                    file_mtime: row.get(4)?,
                    is_internal_copy: row.get::<_, i32>(5)? != 0,
                },
            ))
        })?;
        for row in rows {
            let (hash, loc) = row?;
            map.entry(hash).or_insert(loc);
        }
        Ok(map)
    }

    pub fn update_restored_internal_book(
        &self,
        book_id: &str,
        internal_path: &str,
        file_name: &str,
        file_size: u64,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "UPDATE books
             SET source_uri = ?1, file_name = ?2, file_size = ?3,
                 is_internal_copy = 1, file_status = 'available', updated_at = ?4
             WHERE id = ?5",
            params![internal_path, file_name, file_size as i64, now_millis(), book_id],
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn relink_book_by_hash(
        &self,
        book_id: &str,
        new_source_uri: &str,
        new_file_name: &str,
        new_file_size: u64,
        new_file_mtime: Option<i64>,
        folder_id: Option<&str>,
        is_internal_copy: bool,
    ) -> Result<bool, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let conflict: Option<String> = conn
            .query_row(
                "SELECT id FROM books WHERE source_uri = ?1 AND id != ?2 AND deleted_at IS NULL LIMIT 1",
                params![new_source_uri, book_id],
                |row| row.get(0),
            )
            .optional()?;
        if conflict.is_some() {
            return Ok(false);
        }

        // Remove eventual registro soft-deleted usando o mesmo source_uri
        conn.execute(
            "DELETE FROM books WHERE source_uri = ?1 AND deleted_at IS NOT NULL",
            params![new_source_uri],
        )?;

        let now = now_millis();
        let updated = if let Some(fid) = folder_id {
            conn.execute(
                "UPDATE books
                 SET source_uri = ?1, file_name = ?2, file_size = ?3, file_mtime = ?4,
                     folder_id = ?5, is_internal_copy = ?6, file_status = 'available', updated_at = ?7
                 WHERE id = ?8 AND deleted_at IS NULL",
                params![
                    new_source_uri,
                    new_file_name,
                    new_file_size as i64,
                    new_file_mtime,
                    fid,
                    is_internal_copy as i32,
                    now,
                    book_id
                ],
            )?
        } else {
            conn.execute(
                "UPDATE books
                 SET source_uri = ?1, file_name = ?2, file_size = ?3, file_mtime = ?4,
                     is_internal_copy = ?5, file_status = 'available', updated_at = ?6
                 WHERE id = ?7 AND deleted_at IS NULL",
                params![
                    new_source_uri,
                    new_file_name,
                    new_file_size as i64,
                    new_file_mtime,
                    is_internal_copy as i32,
                    now,
                    book_id
                ],
            )?
        };
        Ok(updated > 0)
    }

    pub fn mark_book_available_if_exists(&self, book_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "UPDATE books SET file_status = 'available', updated_at = ?1 WHERE id = ?2 AND file_status != 'available'",
            params![now_millis(), book_id],
        )?;
        Ok(())
    }

    pub fn mark_missing_in_folder(
        &self,
        folder_id: &str,
        present_uris: &HashSet<String>,
    ) -> Result<usize, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, source_uri FROM books WHERE folder_id = ?1 AND deleted_at IS NULL",
        )?;
        let rows = stmt
            .query_map(params![folder_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let now = now_millis();
        let mut marked = 0usize;
        for (book_id, uri) in rows {
            if !present_uris.contains(&uri) {
                conn.execute(
                    "UPDATE books SET file_status = 'missing', updated_at = ?1 WHERE id = ?2",
                    params![now, book_id],
                )?;
                marked += 1;
            }
        }
        Ok(marked)
    }

    /// Atualiza o caminho de um arquivo movido ou renomeado sem perder progresso,
    /// avaliação, coleções ou anotações associadas à obra.
    pub fn relocate_book_file(
        &self,
        book_id: &str,
        new_source_uri: &str,
        new_file_name: &str,
        new_file_size: u64,
        new_file_mtime: Option<i64>,
    ) -> Result<BookItem, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        let conflict: Option<String> = conn
            .query_row(
                "SELECT id FROM books WHERE source_uri = ?1 AND id != ?2 AND deleted_at IS NULL LIMIT 1",
                params![new_source_uri, book_id],
                |row| row.get(0),
            )
            .optional()?;
        if conflict.is_some() {
            return Err(DbError::InvalidInput(
                "Este arquivo já está associado a outra obra na biblioteca.".to_string(),
            ));
        }

        let now = now_millis();
        let updated = conn.execute(
            "UPDATE books
             SET source_uri = ?1, file_name = ?2, file_size = ?3, file_mtime = ?4,
                 file_status = 'available', updated_at = ?5
             WHERE id = ?6 AND deleted_at IS NULL",
            params![
                new_source_uri,
                new_file_name,
                new_file_size as i64,
                new_file_mtime,
                now,
                book_id
            ],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }

        let sql = format!("SELECT {BOOK_SELECT_COLUMNS} FROM books b WHERE b.id = ?1");
        conn.query_row(&sql, params![book_id], map_book_item)
            .map_err(DbError::from)
    }

    pub fn update_book_metadata(
        &self,
        book_id: &str,
        title: &str,
        author: Option<&str>,
    ) -> Result<BookItem, DbError> {
        let trimmed_title = title.trim();
        if trimmed_title.is_empty() {
            return Err(DbError::InvalidInput(
                "O título da obra não pode ficar vazio.".to_string(),
            ));
        }
        let clean_author = author
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let sort_title = normalize_sort_title(trimmed_title);
        let now = now_millis();

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let updated = conn.execute(
            "UPDATE books
             SET title = ?1, sort_title = ?2, author = ?3, metadata_edited = 1, updated_at = ?4
             WHERE id = ?5 AND deleted_at IS NULL",
            params![trimmed_title, sort_title, clean_author, now, book_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }

        let sql = format!("SELECT {BOOK_SELECT_COLUMNS} FROM books b WHERE b.id = ?1");
        conn.query_row(&sql, params![book_id], map_book_item)
            .map_err(DbError::from)
    }

    pub fn update_book_cover(
        &self,
        book_id: &str,
        cover_hash: &str,
        cover_ratio: f64,
    ) -> Result<BookItem, DbError> {
        let now = now_millis();
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let updated = conn.execute(
            "UPDATE books
             SET cover_hash = ?1, cover_ratio = ?2, updated_at = ?3
             WHERE id = ?4 AND deleted_at IS NULL",
            params![cover_hash, cover_ratio, now, book_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }

        let sql = format!("SELECT {BOOK_SELECT_COLUMNS} FROM books b WHERE b.id = ?1");
        conn.query_row(&sql, params![book_id], map_book_item)
            .map_err(DbError::from)
    }

    pub fn list_books_for_reprocess(&self) -> Result<Vec<ReprocessBookRow>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, source_uri, format, file_name, title, author, cover_hash, page_count, metadata_edited
             FROM books
             WHERE deleted_at IS NULL
             ORDER BY added_at DESC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ReprocessBookRow {
                    id: row.get(0)?,
                    source_uri: row.get(1)?,
                    format: row.get(2)?,
                    file_name: row.get(3)?,
                    title: row.get(4)?,
                    author: row.get(5)?,
                    cover_hash: row.get(6)?,
                    page_count: row.get(7)?,
                    metadata_edited: row.get::<_, i32>(8)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn apply_reprocessed_book_data(
        &self,
        book_id: &str,
        new_title: Option<&str>,
        new_author: Option<Option<&str>>,
        new_cover: Option<(&str, f64)>,
        new_page_count: Option<i32>,
    ) -> Result<bool, DbError> {
        let mut sets: Vec<String> = Vec::new();
        let mut values: Vec<Value> = Vec::new();

        if let Some(title) = new_title {
            sets.push("title = ?".to_string());
            values.push(Value::Text(title.to_string()));
            sets.push("sort_title = ?".to_string());
            values.push(Value::Text(normalize_sort_title(title)));
        }

        if let Some(author_opt) = new_author {
            sets.push("author = ?".to_string());
            match author_opt {
                Some(a) => values.push(Value::Text(a.to_string())),
                None => values.push(Value::Null),
            }
        }

        if let Some((hash, ratio)) = new_cover {
            sets.push("cover_hash = ?".to_string());
            values.push(Value::Text(hash.to_string()));
            sets.push("cover_ratio = ?".to_string());
            values.push(Value::Real(ratio));
        }

        if let Some(pages) = new_page_count {
            sets.push("page_count = ?".to_string());
            values.push(Value::Integer(pages as i64));
        }

        if sets.is_empty() {
            return Ok(false);
        }

        sets.push("updated_at = ?".to_string());
        values.push(Value::Integer(now_millis()));
        values.push(Value::Text(book_id.to_string()));

        let sql = format!(
            "UPDATE books SET {} WHERE id = ? AND deleted_at IS NULL",
            sets.join(", ")
        );
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(&sql, rusqlite::params_from_iter(values.iter()))?;
        Ok(changed > 0)
    }

    pub fn list_books_missing_covers(&self, limit: usize) -> Result<Vec<BookItem>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let clamped = limit.clamp(1, 1000) as i64;
        let sql = format!(
            "SELECT {BOOK_SELECT_COLUMNS}
             FROM books b
             WHERE b.deleted_at IS NULL
               AND b.file_status = 'available'
               AND (b.cover_hash IS NULL OR b.cover_hash = '')
             ORDER BY b.added_at DESC
             LIMIT ?1"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![clamped], map_book_item)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::tests::sample_book;

    #[test]
    fn lists_filters_sorts_and_paginates_books() {
        let db = Database::open_in_memory().expect("db");
        let mut b1 = sample_book("/1.epub", "h1", "Duna");
        b1.media_type = "book".to_string();
        let (r1, _) = db.register_or_get_book(&b1).expect("b1");

        let mut b2 = sample_book("/2.cbz", "h2", "Vagabond #1");
        b2.format = "cbz".to_string();
        b2.media_type = "manga".to_string();
        b2.layout_type = "comic".to_string();
        db.register_or_get_book(&b2).expect("b2");

        let mut b3 = sample_book("/3.cbr", "h3", "Watchmen");
        b3.format = "cbr".to_string();
        b3.media_type = "comic".to_string();
        b3.layout_type = "comic".to_string();
        let (r3, _) = db.register_or_get_book(&b3).expect("b3");

        db.toggle_favorite(&r1.id).expect("fav b1");
        db.upsert_reading_progress(&r3.id, "comic_page", "12", 35.0)
            .expect("prog b3");

        let mangas = db
            .list_books(&LibraryQuery {
                media_type: Some("manga".to_string()),
                ..Default::default()
            })
            .expect("mangas");
        assert_eq!(mangas.total, 1);
        assert_eq!(mangas.items[0].title, "Vagabond #1");

        let reading = db
            .list_books(&LibraryQuery {
                read_status: Some("reading".to_string()),
                ..Default::default()
            })
            .expect("reading");
        assert_eq!(reading.total, 1);
        assert_eq!(reading.items[0].id, r3.id);

        let favs = db
            .list_books(&LibraryQuery {
                only_favorites: Some(true),
                ..Default::default()
            })
            .expect("favs");
        assert_eq!(favs.total, 1);
        assert_eq!(favs.items[0].id, r1.id);

        let by_title = db
            .list_books(&LibraryQuery {
                sort_by: Some("title".to_string()),
                sort_dir: Some("asc".to_string()),
                limit: Some(2),
                offset: Some(0),
                ..Default::default()
            })
            .expect("sorted");
        assert_eq!(by_title.total, 3);
        assert_eq!(by_title.items.len(), 2);
        assert_eq!(by_title.items[0].title, "Duna");
        assert_eq!(by_title.items[1].title, "Vagabond #1");
    }

    #[test]
    fn soft_delete_and_restore_work_without_losing_data() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/soft.epub", "hs", "Grande Sertão"))
            .expect("insert");

        db.soft_delete_book(&book.id).expect("soft delete");
        assert_eq!(
            db.list_books(&LibraryQuery::default()).expect("list").total,
            0
        );

        db.restore_book(&book.id).expect("restore");
        assert_eq!(
            db.list_books(&LibraryQuery::default()).expect("list").total,
            1
        );

        db.soft_delete_book(&book.id).expect("soft delete 2");
        assert_eq!(db.purge_deleted_books().expect("purge"), 1);
    }

    #[test]
    fn home_summary_returns_sections() {
        let db = Database::open_in_memory().expect("db");
        let (b1, _) = db
            .register_or_get_book(&sample_book("/h1.epub", "hh1", "Livro Um"))
            .expect("insert");
        db.toggle_favorite(&b1.id).expect("fav");
        db.upsert_reading_progress(&b1.id, "cfi", "epubcfi(/6/2)", 25.0)
            .expect("progress");

        let home = db.get_home_summary().expect("home");
        assert_eq!(home.total_count, 1);
        assert_eq!(home.continue_reading.len(), 1);
        assert_eq!(home.recently_added.len(), 1);
        assert_eq!(home.favorites.len(), 1);
    }

    #[test]
    fn relocate_book_file_updates_path_and_rejects_conflicts() {
        let db = Database::open_in_memory().expect("db");
        let (b1, _) = db
            .register_or_get_book(&sample_book("/old/a.epub", "rel1", "Livro A"))
            .expect("insert b1");
        let (_b2, _) = db
            .register_or_get_book(&sample_book("/cur/b.epub", "rel2", "Livro B"))
            .expect("insert b2");

        // Relocalizar para um caminho livre funciona e restaura file_status = 'available'
        let relocated = db
            .relocate_book_file(&b1.id, "/new/a_moved.epub", "a_moved.epub", 4096, Some(12345))
            .expect("relocate");
        assert_eq!(relocated.source_uri, "/new/a_moved.epub");
        assert_eq!(relocated.file_name, "a_moved.epub");
        assert_eq!(relocated.file_size, 4096);
        assert_eq!(relocated.file_status, "available");

        // Tentar associar ao arquivo de outra obra ativa retorna erro de conflito
        let conflict = db.relocate_book_file(&b1.id, "/cur/b.epub", "b.epub", 2048, None);
        assert!(matches!(conflict, Err(DbError::InvalidInput(_))));
    }

    #[test]
    fn update_book_metadata_sets_flag_and_updates_fts() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/meta.pdf", "m1", "Microsoft Word - rascunho.doc"))
            .expect("insert");

        let updated = db
            .update_book_metadata(&book.id, "O Alquimista", Some("Paulo Coelho"))
            .expect("update meta");
        assert_eq!(updated.title, "O Alquimista");
        assert_eq!(updated.author.as_deref(), Some("Paulo Coelho"));
        assert!(updated.metadata_edited);

        let hits = db.search_books_fts("alquimista").expect("fts");
        assert_eq!(hits, vec![book.id.clone()]);
        let empty = db.update_book_metadata(&book.id, "   ", None);
        assert!(matches!(empty, Err(DbError::InvalidInput(_))));
    }

    #[test]
    fn update_book_cover_and_list_missing_covers() {
        let db = Database::open_in_memory().expect("db");
        let (b1, _) = db
            .register_or_get_book(&sample_book("/c1.pdf", "ch1", "Sem Capa"))
            .expect("insert b1");
        let (b2, _) = db
            .register_or_get_book(&sample_book("/c2.pdf", "ch2", "Com Capa"))
            .expect("insert b2");

        assert_eq!(db.list_books_missing_covers(10).expect("missing").len(), 2);
        let updated = db
            .update_book_cover(&b2.id, "deadbeef1234", 0.7)
            .expect("cover");
        assert_eq!(updated.cover_hash.as_deref(), Some("deadbeef1234"));
        assert!((updated.cover_ratio.unwrap_or(0.0) - 0.7).abs() < 0.001);

        let missing = db.list_books_missing_covers(10).expect("missing after");
        assert_eq!(missing.len(), 1);
        assert_eq!(missing[0].id, b1.id);
    }

    #[test]
    fn apply_reprocessed_book_data_preserves_manual_edits() {
        let db = Database::open_in_memory().expect("db");
        let (b1, _) = db
            .register_or_get_book(&sample_book("/r1.pdf", "rh1", "Corrompido"))
            .expect("insert b1");
        let (b2, _) = db
            .register_or_get_book(&sample_book("/r2.pdf", "rh2", "Original"))
            .expect("insert b2");

        db.update_book_metadata(&b2.id, "Editado Manualmente", Some("Autor Real"))
            .expect("manual edit");

        let rows = db.list_books_for_reprocess().expect("rows");
        let row1 = rows.iter().find(|r| r.id == b1.id).unwrap();
        let row2 = rows.iter().find(|r| r.id == b2.id).unwrap();
        assert!(!row1.metadata_edited);
        assert!(row2.metadata_edited);

        db.apply_reprocessed_book_data(
            &b1.id,
            Some("Corrigido"),
            Some(Some("Novo Autor")),
            Some(("abc123", 0.66)),
            Some(120),
        )
        .expect("apply b1");

        db.apply_reprocessed_book_data(&b2.id, None, None, Some(("def456", 0.75)), None)
            .expect("apply b2");

        let details1 = db.get_book_details(&b1.id).expect("d1");
        assert_eq!(details1.book.title, "Corrigido");
        assert_eq!(details1.book.author.as_deref(), Some("Novo Autor"));
        assert_eq!(details1.book.cover_hash.as_deref(), Some("abc123"));
        assert_eq!(details1.book.page_count, Some(120));

        let details2 = db.get_book_details(&b2.id).expect("d2");
        assert_eq!(details2.book.title, "Editado Manualmente");
        assert_eq!(details2.book.author.as_deref(), Some("Autor Real"));
        assert_eq!(details2.book.cover_hash.as_deref(), Some("def456"));
    }
}
