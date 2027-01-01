export interface FocalPoint {
  x: number;
  y: number;
}

export interface PinchGpuTransform {
  relScale: number;
  targetZoom: number;
  tx: number;
  ty: number;
}

export interface CameraState {
  scale: number;
  tx: number;
  ty: number;
}

export interface CameraBounds {
  minTx: number;
  maxTx: number;
  minTy: number;
  maxTy: number;
}

export const DEFAULT_CAMERA: CameraState = { scale: 1, tx: 0, ty: 0 };

export const SPATIAL_MIN_ZOOM = 0.5;
export const SPATIAL_MAX_ZOOM = 4;
export const SPATIAL_DOUBLE_TAP_ZOOM = 2;

export const REFLOW_MIN_FONT_PX = 12;
export const REFLOW_MAX_FONT_PX = 36;
export const REFLOW_DEFAULT_FONT_PX = 18;

/**
 * Calcula novo `scrollLeft`/`scrollTop` para manter exatamente o ponto focal
 * sob os dedos/cursor ao alterar o zoom de `prevZoom` para `nextZoom`.
 */
export function computeFocalScroll(
  scroll: { left: number; top: number },
  focalInContainer: FocalPoint,
  prevZoom: number,
  nextZoom: number,
): { left: number; top: number } {
  const safePrev = Math.max(0.1, prevZoom);
  const ratio = nextZoom / safePrev;
  const contentX = scroll.left + focalInContainer.x;
  const contentY = scroll.top + focalInContainer.y;
  return {
    left: Math.max(0, contentX * ratio - focalInContainer.x),
    top: Math.max(0, contentY * ratio - focalInContainer.y),
  };
}

/**
 * Calcula a transformação GPU instantânea durante pinça ou Ctrl+scroll (zero `setState`),
 * mantendo o ponto focal inicial colado exatamente no ponto médio atual dos dedos/cursor.
 */
export function computePinchGpuTransform(
  startZoom: number,
  startDist: number,
  currDist: number,
  startMidInContent: FocalPoint,
  currMidInContent: FocalPoint,
  minZoom: number,
  maxZoom: number,
): PinchGpuTransform {
  const safeStartDist = Math.max(12, startDist);
  const rawZoom = startZoom * (Math.max(12, currDist) / safeStartDist);
  const targetZoom = Math.max(minZoom, Math.min(maxZoom, rawZoom));
  const relScale = targetZoom / Math.max(0.1, startZoom);
  const tx = currMidInContent.x - startMidInContent.x * relScale;
  const ty = currMidInContent.y - startMidInContent.y * relScale;
  return { relScale, targetZoom, tx, ty };
}

/** Calcula o próximo zoom contínuo para Ctrl+rolagem do mouse no PC. */
export function computeWheelZoomTarget(
  currentZoom: number,
  deltaY: number,
  minZoom: number,
  maxZoom: number,
): number {
  const clampedDelta = Math.max(-240, Math.min(240, Number.isFinite(deltaY) ? deltaY : 0));
  const next = currentZoom * Math.exp(-clampedDelta * 0.0018);
  return Math.max(minZoom, Math.min(maxZoom, Math.round(next * 1000) / 1000));
}

/**
 * Converte fator de pinça em tamanho de fonte inteiro para livros refluíveis,
 * respeitando os limites `[REFLOW_MIN_FONT_PX, REFLOW_MAX_FONT_PX]`.
 */
export function computeReflowFontFromScale(
  startFontPx: number,
  scaleRatio: number,
  minFontPx = REFLOW_MIN_FONT_PX,
  maxFontPx = REFLOW_MAX_FONT_PX,
): number {
  const safeStart = Number.isFinite(startFontPx) ? startFontPx : REFLOW_DEFAULT_FONT_PX;
  const safeScale = Number.isFinite(scaleRatio) && scaleRatio > 0 ? scaleRatio : 1;
  const raw = Math.round(safeStart * safeScale);
  return Math.max(minFontPx, Math.min(maxFontPx, raw));
}

