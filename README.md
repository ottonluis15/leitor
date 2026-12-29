# Leitor — Livros, HQs e Mangás (Offline)

Aplicativo multiplataforma de leitura **100% offline, sem conta e não destrutivo** (nunca modifica os arquivos originais do usuário), construído com Tauri 2, React, TypeScript (`strict`), Tailwind CSS v4 e Rust.

> **Versão atual:** **v0.5.0** — veja todas as novidades em [CHANGELOG.md](./CHANGELOG.md) e o histórico técnico em [PROGRESSO.md](./PROGRESSO.md).

## Formatos suportados
- **Livros refluíveis:** `EPUB`, `MOBI`, `AZW3`, `FB2`, `TXT` (sem DRM).
- **Layout fixo:** `PDF` (streaming via HTTP `206 Partial Content`, `TextLayer` oficial do PDF.js).
- **HQs e mangás:** `CBZ`, `CBR`, `CB7` (extração sob demanda via Rust + cache LRU em disco).

## Principais recursos
- **Biblioteca e organização:** capas em cache (incluindo backfill em segundo plano de PDFs), busca instantânea FTS5 (sem acentos), filtros, ordenação, favoritos, avaliação (1–5 estrelas), resenha, coleções completas (criar, renomear, excluir, adicionar/remover múltiplas obras) e edição manual protegida de título/autor.
- **Importação segura e não destrutiva:** arquivos avulsos ou pastas inteiras com subpastas, detecção de duplicados por hash BLAKE3, religação automática de obras ausentes e suporte persistente ao **Storage Access Framework (SAF)** no Android (`content://`).
- **Leitor em tela cheia:** modos **Paginado (horizontal)** e **Contínuo (vertical)** com barras que não cobrem a página, fundo seguindo o tema ativo, zoom padrão **100% = Tela inteira**, opção **Páginas carregadas por vez (1–5, padrão 3)**, animação de **livro real em página dupla** (giro pela lombada central em LTR/RTL) e **folha curva** em página simples, páginas horizontais exibidas sozinhas sem desalinhar pares, commit atômico sem telas vazias e leitura RTL para mangás.
- **Gestos e navegação avançada:** zoom por pinça contínua via GPU sem saltos no Android, `Ctrl + rolagem` centrado no cursor no PC (sem ampliar a interface), toque duplo sem piscar a barra, arraste em HQ sem conflito com zoom, tooltips `"Nome (Atalho)"` abaixo dos botões no PC, botão/gesto voltar nativo no Android, zonas de toque consistentes após rotação e em MOBI/AZW3, **Ir para página** (`G`), **Sumário interativo** recolhível com progresso real por capítulo em todos os formatos, aba **Páginas** virtualizada com miniaturas leves (`book://thumb/`) e busca por lupa sem abrir a página, prévia flutuante e **Page Flip**.
- **Anotações e desenho livre:** grifos em múltiplas cores e notas de texto (CFI em EPUB/MOBI e retângulos normalizados em PDF), barra de seleção própria no leitor (incluindo dentro de iframes no Android), desenho livre com traços presos à página (`[0..1]`), estabilizador de traço, pressão/borracha de stylus, desfazer/refazer, busca e exportação em Markdown.
- **Conforto visual e dicionário offline:** temas **Branco, Creme, Escuro, Preto (OLED) e Personalizado** (aparências nomeadas e persistentes), fontes embutidas **Inter** e **Literata**, peso da fonte ajustável em refluíveis, controle de brilho (**"Usar brilho do sistema"** no Android sem clarear ao reduzir, restaurando ao sair), temperatura de luz aplicada apenas sobre a página e **6 dicionários bilíngues offline WikDict (PT/EN/ES, CC BY-SA 4.0)** com lematizador morfológico, fallback reverso e histórico de consultas.
- **Atalhos no PC:** `←/→`, `PageUp/Down`, `Espaço/Shift+Espaço`, `Home/End`, `Ctrl +/-/0`, `F11`, `Ctrl+F`, `G`, `T`, `B`, `D`, `?` e `Esc`.
- **Backup e restauração:** `.zip` **sem os livros** (leve, religado pelo hash BLAKE3 ao restaurar/reimportar) ou **com os livros** (completo, em streaming com validação de tamanho `> 0` e hash BLAKE3 via staging atômico sem sobrescrever arquivos válidos), incluindo SQLite v5 e capas em cache.

