use std::fs;
use std::io::{Cursor, Read};
use std::path::Path;

use flate2::read::GzDecoder;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use zip::ZipArchive;

use super::lemmatizer::{fold_diacritics, normalize_word};
use super::DictionaryError;

const MAX_DICT_RAW_BYTES: u64 = 160 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionarySense {
    pub gloss: Option<String>,
    pub translations: Vec<String>,
    pub examples: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedEntry {
    pub ipa: Option<String>,
    pub pos: Option<String>,
    pub senses: Vec<DictionarySense>,
}

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

fn strip_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    decode_html_entities(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_between<'a>(haystack: &'a str, start_marker: &str, end_marker: &str) -> Option<&'a str> {
    let start = haystack.find(start_marker)? + start_marker.len();
    let rest = &haystack[start..];
    let end = rest.find(end_marker)?;
    Some(&rest[..end])
}

/// Extrai IPA, classe gramatical, sentidos, traduções e exemplos do HTML gerado pelo WikDict.
pub fn parse_wikdict_html(html: &str) -> ParsedEntry {
    // 1. Fonética IPA (dentro de <font color="gray">...</font>)
    let mut ipas: Vec<String> = Vec::new();
    let mut cursor = html;
    while let Some(pos) = cursor.find("<font color=\"gray\">") {
        let after = &cursor[pos + "<font color=\"gray\">".len()..];
        if let Some(end) = after.find("</font>") {
            let clean = strip_tags(&after[..end]);
            if !clean.is_empty() && ipas.len() < 3 {
                ipas.push(format!("/{}/", clean.trim_matches('/')));
            }
            cursor = &after[end + "</font>".len()..];
        } else {
            break;
        }
    }
    let ipa = if ipas.is_empty() {
        None
    } else {
        Some(ipas.join(", "))
    };

    // 2. Classe gramatical (<font class="grammar" color="green">verb</font>)
    let pos = extract_between(html, "class=\"grammar\" color=\"green\">", "</font>")
        .or_else(|| extract_between(html, "class=\"grammar\">", "</font>"))
        .map(strip_tags)
        .filter(|s| !s.is_empty());

    // 3. Sentidos em cada <li>...</li>
    let mut senses: Vec<DictionarySense> = Vec::new();
    let mut li_cursor = html;
    while let Some(li_start) = li_cursor.find("<li>") {
        let after_li = &li_cursor[li_start + 4..];
        // Pega até o próximo <li> ou </li> que feche o item folha
        let end_rel = after_li.find("</li>").unwrap_or(after_li.len());
        let chunk = &after_li[..end_rel];
        li_cursor = if end_rel < after_li.len() {
            &after_li[end_rel + 5..]
        } else {
            ""
        };

        // Ignora wrapper pai que apenas contém uma sublista <ol>
        if chunk.contains("<ol>") {
            let head_part = chunk.split("<ol>").next().unwrap_or("");
            let gloss = strip_tags(head_part);
            if !gloss.is_empty() && senses.len() < 12 {
                // Coleta traduções de <div>...</div> dentro do chunk antes do fim
                let mut translations = Vec::new();
                let mut div_c = chunk;
                while let Some(ds) = div_c.find("<div>") {
                    let rest = &div_c[ds + 5..];
                    if let Some(de) = rest.find("</div>") {
                        let t = strip_tags(&rest[..de]);
                        if !t.is_empty() && !translations.contains(&t) {
                            translations.push(t);
                        }
                        div_c = &rest[de + 6..];
                    } else {
                        break;
                    }
                }
                if !translations.is_empty() {
                    senses.push(DictionarySense {
                        gloss: Some(gloss),
                        translations,
                        examples: Vec::new(),
                    });
                }
            }
            continue;
        }

        let mut translations: Vec<String> = Vec::new();
        let mut examples: Vec<String> = Vec::new();
        let mut div_c = chunk;
        while let Some(ds) = div_c.find("<div>") {
            let rest = &div_c[ds + 5..];
            if let Some(de) = rest.find("</div>") {
                let inner = &rest[..de];
                let t = strip_tags(inner);
                if !t.is_empty() {
                    if inner.contains("example") || inner.contains("<i>") {
                        examples.push(t);
                    } else if !translations.contains(&t) {
                        translations.push(t);
                    }
                }
                div_c = &rest[de + 6..];
            } else {
                break;
            }
        }

        let gloss_raw = chunk.split("<div>").next().unwrap_or("");
        let gloss = strip_tags(gloss_raw);
        let gloss_opt = if gloss.is_empty() { None } else { Some(gloss) };

        if !translations.is_empty() || gloss_opt.is_some() {
            senses.push(DictionarySense {
                gloss: gloss_opt,
                translations,
                examples,
            });
            if senses.len() >= 12 {
                break;
            }
        }
    }

    // Fallback se não houver <li> (ex.: verbete curto em texto simples)
    if senses.is_empty() {
        let plain = strip_tags(html);
        if !plain.is_empty() {
            senses.push(DictionarySense {
                gloss: None,
                translations: vec![plain],
                examples: Vec::new(),
            });
        }
    }

    ParsedEntry { ipa, pos, senses }
}

fn read_zip_entry_bytes(
    archive: &mut ZipArchive<Cursor<Vec<u8>>>,
    name: &str,
) -> Result<Vec<u8>, DictionaryError> {
    let entry = archive.by_name(name)?;
    let mut limited = entry.take(MAX_DICT_RAW_BYTES);
    let mut buf = Vec::new();
    limited.read_to_end(&mut buf)?;
    Ok(buf)
}

