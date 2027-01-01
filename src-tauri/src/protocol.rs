use std::io::{Read, Seek, SeekFrom};
use std::sync::Arc;

use http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    ACCESS_CONTROL_EXPOSE_HEADERS, ACCEPT_RANGES, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_RANGE,
    CONTENT_SECURITY_POLICY, CONTENT_TYPE,
};
use http::{Method, Request, Response, StatusCode};
use http_range::HttpRange;
use percent_encoding::percent_decode_str;
use tauri::AppHandle;
use zip::ZipArchive;

use crate::cache::covers::CoverSize;

use crate::formats::comic::{extract_comic_page_from_file, mime_for_image_name};
use crate::fs_platform::open_source_file;
use crate::security::archive_guard::{
    read_bounded, validate_entry_path, validate_entry_size, MAX_IMAGE_ENTRY_BYTES,
    MAX_TEXT_ENTRY_BYTES,
};
use crate::security::html_sanitizer::{sanitize_css, sanitize_markup};
use crate::AppState;

const EPUB_STRICT_CSP: &str = "default-src 'none'; img-src book: http://book.localhost data: blob:; style-src book: http://book.localhost 'unsafe-inline'; font-src book: http://book.localhost data: http://tauri.localhost https://tauri.localhost tauri: http://localhost:1420; script-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none';";

