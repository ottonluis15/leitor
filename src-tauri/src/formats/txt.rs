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
    #[serde(default)]
    pub in_toc: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxtDocument {
    pub encoding: String,
    pub chapters: Vec<TxtChapter>,
    #[serde(default)]
    pub has_toc: bool,
}

fn normalize_heading_key(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_matches(|c: char| matches!(c, '-' | '–' | '—' | ':' | '.' | '·' | '|' | '•' | '\t'));
    trimmed
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn is_toc_header_line(line: &str) -> bool {
    let key = normalize_heading_key(line);
    matches!(
        key.as_str(),
        "sumário"
            | "sumario"
            | "índice"
            | "indice"
            | "índice geral"
            | "indice geral"
            | "contents"
            | "table of contents"
    )
}

fn is_roman_numeral(token: &str) -> bool {
    if token.is_empty() || token.len() > 8 {
        return false;
    }
    token
        .bytes()
        .all(|b| matches!(b, b'i' | b'v' | b'x' | b'l' | b'c' | b'I' | b'V' | b'X' | b'L' | b'C'))
}

fn is_numeral_token(raw: &str) -> bool {
    let cleaned = raw.trim_end_matches(['.', ':', '-', '–', '—', ')', 'º', 'ª']);
    if cleaned.is_empty() {
        return false;
    }
    if cleaned.bytes().all(|b| b.is_ascii_digit()) {
        return cleaned.len() <= 5;
    }
    if is_roman_numeral(cleaned) {
        return true;
    }
    matches!(
        cleaned.to_lowercase().as_str(),
        "um" | "uma"
            | "dois"
            | "duas"
            | "três"
            | "tres"
            | "quatro"
            | "cinco"
            | "seis"
            | "sete"
            | "oito"
            | "nove"
            | "dez"
            | "onze"
            | "doze"
            | "primeiro"
            | "primeira"
            | "segundo"
            | "segunda"
            | "terceiro"
            | "terceira"
            | "quarto"
            | "quarta"
            | "quinto"
            | "quinta"
            | "one"
            | "two"
            | "three"
            | "four"
            | "five"
            | "six"
            | "seven"
            | "eight"
            | "nine"
            | "ten"
            | "first"
            | "second"
            | "third"
    )
}

fn is_isolated_line(lines: &[&str], idx: usize) -> bool {
    let prev_blank = idx == 0 || lines[idx - 1].trim().is_empty();
    let next_blank = idx + 1 >= lines.len() || lines[idx + 1].trim().is_empty();
    prev_blank && next_blank
}

fn is_separator_line(trimmed: &str) -> bool {
    !trimmed.is_empty()
        && trimmed
            .chars()
            .all(|c| matches!(c, '-' | '=' | '_' | '*' | '~' | '·' | '.'))
}

fn strip_toc_page_suffix(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 120 || is_separator_line(trimmed) {
        return None;
    }

    // Remove líder pontilhado/tabulação + número de página no final (ex.: "Cap. 1 ...... 12").
    let mut base = trimmed;
    if let Some(pos) = base.find('\t') {
        base = base[..pos].trim();
    }
    if let Some(pos) = base.rfind("...") {
        let before = base[..pos].trim_end_matches(['.', ' ', '·', '_']);
        if !before.is_empty() {
            base = before;
        }
    } else if let Some(pos) = base.rfind("··") {
        let before = base[..pos].trim_end_matches(['·', ' ']);
        if !before.is_empty() {
            base = before;
        }
    } else {
        // Caso "Capítulo 1 - Abertura   14" (2+ espaços antes de número/romano final).
        let trimmed_end = base.trim_end();
        if let Some(last_space) = trimmed_end.rfind(|c: char| c.is_whitespace()) {
            let tail = trimmed_end[last_space..].trim();
            let head = trimmed_end[..last_space].trim_end();
            if tail.bytes().all(|b| b.is_ascii_digit())
                && !tail.is_empty()
                && tail.len() <= 5
                && trimmed_end[..last_space].ends_with(' ')
                && !head.is_empty()
            {
                base = head.trim_end_matches(['.', '-', '–', '—']);
            }
        }
    }

    let cleaned = base.trim();
    let len = cleaned.chars().count();
    if !(2..=90).contains(&len) {
        return None;
    }
    Some(cleaned.to_string())
}

fn is_strict_chapter_heading(lines: &[&str], idx: usize) -> bool {
    if !is_isolated_line(lines, idx) {
        return false;
    }
    let trimmed = lines[idx].trim();
    let len = trimmed.chars().count();
    if !(2..=80).contains(&len) || is_separator_line(trimmed) {
        return false;
    }
    if trimmed.ends_with(',') || trimmed.ends_with(';') {
        return false;
    }
    if let Some(first) = trimmed.chars().next() {
        if matches!(first, '-' | '–' | '—' | '"' | '“' | '”' | '\'' | '‘') {
            return false;
        }
    }

    let lower = trimmed.to_lowercase();
    let standalone_keywords = [
        "prólogo",
        "prologo",
        "epílogo",
        "epilogo",
        "prefácio",
        "prefacio",
        "introdução",
        "introducao",
        "posfácio",
        "posfacio",
        "apêndice",
        "apendice",
        "prologue",
        "epilogue",
        "preface",
        "introduction",
        "afterword",
        "appendix",
    ];
    for kw in standalone_keywords {
        if lower == kw {
            return true;
        }
        if let Some(rest) = lower.strip_prefix(kw) {
            let r = rest.trim_start();
            if r.starts_with(':') || r.starts_with('-') || r.starts_with('–') || r.starts_with('—') {
                return true;
            }
        }
    }

    let numbered_prefixes = [
        "capítulo",
        "capitulo",
        "chapter",
        "parte",
        "part",
        "livro",
        "book",
        "ato",
        "act",
        "volume",
        "vol.",
        "seção",
        "secao",
        "section",
    ];
    let mut parts = trimmed.split_whitespace();
    let Some(first_word) = parts.next() else {
        return false;
    };
    let Some(second_word) = parts.next() else {
        return false;
    };
    let first_lower = first_word.to_lowercase();
    if !numbered_prefixes.contains(&first_lower.as_str()) {
        return false;
    }

    is_numeral_token(second_word)
}

fn find_toc_match_in_body(lines: &[&str], start_idx: usize, entry_title: &str) -> Option<usize> {
    let target_key = normalize_heading_key(entry_title);
    if target_key.is_empty() {
        return None;
    }

    let mut fallback: Option<usize> = None;
    for (idx, raw) in lines.iter().enumerate().skip(start_idx) {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 110 {
            continue;
        }
        let line_key = normalize_heading_key(trimmed);
        let exact = line_key == target_key;
        let prefix_match = line_key.starts_with(&target_key)
            && matches!(
                line_key.as_bytes().get(target_key.len()),
                Some(b' ') | Some(b':') | Some(b'-') | Some(b'.')
            )
            && trimmed.chars().count() <= 90;

        if exact && is_isolated_line(lines, idx) {
            return Some(idx);
        }
        if fallback.is_none() && (exact || (prefix_match && is_isolated_line(lines, idx))) {
            fallback = Some(idx);
        }
    }
    fallback
}

fn parse_paragraphs(slice: &[&str]) -> Vec<String> {
    let mut paras = Vec::new();
    let mut buf: Vec<&str> = Vec::new();
    for raw in slice {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            if !buf.is_empty() {
                let p = buf.join(" ");
                buf.clear();
                if !p.is_empty() {
                    paras.push(p);
                }
            }
        } else {
            buf.push(trimmed);
        }
    }
    if !buf.is_empty() {
        let p = buf.join(" ");
        if !p.is_empty() {
            paras.push(p);
        }
    }
    paras
}

