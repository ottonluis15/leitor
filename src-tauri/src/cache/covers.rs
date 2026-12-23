use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat};
use thiserror::Error;

pub const THUMB_MAX_HEIGHT: u32 = 300;
pub const DETAIL_MAX_HEIGHT: u32 = 720;

#[derive(Debug, Error)]
pub enum CoverError {
    #[error("Erro de E/S no cache de capas: {0}")]
    Io(#[from] std::io::Error),
    #[error("Erro ao decodificar/gerar capa: {0}")]
    Image(#[from] image::ImageError),
}

#[derive(Debug, Clone, Copy)]
pub enum CoverSize {
    Thumb,
    Detail,
}

impl CoverSize {
    pub fn from_route(value: &str) -> Option<Self> {
        match value {
            "thumb" => Some(Self::Thumb),
            "detail" => Some(Self::Detail),
            _ => None,
        }
    }

    fn suffix(self) -> &'static str {
        match self {
            Self::Thumb => "thumb",
            Self::Detail => "detail",
        }
    }
}

/// Cache persistente de capas pré-geradas em WebP (`thumb` e `detail`).
pub struct CoverCache {
    root_dir: PathBuf,
}

impl CoverCache {
    pub fn new(root_dir: PathBuf) -> Result<Self, CoverError> {
        std::fs::create_dir_all(&root_dir)?;
        Ok(Self { root_dir })
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    fn path_for(&self, cover_hash: &str, size: CoverSize) -> PathBuf {
        self.root_dir
            .join(format!("{cover_hash}_{}.webp", size.suffix()))
    }

    /// Decodifica os bytes originais da capa, redimensiona em duas resoluções preservando proporção
    /// e salva como WebP. Retorna `(cover_hash, aspect_ratio)`.
    pub fn store(&self, raw_bytes: &[u8]) -> Result<(String, f64), CoverError> {
        let cover_hash = blake3::hash(raw_bytes).to_hex().to_string();
        let img = image::load_from_memory(raw_bytes)?;
        let (w, h) = img.dimensions();
        let ratio = if h > 0 { w as f64 / h as f64 } else { 0.67 };

        let thumb_path = self.path_for(&cover_hash, CoverSize::Thumb);
        let detail_path = self.path_for(&cover_hash, CoverSize::Detail);

        if !thumb_path.exists() {
            let resized = resize_to_max_height(&img, THUMB_MAX_HEIGHT);
            let encoded = encode_webp(&resized)?;
            std::fs::write(&thumb_path, encoded)?;
        }

        if !detail_path.exists() {
            let resized = resize_to_max_height(&img, DETAIL_MAX_HEIGHT);
            let encoded = encode_webp(&resized)?;
            std::fs::write(&detail_path, encoded)?;
        }

        Ok((cover_hash, ratio))
    }

    pub fn get(&self, cover_hash: &str, size: CoverSize) -> Result<Option<Vec<u8>>, CoverError> {
        // Garante que o hash seja estritamente hexadecimal para evitar path traversal
        if cover_hash.is_empty() || !cover_hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(None);
        }
        let path = self.path_for(cover_hash, size);
        if !path.exists() {
            return Ok(None);
        }
        Ok(Some(std::fs::read(path)?))
    }
}

fn resize_to_max_height(img: &DynamicImage, max_height: u32) -> DynamicImage {
    let (w, h) = img.dimensions();
    if h <= max_height || h == 0 {
        return img.clone();
    }
    let scale = max_height as f64 / h as f64;
    let target_w = ((w as f64 * scale).round() as u32).max(1);
    img.resize_exact(target_w, max_height, FilterType::Triangle)
}

fn encode_webp(img: &DynamicImage) -> Result<Vec<u8>, image::ImageError> {
    let mut out = Vec::new();
    let mut cursor = Cursor::new(&mut out);
    img.write_to(&mut cursor, ImageFormat::WebP)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    #[test]
    fn generates_thumb_and_detail_webp_preserving_aspect_ratio() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache = CoverCache::new(dir.path().to_path_buf()).expect("cache");

        // Gera uma imagem PNG de teste 600x900 (proporção 2:3)
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_fn(600, 900, |x, y| Rgba([(x % 255) as u8, (y % 255) as u8, 90, 255]));
        let mut png_bytes = Vec::new();
        DynamicImage::ImageRgba8(img)
            .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .expect("encode png");

        let (hash, ratio) = cache.store(&png_bytes).expect("store cover");
        assert!((ratio - (600.0 / 900.0)).abs() < 0.01);

        let thumb = cache.get(&hash, CoverSize::Thumb).expect("get thumb").expect("exists");
        let detail = cache.get(&hash, CoverSize::Detail).expect("get detail").expect("exists");

        // Valida assinatura RIFF....WEBP
        assert_eq!(&thumb[0..4], b"RIFF");
        assert_eq!(&thumb[8..12], b"WEBP");

        let thumb_img = image::load_from_memory(&thumb).expect("decode thumb");
        let detail_img = image::load_from_memory(&detail).expect("decode detail");
        assert_eq!(thumb_img.dimensions(), (200, 300));
        assert_eq!(detail_img.dimensions(), (480, 720));

        // Bloqueia hash inválido
        assert!(cache.get("../secret", CoverSize::Thumb).expect("safe").is_none());
    }
}
