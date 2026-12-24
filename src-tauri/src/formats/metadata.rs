use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use quick_xml::events::Event;
use quick_xml::Reader;
use thiserror::Error;
use zip::ZipArchive;

use crate::formats::comic::{extract_comic_page_from_file, inspect_comic_from_file};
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

/// Remove extensão, substitui `_` por espaço e colapsa espaços múltiplos.
pub fn clean_filename_title(display_name: &str) -> String {
    let raw = Path::new(display_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(display_name);
    let normalized = raw.replace('_', " ");
    let collapsed = collapse_whitespace(&normalized);
    if collapsed.is_empty() {
        "Obra sem título".to_string()
    } else {
        collapsed
    }
}

fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn sanitize_metadata_string(raw: &str) -> String {
    let filtered: String = raw
        .chars()
        .filter(|&c| c != '\0' && c != '\u{FFFD}' && (!c.is_control() || c.is_whitespace()))
        .collect();
    collapse_whitespace(&filtered)
}

fn is_junk_title(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return true;
    }
    if trimmed.contains('\u{FFFD}') {
        return true;
    }
    let total_chars = trimmed.chars().count();
    let control_chars = trimmed
        .chars()
        .filter(|c| c.is_control() && !c.is_whitespace())
        .count();
    if total_chars > 0 && control_chars * 10 > total_chars * 3 {
        return true;
    }
    if !trimmed.chars().any(|c| c.is_alphanumeric()) {
        return true;
    }

    let lower = trimmed.to_lowercase();
    let junk_prefixes = [
        "microsoft word",
        "microsoft excel",
        "microsoft powerpoint",
        "word - ",
        "libreoffice",
        "openoffice",
        "acrobat",
        "adobe indesign",
        "adobe photoshop",
        "untitled",
        "sem título",
        "sem titulo",
        "slide ",
        "powerpoint presentation",
    ];
    if junk_prefixes.iter().any(|p| lower.starts_with(p)) {
        return true;
    }
    if matches!(
        lower.as_str(),
        "document" | "documento" | "document1" | "documento1" | "pdf" | "book" | "livro"
    ) {
        return true;
    }

    let junk_exts = [
        ".doc", ".docx", ".rtf", ".odt", ".pdf", ".txt", ".html", ".htm", ".indd", ".qxd", ".tex",
        ".ps", ".prn", ".tmp",
    ];
    if junk_exts.iter().any(|ext| lower.ends_with(ext)) {
        return true;
    }

    if trimmed.contains(":\\")
        || trimmed.contains("/Users/")
        || trimmed.contains("/home/")
        || trimmed.contains("/var/")
    {
        return true;
    }

    false
}

fn is_junk_author(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() || trimmed.contains('\u{FFFD}') {
        return true;
    }
    if trimmed.chars().count() < 2 {
        return true;
    }
    if !trimmed.chars().any(|c| c.is_alphabetic()) {
        return true;
    }

    let lower = trimmed.to_lowercase();
    matches!(
        lower.as_str(),
        "unknown"
            | "desconhecido"
            | "autor"
            | "author"
            | "admin"
            | "administrator"
            | "administrador"
            | "user"
            | "usuario"
            | "usuário"
            | "owner"
            | "pc"
            | "hp"
            | "dell"
            | "lenovo"
            | "asus"
            | "acer"
            | "microsoft"
            | "microsoft office user"
            | "windows user"
            | "default"
            | "guest"
            | "none"
            | "n/a"
            | "null"
    )
}

pub fn extract_book_metadata(path: &Path, format: &str) -> Result<ExtractedMetadata, MetadataError> {
    let file = File::open(path).map_err(|e| MetadataError::Io(e.to_string()))?;
    let display_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Obra sem título");
    extract_book_metadata_from_file(file, display_name, format)
}

pub fn extract_book_metadata_from_file(
    file: File,
    display_name: &str,
    format: &str,
) -> Result<ExtractedMetadata, MetadataError> {
    match format.to_lowercase().as_str() {
        "epub" => extract_epub_from_file(file, display_name),
        "cbz" | "cbr" | "cb7" => extract_comic_from_file(file, display_name, format),
        "fb2" => extract_fb2_from_file(file, display_name),
        "mobi" | "azw3" => extract_mobi_like_from_file(file, display_name),
        "pdf" => extract_pdf_from_file(file, display_name),
        "txt" => extract_txt_from_file(file, display_name),
        other => Err(MetadataError::Unsupported(other.to_string())),
    }
}

