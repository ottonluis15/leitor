export interface ShortcutEntry {
  keys: string[];
  description: string;
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutEntry[];
}

export const READER_SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Navegação',
    items: [
      { keys: ['←', '→'], description: 'Página anterior / próxima (invertido no mangá)' },
      { keys: ['PageUp', 'PageDown'], description: 'Página anterior / próxima' },
      { keys: ['Espaço'], description: 'Próxima página (Shift + Espaço volta)' },
      { keys: ['Home', 'End'], description: 'Ir para o início / fim da obra' },
      { keys: ['G'], description: 'Ir para uma página específica' },
      { keys: ['T'], description: 'Abrir ou fechar o sumário' },
    ],
  },
  {
    title: 'Zoom e Visualização',
    items: [
      { keys: ['Ctrl', '+'], description: 'Aumentar zoom (ou fonte em livros refluíveis)' },
      { keys: ['Ctrl', '−'], description: 'Diminuir zoom (ou fonte em livros refluíveis)' },
      { keys: ['Ctrl', '0'], description: 'Redefinir zoom / tamanho padrão' },
      { keys: ['F11'], description: 'Alternar tela cheia' },
    ],
  },
  {
    title: 'Ferramentas',
    items: [
      { keys: ['Ctrl', 'F'], description: 'Buscar texto no livro' },
      { keys: ['B'], description: 'Adicionar ou remover marcador' },
      { keys: ['D'], description: 'Ativar ou sair do modo desenho' },
      { keys: ['Ctrl', 'Z'], description: 'Desfazer traço (Shift ou Ctrl+Y refaz)' },
      { keys: ['?'], description: 'Mostrar esta lista de atalhos' },
      { keys: ['Esc'], description: 'Fechar painel, modal, desenho ou alternar barras' },
    ],
  },
];

/**
 * Alterna tela cheia usando a API nativa do Tauri quando disponível,
 * com fallback para a Fullscreen API da WebView.
 */
export async function toggleAppFullscreen(): Promise<boolean> {
  try {
    const tauriWindow = await import('@tauri-apps/api/window');
    if (typeof tauriWindow.getCurrentWindow === 'function') {
      const win = tauriWindow.getCurrentWindow();
      const isFull = await win.isFullscreen();
      await win.setFullscreen(!isFull);
      return !isFull;
    }
  } catch {
    // Fallback web fora do Tauri ou se a permissão não estiver disponível
  }

  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
      return true;
    }
    await document.exitFullscreen?.();
    return false;
  } catch {
    return Boolean(document.fullscreenElement);
  }
}
