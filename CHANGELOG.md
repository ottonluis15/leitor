# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

## [0.7.0] - 2026-12-31

### Adicionado
- **Câmera 2D GPU para zoom e movimento livre (`zoomController.ts` + `useViewportZoomPan.ts`):** movimento 1:1 em todas as direções (incluindo diagonal) via `translate3d(tx, ty, 0) scale(scale)` sem re-renderizar o React por quadro, resistência elástica (*rubber-band*) nas bordas com retorno suave, inércia exponencial após arraste, centralização automática ao reduzir para 100% e suporte a arraste com mouse (`grab`/`grabbing`) e roda do mouse no desktop em página simples, dupla e modo vertical.
- **Arrastar e soltar colunas com mouse e toque em Tabelas (`columnDragMath.ts` + `TableGridView.tsx`):** reordenação via *Pointer Events* (`setPointerCapture` na alça `GripVertical` com `touch-action: none`), prévia flutuante em portal, barra vertical de destino e *auto-scroll* horizontal automático nas bordas, mantendo os botões acessíveis `←`/`→`.
- **Tamanhos reais do EPUB via Central Directory (`get_epub_entry_sizes`):** novo comando Rust que lê os tamanhos descomprimidos sem descompressão, alimentando o cálculo real de progresso de capítulo e livro no `foliate-js`.
- **Sumário automático em EPUB e detecção de sumário em TXT:** geração hierárquica a partir de `<h1>`–`<h3>` (até 60 seções da *spine*) quando o EPUB não possui TOC embutido; detecção em 2 estágios no TXT (`Sumário`/`Índice`/`Contents` com remoção de pontilhado e número de página ligado ao corpo, e fallback estrito para títulos isolados como `Capítulo 1`, `Parte II`, `Prólogo` com proteção contra falsos positivos em prosa e diálogo).
- **Fita de marcador visível no leitor:** indicador persistente no canto superior direito da página (clicável para remover, área de toque de `44×44 px`) mesmo com os controles ocultos, além de ícone preenchido de alto contraste na barra superior em todos os temas.
- **Detecção de formato por *magic bytes* em HQs/mangás (`detect_archive_kind`):** identifica ZIP (`cbz`), RAR (`cbr`) e 7z (`cb7`) pelo conteúdo real do arquivo mesmo quando a extensão estiver errada.
- **VersionCode Android incrementado:** atualizado para `7000` em `src-tauri/tauri.conf.json`.

### Alterado
- **Barras de progresso claras em livros refluíveis (`ReaderHud.tsx`):** exibição separada de `Capítulo: X%` (barra própria) e `Livro: Y%` (slider navegável), usando `tabular-nums` e mantendo valores estáveis ao mudar fonte, zoom ou orientação.
- **Estilo e leitura em EPUB (`readerStyles.ts`):** `box-sizing: border-box`, quebra de palavras longas (`overflow-wrap: break-word` em `body` e `table`), limites de mídia (`max-height: 92vh` e `object-fit: contain`) e margens laterais reduzidas automaticamente em página dupla.
- **Opções unificadas de HQ/mangá (`ReaderAppearancePanel.tsx`):** controle **Página dupla** exibido na mesma seção (**Orientação de leitura**) para CBZ, CBR, CB7 e pastas de imagens, removendo o controle duplicado inferior.
- **Configuração da janela desktop (`tauri.conf.json`):** adicionado `"dragDropEnabled": false` para impedir que o drag-and-drop nativo do Tauri intercepte os gestos da WebView.
- **Renderização em alta resolução sob câmera GPU (`PdfEngine.tsx`):** backing store do canvas renderizado em escala proporcional ao zoom mantendo o tamanho CSS base fixo (`1x`), evitando zoom duplo e preservando o alinhamento exato da `TextLayer`, grifos e desenhos.
- **TXT sem títulos sintéticos (`txtBookAdapter.ts`):** somente entradas reais (`inToc: true`) entram no sumário e recebem `<h1>`; trechos divididos automaticamente não geram entradas falsas.

