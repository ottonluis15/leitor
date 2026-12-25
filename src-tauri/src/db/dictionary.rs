use rusqlite::{params, types::Value};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryHistoryItem {
    pub id: String,
    pub word: String,
    pub lemma: Option<String>,
    pub pair: String,
    pub book_id: Option<String>,
    pub book_title: Option<String>,
    pub definition_preview: Option<String>,
    pub looked_up_at: i64,
}

#[derive(Debug, Clone)]
pub struct AddDictionaryHistoryInput {
    pub word: String,
    pub lemma: Option<String>,
    pub pair: String,
    pub book_id: Option<String>,
    pub book_title: Option<String>,
    pub definition_preview: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryHistoryQuery {
    pub search: Option<String>,
    pub book_id: Option<String>,
    pub pair: Option<String>,
    pub limit: Option<usize>,
}

impl Database {
    pub fn add_dictionary_history(
        &self,
        input: &AddDictionaryHistoryInput,
    ) -> Result<DictionaryHistoryItem, DbError> {
        let word = input.word.trim();
        if word.is_empty() {
            return Err(DbError::InvalidInput("Palavra vazia.".to_string()));
        }
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;

        // Evita duplicar a mesma palavra/par em sequência imediata no mesmo livro.
        let _ = conn.execute(
            "DELETE FROM dictionary_history
             WHERE LOWER(word) = LOWER(?1)
               AND pair = ?2
               AND COALESCE(book_id, '') = COALESCE(?3, '')",
            params![word, input.pair, input.book_id],
        );

        conn.execute(
            "INSERT INTO dictionary_history (
                id, word, lemma, pair, book_id, book_title, definition_preview, looked_up_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                id,
                word,
                input.lemma,
                input.pair,
                input.book_id,
                input.book_title,
                input.definition_preview,
                now
            ],
        )?;

        Ok(DictionaryHistoryItem {
            id,
            word: word.to_string(),
            lemma: input.lemma.clone(),
            pair: input.pair.clone(),
            book_id: input.book_id.clone(),
            book_title: input.book_title.clone(),
            definition_preview: input.definition_preview.clone(),
            looked_up_at: now,
        })
    }

    pub fn list_dictionary_history(
        &self,
        query: &DictionaryHistoryQuery,
    ) -> Result<Vec<DictionaryHistoryItem>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut clauses: Vec<String> = Vec::new();
        let mut values: Vec<Value> = Vec::new();

        if let Some(book_id) = query.book_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            values.push(Value::Text(book_id.to_string()));
            clauses.push(format!("book_id = ?{}", values.len()));
        }

        if let Some(pair) = query.pair.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            values.push(Value::Text(pair.to_string()));
            clauses.push(format!("pair = ?{}", values.len()));
        }

        if let Some(search) = query.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let pattern = format!("%{}%", search.to_lowercase());
            values.push(Value::Text(pattern.clone()));
            let p1 = values.len();
            values.push(Value::Text(pattern.clone()));
            let p2 = values.len();
            values.push(Value::Text(pattern));
            let p3 = values.len();
            clauses.push(format!(
                "(LOWER(word) LIKE ?{p1} OR LOWER(COALESCE(lemma, '')) LIKE ?{p2} OR LOWER(COALESCE(definition_preview, '')) LIKE ?{p3})"
            ));
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };
        let limit = query.limit.unwrap_or(500).clamp(1, 2000) as i64;
        values.push(Value::Integer(limit));
        let limit_idx = values.len();

        let sql = format!(
            "SELECT id, word, lemma, pair, book_id, book_title, definition_preview, looked_up_at
             FROM dictionary_history
             {where_sql}
             ORDER BY looked_up_at DESC
             LIMIT ?{limit_idx}"
        );

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(values), |row| {
            Ok(DictionaryHistoryItem {
                id: row.get(0)?,
                word: row.get(1)?,
                lemma: row.get(2)?,
                pair: row.get(3)?,
                book_id: row.get(4)?,
                book_title: row.get(5)?,
                definition_preview: row.get(6)?,
                looked_up_at: row.get(7)?,
            })
        })?;

        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn delete_dictionary_history_item(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute("DELETE FROM dictionary_history WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn clear_dictionary_history(&self) -> Result<usize, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let removed = conn.execute("DELETE FROM dictionary_history", [])?;
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_search_filter_and_clear_dictionary_history() {
        let db = Database::open_in_memory().expect("db");
        db.add_dictionary_history(&AddDictionaryHistoryInput {
            word: "went".to_string(),
            lemma: Some("go".to_string()),
            pair: "en-pt".to_string(),
            book_id: Some("b1".to_string()),
            book_title: Some("Dune".to_string()),
            definition_preview: Some("ir, partir".to_string()),
        })
        .expect("add 1");

        db.add_dictionary_history(&AddDictionaryHistoryInput {
            word: "hicieron".to_string(),
            lemma: Some("hacer".to_string()),
            pair: "es-pt".to_string(),
            book_id: Some("b2".to_string()),
            book_title: Some("Ficciones".to_string()),
            definition_preview: Some("fazer".to_string()),
        })
        .expect("add 2");

        let all = db
            .list_dictionary_history(&DictionaryHistoryQuery::default())
            .expect("list all");
        assert_eq!(all.len(), 2);

        let by_book = db
            .list_dictionary_history(&DictionaryHistoryQuery {
                book_id: Some("b1".to_string()),
                ..Default::default()
            })
            .expect("filter book");
        assert_eq!(by_book.len(), 1);
        assert_eq!(by_book[0].word, "went");

        let by_lemma = db
            .list_dictionary_history(&DictionaryHistoryQuery {
                search: Some("hacer".to_string()),
                ..Default::default()
            })
            .expect("search lemma");
        assert_eq!(by_lemma.len(), 1);
        assert_eq!(by_lemma[0].word, "hicieron");

        db.delete_dictionary_history_item(&by_book[0].id)
            .expect("delete one");
        assert_eq!(
            db.list_dictionary_history(&DictionaryHistoryQuery::default())
                .expect("after del")
                .len(),
            1
        );

        let cleared = db.clear_dictionary_history().expect("clear");
        assert_eq!(cleared, 1);
        assert!(db
            .list_dictionary_history(&DictionaryHistoryQuery::default())
            .expect("empty")
            .is_empty());
    }
}
