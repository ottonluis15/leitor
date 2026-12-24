# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

## [0.2.0] - 2026-12-24

### Leitor
- **Visual limpo por padrão:** página centralizada com largura limitada (~670 px no desktop e largura total no celular), fundo escuro neutro (`#18191B`), controles ocultos até serem chamados e barra de progresso fina e segmentada no rodapé.
- **Barras sem sobreposição:** ao exibir as barras superior e inferior, a área de leitura se ajusta ao espaço entre elas em vez de ficar coberta.
- **Progresso consistente no modo contínuo:** detecção da página central da tela via `requestAnimationFrame`, mantendo `"Página X de Y · Z%"` sincronizado entre barra, texto e progresso salvo.
- **Animação de virar página aprimorada:** transição mais suave (~500 ms) com sombra, acompanhamento por dedo ou mouse (respeitando direção RTL em mangás e a preferência "reduzir movimento" do sistema).
- **Viradas rápidas mais estáveis:** cancelamento de renderizações obsoletas de PDF, cache LRU de páginas, pré-carregamento das páginas vizinhas e coalescência de animações para evitar travamentos.

### Desenho e Anotações
- **Traços presos à página:** cada desenho agora usa coordenadas normalizadas (`0` a `1`) dentro da própria página, acompanhando rolagem, zoom e redimensionamento com Pointer Events e `touch-action` adequado.
- **Fim do tremor no modo contínuo:** atualização de estado isolada por página (`useSyncExternalStore`) para que desenhar não re-renderize a página nem o `<canvas>`.
- **Motor de tinta aprimorado (inspirado no StudyNotes):** estabilizador de traço, espessuras ajustáveis, suporte a pressão e ponta borracha de stylus, rejeição de palma e `mix-blend-mode` no marca-texto.
- **Grifos, comentários e menu de seleção:** criação e renderização de grifos normalizados em PDF e CFI em EPUB, edição inline de cor e comentário, e popover de seleção autoajustável que não corta botões perto das bordas da tela.

### Biblioteca e Importação
- **Correção de títulos e autores de PDF:** leitura em bytes dos metadados com suporte a UTF-16BE/LE (com e sem BOM), PDFDocEncoding/Latin-1, strings hexadecimais, escapes/parênteses aninhados e fallback XMP; filtro automático para metadados lixo (como `"Microsoft Word - ... .doc"` ou autores de 1 letra).
- **Edição manual protegida:** nova edição inline de título e autor na tela de detalhes da obra (protegida contra sobrescrita em reprocessamentos futuros via `metadata_edited`).
- **Capas automáticas em cache:** geração de capas de PDF em segundo plano (página 1 via HTTP 206 Range), fallback de capa no manifest de EPUB, extração de capa em MOBI/AZW3, reprocessamento automático na abertura e botão **Reprocessar títulos e capas** em Ajustes.
- **Importação por pasta e arquivos no Android (SAF):** suporte persistente via `tauri-plugin-android-fs` (`content://`), incluindo subpastas, leitura unificada em Desktop e Android para `book://`, HQs (`CBZ`/`CBR`/`CB7`) e `TXT`.

### Coleções, Aparências e Backup
- **Coleções completas:** criação, renomeação e exclusão (inclusive dentro da coleção aberta), modal **+ Adicionar obras** com busca e seleção múltipla, **Remover da coleção** com Desfazer, botão **+ Nova coleção** nos detalhes da obra e validação Unicode de nomes duplicados (com acentos).
- **Aparências salvas e persistentes:** salvamento nomeado de combinações de tema, cores customizadas, fonte, tamanho e espaçamento (`SettingsScreen` e painel do leitor), com persistência serializada no SQLite e indicador de contraste WCAG AA.
- **Backup e restauração "com os livros" ou "sem os livros":** suporte a exportação/restauração completa (streaming ZIP com cópia interna das obras) e leve (apenas dados, capas, coleções, anotações e aparências), religação automática pelo hash BLAKE3 ao restaurar ou reimportar pastas, e integração com o seletor nativo Android (SAF).

---

## [0.1.0] - 2026-12-23

- Lançamento inicial offline e não destrutivo com Tauri 2, React + TypeScript, Rust e SQLite.
- Suporte aos formatos EPUB, PDF, MOBI, AZW3, FB2, TXT, CBZ, CBR e CB7 (sem DRM).
- Importação de arquivos e pastas com detecção de duplicados por hash BLAKE3.
- Biblioteca virtualizada com busca FTS5, filtros, ordenação, favoritos, avaliações, resenhas e coleções.
- Leitor em tela cheia (paginado e contínuo), marcadores, grifos, notas, desenho livre e exportação em Markdown.
- Temas Branco, Creme, Escuro, Preto (OLED) e Personalizado, com fontes Inter e Literata embutidas.
- Backup/restauração inicial em ZIP e workflow GitHub Actions para releases desktop e Android.