fn detect_explicit_toc_chapters(lines: &[&str]) -> Option<Vec<TxtChapter>> {
    let scan_limit = lines.len().min(260);
    let header_idx = (0..scan_limit).find(|&i| {
        let trimmed = lines[i].trim();
        is_toc_header_line(trimmed) && is_isolated_line(lines, i)
    })?;

    let mut entries: Vec<String> = Vec::new();
    let mut idx = header_idx + 1;
    let mut saw_blank_after_entries = false;
    let max_toc_scan = (header_idx + 120).min(lines.len());

    while idx < max_toc_scan && entries.len() < 80 {
        let trimmed = lines[idx].trim();
        if trimmed.is_empty() {
            if !entries.is_empty() {
                saw_blank_after_entries = true;
            }
            idx += 1;
            continue;
        }
        if saw_blank_after_entries {
            // Para após bloco em branco se já temos entradas suficientes.
            if entries.len() >= 2 {
                break;
            }
        }
        // Linha com cara de parágrafo corrido encerra o bloco de sumário.
        if trimmed.chars().count() > 110
            || (trimmed.ends_with('.') && !trimmed.contains("...") && !trimmed.contains("··"))
        {
            break;
        }
        if let Some(title) = strip_toc_page_suffix(trimmed) {
            if !is_toc_header_line(&title) {
                entries.push(title);
            }
        }
        idx += 1;
    }

    if entries.len() < 2 {
        return None;
    }

    let body_start = idx;
    let mut matched: Vec<(usize, String)> = Vec::new();
    let mut search_from = body_start;

    for entry in &entries {
        if let Some(pos) = find_toc_match_in_body(lines, search_from, entry) {
            let label = lines[pos].trim().to_string();
            matched.push((pos, label));
            search_from = pos + 1;
        }
    }

    let match_pct = (matched.len() * 100) / entries.len();
    if matched.len() < 2 || match_pct < 60 {
        return None;
    }

    let mut chapters: Vec<TxtChapter> = Vec::new();
    let first_match = matched[0].0;
    let intro_paras = parse_paragraphs(&lines[..first_match]);
    if !intro_paras.is_empty() {
        chapters.push(TxtChapter {
            title: "Início".to_string(),
            paragraphs: intro_paras,
            in_toc: false,
        });
    }

    for (i, (pos, label)) in matched.iter().enumerate() {
        let end = matched.get(i + 1).map(|(p, _)| *p).unwrap_or(lines.len());
        let paras = parse_paragraphs(&lines[pos + 1..end]);
        chapters.push(TxtChapter {
            title: label.clone(),
            paragraphs: paras,
            in_toc: true,
        });
    }

    Some(chapters)
}

