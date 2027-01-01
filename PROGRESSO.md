# Progresso do Projeto — Leitor

## Estado atual
- **Fase 0 — PoCs de Alto Risco e Fundação do Repositório:** ✅ **Concluída**
- **Fase 1 — Núcleo de Biblioteca, Importação e Armazenamento:** ✅ **Concluída**
- **Fase 2 — Motores de Leitura (Detalhes + Leitor em Tela Cheia):** ✅ **Concluída**
- **Fase 3 — Anotações, Desenho Livre e Exportação em Markdown:** ✅ **Concluída**
- **Fase 4 — Backup, Restauração, Relocalização e Polimento Final:** ✅ **Concluída**
- **v0.6.0 — Zoom unificado, Tela cheia, Imagens como HQ e Tabelas de leitura:** ✅ **Concluída** (SQLite v6, `versionCode: 6000`)
- **v0.7.0 — Câmera 2D GPU, DnD touch em Tabelas, revisão EPUB, TOC em TXT e CBR/CB7:** ✅ **Concluída** (SQLite v6, `versionCode: 7000`)
- **Última atualização:** 2026-12-31

---

## Decisões tomadas

### Decisões de produto (aprovadas pelo usuário)
1. **Arquivos avulsos no mobile:** Opção **B** — pastas monitoradas usam referência persistente (SAF no Android / Security-Scoped Bookmarks no iOS); arquivos avulsos no mobile terão opção de cópia local (`is_internal_copy`).
2. **Classificação automática Livro / HQ / Mangá:** automática por formato (`CBZ`/`CBR`/`CB7` → HQ ou Mangá quando `ComicInfo.xml` indicar `Manga=Yes` / `YesAndRightToLeft`; demais → Livro), editável manualmente.
3. **Distribuição:** via GitHub (sem lojas).
4. **Desenho livre em EPUB refluível:** Opção **B** — desenho livre completo em PDF, HQs/mangás e layout fixo; em EPUB refluível, camada vetorial ancorada ao bloco/parágrafo (CFI) com metadados de layout original e aviso > 25%.
5. **Escopo do backup:** somente banco SQLite + capas + configurações (com aviso claro de que os arquivos das obras não são incluídos).
6. **Versões mínimas de SO:** Windows 10+ (WebView2), macOS 13+, Linux (WebKitGTK 4.1), Android 10+ (API 29), iOS 16+.
7. **Ajustes de stack aprovados:** `rusqlite` no Rust, leitor próprio unificado de HQ/mangá via streaming `book://` e `TXT` via normalizador para a camada refluível.

### Decisões técnicas registradas
- **`foliate-js` (MIT):** vendorizado em `vendor/foliate-js` no commit `78914aef4466eb960965702401634c2cb348e9b1`.
- **`typescript` `6.0.3`:** compatível com `typescript-eslint@8.77.0`.
- **`rars 0.13.6` (Apache-2.0):** extração pura Rust de CBR (validada em RAR5 *solid*).
- **`image 0.25.10` (`jpeg`, `png`, `webp`, `gif` — MIT OR Apache-2.0):** capas WebP (`thumb` / `detail`).
- **`chardetng 1.0.0` + `encoding_rs 0.8.44` (Apache-2.0 OR MIT):** detecção automática de encoding para arquivos `.txt` (UTF-8, Windows-1252, etc.) e divisão em capítulos semânticos.
- **`@tanstack/react-virtual 3.15.4` (MIT):** virtualização de grade e lista na Biblioteca.
- **Retrocompatibilidade de `AppSettings`:** `readerPrefs` adicionado com `#[serde(default)]`, garantindo leitura sem erro de ajustes salvos na Fase 1.
- **Licenças:** 100% permissivas (zero AGPL).

---

## O que foi entregue na Fase 4

### Backend Rust (`src-tauri/`)
- **`db/mod.rs`:** `Database` agora armazena `db_path: Option<PathBuf>`, extraiu `apply_pragmas_and_migrations`, e adicionou `export_snapshot` (`VACUUM INTO`), `count_books_and_annotations`, `replace_from_file` (validação `PRAGMA integrity_check` + tabela `books` + `user_version`, fechamento de handle no Windows antes da cópia e rollback automático via `.db.pre_restore`) e `reconcile_local_file_availability`.
- **`db/books.rs`:** `relocate_book_file` (revincula arquivo movido/renomeado preservando progresso, avaliação e anotações; bloqueia conflito com outra obra ativa) + teste unitário.
- **`backup/mod.rs`:** `export_backup_zip` e `restore_backup_zip` (ZIP com `manifest.json` contendo `includesBookFiles: false` e aviso explícito, `settings.json`, `leitor.db` e `covers/*.webp`, validação contra Zip Slip / tamanhos abusivos / nomes de capa inválidos, sem novas dependências Cargo) + 2 testes unitários.
- **`commands/backup.rs` & `commands/library.rs`:** comandos IPC `export_backup_zip`, `restore_backup_zip` e `relocate_book_file` registrados em `lib.rs`.
- **`tauri.conf.json`:** título final da janela atualizado para `"Leitor"`.