/**
 * Acumula `deltaY` de eventos `wheel` (mouse discreto e trackpad contínuo)
 * para alterar `fontSizePx` em passos suaves sem saltos.
 * Retorna `steps > 0` para aumentar fonte (rolagem para cima) ou `< 0` para diminuir.
 */
export function accumulateWheelFontDelta(
  accumulated: number,
  deltaY: number,
  stepThreshold = 45,
): { steps: number; remainder: number } {
  const safeThreshold = Math.max(10, stepThreshold);
  const safeDelta = Number.isFinite(deltaY) ? Math.max(-240, Math.min(240, deltaY)) : 0;
  // Rolagem para cima (deltaY < 0) amplia (+1); para baixo (deltaY > 0) reduz (-1).
  const total = accumulated - safeDelta;
  const steps = total >= 0 ? Math.floor(total / safeThreshold) : Math.ceil(total / safeThreshold);
  const remainder = total - steps * safeThreshold;
  return { steps, remainder };
}

/** Calcula o próximo zoom/fonte para atalhos `Ctrl +`/`-`/`0` e toque duplo. */
export function computeShortcutZoom(
  current: number,
  action: 'in' | 'out' | 'reset',
  mode: 'spatial' | 'reflow',
): number {
  if (mode === 'reflow') {
    if (action === 'reset') return REFLOW_DEFAULT_FONT_PX;
    const delta = action === 'in' ? 1 : -1;
    return Math.max(REFLOW_MIN_FONT_PX, Math.min(REFLOW_MAX_FONT_PX, Math.round(current + delta)));
  }

  if (action === 'reset') return 1;
  const step = action === 'in' ? 0.15 : -0.15;
  return Math.max(SPATIAL_MIN_ZOOM, Math.min(SPATIAL_MAX_ZOOM, Math.round((current + step) * 100) / 100));
}

/** Detecta se dois toques consecutivos configuram um toque duplo. */
export function isDoubleTap(
  prev: { time: number; x: number; y: number } | null,
  next: { time: number; x: number; y: number },
  maxDelayMs = 260,
  maxDistancePx = 32,
): boolean {
  if (!prev) return false;
  const dt = next.time - prev.time;
  if (dt <= 0 || dt > maxDelayMs) return false;
  return Math.hypot(next.x - prev.x, next.y - prev.y) <= maxDistancePx;
}

/**
 * Calcula os limites de translação `[minTx..maxTx]` e `[minTy..maxTy]`
 * para uma câmera GPU (`transform-origin: 0 0`) de escala `scale`.
 * Quando o conteúdo escalado cabe na viewport, centra automaticamente.
 */
export function computeCameraBounds(
  viewport: { width: number; height: number },
  content: { width: number; height: number },
  scale: number,
): CameraBounds {
  const safeScale = Math.max(0.1, Number.isFinite(scale) ? scale : 1);
  const scaledW = content.width * safeScale;
  const scaledH = content.height * safeScale;

  let minTx: number;
  let maxTx: number;
  if (scaledW > viewport.width) {
    minTx = viewport.width - scaledW;
    maxTx = 0;
  } else {
    const centeredX = (viewport.width - scaledW) / 2;
    minTx = centeredX;
    maxTx = centeredX;
  }

  let minTy: number;
  let maxTy: number;
  if (scaledH > viewport.height) {
    minTy = viewport.height - scaledH;
    maxTy = 0;
  } else {
    const centeredY = (viewport.height - scaledH) / 2;
    minTy = centeredY;
    maxTy = centeredY;
  }

  return { minTx, maxTx, minTy, maxTy };
}

/** Limita rigidamente a câmera dentro dos limites calculados. */
export function clampCamera(camera: CameraState, bounds: CameraBounds): CameraState {
  return {
    scale: camera.scale,
    tx: Math.max(bounds.minTx, Math.min(bounds.maxTx, camera.tx)),
    ty: Math.max(bounds.minTy, Math.min(bounds.maxTy, camera.ty)),
  };
}

/**
 * Aplica resistência elástica (rubber-band) quando a translação ultrapassa `[min, max]`,
 * mantendo sensação física natural e suave nas bordas.
 */