### Corrigido
- **Progresso zerado/`NaN` em EPUB:** corrigido `loader.getSize: () => 0` no `ReflowEngine.tsx`, adicionado fallback de pesos uniformes no `SectionProgress` (`vendor/foliate-js/progress.js`) e priorizada a fração de conteúdo (`sectionFraction`) sobre `sectionPages` em `computeReflowChapterProgress`.
- **Sumário e âncoras de EPUB:** corrigido fallback `if ((!this.toc || this.toc.length === 0) && ncxPath)` em `vendor/foliate-js/epub.js` (antes `[]` bloqueava `toc.ncx`), normalização `decodeURI`/`decodeURIComponent` em `resolveHref`, `splitTOCHref`, `getHTMLFragment` e `TOCProgress.init`, e cálculo real de frações por seção para cada item do sumário.
- **Revisão geral do EPUB (`protocol.rs` e `ReflowEngine.tsx`):** liberadas as origens locais de fontes embutidas (`http://tauri.localhost`, `https://tauri.localhost`, `tauri:`, `http://localhost:1420`) na `EPUB_STRICT_CSP`, adicionados MIMEs `.avif`, `.otf` e `.smil`, remoção de `?query`/`#hash` antes da validação de path, busca case-insensitive de entradas no ZIP para EPUB 2 antigos, aviso em toast ao bloquear `external-link`, e reaplicação segura de grifos no evento `create-overlay`.
- **Transição pinça ↔ arraste e bloqueio de virada com zoom:** `useViewportZoomPan.ts` agora reancora o ponteiro restante sem saltos ao alternar entre 2 e 1 dedos e bloqueia virada de página por arraste/toque lateral enquanto `isZoomed` estiver ativo.
- **Opção "Página dupla" ausente/escondida em CBR e CB7:** unificada no painel de Aparência para todos os formatos de HQ/mangá.

## [0.6.0] - 2026-12-30

### Adicionado
- **Módulo unificado de zoom (`zoomController.ts` + `useUnifiedZoom`):** centraliza a lógica de pinça, `Ctrl + rolagem`, toque duplo e atalhos (`Ctrl +/-/0`) para todos os formatos (PDF, EPUB, MOBI, AZW3, FB2, TXT, CBZ, CBR, CB7 e imagens).
- **Zoom em livros refluíveis preservando a posição:** `Ctrl + rolagem` (dentro do iframe e nas margens externas) e pinça de 2 dedos alteram `fontSizePx` (`12–36 px`) e reancoram o CFI ou fração de leitura após o re-layout.
- **Botão de tela cheia no leitor (Desktop e Android):** novo `fullscreenController.ts`, botão `Maximize2`/`Minimize2` com tooltip no `ReaderTopBar`, suporte a `F11` e `Esc` para sair no desktop e modo imersivo real no Android (`LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES`, ocultando status bar e barra de navegação), restaurando automaticamente ao sair do leitor ou destruir a Activity.
- **Imagens como HQ (`PNG`, `JPG`, `JPEG`, `WEBP`, `GIF`, `AVIF`):** migração SQLite **v6** (`0006_v060_images_and_tables.sql`) ampliando `books.format` (`imgdir` e `image`) e criando `book_image_pages`; importação de pastas/arquivos de imagens em ordem natural com a primeira imagem como capa, escolha em modal entre **subpastas como capítulos** (integradas ao sumário e navegação anterior/próximo capítulo) ou **subpastas como obras separadas**, suporte no protocolo `book://` (com sniffing AVIF e fallback de miniatura/capa via `<canvas>`) e backup/restauração com e sem os arquivos.
- **Área "Tabelas" de leitura:** nova rota acessível pela barra lateral desktop, trilho tablet e barra inferior mobile, com tabelas `reading_tables` e `reading_table_rows` no SQLite (incluídas automaticamente no backup). Inclui múltiplas tabelas (criar, renomear, duplicar e excluir com desfazer), campos padrão (`Nº` automático, `Título`, `Status de leitura`, `Tipo`, `Observação`), campos personalizados (`Texto`, `Número`, `Data`, `Seleção` com cores de contraste automático e `Caixa de marcar`), reordenação de colunas por arraste ou botões, busca global, filtros, ordenação tipada, visão em **Tabela** (com coluna `Título` fixa no scroll mobile) ou **Cartões** e **Importar do histórico** sem duplicar linhas nem sobrescrever campos editados.
- **VersionCode Android incrementado:** atualizado para `6000` em `src-tauri/tauri.conf.json`.

