-- Migração v6 (v0.6.0):
-- 1) Amplia CHECK de books.format para incluir 'imgdir' (pasta de imagens) e 'image' (imagem avulsa).
-- 2) Cria book_image_pages para páginas ordenadas e capítulos (subpastas) de obras baseadas em imagens.
-- 3) Cria reading_tables e reading_table_rows para a área "Tabelas" de leitura.
-- Nota: PRAGMA foreign_keys = OFF/ON é aplicado em db/mod.rs fora da transação.

CREATE TABLE books_v6 (
    id                TEXT PRIMARY KEY,
    title             TEXT NOT NULL,
    sort_title        TEXT NOT NULL,
    author            TEXT,
    series            TEXT,
    series_index      REAL,
    publisher         TEXT,
    language          TEXT,
    description       TEXT,
    isbn              TEXT,
    published_year    INTEGER,

    format            TEXT NOT NULL
                      CHECK (format IN ('epub','pdf','mobi','azw3','fb2','txt','cbz','cbr','cb7','imgdir','image')),
    media_type        TEXT NOT NULL
                      CHECK (media_type IN ('book','comic','manga')),
    layout_type       TEXT NOT NULL DEFAULT 'reflowable'
                      CHECK (layout_type IN ('reflowable','fixed','comic')),

    source_uri        TEXT NOT NULL UNIQUE,
    source_bookmark   BLOB,
    is_internal_copy  INTEGER NOT NULL DEFAULT 0,
    folder_id         TEXT REFERENCES watched_folders(id) ON DELETE SET NULL,
    file_name         TEXT NOT NULL,
    file_size         INTEGER NOT NULL,
    file_mtime        INTEGER,
    content_hash      TEXT NOT NULL,
    file_status       TEXT NOT NULL DEFAULT 'available'
                      CHECK (file_status IN ('available','missing','drm_unsupported','corrupted')),

    cover_hash        TEXT,
    cover_ratio       REAL,
    page_count        INTEGER,
    is_favorite       INTEGER NOT NULL DEFAULT 0,
    read_status       TEXT NOT NULL DEFAULT 'unread'
                      CHECK (read_status IN ('unread','reading','finished')),
    progress_pct      REAL NOT NULL DEFAULT 0.0
                      CHECK (progress_pct >= 0.0 AND progress_pct <= 100.0),

    reader_prefs_json TEXT,

    added_at          INTEGER NOT NULL,
    last_opened_at    INTEGER,
    finished_at       INTEGER,
    updated_at        INTEGER NOT NULL,
    deleted_at        INTEGER,
    metadata_edited   INTEGER NOT NULL DEFAULT 0
);

INSERT INTO books_v6 (
    id, title, sort_title, author, series, series_index, publisher, language,
    description, isbn, published_year, format, media_type, layout_type,
    source_uri, source_bookmark, is_internal_copy, folder_id, file_name,
    file_size, file_mtime, content_hash, file_status, cover_hash, cover_ratio,
    page_count, is_favorite, read_status, progress_pct, reader_prefs_json,
    added_at, last_opened_at, finished_at, updated_at, deleted_at, metadata_edited
)
SELECT
    id, title, sort_title, author, series, series_index, publisher, language,
    description, isbn, published_year, format, media_type, layout_type,
    source_uri, source_bookmark, is_internal_copy, folder_id, file_name,
    file_size, file_mtime, content_hash, file_status, cover_hash, cover_ratio,
    page_count, is_favorite, read_status, progress_pct, reader_prefs_json,
    added_at, last_opened_at, finished_at, updated_at, deleted_at, metadata_edited
FROM books;

DROP TRIGGER IF EXISTS reading_progress_sync_insert;
DROP TRIGGER IF EXISTS reading_progress_sync_update;
DROP TRIGGER IF EXISTS books_ai;
DROP TRIGGER IF EXISTS books_ad;
DROP TRIGGER IF EXISTS books_au;
DROP TABLE books;
ALTER TABLE books_v6 RENAME TO books;

