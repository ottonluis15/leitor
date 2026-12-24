# Progresso do Projeto — Leitor

## Estado atual
- **Fase 0 — PoCs de Alto Risco e Fundação do Repositório:** ✅ **Concluída**
- **Fase 1 — Núcleo de Biblioteca, Importação e Armazenamento:** ✅ **Concluída**
- **Fase 2 — Motores de Leitura (Detalhes + Leitor em Tela Cheia):** ✅ **Concluída**
- **Fase 3 — Anotações, Desenho Livre e Exportação em Markdown:** ✅ **Concluída**
- **Fase 4 — Backup, Restauração, Relocalização e Polimento Final:** ✅ **Concluída**
- **Última atualização:** 2026-12-23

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