### Alterado
- **Navegação principal:** adicionado o item **Tabelas** em `SidebarDesktop`, `RailTablet` e `BottomNavMobile`.
- **Reconciliação de arquivos após backup:** para obras `imgdir`/`image`, verifica a existência e tamanho da primeira página em `book_image_pages`.

### Corrigido
- **`Ctrl + rolagem` que falhava em PDF, HQ e margens externas:** trocado o `useEffect([containerRef])` em `useViewportZoomPan` por callback-ref (`attachContainer`), garantindo listeners nativos `wheel` e `touchmove` (`passive: false`) ativos após o carregamento assíncrono e ao alternar entre paginado e contínuo.
- **Pinça que piscava durante o gesto e ao soltar no Android:** adicionada troca atômica (`awaitRenderReady` + `notifyRenderReady` no `PdfEngine`), mantendo o `transform` GPU congelado até a versão nítida terminar de renderizar offscreen; `OfficialPdfTextLayer` agora também só substitui o DOM quando o novo `TextLayer` fica pronto.
- **Pinça que não funcionava em PDF:** removido o retorno antecipado sobre `[data-pdf-text]` em `onPointerDown`, permitindo registrar dois dedos sobre o texto do PDF para iniciar a pinça (cancelando seleção ativa) enquanto um único dedo mantém a seleção livre em zoom 100%.

## [0.5.0] - 2026-12-29

### Adicionado
- **Validação de integridade no backup e restauração:** cada obra exportada ou restaurada passa por arquivo temporário de staging com checagem de tamanho (`> 0` bytes) e hash BLAKE3 (rápido e completo), além de `flush`/`sync_all` nos fluxos Android SAF. Falhas geram avisos detalhados por obra na tela de Ajustes e arquivos vazios/corrompidos nunca sobrescrevem um arquivo válido existente.
- **Cabeçalho `X-Leitor-File-Size` e fallback `Range: bytes=0-0`:** proteção contra WebViews Android que devolvem `Content-Length: 0` em respostas `HEAD`, mais retorno `422` com mensagem clara para arquivos realmente vazios (`0` bytes).
- **Preferência "Páginas carregadas por vez":** controle segmentado `1`, `2`, `3`, `4` ou `5` (padrão `3`) em Ajustes e no painel de Aparência do leitor; em página dupla o par completo é sempre mantido.
- **Animação de livro real em página dupla:** folha girando a partir da lombada central com frente (`0°–90°`), verso desespelhado (`90°–180°`), sombra na lombada e sombra projetada nos dois sentidos de leitura (LTR e RTL).
- **Isolamento de páginas horizontais em página dupla:** páginas com largura maior que altura aparecem sozinhas (`spreadLayout.ts`) sem desalinhar os pares seguintes.
- **Zoom por `Ctrl + rolagem` no PC:** amplia/reduz continuamente o conteúdo centrado no cursor (ou tamanho de fonte em livros refluíveis) sem ampliar a interface.
- **Miniaturas leves (`book://thumb/`) e grade virtualizada:** nova rota de miniaturas redimensionadas em cache LRU no Rust (`240×360` JPEG) e virtualização com `@tanstack/react-virtual` na aba Páginas (removendo o limite de 300 páginas).
- **Carregamento tardio (lazy loading) e monitor de desempenho:** rotas principais e os 3 motores de leitura carregados sob demanda (`React.lazy` + `Suspense`), além de toggle opcional **Monitor de desempenho** em Ajustes → Sobre e Diagnóstico (FPS, abertura, renderização, cache, DOM e RAM JS).
- **Tooltips abaixo dos botões no PC (`ActionTooltip`):** exibe `"Nome (Atalho)"` abaixo de cada botão ao passar o mouse ou focar via teclado (sem disparar em touch) na barra do leitor, barra de desenho, navegação desktop/tablet e painéis laterais.
- **VersionCode Android explícito:** incrementado para `5000` em `src-tauri/tauri.conf.json`.

