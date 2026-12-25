pub mod catalog;
pub mod lemmatizer;
pub mod stardict;

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use thiserror::Error;

use crate::db::dictionary::AddDictionaryHistoryInput;
use crate::db::Database;
use catalog::{find_catalog_entry, inverse_pair, WIKDICT_CATALOG};
use lemmatizer::{candidate_lemmas, fold_diacritics, normalize_word};
use stardict::{build_sqlite_from_stardict_zip, DictionarySense};

const MAX_DOWNLOAD_ZIP_BYTES: u64 = 25 * 1024 * 1024;

#[derive(Debug, Error)]
pub enum DictionaryError {
    #[error("Par de idiomas inválido: {0}")]
    InvalidPair(String),
    #[error("Formato de dicionário inválido: {0}")]
    InvalidFormat(String),
    #[error("Erro de rede ao baixar dicionário: {0}")]
    Network(String),
    #[error("Erro de E/S no dicionário: {0}")]
    Io(#[from] std::io::Error),
    #[error("Erro ao extrair pacote ZIP: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("Erro no SQLite do dicionário: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("Erro de JSON no dicionário: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryPairInfo {
    pub id: String,
    pub source_lang: String,
    pub target_lang: String,
    pub label: String,
    pub source_name: String,
    pub license: String,
    pub license_url: String,
    pub download_url: String,
    pub estimated_entries: u64,
    pub estimated_size_bytes: u64,
    pub installed: bool,
    pub installed_entries: u64,
    pub installed_size_bytes: u64,
    pub coverage_note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryEntry {
    pub headword: String,
    pub ipa: Option<String>,
    pub pos: Option<String>,
    pub senses: Vec<DictionarySense>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryLookupResult {
    pub query: String,
    pub pair: String,
    pub matched_lemma: Option<String>,
    pub via_reverse: bool,
    pub reverse_pair: Option<String>,
    pub source_name: String,
    pub license: String,
    pub entries: Vec<DictionaryEntry>,
    pub pair_installed: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryLookupInput {
    pub word: String,
    pub pair: String,
    pub book_id: Option<String>,
    pub book_title: Option<String>,
    #[serde(default = "default_record_history")]
    pub record_history: bool,
}

fn default_record_history() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryProgressEvent {
    pub pair: String,
    pub stage: String,
    pub percent: u32,
    pub message: String,
}

pub fn dictionaries_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("dictionaries")
}

pub fn pair_db_path(data_dir: &Path, pair: &str) -> PathBuf {
    dictionaries_dir(data_dir).join(format!("{pair}.sqlite3"))
}

fn read_installed_entry_count(db_path: &Path) -> u64 {
    let Ok(conn) = Connection::open(db_path) else {
        return 0;
    };
    conn.query_row(
        "SELECT value FROM meta WHERE key = 'entry_count'",
        [],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .and_then(|s| s.parse::<u64>().ok())
    .unwrap_or(0)
}

pub fn list_dictionaries(data_dir: &Path) -> Vec<DictionaryPairInfo> {
    WIKDICT_CATALOG
        .iter()
        .map(|item| {
            let db_path = pair_db_path(data_dir, item.id);
            let installed = db_path.is_file();
            let installed_size_bytes = if installed {
                fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0)
            } else {
                0
            };
            let installed_entries = if installed {
                read_installed_entry_count(&db_path)
            } else {
                0
            };
            DictionaryPairInfo {
                id: item.id.to_string(),
                source_lang: item.source_lang.to_string(),
                target_lang: item.target_lang.to_string(),
                label: item.label.to_string(),
                source_name: item.source_name.to_string(),
                license: item.license.to_string(),
                license_url: item.license_url.to_string(),
                download_url: item.download_url.to_string(),
                estimated_entries: item.estimated_entries,
                estimated_size_bytes: item.estimated_size_bytes,
                installed,
                installed_entries,
                installed_size_bytes,
                coverage_note: item.coverage_note.map(ToString::to_string),
            }
        })
        .collect()
}

fn emit_progress(app: Option<&AppHandle>, pair: &str, stage: &str, percent: u32, message: &str) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "dictionary://progress",
            DictionaryProgressEvent {
                pair: pair.to_string(),
                stage: stage.to_string(),
                percent,
                message: message.to_string(),
            },
        );
    }
}