### Frontend (`src/`) e Release
- **`src/types/domain.ts` & `src/services/tauriApi.ts`:** `BackupExportSummary`, `BackupRestoreSummary`, `exportBackupZip`, `restoreBackupZip` e `relocateBookFile`.
- **`src/state/useAppStore.tsx`:** `reloadSettings` para reaplicar imediatamente tema e preferências restaurados.
- **`src/features/settings/SettingsScreen.tsx`:** seção **Backup e Restauração** com aviso explícito (`role="note"`), exportação `.zip`, restauração `.zip` com confirmação (`role="alertdialog"`), resumo detalhado e indicação de arquivos ausentes pós-restauração; seção **Sobre e Diagnóstico** atualizada.
- **`src/features/details/BookDetailsScreen.tsx`:** botão **Relocalizar arquivo...** exibido quando `fileStatus === 'missing'`.
- **`.github/workflows/release.yml`:** workflow GitHub Actions para releases desktop (Windows, macOS universal e Linux) via tags `v*` ou execução manual.

---

## Resultados das verificações automatizadas (Windows `x86_64`)
- `npm.cmd run typecheck` (`tsc --noEmit`): **exit 0** (0 erros)
- `npm.cmd run lint` (`eslint .`): **exit 0** (0 erros, 2 avisos informativos pré-existentes: `useVirtualizer` em `LibraryScreen.tsx` e `DEFAULT_READER_PREFS` em `useAppStore.tsx`)
- `npm.cmd run test` (`vitest run`): **exit 0** (8 arquivos, **18/18 testes**)
- `npm.cmd run build` (`copy-fonts` + `vite build`): **exit 0** (9,01 s)
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`: **exit 0** (**38/38 testes**)
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **exit 0**
- `cargo build --manifest-path src-tauri/Cargo.toml`: **exit 0** (espaço livre em `C:`: ~40,5 GB)
- Varredura `TODO`/`FIXME` em `src/` e `src-tauri/src/`: **0 ocorrências**

---

## O que ainda NÃO foi testado neste ambiente
- **Android / iOS / macOS / Linux:** sem SDKs/ambientes nativos nesta máquina (o workflow `.github/workflows/release.yml` não foi executado no GitHub ainda).
- **Aviso conhecido do Vite 8:** `vendor/foliate-js/pdf.js` emite aviso de glob inválido (`vendor/pdfjs/*`) por não ser usado (o app utiliza `PdfEngine.tsx` com `pdfjs-dist 6.5.438`). Não afeta o build.
- **Teste interativo real** na janela Tauri desktop: fluxo completo de exportar/restaurar backup `.zip` via diálogo nativo, relocalização de arquivo ausente, leitura em todos os 9 formatos e desenho livre em janela real.

---

## Status final do plano
- [x] **Fase 0** — PoCs de alto risco e fundação
- [x] **Fase 1** — Núcleo de biblioteca, importação e armazenamento
- [x] **Fase 2** — Motores de leitura e tela de detalhes
- [x] **Fase 3** — Anotações, desenho livre e exportação em Markdown
- [x] **Fase 4** — Backup, restauração, relocalização e polimento final

---

## Ciclo de Correções Pós-v0.1.0

### Bloco (a) — Leitor (itens 7, 8, 11, 12 e 13) — ✅ Concluído
- **Visual padrão limpo e layout sem sobreposição (itens 7 e 8):** `ReaderScreen.tsx` passou para `flex flex-col` com HUD iniciando oculto (`hudVisible = false`), `ReaderTopBar` e `ReaderBottomBar` no fluxo normal (não cobrem a página), fundo neutro escuro `#18191B`, página centralizada com largura padrão `~670 px` no desktop e `100%` no mobile (`computeTargetPageWidth`), e `ReaderSegmentedProgressBar.tsx` ultrafina/segmentada no rodapé quando os controles estão ocultos.
- **Progresso consistente no modo contínuo (item 11):** `readerProgress.ts` centraliza `computePagePercentage`, `pageFromFraction`, `formatPageProgressLabel` (`"Página X de Y · Z%"`) e `findCenteredPageNumber`; tanto `PdfEngine.tsx` quanto `ComicEngine.tsx` usam um único listener `scroll` via `requestAnimationFrame` para detectar a página no centro da tela.
- **Animação de virar página ~500 ms + sombra + arraste (item 12):** `tokens.css` (`--duration-page-turn: 500ms`) e `PageTurnAnimator.tsx` reescritos com rotação 3D suave, sombra na dobra, sombra projetada, coalescência (cancela `rAF` anterior) e arraste interativo por dedo/mouse (respeitando `RTL`, `prefers-reduced-motion` e ignorando seleção de texto em PDF).
- **Viradas rápidas sem travar (item 13):** `pdfPageCache.ts` (`LruPageCache`, 7 entradas), cancelamento rigoroso de `RenderTask` + `renderEpochRef`, pré-carregamento em background das vizinhas (`+1`, `-1`, `+2`), `<CanvasMirror />` (sem `toDataURL()` síncrono) e páginas contínuas memoizadas com altura reservada via `aspectRatio` e cópia atômica offscreen.
- **Verificação:** `tsc` exit 0, `eslint` exit 0 (0 erros, 2 avisos pré-existentes), `vitest` **10/10 arquivos (23/23 testes)**, `vite build` exit 0 (16,69 s), `cargo test --lib` **38/38**, `cargo clippy --all-targets -- -D warnings` exit 0.

### Bloco (b) — Desenho e Anotações (itens 9, 10, 14, 15 + StudyNotes) — ✅ Concluído
- **Migração SQLite v3 (`rects_json`):** `src-tauri/migrations/0003_annotation_rects.sql` + `db/mod.rs` (`LATEST_SCHEMA_VERSION = 3`) + `db/annotations.rs` (suporte completo a `rects_json` no CRUD e struct `ExistingAnnotationFields`).
- **Motor de tinta (referência StudyNotes):** `strokeSmoothing.ts` (estabilizador exponencial `off`/`smooth`/`strong` + curvas quadráticas SVG + parse seguro de `rects_json`), `penInput.ts` (rejeição de palma, ponta borracha invertida e modulação por pressão de stylus), `DrawingToolbar.tsx` com seletor de espessura (Fino/Médio/Grosso) e estabilizador.
- **Desenho preso à página e fim do tremor no modo contínuo (itens 9 e 10):** `DrawingOverlay.tsx` global removido; `ReaderAnnotationsContext.tsx` (`useSyncExternalStore` por `locatorKey`) garante que desenhar na página N **não re-renderize** as outras páginas nem o `<canvas>` do PDF; `PageInkOverlay.tsx` é filho direto de cada página (`absolute inset-0`), usa coordenadas `[0..1]`, atualiza o traço ao vivo direto no DOM, trava rolagem (`touch-action: none`), cancela em multi-toque (pinça) e aplica `mix-blend-mode: multiply` no marca-texto em fundos claros.
- **Grifos, comentários e menu de seleção autoajustável (itens 14 e 15):** `HighlightPopover.tsx` reescrito sem largura fixa (`w-max max-w-[calc(100vw-24px)]`), posicionamento direto no DOM via `useLayoutEffect` (flip acima/abaixo + clamp nas 4 bordas) e `onPointerDown` preservando a seleção; `PdfEngine.tsx` captura `range.getClientRects()` normalizados em ambos os modos (paginado e contínuo) e renderiza `PdfHighlightOverlay.tsx` clicável; `ReflowEngine.tsx` protege contra `click` residual e faz fallback de CFI; `ReaderAppearancePanel.tsx` permite editar cor e comentário inline (e destaca `focusedAnnotationId`).
- **Verificação:** `tsc` exit 0, `eslint` exit 0 (0 erros, 5 avisos informativos), `vitest` **12/12 arquivos (29/29 testes)**, `vite build` exit 0 (9,72 s), `cargo test --lib` **38/38**, `cargo clippy --all-targets -- -D warnings` exit 0, `cargo build` exit 0.

### Bloco (c) — Biblioteca e Importação (itens 1, 2 e 3) — ✅ Concluído
- **Migração SQLite v4 (`metadata_edited`):** `src-tauri/migrations/0004_book_metadata_edited.sql` + `db/mod.rs` (`LATEST_SCHEMA_VERSION = 4`, `reconcile_local_file_availability` ignora URIs JSON do Android SAF) + `db/books.rs` (`update_book_metadata`, `update_book_cover`, `list_books_for_reprocess`, `apply_reprocessed_book_data`, `list_books_missing_covers`).
- **Títulos e autores PDF + filtro de lixo + edição manual (item 1):** `formats/metadata.rs` refatorado para leitura em bytes sem conversão prematura para UTF-8; suporta strings literais `(...)` (parênteses aninhados, escapes e octais `\ddd`), hex strings `<...>`, UTF-16BE (`FE FF`), UTF-16LE (`FF FE`), UTF-16 sem BOM, UTF-8, PDFDocEncoding (Annex D.2) e fallback XMP (`<dc:title>`/`<dc:creator>`); descarta lixo como `"Microsoft Word - ... .doc"` e autores de 1 letra (`"A"`), usando `clean_filename_title`. `BookDetailsScreen.tsx` ganhou edição inline de título e autor (marcando `metadata_edited = 1` para proteger contra reprocessamento).
- **Capas automáticas em cache + backfill de PDF em segundo plano (item 2):** fallback de capa no manifest do EPUB (`cover`/`capa` ou primeira imagem raster); extração de capa em MOBI/AZW3 (registros PalmDB via `first_image_index` + EXTH 201/202); `coverBackfillService.ts` renderiza página 1 de PDFs em `<canvas>` offscreen via `pdfjs-dist` + HTTP 206 Range (concorrência 2, `loadingTask.destroy()`, sem travar a UI) e salva via `save_book_cover`; `CoverImage.tsx` corrigiu cache de erro travado e `buildCoverUrl` agora aceita parâmetro de versão `?v=coverHash` (mantendo `platform` como 3º parâmetro). Reprocessamento automático único na inicialização + botão **"Reprocessar títulos e capas"** em `SettingsScreen.tsx`.
- **Importação por pasta e arquivos no Android via SAF (item 3):** `fs_platform/android_saf.rs` atualizado para `tauri-plugin-android-fs 31.0.1` (`pick_dir_and_persist`, `pick_files_and_persist`, `open_file`, `read_dir` recursivo com subpastas e `last_modified`); `open_source_file` unifica leitura `std::fs::File` entre Desktop e `content://`/`FsUri` no `protocol.rs`, `commands/reader.rs`, `formats/comic.rs` (`rars::ArchiveReader::read_reader` e `sevenz_rust2::ArchiveReader::new`), `formats/txt.rs`, `formats/metadata.rs` e `importer/mod.rs`. `ImportScreen.tsx` e `OnboardingScreen.tsx` usam `pickAndImportFolder` / `pickAndImportFiles` automaticamente no Android.
- **Verificação:** `cargo test --lib` **48/48** (antes da remoção do helper não usado `title_from_filename`), `cargo clippy --all-targets -- -D warnings` exit 0 (0 avisos), `cargo build` exit 0, `tsc --noEmit` exit 0, `eslint .` exit 0 (0 erros, 5 avisos informativos), `vitest run` **13/13 arquivos (32/32 testes)**, `vite build` exit 0 (11,86 s).

### Bloco (d) — Coleções, Aparência e Backup (itens 4, 5 e 6) — ✅ Concluído
- **Coleções completas (item 4):** `db/collections.rs` valida nomes duplicados em Unicode `to_lowercase()` (corrigindo `COLLATE NOCASE` ASCII-only para acentos como `"Ficção"`/`"FICÇÃO"`) com mensagens amigáveis; `CollectionsScreen.tsx` ganhou cabeçalho com **Renomear** / **Excluir** dentro da coleção aberta, modal **+ Adicionar obras** com busca e seleção múltipla, e botão **Remover da coleção** com Desfazer em cada card; `BookDetailsScreen.tsx` ganhou formulário inline **+ Nova coleção** (cria e já vincula a obra).
- **Aparências salvas persistentes (item 5):** `db/settings.rs` adicionou `SavedAppearancePreset`, `saved_appearances` e `active_appearance_id` em `AppSettings` (com `#[serde(default)]` retrocompatível); `useAppStore.tsx` serializa gravações (`settingsRef` + `saveChainRef`) evitando perda por corrida; criados `appearancePresets.ts` (+ teste), `SavedAppearancesSection.tsx` reutilizável em `SettingsScreen.tsx` e `ReaderAppearancePanel.tsx` (incluindo seletores de cor customizada com indicador WCAG AA dentro do leitor).
- **Backup e restauração "com os livros" / "sem os livros" + religação por hash (item 6):** `backup/mod.rs` suporta `include_books: bool` em streaming (`CompressionMethod::Stored` + `std::io::copy`, limite 2 GB/obra), extrai obras incluídas para `<data_dir>/books/` (`is_internal_copy = 1`, `file_status = 'available'`), e no modo sem livros faz snapshot local antes de restaurar + religação automática pelo hash BLAKE3; `importer/mod.rs` também religa automaticamente obras `missing` ou inacessíveis ao importar/reescanear pasta (`relinked: usize`, `reason_code = "relinked_by_hash"`), preservando progresso, favoritos, notas, resenhas, grifos, desenhos e coleções; `reconcile_local_file_availability` valida corretamente URIs `content://`/JSON SAF vs paths locais entre desktop e mobile; `commands/backup.rs` e `android_saf.rs` adicionaram `pick_and_export_backup_zip` / `pick_and_restore_backup_zip` (via arquivo temporário em `app_cache_dir`) com `spawn_blocking`.
- **Verificação:** `cargo test --lib` **52/52**, `cargo clippy --all-targets -- -D warnings` exit 0 (0 avisos), `cargo build` exit 0, `tsc --noEmit` exit 0, `eslint .` exit 0 (0 erros, 5 avisos informativos), `vitest run` **14/14 arquivos (33/33 testes)**, `vite build` exit 0 (17,95 s).

## Etapa 1 do Roadmap (Blocos A, B e C — Itens 1 a 17)
- **Bloco A — Bugs críticos:**
  1. **MOBI / AZW3 (`vendor/foliate-js` + `ReflowEngine.tsx`):** `Paginator.#turnPage` protegido com `try...finally` e validação `#canGoToIndex` (elimina travamento permanente de `#locked`); `view.js` `goToTextStart()` tolera `m.type` indefinido/array; `mobi.js` protege `resolveHref`/`splitTOCHref` e corrige typo `{ newType }` → `{ type: newType }` em `KF8`; `ReflowEngine` calcula zonas de toque relativas ao viewport visível (`computeVisibleTapRatio`), deduplica gestos touch/click, usa fallback HTTP 206 `Range` em chunks (4 MB) acima de 60 MB, restaura CFI/fraction com fallback seguro e chama `close()`/`destroy()` no unmount.
  2. **Seleção de texto em PDF (`PdfEngine.tsx` + `src/styles/pdfTextLayer.css`):** substituída a camada manual pela API oficial `new pdfjsLib.TextLayer({ textContentSource, container, viewport })` + `pdfjsLib.setLayerDimensions`, mantendo texto transparente inclusive em `::selection` (elimina texto duplo desalinhado).
  3. **Comentário (`HighlightPopover.tsx` + `ReaderScreen.tsx`):** removido bug de `visibility: 'hidden'` reativo; seleção congelada em `frozenSelection` ao abrir o comentário e ignorando `onTextSelected(null)` enquanto edita; reposicionamento com `window.visualViewport` para teclado virtual.
  4. **Ajustes em HQ (`ComicEngine.tsx` + `computeComicImageDimensions`):** `Largura` ocupa a largura útil (com rolagem vertical), `Altura` contém a página inteira na altura sem corte e `Original` usa `naturalWidth × naturalHeight` com rolagem e pan 2D (desativando arraste de virada quando há overflow horizontal).
  5. **Área segura Android (`tokens.css` + `androidSystemUi.ts` + `scripts/patch-android-mainactivity.mjs` + `release.yml`):** variáveis globais `--safe-top/bottom/left/right` aplicadas em barras, painéis, `TopBar`, `BottomNavMobile`, `SidebarDesktop`, `RailTablet` e FAB mobile; ponte Kotlin em `MainActivity.kt` injetada no CI com `WindowInsetsCompat.Type.systemBars() or displayCutout()`, modo imersivo e brilho nativo (com restauração em `onPause`/`onDestroy`).
- **Bloco B — Gestos, telas e atalhos:**
  6. **Pinça, pan e toque duplo (`useViewportZoomPan.ts`):** integrado em `PdfEngine` e `ComicEngine` (2 dedos fazem pinça focal compatível com modo desenho, 1 dedo faz pan quando ampliado, toque duplo alterna zoom sem virar página).
  7. **Paisagem (celular/tablet):** modo imersivo no Android em paisagem touch, largura total via `computeTargetPageWidth(..., { isTouchLandscape })` e opção de página dupla em HQ, PDF e refluível (`max-column-count="2"`).
  8. **Tablets HD e Full HD:** `useViewportInfo()` distingue retrato/paisagem e `pointer: coarse`; grade da Biblioteca expandida até 6 colunas (`>= 1280px`); drawers do leitor proporcionais (`md:w-96`).
  9. **Atalhos no PC (`readerShortcuts.ts` + `ShortcutsModal.tsx`):** `←/→`, `PageUp/Down`, `Espaço/Shift+Espaço`, `Home/End`, `Ctrl + / - / 0`, `F11` (permissões `core:window:allow-is-fullscreen` / `allow-set-fullscreen`), `Ctrl+F`, `G`, `T`, `B`, `D`, `?`, `Esc`; encaminhamento de `keydown` do iframe do `ReflowEngine` e botão de atalhos no topo (desktop) e em Ajustes.
  10. **Orientação de leitura:** `readingOrientation: 'horizontal' | 'vertical'` sincronizada com `flowMode` em `ReaderAppearancePanel.tsx`.
- **Bloco C — Navegação avançada:**
  11. **Ir para página (`GoToPageModal.tsx`):** atalho `G` ou clique no indicador de página no rodapé, com opção direta ou espiada (Page Flip).
  12. **Localização completa e posição exata:** `ReaderLocation` estendido (`chapterHref`, `chapterProgress`, `fallbackFraction`) e locator contínuo exato em PDF (`{page}@{intraPageRatio}`).
  13. **Sumário interativo (`ReaderLeftPanel.tsx`):** árvore recursiva recolhível com auto-expansão do capítulo atual, busca instantânea, destaque `aria-current="location"`, página inicial e barra/porcentagem por capítulo.
  14. **Capítulo anterior/próximo e progresso por capítulo:** botões na barra inferior quando há capítulos e `prevChapter`/`nextChapter` em `ReflowEngine` e `PdfEngine`.
  15. **Pré-visualização em miniaturas:** `getPageThumbnail` sob demanda com cache LRU em `PdfEngine` (sem limite de 24 páginas), `IntersectionObserver` na aba Páginas, cartão ampliado com "Ir"/"Espiar" antes de navegar e prévia flutuante ao arrastar/passar na barra de progresso.
  16. **Page Flip (`peekAnchor`):** botão na barra superior e opção "Espiar"; suspende gravação de progresso no SQLite e exibe pílula flutuante com "Voltar para onde eu estava" e "Continuar daqui".
  17. **Animação de folha curva (`curvedPageTurnMath.ts` + `CurvedPageTurn.tsx` + `CurvedPageTurnPrototype.tsx`):** malha em 14 faixas verticais baseada no vídeo de referência (curvatura senoidal, verso após 90°, iluminação direcional e sombra projetada difusa), arraste interativo com cancelamento suave, protótipo isolado em PoCs → "Folha Curva" e integrado ao `PageTurnAnimator` (usado por `PdfEngine` e `ComicEngine`).
- **Verificação:** `cargo test --lib` **52/52** (exit 0), `cargo clippy --all-targets -- -D warnings` exit 0, `cargo build` exit 0, `tsc --noEmit` exit 0, `eslint .` exit 0 (0 erros, 5 warnings pré-existentes), `vitest run` **21/21 arquivos (50/50 testes)** (incluindo `scripts/__tests__`), `vite build` exit 0.
- **Pendente para Etapa 2 (aguardando `"continuar"`):** Bloco D (peso da fonte, brilho Android/desktop, temperatura de luz) e Bloco E (dicionários offline **WikDict CC BY-SA 4.0** nos 6 pares + fallback reverso + lematizador EN/PT/ES + histórico no backup).

## Etapa 2 do Roadmap (Blocos D e E — Itens 18 a 22)
- **Bloco D — Aparência e conforto:**
  18. **Peso da fonte (`settings.rs`, `readerStyles.ts`, `ReaderAppearancePanel.tsx`):** `fontWeight` (300–700, passo 50) aplicado em textos refluíveis (`strong`/`h1..h6` mantêm destaque `+200`); desabilitado em PDF e HQ com explicação clara.
  19. **Brilho no leitor (`visualComfort.ts`, `ReaderScreen.tsx`, `androidSystemUi.ts`):** no Android usa `setAndroidScreenBrightness()` na janela nativa e restaura automaticamente ao sair (`onPause`/`onDestroy`/`handleBack`); no desktop aplica escurecimento não-destrutivo sobre a página.
  20. **Temperatura de luz (`visualComfort.ts`, `ReaderScreen.tsx`):** controle contínuo fria (`-100`) a quente (`+100`) com filtro RGBA não-destrutivo (limite reduzido em tema OLED para manter contraste AA).
- **Bloco E — Dicionário bilíngue offline WikDict (CC BY-SA 4.0) e histórico:**
  21. **Dicionários offline (`src-tauri/src/dictionary/`, `DictionaryLookupCard.tsx`, `DictionarySettingsSection.tsx`):**
      - 6 pares oficiais WikDict (`en-pt`, `pt-en`, `en-es`, `es-en`, `pt-es`, `es-pt`) via `ureq` (`rustls`) + `flate2` (MIT OR Apache-2.0), convertidos atomicamente de StarDict ZIP (`.dict` ou `.dict.dz`) para SQLite local (`<data_dir>/dictionaries/{pair}.sqlite3`) com origem, versão e licença **CC BY-SA 4.0** visíveis.
      - Lematizador morfológico EN/PT/ES (`lemmatizer.rs`: `went → go`, `hicieron → hacer`, `fizeram → fazer`, `fazê-lo → fazer`, plurais/gênero/enclíticos/conjugações) validado contra o banco real (zero traduções inventadas).
      - Fallback automático no índice reverso quando o par inverso está instalado (`viaReverse = true`).
      - Detecção inicial do par pelo metadado `language` do livro (`dictionaryLanguage.ts`), troca manual lembrada em `perBookPrefs.dictionaryPair`, e consulta direta pelo botão **Dicionário** no popover de seleção.
  22. **Histórico de palavras consultadas (`0005_dictionary_history.sql`, `db/dictionary.rs`, `DictionaryHistoryTab.tsx`):** migração SQLite **v5** com índices, aba **Histórico do dicionário** em Anotações (busca por palavra/lema/tradução, filtro por obra, data, abrir obra, exclusão individual e limpar com confirmação), incluído automaticamente no **Backup e Restauração** (testado no round-trip).
- **Verificação:** `cargo test --lib` **57/57** (exit 0), `cargo clippy --all-targets -- -D warnings` exit 0 (0 avisos), `cargo build` exit 0, `tsc --noEmit` exit 0, `eslint .` exit 0 (0 erros, 5 warnings pré-existentes), `vitest run` **23/23 arquivos (56/56 testes)**, `vite build` exit 0.

## Release v0.3.0
- Versão atualizada para `0.3.0` em `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `SettingsScreen.tsx` e User-Agent dinâmico em `src-tauri/src/dictionary/mod.rs`.
- `CHANGELOG.md` atualizado com a seção `[0.3.0] - 2026-12-24`.
- `.github/workflows/release.yml` atualizado para disparar automaticamente também no `push` para `main` (além de tags `v*` e `workflow_dispatch`), com `concurrency` e preenchimento automático das notas da release a partir do `CHANGELOG.md`.

## Release v0.4.0 (2026-12-26)
- **Itens 1 e 10 (fundo temático e temperatura só na página):** `ReaderScreen.tsx`, `PdfEngine.tsx`, `ComicEngine.tsx`, `CurvedPageTurn.tsx` e `ReaderSegmentedProgressBar.tsx` passaram a usar tokens de tema (`bg-bg`, `bg-bg-elevated`, `bg-border`, `var(--accent)`), e `tempOverlayColor` foi movido para dentro de cada página (acompanhando zoom, rolagem e animação sem tingir fundo ou controles).
- **Item 2 (pinça via GPU no Android):** `useViewportZoomPan.ts` aplica `transform: translate3d(...) scale(...)` via `requestAnimationFrame` durante a pinça (zero `setState` por frame), renderiza alta resolução só ao soltar e agrupa o pan em `rAF`.
- **Item 3 (Largura/Altura/Original na rolagem vertical):** `computePdfContinuousWidth` em `readerProgress.ts` + ajuste de `PdfEngine.tsx` e `ComicEngine.tsx` preservando a página ao alternar `fitMode`.
- **Item 4 (busca com lupa na aba Páginas):** `ReaderLeftPanel.tsx` localiza, rola suavemente (`scrollIntoView`) e destaca a miniatura (`ring-2 ring-accent`) sem abrir a página.
- **Item 5 (desenho em MOBI sem vazar na virada):** `ReflowEngine.tsx` oculta `PageInkOverlay` ao iniciar transição/arraste (`beginPageTransition`) e vincula a instância à chave do locator (`key={currentLocatorKey}`).
- **Item 6 (botão/gesto Voltar no Android):** `OnBackPressedCallback` em `MainActivity.kt` + pilha `registerAndroidBackHandler` em `androidSystemUi.ts` + `readerOriginRoute` em `useAppStore.tsx` (fecha painéis/menus primeiro; depois salva progresso e volta para `Início` ou `Biblioteca`).
- **Item 7 (brilho relativo ao sistema no Android):** `useSystemBrightness` (padrão `true`) em `settings.rs` e `domain.ts`, `getCurrentSystemBrightness()` em `MainActivity.kt`, `clampBrightnessFromSystem` / `resolveAndroidTargetBrightness` em `visualComfort.ts` e UI em `ReaderAppearancePanel.tsx`.
- **Item 8 (barra de seleção no Android em EPUB/MOBI/PDF):** `onActionModeStarted` em `MainActivity.kt` limpando itens do menu flutuante nativo preservando alças + `selectionchange` (debounce 140 ms) e `contextmenu` prevenido nos iframes de `ReflowEngine.tsx` e na `OfficialPdfTextLayer` de `PdfEngine.tsx`.
- **Item 9 (zonas de toque em MOBI na paisagem):** captura de `touchStartRatio` no `touchstart`, supressão de `click` até 420 ms após `relocate` e reaplicação de estilos em `orientationchange`.
- **Versão e documentação:** `package.json`, `package-lock.json` (`+2/-2`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` (`versionCode: 4000`), `SettingsScreen.tsx`, `README.md`, `CHANGELOG.md` e `PROGRESSO.md`.
- **Verificação:**
  - `npm.cmd run typecheck` (`tsc --noEmit`): **exit 0**
  - `npm.cmd run lint` (`eslint .`): **exit 0** (0 erros, 5 avisos pré-existentes)
  - `npm.cmd run test` (`vitest run`): **exit 0** (23/23 arquivos, **59/59 testes**; `viewportZoomPan.test.ts` reexecutado 4/4 após correção de lint)
  - `npm.cmd run build`: **exit 0** (6,98 s)
  - `cargo test --lib`: **exit 0** (**57/57 testes**)
  - `cargo clippy --all-targets -- -D warnings`: **exit 0** (0 avisos)
  - `cargo build`: **exit 0**
- **Não testado localmente (exige APK / dispositivo Android físico):** `OnBackPressedCallback`, `ActionMode` (`onActionModeStarted`), leitura/restauração real de `SCREEN_BRIGHTNESS`, fluidez da pinça GPU em hardware e rotação paisagem real com MOBI.

## Release v0.5.0 (2026-12-29)
- **Item 1 (Backup/restauração sem 0 bytes):** staging + validação de tamanho (`> 0`) e hash BLAKE3 (rápido e completo) na exportação e restauração (`backup/mod.rs`), substituição atômica sem sobrescrever arquivos válidos por corrompidos, `flush`/`sync_all` + checagem de bytes no Android SAF (`commands/backup.rs`), `reconcile_local_file_availability` exigindo `> 0` bytes (`db/mod.rs`), cabeçalho `X-Leitor-File-Size` + retorno `422` em `protocol.rs`, `resolvePdfByteLength` com fallback `Range: bytes=0-0` (`pdfLoaderUtils.ts`), avisos na UI (`SettingsScreen.tsx`) e 3 novos testes Rust cobrindo todos os 9 formatos e proteção contra 0 bytes.
- **Item 2 (Desempenho Android — números locais antes/depois):**
  - Bundle inicial (`index-*.js`): **650,39 kB** (gzip **186,06 kB**) → **230,86 kB** (gzip **72,42 kB**) (**−64,5% raw / −61,1% gzip**).
  - Motores isolados via `React.lazy`: `ComicEngine` (12,26 kB), `ReflowEngine` (39,27 kB), `PdfEngine` (26,13 kB) + `pdfjs-dist` carregado sob demanda.
  - Rota `book://thumb/{id}/{page}` (240×360 JPEG em cache LRU) + `spawn_blocking` no protocolo `book://`.
  - PDF com teto de megapixels (4 MP touch / 8 MP desktop), liberação explícita de canvases (`width = 0; height = 0` + `page.cleanup()`) no LRU/contínuo, `canvas.toBlob` assíncrono e fila serializada de miniaturas.
  - Aba Páginas virtualizada com `@tanstack/react-virtual` (sem limite de 300 páginas).
  - Monitor de desempenho opcional em Ajustes → Sobre e Diagnóstico (`PerfMonitorOverlay.tsx`) para coleta real no Samsung Galaxy Tab A11+ em release.
- **Itens 3, 4, 5, 6 e 7 (Virar páginas):** commit atômico quando pronto em `PdfEngine` e `ComicEngine`, preferência `pagesLoadedAtOnce` (1–5, padrão 3, preservando par completo em página dupla), animação de livro real girando pela lombada central (LTR/RTL, frente/verso), isolamento de páginas horizontais (`spreadLayout.ts`) e arraste em HQ sem conflitar com zoom (inclusive com animação desativada).
- **Itens 8, 9, 10 e 11 (Zoom e toque):** padrão 100% = página inteira (`fitMode: 'height'`), `Ctrl+rolagem` centrado no cursor no PC sem ampliar a UI, pinça contínua medida em `contentRef` mantendo `transform` GPU até `useLayoutEffect` (zero salto ao soltar) e atraso cancelável no toque simples touch/pen (toque duplo nunca pisca a barra).
- **Itens 12, 13 e 14 (MOBI/AZW3):** `paginator.js` corrigido para não chamar `snap()` em toque parado (elimina `relocate` falso que bloqueava cliques) + deadzone de 10 px, `ReflowEngine` com captura direta no `touchend` + margens fora do iframe + animação direcional leve com sombra (inclusive entre capítulos).
- **Itens 15 e 16 (Tooltips e progresso do capítulo):** `ActionTooltip.tsx` abaixo dos botões no PC (`"Nome (Atalho)"`, apenas mouse/teclado), `computeReflowChapterProgress` cobrindo MOBI6/multi-seção/seção única e `computeTocItemEndPage` + `intraPageRatio` em PDF.
- **Versão e documentação:** `package.json`, `package-lock.json` (`+2/-2`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` (`versionCode: 5000`), `SettingsScreen.tsx`, `README.md`, `CHANGELOG.md` e `PROGRESSO.md`.
- **Verificação:** `cargo test --lib` **60/60**, `cargo clippy --all-targets -- -D warnings` **exit 0**, `cargo build` **exit 0**, `tsc --noEmit` **exit 0**, `eslint .` **exit 0** (0 erros), `vitest run` **26/26 arquivos (72/72 testes)** e `vite build` **exit 0**.