### Alterado
- **Zoom padrão 100% = página inteira ajustada à tela:** tanto PDF quanto HQ/mangá abrem por padrão no modo **Tela** (`fitMode: 'height'`), contendo a página inteira (ou o par duplo completo) em largura e altura sem corte.
- **Pool de threads no protocolo `book://`:** trocado `std::thread::spawn` por `tauri::async_runtime::spawn_blocking`.
- **Orçamento de memória GPU em PDF:** teto de megapixels adaptativo (`4 MP` touch / `8 MP` desktop), liberação explícita de canvases fora da janela (`width = 0; height = 0` + `page.cleanup()`) no LRU e no modo contínuo, remoção de `toDataURL` síncrono no render principal (substituído por `canvas.toBlob` assíncrono) e fila serializada de miniaturas.

### Corrigido
- **PDFs com erro "file is empty, i.e. its size is zero bytes" após backup/restauração:** corrigidos o staging/validação na exportação/restauração, o `reconcile_local_file_availability` (exige tamanho `> 0`) e a leitura do tamanho real no `PdfEngine` via `X-Leitor-File-Size` + fallback `Range: bytes=0-0`.
- **Tela vazia, página única ou página menor/deslocada ao virar em página dupla:** commit atômico (double-buffer) em `ComicEngine` e `PdfEngine` mantendo o spread atual visível até todas as páginas de destino estarem decodificadas/renderizadas.
- **Arraste em HQ sem conflito com zoom:** em zoom 100% sem overflow horizontal, arrastar avança/volta mesmo com animação desativada; com zoom ou overflow horizontal, arrastar faz pan 2D; segundo dedo cancela a virada imediatamente.
- **Pinça contínua sem saltos no Android:** coordenadas medidas em relação ao `contentRef`, prevenção de zoom nativo em multi-touch e limpeza do `transform` GPU apenas no `useLayoutEffect` após o novo zoom atualizar o DOM.
- **Toque duplo sem piscar a barra de ferramentas:** atraso cancelável (`240 ms`) no toque simples em touch/pen em PDF, HQ e livros refluíveis (cliques de mouse continuam imediatos).
- **MOBI e AZW3 (toques ignorados, centro, laterais e animação):** corrigido o `paginator.js` do `foliate-js` para nunca chamar `snap()` em toque parado (que disparava `relocate` falso e bloqueava cliques), adicionada deadzone de `10 px` no arraste, captura direta no `touchend` + margens fora do iframe no `ReflowEngine` e animação direcional suave com sombra em viradas (inclusive entre capítulos).
- **Porcentagem `"x% do cap."` imprecisa:** corrigido o cálculo em refluíveis (`computeReflowChapterProgress` cobrindo capítulos na mesma seção como MOBI6, multi-seção e seção única via `sectionFraction`/`sectionPages`) e em PDF (hierarquia real de subcapítulos em `computeTocItemEndPage` e offset vertical `intraPageRatio` no modo contínuo).

---

## [0.4.0] - 2026-12-26

### Adicionado
- **Busca de página na aba Páginas:** novo campo numérico com lupa na grade de miniaturas que localiza, rola suavemente até a miniatura e a destaca com anel visual sem abrir a página (ela só abre ao tocar/clicar na miniatura).
- **Opção "Usar brilho do sistema" no leitor:** novo toggle explícito no painel de Aparência (ativo por padrão) que mantém o brilho real do aparelho no Android e desativa o escurecimento no desktop, além de botão rápido para retornar ao sistema.
- **Ponte nativa Android expandida (`MainActivity.kt`):** suporte a `OnBackPressedCallback` (fechar painéis/menus antes de voltar à tela de origem sem fechar o app), leitura real do brilho atual do sistema (`getCurrentSystemBrightness`) e supressão do menu flutuante nativo de seleção (`onActionModeStarted`) preservando seleção e alças.
- **VersionCode Android explícito:** definido `versionCode: 4000` em `src-tauri/tauri.conf.json` (acima do cálculo automático `3000` da v0.3.0).

### Alterado
- **Fundo ao redor da página segue o tema ativo:** substituído o fundo fixo `#18191B` pelos tokens semânticos (`bg-bg`, `bg-bg-elevated`, `bg-border`, `var(--accent)`) em `ReaderScreen`, `PdfEngine`, `ComicEngine`, `CurvedPageTurn` e `ReaderSegmentedProgressBar`, acompanhando temas Branco, Creme, Escuro, Preto (OLED) e Personalizado.
- **Temperatura de luz aplicada somente sobre a página:** o filtro quente/frio foi removido do container geral do leitor e movido para dentro de cada página em `PdfEngine`, `ComicEngine` e `ReflowEngine`, acompanhando zoom, rolagem e animação sem alterar fundo nem controles.
- **Retorno ao sair do leitor:** ao voltar pelo botão da barra ou pelo gesto/botão Voltar no Android, o progresso é salvo e o app retorna à tela de onde a obra foi aberta (`Início` ou `Biblioteca`).

