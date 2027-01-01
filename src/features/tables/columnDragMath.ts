export interface ColumnHitRect {
  id: string;
  left: number;
  width: number;
}

/**
 * Resolve o ID da coluna de destino para reordenação a partir da coordenada horizontal do ponteiro.
 * Compara o ponteiro contra o ponto médio de cada coluna para fornecer feedback estável e previsível.
 */
export function resolveDropColumnIndex(
  pointerX: number,
  columns: ColumnHitRect[],
): string | null {
  if (columns.length === 0) return null;
  for (const col of columns) {
    const mid = col.left + col.width / 2;
    if (pointerX <= mid) {
      return col.id;
    }
  }
  return columns[columns.length - 1]!.id;
}

/**
 * Calcula a velocidade horizontal de auto-scroll (px por quadro) quando o ponteiro
 * se aproxima das bordas esquerda ou direita do contêiner da tabela.
 */
export function computeAutoScrollVelocity(
  pointerX: number,
  containerLeft: number,
  containerRight: number,
  edgeThreshold = 56,
  maxSpeed = 14,
): number {
  if (containerRight <= containerLeft || edgeThreshold <= 0) return 0;

  const distLeft = pointerX - containerLeft;
  if (distLeft < edgeThreshold) {
    const factor = Math.max(0, Math.min(1, (edgeThreshold - distLeft) / edgeThreshold));
    return -Math.round(factor * maxSpeed * 100) / 100;
  }

  const distRight = containerRight - pointerX;
  if (distRight < edgeThreshold) {
    const factor = Math.max(0, Math.min(1, (edgeThreshold - distRight) / edgeThreshold));
    return Math.round(factor * maxSpeed * 100) / 100;
  }

  return 0;
}
