-- Migração v2: soft-delete de obras para suportar "Desfazer" ao remover da biblioteca
ALTER TABLE books ADD COLUMN deleted_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_books_active ON books(deleted_at);