/// Converte um ZIP StarDict do WikDict em um banco SQLite local indexado atomicamente.
pub fn build_sqlite_from_stardict_zip(
    zip_bytes: Vec<u8>,
    dest_db: &Path,
    pair_id: &str,
    source_name: &str,
    license: &str,
) -> Result<u64, DictionaryError> {
    let mut archive = ZipArchive::new(Cursor::new(zip_bytes))?;

    let mut idx_name = None;
    let mut dict_name = None;
    let mut dict_dz_name = None;

    for i in 0..archive.len() {
        let entry = archive.by_index(i)?;
        let n = entry.name()?.into_owned();
        if n.ends_with(".idx") {
            idx_name = Some(n);
        } else if n.ends_with(".dict.dz") {
            dict_dz_name = Some(n);
        } else if n.ends_with(".dict") {
            dict_name = Some(n);
        }
    }

    let idx_name = idx_name
        .ok_or_else(|| DictionaryError::InvalidFormat("Arquivo .idx ausente no pacote.".into()))?;
    let idx_bytes = read_zip_entry_bytes(&mut archive, &idx_name)?;

    let dict_bytes = if let Some(name) = dict_name {
        read_zip_entry_bytes(&mut archive, &name)?
    } else if let Some(dz_name) = dict_dz_name {
        let compressed = read_zip_entry_bytes(&mut archive, &dz_name)?;
        let decoder = GzDecoder::new(Cursor::new(compressed));
        let mut raw = Vec::new();
        decoder.take(MAX_DICT_RAW_BYTES).read_to_end(&mut raw)?;
        raw
    } else {
        return Err(DictionaryError::InvalidFormat(
            "Arquivo .dict/.dict.dz ausente no pacote.".into(),
        ));
    };

    if let Some(parent) = dest_db.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp_path = dest_db.with_extension("sqlite3.tmp");
    let _ = fs::remove_file(&tmp_path);

    let mut conn = Connection::open(&tmp_path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = OFF;
         PRAGMA synchronous = OFF;
         CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE entries (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           headword_norm TEXT NOT NULL,
           headword_fold TEXT NOT NULL,
           headword TEXT NOT NULL,
           ipa TEXT,
           pos TEXT,
           senses_json TEXT NOT NULL
         );
         CREATE TABLE reverse_index (
           target_norm TEXT NOT NULL,
           target_fold TEXT NOT NULL,
           source_headword TEXT NOT NULL,
           source_pos TEXT,
           gloss TEXT
         );",
    )?;

    let mut count: u64 = 0;
    {
        let tx = conn.transaction()?;
        {
            let mut insert_entry = tx.prepare(
                "INSERT INTO entries (headword_norm, headword_fold, headword, ipa, pos, senses_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            let mut insert_rev = tx.prepare(
                "INSERT INTO reverse_index (target_norm, target_fold, source_headword, source_pos, gloss)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;

            let mut pos = 0usize;
            while pos < idx_bytes.len() {
                let Some(rel_nul) = idx_bytes[pos..].iter().position(|&b| b == 0) else {
                    break;
                };
                let word_bytes = &idx_bytes[pos..pos + rel_nul];
                let meta_start = pos + rel_nul + 1;
                if meta_start + 8 > idx_bytes.len() {
                    break;
                }
                let offset = u32::from_be_bytes([
                    idx_bytes[meta_start],
                    idx_bytes[meta_start + 1],
                    idx_bytes[meta_start + 2],
                    idx_bytes[meta_start + 3],
                ]) as usize;
                let size = u32::from_be_bytes([
                    idx_bytes[meta_start + 4],
                    idx_bytes[meta_start + 5],
                    idx_bytes[meta_start + 6],
                    idx_bytes[meta_start + 7],
                ]) as usize;
                pos = meta_start + 8;

                let headword = String::from_utf8_lossy(word_bytes).trim().to_string();
                if headword.is_empty() || offset + size > dict_bytes.len() {
                    continue;
                }

                let raw_html = String::from_utf8_lossy(&dict_bytes[offset..offset + size]);
                let parsed = parse_wikdict_html(&raw_html);
                let hw_norm = normalize_word(&headword);
                let hw_fold = fold_diacritics(&hw_norm);
                let senses_json = serde_json::to_string(&parsed.senses)?;

                insert_entry.execute(params![
                    hw_norm,
                    hw_fold,
                    headword,
                    parsed.ipa,
                    parsed.pos,
                    senses_json
                ])?;

                for sense in &parsed.senses {
                    for trans in &sense.translations {
                        let t_clean = normalize_word(trans);
                        if !t_clean.is_empty() && t_clean.len() <= 64 {
                            let t_fold = fold_diacritics(&t_clean);
                            insert_rev.execute(params![
                                t_clean,
                                t_fold,
                                headword,
                                parsed.pos,
                                sense.gloss
                            ])?;
                        }
                    }
                }
                count += 1;
            }
        }

        tx.execute(
            "INSERT INTO meta (key, value) VALUES ('pair', ?1), ('source', ?2), ('license', ?3), ('entry_count', ?4)",
            params![pair_id, source_name, license, count.to_string()],
        )?;
        tx.commit()?;
    }

    conn.execute_batch(
        "CREATE INDEX idx_entries_norm ON entries (headword_norm);
         CREATE INDEX idx_entries_fold ON entries (headword_fold);
         CREATE INDEX idx_rev_norm ON reverse_index (target_norm);
         CREATE INDEX idx_rev_fold ON reverse_index (target_fold);",
    )?;
    drop(conn);

    if dest_db.exists() {
        let _ = fs::remove_file(dest_db);
    }
    fs::rename(&tmp_path, dest_db)?;
    Ok(count)
}
