pub mod covers;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use thiserror::Error;

/// Limite padrão do cache LRU em disco para páginas de HQ/mangá (500 MB).
pub const DEFAULT_CACHE_MAX_BYTES: u64 = 500 * 1024 * 1024;

#[derive(Debug, Error)]
pub enum CacheError {
    #[error("Erro de E/S no cache em disco: {0}")]
    Io(#[from] std::io::Error),
    #[error("Erro ao bloquear índice do cache")]
    LockPoisoned,
}

#[derive(Debug)]
struct CacheEntry {
    path: PathBuf,
    size: u64,
    last_used_seq: u64,
}

#[derive(Debug)]
struct CacheState {
    entries: HashMap<String, CacheEntry>,
    total_bytes: u64,
    seq: u64,
}

/// Cache LRU em disco para evitar re-descomprimir arquivos *solid* (CBR/CB7) a cada página.
pub struct DiskLruCache {
    root_dir: PathBuf,
    max_bytes: u64,
    state: Mutex<CacheState>,
}

impl DiskLruCache {
    pub fn new(root_dir: PathBuf, max_bytes: u64) -> Result<Self, CacheError> {
        std::fs::create_dir_all(&root_dir)?;
        Ok(Self {
            root_dir,
            max_bytes,
            state: Mutex::new(CacheState {
                entries: HashMap::new(),
                total_bytes: 0,
                seq: 0,
            }),
        })
    }

    pub fn get(&self, key: &str) -> Result<Option<Vec<u8>>, CacheError> {
        let mut state = self.state.lock().map_err(|_| CacheError::LockPoisoned)?;
        let next_seq = state.seq.saturating_add(1);
        let Some(entry) = state.entries.get_mut(key) else {
            return Ok(None);
        };

        if !entry.path.exists() {
            let removed = state.entries.remove(key);
            if let Some(r) = removed {
                state.total_bytes = state.total_bytes.saturating_sub(r.size);
            }
            return Ok(None);
        }

        entry.last_used_seq = next_seq;
        let path = entry.path.clone();
        state.seq = next_seq;
        drop(state);

        Ok(Some(std::fs::read(path)?))
    }

    pub fn put(&self, key: &str, data: &[u8]) -> Result<(), CacheError> {
        let size = data.len() as u64;
        if size > self.max_bytes {
            return Ok(());
        }

        let safe_name = blake3::hash(key.as_bytes()).to_hex().to_string();
        let file_path = self.root_dir.join(format!("{safe_name}.bin"));
        std::fs::write(&file_path, data)?;

        let mut state = self.state.lock().map_err(|_| CacheError::LockPoisoned)?;

        if let Some(prev) = state.entries.remove(key) {
            state.total_bytes = state.total_bytes.saturating_sub(prev.size);
        }

        state.seq = state.seq.saturating_add(1);
        let seq = state.seq;
        state.entries.insert(
            key.to_string(),
            CacheEntry {
                path: file_path,
                size,
                last_used_seq: seq,
            },
        );
        state.total_bytes = state.total_bytes.saturating_add(size);

        while state.total_bytes > self.max_bytes {
            let victim_key = state
                .entries
                .iter()
                .min_by_key(|(_, e)| e.last_used_seq)
                .map(|(k, _)| k.clone());

            let Some(k) = victim_key else {
                break;
            };
            if let Some(evicted) = state.entries.remove(&k) {
                state.total_bytes = state.total_bytes.saturating_sub(evicted.size);
                let _ = std::fs::remove_file(evicted.path);
            }
        }

        Ok(())
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn total_bytes(&self) -> Result<u64, CacheError> {
        let state = self.state.lock().map_err(|_| CacheError::LockPoisoned)?;
        Ok(state.total_bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evicts_least_recently_used_entries_when_over_budget() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache = DiskLruCache::new(dir.path().to_path_buf(), 10).expect("cache");

        cache.put("p1", b"12345").expect("put p1");
        cache.put("p2", b"abcde").expect("put p2");
        assert_eq!(cache.total_bytes().expect("size"), 10);

        // Acessa p1 para torná-lo mais recente que p2
        assert_eq!(cache.get("p1").expect("get p1"), Some(b"12345".to_vec()));

        // Inserir p3 deve despejar p2 (LRU)
        cache.put("p3", b"xyzwv").expect("put p3");
        assert_eq!(cache.get("p2").expect("get p2"), None);
        assert_eq!(cache.get("p1").expect("get p1"), Some(b"12345".to_vec()));
        assert_eq!(cache.get("p3").expect("get p3"), Some(b"xyzwv".to_vec()));
        assert_eq!(cache.total_bytes().expect("size after"), 10);
    }
}
