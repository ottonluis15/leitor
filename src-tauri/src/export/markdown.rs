use std::collections::BTreeMap;
use std::path::Path;

use crate::db::annotations::AnnotationItem;

fn color_label(color: &str) -> &str {
    match color {
        "amber" => "Âmbar",
        "sage" => "Verde-sálvia",
        "sky" => "Azul-céu",
        "rose" => "Rosa",
        "lavender" => "Lavanda",
        other => other,
    }
}

fn count_drawing_strokes(drawing_json: Option<&str>) -> usize {
    let Some(raw) = drawing_json else {
        return 0;
    };
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|v| v.get("strokes").and_then(|s| s.as_array()).map(|a| a.len()))
        .unwrap_or(0)
}

/// Renderiza uma lista de anotações em Markdown legível, agrupado por obra.
pub fn render_annotations_markdown(items: &[AnnotationItem]) -> String {
    if items.is_empty() {
        return "# Anotações\n\n_Nenhuma anotação encontrada para os filtros selecionados._\n"
            .to_string();
    }

    let mut by_book: BTreeMap<(String, String), Vec<&AnnotationItem>> = BTreeMap::new();
    for item in items {
        by_book
            .entry((item.book_title.clone(), item.book_id.clone()))
            .or_default()
            .push(item);
    }

    let mut out = String::from("# Anotações do Leitor\n\n");

    for ((title, _book_id), mut group) in by_book {
        group.sort_by(|a, b| {
            let pa = a.percentage.unwrap_or(0.0);
            let pb = b.percentage.unwrap_or(0.0);
            pa.total_cmp(&pb).then_with(|| a.created_at.cmp(&b.created_at))
        });

        let first = group[0];
        out.push_str(&format!("## {title}\n"));
        let mut meta_parts = Vec::new();
        if let Some(ref author) = first.book_author {
            meta_parts.push(author.clone());
        }
        meta_parts.push(first.book_format.to_uppercase());
        out.push_str(&format!("*{}*\n\n", meta_parts.join(" · ")));

        for item in group {
            let mut location_parts = Vec::new();
            if let Some(ref ch) = item.chapter_title {
                if !ch.is_empty() {
                    location_parts.push(ch.clone());
                }
            }
            if let Some(p) = item.page_number {
                location_parts.push(format!("Pág. {p}"));
            }
            if let Some(pct) = item.percentage {
                location_parts.push(format!("{}%", pct.round() as i64));
            }
            let location_str = if location_parts.is_empty() {
                String::new()
            } else {
                format!(" ({})", location_parts.join(" · "))
            };

            match item.kind.as_str() {
                "highlight" => {
                    let color = color_label(&item.color);
                    out.push_str(&format!("### Grifo · {color}{location_str}\n"));
                    if let Some(ref quote) = item.quote_exact {
                        for line in quote.lines() {
                            out.push_str(&format!("> {line}\n"));
                        }
                        out.push('\n');
                    }
                    if let Some(ref note) = item.note_text {
                        if !note.trim().is_empty() {
                            out.push_str(&format!("**Nota:** {}\n\n", note.trim()));
                        }
                    }
                }
                "note" => {
                    out.push_str(&format!("### Nota{location_str}\n"));
                    if let Some(ref note) = item.note_text {
                        out.push_str(&format!("{}\n\n", note.trim()));
                    }
                }
                "drawing" => {
                    let strokes = count_drawing_strokes(item.drawing_json.as_deref());
                    out.push_str(&format!(
                        "### Desenho livre{location_str}\n_{strokes} traço(s) salvo(s) sobre a página._\n\n"
                    ));
                    if let Some(ref note) = item.note_text {
                        if !note.trim().is_empty() {
                            out.push_str(&format!("**Nota:** {}\n\n", note.trim()));
                        }
                    }
                }
                _ => {}
            }
        }

        out.push_str("---\n\n");
    }

    out
}

pub fn write_markdown_file(path: &Path, markdown: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, markdown.as_bytes()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_grouped_markdown_with_highlights_notes_and_drawings() {
        let items = vec![
            AnnotationItem {
                id: "1".into(),
                book_id: "b1".into(),
                book_title: "Dom Casmurro".into(),
                book_author: Some("Machado de Assis".into()),
                book_format: "epub".into(),
                kind: "highlight".into(),
                color: "amber".into(),
                locator_type: "cfi".into(),
                locator_value: "epubcfi(/6/2)".into(),
                quote_exact: Some("Olhos de ressaca.".into()),
                quote_prefix: None,
                quote_suffix: None,
                note_text: Some("Metáfora central.".into()),
                drawing_json: None,
                rects_json: None,
                chapter_title: Some("Cap. XXXII".into()),
                page_number: Some(42),
                percentage: Some(30.0),
                created_at: 1,
                updated_at: 1,
            },
            AnnotationItem {
                id: "2".into(),
                book_id: "b1".into(),
                book_title: "Dom Casmurro".into(),
                book_author: Some("Machado de Assis".into()),
                book_format: "epub".into(),
                kind: "drawing".into(),
                color: "sky".into(),
                locator_type: "cfi".into(),
                locator_value: "epubcfi(/6/4)".into(),
                quote_exact: None,
                quote_prefix: None,
                quote_suffix: None,
                note_text: None,
                drawing_json: Some(r#"{"strokes":[{},{"id":"x"}]}"#.into()),
                rects_json: None,
                chapter_title: Some("Cap. XXXIII".into()),
                page_number: Some(45),
                percentage: Some(32.0),
                created_at: 2,
                updated_at: 2,
            },
        ];

        let md = render_annotations_markdown(&items);
        assert!(md.contains("## Dom Casmurro"));
        assert!(md.contains("*Machado de Assis · EPUB*"));
        assert!(md.contains("> Olhos de ressaca."));
        assert!(md.contains("**Nota:** Metáfora central."));
        assert!(md.contains("2 traço(s) salvo(s)"));

        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("export.md");
        write_markdown_file(&file, &md).expect("write md");
        assert_eq!(std::fs::read_to_string(&file).expect("read"), md);
    }
}
