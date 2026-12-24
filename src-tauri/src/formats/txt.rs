use std::fs::File;
use std::io::Read;
use std::path::Path;

use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use serde::{Deserialize, Serialize};
use thiserror::Error;

const MAX_TXT_BYTES: u64 = 50 * 1024 * 1024;
const TARGET_CHUNK_CHARS: usize = 18_000;

#[derive(Debug, Error)]
pub enum TxtError {
    #[error("Erro de E/S ao ler arquivo TXT: {0}")]
    Io(#[from] std::io::Error),
    #[error("Arquivo TXT excede o limite de 50 MB.")]
    TooLarge,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxtChapter {
    pub title: String,
    pub paragraphs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxtDocument {
    pub encoding: String,
    pub chapters: Vec<TxtChapter>,
}

fn is_chapter_heading(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 80 {
        return false;
    }
    let lower = trimmed.to_lowercase();
    let prefixes = [
        "capítulo ",
        "capitulo ",
        "chapter ",
        "parte ",
        "part ",
        "prólogo",
        "prologo",
        "epílogo",
        "epilogo",
        "livro ",
        "book ",
    ];
    prefixes.iter().any(|p| lower.starts_with(p))
        || lower == "prólogo"
        || lower == "prologo"
        || lower == "epílogo"
        || lower == "epilogo"
}

fn split_into_chapters(text: &str) -> Vec<TxtChapter> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut chapters: Vec<TxtChapter> = Vec::new();
    let mut current_title: Option<String> = None;
    let mut current_paragraphs: Vec<String> = Vec::new();
    let mut current_chars = 0usize;
    let mut para_buf: Vec<&str> = Vec::new();

    let flush_paragraph = |buf: &mut Vec<&str>, paras: &mut Vec<String>, chars: &mut usize| {
        if buf.is_empty() {
            return;
        }
        let p = buf
            .iter()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        buf.clear();
        if !p.is_empty() {
            *chars += p.chars().count();
            paras.push(p);
        }
    };

    let flush_chapter = |title: &mut Option<String>,
                         paras: &mut Vec<String>,
                         chars: &mut usize,
                         out: &mut Vec<TxtChapter>| {
        if paras.is_empty() {
            *title = None;
            *chars = 0;
            return;
        }
        let label = title
            .take()
            .unwrap_or_else(|| format!("Parte {}", out.len() + 1));
        out.push(TxtChapter {
            title: label,
            paragraphs: std::mem::take(paras),
        });
        *chars = 0;
    };

    for raw_line in normalized.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            flush_paragraph(&mut para_buf, &mut current_paragraphs, &mut current_chars);
            if current_title.is_none() && current_chars >= TARGET_CHUNK_CHARS {
                flush_chapter(
                    &mut current_title,
                    &mut current_paragraphs,
                    &mut current_chars,
                    &mut chapters,
                );
            }
            continue;
        }

        if is_chapter_heading(trimmed) {
            flush_paragraph(&mut para_buf, &mut current_paragraphs, &mut current_chars);
            flush_chapter(
                &mut current_title,
                &mut current_paragraphs,
                &mut current_chars,
                &mut chapters,
            );
            current_title = Some(trimmed.to_string());
            continue;
        }

        para_buf.push(trimmed);
    }

    flush_paragraph(&mut para_buf, &mut current_paragraphs, &mut current_chars);
    flush_chapter(
        &mut current_title,
        &mut current_paragraphs,
        &mut current_chars,
        &mut chapters,
    );

    if chapters.is_empty() {
        chapters.push(TxtChapter {
            title: "Texto".to_string(),
            paragraphs: vec![String::new()],
        });
    }

    chapters
}

/// Lê e decodifica um arquivo `.txt` detectando automaticamente UTF-8 / Windows-1252 / etc.,
/// dividindo em capítulos/blocos semânticos para o motor refluível (`foliate-js`).
pub fn read_txt_document(path: &Path) -> Result<TxtDocument, TxtError> {
    let file = File::open(path)?;
    read_txt_document_from_file(file)
}

pub fn read_txt_document_from_file(file: File) -> Result<TxtDocument, TxtError> {
    let mut bytes = Vec::new();
    file.take(MAX_TXT_BYTES.saturating_add(1))
        .read_to_end(&mut bytes)?;

    if bytes.len() as u64 > MAX_TXT_BYTES {
        return Err(TxtError::TooLarge);
    }

    let (decoded, encoding_name) = if let Ok(utf8) = std::str::from_utf8(&bytes) {
        (
            utf8.strip_prefix('\u{feff}').unwrap_or(utf8).to_string(),
            "UTF-8".to_string(),
        )
    } else {
        let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
        detector.feed(&bytes, true);
        let encoding = detector.guess(None, Utf8Detection::Allow);
        let (cow, _, _) = encoding.decode(&bytes);
        (cow.into_owned(), encoding.name().to_string())
    };

    Ok(TxtDocument {
        encoding: encoding_name,
        chapters: split_into_chapters(&decoded),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_and_splits_chapters() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("livro.txt");
        let content = "Capítulo 1 - Abertura\n\nPrimeiro parágrafo com acentuação: ação e coração.\n\nSegundo parágrafo.\n\nCapítulo 2 - Continuação\n\nMais texto aqui.";
        std::fs::write(&path, content.as_bytes()).expect("write");

        let doc = read_txt_document(&path).expect("read");
        assert_eq!(doc.encoding, "UTF-8");
        assert_eq!(doc.chapters.len(), 2);
        assert_eq!(doc.chapters[0].title, "Capítulo 1 - Abertura");
        assert_eq!(doc.chapters[0].paragraphs.len(), 2);
        assert!(doc.chapters[0].paragraphs[0].contains("coração"));
        assert_eq!(doc.chapters[1].title, "Capítulo 2 - Continuação");
    }

    #[test]
    fn decodes_windows_1252_portuguese_text() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("latin.txt");
        let (encoded, _, _) =
            encoding_rs::WINDOWS_1252.encode("Uma história de coração aberto e ação tranquila.\r\n\r\nFim.");
        std::fs::write(&path, encoded.as_ref()).expect("write");

        let doc = read_txt_document(&path).expect("read");
        assert_ne!(doc.encoding, "UTF-8");
        assert!(doc.chapters[0].paragraphs[0].contains("coração"));
        assert!(doc.chapters[0].paragraphs[0].contains("ação"));
    }
}