fn with_cors(mut builder: http::response::Builder) -> http::response::Builder {
    builder = builder
        .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .header(
            ACCESS_CONTROL_EXPOSE_HEADERS,
            "Accept-Ranges, Content-Range, Content-Length, X-Leitor-File-Size, X-Leitor-Sanitized",
        );
    builder
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    with_cors(Response::builder())
        .status(status)
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn mime_for_epub_entry(path: &str) -> &'static str {
    let lower = path.to_lowercase();
    if lower.ends_with(".xhtml") {
        "application/xhtml+xml; charset=utf-8"
    } else if lower.ends_with(".html") || lower.ends_with(".htm") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".xml") || lower.ends_with(".opf") {
        "application/xml; charset=utf-8"
    } else if lower.ends_with(".ncx") {
        "application/x-dtbncx+xml; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml; charset=utf-8"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".avif") {
        "image/avif"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if lower.ends_with(".woff") {
        "font/woff"
    } else if lower.ends_with(".otf") {
        "font/otf"
    } else if lower.ends_with(".ttf") {
        "font/ttf"
    } else if lower.ends_with(".smil") {
        "application/smil+xml; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

fn is_markup_entry(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".xhtml")
        || lower.ends_with(".html")
        || lower.ends_with(".htm")
        || lower.ends_with(".svg")
}

fn mime_for_raw_format(format: &str) -> &'static str {
    match format {
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "cbz" => "application/vnd.comicbook+zip",
        "cbr" => "application/vnd.comicbook-rar",
        "cb7" => "application/x-cb7",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Roteador do protocolo assíncrono `book://`.
/// Todas as rotas exigem um `book_id` opaco registrado no SQLite — nunca aceita paths crus.
pub fn handle_book_request(
    app: AppHandle,
    state: Arc<AppState>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    if request.method() == Method::OPTIONS {
        return with_cors(Response::builder())
            .status(StatusCode::NO_CONTENT)
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let raw_path = request.uri().path().trim_start_matches('/');
    let mut segments = raw_path.splitn(3, '/');
    let route = segments.next().unwrap_or("");
    let book_id = segments.next().unwrap_or("");
    let rest = segments.next().unwrap_or("");

    if book_id.is_empty() {
        return error_response(StatusCode::BAD_REQUEST, "Identificador de obra ausente.");
    }

    let book = match state.db.get_book_source(book_id) {
        Ok(b) => b,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "Obra não encontrada."),
    };

    let is_head = request.method() == Method::HEAD;

    match route {
        "raw" => handle_raw_stream(&app, &book.source_uri, &book.format, &request, is_head),
        "epub" => {
            let decoded = percent_decode_str(rest).decode_utf8_lossy().to_string();
            handle_epub_entry(&app, &book.source_uri, &decoded, is_head)
        }
        "page" => {
            let page_index: usize = match rest.parse() {
                Ok(i) => i,
                Err(_) => return error_response(StatusCode::BAD_REQUEST, "Índice de página inválido."),
            };
            handle_comic_page(
                &app,
                &state,
                &book.id,
                &book.content_hash,
                &book.source_uri,
                &book.format,
                page_index,
            )
        }
        "thumb" => {
            let page_index: usize = match rest.parse() {
                Ok(i) => i,
                Err(_) => return error_response(StatusCode::BAD_REQUEST, "Índice de miniatura inválido."),
            };
            handle_comic_thumb(
                &app,
                &state,
                &book.id,
                &book.content_hash,
                &book.source_uri,
                &book.format,
                page_index,
            )
        }
        "cover" => handle_book_cover(&state, book.cover_hash.as_deref(), rest),
        _ => error_response(StatusCode::NOT_FOUND, "Rota book:// desconhecida."),
    }
}

fn handle_book_cover(
    state: &Arc<AppState>,
    cover_hash: Option<&str>,
    size_segment: &str,
) -> Response<Vec<u8>> {
    let Some(hash) = cover_hash else {
        return error_response(StatusCode::NOT_FOUND, "Obra sem capa.");
    };
    let Some(size) = CoverSize::from_route(size_segment) else {
        return error_response(StatusCode::BAD_REQUEST, "Tamanho de capa inválido (use thumb ou detail).");
    };
    match state.cover_cache.get(hash, size) {
        Ok(Some(bytes)) => with_cors(Response::builder())
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, "image/webp")
            .header(CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(CONTENT_LENGTH, bytes.len().to_string())
            .body(bytes)
            .unwrap_or_else(|_| Response::new(Vec::new())),
        Ok(None) => error_response(StatusCode::NOT_FOUND, "Arquivo de capa não encontrado."),
        Err(e) => error_response(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

fn handle_raw_stream(
    app: &AppHandle,
    source_uri: &str,
    format: &str,
    request: &Request<Vec<u8>>,
    is_head: bool,
) -> Response<Vec<u8>> {
    let mut file = match open_source_file(Some(app), source_uri) {
        Ok(f) => f,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "Arquivo original inacessível."),
    };

    let file_len = match file.seek(SeekFrom::End(0)) {
        Ok(len) => len,
        Err(e) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    };

    if file_len == 0 {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Arquivo vazio (0 bytes). Reimporte o arquivo ou restaure um backup íntegro.",
        );
    }

    let content_type = mime_for_raw_format(format);
    let range_header = request
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok());

    if let Some(range_str) = range_header {
        let ranges = match HttpRange::parse(range_str, file_len) {
            Ok(r) => r,
            Err(_) => {
                return with_cors(Response::builder())
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(CONTENT_RANGE, format!("bytes */{file_len}"))
                    .body(Vec::new())
                    .unwrap_or_else(|_| Response::new(Vec::new()));
            }
        };

        if let Some(range) = ranges.first() {
            let start = range.start;
            let length = range.length;
            let end = start + length.saturating_sub(1);

            let body = if is_head {
                Vec::new()
            } else {
                let mut buf = vec![0u8; length as usize];
                if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
                    return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Falha ao ler faixa de bytes.");
                }
                buf
            };

            return with_cors(Response::builder())
                .status(StatusCode::PARTIAL_CONTENT)
                .header(CONTENT_TYPE, content_type)
                .header(ACCEPT_RANGES, "bytes")
                .header(CONTENT_RANGE, format!("bytes {start}-{end}/{file_len}"))
                .header("X-Leitor-File-Size", file_len.to_string())
                .header(CONTENT_LENGTH, length.to_string())
                .body(body)
                .unwrap_or_else(|_| Response::new(Vec::new()));
        }
    }

    // Sem cabeçalho Range: devolve apenas tamanho se for HEAD ou corpo limitado para evitar OOM.
    const MAX_FULL_RAW_RESPONSE: u64 = 64 * 1024 * 1024;
    if !is_head && file_len > MAX_FULL_RAW_RESPONSE {
        return with_cors(Response::builder())
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(ACCEPT_RANGES, "bytes")
            .header(CONTENT_RANGE, format!("bytes */{file_len}"))
            .body(b"Use Range requests for files larger than 64 MB.".to_vec())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let body = if is_head {
        Vec::new()
    } else {
        let mut buf = vec![0u8; file_len as usize];
        if file.seek(SeekFrom::Start(0)).is_err() || file.read_exact(&mut buf).is_err() {
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Falha ao ler arquivo.");
        }
        buf
    };

    with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, content_type)
        .header(ACCEPT_RANGES, "bytes")
        .header("X-Leitor-File-Size", file_len.to_string())
        .header(CONTENT_LENGTH, file_len.to_string())
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn handle_epub_entry(
    app: &AppHandle,
    source_uri: &str,
    entry_path: &str,
    is_head: bool,
) -> Response<Vec<u8>> {
    let stripped = entry_path
        .split('#')
        .next()
        .unwrap_or(entry_path)
        .split('?')
        .next()
        .unwrap_or(entry_path);

    let safe_path = match validate_entry_path(stripped) {
        Ok(p) => p,
        Err(e) => return error_response(StatusCode::FORBIDDEN, &e.to_string()),
    };

    let file = match open_source_file(Some(app), source_uri) {
        Ok(f) => f,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "EPUB inacessível."),
    };

    let mut archive = match ZipArchive::new(file) {
        Ok(a) => a,
        Err(e) => return error_response(StatusCode::UNPROCESSABLE_ENTITY, &e.to_string()),
    };

    let resolved_index = find_zip_entry_index(&mut archive, &safe_path);
    let Some(entry_idx) = resolved_index else {
        return error_response(StatusCode::NOT_FOUND, "Entrada não encontrada no EPUB.");
    };

    let mut entry = match archive.by_index(entry_idx) {
        Ok(e) => e,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "Entrada não encontrada no EPUB."),
    };

    let max_bytes = if is_markup_entry(&safe_path) || safe_path.to_lowercase().ends_with(".css") {
        MAX_TEXT_ENTRY_BYTES
    } else {
        MAX_IMAGE_ENTRY_BYTES
    };

    if let Err(e) = validate_entry_size(&safe_path, entry.compressed_size(), entry.size(), max_bytes) {
        return error_response(StatusCode::PAYLOAD_TOO_LARGE, &e.to_string());
    }

    let mime = mime_for_epub_entry(&safe_path);

    if is_head {
        return with_cors(Response::builder())
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, mime)
            .header(CONTENT_SECURITY_POLICY, EPUB_STRICT_CSP)
            .header(CONTENT_LENGTH, entry.size().to_string())
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let raw_bytes = match read_bounded(&mut entry, &safe_path, max_bytes) {
        Ok(b) => b,
        Err(e) => return error_response(StatusCode::PAYLOAD_TOO_LARGE, &e.to_string()),
    };

    let (final_bytes, sanitized_flag) = if is_markup_entry(&safe_path) {
        let text = String::from_utf8_lossy(&raw_bytes);
        match sanitize_markup(&text) {
            Ok(clean) => (clean.into_bytes(), "1"),
            Err(e) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, &e),
        }
    } else if safe_path.to_lowercase().ends_with(".css") {
        let text = String::from_utf8_lossy(&raw_bytes);
        (sanitize_css(&text).into_bytes(), "1")
    } else {
        (raw_bytes, "0")
    };

    with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, mime)
        .header(CONTENT_SECURITY_POLICY, EPUB_STRICT_CSP)
        .header("X-Leitor-Sanitized", sanitized_flag)
        .header(CONTENT_LENGTH, final_bytes.len().to_string())
        .body(final_bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn read_image_book_page_bytes(
    app: &AppHandle,
    state: &Arc<AppState>,
    book_id: &str,
    page_index: usize,
) -> Result<(String, Vec<u8>), String> {
    let page = state
        .db
        .get_book_image_page(book_id, page_index)
        .map_err(|e| e.to_string())?;
    let mut file = open_source_file(Some(app), &page.source_uri)
        .map_err(|e| format!("Imagem inacessível para {book_id}: {e}"))?;
    let size = file.seek(SeekFrom::End(0)).map_err(|e| e.to_string())?;
    if size == 0 {
        return Err("Arquivo de imagem vazio (0 bytes).".to_string());
    }
    if size > MAX_IMAGE_ENTRY_BYTES {
        return Err("Imagem excede o limite de tamanho permitido.".to_string());
    }
    file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf).map_err(|e| e.to_string())?;
    let mime = {
        let sniffed = sniff_image_mime(&buf);
        if sniffed == "application/octet-stream" {
            mime_for_image_name(&page.page_name)
        } else {
            sniffed
        }
    };
    Ok((mime.to_string(), buf))
}

