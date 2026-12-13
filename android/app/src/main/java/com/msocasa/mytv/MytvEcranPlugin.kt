package com.msocasa.mytv

import android.view.WindowManager
import android.webkit.WebView
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.WebViewListener
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Ecran allume pendant une lecture LOCALE (US-49 CA1), sans rien demander a l'interface : un petit
 * script injecte a chaque page suit les evenements des <video>/<audio> et appelle `lecture`.
 * Pendant une diffusion vers un televiseur, l'interface arrete la lecture locale (US-50 CA4) :
 * aucun media ne joue, l'ecran peut s'eteindre.
 */
@CapacitorPlugin(name = "MytvEcran")
class MytvEcranPlugin : Plugin() {
    companion object {
        const val SCRIPT = """(function () {
  if (window.__mytvEcran || !window.Capacitor || !window.Capacitor.nativePromise) return;
  window.__mytvEcran = true;
  var dernier = null;
  function suivre() {
    var actif = Array.prototype.some.call(document.querySelectorAll('video, audio'), function (m) {
      return !m.paused && !m.ended;
    });
    if (actif === dernier) return;
    dernier = actif;
    window.Capacitor.nativePromise('MytvEcran', 'lecture', { active: actif }).catch(function () {});
  }
  ['playing', 'play', 'pause', 'ended', 'emptied', 'abort', 'error'].forEach(function (e) {
    document.addEventListener(e, function () { setTimeout(suivre, 0); }, true);
  });
  setInterval(suivre, 5000);
})();"""
    }

    override fun load() {
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageLoaded(webView: WebView) {
                webView.evaluateJavascript(SCRIPT, null)
            }
        })
    }

    @PluginMethod
    fun lecture(call: PluginCall) {
        val active = call.getBoolean("active", false) ?: false
        activity.runOnUiThread {
            if (active) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            call.resolve()
        }
    }
}
