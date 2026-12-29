import { afterEach, describe, expect, it } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ActionTooltip } from '../ActionTooltip';

function dispatchPointer(el: HTMLElement, type: 'pointerover' | 'pointerout', pointerType: 'mouse' | 'touch') {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'pointerType', { value: pointerType });
  el.dispatchEvent(ev);
}

describe('ActionTooltip (Item 15)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('exibe tooltip com nome e atalho abaixo do botão ao passar o mouse', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ActionTooltip label="Desenhar" shortcut="D">
          <button type="button">Icon</button>
        </ActionTooltip>,
      );
    });

    const btn = container.querySelector('button')!;
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

    await act(async () => {
      dispatchPointer(btn, 'pointerover', 'mouse');
      await new Promise((r) => setTimeout(r, 240));
    });

    const tip = document.body.querySelector('[role="tooltip"]');
    expect(tip).not.toBeNull();
    expect(tip?.textContent).toBe('Desenhar (D)');

    await act(async () => {
      dispatchPointer(btn, 'pointerout', 'mouse');
    });
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it('não exibe tooltip em toque (touch)', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ActionTooltip label="Buscar" shortcut="Ctrl+F">
          <button type="button">Icon</button>
        </ActionTooltip>,
      );
    });

    const btn = container.querySelector('button')!;
    await act(async () => {
      dispatchPointer(btn, 'pointerover', 'touch');
      await new Promise((r) => setTimeout(r, 240));
    });
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();
    await act(async () => root.unmount());
  });
});
