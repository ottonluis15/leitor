-- Migração v5: histórico de palavras consultadas no dicionário offline (incluído no backup).
CREATE TABLE IF NOT EXISTS dictionary_history (
  id                 TEXT PRIMARY KEY,
  word               TEXT NOT NULL,
  lemma              TEXT,
  pair               TEXT NOT NULL,
  book_id            TEXT,
  book_title         TEXT,
  definition_preview TEXT,
  looked_up_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dict_history_time ON dictionary_history (looked_up_at DESC);
CREATE INDEX IF NOT EXISTS idx_dict_history_book ON dictionary_history (book_id);
CREATE INDEX IF NOT EXISTS idx_dict_history_word ON dictionary_history (word COLLATE NOCASE);