fn handle_comic_page(
    app: &AppHandle,
    state: &Arc<AppState>,
    book_id: &str,
    content_hash: &str,
    source_uri: &str,
    format: &str,
    page_index: usize,
) -> Response<Vec<u8>> {
    let cache_key = format!("comic:{content_hash}:page:{page_index}");
    if let Ok(Some(cached)) = state.page_cache.get(&cache_key) {
        let mime = sniff_image_mime(&cached);
        return with_cors(Response::builder())
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, mime)
            .header("X-Leitor-Cache", "HIT")
            .header(CONTENT_LENGTH, cached.len().to_string())
            .body(cached)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let extracted = if format == "imgdir" || format == "image" {
        read_image_book_page_bytes(app, state, book_id, page_index)
    } else {
        let file = match open_source_file(Some(app), source_uri) {
            Ok(f) => f,
            Err(e) => {
                return error_response(
                    StatusCode::NOT_FOUND,
                    &format!("Arquivo original inacessível para {book_id}: {e}"),
                )
            }
        };
        extract_comic_page_from_file(file, format, page_index).map_err(|e| e.to_string())
    };

    match extracted {
        Ok((mime, data)) => {
            if format != "imgdir" && format != "image" {
                let _ = state.page_cache.put(&cache_key, &data);
            }
            with_cors(Response::builder())
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, mime)
                .header("X-Leitor-Cache", "MISS")
                .header(CONTENT_LENGTH, data.len().to_string())
                .body(data)
                .unwrap_or_else(|_| Response::new(Vec::new()))
        }
        Err(e) => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            &format!("Falha ao extrair página {page_index} de {book_id}: {e}"),
        ),
    }
}

