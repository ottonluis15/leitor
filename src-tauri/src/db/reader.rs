use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingProgressRecord {
    pub book_id: String,
    pub locator_type: String,
    pub locator_value: String,
    pub chapter_title: Option<String>,
    pub current_page: Option<i32>,
    pub total_pages: Option<i32>,
    pub percentage: f64,
    pub reading_time_sec: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveReadingProgressInput {
    pub book_id: String,
    pub locator_type: String,
    pub locator_value: String,
    pub chapter_title: Option<String>,
    pub current_page: Option<i32>,
    pub total_pages: Option<i32>,
    pub percentage: f64,
    pub add_reading_seconds: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkRecord {
    pub id: String,
    pub book_id: String,
    pub locator_type: String,
    pub locator_value: String,
    pub label: Option<String>,
    pub excerpt: Option<String>,
    pub page_number: Option<i32>,
    pub percentage: Option<f64>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddBookmarkInput {
    pub book_id: String,
    pub locator_type: String,
    pub locator_value: String,
    pub label: Option<String>,
    pub excerpt: Option<String>,
    pub page_number: Option<i32>,
    pub percentage: Option<f64>,
}

impl Database {
    pub fn get_reading_progress(
        &self,
        book_id: &str,
    ) -> Result<Option<ReadingProgressRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT book_id, locator_type, locator_value, chapter_title,
                    current_page, total_pages, percentage, reading_time_sec, updated_at
             FROM reading_progress WHERE book_id = ?1",
            params![book_id],
            |row| {
                Ok(ReadingProgressRecord {
                    book_id: row.get(0)?,
                    locator_type: row.get(1)?,
                    locator_value: row.get(2)?,
                    chapter_title: row.get(3)?,
                    current_page: row.get(4)?,
                    total_pages: row.get(5)?,
                    percentage: row.get(6)?,
                    reading_time_sec: row.get(7)?,
                    updated_at: row.get(8)?,
                })
            },
        )
        .optional()
        .map_err(DbError::from)
    }

    pub fn save_reading_progress(
        &self,
        input: &SaveReadingProgressInput,
    ) -> Result<ReadingProgressRecord, DbError> {
        if !matches!(
            input.locator_type.as_str(),
            "cfi" | "pdf_page" | "comic_page" | "txt_offset"
        ) {
            return Err(DbError::InvalidInput(format!(
                "Tipo de localizador inválido: {}",
                input.locator_type
            )));
        }

        let clamped_pct = input.percentage.clamp(0.0, 100.0);
        let add_sec = input.add_reading_seconds.unwrap_or(0).max(0);
        let now = now_millis();

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO reading_progress (
                book_id, locator_type, locator_value, chapter_title,
                current_page, total_pages, percentage, reading_time_sec, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            ON CONFLICT(book_id) DO UPDATE SET
                locator_type = excluded.locator_type,
                locator_value = excluded.locator_value,
                chapter_title = excluded.chapter_title,
                current_page = excluded.current_page,
                total_pages = excluded.total_pages,
                percentage = excluded.percentage,
                reading_time_sec = reading_progress.reading_time_sec + ?8,
                updated_at = excluded.updated_at",
            params![
                input.book_id,
                input.locator_type,
                input.locator_value,
                input.chapter_title,
                input.current_page,
                input.total_pages,
                clamped_pct,
                add_sec,
                now
            ],
        )?;

        conn.execute(
            "UPDATE books SET last_opened_at = ?1 WHERE id = ?2",
            params![now, input.book_id],
        )?;

        conn.query_row(
            "SELECT book_id, locator_type, locator_value, chapter_title,
                    current_page, total_pages, percentage, reading_time_sec, updated_at
             FROM reading_progress WHERE book_id = ?1",
            params![input.book_id],
            |row| {
                Ok(ReadingProgressRecord {
                    book_id: row.get(0)?,
                    locator_type: row.get(1)?,
                    locator_value: row.get(2)?,
                    chapter_title: row.get(3)?,
                    current_page: row.get(4)?,
                    total_pages: row.get(5)?,
                    percentage: row.get(6)?,
                    reading_time_sec: row.get(7)?,
                    updated_at: row.get(8)?,
                })
            },
        )
        .map_err(DbError::from)
    }

    pub fn list_bookmarks(&self, book_id: &str) -> Result<Vec<BookmarkRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, book_id, locator_type, locator_value, label,
                    excerpt, page_number, percentage, created_at
             FROM bookmarks
             WHERE book_id = ?1
             ORDER BY COALESCE(percentage, 0.0) ASC, created_at DESC",
        )?;
        let rows = stmt.query_map(params![book_id], |row| {
            Ok(BookmarkRecord {
                id: row.get(0)?,
                book_id: row.get(1)?,
                locator_type: row.get(2)?,
                locator_value: row.get(3)?,
                label: row.get(4)?,
                excerpt: row.get(5)?,
                page_number: row.get(6)?,
                percentage: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn add_bookmark(&self, input: &AddBookmarkInput) -> Result<BookmarkRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        conn.execute(
            "INSERT INTO bookmarks (
                id, book_id, locator_type, locator_value, label,
                excerpt, page_number, percentage, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                input.book_id,
                input.locator_type,
                input.locator_value,
                input.label,
                input.excerpt,
                input.page_number,
                input.percentage,
                now
            ],
        )?;
        Ok(BookmarkRecord {
            id,
            book_id: input.book_id.clone(),
            locator_type: input.locator_type.clone(),
            locator_value: input.locator_value.clone(),
            label: input.label.clone(),
            excerpt: input.excerpt.clone(),
            page_number: input.page_number,
            percentage: input.percentage,
            created_at: now,
        })
    }

    pub fn delete_bookmark(&self, bookmark_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let deleted = conn.execute("DELETE FROM bookmarks WHERE id = ?1", params![bookmark_id])?;
        if deleted == 0 {
            return Err(DbError::NotFound(format!("Marcador {bookmark_id}")));
        }
        Ok(())
    }

    pub fn get_book_reader_prefs(&self, book_id: &str) -> Result<Option<String>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT reader_prefs_json FROM books WHERE id = ?1 AND deleted_at IS NULL",
            params![book_id],
            |row| row.get(0),
        )
        .optional()
        .map(|opt| opt.flatten())
        .map_err(DbError::from)
    }

    pub fn save_book_reader_prefs(
        &self,
        book_id: &str,
        prefs_json: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let updated = conn.execute(
            "UPDATE books SET reader_prefs_json = ?1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
            params![prefs_json, now_millis(), book_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Obra {book_id}")));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::tests::sample_book;

    #[test]
    fn saves_progress_updates_last_opened_and_accumulates_time() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/r.epub", "hr1", "Capitães da Areia"))
            .expect("book");

        let p1 = db
            .save_reading_progress(&SaveReadingProgressInput {
                book_id: book.id.clone(),
                locator_type: "cfi".to_string(),
                locator_value: "epubcfi(/6/4!/4/2)".to_string(),
                chapter_title: Some("Capítulo 1".to_string()),
                current_page: Some(12),
                total_pages: Some(240),
                percentage: 5.0,
                add_reading_seconds: Some(30),
            })
            .expect("save p1");
        assert_eq!(p1.reading_time_sec, 30);

        let p2 = db
            .save_reading_progress(&SaveReadingProgressInput {
                book_id: book.id.clone(),
                locator_type: "cfi".to_string(),
                locator_value: "epubcfi(/6/10!/4/2)".to_string(),
                chapter_title: Some("Capítulo 4".to_string()),
                current_page: Some(60),
                total_pages: Some(240),
                percentage: 25.0,
                add_reading_seconds: Some(45),
            })
            .expect("save p2");
        assert_eq!(p2.reading_time_sec, 75);
        assert_eq!(p2.chapter_title.as_deref(), Some("Capítulo 4"));

        let home = db.get_home_summary().expect("home");
        assert_eq!(home.continue_reading.len(), 1);
        assert_eq!(home.continue_reading[0].id, book.id);
    }

    #[test]
    fn manages_bookmarks_and_per_book_prefs() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/m.cbz", "hm1", "Akira #1"))
            .expect("book");

        let bm = db
            .add_bookmark(&AddBookmarkInput {
                book_id: book.id.clone(),
                locator_type: "comic_page".to_string(),
                locator_value: "18".to_string(),
                label: Some("Página 19".to_string()),
                excerpt: None,
                page_number: Some(19),
                percentage: Some(10.0),
            })
            .expect("add bm");

        assert_eq!(db.list_bookmarks(&book.id).expect("list").len(), 1);
        db.delete_bookmark(&bm.id).expect("delete");
        assert!(db.list_bookmarks(&book.id).expect("list empty").is_empty());

        db.save_book_reader_prefs(&book.id, r#"{"rtl":true,"doublePage":true}"#)
            .expect("save prefs");
        assert_eq!(
            db.get_book_reader_prefs(&book.id).expect("get prefs").as_deref(),
            Some(r#"{"rtl":true,"doublePage":true}"#)
        );
    }
}
