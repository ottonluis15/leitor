-- Migração v3: retângulos normalizados (0..1) para grifos em PDF.
ALTER TABLE annotations ADD COLUMN rects_json TEXT;
