use std::cmp::Ordering;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use sevenz_rust2::ArchiveReader as SevenZReader;
use thiserror::Error;
use zip::ZipArchive;

use crate::security::archive_guard::{
    read_bounded, validate_entry_path, validate_entry_size, ArchiveGuardError, MAX_IMAGE_ENTRY_BYTES,
};

#[derive(Debug, Error)]
pub enum ComicError {
    #[error("Erro de segurança ao ler arquivo: {0}")]
    Guard(#[from] ArchiveGuardError),
    #[error("Erro de E/S: {0}")]
    Io(#[from] std::io::Error),
    #[error("Erro ao ler CBZ (ZIP): {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("Erro ao ler CB7 (7z): {0}")]
    SevenZ(String),
    #[error("Erro ao ler CBR (RAR): {0}")]
    Rar(String),
    #[error("Formato de HQ/mangá não suportado: {0}")]
    UnsupportedFormat(String),
    #[error("Índice de página inválido: {index} (total: {total})")]
    PageOutOfBounds { index: usize, total: usize },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicInfo {
    pub title: Option<String>,
    pub series: Option<String>,
    pub number: Option<String>,
    pub writer: Option<String>,
    pub is_manga: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicChapter {
    pub title: String,
    pub start_page: usize,
    pub page_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicMetadata {
    pub format: String,
    pub page_count: usize,
    pub page_names: Vec<String>,
    pub info: Option<ComicInfo>,
    #[serde(default)]
    pub chapters: Vec<ComicChapter>,
}

pub fn is_image_entry(name: &str) -> bool {
    let lower = name.to_lowercase();
    if lower.contains("__macosx/") || lower.ends_with('/') {
        return false;
    }
    let ext = Path::new(&lower)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    matches!(ext, "jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" | "bmp")
}

pub fn mime_for_image_name(name: &str) -> &'static str {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

/// Ordenação natural para nomes de página ("page2.jpg" vem antes de "page10.jpg").
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let a_bytes = a.as_bytes();
    let b_bytes = b.as_bytes();
    let (mut i, mut j) = (0usize, 0usize);

    while i < a_bytes.len() && j < b_bytes.len() {
        let ca = a_bytes[i];
        let cb = b_bytes[j];

        if ca.is_ascii_digit() && cb.is_ascii_digit() {
            let start_a = i;
            while i < a_bytes.len() && a_bytes[i].is_ascii_digit() {
                i += 1;
            }
            let start_b = j;
            while j < b_bytes.len() && b_bytes[j].is_ascii_digit() {
                j += 1;
            }

            let num_a = a[start_a..i].trim_start_matches('0');
            let num_b = b[start_b..j].trim_start_matches('0');

            match num_a.len().cmp(&num_b.len()) {
                Ordering::Equal => match num_a.cmp(num_b) {
                    Ordering::Equal => {
                        let len_cmp = (i - start_a).cmp(&(j - start_b));
                        if len_cmp != Ordering::Equal {
                            return len_cmp;
                        }
                    }
                    other => return other,
                },
                other => return other,
            }
        } else {
            let la = ca.to_ascii_lowercase();
            let lb = cb.to_ascii_lowercase();
            if la != lb {
                return la.cmp(&lb);
            }
            i += 1;
            j += 1;
        }
    }

    a_bytes.len().cmp(&b_bytes.len())
}

/// Extrai metadados básicos de `ComicInfo.xml` (incluindo detecção automática de mangá).
pub fn parse_comic_info_xml(xml: &str) -> ComicInfo {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut current_tag = String::new();
    let mut info = ComicInfo {
        title: None,
        series: None,
        number: None,
        writer: None,
        is_manga: false,
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                current_tag = e.name().as_ref().to_lowercase();
            }
            Ok(Event::Text(e)) => {
                let text = e.as_ref().trim().to_string();
                if text.is_empty() {
                    continue;
                }
                match current_tag.as_str() {
                    "title" => info.title = Some(text),
                    "series" => info.series = Some(text),
                    "number" => info.number = Some(text),
                    "writer" => info.writer = Some(text),
                    "manga" => {
                        let lower = text.to_lowercase();
                        info.is_manga = lower == "yes" || lower == "yesandrighttoleft";
                    }
                    _ => {}
                }
            }
            Ok(Event::End(_)) => {
                current_tag.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    info
}

/// Detecta o tipo real de arquivo compactado pelos magic bytes,
/// evitando falhas quando a extensão está incorreta (ex.: ZIP renomeado para .cbr).
pub fn detect_archive_kind(file: &mut File) -> Option<&'static str> {
    let mut header = [0u8; 8];
    let n = file.read(&mut header).ok()?;
    let _ = file.seek(SeekFrom::Start(0));
    let slice = &header[..n];

    if slice.len() >= 4
        && (slice.starts_with(b"PK\x03\x04")
            || slice.starts_with(b"PK\x05\x06")
            || slice.starts_with(b"PK\x07\x08"))
    {
        return Some("cbz");
    }
    if slice.len() >= 6 && slice.starts_with(b"Rar!\x1A\x07") {
        return Some("cbr");
    }
    if slice.len() >= 6 && slice.starts_with(b"7z\xBC\xAF\x27\x1C") {
        return Some("cb7");
    }
    None
}

pub fn inspect_comic_archive(path: &Path, format: &str) -> Result<ComicMetadata, ComicError> {
    let file = File::open(path)?;
    inspect_comic_from_file(file, format)
}

pub fn inspect_comic_from_file(mut file: File, format: &str) -> Result<ComicMetadata, ComicError> {
    let detected = detect_archive_kind(&mut file);
    let _ = file.seek(SeekFrom::Start(0));
    let effective = detected.unwrap_or(format);
    match effective.to_lowercase().as_str() {
        "cbz" => inspect_cbz_file(file),
        "cb7" => inspect_cb7_file(file),
        "cbr" => inspect_cbr_file(file),
        other => Err(ComicError::UnsupportedFormat(other.to_string())),
    }
}

pub fn extract_comic_page(
    path: &Path,
    format: &str,
    page_index: usize,
) -> Result<(String, Vec<u8>), ComicError> {
    let file = File::open(path)?;
    extract_comic_page_from_file(file, format, page_index)
}

pub fn extract_comic_page_from_file(
    mut file: File,
    format: &str,
    page_index: usize,
) -> Result<(String, Vec<u8>), ComicError> {
    let detected = detect_archive_kind(&mut file);
    let _ = file.seek(SeekFrom::Start(0));
    let effective = detected.unwrap_or(format);
    match effective.to_lowercase().as_str() {
        "cbz" => extract_cbz_page_file(file, page_index),
        "cb7" => extract_cb7_page_file(file, page_index),
        "cbr" => extract_cbr_page_file(file, page_index),
        other => Err(ComicError::UnsupportedFormat(other.to_string())),
    }
}

fn inspect_cbz_file(file: File) -> Result<ComicMetadata, ComicError> {
    let mut archive = ZipArchive::new(file)?;
    let mut page_names = Vec::new();
    let mut comic_info = None;

    for idx in 0..archive.len() {
        let mut entry = archive.by_index(idx)?;
        let raw_name = entry.name()?.to_string();
        if entry.is_dir() {
            continue;
        }
        let safe_name = validate_entry_path(&raw_name)?;
        if safe_name.eq_ignore_ascii_case("comicinfo.xml")
            || safe_name.to_lowercase().ends_with("/comicinfo.xml")
        {
            if let Ok(bytes) = read_bounded(&mut entry, &safe_name, 2 * 1024 * 1024) {
                let xml = String::from_utf8_lossy(&bytes);
                comic_info = Some(parse_comic_info_xml(&xml));
            }
            continue;
        }
        if is_image_entry(&safe_name) {
            page_names.push(safe_name);
        }
    }

    page_names.sort_by(|a, b| natural_cmp(a, b));
    Ok(ComicMetadata {
        format: "cbz".to_string(),
        page_count: page_names.len(),
        page_names,
        info: comic_info,
        chapters: Vec::new(),
    })
}

fn extract_cbz_page_file(file: File, page_index: usize) -> Result<(String, Vec<u8>), ComicError> {
    let mut archive = ZipArchive::new(file)?;
    let mut pages: Vec<(usize, String)> = Vec::new();

    for idx in 0..archive.len() {
        let entry = archive.by_index(idx)?;
        if entry.is_dir() {
            continue;
        }
        let safe_name = validate_entry_path(entry.name()?.as_ref())?;
        if is_image_entry(&safe_name) {
            pages.push((idx, safe_name));
        }
    }

    pages.sort_by(|a, b| natural_cmp(&a.1, &b.1));
    let (target_idx, target_name) = pages.get(page_index).ok_or(ComicError::PageOutOfBounds {
        index: page_index,
        total: pages.len(),
    })?;

    let mut entry = archive.by_index(*target_idx)?;
    validate_entry_size(
        target_name,
        entry.compressed_size(),
        entry.size(),
        MAX_IMAGE_ENTRY_BYTES,
    )?;
    let bytes = read_bounded(&mut entry, target_name, MAX_IMAGE_ENTRY_BYTES)?;
    Ok((mime_for_image_name(target_name).to_string(), bytes))
}

fn inspect_cb7_file(file: File) -> Result<ComicMetadata, ComicError> {
    let mut reader = SevenZReader::new(file, sevenz_rust2::Password::empty())
        .map_err(|e| ComicError::SevenZ(e.to_string()))?;
    let mut page_names = Vec::new();
    let mut comic_info = None;

    for file_entry in reader.archive().files.clone() {
        if file_entry.is_directory() {
            continue;
        }
        let safe_name = validate_entry_path(file_entry.name())?;
        if safe_name.eq_ignore_ascii_case("comicinfo.xml")
            || safe_name.to_lowercase().ends_with("/comicinfo.xml")
        {
            if let Ok(bytes) = reader.read_file(file_entry.name()) {
                let xml = String::from_utf8_lossy(&bytes);
                comic_info = Some(parse_comic_info_xml(&xml));
            }
            continue;
        }
        if is_image_entry(&safe_name) {
            page_names.push(safe_name);
        }
    }

    page_names.sort_by(|a, b| natural_cmp(a, b));
    Ok(ComicMetadata {
        format: "cb7".to_string(),
        page_count: page_names.len(),
        page_names,
        info: comic_info,
        chapters: Vec::new(),
    })
}

fn extract_cb7_page_file(file: File, page_index: usize) -> Result<(String, Vec<u8>), ComicError> {
    let mut reader = SevenZReader::new(file, sevenz_rust2::Password::empty())
        .map_err(|e| ComicError::SevenZ(e.to_string()))?;

    let mut pages: Vec<(String, String, u64, u64)> = Vec::new();
    for entry in &reader.archive().files {
        if entry.is_directory() {
            continue;
        }
        let safe_name = validate_entry_path(entry.name())?;
        if is_image_entry(&safe_name) {
            pages.push((
                entry.name().to_string(),
                safe_name,
                entry.compressed_size,
                entry.size,
            ));
        }
    }

    pages.sort_by(|a, b| natural_cmp(&a.1, &b.1));
    let (raw_name, safe_name, compressed, size) =
        pages.get(page_index).ok_or(ComicError::PageOutOfBounds {
            index: page_index,
            total: pages.len(),
        })?;

    validate_entry_size(safe_name, *compressed, *size, MAX_IMAGE_ENTRY_BYTES)?;

    let bytes = reader
        .read_file(raw_name)
        .map_err(|e| ComicError::SevenZ(e.to_string()))?;
    if bytes.len() as u64 > MAX_IMAGE_ENTRY_BYTES {
        return Err(ComicError::Guard(ArchiveGuardError::EntryTooLarge {
            entry: raw_name.clone(),
            actual: bytes.len() as u64,
            limit: MAX_IMAGE_ENTRY_BYTES,
        }));
    }

    Ok((mime_for_image_name(safe_name).to_string(), bytes))
}

fn inspect_cbr_file(file: File) -> Result<ComicMetadata, ComicError> {
    let archive = rars::ArchiveReader::read_reader(file).map_err(|e| ComicError::Rar(e.to_string()))?;
    let mut page_names = Vec::new();
    let mut comic_info = None;

    for (index, member) in archive.members().enumerate() {
        if !member.meta.has_payload() {
            continue;
        }
        let raw_name = String::from_utf8_lossy(&member.meta.name).to_string();
        let safe_name = validate_entry_path(&raw_name)?;
        if safe_name.eq_ignore_ascii_case("comicinfo.xml")
            || safe_name.to_lowercase().ends_with("/comicinfo.xml")
        {
            if let Ok(mut reader) = archive.open_member(index, rars::ArchiveReadOptions::default()) {
                if let Ok(bytes) = read_bounded(&mut reader, &safe_name, 2 * 1024 * 1024) {
                    let xml = String::from_utf8_lossy(&bytes);
                    comic_info = Some(parse_comic_info_xml(&xml));
                }
            }
            continue;
        }
        if is_image_entry(&safe_name) {
            page_names.push(safe_name);
        }
    }

    page_names.sort_by(|a, b| natural_cmp(a, b));
    Ok(ComicMetadata {
        format: "cbr".to_string(),
        page_count: page_names.len(),
        page_names,
        info: comic_info,
        chapters: Vec::new(),
    })
}

fn extract_cbr_page_file(file: File, page_index: usize) -> Result<(String, Vec<u8>), ComicError> {
    let archive = rars::ArchiveReader::read_reader(file).map_err(|e| ComicError::Rar(e.to_string()))?;
    let mut pages: Vec<(usize, String, u64, u64)> = Vec::new();

    for (index, member) in archive.members().enumerate() {
        if !member.meta.has_payload() {
            continue;
        }
        let raw_name = String::from_utf8_lossy(&member.meta.name).to_string();
        let safe_name = validate_entry_path(&raw_name)?;
        if is_image_entry(&safe_name) {
            pages.push((
                index,
                safe_name,
                member.meta.packed_size,
                member.meta.unpacked_size,
            ));
        }
    }

    pages.sort_by(|a, b| natural_cmp(&a.1, &b.1));
    let (member_idx, target_name, packed, unpacked) =
        pages.get(page_index).ok_or(ComicError::PageOutOfBounds {
            index: page_index,
            total: pages.len(),
        })?;

    validate_entry_size(target_name, *packed, *unpacked, MAX_IMAGE_ENTRY_BYTES)?;

    let mut reader = archive
        .open_member(*member_idx, rars::ArchiveReadOptions::default())
        .map_err(|e| ComicError::Rar(e.to_string()))?;
    let bounded = read_bounded(&mut reader, target_name, MAX_IMAGE_ENTRY_BYTES)?;

    Ok((mime_for_image_name(target_name).to_string(), bounded))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn natural_sorting_orders_comic_pages_correctly() {
        let mut pages = vec!["page10.jpg", "page2.jpg", "page1.jpg", "page03.jpg"];
        pages.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(pages, vec!["page1.jpg", "page2.jpg", "page03.jpg", "page10.jpg"]);
    }

    #[test]
    fn parses_comic_info_manga_flag() {
        let xml = r#"<ComicInfo><Series>Vagabond</Series><Number>1</Number><Manga>YesAndRightToLeft</Manga></ComicInfo>"#;
        let info = parse_comic_info_xml(xml);
        assert_eq!(info.series.as_deref(), Some("Vagabond"));
        assert_eq!(info.number.as_deref(), Some("1"));
        assert!(info.is_manga);
    }

    #[test]
    fn inspects_and_extracts_cbz_pages_in_natural_order() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cbz_path = dir.path().join("sample.cbz");
        let file = File::create(&cbz_path).expect("create cbz");
        let mut writer = zip::ZipWriter::new(file);
        let opts = SimpleFileOptions::default();

        writer.start_file("page10.png", opts).unwrap();
        writer.write_all(b"PAGE10").unwrap();
        writer.start_file("page2.png", opts).unwrap();
        writer.write_all(b"PAGE2").unwrap();
        writer.start_file("ComicInfo.xml", opts).unwrap();
        writer
            .write_all(b"<ComicInfo><Title>Teste HQ</Title><Manga>Yes</Manga></ComicInfo>")
            .unwrap();
        writer.start_file("__MACOSX/._page2.png", opts).unwrap();
        writer.write_all(b"JUNK").unwrap();
        writer.finish().unwrap();

        let meta = inspect_comic_archive(&cbz_path, "cbz").expect("inspect");
        assert_eq!(meta.page_count, 2);
        assert_eq!(meta.page_names, vec!["page2.png", "page10.png"]);
        assert!(meta.info.expect("comic info").is_manga);

        let (mime, data) = extract_comic_page(&cbz_path, "cbz", 0).expect("extract page 0");
        assert_eq!(mime, "image/png");
        assert_eq!(data, b"PAGE2");
    }

    #[test]
    fn inspects_and_extracts_cb7_archive() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src_dir = dir.path().join("src");
        std::fs::create_dir_all(&src_dir).expect("mkdir src");
        std::fs::write(src_dir.join("001.png"), b"CB7_PAGE1").expect("write p1");
        std::fs::write(src_dir.join("002.jpg"), b"CB7_PAGE2").expect("write p2");

        let cb7_path = dir.path().join("sample.cb7");
        sevenz_rust2::compress_to_path(&src_dir, &cb7_path).expect("compress cb7");

        let meta = inspect_comic_archive(&cb7_path, "cb7").expect("inspect cb7");
        assert_eq!(meta.page_count, 2);

        let (mime, data) = extract_comic_page(&cb7_path, "cb7", 1).expect("extract cb7 p2");
        assert_eq!(mime, "image/jpeg");
        assert_eq!(data, b"CB7_PAGE2");
    }

    #[test]
    fn inspects_and_extracts_cbr_rar5_solid_archive() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cbr_path = dir.path().join("sample.cbr");

        let mut builder = rars::Builder::new(rars::ArchiveVersion::Rar50).solid(true);
        builder
            .add_bytes(b"page10.png".to_vec(), b"CBR_PAGE10".to_vec(), None, None)
            .expect("add page10");
        builder
            .add_bytes(b"page2.jpg".to_vec(), b"CBR_PAGE2".to_vec(), None, None)
            .expect("add page2");
        builder
            .add_bytes(
                b"ComicInfo.xml".to_vec(),
                b"<ComicInfo><Title>Manga RAR5</Title><Manga>YesAndRightToLeft</Manga></ComicInfo>".to_vec(),
                None,
                None,
            )
            .expect("add comicinfo");

        builder
            .write_to_path(&cbr_path, None)
            .expect("build rar5 solid");

        let meta = inspect_comic_archive(&cbr_path, "cbr").expect("inspect cbr");
        assert_eq!(meta.page_count, 2);
        assert_eq!(meta.page_names, vec!["page2.jpg", "page10.png"]);
        let info = meta.info.expect("comic info");
        assert_eq!(info.title.as_deref(), Some("Manga RAR5"));
        assert!(info.is_manga);

        let (mime, data) = extract_comic_page(&cbr_path, "cbr", 1).expect("extract page 1");
        assert_eq!(mime, "image/png");
        assert_eq!(data, b"CBR_PAGE10");
    }

    #[test]
    fn detects_archive_format_by_magic_bytes_when_extension_is_wrong() {
        let dir = tempfile::tempdir().expect("tempdir");

        // 1) ZIP renomeado para .cbr
        let fake_cbr = dir.path().join("misnamed_zip.cbr");
        {
            let file = File::create(&fake_cbr).expect("create fake cbr");
            let mut writer = zip::ZipWriter::new(file);
            let opts = SimpleFileOptions::default();
            writer.start_file("001.png", opts).unwrap();
            writer.write_all(b"ZIP_AS_CBR").unwrap();
            writer.finish().unwrap();
        }
        let meta_zip = inspect_comic_archive(&fake_cbr, "cbr").expect("inspect zip as cbr");
        assert_eq!(meta_zip.format, "cbz");
        assert_eq!(meta_zip.page_count, 1);
        let (_, zip_bytes) = extract_comic_page(&fake_cbr, "cbr", 0).expect("extract zip as cbr");
        assert_eq!(zip_bytes, b"ZIP_AS_CBR");

        // 2) 7z renomeado para .cbr
        let src_dir = dir.path().join("src_7z");
        std::fs::create_dir_all(&src_dir).expect("mkdir src_7z");
        std::fs::write(src_dir.join("001.jpg"), b"SEVENZ_AS_CBR").expect("write 7z");
        let fake_cb7 = dir.path().join("misnamed_7z.cbr");
        sevenz_rust2::compress_to_path(&src_dir, &fake_cb7).expect("compress fake cb7");
        let meta_7z = inspect_comic_archive(&fake_cb7, "cbr").expect("inspect 7z as cbr");
        assert_eq!(meta_7z.format, "cb7");
        let (_, bytes_7z) = extract_comic_page(&fake_cb7, "cbr", 0).expect("extract 7z as cbr");
        assert_eq!(bytes_7z, b"SEVENZ_AS_CBR");

        // 3) RAR5 renomeado para .cbz
        let fake_cbz = dir.path().join("misnamed_rar.cbz");
        let mut builder = rars::Builder::new(rars::ArchiveVersion::Rar50).solid(false);
        builder
            .add_bytes(b"001.png".to_vec(), b"RAR_AS_CBZ".to_vec(), None, None)
            .expect("add rar");
        builder.write_to_path(&fake_cbz, None).expect("write rar");
        let meta_rar = inspect_comic_archive(&fake_cbz, "cbz").expect("inspect rar as cbz");
        assert_eq!(meta_rar.format, "cbr");
        let (_, bytes_rar) = extract_comic_page(&fake_cbz, "cbz", 0).expect("extract rar as cbz");
        assert_eq!(bytes_rar, b"RAR_AS_CBZ");
    }
}