pub fn download_and_install_dictionary(
    app: Option<&AppHandle>,
    data_dir: &Path,
    pair: &str,
) -> Result<DictionaryPairInfo, DictionaryError> {
    let entry = find_catalog_entry(pair)
        .ok_or_else(|| DictionaryError::InvalidPair(pair.to_string()))?;

    emit_progress(
        app,
        pair,
        "downloading",
        10,
        &format!("Baixando {} (WikDict)...", entry.label),
    );

    let agent = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(60))
        .build();
    let response = agent
        .get(entry.download_url)
        .set("User-Agent", concat!("LeitorOfflineApp/", env!("CARGO_PKG_VERSION")))
        .call()
        .map_err(|e| DictionaryError::Network(e.to_string()))?;

    let mut reader = response.into_reader().take(MAX_DOWNLOAD_ZIP_BYTES + 1);
    let mut zip_bytes = Vec::new();
    reader.read_to_end(&mut zip_bytes)?;
    if (zip_bytes.len() as u64) > MAX_DOWNLOAD_ZIP_BYTES {
        return Err(DictionaryError::InvalidFormat(
            "Pacote baixado excede o limite de segurança (25 MB).".to_string(),
        ));
    }

    emit_progress(
        app,
        pair,
        "indexing",
        65,
        &format!("Indexando {} para busca offline...", entry.label),
    );

    let dest = pair_db_path(data_dir, pair);
    let count = build_sqlite_from_stardict_zip(
        zip_bytes,
        &dest,
        entry.id,
        entry.source_name,
        entry.license,
    )?;

    emit_progress(
        app,
        pair,
        "done",
        100,
        &format!("{} instalado ({} verbetes).", entry.label, count),
    );

    list_dictionaries(data_dir)
        .into_iter()
        .find(|d| d.id == pair)
        .ok_or_else(|| DictionaryError::InvalidPair(pair.to_string()))
}

pub fn remove_dictionary(data_dir: &Path, pair: &str) -> Result<(), DictionaryError> {
    if find_catalog_entry(pair).is_none() {
        return Err(DictionaryError::InvalidPair(pair.to_string()));
    }
    let path = pair_db_path(data_dir, pair);
    if path.exists() {
        fs::remove_file(path)?;
    }
    Ok(())
}

fn query_direct_entries(conn: &Connection, word_norm: &str) -> Vec<DictionaryEntry> {
    let mut stmt = match conn.prepare(
        "SELECT headword, ipa, pos, senses_json
         FROM entries
         WHERE headword_norm = ?1
         LIMIT 8",
    ) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };

    let mut out = Vec::new();
    if let Ok(rows) = stmt.query_map(params![word_norm], |row| {
        let senses_json: String = row.get(3)?;
        let senses: Vec<DictionarySense> = serde_json::from_str(&senses_json).unwrap_or_default();
        Ok(DictionaryEntry {
            headword: row.get(0)?,
            ipa: row.get(1)?,
            pos: row.get(2)?,
            senses,
        })
    }) {
        for r in rows.flatten() {
            out.push(r);
        }
    }

    if !out.is_empty() {
        return out;
    }

    let fold = fold_diacritics(word_norm);
    let mut stmt_fold = match conn.prepare(
        "SELECT headword, ipa, pos, senses_json
         FROM entries
         WHERE headword_fold = ?1
         LIMIT 8",
    ) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    if let Ok(rows) = stmt_fold.query_map(params![fold], |row| {
        let senses_json: String = row.get(3)?;
        let senses: Vec<DictionarySense> = serde_json::from_str(&senses_json).unwrap_or_default();
        Ok(DictionaryEntry {
            headword: row.get(0)?,
            ipa: row.get(1)?,
            pos: row.get(2)?,
            senses,
        })
    }) {
        for r in rows.flatten() {
            out.push(r);
        }
    }

    out
}

