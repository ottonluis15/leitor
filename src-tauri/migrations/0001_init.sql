-- Migração inicial (schema v1)
-- Aplicativo de leitura offline: livros, HQs e mangás.
-- Os arquivos originais nunca são modificados.

CREATE TABLE IF NOT EXISTS watched_folders (
    id              TEXT PRIMARY KEY,
    display_name    TEXT NOT NULL,
    platform_uri    TEXT NOT NULL UNIQUE,
    bookmark_blob   BLOB,
    include_subdirs INTEGER NOT NULL DEFAULT 1,
    last_scanned_at INTEGER,
    status          TEXT NOT NULL DEFAULT 'ok'
                    CHECK (status IN ('ok', 'permission_lost', 'missing')),
    created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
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
                      CHECK (format IN ('epub','pdf','mobi','azw3','fb2','txt','cbz','cbr','cb7')),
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
    updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT,
    color_token TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_books (
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    position      INTEGER NOT NULL DEFAULT 0,
    added_at      INTEGER NOT NULL,
    PRIMARY KEY (collection_id, book_id)
);

CREATE TABLE IF NOT EXISTS reading_progress (
    book_id          TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    locator_type     TEXT NOT NULL
                     CHECK (locator_type IN ('cfi','pdf_page','comic_page','txt_offset')),
    locator_value    TEXT NOT NULL,
    chapter_title    TEXT,
    current_page     INTEGER,
    total_pages      INTEGER,
    percentage       REAL NOT NULL DEFAULT 0.0
                     CHECK (percentage >= 0.0 AND percentage <= 100.0),
    reading_time_sec INTEGER NOT NULL DEFAULT 0,
    updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS book_reviews (
    book_id     TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    rating      INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
    review_text TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmarks (
    id            TEXT PRIMARY KEY,
    book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    locator_type  TEXT NOT NULL,
    locator_value TEXT NOT NULL,
    label         TEXT,
    excerpt       TEXT,
    page_number   INTEGER,
    percentage    REAL,
    created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS annotations (
    id            TEXT PRIMARY KEY,
    book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL
                  CHECK (kind IN ('highlight','note','drawing')),
    color         TEXT NOT NULL DEFAULT 'amber',

    locator_type  TEXT NOT NULL,
    locator_value TEXT NOT NULL,
    quote_exact   TEXT,
    quote_prefix  TEXT,
    quote_suffix  TEXT,

    note_text     TEXT,
    drawing_json  TEXT,

    chapter_title TEXT,
    page_number   INTEGER,
    percentage    REAL,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    deleted_at    INTEGER
);

CREATE TABLE IF NOT EXISTS import_runs (
    id            TEXT PRIMARY KEY,
    started_at    INTEGER NOT NULL,
    finished_at   INTEGER,
    source_label  TEXT NOT NULL,
    added_count   INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0,
    error_count   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS import_items (
    id             TEXT PRIMARY KEY,
    run_id         TEXT NOT NULL REFERENCES import_runs(id) ON DELETE CASCADE,
    file_name      TEXT NOT NULL,
    source_uri     TEXT NOT NULL,
    outcome        TEXT NOT NULL
                   CHECK (outcome IN ('added','duplicate','unsupported','drm','error')),
    reason_code    TEXT,
    detail_message TEXT,
    book_id        TEXT REFERENCES books(id) ON DELETE SET NULL,
    created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

-- Índices para bibliotecas com milhares de obras
CREATE INDEX IF NOT EXISTS idx_books_status_opened ON books(read_status, last_opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_media_sort    ON books(media_type, sort_title ASC);
CREATE INDEX IF NOT EXISTS idx_books_added         ON books(added_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_favorite      ON books(is_favorite, last_opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_content_hash  ON books(content_hash);
CREATE INDEX IF NOT EXISTS idx_books_folder        ON books(folder_id);
CREATE INDEX IF NOT EXISTS idx_annotations_book    ON annotations(book_id, percentage ASC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_annotations_kind    ON annotations(kind, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bookmarks_book      ON bookmarks(book_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_items_run    ON import_items(run_id, created_at ASC);

-- Busca Full-Text (FTS5) com remoção de acentos para pt-BR e outros idiomas
CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
    title, author, series, description,
    content='books', content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS annotations_fts USING fts5(
    quote_exact, note_text, chapter_title,
    content='annotations', content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2'
);

-- Triggers de sincronização FTS5 para books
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

-- Triggers de sincronização FTS5 para annotations
CREATE TRIGGER IF NOT EXISTS annotations_ai AFTER INSERT ON annotations BEGIN
    INSERT INTO annotations_fts(rowid, quote_exact, note_text, chapter_title)
    VALUES (new.rowid, new.quote_exact, new.note_text, new.chapter_title);
END;

CREATE TRIGGER IF NOT EXISTS annotations_ad AFTER DELETE ON annotations BEGIN
    INSERT INTO annotations_fts(annotations_fts, rowid, quote_exact, note_text, chapter_title)
    VALUES ('delete', old.rowid, old.quote_exact, old.note_text, old.chapter_title);
END;

CREATE TRIGGER IF NOT EXISTS annotations_au AFTER UPDATE ON annotations BEGIN
    INSERT INTO annotations_fts(annotations_fts, rowid, quote_exact, note_text, chapter_title)
    VALUES ('delete', old.rowid, old.quote_exact, old.note_text, old.chapter_title);
    INSERT INTO annotations_fts(rowid, quote_exact, note_text, chapter_title)
    VALUES (new.rowid, new.quote_exact, new.note_text, new.chapter_title);
END;

-- Mantém books.progress_pct e books.read_status sincronizados com reading_progress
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