## Stack técnica
- **Shell nativo:** Tauri 2 (`2.13.1`, `plugin-dialog 2.9.0`, `plugin-fs 2.8.0`)
- **Frontend:** React `19.3.1`, TypeScript `6.0.3` (`strict`), Vite `8.4.5`, Tailwind CSS `4.3.5`, `lucide-react 1.95.0`
- **Banco local:** SQLite gerenciado no Rust via `rusqlite 0.44.0` (`bundled`, `WAL`, `FTS5` com `remove_diacritics 2`, esquema **v5**)
- **Reflow:** [`foliate-js`](https://github.com/johnfactotum/foliate-js) vendorizado em `vendor/foliate-js` (commit `78914aef4466eb960965702401634c2cb348e9b1`, licença MIT, com correções locais para MOBI/AZW3)
- **PDF:** `pdfjs-dist 6.5.438` com `PDFDataRangeTransport` customizado sobre `book://` e `TextLayer` oficial
- **Dicionários:** pacotes **WikDict** (CC BY-SA 4.0) baixados sob demanda via `ureq` (`rustls`) + `flate2`
- **Fontes embutidas:** `Inter` (`@fontsource-variable/inter`) e `Literata` (`@fontsource-variable/literata`) — 100% offline

## Alvos mínimos de SO
- **Windows:** 10+ (WebView2)
- **macOS:** 13+ (WKWebView)
- **Linux:** WebKitGTK 4.1
- **Android:** 10+ (API 29, `versionCode: 5000`)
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
| `ureq`, `flate2` | Cargo | 2.12.1 / 1.1 | MIT OR Apache-2.0 |
| `walkdir` | Cargo | 3.1.1 | Unlicense OR MIT |
| `http`, `http-range`, `percent-encoding`, `uuid`, `serde`, `thiserror` | Cargo | atuais | MIT / Apache-2.0 |
| `foliate-js` | `vendor/foliate-js` | `78914aef` | MIT |
| `@tanstack/react-virtual` | npm | 3.15.4 | MIT |
| `react`, `react-dom`, `vite`, `tailwindcss`, `eslint`, `vitest`, `jsdom` | npm | atuais | MIT |
| `pdfjs-dist`, `typescript` | npm | 6.5.438 / 6.0.3 | Apache-2.0 |
| `lucide-react` | npm | 1.95.0 | ISC |
| `@fontsource-variable/inter`, `@fontsource-variable/literata` | npm | 5.3.x | OFL-1.1 |
| WikDict (Wiktionary / DBnary) | download opcional | sob demanda | CC BY-SA 4.0 |

Nenhum código de projetos AGPL (como Readest) foi copiado ou utilizado.

## Pré-requisitos
- Node.js 20+ e npm
- Rust (`rustup`, MSRV `1.94+`)
- **Windows:** MSVC Build Tools + WebView2 Runtime
- **Android (opcional):** Android SDK/NDK (`ANDROID_HOME`, `NDK_HOME`) + targets Rust (`aarch64-linux-android`, etc.)
- **macOS/iOS (opcional):** macOS com Xcode e CocoaPods

## Como rodar e gerar o build

### Desktop (PowerShell no Windows — use `npm.cmd` se `npm.ps1` estiver bloqueado)
```powershell
npm.cmd install
npm.cmd run tauri dev          # executa o app em desenvolvimento
npm.cmd run typecheck          # TypeScript strict
npm.cmd run lint               # ESLint
npm.cmd run test               # Testes unitários Vitest
npm.cmd run build              # Copia fontes + build de produção Vite
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo build --manifest-path src-tauri/Cargo.toml
npm.cmd run tauri build        # gera o instalador local (Windows/macOS/Linux)
```

### Android e iOS
```bash
npx tauri android init
node scripts/patch-android-mainactivity.mjs   # aplica ponte nativa (área segura, voltar, brilho, ActionMode)
npx tauri android build --apk true            # ou `npx tauri android dev`

# Somente em macOS com Xcode:
npx tauri ios init
npx tauri ios dev
```
> **Nota:** Para iOS, após `tauri ios init`, confirme a presença de `WKAppBoundDomains` (`localhost` e `book:`) no `Info.plist` gerado (referência em `src-tauri/Info.ios.plist`).

## Distribuição via GitHub Releases
O workflow [`.github/workflows/release.yml`](./.github/workflows/release.yml) gera instaladores desktop (Windows, macOS universal e Linux) e o **`.apk` Android** (`arm64`) automaticamente ao enviar commits para `main`, publicar uma tag `v*` ou executar manualmente (`workflow_dispatch`). O script `scripts/patch-android-mainactivity.mjs` é executado automaticamente antes do build Android, e as notas da release são extraídas diretamente de [`CHANGELOG.md`](./CHANGELOG.md).

Para assinatura definitiva do `.apk` (permitindo atualizar por cima mantendo dados locais), configure os 4 secrets no repositório: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD`.

## Estrutura de alto nível
- `vendor/foliate-js/` — `foliate-js` (MIT) fixado no commit `78914aef4466eb960965702401634c2cb348e9b1`.
- `scripts/` — `copy-fonts.mjs` e `patch-android-mainactivity.mjs` (ponte Kotlin para Android).
- `.github/workflows/release.yml` — pipeline de release desktop e Android via GitHub Actions.
- `src/styles/` — tokens CSS (`tokens.css`), `pdfTextLayer.css`, cores de grifo (`highlightColors.ts`) e cálculo WCAG AA (`themes.ts`).
- `src/i18n/` — estrutura de internacionalização (padrão `pt-BR`).
- `src/services/` — protocolo `book://`, `androidSystemUi.ts`, `dictionaryLanguage.ts`, `coverBackfillService.ts` e wrappers IPC tipados.
- `src/components/` — layout responsivo, cards de livro, aparências salvas e componentes de anotação/desenho (`PageInkOverlay`, `HighlightPopover`, `DrawingToolbar`).
- `src/features/` — `onboarding`, `home`, `library`, `collections`, `details`, `reader` (`ReflowEngine`, `PdfEngine`, `ComicEngine`, `CurvedPageTurn`, `DictionaryLookupCard`, `GoToPageModal`, `ShortcutsModal`), `annotations` (incluindo histórico do dicionário), `import`, `settings` e `poc`.
- `src-tauri/migrations/` — migrações SQLite versionadas (`PRAGMA user_version`, v5).
- `src-tauri/src/` — `db`, `backup`, `dictionary`, `export`, `importer`, `security` (`archive_guard`, `html_sanitizer`), `fs_platform` (Desktop/Android SAF/iOS Bookmarks), `cache` (LRU de páginas e capas WebP), `formats` (`comic`, `metadata`, `txt`, `epub_sample`), `protocol` (`book://`) e `commands`.
