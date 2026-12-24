use rusqlite::types::Value;
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{build_fts_prefix_query, now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationItem {
    pub id: String,
    pub book_id: String,
    pub book_title: String,
    pub book_author: Option<String>,
    pub book_format: String,
    pub kind: String,
    pub color: String,
    pub locator_type: String,
    pub locator_value: String,
    pub quote_exact: Option<String>,
    pub quote_prefix: Option<String>,
    pub quote_suffix: Option<String>,
    pub note_text: Option<String>,
    pub drawing_json: Option<String>,
    pub rects_json: Option<String>,
    pub chapter_title: Option<String>,
    pub page_number: Option<i32>,
    pub percentage: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationQuery {
    pub book_id: Option<String>,
    pub kind: Option<String>,
    pub color: Option<String>,
    pub search: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAnnotationInput {
    pub book_id: String,
    pub kind: String,
    pub color: String,
    pub locator_type: String,
    pub locator_value: String,
    pub quote_exact: Option<String>,
    pub quote_prefix: Option<String>,
    pub quote_suffix: Option<String>,
    pub note_text: Option<String>,
    pub drawing_json: Option<String>,
    #[serde(default)]
    pub rects_json: Option<String>,
    pub chapter_title: Option<String>,
    pub page_number: Option<i32>,
    pub percentage: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAnnotationInput {
    pub id: String,
    pub color: Option<String>,
    pub note_text: Option<String>,
    pub drawing_json: Option<String>,
    #[serde(default)]
    pub rects_json: Option<String>,
}

const ANNOTATION_SELECT: &str = "
    a.id, a.book_id, b.title, b.author, b.format, a.kind, a.color,
    a.locator_type, a.locator_value, a.quote_exact, a.quote_prefix, a.quote_suffix,
    a.note_text, a.drawing_json, a.chapter_title, a.page_number, a.percentage,
    a.created_at, a.updated_at, a.rects_json
";

fn map_annotation(row: &Row<'_>) -> rusqlite::Result<AnnotationItem> {
    Ok(AnnotationItem {
        id: row.get(0)?,
        book_id: row.get(1)?,
        book_title: row.get(2)?,
        book_author: row.get(3)?,
        book_format: row.get(4)?,
        kind: row.get(5)?,
        color: row.get(6)?,
        locator_type: row.get(7)?,
        locator_value: row.get(8)?,
        quote_exact: row.get(9)?,
        quote_prefix: row.get(10)?,
        quote_suffix: row.get(11)?,
        note_text: row.get(12)?,
        drawing_json: row.get(13)?,
        chapter_title: row.get(14)?,
        page_number: row.get(15)?,
        percentage: row.get(16)?,
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
        rects_json: row.get(19)?,
    })
}

impl Database {
    pub fn list_annotations(&self, query: &AnnotationQuery) -> Result<Vec<AnnotationItem>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        let mut joins = " JOIN books b ON b.id = a.book_id".to_string();
        let mut conditions = vec![
            "a.deleted_at IS NULL".to_string(),
            "b.deleted_at IS NULL".to_string(),
        ];
        let mut bind_values: Vec<Value> = Vec::new();

        if let Some(ref search_raw) = query.search {
            if let Some(fts_query) = build_fts_prefix_query(search_raw) {
                joins.push_str(" JOIN annotations_fts f ON f.rowid = a.rowid");
                conditions.push("annotations_fts MATCH ?".to_string());
                bind_values.push(Value::Text(fts_query));
            }
        }

        if let Some(ref book_id) = query.book_id {
            if !book_id.is_empty() {
                conditions.push("a.book_id = ?".to_string());
                bind_values.push(Value::Text(book_id.clone()));
            }
        }

        if let Some(ref kind) = query.kind {
            if matches!(kind.as_str(), "highlight" | "note" | "drawing") {
                conditions.push("a.kind = ?".to_string());
                bind_values.push(Value::Text(kind.clone()));
            }
        }

        if let Some(ref color) = query.color {
            if !color.is_empty() {
                conditions.push("a.color = ?".to_string());
                bind_values.push(Value::Text(color.clone()));
            }
        }

        let limit = query.limit.unwrap_or(500).clamp(1, 5000);
        let offset = query.offset.unwrap_or(0);
        bind_values.push(Value::Integer(limit as i64));
        bind_values.push(Value::Integer(offset as i64));

        let sql = format!(
            "SELECT {ANNOTATION_SELECT}
             FROM annotations a{joins}
             WHERE {}
             ORDER BY COALESCE(a.percentage, 0.0) ASC, a.created_at DESC
             LIMIT ? OFFSET ?",
            conditions.join(" AND ")
        );

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(bind_values.iter()), map_annotation)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn create_annotation(
        &self,
        input: &CreateAnnotationInput,
    ) -> Result<AnnotationItem, DbError> {
        if !matches!(input.kind.as_str(), "highlight" | "note" | "drawing") {
            return Err(DbError::InvalidInput(format!(
                "Tipo de anotação inválido: {}",
                input.kind
            )));
        }

        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        conn.execute(
            "INSERT INTO annotations (
                id, book_id, kind, color, locator_type, locator_value,
                quote_exact, quote_prefix, quote_suffix, note_text, drawing_json, rects_json,
                chapter_title, page_number, percentage, created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16, ?16
            )",
            params![
                id,
                input.book_id,
                input.kind,
                input.color,
                input.locator_type,
                input.locator_value,
                input.quote_exact,
                input.quote_prefix,
                input.quote_suffix,
                input.note_text,
                input.drawing_json,
                input.rects_json,
                input.chapter_title,
                input.page_number,
                input.percentage,
                now
            ],
        )?;

        conn.query_row(
            &format!(
                "SELECT {ANNOTATION_SELECT}
                 FROM annotations a
                 JOIN books b ON b.id = a.book_id
                 WHERE a.id = ?1"
            ),
            params![id],
            map_annotation,
        )
        .map_err(DbError::from)
    }

    pub fn update_annotation(
        &self,
        input: &UpdateAnnotationInput,
    ) -> Result<AnnotationItem, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();

        struct ExistingAnnotationFields {
            color: String,
            note_text: Option<String>,
            drawing_json: Option<String>,
            rects_json: Option<String>,
        }

        let existing: Option<ExistingAnnotationFields> = conn
            .query_row(
                "SELECT color, note_text, drawing_json, rects_json FROM annotations WHERE id = ?1 AND deleted_at IS NULL",
                params![input.id],
                |row| {
                    Ok(ExistingAnnotationFields {
                        color: row.get(0)?,
                        note_text: row.get(1)?,
                        drawing_json: row.get(2)?,
                        rects_json: row.get(3)?,
                    })
                },
            )
            .optional()?;

        let Some(current) = existing else {
            return Err(DbError::NotFound(format!("Anotação {}", input.id)));
        };

        let next_color = input.color.clone().unwrap_or(current.color);
        let next_note = if input.note_text.is_some() {
            input
                .note_text
                .as_deref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        } else {
            current.note_text
        };
        let next_drawing = if input.drawing_json.is_some() {
            input.drawing_json.clone()
        } else {
            current.drawing_json
        };
        let next_rects = if input.rects_json.is_some() {
            input.rects_json.clone()
        } else {
            current.rects_json
        };

        conn.execute(
            "UPDATE annotations
             SET color = ?1, note_text = ?2, drawing_json = ?3, rects_json = ?4, updated_at = ?5
             WHERE id = ?6",
            params![next_color, next_note, next_drawing, next_rects, now, input.id],
        )?;

        conn.query_row(
            &format!(
                "SELECT {ANNOTATION_SELECT}
                 FROM annotations a
                 JOIN books b ON b.id = a.book_id
                 WHERE a.id = ?1"
            ),
            params![input.id],
            map_annotation,
        )
        .map_err(DbError::from)
    }

    pub fn soft_delete_annotation(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let now = now_millis();
        let updated = conn.execute(
            "UPDATE annotations SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Anotação {id}")));
        }
        Ok(())
    }

    pub fn restore_annotation(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let updated = conn.execute(
            "UPDATE annotations SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NOT NULL",
            params![now_millis(), id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Anotação {id}")));
        }
        Ok(())
    }

    pub fn purge_deleted_annotations(&self) -> Result<usize, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let removed = conn.execute("DELETE FROM annotations WHERE deleted_at IS NOT NULL", [])?;
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::tests::sample_book;

    #[test]
    fn crud_filters_fts5_and_soft_delete_annotations() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/ann.epub", "ha1", "Vidas Secas"))
            .expect("book");

        let h = db
            .create_annotation(&CreateAnnotationInput {
                book_id: book.id.clone(),
                kind: "highlight".to_string(),
                color: "amber".to_string(),
                locator_type: "cfi".to_string(),
                locator_value: "epubcfi(/6/2!/4/1:0,/4/1:18)".to_string(),
                quote_exact: Some("Na planície avermelhada".to_string()),
                quote_prefix: Some(String::new()),
                quote_suffix: Some(" os juazeiros".to_string()),
                note_text: Some("Abertura icônica".to_string()),
                drawing_json: None,
                rects_json: Some(r#"[{"x":0.1,"y":0.2,"width":0.5,"height":0.03}]"#.to_string()),
                chapter_title: Some("Mudança".to_string()),
                page_number: Some(1),
                percentage: Some(2.0),
            })
            .expect("create highlight");
        assert!(h.rects_json.as_deref().unwrap_or("").contains("\"width\":0.5"));

        db.create_annotation(&CreateAnnotationInput {
            book_id: book.id.clone(),
            kind: "drawing".to_string(),
            color: "rose".to_string(),
            locator_type: "pdf_page".to_string(),
            locator_value: "4".to_string(),
            quote_exact: None,
            quote_prefix: None,
            quote_suffix: None,
            note_text: None,
            drawing_json: Some(r#"{"strokes":[]}"#.to_string()),
            rects_json: None,
            chapter_title: None,
            page_number: Some(4),
            percentage: Some(20.0),
        })
        .expect("create drawing");

        // Busca FTS5 sem acentos
        let hits = db
            .list_annotations(&AnnotationQuery {
                search: Some("planicie".to_string()),
                ..Default::default()
            })
            .expect("fts");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, h.id);

        // Filtro por tipo e cor
        let drawings = db
            .list_annotations(&AnnotationQuery {
                kind: Some("drawing".to_string()),
                color: Some("rose".to_string()),
                ..Default::default()
            })
            .expect("drawings");
        assert_eq!(drawings.len(), 1);

        // Update
        let updated = db
            .update_annotation(&UpdateAnnotationInput {
                id: h.id.clone(),
                color: Some("sage".to_string()),
                note_text: Some("Nota atualizada".to_string()),
                drawing_json: None,
                rects_json: None,
            })
            .expect("update");
        assert_eq!(updated.color, "sage");
        assert_eq!(updated.note_text.as_deref(), Some("Nota atualizada"));

        // Soft-delete + restore + purge
        db.soft_delete_annotation(&h.id).expect("soft delete");
        assert_eq!(
            db.list_annotations(&AnnotationQuery {
                book_id: Some(book.id.clone()),
                ..Default::default()
            })
            .expect("after delete")
            .len(),
            1
        );

        db.restore_annotation(&h.id).expect("restore");
        assert_eq!(
            db.list_annotations(&AnnotationQuery {
                book_id: Some(book.id),
                ..Default::default()
            })
            .expect("after restore")
            .len(),
            2
        );

        db.soft_delete_annotation(&h.id).expect("soft delete 2");
        assert_eq!(db.purge_deleted_annotations().expect("purge"), 1);
    }
}
