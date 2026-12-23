# Leitor — Livros, HQs e Mangás (Offline)

Aplicativo multiplataforma de leitura **100% offline, sem conta e não destrutivo** (nunca modifica os arquivos originais do usuário), construído com Tauri 2, React, TypeScript (`strict`), Tailwind CSS v4 e Rust.

> **Estado atual:** **Todas as fases concluídas (Fase 0 → Fase 4 — Backup, Restauração, Relocalização e Release GitHub)**. Veja o histórico completo em [PROGRESSO.md](./PROGRESSO.md).

## Formatos previstos
- **Livros refluíveis:** `EPUB`, `MOBI`, `AZW3`, `FB2`, `TXT` (sem DRM).
- **Layout fixo:** `PDF` (streaming via HTTP `206 Partial Content`).
- **HQs e mangás:** `CBZ`, `CBR`, `CB7` (extração sob demanda via Rust + cache LRU em disco).

## Stack técnica
- **Shell nativo:** Tauri 2 (`2.13.1`, `plugin-dialog 2.9.0`, `plugin-fs 2.8.0`)
- **Frontend:** React `19.3.1`, TypeScript `6.0.3` (`strict`), Vite `8.4.5`, Tailwind CSS `4.3.5`, `lucide-react 1.95.0`
- **Banco local:** SQLite gerenciado no Rust via `rusqlite 0.44.0` (`bundled`, `WAL`, `FTS5` com `remove_diacritics 2`)
- **Reflow:** [`foliate-js`](https://github.com/johnfactotum/foliate-js) vendorizado em `vendor/foliate-js` (commit `78914aef4466eb960965702401634c2cb348e9b1`, licença MIT)
- **PDF:** `pdfjs-dist 6.5.438` com `PDFDataRangeTransport` customizado sobre `book://`
- **Fontes embutidas:** `Inter` (`@fontsource-variable/inter`) e `Literata` (`@fontsource-variable/literata`) — 100% offline

## Alvos mínimos de SO
- **Windows:** 10+ (WebView2)
- **macOS:** 13+ (WKWebView)
- **Linux:** WebKitGTK 4.1
- **Android:** 10+ (API 29)
- **iOS:** 16+

## Licenças das dependências principais (zero AGPL)

| Dependência | Origem | Versão | Licença |
|---|---|---|---|
| `tauri`, `tauri-build`, `tauri-plugin-dialog`, `tauri-plugin-fs` | Cargo / npm | 2.x | Apache-2.0 OR MIT |
| `tauri-plugin-android-fs` | Cargo (Android) | 31.0.1 | MIT OR Apache-2.0 |
| `tauri-plugin-scoped-bookmarks` | Cargo (iOS/macOS) | 0.1.0 | MIT OR Apache-2.0 |
| `rusqlite` (`bundled`) | Cargo | 0.44.0 | MIT |
| `lol_html` | Cargo | 3.0.3 | BSD-3-Clause |
| `zip` | Cargo | 9.10.1 | MIT |
| `sevenz-rust2` | Cargo | 0.30.0 | Apache-2.0 |
| `rars` | Cargo | 0.13.6 | Apache-2.0 |
| `blake3` | Cargo | 1.8.9 | CC0-1.0 OR Apache-2.0 |
| `image` (`jpeg`, `png`, `webp`, `gif`) | Cargo | 0.25.10 | MIT OR Apache-2.0 |
| `quick-xml` | Cargo | 0.43.0 | MIT |
| `chardetng`, `encoding_rs` | Cargo | 1.0.0 / 0.8.44 | Apache-2.0 OR MIT |
| `walkdir` | Cargo | 3.1.1 | Unlicense OR MIT |
| `http`, `http-range`, `percent-encoding`, `uuid`, `serde`, `thiserror` | Cargo | atuais | MIT / Apache-2.0 |
| `foliate-js` | `vendor/foliate-js` | `78914aef` | MIT |
| `@tanstack/react-virtual` | npm | 3.15.4 | MIT |
| `react`, `react-dom`, `vite`, `tailwindcss`, `eslint`, `vitest`, `jsdom` | npm | atuais | MIT |
| `pdfjs-dist`, `typescript` | npm | 6.5.438 / 6.0.3 | Apache-2.0 |
| `lucide-react` | npm | 1.95.0 | ISC |
| `@fontsource-variable/inter`, `@fontsource-variable/literata` | npm | 5.3.x | OFL-1.1 |

Nenhum código de projetos AGPL (como Readest) foi copiado ou utilizado.

## Pré-requisitos
- Node.js 20+ e npm
- Rust (`rustup`, MSRV `1.94+`)
- **Windows:** MSVC Build Tools + WebView2 Runtime
- **Android (opcional):** Android SDK/NDK (`ANDROID_HOME`, `NDK_HOME`) + targets Rust (`aarch64-linux-android`, etc.)
- **macOS/iOS (opcional):** macOS com Xcode e CocoaPods

## Comandos úteis

### Desktop (PowerShell no Windows — use `npm.cmd` se `npm.ps1` estiver bloqueado)
```powershell
npm.cmd install
npm.cmd run tauri dev          # abre o app desktop Tauri 2 (workbench da Fase 0)
npm.cmd run typecheck          # TypeScript strict
npm.cmd run lint               # ESLint
npm.cmd run test               # Testes unitários Vitest
npm.cmd run build              # Copia fontes + build de produção Vite
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo build --manifest-path src-tauri/Cargo.toml
```

### Mobile (quando o SDK nativo estiver instalado)
```bash
npx tauri android init
npx tauri android dev

# Somente em macOS com Xcode:
npx tauri ios init
npx tauri ios dev
```
> **Nota:** Para iOS, após `tauri ios init`, confirme a presença de `WKAppBoundDomains` (`localhost` e `book:`) no `Info.plist` gerado (referência em `src-tauri/Info.ios.plist`).

## Backup e Restauração
Na tela **Ajustes → Backup e Restauração**, é possível exportar e restaurar um arquivo `.zip` contendo:
- **Banco SQLite** (`leitor.db`, snapshot consistente via `VACUUM INTO`) com biblioteca, progresso, favoritos, coleções, avaliações, resenhas, marcadores e anotações.
- **Capas em cache** (`covers/*.webp`).
- **Configurações** (`settings.json` para inspeção + embutidas no banco).
- **Manifesto** (`manifest.json` com versão do esquema e aviso explícito).

> **Aviso importante:** os **arquivos originais das obras** (`EPUB`, `PDF`, `MOBI`, `AZW3`, `FB2`, `TXT`, `CBZ`, `CBR`, `CB7`) **não são incluídos no backup** e devem ser mantidos separadamente. Caso os caminhos mudem em outro dispositivo, utilize o botão **Relocalizar arquivo...** na tela de detalhes da obra.

## Distribuição via GitHub Releases
O workflow [`.github/workflows/release.yml`](./.github/workflows/release.yml) gera instaladores desktop (Windows, macOS universal e Linux) e o **`.apk` Android** (`arm64`) automaticamente na mesma release ao publicar uma tag `v*` ou por execução manual (`workflow_dispatch`). Para assinatura definitiva do `.apk` (permitindo atualizar por cima mantendo dados locais), configure os 4 secrets no repositório: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD` (caso ausentes, o workflow gera uma assinatura temporária apenas para teste).

## Estrutura de alto nível
- `vendor/foliate-js/` — `foliate-js` (MIT) fixado no commit `78914aef4466eb960965702401634c2cb348e9b1`.
- `.github/workflows/release.yml` — pipeline de release desktop via GitHub Actions.
- `src/styles/` — tokens CSS (`tokens.css`), cores de grifo (`highlightColors.ts`) e cálculo WCAG AA (`themes.ts`).
- `src/i18n/` — estrutura de internacionalização (padrão `pt-BR`).
- `src/services/` — resolução multiplataforma do protocolo `book://` e wrappers IPC tipados.
- `src/components/` — layout responsivo, cards de livro, `StarRating`, estados de vazio/erro e componentes de anotação/desenho.
- `src/features/` — `onboarding`, `home`, `library`, `collections`, `details`, `reader` (`ReflowEngine`, `PdfEngine`, `ComicEngine`), `annotations`, `import`, `settings` e `poc`.
- `src-tauri/migrations/` — migrações SQLite versionadas (`PRAGMA user_version`, v2).
- `src-tauri/src/` — `db`, `backup`, `export`, `importer`, `security` (`archive_guard`, `html_sanitizer`), `fs_platform` (Desktop/Android SAF/iOS Bookmarks), `cache` (LRU de páginas e capas WebP), `formats` (`comic`, `metadata`, `txt`, `epub_sample`), `protocol` (`book://`) e `commands`.
