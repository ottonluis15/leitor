use rusqlite::params;
use serde::{Deserialize, Serialize};

use super::{Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookImagePage {
    pub page_index: usize,
    pub page_name: String,
    pub source_uri: String,
    pub chapter_name: Option<String>,
    pub file_size: u64,
}

impl Database {
    /// Substitui atomicamento todas as páginas de imagem de uma obra `imgdir`/`image`.
    pub fn replace_book_image_pages(
        &self,
        book_id: &str,
        pages: &[BookImagePage],
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM book_image_pages WHERE book_id = ?1",
            params![book_id],
        )?;
        for page in pages {
            tx.execute(
                "INSERT INTO book_image_pages (book_id, page_index, page_name, source_uri, chapter_name, file_size)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    book_id,
                    page.page_index as i64,
                    page.page_name,
                    page.source_uri,
                    page.chapter_name,
                    page.file_size as i64
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_book_image_pages(&self, book_id: &str) -> Result<Vec<BookImagePage>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT page_index, page_name, source_uri, chapter_name, file_size
             FROM book_image_pages
             WHERE book_id = ?1
             ORDER BY page_index ASC",
        )?;
        let rows = stmt
            .query_map(params![book_id], |row| {
                Ok(BookImagePage {
                    page_index: row.get::<_, i64>(0)? as usize,
                    page_name: row.get(1)?,
                    source_uri: row.get(2)?,
                    chapter_name: row.get(3)?,
                    file_size: row.get::<_, i64>(4)? as u64,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_book_image_page(
        &self,
        book_id: &str,
        page_index: usize,
    ) -> Result<BookImagePage, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.query_row(
            "SELECT page_index, page_name, source_uri, chapter_name, file_size
             FROM book_image_pages
             WHERE book_id = ?1 AND page_index = ?2",
            params![book_id, page_index as i64],
            |row| {
                Ok(BookImagePage {
                    page_index: row.get::<_, i64>(0)? as usize,
                    page_name: row.get(1)?,
                    source_uri: row.get(2)?,
                    chapter_name: row.get(3)?,
                    file_size: row.get::<_, i64>(4)? as u64,
                })
            },
        )
        .map_err(|_| {
            DbError::NotFound(format!(
                "Página de imagem {page_index} não encontrada para a obra {book_id}."
            ))
        })
    }

    /// Atualiza apenas o `source_uri` e `file_size` de uma página restaurada em backup.
    pub fn update_restored_image_page(
        &self,
        book_id: &str,
        page_index: usize,
        source_uri: &str,
        file_size: u64,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "UPDATE book_image_pages
             SET source_uri = ?1, file_size = ?2
             WHERE book_id = ?3 AND page_index = ?4",
            params![source_uri, file_size as i64, book_id, page_index as i64],
        )?;
        Ok(())
    }
}