fn handle_comic_thumb(
    app: &AppHandle,
    state: &Arc<AppState>,
    book_id: &str,
    content_hash: &str,
    source_uri: &str,
    format: &str,
    page_index: usize,
) -> Response<Vec<u8>> {
    let thumb_key = format!("comic_thumb:{content_hash}:page:{page_index}");
    if let Ok(Some(cached)) = state.page_cache.get(&thumb_key) {
        return with_cors(Response::builder())
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, sniff_image_mime(&cached))
            .header(CACHE_CONTROL, "public, max-age=604800")
            .header("X-Leitor-Cache", "HIT")
            .header(CONTENT_LENGTH, cached.len().to_string())
            .body(cached)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let raw_data = if format == "imgdir" || format == "image" {
        match read_image_book_page_bytes(app, state, book_id, page_index) {
            Ok((_mime, data)) => data,
            Err(e) => {
                return error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    &format!("Falha ao gerar miniatura {page_index} de {book_id}: {e}"),
                )
            }
        }
    } else {
        let page_key = format!("comic:{content_hash}:page:{page_index}");
        if let Ok(Some(cached_page)) = state.page_cache.get(&page_key) {
            cached_page
        } else {
            let file = match open_source_file(Some(app), source_uri) {
                Ok(f) => f,
                Err(e) => {
                    return error_response(
                        StatusCode::NOT_FOUND,
                        &format!("Arquivo original inacessível para {book_id}: {e}"),
                    )
                }
            };
            match extract_comic_page_from_file(file, format, page_index) {
                Ok((_mime, data)) => {
                    let _ = state.page_cache.put(&page_key, &data);
                    data
                }
                Err(e) => {
                    return error_response(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        &format!("Falha ao gerar miniatura {page_index} de {book_id}: {e}"),
                    )
                }
            }
        }
    };

    // Redimensiona para no máx. 240x360 JPEG (~10-25 KB) para o painel de miniaturas no Android.
    let thumb_bytes = match image::load_from_memory(&raw_data) {
        Ok(img) => {
            let resized = img.resize(240, 360, image::imageops::FilterType::Triangle);
            let rgb = resized.to_rgb8();
            let mut out = Vec::new();
            let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 78);
            if enc
                .encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    image::ExtendedColorType::Rgb8,
                )
                .is_ok()
                && !out.is_empty()
            {
                let _ = state.page_cache.put(&thumb_key, &out);
                out
            } else {
                raw_data
            }
        }
        Err(_) => raw_data,
    };

    with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, sniff_image_mime(&thumb_bytes))
        .header(CACHE_CONTROL, "public, max-age=604800")
        .header("X-Leitor-Cache", "MISS")
        .header(CONTENT_LENGTH, thumb_bytes.len().to_string())
        .body(thumb_bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Localiza índice de uma entrada no ZIP do EPUB com busca exata e fallback case-insensitive
/// (útil para EPUB 2 antigos com caminhos de capitalização inconsistente).
pub(crate) fn find_zip_entry_index<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    safe_path: &str,
) -> Option<usize> {
    if let Some(idx) = archive.index_for_name(safe_path) {
        return Some(idx);
    }
    let target_lower = safe_path.to_lowercase();
    for idx in 0..archive.len() {
        if let Ok(entry) = archive.by_index_raw(idx) {
            if let Ok(name) = entry.name() {
                if name.to_lowercase() == target_lower {
                    return Some(idx);
                }
            }
        }
    }
    None
}

