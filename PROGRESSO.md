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