fn resolve_relative_entry(base_dir: &str, href: &str) -> String {
    let clean_href = href.split('#').next().unwrap_or(href).trim();
    if base_dir.is_empty() || clean_href.starts_with('/') {
        return clean_href.trim_start_matches('/').to_string();
    }
    let mut parts: Vec<&str> = base_dir.split('/').filter(|p| !p.is_empty()).collect();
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
    if archive.by_name("META-INF/rights.xml").is_ok() {
        return true;
    }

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

fn extract_epub_from_file(file: File, display_name: &str) -> Result<ExtractedMetadata, MetadataError> {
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
    let safe_opf =
        validate_entry_path(&opf_path).map_err(|e| MetadataError::Corrupted(e.to_string()))?;

    let opf_xml = {
        let mut entry = archive
            .by_name(&safe_opf)
            .map_err(|_| MetadataError::Corrupted(format!("OPF ausente: {safe_opf}")))?;
        let bytes = read_bounded(&mut entry, &safe_opf, 4 * 1024 * 1024)
            .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
        String::from_utf8_lossy(&bytes).to_string()
    };

    let mut meta = parse_opf_metadata(&opf_xml, &clean_filename_title(display_name));
    let opf_dir = safe_opf.rfind('/').map(|idx| &safe_opf[..idx]).unwrap_or("");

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
                let local = e
                    .name()
                    .as_ref()
                    .rsplit(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase();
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
                let local = e
                    .name()
                    .as_ref()
                    .rsplit(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase();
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
                let text = sanitize_metadata_string(e.as_ref());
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
                        if lower.contains("isbn")
                            || lower.chars().filter(|c| c.is_ascii_digit()).count() >= 10
                        {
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

    let final_title = title
        .filter(|t| !is_junk_title(t))
        .unwrap_or_else(|| fallback_title.to_string());
    let final_author = author.filter(|a| !is_junk_author(a));

    ExtractedMetadata {
        title: final_title,
        author: final_author,
        series,
        series_index,
        publisher,
        language,
        description,
        isbn,
        published_year,
        media_type: "book".to_string(),
        layout_type,
        page_count: if spine_count > 0 {
            Some(spine_count)
        } else {
            None
        },
        cover_bytes: None,
    }
}

fn find_epub_cover_href(opf_xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(opf_xml);
    let mut meta_cover_id: Option<String> = None;
    let mut manifest: HashMap<String, String> = HashMap::new();
    let mut property_cover_href: Option<String> = None;
    let mut named_cover_href: Option<String> = None;
    let mut first_raster_href: Option<String> = None;
    let mut first_any_image_href: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let local = e
                    .name()
                    .as_ref()
                    .rsplit(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase();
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
                    if !href.is_empty() && media_type.starts_with("image/") {
                        if !id.is_empty() {
                            manifest.insert(id.clone(), href.clone());
                        }
                        let lower_id = id.to_lowercase();
                        let lower_href = href.to_lowercase();
                        if named_cover_href.is_none()
                            && (lower_id.contains("cover")
                                || lower_id.contains("capa")
                                || lower_href.contains("cover")
                                || lower_href.contains("capa"))
                        {
                            named_cover_href = Some(href.clone());
                        }
                        let is_raster = matches!(
                            media_type.as_str(),
                            "image/jpeg" | "image/jpg" | "image/png" | "image/webp"
                        );
                        if is_raster && first_raster_href.is_none() {
                            first_raster_href = Some(href.clone());
                        }
                        if first_any_image_href.is_none() {
                            first_any_image_href = Some(href);
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    property_cover_href
        .or_else(|| meta_cover_id.and_then(|id| manifest.remove(&id)))
        .or(named_cover_href)
        .or(first_raster_href)
        .or(first_any_image_href)
}

fn extract_comic_from_file(
    mut file: File,
    display_name: &str,
    format: &str,
) -> Result<ExtractedMetadata, MetadataError> {
    let file_dup = file
        .try_clone()
        .map_err(|e| MetadataError::Io(e.to_string()))?;
    let meta = inspect_comic_from_file(file_dup, format)
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;

    let is_manga = meta.info.as_ref().map(|i| i.is_manga).unwrap_or(false);
    let title = meta
        .info
        .as_ref()
        .and_then(|i| i.title.clone())
        .map(|s| sanitize_metadata_string(&s))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| clean_filename_title(display_name));
    let author = meta
        .info
        .as_ref()
        .and_then(|i| i.writer.clone())
        .map(|s| sanitize_metadata_string(&s))
        .filter(|s| !s.is_empty());
    let series = meta.info.as_ref().and_then(|i| i.series.clone());
    let series_index = meta
        .info
        .as_ref()
        .and_then(|i| i.number.as_deref())
        .and_then(|s| s.parse::<f64>().ok());

    let cover_bytes = if meta.page_count > 0 {
        let _ = file.seek(SeekFrom::Start(0));
        extract_comic_page_from_file(file, format, 0)
            .ok()
            .map(|(_, bytes)| bytes)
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

fn extract_fb2_from_file(mut file: File, display_name: &str) -> Result<ExtractedMetadata, MetadataError> {
    let mut bytes = Vec::new();
    file.by_ref()
        .take((80 * 1024 * 1024) + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| MetadataError::Io(e.to_string()))?;
    if bytes.len() > 80 * 1024 * 1024 {
        return Err(MetadataError::Corrupted(
            "Arquivo FB2 excede o limite de leitura.".to_string(),
        ));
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
                let local = e
                    .name()
                    .as_ref()
                    .rsplit(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase();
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
                let local = e
                    .name()
                    .as_ref()
                    .rsplit(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase();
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
                } else if let (Some(ref target), Some(ref current_id)) =
                    (&cover_ref, &current_binary_id)
                {
                    if target == current_id {
                        cover_base64.push_str(text);
                    }
                }
            }
            Ok(Event::End(e)) => {
                let local = e
                    .name()
                    .as_ref()
                    .rsplit(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase();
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
        title: title.unwrap_or_else(|| clean_filename_title(display_name)),
        author: if author_name.is_empty() {
            None
        } else {
            Some(author_name)
        },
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
    bytes
        .get(offset..offset + 2)
        .map(|b| u16::from_be_bytes([b[0], b[1]]))
}

fn read_u32_be(bytes: &[u8], offset: usize) -> Option<u32> {
    bytes
        .get(offset..offset + 4)
        .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

fn decode_mobi_string(bytes: &[u8], text_encoding: u32) -> String {
    let raw = if text_encoding == 1252 {
        encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned()
    } else if let Ok(s) = std::str::from_utf8(bytes) {
        s.to_string()
    } else {
        encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned()
    };
    sanitize_metadata_string(&raw)
}

fn looks_like_image_bytes(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xff, 0xd8, 0xff]) // JPEG
        || bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) // PNG
        || bytes.starts_with(b"GIF8") // GIF
        || (bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP") // WebP
}

fn extract_mobi_like_from_file(
    mut file: File,
    display_name: &str,
) -> Result<ExtractedMetadata, MetadataError> {
    let file_len = file
        .seek(SeekFrom::End(0))
        .map_err(|e| MetadataError::Io(e.to_string()))?;
    file.seek(SeekFrom::Start(0))
        .map_err(|e| MetadataError::Io(e.to_string()))?;

    let mut header = vec![0u8; 78];
    file.read_exact(&mut header)
        .map_err(|_| MetadataError::Corrupted("Cabeçalho PalmDB inválido.".to_string()))?;

    let num_records = read_u16_be(&header, 76).unwrap_or(0) as usize;
    if num_records == 0 {
        return Err(MetadataError::Corrupted(
            "Arquivo MOBI/AZW3 sem registros.".to_string(),
        ));
    }

    // Lê a tabela de offsets PalmDB (8 bytes por registro, limitada para segurança)
    let mut rec_table = vec![0u8; num_records * 8];
    file.read_exact(&mut rec_table)
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
    let mut record_offsets = Vec::with_capacity(num_records);
    for i in 0..num_records {
        let off = read_u32_be(&rec_table, i * 8).unwrap_or(0) as u64;
        record_offsets.push(off);
    }

    let rec0_offset = record_offsets[0];
    let rec0_end = record_offsets
        .get(1)
        .copied()
        .unwrap_or(file_len)
        .min(file_len);
    let rec0_read_len = rec0_end.saturating_sub(rec0_offset).min(64 * 1024) as usize;

    file.seek(SeekFrom::Start(rec0_offset))
        .map_err(|e| MetadataError::Corrupted(e.to_string()))?;
    let mut rec0 = vec![0u8; rec0_read_len];
    let got = file.read(&mut rec0).map_err(|e| MetadataError::Io(e.to_string()))?;
    rec0.truncate(got);

    // PalmDOC header: bytes 12..14 contêm encryption_type (0 = sem DRM)
    let encryption_type = read_u16_be(&rec0, 12).unwrap_or(0);
    if encryption_type != 0 {
        return Err(MetadataError::DrmProtected(
            "Este arquivo MOBI/AZW3 está protegido por DRM e não pode ser aberto.".to_string(),
        ));
    }

    let mut title = clean_filename_title(display_name);
    let mut author: Option<String> = None;
    let mut publisher: Option<String> = None;
    let mut description: Option<String> = None;
    let mut isbn: Option<String> = None;
    let mut cover_bytes: Option<Vec<u8>> = None;

    if rec0.get(16..20) == Some(b"MOBI") {
        let header_len = read_u32_be(&rec0, 20).unwrap_or(0) as usize;
        let text_encoding = read_u32_be(&rec0, 28).unwrap_or(65001);
        let full_name_off = read_u32_be(&rec0, 84).unwrap_or(0) as usize;
        let full_name_len = read_u32_be(&rec0, 88).unwrap_or(0) as usize;
        if let Some(end) = full_name_off.checked_add(full_name_len) {
            if let Some(slice) = rec0.get(full_name_off..end) {
                let parsed = decode_mobi_string(slice, text_encoding);
                if !parsed.is_empty() && !is_junk_title(&parsed) {
                    title = parsed;
                }
            }
        }

        let first_image_index = read_u32_be(&rec0, 108);
        let mut cover_offset: Option<u32> = None;
        let mut thumb_offset: Option<u32> = None;

        let exth_flags = read_u32_be(&rec0, 128).unwrap_or(0);
        if (exth_flags & 0x40) != 0 {
            let exth_start = 16 + header_len;
            if rec0.get(exth_start..exth_start + 4) == Some(b"EXTH") {
                let count = read_u32_be(&rec0, exth_start + 8).unwrap_or(0) as usize;
                let mut pos = exth_start + 12;
                for _ in 0..count {
                    let Some(rec_type) = read_u32_be(&rec0, pos) else {
                        break;
                    };
                    let Some(rec_len) = read_u32_be(&rec0, pos + 4) else {
                        break;
                    };
                    if rec_len < 8 {
                        break;
                    }
                    let Some(val_end) = pos.checked_add(rec_len as usize) else {
                        break;
                    };
                    let Some(val_bytes) = rec0.get(pos + 8..val_end) else {
                        break;
                    };
                    match rec_type {
                        100 if author.is_none() => {
                            let text = decode_mobi_string(val_bytes, text_encoding);
                            if !is_junk_author(&text) {
                                author = Some(text);
                            }
                        }
                        101 if publisher.is_none() => {
                            let text = decode_mobi_string(val_bytes, text_encoding);
                            if !text.is_empty() {
                                publisher = Some(text);
                            }
                        }
                        103 if description.is_none() => {
                            let text = decode_mobi_string(val_bytes, text_encoding);
                            if !text.is_empty() {
                                description = Some(text);
                            }
                        }
                        104 if isbn.is_none() => {
                            let text = decode_mobi_string(val_bytes, text_encoding);
                            if !text.is_empty() {
                                isbn = Some(text);
                            }
                        }
                        201 => cover_offset = read_u32_be(val_bytes, 0),
                        202 => thumb_offset = read_u32_be(val_bytes, 0),
                        503 => {
                            let text = decode_mobi_string(val_bytes, text_encoding);
                            if !text.is_empty() && !is_junk_title(&text) {
                                title = text;
                            }
                        }
                        _ => {}
                    }
                    pos = val_end;
                }
            }
        }

        // Extrai capa diretamente dos registros de imagem do PalmDB
        if let (Some(first_img), Some(offset)) = (first_image_index, cover_offset.or(thumb_offset))
        {
            if first_img != u32::MAX && offset != u32::MAX {
                if let Some(target_idx) = first_img.checked_add(offset) {
                    let idx = target_idx as usize;
                    if idx < record_offsets.len() {
                        let start = record_offsets[idx];
                        let end = record_offsets
                            .get(idx + 1)
                            .copied()
                            .unwrap_or(file_len)
                            .min(file_len);
                        let len = end.saturating_sub(start);
                        if len > 0 && len <= MAX_IMAGE_ENTRY_BYTES && start < end {
                            let mut img_buf = vec![0u8; len as usize];
                            if file.seek(SeekFrom::Start(start)).is_ok()
                                && file.read_exact(&mut img_buf).is_ok()
                                && looks_like_image_bytes(&img_buf)
                            {
                                cover_bytes = Some(img_buf);
                            }
                        }
                    }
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
        cover_bytes,
    })
}

/// Tabela oficial PDFDocEncoding (PDF 1.7 Annex D.2) para 0x80..=0xA0.
fn pdf_doc_encoding_byte(b: u8) -> Option<char> {
    match b {
        0x09 | 0x0A | 0x0D => Some(b as char),
        0x00..=0x1F | 0x7F => None,
        0x20..=0x7E => Some(b as char),
        0x80 => Some('\u{2022}'), // bullet
        0x81 => Some('\u{2020}'), // dagger
        0x82 => Some('\u{2021}'), // daggerdbl
        0x83 => Some('\u{2026}'), // ellipsis
        0x84 => Some('\u{2014}'), // emdash
        0x85 => Some('\u{2013}'), // endash
        0x86 => Some('\u{0192}'), // florin
        0x87 => Some('\u{2044}'), // fraction
        0x88 => Some('\u{2039}'), // guilsinglleft
        0x89 => Some('\u{203A}'), // guilsinglright
        0x8A => Some('\u{2212}'), // minus
        0x8B => Some('\u{2030}'), // perthousand
        0x8C => Some('\u{201E}'), // quotedblbase
        0x8D => Some('\u{201C}'), // quotedblleft
        0x8E => Some('\u{201D}'), // quotedblright
        0x8F => Some('\u{2018}'), // quoteleft
        0x90 => Some('\u{2019}'), // quoteright
        0x91 => Some('\u{201A}'), // quotesinglbase
        0x92 => Some('\u{2122}'), // trademark
        0x93 => Some('\u{FB01}'), // fi
        0x94 => Some('\u{FB02}'), // fl
        0x95 => Some('\u{0141}'), // Lslash
        0x96 => Some('\u{0152}'), // OE
        0x97 => Some('\u{0160}'), // Scaron
        0x98 => Some('\u{0178}'), // Ydieresis
        0x99 => Some('\u{017D}'), // Zcaron
        0x9A => Some('\u{0131}'), // dotlessi
        0x9B => Some('\u{0142}'), // lslash
        0x9C => Some('\u{0153}'), // oe
        0x9D => Some('\u{0161}'), // scaron
        0x9E => Some('\u{017E}'), // zcaron
        0x9F => None,
        0xA0 => Some('\u{20AC}'), // Euro
        0xA1..=0xFF => Some(char::from(b)),
    }
}

fn decode_utf16_bytes(bytes: &[u8], big_endian: bool) -> String {
    let mut units = Vec::with_capacity(bytes.len() / 2);
    let mut i = 0;
    while i + 1 < bytes.len() {
        let code = if big_endian {
            u16::from_be_bytes([bytes[i], bytes[i + 1]])
        } else {
            u16::from_le_bytes([bytes[i], bytes[i + 1]])
        };
        units.push(code);
        i += 2;
    }
    char::decode_utf16(units)
        .filter_map(Result::ok)
        .collect::<String>()
}

/// Decodifica bytes brutos de uma string PDF (UTF-16BE/LE com ou sem BOM, UTF-8 ou PDFDocEncoding).
fn decode_pdf_text(raw: &[u8]) -> String {
    let decoded = if raw.starts_with(&[0xFE, 0xFF]) {
        decode_utf16_bytes(&raw[2..], true)
    } else if raw.starts_with(&[0xFF, 0xFE]) {
        decode_utf16_bytes(&raw[2..], false)
    } else if raw.len() >= 4 && raw.len().is_multiple_of(2) {
        let even_zeros = raw.iter().step_by(2).filter(|&&b| b == 0).count();
        let odd_zeros = raw.iter().skip(1).step_by(2).filter(|&&b| b == 0).count();
        let half = raw.len() / 2;
        if even_zeros * 10 > half * 4 && odd_zeros * 10 < half * 2 {
            decode_utf16_bytes(raw, true)
        } else if odd_zeros * 10 > half * 4 && even_zeros * 10 < half * 2 {
            decode_utf16_bytes(raw, false)
        } else if let Ok(s) = std::str::from_utf8(raw) {
            s.strip_prefix('\u{FEFF}').unwrap_or(s).to_string()
        } else {
            raw.iter().filter_map(|&b| pdf_doc_encoding_byte(b)).collect()
        }
    } else if let Ok(s) = std::str::from_utf8(raw) {
        if !s.contains('\0') {
            s.strip_prefix('\u{FEFF}').unwrap_or(s).to_string()
        } else {
            raw.iter().filter_map(|&b| pdf_doc_encoding_byte(b)).collect()
        }
    } else {
        raw.iter().filter_map(|&b| pdf_doc_encoding_byte(b)).collect()
    };

    sanitize_metadata_string(&decoded)
}

fn is_pdf_whitespace(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'\x00' | b'\x0C')
}

fn parse_pdf_literal_string(bytes: &[u8], start: usize) -> Option<Vec<u8>> {
    if bytes.get(start) != Some(&b'(') {
        return None;
    }
    let mut out = Vec::new();
    let mut depth = 1usize;
    let mut i = start + 1;

    while i < bytes.len() {
        let b = bytes[i];
        match b {
            b'\\' => {
                i += 1;
                let Some(&esc) = bytes.get(i) else { break };
                match esc {
                    b'n' => out.push(b'\n'),
                    b'r' => out.push(b'\r'),
                    b't' => out.push(b'\t'),
                    b'b' => out.push(0x08),
                    b'f' => out.push(0x0C),
                    b'(' => out.push(b'('),
                    b')' => out.push(b')'),
                    b'\\' => out.push(b'\\'),
                    b'\r' => {
                        if bytes.get(i + 1) == Some(&b'\n') {
                            i += 1;
                        }
                    }
                    b'\n' => {}
                    b'0'..=b'7' => {
                        let mut val = (esc - b'0') as u16;
                        for _ in 0..2 {
                            if let Some(&d) = bytes.get(i + 1) {
                                if (b'0'..=b'7').contains(&d) {
                                    val = (val << 3) | (d - b'0') as u16;
                                    i += 1;
                                } else {
                                    break;
                                }
                            } else {
                                break;
                            }
                        }
                        out.push((val & 0xFF) as u8);
                    }
                    other => out.push(other),
                }
            }
            b'(' => {
                depth += 1;
                out.push(b'(');
            }
            b')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(out);
                }
                out.push(b')');
            }
            other => out.push(other),
        }
        i += 1;
    }

    None
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn parse_pdf_hex_string(bytes: &[u8], start: usize) -> Option<Vec<u8>> {
    if bytes.get(start) != Some(&b'<') || bytes.get(start + 1) == Some(&b'<') {
        return None;
    }
    let mut out = Vec::new();
    let mut high: Option<u8> = None;
    let mut i = start + 1;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'>' {
            if let Some(h) = high {
                out.push(h << 4);
            }
            return Some(out);
        }
        if is_pdf_whitespace(b) {
            i += 1;
            continue;
        }
        let nibble = hex_nibble(b)?;
        match high {
            None => high = Some(nibble),
            Some(h) => {
                out.push((h << 4) | nibble);
                high = None;
            }
        }
        i += 1;
    }

    None
}

/// Busca todas as ocorrências válidas de uma chave PDF (ex.: `b"/Title"` ou `b"/Author"`),
/// retornando os textos decodificados em ordem de aparição no buffer.
fn find_pdf_info_values(buf: &[u8], key: &[u8]) -> Vec<String> {
    let mut results = Vec::new();
    if key.is_empty() || buf.len() < key.len() {
        return results;
    }

    let mut pos = 0usize;
    while pos + key.len() <= buf.len() {
        let Some(rel) = buf[pos..].windows(key.len()).position(|w| w == key) else {
            break;
        };
        let key_start = pos + rel;
        let mut cursor = key_start + key.len();

        // Garante que não é prefixo de outro nome PDF (ex.: /TitleFont)
        let Some(&next) = buf.get(cursor) else {
            break;
        };
        if !is_pdf_whitespace(next) && next != b'(' && next != b'<' {
            pos = cursor;
            continue;
        }

        while cursor < buf.len() && is_pdf_whitespace(buf[cursor]) {
            cursor += 1;
        }

        let raw_opt = match buf.get(cursor) {
            Some(b'(') => parse_pdf_literal_string(buf, cursor),
            Some(b'<') => parse_pdf_hex_string(buf, cursor),
            _ => None, // ignora referências indiretas "12 0 R" ou outros tokens
        };

        if let Some(raw) = raw_opt {
            let text = decode_pdf_text(&raw);
            if !text.is_empty() {
                results.push(text);
            }
        }
        pos = key_start + key.len();
    }

    results
}

fn extract_xmp_rdf_value(xmp_xml: &str, tag_local: &str) -> Option<String> {
    let mut reader = Reader::from_str(xmp_xml);
    reader.config_mut().trim_text(true);
    let mut in_target = false;
    let mut in_li = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                if local == tag_local {
                    in_target = true;
                } else if in_target && local == "li" {
                    in_li = true;
                }
            }
            Ok(Event::Text(e)) if in_target && in_li => {
                let text = sanitize_metadata_string(e.as_ref());
                if !text.is_empty() {
                    return Some(text);
                }
            }
            Ok(Event::End(e)) => {
                let local = e.name().as_ref().rsplit(':').next().unwrap_or("").to_lowercase();
                if local == "li" {
                    in_li = false;
                } else if local == tag_local {
                    in_target = false;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    None
}

fn extract_xmp_metadata(buf: &[u8]) -> (Option<String>, Option<String>) {
    const START_TAG: &[u8] = b"<x:xmpmeta";
    const END_TAG: &[u8] = b"</x:xmpmeta>";

    let mut pos = 0usize;
    let mut last_title = None;
    let mut last_author = None;

    while pos + START_TAG.len() <= buf.len() {
        let Some(rel_start) = buf[pos..]
            .windows(START_TAG.len())
            .position(|w| w == START_TAG)
        else {
            break;
        };
        let start = pos + rel_start;
        let Some(rel_end) = buf[start..]
            .windows(END_TAG.len())
            .position(|w| w == END_TAG)
        else {
            break;
        };
        let end = start + rel_end + END_TAG.len();
        if end - start <= 256 * 1024 {
            let xml = String::from_utf8_lossy(&buf[start..end]);
            if let Some(t) = extract_xmp_rdf_value(&xml, "title") {
                if !is_junk_title(&t) {
                    last_title = Some(t);
                }
            }
            if let Some(a) = extract_xmp_rdf_value(&xml, "creator") {
                if !is_junk_author(&a) {
                    last_author = Some(a);
                }
            }
        }
        pos = end;
    }

    (last_title, last_author)
}

fn extract_pdf_from_file(mut file: File, display_name: &str) -> Result<ExtractedMetadata, MetadataError> {
    let mut head = [0u8; 5];
    let n = file.read(&mut head).map_err(|e| MetadataError::Io(e.to_string()))?;
    if n < 5 || &head != b"%PDF-" {
        return Err(MetadataError::Corrupted(
            "Assinatura PDF (%PDF-) ausente ou arquivo corrompido.".to_string(),
        ));
    }

    const WINDOW: u64 = 256 * 1024;
    let file_len = file.seek(SeekFrom::End(0)).unwrap_or(0);
    let mut buf = Vec::new();
    file.seek(SeekFrom::Start(0)).ok();

    if file_len <= WINDOW * 2 {
        file.by_ref().take(WINDOW * 2).read_to_end(&mut buf).ok();
    } else {
        file.by_ref().take(WINDOW).read_to_end(&mut buf).ok();
        // Separador para evitar emendar tokens falsamente entre início e fim
        buf.extend_from_slice(b"\n");
        let tail_start = file_len.saturating_sub(WINDOW);
        file.seek(SeekFrom::Start(tail_start)).ok();
        file.by_ref().take(WINDOW).read_to_end(&mut buf).ok();
    }

    // Preferir a última ocorrência válida (revisões incrementais de PDF ficam mais perto do final)
    let info_title = find_pdf_info_values(&buf, b"/Title")
        .into_iter()
        .rev()
        .find(|t| !is_junk_title(t));
    let info_author = find_pdf_info_values(&buf, b"/Author")
        .into_iter()
        .rev()
        .find(|a| !is_junk_author(a));

    let (xmp_title, xmp_author) = if info_title.is_none() || info_author.is_none() {
        extract_xmp_metadata(&buf)
    } else {
        (None, None)
    };

    let title = info_title
        .or(xmp_title)
        .unwrap_or_else(|| clean_filename_title(display_name));
    let author = info_author.or(xmp_author);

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

fn extract_txt_from_file(mut file: File, display_name: &str) -> Result<ExtractedMetadata, MetadataError> {
    let size = file
        .seek(SeekFrom::End(0))
        .map_err(|e| MetadataError::Io(e.to_string()))?;
    let est_pages = ((size / 2200).max(1)).min(i32::MAX as u64) as i32;

    Ok(ExtractedMetadata {
        title: clean_filename_title(display_name),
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

    fn encode_utf16be_pdf_literal(s: &str) -> Vec<u8> {
        let mut out = vec![b'(', 0xFE, 0xFF];
        for unit in s.encode_utf16() {
            for b in unit.to_be_bytes() {
                match b {
                    b'(' | b')' | b'\\' => {
                        out.push(b'\\');
                        out.push(b);
                    }
                    _ => out.push(b),
                }
            }
        }
        out.push(b')');
        out
    }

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
        assert_eq!(
            meta.cover_bytes.as_deref(),
            Some(b"PNG_COVER_BYTES".as_slice())
        );
    }

    #[test]
    fn epub_cover_falls_back_to_manifest_image() {
        let dir = tempfile::tempdir().expect("tempdir");
        let epub = dir.path().join("fallback.epub");
        let f = File::create(&epub).unwrap();
        let mut z = ZipWriter::new(f);
        let opts = SimpleFileOptions::default();
        z.start_file("mimetype", opts).unwrap();
        z.write_all(b"application/epub+zip").unwrap();
        z.start_file("META-INF/container.xml", opts).unwrap();
        z.write_all(br#"<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>"#).unwrap();
        z.start_file("content.opf", opts).unwrap();
        z.write_all(
            br#"<package><metadata><dc:title>Sem Meta Cover</dc:title></metadata>
            <manifest>
                <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
                <item id="img1" href="images/minha_capa.jpg" media-type="image/jpeg"/>
            </manifest><spine><itemref idref="ch1"/></spine></package>"#,
        ).unwrap();
        z.start_file("images/minha_capa.jpg", opts).unwrap();
        z.write_all(b"JPG_FALLBACK").unwrap();
        z.finish().unwrap();

        let meta = extract_book_metadata(&epub, "epub").expect("epub fallback");
        assert_eq!(meta.cover_bytes.as_deref(), Some(b"JPG_FALLBACK".as_slice()));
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

    #[test]
    fn decodes_pdf_utf16be_with_escaped_parens_and_author() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pdf = dir.path().join("caixa_preta.pdf");
        let mut content = b"%PDF-1.7\n1 0 obj\n<< /Title ".to_vec();
        content.extend_from_slice(&encode_utf16be_pdf_literal("Aurora (Ciclo 1)"));
        content.extend_from_slice(b" /Author ");
        content.extend_from_slice(&encode_utf16be_pdf_literal("Rafael Weschenfelder"));
        content.extend_from_slice(b" >>\nendobj\n%%EOF");
        std::fs::write(&pdf, content).unwrap();

        let meta = extract_book_metadata(&pdf, "pdf").expect("pdf utf16be");
        assert_eq!(meta.title, "Aurora (Ciclo 1)");
        assert_eq!(meta.author.as_deref(), Some("Rafael Weschenfelder"));
    }

    #[test]
    fn decodes_pdf_doc_encoding_and_hex_strings() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pdf = dir.path().join("cadaver.pdf");
        // 0xE1 em PDFDocEncoding = 'á'
        let mut content = b"%PDF-1.4\n<< /Title (Um Cad\xE1ver Ouve R\xE1dio) /Author (Marcos Rey) >>\n%%EOF".to_vec();
        std::fs::write(&pdf, &content).unwrap();

        let meta = extract_book_metadata(&pdf, "pdf").expect("pdf doc encoding");
        assert_eq!(meta.title, "Um Cadáver Ouve Rádio");
        assert_eq!(meta.author.as_deref(), Some("Marcos Rey"));

        // Hex UTF-16BE string: <FEFF004F006C00E1> = "Olá"
        let pdf_hex = dir.path().join("hex.pdf");
        content = b"%PDF-1.5\n<< /Title <FEFF004F006C00E1> /Author <FEFF004A006F00E3006F> >>\n%%EOF".to_vec();
        std::fs::write(&pdf_hex, content).unwrap();

        let meta_hex = extract_book_metadata(&pdf_hex, "pdf").expect("pdf hex");
        assert_eq!(meta_hex.title, "Olá");
        assert_eq!(meta_hex.author.as_deref(), Some("João"));
    }

    #[test]
    fn filters_junk_pdf_metadata_and_falls_back_to_filename() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pdf = dir.path().join("Quincas_Berro_Dagua.pdf");
        let content = b"%PDF-1.4\n<< /Title (Microsoft Word - Amado, Jorge - A morte.doc) /Author (A) >>\n%%EOF";
        std::fs::write(&pdf, content).unwrap();

        let meta = extract_book_metadata(&pdf, "pdf").expect("pdf junk");
        assert_eq!(meta.title, "Quincas Berro Dagua");
        assert!(meta.author.is_none());
    }

    #[test]
    fn falls_back_to_xmp_when_info_is_missing_or_junk() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pdf = dir.path().join("xmp.pdf");
        let content = br#"%PDF-1.7
<< /Title (Untitled) /Author (Admin) >>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <rdf:Description>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Depois da Caixa Preta</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>Rafael Weschenfelder</rdf:li></rdf:Seq></dc:creator>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
%%EOF"#;
        std::fs::write(&pdf, content).unwrap();

        let meta = extract_book_metadata(&pdf, "pdf").expect("pdf xmp");
        assert_eq!(meta.title, "Depois da Caixa Preta");
        assert_eq!(meta.author.as_deref(), Some("Rafael Weschenfelder"));
    }

    #[test]
    fn clean_filename_title_works() {
        assert_eq!(
            clean_filename_title("A_Hora_da__Estrela.pdf"),
            "A Hora da Estrela"
        );
    }
}
