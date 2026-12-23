use std::fs::File;
use std::io::Write;
use std::path::Path;

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// Gera um arquivo EPUB 3 válido contendo payloads XSS e tentativas de rastreamento externo
/// para validação real da PoC 2 (sanitização Rust + CSP rígida + `foliate-js`).
pub fn write_security_test_epub(dest_path: &Path) -> Result<(), String> {
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let file = File::create(dest_path).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);

    // O padrão EPUB exige que `mimetype` seja a primeira entrada, sem compressão.
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    zip.start_file("mimetype", stored).map_err(|e| e.to_string())?;
    zip.write_all(b"application/epub+zip").map_err(|e| e.to_string())?;

    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("META-INF/container.xml", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"##
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.start_file("OEBPS/content.opf", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:00000000-0000-4000-8000-000000000001</dc:identifier>
    <dc:title>EPUB de Teste — Segurança XSS</dc:title>
    <dc:creator>PoC Leitor</dc:creator>
    <dc:language>pt-BR</dc:language>
    <meta property="dcterms:modified">2026-12-23T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="styles.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>"##
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.start_file("OEBPS/nav.xhtml", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="pt-BR">
  <head><title>Sumário</title></head>
  <body>
    <nav epub:type="toc">
      <h1>Sumário</h1>
      <ol>
        <li><a href="ch1.xhtml">Capítulo 1 — Payloads Bloqueados</a></li>
        <li><a href="ch2.xhtml">Capítulo 2 — Leitura Segura</a></li>
      </ol>
    </nav>
  </body>
</html>"##
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.start_file("OEBPS/styles.css", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        r##"@import url("https://tracker.invalid/leaked.css");
body { line-height: 1.65; background-image: url("https://tracker.invalid/bg.png"); }
h1 { margin-bottom: 0.75em; }
p { margin-bottom: 0.9em; }"##
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.start_file("OEBPS/ch1.xhtml", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="pt-BR">
  <head>
    <title>Capítulo 1</title>
    <link rel="stylesheet" href="styles.css"/>
    <link rel="stylesheet" href="https://tracker.invalid/head.css"/>
    <script>document.title = 'XSS_EXECUTED'; window.parent.postMessage('XSS_EXECUTED', '*');</script>
  </head>
  <body onload="alert('XSS')">
    <h1>Capítulo 1 — Teste de Sanitização</h1>
    <p id="p1" onclick="alert('CLICK_XSS')">Se você está lendo este parágrafo sem alertas e sem mudanças no título, as quatro camadas de proteção funcionaram.</p>
    <img src="https://tracker.invalid/pixel.gif" onerror="alert('IMG_XSS')" alt="[pixel externo bloqueado]"/>
    <p><a href="javascript:alert('JS_LINK')">Link javascript: neutralizado</a></p>
    <svg width="160" height="40"><script>alert('SVG_XSS')</script><rect width="160" height="40" rx="8" fill="#c2683c" onload="alert('RECT_XSS')"/></svg>
    <iframe src="https://tracker.invalid/frame"></iframe>
    <p>Avance para o capítulo seguinte para confirmar a paginação e o sumário.</p>
  </body>
</html>"##
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.start_file("OEBPS/ch2.xhtml", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="pt-BR">
  <head>
    <title>Capítulo 2</title>
    <link rel="stylesheet" href="styles.css"/>
  </head>
  <body>
    <h1>Capítulo 2 — Leitura Calma</h1>
    <p id="c2p1">Era uma manhã tranquila. O vento atravessava as páginas abertas com o cheiro leve de papel e café fresco.</p>
    <p id="c2p2">Este conteúdo está sendo servido diretamente pelo protocolo assíncrono book:// em Rust, sanitizado antes de chegar ao motor de renderização.</p>
  </body>
</html>"##
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}