-- Recria índices de books
CREATE INDEX IF NOT EXISTS idx_books_status_opened ON books(read_status, last_opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_media_sort    ON books(media_type, sort_title ASC);
CREATE INDEX IF NOT EXISTS idx_books_added         ON books(added_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_favorite      ON books(is_favorite, last_opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_content_hash  ON books(content_hash);
CREATE INDEX IF NOT EXISTS idx_books_folder        ON books(folder_id);
CREATE INDEX IF NOT EXISTS idx_books_active        ON books(deleted_at);

-- Recria triggers FTS5 e sincronização de progresso
CREATE TRIGGER IF NOT EXISTS books_ai AFTER INSERT ON books BEGIN
    INSERT INTO books_fts(rowid, title, author, series, description)
    VALUES (new.rowid, new.title, new.author, new.series, new.description);
END;

CREATE TRIGGER IF NOT EXISTS books_ad AFTER DELETE ON books BEGIN
    INSERT INTO books_fts(books_fts, rowid, title, author, series, description)
    VALUES ('delete', old.rowid, old.title, old.author, old.series, old.description);
END;

CREATE TRIGGER IF NOT EXISTS books_au AFTER UPDATE ON books BEGIN
    INSERT INTO books_fts(books_fts, rowid, title, author, series, description)
    VALUES ('delete', old.rowid, old.title, old.author, old.series, old.description);
    INSERT INTO books_fts(rowid, title, author, series, description)
    VALUES (new.rowid, new.title, new.author, new.series, new.description);
END;

CREATE TRIGGER IF NOT EXISTS reading_progress_sync_insert AFTER INSERT ON reading_progress BEGIN
    UPDATE books
    SET progress_pct = new.percentage,
        read_status = CASE
            WHEN new.percentage >= 99.5 THEN 'finished'
            WHEN new.percentage > 0.0 THEN 'reading'
            ELSE 'unread'
        END,
        finished_at = CASE
            WHEN new.percentage >= 99.5 AND finished_at IS NULL THEN new.updated_at
            ELSE finished_at
        END,
        updated_at = new.updated_at
    WHERE id = new.book_id;
END;

CREATE TRIGGER IF NOT EXISTS reading_progress_sync_update AFTER UPDATE ON reading_progress BEGIN
    UPDATE books
    SET progress_pct = new.percentage,
        read_status = CASE
            WHEN new.percentage >= 99.5 THEN 'finished'
            WHEN new.percentage > 0.0 THEN 'reading'
            ELSE 'unread'
        END,
        finished_at = CASE
            WHEN new.percentage >= 99.5 AND finished_at IS NULL THEN new.updated_at
            ELSE finished_at
        END,
        updated_at = new.updated_at
    WHERE id = new.book_id;
END;

INSERT INTO books_fts(books_fts) VALUES('rebuild');

-- Páginas de obras baseadas em pasta de imagens / imagens avulsas
CREATE TABLE IF NOT EXISTS book_image_pages (
    book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    page_index    INTEGER NOT NULL,
    page_name     TEXT NOT NULL,
    source_uri    TEXT NOT NULL,
    chapter_name  TEXT,
    file_size     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (book_id, page_index)
);
CREATE INDEX IF NOT EXISTS idx_book_image_pages_book ON book_image_pages(book_id, page_index);

-- Tabelas de leitura personalizáveis
CREATE TABLE IF NOT EXISTS reading_tables (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    fields_json  TEXT NOT NULL,
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER
);

CREATE TABLE IF NOT EXISTS reading_table_rows (
    id                  TEXT PRIMARY KEY,
    table_id            TEXT NOT NULL REFERENCES reading_tables(id) ON DELETE CASCADE,
    book_id             TEXT REFERENCES books(id) ON DELETE SET NULL,
    row_order           INTEGER NOT NULL DEFAULT 0,
    values_json         TEXT NOT NULL,
    edited_fields_json  TEXT NOT NULL DEFAULT '[]',
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL,
    deleted_at          INTEGER
);
CREATE INDEX IF NOT EXISTS idx_reading_table_rows_table
    ON reading_table_rows(table_id, row_order) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_reading_table_rows_book
    ON reading_table_rows(table_id, book_id) WHERE deleted_at IS NULL AND book_id IS NOT NULL;