export function applyRubberBand(
  value: number,
  min: number,
  max: number,
  dimension: number,
  resistance = 0.55,
): number {
  if (value >= min && value <= max) return value;
  const safeDim = Math.max(120, dimension);
  if (value < min) {
    const over = min - value;
    const damped = (over * safeDim * resistance) / (safeDim + over * resistance);
    return min - damped;
  }
  const over = value - max;
  const damped = (over * safeDim * resistance) / (safeDim + over * resistance);
  return max + damped;
}

/**
 * Transforma a câmera mantendo o ponto focal `prevFocal` do conteúdo colado
 * exatamente em `nextFocal` (zoom centrado entre os dedos/cursor + movimento simultâneo).
 */
export function zoomCameraAroundPoint(
  camera: CameraState,
  prevFocal: FocalPoint,
  nextFocal: FocalPoint,
  nextScaleRaw: number,
  minScale = SPATIAL_MIN_ZOOM,
  maxScale = SPATIAL_MAX_ZOOM,
): CameraState {
  const safePrevScale = Math.max(0.1, Number.isFinite(camera.scale) ? camera.scale : 1);
  const nextScale = Math.max(minScale, Math.min(maxScale, nextScaleRaw));
  const contentX = (prevFocal.x - camera.tx) / safePrevScale;
  const contentY = (prevFocal.y - camera.ty) / safePrevScale;
  return {
    scale: nextScale,
    tx: nextFocal.x - contentX * nextScale,
    ty: nextFocal.y - contentY * nextScale,
  };
}

/**
 * Avança um passo de física de inércia + retorno elástico às bordas (spring-back).
 * Retorna `settled: true` quando velocidade e desvio das bordas são desprezíveis.
 */
export function stepCameraInertia(
  camera: CameraState,
  velocity: { vx: number; vy: number },
  bounds: CameraBounds,
  dtMs: number,
): { camera: CameraState; velocity: { vx: number; vy: number }; settled: boolean } {
  const dt = Math.max(1, Math.min(48, Number.isFinite(dtMs) ? dtMs : 16.67));
  const target = clampCamera(camera, bounds);
  const outX = camera.tx !== target.tx;
  const outY = camera.ty !== target.ty;

  // Fricção exponencial independente da taxa de quadros (~60Hz/120Hz).
  const frameFactor = dt / 16.6667;
  const friction = Math.pow(0.92, frameFactor);
  const springFactor = 1 - Math.pow(0.76, frameFactor);

  let nextTx = camera.tx;
  let nextTy = camera.ty;
  let nextVx = velocity.vx;
  let nextVy = velocity.vy;

  if (outX) {
    nextTx += (target.tx - camera.tx) * springFactor;
    nextVx = 0;
  } else {
    nextTx += nextVx * dt;
    nextVx *= friction;
    if (nextTx < bounds.minTx || nextTx > bounds.maxTx) {
      nextTx = Math.max(bounds.minTx, Math.min(bounds.maxTx, nextTx));
      nextVx = 0;
    }
  }

  if (outY) {
    nextTy += (target.ty - camera.ty) * springFactor;
    nextVy = 0;
  } else {
    nextTy += nextVy * dt;
    nextVy *= friction;
    if (nextTy < bounds.minTy || nextTy > bounds.maxTy) {
      nextTy = Math.max(bounds.minTy, Math.min(bounds.maxTy, nextTy));
      nextVy = 0;
    }
  }

  const settledX = Math.abs(nextTx - Math.max(bounds.minTx, Math.min(bounds.maxTx, nextTx))) < 0.35 && Math.abs(nextVx) < 0.015;
  const settledY = Math.abs(nextTy - Math.max(bounds.minTy, Math.min(bounds.maxTy, nextTy))) < 0.35 && Math.abs(nextVy) < 0.015;
  const settled = settledX && settledY;

  if (settled) {
    return {
      camera: clampCamera({ scale: camera.scale, tx: nextTx, ty: nextTy }, bounds),
      velocity: { vx: 0, vy: 0 },
      settled: true,
    };
  }

  return {
    camera: { scale: camera.scale, tx: nextTx, ty: nextTy },
    velocity: { vx: nextVx, vy: nextVy },
    settled: false,
  };
}