fn sniff_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && (&bytes[8..12] == b"avif" || &bytes[8..12] == b"avis")
    {
        "image/avif"
    } else {
        "application/octet-stream"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn epub_csp_allows_embedded_app_fonts_and_blocks_scripts() {
        assert!(EPUB_STRICT_CSP.contains("script-src 'none'"));
        assert!(EPUB_STRICT_CSP.contains("http://tauri.localhost"));
        assert!(EPUB_STRICT_CSP.contains("https://tauri.localhost"));
        assert!(EPUB_STRICT_CSP.contains("http://localhost:1420"));
    }

    #[test]
    fn epub_mime_and_case_insensitive_zip_lookup() {
        assert_eq!(mime_for_epub_entry("img/a.avif"), "image/avif");
        assert_eq!(mime_for_epub_entry("fonts/a.otf"), "font/otf");
        assert_eq!(mime_for_epub_entry("audio/a.smil"), "application/smil+xml; charset=utf-8");

        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("book.epub");
        let file = std::fs::File::create(&path).expect("create");
        let mut writer = zip::ZipWriter::new(file);
        writer
            .start_file("OEBPS/Images/Cover.JPG", SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"JPEGDATA").unwrap();
        writer.finish().unwrap();

        let reader = std::fs::File::open(&path).expect("open");
        let mut archive = ZipArchive::new(reader).expect("zip");
        assert!(find_zip_entry_index(&mut archive, "OEBPS/Images/Cover.JPG").is_some());
        assert!(find_zip_entry_index(&mut archive, "oebps/images/cover.jpg").is_some());
        assert!(find_zip_entry_index(&mut archive, "oebps/missing.jpg").is_none());
    }
}
