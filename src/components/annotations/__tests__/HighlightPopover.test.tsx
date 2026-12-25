import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { HighlightPopover, type TextSelectionInfo } from '../HighlightPopover';

const sampleSelection: TextSelectionInfo = {
  locatorType: 'pdf_page',
  locatorValue: '4',
  quoteExact: 'Era uma vez uma frase selecionada.',
  quotePrefix: '',
  quoteSuffix: '',
  chapterTitle: 'Página 4',
  pageNumber: 4,
  percentage: 25,
  x: 160,
  y: 220,
  selectionRect: { left: 100, top: 200, right: 240, bottom: 220 },
  rects: [{ x: 0.2, y: 0.3, width: 0.4, height: 0.03 }],
};

describe('HighlightPopover (Item 3)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('preserva a seleção e mantém o campo de comentário visível ao perder seleção do browser', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const onHighlight = vi.fn();
    const onCopy = vi.fn();
    const onClose = vi.fn();
    const onNoteModeChange = vi.fn();

    await act(async () => {
      root.render(
        <HighlightPopover
          selection={sampleSelection}
          onHighlight={onHighlight}
          onCopy={onCopy}
          onClose={onClose}
          onNoteModeChange={onNoteModeChange}
        />,
      );
    });

    const commentBtn = container.querySelector(
      'button[aria-label="Adicionar comentário ao grifo"]',
    ) as HTMLButtonElement | null;
    expect(commentBtn).not.toBeNull();

    await act(async () => {
      commentBtn!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      commentBtn!.click();
    });

    expect(onNoteModeChange).toHaveBeenCalledWith(true);

    // Simula o pai perdendo selection (ex.: colapso de window.getSelection() no WebView Android).
    await act(async () => {
      root.render(
        <HighlightPopover
          selection={null}
          onHighlight={onHighlight}
          onCopy={onCopy}
          onClose={onClose}
          onNoteModeChange={onNoteModeChange}
        />,
      );
    });

    const dialog = container.querySelector('[role="dialog"]') as HTMLDivElement | null;
    expect(dialog).not.toBeNull();
    expect(dialog!.style.visibility).toBe('visible');

    const textarea = container.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(textarea).not.toBeNull();

    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeSetter?.call(textarea, 'Minha observação importante');
      textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(dialog!.style.visibility).toBe('visible');

    const form = container.querySelector('form') as HTMLFormElement | null;
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(onHighlight).toHaveBeenCalledTimes(1);
    expect(onHighlight).toHaveBeenCalledWith(
      'amber',
      'Minha observação importante',
      sampleSelection,
    );

    await act(async () => {
      root.unmount();
    });
  });
});
