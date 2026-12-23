use lol_html::html_content::{ContentType, Element};
use lol_html::{element, rewrite_str, RewriteStrSettings};

const FORBIDDEN_TAGS_SELECTOR: &str =
    "script, iframe, frame, frameset, object, embed, applet, form, base, noscript";

/// Detecta esquemas de URL perigosos ou externos que podem vazar IP/telemetria.
pub fn is_blocked_url(raw: &str) -> bool {
    let normalized: String = raw
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect::<String>()
        .to_lowercase();

    if normalized.is_empty() {
        return false;
    }

    normalized.starts_with("javascript:")
        || normalized.starts_with("vbscript:")
        || normalized.starts_with("data:text/html")
        || normalized.starts_with("data:application/xhtml+xml")
        || normalized.starts_with("data:image/svg+xml")
        || normalized.starts_with("http://")
        || normalized.starts_with("https://")
        || normalized.starts_with("//")
        || normalized.starts_with("ftp://")
        || normalized.starts_with("file://")
}

/// Detecta apenas esquemas executáveis (para permitir links externos `<a href="https://...">`
/// inofensivos se abertos externamente, mas bloqueando `javascript:`/`vbscript:`).
fn is_executable_scheme(raw: &str) -> bool {
    let normalized: String = raw
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect::<String>()
        .to_lowercase();

    normalized.starts_with("javascript:")
        || normalized.starts_with("vbscript:")
        || normalized.starts_with("data:text/html")
        || normalized.starts_with("data:application/xhtml+xml")
}

/// Remove diretivas `@import` e chamadas `url(...)` externas ou `javascript:` de folhas CSS.
pub fn sanitize_css(css: &str) -> String {
    let mut output = String::with_capacity(css.len());
    for line in css.split(';') {
        let lower = line.to_lowercase();
        let trimmed = lower.trim_start();
        if trimmed.starts_with("@import")
            && (lower.contains("http://")
                || lower.contains("https://")
                || lower.contains("//")
                || lower.contains("javascript:"))
        {
            output.push_str("/* @import externo bloqueado */");
            output.push(';');
            continue;
        }
        output.push_str(&strip_external_css_urls(line));
        output.push(';');
    }
    if !css.ends_with(';') && output.ends_with(';') {
        output.pop();
    }
    output
}

fn strip_external_css_urls(input: &str) -> String {
    let lower = input.to_lowercase();
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel_idx) = lower[cursor..].find("url(") {
        let start = cursor + rel_idx;
        result.push_str(&input[cursor..start]);

        let inner_start = start + 4;
        if let Some(rel_end) = input[inner_start..].find(')') {
            let end = inner_start + rel_end;
            let url_raw = input[inner_start..end]
                .trim()
                .trim_matches('"')
                .trim_matches('\'');

            if is_blocked_url(url_raw) {
                result.push_str("none");
            } else {
                result.push_str(&input[start..=end]);
            }
            cursor = end + 1;
        } else {
            result.push_str(&input[start..]);
            return result;
        }
    }

    result.push_str(&input[cursor..]);
    result
}

fn strip_event_handlers_and_urls(el: &mut Element<'_, '_>) {
    let attr_names: Vec<String> = el.attributes().iter().map(|a| a.name()).collect();
    let tag = el.tag_name().to_lowercase();

    for name in attr_names {
        let lower_name = name.to_lowercase();

        // Remove todos os event handlers inline (onclick, onerror, onload, etc.) e srcdoc
        if lower_name.starts_with("on") || lower_name == "srcdoc" || lower_name == "formaction" {
            el.remove_attribute(&name);
            continue;
        }

        if let Some(value) = el.get_attribute(&name) {
            if lower_name == "style" {
                let sanitized = sanitize_css(&value);
                if sanitized != value {
                    let _ = el.set_attribute(&name, &sanitized);
                }
            } else if matches!(
                lower_name.as_str(),
                "src" | "srcset" | "poster" | "data" | "background"
            ) {
                if is_blocked_url(&value) {
                    el.remove_attribute(&name);
                }
            } else if matches!(lower_name.as_str(), "href" | "xlink:href") {
                if tag == "a" || tag == "area" {
                    if is_executable_scheme(&value) {
                        el.remove_attribute(&name);
                    }
                } else if is_blocked_url(&value) {
                    // Bloqueia <link href="https://...">, <image xlink:href="https://...">, etc.
                    el.remove_attribute(&name);
                }
            }
        }
    }
}

