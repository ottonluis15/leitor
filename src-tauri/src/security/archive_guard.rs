use std::io::{self, Read};
use std::path::{Component, Path};

use thiserror::Error;

/// Limite padrão para capítulos XHTML/HTML/CSS/XML dentro de um EPUB (50 MB).
pub const MAX_TEXT_ENTRY_BYTES: u64 = 50 * 1024 * 1024;
/// Limite padrão para páginas de imagem descomprimidas (100 MB).
pub const MAX_IMAGE_ENTRY_BYTES: u64 = 100 * 1024 * 1024;
/// Taxa máxima de compressão tolerada (proteção contra Zip Bomb).
pub const MAX_COMPRESSION_RATIO: f64 = 200.0;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ArchiveGuardError {
    #[error("Caminho de entrada inseguro (tentativa de Zip Slip): {0}")]
    UnsafePath(String),
    #[error("Entrada excede o tamanho máximo permitido ({actual} > {limit} bytes): {entry}")]
    EntryTooLarge {
        entry: String,
        actual: u64,
        limit: u64,
    },
    #[error("Taxa de compressão suspeita (possível Zip Bomb) em '{entry}': {ratio}")]
    SuspiciousCompressionRatio { entry: String, ratio: String },
    #[error("Erro ao ler entrada do arquivo compactado: {0}")]
    Io(String),
}

/// Valida e normaliza um caminho relativo interno de arquivo compactado (ZIP/RAR/7z),
/// bloqueando caminhos absolutos, prefixos de unidade do Windows, bytes nulos e `..`.
pub fn validate_entry_path(raw: &str) -> Result<String, ArchiveGuardError> {
    if raw.is_empty() || raw.contains('\0') {
        return Err(ArchiveGuardError::UnsafePath(raw.to_string()));
    }

    let unified = raw.replace('\\', "/");
    if unified.starts_with('/') || unified.starts_with("//") {
        return Err(ArchiveGuardError::UnsafePath(raw.to_string()));
    }

    // Bloqueia caminhos com unidade do Windows (ex.: C:/secret)
    let bytes = unified.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(ArchiveGuardError::UnsafePath(raw.to_string()));
    }

    let mut clean_parts: Vec<&str> = Vec::new();
    for component in Path::new(&unified).components() {
        match component {
            Component::Normal(part) => {
                let s = part
                    .to_str()
                    .ok_or_else(|| ArchiveGuardError::UnsafePath(raw.to_string()))?;
                clean_parts.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(ArchiveGuardError::UnsafePath(raw.to_string()));
            }
        }
    }

    if clean_parts.is_empty() {
        return Err(ArchiveGuardError::UnsafePath(raw.to_string()));
    }

    Ok(clean_parts.join("/"))
}

/// Valida metadados de tamanho e taxa de compressão antes da extração.
pub fn validate_entry_size(
    entry: &str,
    compressed_size: u64,
    uncompressed_size: u64,
    max_bytes: u64,
) -> Result<(), ArchiveGuardError> {
    if uncompressed_size > max_bytes {
        return Err(ArchiveGuardError::EntryTooLarge {
            entry: entry.to_string(),
            actual: uncompressed_size,
            limit: max_bytes,
        });
    }

    // Só aplica heurística de ratio em arquivos acima de 1 MB descomprimido
    // para evitar falso positivo em arquivos pequenos altamente repetitivos.
    if uncompressed_size > 1024 * 1024 {
        let denom = compressed_size.max(1) as f64;
        let ratio = uncompressed_size as f64 / denom;
        if ratio > MAX_COMPRESSION_RATIO {
            return Err(ArchiveGuardError::SuspiciousCompressionRatio {
                entry: entry.to_string(),
                ratio: format!("{ratio:.1}x"),
            });
        }
    }

    Ok(())
}

/// Lê um stream com teto rígido de bytes (mesmo se o cabeçalho do arquivo mentir sobre o tamanho).
pub fn read_bounded<R: Read>(
    reader: R,
    entry: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, ArchiveGuardError> {
    let mut limited = reader.take(max_bytes.saturating_add(1));
    let mut buf = Vec::new();
    limited
        .read_to_end(&mut buf)
        .map_err(|e: io::Error| ArchiveGuardError::Io(e.to_string()))?;

    if buf.len() as u64 > max_bytes {
        return Err(ArchiveGuardError::EntryTooLarge {
            entry: entry.to_string(),
            actual: buf.len() as u64,
            limit: max_bytes,
        });
    }

    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn rejects_zip_slip_variants() {
        assert!(validate_entry_path("../etc/passwd").is_err());
        assert!(validate_entry_path("OEBPS/../../secret.txt").is_err());
        assert!(validate_entry_path("OEBPS\\..\\..\\secret.txt").is_err());
        assert!(validate_entry_path("/abs/path.xhtml").is_err());
        assert!(validate_entry_path("C:\\Windows\\win.ini").is_err());
        assert!(validate_entry_path("bad\0name.xhtml").is_err());
    }

    #[test]
    fn normalizes_safe_relative_paths() {
        assert_eq!(
            validate_entry_path("./OEBPS/Text/ch1.xhtml").expect("safe"),
            "OEBPS/Text/ch1.xhtml"
        );
        assert_eq!(
            validate_entry_path("OEBPS\\images\\cover.png").expect("safe"),
            "OEBPS/images/cover.png"
        );
    }

    #[test]
    fn rejects_zip_bomb_and_oversized_reads() {
        let err = validate_entry_size("bomb.xhtml", 1024, 5 * 1024 * 1024, MAX_TEXT_ENTRY_BYTES);
        assert!(matches!(err, Err(ArchiveGuardError::SuspiciousCompressionRatio { .. })));

        let too_big = read_bounded(Cursor::new(vec![0u8; 128]), "cap.xhtml", 64);
        assert!(matches!(too_big, Err(ArchiveGuardError::EntryTooLarge { .. })));
    }
}