fn query_reverse_entries(conn: &Connection, word_norm: &str) -> Vec<DictionaryEntry> {
    let fold = fold_diacritics(word_norm);
    let mut stmt = match conn.prepare(
        "SELECT source_headword, source_pos, gloss
         FROM reverse_index
         WHERE target_norm = ?1 OR target_fold = ?2
         LIMIT 12",
    ) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };

    let mut translations = Vec::new();
    let mut sample_pos = None;
    let mut sample_gloss = None;
    if let Ok(rows) = stmt.query_map(params![word_norm, fold], |row| {
        let hw: String = row.get(0)?;
        let pos: Option<String> = row.get(1)?;
        let gloss: Option<String> = row.get(2)?;
        Ok((hw, pos, gloss))
    }) {
        for (hw, pos, gloss) in rows.flatten() {
            if !translations.contains(&hw) {
                translations.push(hw);
            }
            if sample_pos.is_none() {
                sample_pos = pos;
            }
            if sample_gloss.is_none() {
                sample_gloss = gloss;
            }
        }
    }

    if translations.is_empty() {
        return Vec::new();
    }

    vec![DictionaryEntry {
        headword: word_norm.to_string(),
        ipa: None,
        pos: sample_pos,
        senses: vec![DictionarySense {
            gloss: sample_gloss,
            translations,
            examples: Vec::new(),
        }],
    }]
}

fn summarize_preview(entries: &[DictionaryEntry]) -> Option<String> {
    let first = entries.first()?;
    let sense = first.senses.first()?;
    if !sense.translations.is_empty() {
        return Some(sense.translations.iter().take(4).cloned().collect::<Vec<_>>().join(", "));
    }
    sense.gloss.clone()
}

