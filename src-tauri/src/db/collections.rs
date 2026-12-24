use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionWithCount {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub color_token: Option<String>,
    pub sort_order: i32,
    pub book_count: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

impl Database {
    pub fn list_collections(&self) -> Result<Vec<CollectionWithCount>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT c.id, c.name, c.description, c.color_token, c.sort_order,
                    (SELECT COUNT(*) FROM collection_books cb
                     JOIN books b ON b.id = cb.book_id
                     WHERE cb.collection_id = c.id AND b.deleted_at IS NULL),
                    c.created_at, c.updated_at
             FROM collections c
             ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok(CollectionWithCount {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                color_token: row.get(3)?,
                sort_order: row.get(4)?,
                book_count: row.get::<_, i64>(5)? as usize,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn create_collection(
        &self,
        name: &str,
        description: Option<&str>,
    ) -> Result<CollectionWithCount, DbError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::InvalidInput(
                "O nome da coleção não pode ficar vazio.".to_string(),
            ));
        }

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let target_lower = trimmed.to_lowercase();
        let mut stmt = conn.prepare("SELECT name FROM collections")?;
        let exists_dup = stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .filter_map(Result::ok)
            .any(|existing| existing.trim().to_lowercase() == target_lower);
        drop(stmt);
        if exists_dup {
            return Err(DbError::InvalidInput(format!(
                "Já existe uma coleção chamada \"{trimmed}\"."
            )));
        }

        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        conn.execute(
            "INSERT INTO collections (id, name, description, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)",
            params![id, trimmed, description, now],
        )?;

        Ok(CollectionWithCount {
            id,
            name: trimmed.to_string(),
            description: description.map(|s| s.to_string()),
            color_token: None,
            sort_order: 0,
            book_count: 0,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn rename_collection(
        &self,
        collection_id: &str,
        name: &str,
        description: Option<&str>,
    ) -> Result<(), DbError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::InvalidInput(
                "O nome da coleção não pode ficar vazio.".to_string(),
            ));
        }
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let target_lower = trimmed.to_lowercase();
        let mut stmt = conn.prepare("SELECT name FROM collections WHERE id != ?1")?;
        let exists_dup = stmt
            .query_map(params![collection_id], |row| row.get::<_, String>(0))?
            .filter_map(Result::ok)
            .any(|existing| existing.trim().to_lowercase() == target_lower);
        drop(stmt);
        if exists_dup {
            return Err(DbError::InvalidInput(format!(
                "Já existe uma coleção chamada \"{trimmed}\"."
            )));
        }

        let updated = conn.execute(
            "UPDATE collections SET name = ?1, description = ?2, updated_at = ?3 WHERE id = ?4",
            params![trimmed, description, now_millis(), collection_id],
        )?;
        if updated == 0 {
            return Err(DbError::NotFound(format!("Coleção {collection_id}")));
        }
        Ok(())
    }

    pub fn delete_collection(&self, collection_id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let deleted = conn.execute(
            "DELETE FROM collections WHERE id = ?1",
            params![collection_id],
        )?;
        if deleted == 0 {
            return Err(DbError::NotFound(format!("Coleção {collection_id}")));
        }
        Ok(())
    }

    pub fn add_book_to_collection(
        &self,
        collection_id: &str,
        book_id: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM collections WHERE id = ?1",
                params![collection_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(DbError::NotFound(format!("Coleção {collection_id}")));
        }

        conn.execute(
            "INSERT OR IGNORE INTO collection_books (collection_id, book_id, added_at)
             VALUES (?1, ?2, ?3)",
            params![collection_id, book_id, now_millis()],
        )?;
        Ok(())
    }

    pub fn remove_book_from_collection(
        &self,
        collection_id: &str,
        book_id: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "DELETE FROM collection_books WHERE collection_id = ?1 AND book_id = ?2",
            params![collection_id, book_id],
        )?;
        Ok(())
    }

    pub fn get_book_collections(&self, book_id: &str) -> Result<Vec<String>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt =
            conn.prepare("SELECT collection_id FROM collection_books WHERE book_id = ?1")?;
        let rows = stmt.query_map(params![book_id], |row| row.get(0))?;
        rows.collect::<Result<Vec<String>, _>>()
            .map_err(DbError::from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::books::LibraryQuery;
    use crate::db::tests::sample_book;

    #[test]
    fn creates_links_filters_and_deletes_collections() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/c.epub", "hc1", "O Hobbit"))
            .expect("book");

        let col = db
            .create_collection("Fantasia", Some("Livros de fantasia"))
            .expect("create");
        db.add_book_to_collection(&col.id, &book.id).expect("link");

        let list = db.list_collections().expect("list");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].book_count, 1);

        let filtered = db
            .list_books(&LibraryQuery {
                collection_id: Some(col.id.clone()),
                ..Default::default()
            })
            .expect("filter by collection");
        assert_eq!(filtered.total, 1);
        assert_eq!(filtered.items[0].id, book.id);

        assert_eq!(db.get_book_collections(&book.id).expect("ids"), vec![col.id.clone()]);

        db.rename_collection(&col.id, "Alta Fantasia", None)
            .expect("rename");
        assert_eq!(db.list_collections().expect("list")[0].name, "Alta Fantasia");

        db.delete_collection(&col.id).expect("delete");
        assert!(db.list_collections().expect("list").is_empty());
        // Obra permanece intacta na biblioteca
        assert_eq!(db.list_books(&LibraryQuery::default()).expect("books").total, 1);
    }

    #[test]
    fn rejects_duplicate_collection_names_case_insensitive_and_supports_multiple_collections() {
        let db = Database::open_in_memory().expect("db");
        let (book, _) = db
            .register_or_get_book(&sample_book("/m.epub", "hm1", "Duna"))
            .expect("book");

        let c1 = db.create_collection("Ficção", None).expect("c1");
        let c2 = db.create_collection("Favoritos 2026", None).expect("c2");

        let dup = db.create_collection("ficção", None);
        assert!(matches!(dup, Err(DbError::InvalidInput(msg)) if msg.contains("Já existe")));

        let dup_rename = db.rename_collection(&c2.id, "FICÇÃO", None);
        assert!(matches!(dup_rename, Err(DbError::InvalidInput(msg)) if msg.contains("Já existe")));

        db.add_book_to_collection(&c1.id, &book.id).expect("link c1");
        db.add_book_to_collection(&c2.id, &book.id).expect("link c2");
        let ids = db.get_book_collections(&book.id).expect("ids");
        assert_eq!(ids.len(), 2);
        assert!(ids.contains(&c1.id));
        assert!(ids.contains(&c2.id));
    }
}
