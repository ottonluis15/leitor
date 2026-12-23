use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use quick_xml::events::Event;
use quick_xml::Reader;
use thiserror::Error;
use zip::ZipArchive;

use crate::formats::comic::{extract_comic_page, inspect_comic_archive};
use crate::security::archive_guard::{read_bounded, validate_entry_path, MAX_IMAGE_ENTRY_BYTES};

#[derive(Debug, Error)]
pub enum MetadataError {
    #[error("Arquivo protegido por DRM (não suportado): {0}")]
    DrmProtected(String),
    #[error("Arquivo corrompido ou ilegível: {0}")]
    Corrupted(String),
    #[error("Formato não suportado: {0}")]
    Unsupported(String),
    #[error("Erro de E/S ao ler o arquivo: {0}")]
    Io(String),
}

#[derive(Debug, Clone)]
pub struct ExtractedMetadata {
    pub title: String,
    pub author: Option<String>,
    pub series: Option<String>,
    pub series_index: Option<f64>,
    pub publisher: Option<String>,
    pub language: Option<String>,
    pub description: Option<String>,
    pub isbn: Option<String>,
    pub published_year: Option<i32>,
    pub media_type: String,
    pub layout_type: String,
    pub page_count: Option<i32>,
    pub cover_bytes: Option<Vec<u8>>,
}

fn title_from_filename(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.replace('_', " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Obra sem título".to_string())
}

pub fn extract_book_metadata(path: &Path, format: &str) -> Result<ExtractedMetadata, MetadataError> {
    match format.to_lowercase().as_str() {
        "epub" => extract_epub(path),
        "cbz" | "cbr" | "cb7" => extract_comic(path, format),
        "fb2" => extract_fb2(path),
        "mobi" | "azw3" => extract_mobi_like(path),
        "pdf" => extract_pdf(path),
        "txt" => extract_txt(path),
        other => Err(MetadataError::Unsupported(other.to_string())),
    }
}