### Corrigido
- **Pinça fluida no Android (`useViewportZoomPan`):** o zoom de 2 dedos agora aplica `transform: translate3d(...) scale(...)` diretamente via GPU (com `requestAnimationFrame` e zero `setState` por frame), mantendo o ponto focal preso aos dedos e renderizando em alta resolução somente ao soltar. O arraste com zoom também foi agrupado via `rAF`.
- **Modos Largura, Altura e Original na rolagem vertical:** `PdfEngine` (via `computePdfContinuousWidth`) e `ComicEngine` agora aplicam os três modos também no modo Vertical (rolagem), preservando a página atual ao alternar.
- **Desenho em MOBI não vaza para a página seguinte:** `ReflowEngine` oculta o `PageInkOverlay` imediatamente no início da transição/arraste e vincula cada traço estritamente à chave do locator atual (`key={currentLocatorKey}`).
- **Brilho no Android não clareia ao reduzir:** o controle parte do brilho real lido do sistema (`clampBrightnessFromSystem`), nunca salta para um nível mais claro ao começar a reduzir e restaura o brilho original ao sair do leitor.
- **Seleção de texto no Android:** combinado o tratamento nativo de `ActionMode` com listener `selectionchange` (debounce de 140 ms) e `contextmenu` prevenido nos iframes de `ReflowEngine` e dentro da `OfficialPdfTextLayer` do `PdfEngine`, exibindo a barra de marca-texto e comentário do app sem perder seleção nem alças.
- **Zonas de toque em MOBI na paisagem:** `touchStartRatio` é capturado no `touchstart` antes do deslocamento do iframe, cliques até `420 ms` após `relocate` são ignorados e os estilos do viewport são reaplicados em `orientationchange` — toques laterais apenas viram página e somente o centro abre o menu.

---

## [0.3.0] - 2026-12-24

### Correções Críticas
- **MOBI e AZW3 estáveis (`foliate-js`):** correção do travamento permanente em `#locked` no `paginator.js` (`try...finally` + validação `#canGoToIndex`), correção de MIME em recursos `KF8`, proteção de `resolveHref`/`splitTOCHref`/`goToTextStart`, zonas de toque calculadas em relação ao viewport visível (fim da alternância próxima/anterior em capítulos longos), deduplicação touch/click, fallback HTTP 206 `Range` em chunks para arquivos > 60 MB, fallback CFI/`fraction` e limpeza `close()`/`destroy()`.
- **Seleção de texto em PDF:** substituída a camada manual pelo `pdfjsLib.TextLayer` + `setLayerDimensions` oficial do PDF.js (`src/styles/pdfTextLayer.css`), mantendo o texto transparente inclusive em `::selection` e eliminando texto duplo desalinhado em qualquer zoom.
- **Comentários preservando seleção:** correção do bug de `visibility: 'hidden'` reativo no popover, congelamento da seleção (`frozenSelection`) enquanto o campo está aberto e reposicionamento compatível com `visualViewport` (teclado virtual no Android).
- **Ajustes de página em HQ/Mangá:** correção real dos modos **Largura** (preenche a largura útil com rolagem vertical), **Altura** (página inteira sem corte) e **Original** (tamanho natural em pixels com rolagem e pan 2D sem corte e sem conflito com arraste de virada).
- **Área segura nativa no Android:** variáveis globais `--safe-top/bottom/left/right` aplicadas nas barras, painéis e navegação mobile, com ponte Kotlin em `MainActivity.kt` (aplicada automaticamente no CI via `scripts/patch-android-mainactivity.mjs`) medindo `systemBars()` e `displayCutout()`.

