use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::books::{BookItem, LibraryQuery};
use super::reader::{BookmarkRecord, ReadingProgressRecord};
use super::{now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookReviewRecord {
    pub book_id: String,
    pub rating: Option<i32>,
    pub review_text: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookDetails {
    pub book: BookItem,
    pub review: Option<BookReviewRecord>,
    pub progress: Option<ReadingProgressRecord>,
    pub bookmarks: Vec<BookmarkRecord>,
    pub annotations_count: usize,
    pub collection_ids: Vec<String>,
}

impl Database {
    pub fn get_book_review(&self, book_id: &str) -> Result<Option<BookReviewRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT book_id, rating, review_text, created_at, updated_at
             FROM book_reviews WHERE book_id = ?1",
            params![book_id],
            |row| {
                Ok(BookReviewRecord {
                    book_id: row.get(0)?,
                    rating: row.get(1)?,
                    review_text: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(DbError::from)
    }

    pub fn save_book_review(
        &self,
        book_id: &str,
        rating: Option<i32>,
        review_text: Option<&str>,
    ) -> Result<BookReviewRecord, DbError> {
        if let Some(r) = rating {
            if !(1..=5).contains(&r) {
                return Err(DbError::InvalidInput(
                    "A nota deve estar entre 1 e 5 estrelas.".to_string(),
                ));
            }
        }

        let cleaned_text = review_text.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
        let now = now_millis();

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO book_reviews (book_id, rating, review_text, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)
             ON CONFLICT(book_id) DO UPDATE SET
               rating = excluded.rating,
               review_text = excluded.review_text,
               updated_at = excluded.updated_at",
            params![book_id, rating, cleaned_text, now],
        )?;

        conn.query_row(
            "SELECT book_id, rating, review_text, created_at, updated_at
             FROM book_reviews WHERE book_id = ?1",
            params![book_id],
            |row| {
                Ok(BookReviewRecord {
                    book_id: row.get(0)?,
                    rating: row.get(1)?,
                    review_text: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            },
        )
        .map_err(DbError::from)
    }

    pub fn get_book_details(&self, book_id: &str) -> Result<BookDetails, DbError> {
        // Busca BookItem completo via list_books + consulta direta por id
        let book = {
            let page = self.list_books(&LibraryQuery {
                limit: Some(2000),
                offset: Some(0),
                ..Default::default()
            })?;
            page.items
                .into_iter()
                .find(|b| b.id == book_id)
                .ok_or_else(|| DbError::NotFound(format!("Obra {book_id}")))?
        };

        let review = self.get_book_review(book_id)?;
        let progress = self.get_reading_progress(book_id)?;
        let bookmarks = self.list_bookmarks(book_id)?;
        let collection_ids = self.get_book_collections(book_id)?;

        let annotations_count: usize = {
            let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
            conn.query_row(
                "SELECT COUNT(*) FROM annotations WHERE book_id = ?1 AND deleted_at IS NULL",
                params![book_id],
                |row| row.get::<_, i64>(0),
            )? as usize
        };

        Ok(BookDetails {
            book,
            review,
            progress,
            bookmarks,
            annotations_count,
            collection_ids,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::tests::sample_book;

    #[test]
    fn saves_validates_and_updates_book_reviews() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/rev.epub", "hrev", "Duna"))
            .expect("book");

        assert!(db.save_book_review(&book.id, Some(6), None).is_err());
        assert!(db.save_book_review(&book.id, Some(0), None).is_err());

        let saved = db
            .save_book_review(&book.id, Some(5), Some("  Obra-prima!  "))
            .expect("save review");
        assert_eq!(saved.rating, Some(5));
        assert_eq!(saved.review_text.as_deref(), Some("Obra-prima!"));

        let updated = db
            .save_book_review(&book.id, None, Some("Sem estrela, só texto."))
            .expect("update review");
        assert_eq!(updated.rating, None);
        assert_eq!(updated.review_text.as_deref(), Some("Sem estrela, só texto."));

        let details = db.get_book_details(&book.id).expect("details");
        assert_eq!(details.book.id, book.id);
        assert_eq!(details.review.expect("review").review_text.as_deref(), Some("Sem estrela, só texto."));
    }
}