fn resolve_relative_entry(base_dir: &str, href: &str) -> String {
    let clean_href = href.split('#').next().unwrap_or(href).trim();
    if base_dir.is_empty() || clean_href.starts_with('/') {
        return clean_href.trim_start_matches('/').to_string();
    }
    let mut parts: Vec<&str> = base_dir
        .split('/')
        .filter(|p| !p.is_empty())
        .collect();
    for segment in clean_href.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

fn has_real_epub_drm(archive: &mut ZipArchive<File>) -> bool {
    // 1. Presença de META-INF/rights.xml indica DRM Adobe ADEPT ou similar.
    if archive.by_name("META-INF/rights.xml").is_ok() {
        return true;
    }

    // 2. encryption.xml com algoritmos diferentes de ofuscação legítima de fontes.
    let xml = match archive.by_name("META-INF/encryption.xml") {
        Ok(mut entry) => match read_bounded(&mut entry, "META-INF/encryption.xml", 1024 * 1024) {
            Ok(bytes) => String::from_utf8_lossy(&bytes).to_string(),
            Err(_) => return false,
        },
        Err(_) => return false,
    };

    let mut reader = Reader::from_str(&xml);
    let mut has_encrypted_data = false;
    let mut found_non_font_cipher = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let qname = e.name();
                let local = qname.as_ref().rsplit(':').next().unwrap_or("");
                if local.eq_ignore_ascii_case("EncryptedData") {
                    has_encrypted_data = true;
                } else if local.eq_ignore_ascii_case("EncryptionMethod") {
                    let algo = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.as_ref().eq_ignore_ascii_case("Algorithm"))
                        .map(|a| a.value.to_lowercase())
                        .unwrap_or_default();

                    let is_font_obfuscation = algo.contains("idpf.org/2008/embedding")
                        || algo.contains("adobe.com/pdf/enc#rc");
                    if !is_font_obfuscation && !algo.is_empty() {
                        found_non_font_cipher = true;
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    has_encrypted_data && found_non_font_cipher
}

fn extract_epub(path: &Path) -> Result<ExtractedMetadata, MetadataError> {
    let file = File::open(path).map_err(|e| MetadataError::Io(e.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| MetadataError::Corrupted(format!("EPUB inválido: {e}")))?;

    if has_real_epub_drm(&mut archive) {
        return Err(MetadataError::DrmProtected(
            "Este EPUB contém proteção DRM (criptografia de conteúdo) e não pode ser aberto."
                .to_string(),
        ));
    }

    let container_xml = {
        let mut entry = archive
            .by_name("META-INF/container.xml")
            .map_err(|_| MetadataError::Corrupted("META-INF/container.xml ausente.".to_string()))?;
        let bytes = read_bounded(&mut entry, "META-INF/container.xml", 512 * 1024)
            .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
        String::from_utf8_lossy(&bytes).to_string()
    };

    let opf_path = parse_container_opf_path(&container_xml)
        .ok_or_else(|| MetadataError::Corrupted("Caminho do arquivo OPF não encontrado.".to_string()))?;
    let safe_opf = validate_entry_path(&opf_path)
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;

    let opf_xml = {
        let mut entry = archive
            .by_name(&safe_opf)
            .map_err(|_| MetadataError::Corrupted(format!("OPF ausente: {safe_opf}")))?;
        let bytes = read_bounded(&mut entry, &safe_opf, 4 * 1024 * 1024)
            .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
        String::from_utf8_lossy(&bytes).to_string()
    };

    let mut meta = parse_opf_metadata(&opf_xml, &title_from_filename(path));
    let opf_dir = safe_opf
        .rfind('/')
        .map(|idx| &safe_opf[..idx])
        .unwrap_or("");

    if let Some(cover_href) = find_epub_cover_href(&opf_xml) {
        let cover_entry_path = resolve_relative_entry(opf_dir, &cover_href);
        if let Ok(safe_cover) = validate_entry_path(&cover_entry_path) {
            if let Ok(mut entry) = archive.by_name(&safe_cover) {
                if let Ok(bytes) = read_bounded(&mut entry, &safe_cover, MAX_IMAGE_ENTRY_BYTES) {
                    meta.cover_bytes = Some(bytes);
                }
            }
        }
    }

    Ok(meta)
}

fn parse_container_opf_path(xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                let qname = e.name();
                let local = qname.as_ref().rsplit(':').next().unwrap_or("");
                if local.eq_ignore_ascii_case("rootfile") {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref().eq_ignore_ascii_case("full-path") {
                            return Some(attr.value.to_string());
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    None
}

fn parse_opf_metadata(xml: &str, fallback_title: &str) -> ExtractedMetadata {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut current_tag = String::new();
    let mut current_meta_prop = String::new();
    let mut title: Option<String> = None;
    let mut author: Option<String> = None;
    let mut publisher: Option<String> = None;
    let mut language: Option<String> = None;
    let mut description: Option<String> = None;
    let mut isbn: Option<String> = None;
    let mut published_year: Option<i32> = None;
    let mut series: Option<String> = None;
    let mut series_index: Option<f64> = None;
    let mut layout_type = "reflowable".to_string();
    let mut spine_count = 0i32;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                current_tag = local.clone();
                if local == "meta" {
                    current_meta_prop = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.as_ref().eq_ignore_ascii_case("property"))
                        .map(|a| a.value.to_lowercase())
                        .unwrap_or_default();
                } else if local == "itemref" {
                    spine_count += 1;
                }
            }
            Ok(Event::Empty(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                if local == "itemref" {
                    spine_count += 1;
                } else if local == "meta" {
                    let mut name_attr = String::new();
                    let mut content_attr = String::new();
                    for attr in e.attributes().flatten() {
                        let k = attr.key.as_ref().to_lowercase();
                        let v = attr.value.to_string();
                        if k == "name" {
                            name_attr = v.to_lowercase();
                        } else if k == "content" {
                            content_attr = v;
                        }
                    }
                    if name_attr == "calibre:series" && !content_attr.is_empty() {
                        series = Some(content_attr);
                    } else if name_attr == "calibre:series_index" {
                        series_index = content_attr.parse::<f64>().ok();
                    }
                }
            }
            Ok(Event::Text(e)) => {
                let text = e.as_ref().trim().to_string();
                if text.is_empty() {
                    continue;
                }
                match current_tag.as_str() {
                    "title" if title.is_none() => title = Some(text),
                    "creator" if author.is_none() => author = Some(text),
                    "publisher" if publisher.is_none() => publisher = Some(text),
                    "language" if language.is_none() => language = Some(text),
                    "description" if description.is_none() => description = Some(text),
                    "identifier" if isbn.is_none() => {
                        let lower = text.to_lowercase();
                        if lower.contains("isbn") || lower.chars().filter(|c| c.is_ascii_digit()).count() >= 10 {
                            isbn = Some(text);
                        }
                    }
                    "date" if published_year.is_none() => {
                        if let Some(yr) = text.get(0..4).and_then(|s| s.parse::<i32>().ok()) {
                            published_year = Some(yr);
                        }
                    }
                    "meta" => match current_meta_prop.as_str() {
                        "rendition:layout" if text.eq_ignore_ascii_case("pre-paginated") => {
                            layout_type = "fixed".to_string();
                        }
                        "belongs-to-collection" if series.is_none() => {
                            series = Some(text);
                        }
                        "group-position" if series_index.is_none() => {
                            series_index = text.parse::<f64>().ok();
                        }
                        _ => {}
                    },
                    _ => {}
                }
            }
            Ok(Event::End(_)) => {
                current_tag.clear();
                current_meta_prop.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    ExtractedMetadata {
        title: title.unwrap_or_else(|| fallback_title.to_string()),
        author,
        series,
        series_index,
        publisher,
        language,
        description,
        isbn,
        published_year,
        media_type: "book".to_string(),
        layout_type,
        page_count: if spine_count > 0 { Some(spine_count) } else { None },
        cover_bytes: None,
    }
}

fn find_epub_cover_href(opf_xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(opf_xml);
    let mut meta_cover_id: Option<String> = None;
    let mut manifest: HashMap<String, String> = HashMap::new();
    let mut property_cover_href: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                if local == "meta" {
                    let mut name = String::new();
                    let mut content = String::new();
                    for attr in e.attributes().flatten() {
                        let k = attr.key.as_ref().to_lowercase();
                        let v = attr.value.to_string();
                        if k == "name" {
                            name = v.to_lowercase();
                        } else if k == "content" {
                            content = v;
                        }
                    }
                    if name == "cover" && !content.is_empty() {
                        meta_cover_id = Some(content);
                    }
                } else if local == "item" {
                    let mut id = String::new();
                    let mut href = String::new();
                    let mut props = String::new();
                    let mut media_type = String::new();
                    for attr in e.attributes().flatten() {
                        let k = attr.key.as_ref().to_lowercase();
                        let v = attr.value.to_string();
                        match k.as_str() {
                            "id" => id = v,
                            "href" => href = v,
                            "properties" => props = v.to_lowercase(),
                            "media-type" => media_type = v.to_lowercase(),
                            _ => {}
                        }
                    }
                    if props.split_whitespace().any(|p| p == "cover-image") && !href.is_empty() {
                        property_cover_href = Some(href.clone());
                    }
                    if !id.is_empty() && !href.is_empty() && media_type.starts_with("image/") {
                        manifest.insert(id, href);
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    property_cover_href.or_else(|| meta_cover_id.and_then(|id| manifest.remove(&id)))
}

fn extract_comic(path: &Path, format: &str) -> Result<ExtractedMetadata, MetadataError> {
    let meta = inspect_comic_archive(path, format)
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;

    let is_manga = meta.info.as_ref().map(|i| i.is_manga).unwrap_or(false);
    let title = meta
        .info
        .as_ref()
        .and_then(|i| i.title.clone())
        .unwrap_or_else(|| title_from_filename(path));
    let author = meta.info.as_ref().and_then(|i| i.writer.clone());
    let series = meta.info.as_ref().and_then(|i| i.series.clone());
    let series_index = meta
        .info
        .as_ref()
        .and_then(|i| i.number.as_deref())
        .and_then(|s| s.parse::<f64>().ok());

    let cover_bytes = if meta.page_count > 0 {
        extract_comic_page(path, format, 0).ok().map(|(_, bytes)| bytes)
    } else {
        None
    };

    Ok(ExtractedMetadata {
        title,
        author,
        series,
        series_index,
        publisher: None,
        language: None,
        description: None,
        isbn: None,
        published_year: None,
        media_type: if is_manga { "manga" } else { "comic" }.to_string(),
        layout_type: "comic".to_string(),
        page_count: Some(meta.page_count as i32),
        cover_bytes,
    })
}

fn extract_fb2(path: &Path) -> Result<ExtractedMetadata, MetadataError> {
    let bytes = std::fs::read(path).map_err(|e| MetadataError::Io(e.to_string()))?;
    if bytes.len() > 80 * 1024 * 1024 {
        return Err(MetadataError::Corrupted("Arquivo FB2 excede o limite de leitura.".to_string()));
    }
    let xml = String::from_utf8_lossy(&bytes);
    let mut reader = Reader::from_str(&xml);
    reader.config_mut().trim_text(true);

    let mut in_title_info = false;
    let mut in_author = false;
    let mut current_tag = String::new();
    let mut title: Option<String> = None;
    let mut first_name = String::new();
    let mut last_name = String::new();
    let mut language: Option<String> = None;
    let mut annotation: Option<String> = None;
    let mut series: Option<String> = None;
    let mut series_index: Option<f64> = None;
    let mut cover_ref: Option<String> = None;
    let mut current_binary_id: Option<String> = None;
    let mut cover_base64 = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                current_tag = local.clone();
                if local == "title-info" {
                    in_title_info = true;
                } else if local == "author" && in_title_info {
                    in_author = true;
                } else if local == "binary" {
                    current_binary_id = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.as_ref().eq_ignore_ascii_case("id"))
                        .map(|a| a.value.to_string());
                } else if local == "sequence" && in_title_info {
                    for attr in e.attributes().flatten() {
                        let k = attr.key.as_ref().to_lowercase();
                        let v = attr.value.to_string();
                        if k == "name" {
                            series = Some(v);
                        } else if k == "number" {
                            series_index = v.parse::<f64>().ok();
                        }
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                if local == "image" && in_title_info && cover_ref.is_none() {
                    if let Some(attr) = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.as_ref().to_lowercase().ends_with("href"))
                    {
                        let href = attr.value.to_string();
                        cover_ref = Some(href.trim_start_matches('#').to_string());
                    }
                } else if local == "sequence" && in_title_info {
                    for attr in e.attributes().flatten() {
                        let k = attr.key.as_ref().to_lowercase();
                        let v = attr.value.to_string();
                        if k == "name" {
                            series = Some(v);
                        } else if k == "number" {
                            series_index = v.parse::<f64>().ok();
                        }
                    }
                }
            }
            Ok(Event::Text(e)) => {
                let text = e.as_ref().trim();
                if text.is_empty() {
                    continue;
                }
                if in_title_info {
                    match current_tag.as_str() {
                        "book-title" if title.is_none() => title = Some(text.to_string()),
                        "first-name" if in_author && first_name.is_empty() => {
                            first_name = text.to_string();
                        }
                        "last-name" if in_author && last_name.is_empty() => {
                            last_name = text.to_string();
                        }
                        "lang" if language.is_none() => language = Some(text.to_string()),
                        "p" if annotation.is_none() => annotation = Some(text.to_string()),
                        _ => {}
                    }
                } else if let (Some(ref target), Some(ref current_id)) = (&cover_ref, &current_binary_id) {
                    if target == current_id {
                        cover_base64.push_str(text);
                    }
                }
            }
            Ok(Event::End(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                if local == "title-info" {
                    in_title_info = false;
                } else if local == "author" {
                    in_author = false;
                } else if local == "binary" {
                    current_binary_id = None;
                }
                current_tag.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    let author_name = format!("{} {}", first_name, last_name).trim().to_string();
    let cover_bytes = if !cover_base64.is_empty() {
        decode_base64(&cover_base64)
    } else {
        None
    };

    Ok(ExtractedMetadata {
        title: title.unwrap_or_else(|| title_from_filename(path)),
        author: if author_name.is_empty() { None } else { Some(author_name) },
        series,
        series_index,
        publisher: None,
        language,
        description: annotation,
        isbn: None,
        published_year: None,
        media_type: "book".to_string(),
        layout_type: "reflowable".to_string(),
        page_count: None,
        cover_bytes,
    })
}

/// Decodificador Base64 compacto sem dependências adicionais (para capas `<binary>` em FB2).
fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.is_empty() || !clean.len().is_multiple_of(4) {
        return None;
    }

    let val = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };

    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.as_chunks::<4>().0 {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push(((b & 0x0f) << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push(((c & 0x03) << 6) | d);
            }
        }
    }
    Some(out)
}

fn read_u16_be(bytes: &[u8], offset: usize) -> Option<u16> {
    bytes.get(offset..offset + 2).map(|b| u16::from_be_bytes([b[0], b[1]]))
}

fn read_u32_be(bytes: &[u8], offset: usize) -> Option<u32> {
    bytes
        .get(offset..offset + 4)
        .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

fn extract_mobi_like(path: &Path) -> Result<ExtractedMetadata, MetadataError> {
    let mut file = File::open(path).map_err(|e| MetadataError::Io(e.to_string()))?;
    let mut header = vec![0u8; 86];
    let n = file.read(&mut header).map_err(|e| MetadataError::Io(e.to_string()))?;
    if n < 78 {
        return Err(MetadataError::Corrupted("Cabeçalho PalmDB inválido.".to_string()));
    }

    let num_records = read_u16_be(&header, 76).unwrap_or(0) as usize;
    if num_records == 0 {
        return Err(MetadataError::Corrupted("Arquivo MOBI/AZW3 sem registros.".to_string()));
    }

    let mut rec0_entry = [0u8; 8];
    file.seek(SeekFrom::Start(78)).map_err(|e| MetadataError::Io(e.to_string()))?;
    file.read_exact(&mut rec0_entry)
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
    let rec0_offset = read_u32_be(&rec0_entry, 0).unwrap_or(0) as u64;

    file.seek(SeekFrom::Start(rec0_offset))
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
    let mut rec0 = vec![0u8; 4096];
    let rec0_len = file.read(&mut rec0).map_err(|e| MetadataError::Io(e.to_string()))?;
    rec0.truncate(rec0_len);

    // PalmDOC header: bytes 12..14 contêm encryption_type (0 = sem DRM)
    let encryption_type = read_u16_be(&rec0, 12).unwrap_or(0);
    if encryption_type != 0 {
        return Err(MetadataError::DrmProtected(
            "Este arquivo MOBI/AZW3 está protegido por DRM e não pode ser aberto.".to_string(),
        ));
    }

    let mut title = title_from_filename(path);
    let mut author: Option<String> = None;
    let mut publisher: Option<String> = None;
    let mut description: Option<String> = None;
    let mut isbn: Option<String> = None;

    if rec0.get(16..20) == Some(b"MOBI") {
        let header_len = read_u32_be(&rec0, 20).unwrap_or(0) as usize;
        let full_name_off = read_u32_be(&rec0, 84).unwrap_or(0) as usize;
        let full_name_len = read_u32_be(&rec0, 88).unwrap_or(0) as usize;
        if let Some(slice) = rec0.get(full_name_off..full_name_off + full_name_len) {
            let parsed = String::from_utf8_lossy(slice).trim().to_string();
            if !parsed.is_empty() {
                title = parsed;
            }
        }

        let exth_flags = read_u32_be(&rec0, 128).unwrap_or(0);
        if (exth_flags & 0x40) != 0 {
            let exth_start = 16 + header_len;
            if rec0.get(exth_start..exth_start + 4) == Some(b"EXTH") {
                let count = read_u32_be(&rec0, exth_start + 8).unwrap_or(0) as usize;
                let mut pos = exth_start + 12;
                for _ in 0..count {
                    let Some(rec_type) = read_u32_be(&rec0, pos) else { break };
                    let Some(rec_len) = read_u32_be(&rec0, pos + 4) else { break };
                    if rec_len < 8 {
                        break;
                    }
                    let val_end = pos + rec_len as usize;
                    let Some(val_bytes) = rec0.get(pos + 8..val_end) else { break };
                    let text = String::from_utf8_lossy(val_bytes).trim().to_string();
                    match rec_type {
                        100 if author.is_none() && !text.is_empty() => author = Some(text),
                        101 if publisher.is_none() && !text.is_empty() => publisher = Some(text),
                        103 if description.is_none() && !text.is_empty() => description = Some(text),
                        104 if isbn.is_none() && !text.is_empty() => isbn = Some(text),
                        503 if !text.is_empty() => title = text,
                        _ => {}
                    }
                    pos = val_end;
                }
            }
        }
    }

    Ok(ExtractedMetadata {
        title,
        author,
        series: None,
        series_index: None,
        publisher,
        language: None,
        description,
        isbn,
        published_year: None,
        media_type: "book".to_string(),
        layout_type: "reflowable".to_string(),
        page_count: None,
        cover_bytes: None,
    })
}

fn extract_pdf_literal(haystack: &str, key: &str) -> Option<String> {
    let idx = haystack.find(key)?;
    let rest = haystack[idx + key.len()..].trim_start();
    if let Some(after_paren) = rest.strip_prefix('(') {
        let end = after_paren.find(')')?;
        let val = after_paren[..end].trim();
        if !val.is_empty() {
            return Some(val.to_string());
        }
    }
    None
}

fn extract_pdf(path: &Path) -> Result<ExtractedMetadata, MetadataError> {
    let mut file = File::open(path).map_err(|e| MetadataError::Io(e.to_string()))?;
    let mut head = [0u8; 5];
    let n = file.read(&mut head).map_err(|e| MetadataError::Io(e.to_string()))?;
    if n < 5 || &head != b"%PDF-" {
        return Err(MetadataError::Corrupted(
            "Assinatura PDF (%PDF-) ausente ou arquivo corrompido.".to_string(),
        ));
    }

    // Lê uma janela inicial + final para detectar dicionário Info em texto plano
    let file_len = file.seek(SeekFrom::End(0)).unwrap_or(0);
    let mut buf = Vec::new();
    file.seek(SeekFrom::Start(0)).ok();
    file.by_ref().take(64 * 1024).read_to_end(&mut buf).ok();
    if file_len > 64 * 1024 {
        let tail_start = file_len.saturating_sub(64 * 1024);
        file.seek(SeekFrom::Start(tail_start)).ok();
        file.by_ref().take(64 * 1024).read_to_end(&mut buf).ok();
    }
    let text = String::from_utf8_lossy(&buf);

    let title = extract_pdf_literal(&text, "/Title").unwrap_or_else(|| title_from_filename(path));
    let author = extract_pdf_literal(&text, "/Author");

    Ok(ExtractedMetadata {
        title,
        author,
        series: None,
        series_index: None,
        publisher: None,
        language: None,
        description: None,
        isbn: None,
        published_year: None,
        media_type: "book".to_string(),
        layout_type: "fixed".to_string(),
        page_count: None,
        cover_bytes: None,
    })
}

fn extract_txt(path: &Path) -> Result<ExtractedMetadata, MetadataError> {
    let size = std::fs::metadata(path)
        .map_err(|e| MetadataError::Io(e.to_string()))?
        .len();
    let est_pages = ((size / 2200).max(1)).min(i32::MAX as u64) as i32;

    Ok(ExtractedMetadata {
        title: title_from_filename(path),
        author: None,
        series: None,
        series_index: None,
        publisher: None,
        language: None,
        description: None,
        isbn: None,
        published_year: None,
        media_type: "book".to_string(),
        layout_type: "reflowable".to_string(),
        page_count: Some(est_pages),
        cover_bytes: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn build_minimal_epub(path: &Path, extra_entry: Option<(&str, &[u8])>) {
        let f = File::create(path).expect("create epub");
        let mut z = ZipWriter::new(f);
        let opts = SimpleFileOptions::default();
        z.start_file("mimetype", opts).unwrap();
        z.write_all(b"application/epub+zip").unwrap();
        z.start_file("META-INF/container.xml", opts).unwrap();
        z.write_all(br#"<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>"#).unwrap();
        z.start_file("OEBPS/content.opf", opts).unwrap();
        z.write_all(
            br#"<package><metadata>
                <dc:title>Dom Casmurro</dc:title>
                <dc:creator>Machado de Assis</dc:creator>
                <dc:language>pt-BR</dc:language>
                <dc:date>1899</dc:date>
                <meta name="cover" content="cover-id"/>
            </metadata><manifest>
                <item id="cover-id" href="cover.png" media-type="image/png"/>
            </manifest><spine><itemref idref="ch1"/></spine></package>"#,
        ).unwrap();
        z.start_file("OEBPS/cover.png", opts).unwrap();
        z.write_all(b"PNG_COVER_BYTES").unwrap();
        if let Some((name, data)) = extra_entry {
            z.start_file(name, opts).unwrap();
            z.write_all(data).unwrap();
        }
        z.finish().unwrap();
    }

    #[test]
    fn extracts_epub_metadata_and_cover_and_allows_font_obfuscation() {
        let dir = tempfile::tempdir().expect("tempdir");
        let epub = dir.path().join("book.epub");
        let font_enc = br#"<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></EncryptedData></encryption>"#;
        build_minimal_epub(&epub, Some(("META-INF/encryption.xml", font_enc)));

        let meta = extract_book_metadata(&epub, "epub").expect("extract ok");
        assert_eq!(meta.title, "Dom Casmurro");
        assert_eq!(meta.author.as_deref(), Some("Machado de Assis"));
        assert_eq!(meta.language.as_deref(), Some("pt-BR"));
        assert_eq!(meta.published_year, Some(1899));
        assert_eq!(meta.cover_bytes.as_deref(), Some(b"PNG_COVER_BYTES".as_slice()));
    }

    #[test]
    fn rejects_drm_protected_epub() {
        let dir = tempfile::tempdir().expect("tempdir");
        let epub_rights = dir.path().join("drm1.epub");
        build_minimal_epub(&epub_rights, Some(("META-INF/rights.xml", b"<rights/>")));
        assert!(matches!(
            extract_book_metadata(&epub_rights, "epub"),
            Err(MetadataError::DrmProtected(_))
        ));

        let epub_enc = dir.path().join("drm2.epub");
        let cipher_xml = br#"<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>"#;
        build_minimal_epub(&epub_enc, Some(("META-INF/encryption.xml", cipher_xml)));
        assert!(matches!(
            extract_book_metadata(&epub_enc, "epub"),
            Err(MetadataError::DrmProtected(_))
        ));
    }

    #[test]
    fn extracts_fb2_metadata_and_base64_cover() {
        let dir = tempfile::tempdir().expect("tempdir");
        let fb2 = dir.path().join("sample.fb2");
        let xml = r##"<FictionBook xmlns:l="http://www.w3.org/1999/xlink">
            <description><title-info>
                <book-title>Noite</book-title>
                <author><first-name>Érico</first-name><last-name>Veríssimo</last-name></author>
                <lang>pt</lang>
                <coverpage><image l:href="#cover.png"/></coverpage>
            </title-info></description>
            <binary id="cover.png" content-type="image/png">SEVMTE8=</binary>
        </FictionBook>"##;
        std::fs::write(&fb2, xml).unwrap();

        let meta = extract_book_metadata(&fb2, "fb2").expect("fb2 ok");
        assert_eq!(meta.title, "Noite");
        assert_eq!(meta.author.as_deref(), Some("Érico Veríssimo"));
        assert_eq!(meta.cover_bytes.as_deref(), Some(b"HELLO".as_slice()));
    }
}