/// Sanitiza XHTML, HTML ou SVG de livros (EPUB, FB2, MOBI/AZW3 convertido),
/// preservando a estrutura DOM necessária para CFI e folhas de estilo internas.
pub fn sanitize_markup(input: &str) -> Result<String, String> {
    let settings = RewriteStrSettings::new()
        .append_element_content_handler(element!(FORBIDDEN_TAGS_SELECTOR, |el| {
            el.remove();
            Ok(())
        }))
        .append_element_content_handler(element!("meta[http-equiv]", |el| {
            if let Some(val) = el.get_attribute("http-equiv") {
                if val.eq_ignore_ascii_case("refresh")
                    || val.eq_ignore_ascii_case("content-security-policy")
                {
                    el.remove();
                }
            }
            Ok(())
        }))
        .append_element_content_handler(element!("style", |el| {
            // Garante que estilos internos sejam sanitizados ao final
            el.set_attribute("data-leitor-style", "sanitized").ok();
            Ok(())
        }))
        .append_element_content_handler(lol_html::text!("style", |chunk| {
            let text = chunk.as_str();
            if text.to_lowercase().contains("url(") || text.to_lowercase().contains("@import") {
                let cleaned = sanitize_css(text);
                chunk.replace(&cleaned, ContentType::Text);
            }
            Ok(())
        }))
        .append_element_content_handler(element!("*", |el| {
            strip_event_handlers_and_urls(el);
            Ok(())
        }));

    rewrite_str(input, settings).map_err(|e| format!("Falha ao sanitizar marcação: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_scripts_iframes_and_event_handlers() {
        let dirty = r#"<!DOCTYPE html>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <head>
            <title>Cap 1</title>
            <meta http-equiv="refresh" content="0;url=https://evil.example"/>
            <link rel="stylesheet" href="styles/main.css"/>
            <link rel="stylesheet" href="https://evil.example/track.css"/>
            <script>window.__xss = true; fetch('https://evil.example');</script>
          </head>
          <body onload="alert(1)">
            <p id="p1" class="lead" onclick="steal()">Texto seguro do livro.</p>
            <img src="images/local.png" onerror="alert(2)" alt="local"/>
            <img src="https://evil.example/pixel.gif" alt="tracker"/>
            <a href="javascript:alert(3)">Link malicioso</a>
            <a href="cap2.xhtml#sec">Próximo capítulo</a>
            <svg><script>alert(4)</script><circle onload="alert(5)" r="10"/></svg>
            <iframe src="https://evil.example"></iframe>
            <object data="https://evil.example/x.swf"></object>
          </body>
        </html>"#;

        let clean = sanitize_markup(dirty).expect("sanitize ok");
        let lower = clean.to_lowercase();

        assert!(!lower.contains("<script"));
        assert!(!lower.contains("<iframe"));
        assert!(!lower.contains("<object"));
        assert!(!lower.contains("onload="));
        assert!(!lower.contains("onclick="));
        assert!(!lower.contains("onerror="));
        assert!(!lower.contains("javascript:"));
        assert!(!lower.contains("http-equiv=\"refresh\""));
        assert!(!lower.contains("evil.example/track.css"));
        assert!(!lower.contains("evil.example/pixel.gif"));

        // Preserva estrutura, texto, âncoras CFI e recursos internos
        assert!(clean.contains("id=\"p1\""));
        assert!(clean.contains("class=\"lead\""));
        assert!(clean.contains("Texto seguro do livro."));
        assert!(clean.contains("href=\"styles/main.css\""));
        assert!(clean.contains("src=\"images/local.png\""));
        assert!(clean.contains("href=\"cap2.xhtml#sec\""));
    }

    #[test]
    fn sanitizes_css_external_imports_and_urls() {
        let css = "@import url(\"https://evil.example/font.css\"); body { background: url(https://evil.example/bg.png); font-family: serif; } .local { background: url(../images/bg.png); }";
        let clean = sanitize_css(css);
        assert!(!clean.contains("evil.example"));
        assert!(clean.contains("url(../images/bg.png)"));
        assert!(clean.contains("font-family: serif"));
    }
}
