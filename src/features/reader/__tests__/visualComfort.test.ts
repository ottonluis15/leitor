import { describe, expect, it } from 'vitest';
import {
  clampBrightnessFromSystem,
  computeComfortOverlays,
  fontWeightLabel,
  resolveAndroidTargetBrightness,
  temperatureLabel,
} from '../visualComfort';

describe('visualComfort (Itens 18, 19 e 20)', () => {
  it('não aplica escurecimento overlay no Android (brilho é nativo)', () => {
    const res = computeComfortOverlays({
      brightness: 0.3,
      lightTemperature: 0,
      isAndroid: true,
      isOled: false,
    });
    expect(res.dimOpacity).toBe(0);
    expect(res.tempOverlayColor).toBeNull();
  });

  it('aplica escurecimento no desktop quando brilho < 100% e desliga usando brilho do sistema', () => {
    const res = computeComfortOverlays({
      brightness: 0.5,
      useSystemBrightness: false,
      lightTemperature: 0,
      isAndroid: false,
      isOled: false,
    });
    expect(res.dimOpacity).toBeGreaterThan(0.3);
    expect(res.dimOpacity).toBeLessThanOrEqual(0.76);

    const sys = computeComfortOverlays({
      brightness: 0.5,
      useSystemBrightness: true,
      lightTemperature: 0,
      isAndroid: false,
      isOled: false,
    });
    expect(sys.dimOpacity).toBe(0);
  });

  it('resolve brilho relativo ao sistema no Android sem clarear ao reduzir', () => {
    expect(resolveAndroidTargetBrightness(0.5, true, 0.4)).toBeNull();
    expect(resolveAndroidTargetBrightness(0.35, false, 0.4)).toBeCloseTo(0.35, 3);
    expect(clampBrightnessFromSystem(0.95, 0.4)).toBeCloseTo(0.4, 3);
    expect(clampBrightnessFromSystem(0.25, 0.4)).toBeCloseTo(0.25, 3);
  });

  it('gera filtro âmbar para luz quente e azulado suave para fria com limite seguro em OLED', () => {
    const warmLight = computeComfortOverlays({
      brightness: 1,
      lightTemperature: 100,
      isAndroid: false,
      isOled: false,
    });
    const warmOled = computeComfortOverlays({
      brightness: 1,
      lightTemperature: 100,
      isAndroid: false,
      isOled: true,
    });
    const cool = computeComfortOverlays({
      brightness: 1,
      lightTemperature: -80,
      isAndroid: false,
      isOled: false,
    });

    expect(warmLight.tempOverlayColor).toBe('rgba(255, 166, 72, 0.26)');
    expect(warmOled.tempOverlayColor).toBe('rgba(255, 166, 72, 0.18)');
    expect(cool.tempOverlayColor).toContain('rgba(142, 198, 255,');
  });

  it('retorna rótulos legíveis para peso da fonte e temperatura', () => {
    expect(fontWeightLabel(300)).toBe('Leve');
    expect(fontWeightLabel(400)).toBe('Normal');
    expect(fontWeightLabel(700)).toBe('Negrito');
    expect(temperatureLabel(0)).toBe('Neutra');
    expect(temperatureLabel(80)).toBe('Bem quente');
    expect(temperatureLabel(-80)).toBe('Bem fria');
  });
});
