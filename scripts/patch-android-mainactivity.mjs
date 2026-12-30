import fs from 'node:fs';
import path from 'node:path';

/**
 * Gera o conteúdo Kotlin de MainActivity.kt preservando o `package` original,
 * expondo:
 * - Área segura real (systemBars + displayCutout)
 * - Modo imersivo (ex.: paisagem)
 * - Brilho nativo da janela + leitura do brilho atual do sistema (sem clarear ao reduzir)
 * - Interceptação do botão/gesto voltar delegando para o frontend (fecha painéis/volta sem fechar o app)
 * - Supressão do menu flutuante nativo de seleção (ActionMode) preservando as alças no leitor
 */
export function buildMainActivityKotlin(packageName) {
  return `package ${packageName}

import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ActionMode
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  @Volatile private var webViewRef: WebView? = null
  @Volatile private var safeTopDp: Float = 0f
  @Volatile private var safeBottomDp: Float = 0f
  @Volatile private var safeLeftDp: Float = 0f
  @Volatile private var safeRightDp: Float = 0f
  @Volatile private var suppressSystemSelectionMenu: Boolean = false

  private val backCallback = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      val wv = webViewRef
      if (wv == null) {
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        isEnabled = true
        return
      }
      wv.evaluateJavascript("Boolean(window.__LEITOR_HANDLE_BACK__ && window.__LEITOR_HANDLE_BACK__())") { result ->
        if (result != "true") {
          runOnUiThread {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
          }
        }
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val lp = window.attributes
      lp.layoutInDisplayCutoutMode =
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
      window.attributes = lp
    }
    onBackPressedDispatcher.addCallback(this, backCallback)
    val decor = window.decorView
    ViewCompat.setOnApplyWindowInsetsListener(decor) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val density = view.resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
      safeTopDp = bars.top / density
      safeBottomDp = bars.bottom / density
      safeLeftDp = bars.left / density
      safeRightDp = bars.right / density
      dispatchSafeAreaToWebView()
      insets
    }
    ViewCompat.requestApplyInsets(decor)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webViewRef = webView
    webView.addJavascriptInterface(LeitorAndroidBridge(), "__LeitorAndroidBridge")
    ViewCompat.requestApplyInsets(window.decorView)
    dispatchSafeAreaToWebView()
  }

  override fun onActionModeStarted(mode: ActionMode?) {
    if (suppressSystemSelectionMenu) {
      // Remove os itens da barra flutuante do sistema mantendo a seleção e as alças ativas.
      mode?.menu?.clear()
    }
    super.onActionModeStarted(mode)
  }

  override fun onPause() {
    super.onPause()
    restoreBrightnessInternal()
  }

  override fun onDestroy() {
    restoreBrightnessInternal()
    setImmersiveModeInternal(false)
    webViewRef = null
    super.onDestroy()
  }

  private fun setImmersiveModeInternal(enabled: Boolean) {
    runOnUiThread {
      val controller = WindowInsetsControllerCompat(window, window.decorView)
      controller.systemBarsBehavior =
        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      if (enabled) {
        controller.hide(WindowInsetsCompat.Type.systemBars())
      } else {
        controller.show(WindowInsetsCompat.Type.systemBars())
      }
      dispatchSafeAreaToWebView()
    }
  }

  private fun dispatchSafeAreaToWebView() {
    val wv = webViewRef ?: return
    val top = safeTopDp
    val bottom = safeBottomDp
    val left = safeLeftDp
    val right = safeRightDp
    wv.post {
      wv.evaluateJavascript(
        "window.__LEITOR_SET_SAFE_AREA__?.(\${top},\${bottom},\${left},\${right});",
        null
      )
    }
  }

  private fun readSystemBrightnessNormalized(): Float {
    return try {
      val currentWindowBrightness = window.attributes.screenBrightness
      if (currentWindowBrightness > 0f && currentWindowBrightness <= 1f) {
        return currentWindowBrightness.coerceIn(0.05f, 1.0f)
      }
      val raw = Settings.System.getInt(
        contentResolver,
        Settings.System.SCREEN_BRIGHTNESS,
        128
      )
      val normalized = if (raw > 255) raw / 4095f else raw / 255f
      normalized.coerceIn(0.05f, 1.0f)
    } catch (_: Exception) {
      0.5f
    }
  }

  private fun restoreBrightnessInternal() {
    runOnUiThread {
      val lp = window.attributes
      if (lp.screenBrightness != WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE) {
        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        window.attributes = lp
      }
    }
  }

  private inner class LeitorAndroidBridge {
    @JavascriptInterface
    fun getSafeAreaInsets(): String {
      return "{\\"top\\":\${safeTopDp},\\"bottom\\":\${safeBottomDp},\\"left\\":\${safeLeftDp},\\"right\\":\${safeRightDp}}"
    }

    @JavascriptInterface
    fun getCurrentSystemBrightness(): Float {
      return readSystemBrightnessNormalized()
    }

    @JavascriptInterface
    fun setSuppressSystemSelectionMenu(enabled: Boolean) {
      suppressSystemSelectionMenu = enabled
    }

    @JavascriptInterface
    fun setImmersiveMode(enabled: Boolean) {
      setImmersiveModeInternal(enabled)
    }

    @JavascriptInterface
    fun setScreenBrightness(value: Float) {
      runOnUiThread {
        val clamped = value.coerceIn(0.01f, 1.0f)
        val lp = window.attributes
        lp.screenBrightness = clamped
        window.attributes = lp
      }
    }

    @JavascriptInterface
    fun restoreSystemBrightness() {
      restoreBrightnessInternal()
    }
  }
}
`;
}

export function findMainActivity(javaRoot) {
  if (!fs.existsSync(javaRoot)) return null;
  const stack = [javaRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === 'MainActivity.kt') return full;
    }
  }
  return null;
}

export function patchMainActivityFile(filePath) {
  const original = fs.readFileSync(filePath, 'utf8');
  const pkgMatch = original.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
  if (!pkgMatch) {
    throw new Error(`Não foi possível identificar o package em ${filePath}`);
  }
  const packageName = pkgMatch[1];
  const updated = buildMainActivityKotlin(packageName);
  fs.writeFileSync(filePath, updated, 'utf8');
  return { filePath, packageName };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isDirectRun) {
  const targetArg = process.argv[2];
  const javaRoot = targetArg
    ? path.resolve(targetArg)
    : path.resolve('src-tauri', 'gen', 'android', 'app', 'src', 'main', 'java');
  const found = findMainActivity(javaRoot);
  if (!found) {
    console.error(`MainActivity.kt não encontrado em ${javaRoot}`);
    process.exit(1);
  }
  const result = patchMainActivityFile(found);
  console.log(`Patched ${result.filePath} (package ${result.packageName})`);
}