### Gestos, Telas e Atalhos
- **Zoom por pinça, pan e toque duplo:** controlador unificado por Pointer Events (`useViewportZoomPan`) em PDF e HQ (pinça de 2 dedos centrada nos dedos, inclusive no modo desenho; pan com zoom; toque duplo sem virar página acidentalmente).
- **Paisagem e tablets HD/Full HD:** modo imersivo automático no Android em paisagem touch, aproveitamento total de largura em paisagem, opção de **página dupla** em HQ, PDF e livros refluíveis, detecção de `pointer: coarse` para tablets e grade da Biblioteca até 6 colunas.
- **Atalhos no PC e modal de ajuda:** `←/→`, `PageUp/Down`, `Espaço/Shift+Espaço`, `Home/End`, `Ctrl +/-/0`, `F11` (tela cheia nativa Tauri), `Ctrl+F`, `G` (ir para página), `T` (sumário), `B` (marcador), `D` (desenho), `?` (atalhos) e `Esc`, com encaminhamento de `keydown` de dentro do iframe em livros refluíveis.
- **Orientação de leitura:** controle **Horizontal (páginas)** / **Vertical (rolagem)** sincronizado com o fluxo do leitor.

### Navegação Avançada e Animação
- **Ir para página específica:** modal numérico (`G` ou clicando no indicador de página no rodapé) com opção direta ou **Espiar (Page Flip)**.
- **Localização e posição exata:** exibição de capítulo, página, total, porcentagem e progresso do capítulo, com offset vertical exato salvo em PDF contínuo (`page@ratio`).
- **Sumário interativo:** árvore recursiva recolhível com auto-expansão do capítulo ativo, busca instantânea, destaque `aria-current="location"`, página inicial e barra/porcentagem por capítulo.
- **Capítulos anterior/próximo:** botões dedicados na barra inferior quando a obra possui sumário.
- **Pré-visualização em miniaturas:** geração sob demanda com cache LRU em PDF (sem limite de 24 páginas), `IntersectionObserver` na aba Páginas, cartão ampliado com **Espiar / Ir para pág. X** e miniatura flutuante ao passar/arrastar na barra de progresso.
- **Page Flip:** modo de espiada que congela o salvamento de progresso no SQLite e exibe pílula flutuante com **Voltar para onde eu estava** e **Continuar daqui**.
- **Animação de folha curva:** malha em 14 faixas verticais com curvatura senoidal, verso visível após 90°, iluminação direcional, sombra projetada difusa e cancelamento no meio (protótipo interativo em PoCs → **Folha Curva** e integrado em HQ e PDF página simples; transição suave do `foliate-js` em livros refluíveis).

### Aparência e Conforto Visual
- **Peso da fonte:** ajuste contínuo `300–700` (passo `50`) para textos refluíveis; desabilitado com explicação em PDF e HQ.
- **Brilho no leitor:** controle nativo da janela no Android (com restauração automática ao sair/pausar) e overlay de escurecimento não-destrutivo no desktop.
- **Temperatura de luz:** filtro contínuo de fria (`-100`) a quente (`+100`) sem alterar o arquivo, com opacidade reduzida em Preto (OLED) para preservar contraste.

### Dicionário Bilíngue Offline (WikDict) e Histórico
- **6 pares offline (PT, EN, ES):** download opcional sob demanda dos pacotes oficiais **WikDict (Wiktionary / DBnary · FreeDict+WikDict)** sob licença **CC BY-SA 4.0** (`en-pt`, `pt-en`, `en-es`, `es-en`, `pt-es`, `es-pt`), indexados em SQLite local com atribuição visível em Ajustes e no card do leitor.
- **Lematizador morfológico e fallback reverso:** reconhecimento de formas flexionadas em EN/PT/ES (ex.: `went → go`, `hicieron → hacer`, `fizeram → fazer`, `fazê-lo → fazer`), fallback automático no índice reverso do par inverso instalado, detecção inicial pelo idioma do livro e par lembrado por obra.
- **Histórico de consultas e backup v5:** migração SQLite **v5** (`dictionary_history`), aba **Histórico do dicionário** em Anotações com busca, filtro por obra, data, abrir obra, exclusão individual e limpeza com confirmação — incluído automaticamente no Backup e Restauração.

### CI / Releases
- **Build automático no push para `main`:** o workflow GitHub Actions agora gera automaticamente os instaladores Desktop (Windows, macOS universal, Linux) e o APK Android assinado ao enviar commits para `main` ou tags `v*`, preenchendo as notas da release diretamente a partir deste `CHANGELOG.md`.

---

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
