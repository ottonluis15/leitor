use std::collections::HashSet;

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value as JsonValue};
use uuid::Uuid;

use super::{now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingTableRecord {
    pub id: String,
    pub name: String,
    pub fields_json: String,
    pub sort_order: i64,
    pub row_count: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingTableRowRecord {
    pub id: String,
    pub table_id: String,
    pub book_id: Option<String>,
    pub row_order: i64,
    pub values_json: String,
    pub edited_fields_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportHistoryCandidate {
    pub book_id: String,
    pub title: String,
    pub media_type: String,
    pub read_status: String,
    pub progress_pct: f64,
    pub already_in_table: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportHistoryResult {
    pub added_count: usize,
    pub skipped_duplicates: usize,
    pub preserved_edited: usize,
}

pub fn default_fields_json() -> String {
    json!([
        {
            "id": "title",
            "name": "Título",
            "type": "text",
            "locked": true
        },
        {
            "id": "status",
            "name": "Status de leitura",
            "type": "select",
            "options": [
                { "id": "want", "label": "Quero ler", "color": "#64748B" },
                { "id": "reading", "label": "Lendo", "color": "#2563EB" },
                { "id": "finished", "label": "Lido", "color": "#16A34A" },
                { "id": "paused", "label": "Pausado", "color": "#D97706" },
                { "id": "dropped", "label": "Abandonado", "color": "#DC2626" }
            ]
        },
        {
            "id": "media_type",
            "name": "Tipo",
            "type": "select",
            "options": [
                { "id": "manga", "label": "Mangá", "color": "#9333EA" },
                { "id": "comic", "label": "HQ", "color": "#0284C7" },
                { "id": "book", "label": "Livro", "color": "#C2683C" }
            ]
        },
        {
            "id": "notes",
            "name": "Observação",
            "type": "text"
        }
    ])
    .to_string()
}

fn find_field_id(fields: &[JsonValue], preferred_id: &str, name_tokens: &[&str]) -> Option<String> {
    if let Some(f) = fields
        .iter()
        .find(|f| f.get("id").and_then(|v| v.as_str()) == Some(preferred_id))
    {
        return f.get("id").and_then(|v| v.as_str()).map(|s| s.to_string());
    }
    for f in fields {
        let name = f
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase();
        if name_tokens.iter().any(|tok| name.contains(tok)) {
            return f.get("id").and_then(|v| v.as_str()).map(|s| s.to_string());
        }
    }
    None
}

fn resolve_select_option_id(field: &JsonValue, preferred_id: &str, label_match: &str) -> String {
    if let Some(opts) = field.get("options").and_then(|v| v.as_array()) {
        if let Some(o) = opts
            .iter()
            .find(|o| o.get("id").and_then(|v| v.as_str()) == Some(preferred_id))
        {
            if let Some(id) = o.get("id").and_then(|v| v.as_str()) {
                return id.to_string();
            }
        }
        let needle = label_match.to_lowercase();
        if let Some(o) = opts.iter().find(|o| {
            o.get("label")
                .and_then(|v| v.as_str())
                .map(|l| l.to_lowercase() == needle)
                .unwrap_or(false)
        }) {
            if let Some(id) = o.get("id").and_then(|v| v.as_str()) {
                return id.to_string();
            }
        }
    }
    preferred_id.to_string()
}

fn normalize_title_key(raw: &str) -> String {
    raw.trim().to_lowercase()
}

impl Database {
    pub fn list_reading_tables(&self) -> Result<Vec<ReadingTableRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT t.id, t.name, t.fields_json, t.sort_order,
                    (SELECT COUNT(*) FROM reading_table_rows r
                     WHERE r.table_id = t.id AND r.deleted_at IS NULL) AS row_count,
                    t.created_at, t.updated_at
             FROM reading_tables t
             WHERE t.deleted_at IS NULL
             ORDER BY t.sort_order ASC, t.created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ReadingTableRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    fields_json: row.get(2)?,
                    sort_order: row.get(3)?,
                    row_count: row.get::<_, i64>(4)?.max(0) as usize,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn ensure_default_reading_table(&self) -> Result<ReadingTableRecord, DbError> {
        let existing = self.list_reading_tables()?;
        if let Some(first) = existing.into_iter().next() {
            return Ok(first);
        }
        self.create_reading_table("Minhas Leituras", Some(&default_fields_json()))
    }

    pub fn create_reading_table(
        &self,
        name: &str,
        fields_json: Option<&str>,
    ) -> Result<ReadingTableRecord, DbError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::InvalidInput(
                "O nome da tabela não pode ficar vazio.".to_string(),
            ));
        }
        let fields = fields_json
            .map(|s| s.to_string())
            .unwrap_or_else(default_fields_json);
        let _: JsonValue = serde_json::from_str(&fields)?;

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let max_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) FROM reading_tables WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        conn.execute(
            "INSERT INTO reading_tables (id, name, fields_json, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, trimmed, fields, max_order + 1, now, now],
        )?;
        Ok(ReadingTableRecord {
            id,
            name: trimmed.to_string(),
            fields_json: fields,
            sort_order: max_order + 1,
            row_count: 0,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_reading_table(
        &self,
        id: &str,
        name: Option<&str>,
        fields_json: Option<&str>,
    ) -> Result<ReadingTableRecord, DbError> {
        if let Some(f) = fields_json {
            let _: JsonValue = serde_json::from_str(f)?;
        }
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        let (cur_name, cur_fields, sort_order, created_at): (String, String, i64, i64) = conn
            .query_row(
                "SELECT name, fields_json, sort_order, created_at
                 FROM reading_tables
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|_| DbError::NotFound("Tabela não encontrada.".to_string()))?;

        let next_name = match name {
            Some(n) => {
                let t = n.trim();
                if t.is_empty() {
                    return Err(DbError::InvalidInput(
                        "O nome da tabela não pode ficar vazio.".to_string(),
                    ));
                }
                t.to_string()
            }
            None => cur_name,
        };
        let next_fields = fields_json.map(|s| s.to_string()).unwrap_or(cur_fields);

        conn.execute(
            "UPDATE reading_tables SET name = ?1, fields_json = ?2, updated_at = ?3 WHERE id = ?4",
            params![next_name, next_fields, now, id],
        )?;
        let row_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM reading_table_rows WHERE table_id = ?1 AND deleted_at IS NULL",
            params![id],
            |r| r.get(0),
        )?;

        Ok(ReadingTableRecord {
            id: id.to_string(),
            name: next_name,
            fields_json: next_fields,
            sort_order,
            row_count: row_count.max(0) as usize,
            created_at,
            updated_at: now,
        })
    }

    pub fn duplicate_reading_table(
        &self,
        source_id: &str,
        new_name: Option<&str>,
    ) -> Result<ReadingTableRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.unchecked_transaction()?;

        let (orig_name, fields_json): (String, String) = tx
            .query_row(
                "SELECT name, fields_json FROM reading_tables WHERE id = ?1 AND deleted_at IS NULL",
                params![source_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| DbError::NotFound("Tabela de origem não encontrada.".to_string()))?;

        let max_order: i64 = tx.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) FROM reading_tables WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;

        let copy_name = new_name
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("{orig_name} (cópia)"));

        let new_table_id = Uuid::now_v7().to_string();
        let now = now_millis();

        tx.execute(
            "INSERT INTO reading_tables (id, name, fields_json, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![new_table_id, copy_name, fields_json, max_order + 1, now, now],
        )?;

        let mut stmt = tx.prepare(
            "SELECT book_id, row_order, values_json, edited_fields_json
             FROM reading_table_rows
             WHERE table_id = ?1 AND deleted_at IS NULL
             ORDER BY row_order ASC, created_at ASC",
        )?;
        let source_rows = stmt
            .query_map(params![source_id], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let row_count = source_rows.len();
        for (book_id, row_order, values_json, edited_fields_json) in source_rows {
            let row_id = Uuid::now_v7().to_string();
            tx.execute(
                "INSERT INTO reading_table_rows
                 (id, table_id, book_id, row_order, values_json, edited_fields_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![row_id, new_table_id, book_id, row_order, values_json, edited_fields_json, now, now],
            )?;
        }

        tx.commit()?;
        Ok(ReadingTableRecord {
            id: new_table_id,
            name: copy_name,
            fields_json,
            sort_order: max_order + 1,
            row_count,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn soft_delete_reading_table(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        conn.execute(
            "UPDATE reading_tables SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    pub fn restore_reading_table(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        conn.execute(
            "UPDATE reading_tables SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    pub fn list_reading_table_rows(
        &self,
        table_id: &str,
    ) -> Result<Vec<ReadingTableRowRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, table_id, book_id, row_order, values_json, edited_fields_json, created_at, updated_at
             FROM reading_table_rows
             WHERE table_id = ?1 AND deleted_at IS NULL
             ORDER BY row_order ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![table_id], |row| {
                Ok(ReadingTableRowRecord {
                    id: row.get(0)?,
                    table_id: row.get(1)?,
                    book_id: row.get(2)?,
                    row_order: row.get(3)?,
                    values_json: row.get(4)?,
                    edited_fields_json: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_reading_table_row(
        &self,
        table_id: &str,
        book_id: Option<&str>,
        values_json: &str,
    ) -> Result<ReadingTableRowRecord, DbError> {
        let _: JsonValue = serde_json::from_str(values_json)?;
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let max_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(row_order), -1) FROM reading_table_rows
             WHERE table_id = ?1 AND deleted_at IS NULL",
            params![table_id],
            |r| r.get(0),
        )?;
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        let edited = "[]";
        conn.execute(
            "INSERT INTO reading_table_rows
             (id, table_id, book_id, row_order, values_json, edited_fields_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, table_id, book_id, max_order + 1, values_json, edited, now, now],
        )?;
        Ok(ReadingTableRowRecord {
            id,
            table_id: table_id.to_string(),
            book_id: book_id.map(|s| s.to_string()),
            row_order: max_order + 1,
            values_json: values_json.to_string(),
            edited_fields_json: edited.to_string(),
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_reading_table_row(
        &self,
        row_id: &str,
        values_json: &str,
        edited_fields_json: Option<&str>,
    ) -> Result<ReadingTableRowRecord, DbError> {
        let _: JsonValue = serde_json::from_str(values_json)?;
        if let Some(ed) = edited_fields_json {
            let _: JsonValue = serde_json::from_str(ed)?;
        }
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let existing = conn
            .query_row(
                "SELECT table_id, book_id, row_order, edited_fields_json, created_at
                 FROM reading_table_rows
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![row_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                },
            )
            .map_err(|_| DbError::NotFound("Linha da tabela não encontrada.".to_string()))?;

        let next_edited = edited_fields_json
            .map(|s| s.to_string())
            .unwrap_or(existing.3);
        let now = now_millis();

        conn.execute(
            "UPDATE reading_table_rows
             SET values_json = ?1, edited_fields_json = ?2, updated_at = ?3
             WHERE id = ?4",
            params![values_json, next_edited, now, row_id],
        )?;

        Ok(ReadingTableRowRecord {
            id: row_id.to_string(),
            table_id: existing.0,
            book_id: existing.1,
            row_order: existing.2,
            values_json: values_json.to_string(),
            edited_fields_json: next_edited,
            created_at: existing.4,
            updated_at: now,
        })
    }

    pub fn soft_delete_reading_table_row(&self, row_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        conn.execute(
            "UPDATE reading_table_rows SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, row_id],
        )?;
        Ok(())
    }

    pub fn restore_reading_table_row(&self, row_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        conn.execute(
            "UPDATE reading_table_rows SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, row_id],
        )?;
        Ok(())
    }

    pub fn list_history_books_for_table(
        &self,
        table_id: &str,
    ) -> Result<Vec<ImportHistoryCandidate>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let fields_json: String = conn
            .query_row(
                "SELECT fields_json FROM reading_tables WHERE id = ?1 AND deleted_at IS NULL",
                params![table_id],
                |r| r.get(0),
            )
            .map_err(|_| DbError::NotFound("Tabela não encontrada.".to_string()))?;

        let fields: Vec<JsonValue> = serde_json::from_str(&fields_json).unwrap_or_default();
        let title_field_id = find_field_id(&fields, "title", &["título", "titulo", "title"]);

        let mut existing_book_ids = HashSet::new();
        let mut existing_titles = HashSet::new();
        {
            let mut stmt = conn.prepare(
                "SELECT book_id, values_json FROM reading_table_rows
                 WHERE table_id = ?1 AND deleted_at IS NULL",
            )?;
            let rows = stmt.query_map(params![table_id], |r| {
                Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?))
            })?;
            for row in rows {
                let (bid, val_json) = row?;
                if let Some(id) = bid {
                    existing_book_ids.insert(id);
                }
                if let Some(tf_id) = title_field_id.as_deref() {
                    if let Ok(JsonValue::Object(map)) = serde_json::from_str::<JsonValue>(&val_json) {
                        if let Some(title) = map.get(tf_id).and_then(|v| v.as_str()) {
                            let key = normalize_title_key(title);
                            if !key.is_empty() {
                                existing_titles.insert(key);
                            }
                        }
                    }
                }
            }
        }

        let mut stmt = conn.prepare(
            "SELECT id, title, media_type, read_status, progress_pct
             FROM books
             WHERE deleted_at IS NULL AND read_status IN ('reading', 'finished')
             ORDER BY COALESCE(last_opened_at, updated_at) DESC",
        )?;
        let out = stmt
            .query_map([], |r| {
                let book_id: String = r.get(0)?;
                let title: String = r.get(1)?;
                let already = existing_book_ids.contains(&book_id)
                    || existing_titles.contains(&normalize_title_key(&title));
                Ok(ImportHistoryCandidate {
                    book_id,
                    title,
                    media_type: r.get(2)?,
                    read_status: r.get(3)?,
                    progress_pct: r.get(4)?,
                    already_in_table: already,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(out)
    }

    /// Importa obras do histórico sem duplicar linhas e sem sobrescrever nada que o usuário editou.
    pub fn import_history_books_into_table(
        &self,
        table_id: &str,
        book_ids: &[String],
    ) -> Result<ImportHistoryResult, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.unchecked_transaction()?;

        let fields_json: String = tx
            .query_row(
                "SELECT fields_json FROM reading_tables WHERE id = ?1 AND deleted_at IS NULL",
                params![table_id],
                |r| r.get(0),
            )
            .map_err(|_| DbError::NotFound("Tabela não encontrada.".to_string()))?;

        let fields: Vec<JsonValue> = serde_json::from_str(&fields_json).unwrap_or_default();
        let title_fid = find_field_id(&fields, "title", &["título", "titulo", "title"]);
        let status_fid = find_field_id(&fields, "status", &["status"]);
        let type_fid = find_field_id(&fields, "media_type", &["tipo", "type"]);

        let status_field = status_fid
            .as_deref()
            .and_then(|id| fields.iter().find(|f| f.get("id").and_then(|v| v.as_str()) == Some(id)));
        let type_field = type_fid
            .as_deref()
            .and_then(|id| fields.iter().find(|f| f.get("id").and_then(|v| v.as_str()) == Some(id)));

        let mut existing_book_ids = HashSet::new();
        let mut existing_titles = HashSet::new();
        let mut edited_count = 0usize;
        {
            let mut stmt = tx.prepare(
                "SELECT book_id, values_json, edited_fields_json
                 FROM reading_table_rows
                 WHERE table_id = ?1 AND deleted_at IS NULL",
            )?;
            let rows = stmt.query_map(params![table_id], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?;
            for row in rows {
                let (bid, val_json, edited_json) = row?;
                if let Some(id) = bid {
                    existing_book_ids.insert(id);
                }
                if let Some(tf_id) = title_fid.as_deref() {
                    if let Ok(JsonValue::Object(map)) = serde_json::from_str::<JsonValue>(&val_json) {
                        if let Some(t) = map.get(tf_id).and_then(|v| v.as_str()) {
                            let k = normalize_title_key(t);
                            if !k.is_empty() {
                                existing_titles.insert(k);
                            }
                        }
                    }
                }
                if edited_json.trim() != "[]" && !edited_json.trim().is_empty() {
                    edited_count += 1;
                }
            }
        }

        let mut next_order: i64 = tx.query_row(
            "SELECT COALESCE(MAX(row_order), -1) + 1 FROM reading_table_rows
             WHERE table_id = ?1 AND deleted_at IS NULL",
            params![table_id],
            |r| r.get(0),
        )?;

        let mut added_count = 0usize;
        let mut skipped_duplicates = 0usize;
        let now = now_millis();

        for bid in book_ids {
            let book_opt: Option<(String, String, String)> = tx
                .query_row(
                    "SELECT title, media_type, read_status
                     FROM books
                     WHERE id = ?1 AND deleted_at IS NULL",
                    params![bid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let Some((title, media_type, read_status)) = book_opt else {
                continue;
            };
            let title_key = normalize_title_key(&title);
            if existing_book_ids.contains(bid) || existing_titles.contains(&title_key) {
                skipped_duplicates += 1;
                continue;
            }

            let mut values = Map::new();
            for field in &fields {
                let Some(fid) = field.get("id").and_then(|v| v.as_str()) else {
                    continue;
                };
                let ftype = field.get("type").and_then(|v| v.as_str()).unwrap_or("text");
                let default_val = match ftype {
                    "checkbox" => JsonValue::Bool(false),
                    _ => JsonValue::String(String::new()),
                };
                values.insert(fid.to_string(), default_val);
            }

            if let Some(tf_id) = title_fid.as_deref() {
                values.insert(tf_id.to_string(), JsonValue::String(title));
            }
            if let Some(sf_id) = status_fid.as_deref() {
                let (pref_id, label) = if read_status == "finished" {
                    ("finished", "Lido")
                } else {
                    ("reading", "Lendo")
                };
                let val = status_field
                    .map(|f| resolve_select_option_id(f, pref_id, label))
                    .unwrap_or_else(|| pref_id.to_string());
                values.insert(sf_id.to_string(), JsonValue::String(val));
            }
            if let Some(ty_id) = type_fid.as_deref() {
                let (pref_id, label) = match media_type.as_str() {
                    "manga" => ("manga", "Mangá"),
                    "comic" => ("comic", "HQ"),
                    _ => ("book", "Livro"),
                };
                let val = type_field
                    .map(|f| resolve_select_option_id(f, pref_id, label))
                    .unwrap_or_else(|| pref_id.to_string());
                values.insert(ty_id.to_string(), JsonValue::String(val));
            }

            let values_json = JsonValue::Object(values).to_string();
            let row_id = Uuid::now_v7().to_string();
            tx.execute(
                "INSERT INTO reading_table_rows
                 (id, table_id, book_id, row_order, values_json, edited_fields_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, '[]', ?6, ?7)",
                params![row_id, table_id, bid, next_order, values_json, now, now],
            )?;
            next_order += 1;
            existing_book_ids.insert(bid.clone());
            existing_titles.insert(title_key);
            added_count += 1;
        }

        tx.execute(
            "UPDATE reading_tables SET updated_at = ?1 WHERE id = ?2",
            params![now, table_id],
        )?;
        tx.commit()?;

        Ok(ImportHistoryResult {
            added_count,
            skipped_duplicates,
            preserved_edited: edited_count,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::tests::sample_book;

    #[test]
    fn crud_duplicate_and_soft_delete_reading_tables() {
        let db = Database::open_in_memory().expect("db");
        let tbl = db.ensure_default_reading_table().expect("default table");
        assert_eq!(tbl.name, "Minhas Leituras");

        let r1 = db
            .create_reading_table_row(&tbl.id, None, r#"{"title":"Akira","status":"finished","media_type":"manga","notes":"Clássico"}"#)
            .expect("row");
        assert_eq!(db.list_reading_table_rows(&tbl.id).expect("rows").len(), 1);

        let updated = db
            .update_reading_table_row(
                &r1.id,
                r#"{"title":"Akira Vol. 1","status":"finished","media_type":"manga","notes":"Editado"}"#,
                Some(r#"["title","notes"]"#),
            )
            .expect("update row");
        assert!(updated.edited_fields_json.contains("notes"));

        let copy = db.duplicate_reading_table(&tbl.id, Some("Backup Lista")).expect("dup");
        assert_eq!(copy.name, "Backup Lista");
        assert_eq!(copy.row_count, 1);

        db.soft_delete_reading_table(&copy.id).expect("soft del");
        assert_eq!(db.list_reading_tables().expect("list").len(), 1);

        db.restore_reading_table(&copy.id).expect("restore");
        assert_eq!(db.list_reading_tables().expect("list").len(), 2);
    }

    #[test]
    fn imports_history_without_duplicates_or_overwriting_edits() {
        let db = Database::open_in_memory().expect("db");
        let tbl = db.ensure_default_reading_table().expect("default");

        let mut manga = sample_book("/m/berserk.cbz", "hb-1", "Berserk");
        manga.media_type = "manga".to_string();
        manga.layout_type = "comic".to_string();
        manga.format = "cbz".to_string();
        let (b1, _) = db.register_or_get_book(&manga).expect("b1");
        db.upsert_reading_progress(&b1.id, "comic_page", "5", 50.0).expect("reading");

        let (b2, _) = db
            .register_or_get_book(&sample_book("/l/duna.epub", "hd-2", "Duna"))
            .expect("b2");
        db.upsert_reading_progress(&b2.id, "cfi", "epubcfi(/6/20)", 100.0).expect("finished");

        let cands = db.list_history_books_for_table(&tbl.id).expect("cands");
        assert_eq!(cands.len(), 2);

        let res1 = db
            .import_history_books_into_table(&tbl.id, &[b1.id.clone(), b2.id.clone()])
            .expect("import 1");
        assert_eq!(res1.added_count, 2);
        assert_eq!(res1.skipped_duplicates, 0);

        let rows = db.list_reading_table_rows(&tbl.id).expect("rows");
        let berserk_row = rows.iter().find(|r| r.book_id.as_deref() == Some(&b1.id)).unwrap();
        db.update_reading_table_row(
            &berserk_row.id,
            r#"{"title":"Berserk","status":"paused","media_type":"manga","notes":"Minha nota"}"#,
            Some(r#"["status","notes"]"#),
        )
        .expect("user edit");

        // Reimportar os mesmos livros não duplica nem sobrescreve a edição do usuário.
        let res2 = db
            .import_history_books_into_table(&tbl.id, &[b1.id.clone(), b2.id.clone()])
            .expect("import 2");
        assert_eq!(res2.added_count, 0);
        assert_eq!(res2.skipped_duplicates, 2);
        assert_eq!(res2.preserved_edited, 1);

        let rows_after = db.list_reading_table_rows(&tbl.id).expect("rows after");
        let b_after = rows_after.iter().find(|r| r.id == berserk_row.id).unwrap();
        assert!(b_after.values_json.contains("Minha nota"));
        assert!(b_after.values_json.contains("paused"));
    }
}
