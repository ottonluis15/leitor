import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findMainActivity,
  patchMainActivityFile,
} from '../patch-android-mainactivity.mjs';

describe('patch-android-mainactivity.mjs (Item 5)', () => {
  it('preserva package original e injeta ponte de área segura, modo imersivo e brilho', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leitor-android-patch-'));
    try {
      const pkgDir = path.join(tmpDir, 'com', 'leitor', 'app');
      fs.mkdirSync(pkgDir, { recursive: true });
      const ktPath = path.join(pkgDir, 'MainActivity.kt');
      fs.writeFileSync(ktPath, 'package com.leitor.app\n\nclass MainActivity : TauriActivity()\n', 'utf8');

      const found = findMainActivity(tmpDir);
      expect(found).toBe(ktPath);

      const res = patchMainActivityFile(found!);
      expect(res.packageName).toBe('com.leitor.app');

      const patched = fs.readFileSync(ktPath, 'utf8');
      expect(patched).toContain('package com.leitor.app');
      expect(patched).toContain('WindowInsetsCompat.Type.displayCutout()');
      expect(patched).toContain('window.__LEITOR_SET_SAFE_AREA__');
      expect(patched).toContain('__LeitorAndroidBridge');
      expect(patched).toContain('fun setImmersiveMode');
      expect(patched).toContain('LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES');
      expect(patched).toContain('setImmersiveModeInternal(false)');
      expect(patched).toContain('fun setScreenBrightness');
      expect(patched).toContain('fun getCurrentSystemBrightness');
      expect(patched).toContain('fun setSuppressSystemSelectionMenu');
      expect(patched).toContain('OnBackPressedCallback');
      expect(patched).toContain('window.__LEITOR_HANDLE_BACK__');
      expect(patched).toContain('override fun onActionModeStarted');
      expect(patched).toContain('override fun onPause()');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