fn chunk_paragraphs_without_toc(paras: Vec<String>) -> Vec<TxtChapter> {
    let mut chapters = Vec::new();
    let mut current = Vec::new();
    let mut chars = 0usize;

    for p in paras {
        let plen = p.chars().count();
        if !current.is_empty() && chars + plen >= TARGET_CHUNK_CHARS {
            chapters.push(TxtChapter {
                title: format!("Trecho {}", chapters.len() + 1),
                paragraphs: std::mem::take(&mut current),
                in_toc: false,
            });
            chars = 0;
        }
        chars += plen;
        current.push(p);
    }

    if !current.is_empty() {
        chapters.push(TxtChapter {
            title: format!("Trecho {}", chapters.len() + 1),
            paragraphs: current,
            in_toc: false,
        });
    }

    if chapters.is_empty() {
        chapters.push(TxtChapter {
            title: "Texto".to_string(),
            paragraphs: vec![String::new()],
            in_toc: false,
        });
    }

    chapters
}

fn split_into_chapters(text: &str) -> (Vec<TxtChapter>, bool) {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.lines().collect();

    // Estágio A: sumário explícito nas primeiras páginas.
    if let Some(toc_chapters) = detect_explicit_toc_chapters(&lines) {
        return (toc_chapters, true);
    }

    // Estágio B: títulos estritos isolados por linhas em branco.
    let mut heading_indices: Vec<usize> = Vec::new();
    for idx in 0..lines.len() {
        if is_strict_chapter_heading(&lines, idx) {
            heading_indices.push(idx);
        }
    }

    if heading_indices.is_empty() {
        let all_paras = parse_paragraphs(&lines);
        return (chunk_paragraphs_without_toc(all_paras), false);
    }

    let mut chapters: Vec<TxtChapter> = Vec::new();
    let first_heading = heading_indices[0];
    let pre_paras = parse_paragraphs(&lines[..first_heading]);
    if !pre_paras.is_empty() {
        chapters.push(TxtChapter {
            title: "Início".to_string(),
            paragraphs: pre_paras,
            in_toc: false,
        });
    }

    for (i, &pos) in heading_indices.iter().enumerate() {
        let end = heading_indices.get(i + 1).copied().unwrap_or(lines.len());
        let paras = parse_paragraphs(&lines[pos + 1..end]);
        chapters.push(TxtChapter {
            title: lines[pos].trim().to_string(),
            paragraphs: paras,
            in_toc: true,
        });
    }

    (chapters, true)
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

    let (chapters, has_toc) = split_into_chapters(&decoded);
    Ok(TxtDocument {
        encoding: encoding_name,
        chapters,
        has_toc,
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
        assert!(doc.has_toc);
        assert_eq!(doc.chapters.len(), 2);
        assert_eq!(doc.chapters[0].title, "Capítulo 1 - Abertura");
        assert!(doc.chapters[0].in_toc);
        assert_eq!(doc.chapters[0].paragraphs.len(), 2);
        assert!(doc.chapters[0].paragraphs[0].contains("coração"));
        assert_eq!(doc.chapters[1].title, "Capítulo 2 - Continuação");
        assert!(doc.chapters[1].in_toc);
    }

    #[test]
    fn detects_explicit_toc_and_links_entries_in_body() {
        let content = "\
Meu Livro

Sumário

A Chegada ........... 1
O Segredo ........... 5
A Despedida ......... 9

A Chegada

Era uma manhã fria quando o trem estacionou.

O Segredo

Ninguém queria falar sobre a carta antiga.

A Despedida

Na estação vazia, eles acenaram pela última vez.
";
        let (chapters, has_toc) = split_into_chapters(content);
        assert!(has_toc);
        let toc_entries: Vec<&str> = chapters
            .iter()
            .filter(|c| c.in_toc)
            .map(|c| c.title.as_str())
            .collect();
        assert_eq!(toc_entries, vec!["A Chegada", "O Segredo", "A Despedida"]);
        assert!(chapters.iter().any(|c| c.title == "O Segredo" && c.paragraphs[0].contains("carta")));
    }

    #[test]
    fn avoids_false_positives_in_prose_and_dialogue() {
        let content = "\
— Parte do plano já foi executada.

Livro sobre a mesa continuava fechado, sem nenhuma resposta.

Parte dos convidados chegou atrasada na chuva, mas ninguém reclamou.
";
        let (chapters, has_toc) = split_into_chapters(content);
        assert!(!has_toc);
        assert!(chapters.iter().all(|c| !c.in_toc));
    }

    #[test]
    fn detects_strict_roman_part_headings_in_latin1() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("latin_toc.txt");
        let raw = "Prólogo\r\n\r\nUma introdução cheia de ação.\r\n\r\nParte II - O Retorno\r\n\r\nO coração voltou a bater mais forte.";
        let (encoded, _, _) = encoding_rs::WINDOWS_1252.encode(raw);
        std::fs::write(&path, encoded.as_ref()).expect("write");

        let doc = read_txt_document(&path).expect("read");
        assert_ne!(doc.encoding, "UTF-8");
        assert!(doc.has_toc);
        let toc_entries: Vec<&str> = doc
            .chapters
            .iter()
            .filter(|c| c.in_toc)
            .map(|c| c.title.as_str())
            .collect();
        assert_eq!(toc_entries, vec!["Prólogo", "Parte II - O Retorno"]);
        assert!(doc.chapters[0].paragraphs[0].contains("ação"));
        assert!(doc.chapters[1].paragraphs[0].contains("coração"));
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
        assert!(!doc.has_toc);
        assert!(doc.chapters[0].paragraphs[0].contains("coração"));
        assert!(doc.chapters[0].paragraphs[0].contains("ação"));
    }
}