pub fn lookup_word(
    data_dir: &Path,
    db: &Database,
    input: &DictionaryLookupInput,
) -> Result<DictionaryLookupResult, DictionaryError> {
    let meta = find_catalog_entry(&input.pair)
        .ok_or_else(|| DictionaryError::InvalidPair(input.pair.clone()))?;
    let clean_query = normalize_word(&input.word);
    let primary_path = pair_db_path(data_dir, &input.pair);
    let pair_installed = primary_path.is_file();
    let candidates = candidate_lemmas(&clean_query, meta.source_lang);

    let mut matched_lemma: Option<String> = None;
    let mut entries: Vec<DictionaryEntry> = Vec::new();
    let mut via_reverse = false;
    let mut reverse_pair_used: Option<String> = None;

    // 1. Busca direta + candidatos lematizados no par selecionado
    if pair_installed {
        if let Ok(conn) = Connection::open(&primary_path) {
            for cand in &candidates {
                let hits = query_direct_entries(&conn, cand);
                if !hits.is_empty() {
                    if cand != &clean_query {
                        matched_lemma = Some(cand.clone());
                    }
                    entries = hits;
                    break;
                }
            }
        }
    }

    // 2. Fallback automático no índice reverso do par inverso (se instalado)
    if entries.is_empty() {
        if let Some(inv_id) = inverse_pair(&input.pair) {
            let inv_path = pair_db_path(data_dir, inv_id);
            if inv_path.is_file() {
                if let Ok(conn) = Connection::open(&inv_path) {
                    for cand in &candidates {
                        let hits = query_reverse_entries(&conn, cand);
                        if !hits.is_empty() {
                            if cand != &clean_query {
                                matched_lemma = Some(cand.clone());
                            }
                            entries = hits;
                            via_reverse = true;
                            reverse_pair_used = Some(inv_id.to_string());
                            break;
                        }
                    }
                }
            }
        }
    }

    if input.record_history && !entries.is_empty() && !clean_query.is_empty() {
        let preview = summarize_preview(&entries);
        let _ = db.add_dictionary_history(&AddDictionaryHistoryInput {
            word: input.word.trim().to_string(),
            lemma: matched_lemma.clone(),
            pair: input.pair.clone(),
            book_id: input.book_id.clone(),
            book_title: input.book_title.clone(),
            definition_preview: preview,
        });
    }

    Ok(DictionaryLookupResult {
        query: input.word.trim().to_string(),
        pair: input.pair.clone(),
        matched_lemma,
        via_reverse,
        reverse_pair: reverse_pair_used,
        source_name: meta.source_name.to_string(),
        license: meta.license.to_string(),
        entries,
        pair_installed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn make_test_stardict_zip(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut dict_buf = Vec::new();
        let mut idx_buf = Vec::new();
        for (word, html) in entries {
            let off = dict_buf.len() as u32;
            dict_buf.extend_from_slice(html.as_bytes());
            let size = html.len() as u32;
            idx_buf.extend_from_slice(word.as_bytes());
            idx_buf.push(0);
            idx_buf.extend_from_slice(&off.to_be_bytes());
            idx_buf.extend_from_slice(&size.to_be_bytes());
        }

        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            zw.start_file("wikdict-en-pt/stardict.idx", opts).expect("idx");
            zw.write_all(&idx_buf).expect("write idx");
            zw.start_file("wikdict-en-pt/stardict.dict", opts).expect("dict");
            zw.write_all(&dict_buf).expect("write dict");
            zw.finish().expect("finish");
        }
        cursor.into_inner()
    }

    #[test]
    fn indexes_stardict_and_resolves_exact_inflected_and_reverse_lookups() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = Database::open_in_memory().expect("db");

        let zip = make_test_stardict_zip(&[
            (
                "go",
                r#"<div>/<font color="gray">ɡoʊ</font>/<br><div><font class="grammar" color="green">verb</font></div><ol><li>to move<div>ir</div><div>partir</div></li></ol></div>"#,
            ),
            (
                "book",
                r#"<div>/<font color="gray">bʊk</font>/<br><div><font class="grammar" color="green">noun</font></div><ol><li>a written work<div>livro</div></li></ol></div>"#,
            ),
        ]);

        let dest = pair_db_path(dir.path(), "en-pt");
        let count = build_sqlite_from_stardict_zip(
            zip,
            &dest,
            "en-pt",
            "WikDict test",
            "CC BY-SA 4.0",
        )
        .expect("build sqlite");
        assert_eq!(count, 2);

        // 1. Consulta exata
        let exact = lookup_word(
            dir.path(),
            &db,
            &DictionaryLookupInput {
                word: "book".to_string(),
                pair: "en-pt".to_string(),
                book_id: Some("b1".to_string()),
                book_title: Some("Test".to_string()),
                record_history: true,
            },
        )
        .expect("exact lookup");
        assert!(exact.pair_installed);
        assert!(!exact.via_reverse);
        assert_eq!(exact.entries[0].ipa.as_deref(), Some("/bʊk/"));
        assert_eq!(exact.entries[0].pos.as_deref(), Some("noun"));
        assert!(exact.entries[0].senses[0].translations.contains(&"livro".to_string()));

        // 2. Forma flexionada ("went" -> "go")
        let inflected = lookup_word(
            dir.path(),
            &db,
            &DictionaryLookupInput {
                word: "went".to_string(),
                pair: "en-pt".to_string(),
                book_id: Some("b1".to_string()),
                book_title: Some("Test".to_string()),
                record_history: true,
            },
        )
        .expect("inflected lookup");
        assert_eq!(inflected.matched_lemma.as_deref(), Some("go"));
        assert!(inflected.entries[0].senses[0].translations.contains(&"ir".to_string()));

        // 3. Fallback reverso (PT -> EN usando en-pt instalado)
        let rev = lookup_word(
            dir.path(),
            &db,
            &DictionaryLookupInput {
                word: "livros".to_string(),
                pair: "pt-en".to_string(),
                book_id: None,
                book_title: None,
                record_history: false,
            },
        )
        .expect("reverse lookup");
        assert!(rev.via_reverse);
        assert_eq!(rev.reverse_pair.as_deref(), Some("en-pt"));
        assert_eq!(rev.matched_lemma.as_deref(), Some("livro"));
        assert!(rev.entries[0].senses[0].translations.contains(&"book".to_string()));

        // 4. Histórico registrado apenas para as 2 consultas com record_history = true
        let hist = db
            .list_dictionary_history(&Default::default())
            .expect("list history");
        assert_eq!(hist.len(), 2);
    }
}
