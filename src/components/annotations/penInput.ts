/**
 * Utilitários de entrada de caneta stylus e rejeição de palma
 * (referência: `pen_input.dart` do StudyNotes).
 */
export const PALM_CONTACT_THRESHOLD = 48;

export interface PointerLike {
  pointerType: string;
  width?: number;
  height?: number;
  button?: number;
  buttons?: number;
}

/** Rejeita contatos touch amplos compatíveis com a palma da mão apoiada na tela. */
export function isLikelyPalm(e: PointerLike): boolean {
  if (e.pointerType !== 'touch') return false;
  return (
    (e.width ?? 0) >= PALM_CONTACT_THRESHOLD ||
    (e.height ?? 0) >= PALM_CONTACT_THRESHOLD
  );
}

/** Detecta ponta borracha invertida em stylus (padrão W3C Pointer Events: button 5 / bit 32). */
export function isInvertedEraser(e: PointerLike): boolean {
  if (e.pointerType !== 'pen') return false;
  return e.button === 5 || ((e.buttons ?? 0) & 32) !== 0;
}

/** Modula a espessura conforme pressão da caneta stylus (mouse/touch mantêm base fixa). */
export function computeEffectiveWidthRatio(
  baseWidthRatio: number,
  pointerType: string,
  pressure: number,
): number {
  if (pointerType !== 'pen' || pressure <= 0) return baseWidthRatio;
  const clamped = Math.max(0, Math.min(1, pressure));
  const multiplier = 0.65 + clamped * 0.7;
  return baseWidthRatio * multiplier;
}
