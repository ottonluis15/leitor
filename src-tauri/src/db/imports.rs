use rusqlite::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{now_millis, Database, DbError};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRunRecord {
    pub id: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub source_label: String,
    pub added_count: usize,
    pub skipped_count: usize,
    pub error_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportItemRecord {
    pub id: String,
    pub run_id: String,
    pub file_name: String,
    pub source_uri: String,
    pub outcome: String,
    pub reason_code: Option<String>,
    pub detail_message: Option<String>,
    pub book_id: Option<String>,
    pub created_at: i64,
}

impl Database {
    pub fn create_import_run(&self, source_label: &str) -> Result<String, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        conn.execute(
            "INSERT INTO import_runs (id, started_at, source_label) VALUES (?1, ?2, ?3)",
            params![id, now, source_label],
        )?;
        Ok(id)
    }

    pub fn finish_import_run(
        &self,
        run_id: &str,
        added: usize,
        skipped: usize,
        errors: usize,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "UPDATE import_runs
             SET finished_at = ?1, added_count = ?2, skipped_count = ?3, error_count = ?4
             WHERE id = ?5",
            params![now_millis(), added as i64, skipped as i64, errors as i64, run_id],
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_import_item(
        &self,
        run_id: &str,
        file_name: &str,
        source_uri: &str,
        outcome: &str,
        reason_code: Option<&str>,
        detail_message: Option<&str>,
        book_id: Option<&str>,
    ) -> Result<ImportItemRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let id = Uuid::now_v7().to_string();
        let now = now_millis();
        conn.execute(
            "INSERT INTO import_items (
                id, run_id, file_name, source_uri, outcome,
                reason_code, detail_message, book_id, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                run_id,
                file_name,
                source_uri,
                outcome,
                reason_code,
                detail_message,
                book_id,
                now
            ],
        )?;
        Ok(ImportItemRecord {
            id,
            run_id: run_id.to_string(),
            file_name: file_name.to_string(),
            source_uri: source_uri.to_string(),
            outcome: outcome.to_string(),
            reason_code: reason_code.map(|s| s.to_string()),
            detail_message: detail_message.map(|s| s.to_string()),
            book_id: book_id.map(|s| s.to_string()),
            created_at: now,
        })
    }

    pub fn list_import_runs(&self, limit: usize) -> Result<Vec<ImportRunRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, started_at, finished_at, source_label, added_count, skipped_count, error_count
             FROM import_runs
             ORDER BY started_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok(ImportRunRecord {
                id: row.get(0)?,
                started_at: row.get(1)?,
                finished_at: row.get(2)?,
                source_label: row.get(3)?,
                added_count: row.get::<_, i64>(4)? as usize,
                skipped_count: row.get::<_, i64>(5)? as usize,
                error_count: row.get::<_, i64>(6)? as usize,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn get_import_run_items(&self, run_id: &str) -> Result<Vec<ImportItemRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, run_id, file_name, source_uri, outcome,
                    reason_code, detail_message, book_id, created_at
             FROM import_items
             WHERE run_id = ?1
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![run_id], |row| {
            Ok(ImportItemRecord {
                id: row.get(0)?,
                run_id: row.get(1)?,
                file_name: row.get(2)?,
                source_uri: row.get(3)?,
                outcome: row.get(4)?,
                reason_code: row.get(5)?,
                detail_message: row.get(6)?,
                book_id: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }
}
