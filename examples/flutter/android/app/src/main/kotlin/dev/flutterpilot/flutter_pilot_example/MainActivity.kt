package dev.flutterpilot.flutter_pilot_example

import android.Manifest
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URI
import java.util.concurrent.atomic.AtomicInteger

class MainActivity : FlutterActivity() {
    private var pending: MethodChannel.Result? = null
    private val requestId = 41002

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "dev.flutterpilot.example/monkey")
            .setMethodCallHandler { call, result ->
                if (call.method == "backgroundFixture") {
                    result.success(moveTaskToBack(true))
                    return@setMethodCallHandler
                }
                if (call.method != "probe" && call.method != "probeWebView") {
                    result.notImplemented()
                    return@setMethodCallHandler
                }
                val raw = call.argument<String>("url")
                val authorization = call.argument<String>("authorization")
                val endpoint = runCatching { URI(raw ?: "") }.getOrNull()
                if (endpoint == null || endpoint.scheme != "http" ||
                    endpoint.host !in setOf("127.0.0.1", "10.0.2.2") ||
                    endpoint.port !in 1..65535 || endpoint.rawPath != "/fixture-channel" ||
                    endpoint.rawQuery != null || endpoint.rawFragment != null || endpoint.rawUserInfo != null ||
                    authorization == null || !Regex("Bearer [A-Za-z0-9_-]{16,200}").matches(authorization)) {
                    result.success(0)
                    return@setMethodCallHandler
                }
                if (call.method == "probeWebView") {
                    probeWebView(endpoint, authorization, result)
                } else {
                    Thread {
                        val status = fixtureHead(endpoint, authorization, "monkey.native")
                        runOnUiThread { result.success(status) }
                    }.start()
                }
            }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "dev.flutterpilot.example/permissions")
            .setMethodCallHandler { call, result ->
                if (Build.VERSION.SDK_INT < 33 || call.arguments != "notifications") {
                    result.success("unsupported")
                    return@setMethodCallHandler
                }
                when (call.method) {
                    "status" -> result.success(notificationState())
                    "request" -> {
                        if (pending != null || notificationState() != "not_determined") {
                            result.error("INVALID_PERMISSION_STATE", "A fresh permission state is required.", null)
                        } else {
                            pending = result
                            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), requestId)
                        }
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun fixtureHead(endpoint: URI, authorization: String, channel: String): Int = runCatching {
        val connection = endpoint.toURL().openConnection(Proxy.NO_PROXY) as HttpURLConnection
        try {
            connection.requestMethod = "HEAD"
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 2_000
            connection.readTimeout = 2_000
            connection.setRequestProperty("authorization", authorization)
            connection.setRequestProperty("x-pilot-channel", channel)
            connection.responseCode
        } finally {
            connection.disconnect()
        }
    }.getOrDefault(0)

    private fun probeWebView(endpoint: URI, authorization: String, result: MethodChannel.Result) {
        val virtualPage = "https://appassets.androidplatform.net/pilot-fixture"
        val view = WebView(this)
        val status = AtomicInteger(0)
        var finished = false
        fun finish(code: Int) {
            if (finished) return
            finished = true
            view.stopLoading()
            view.destroy()
            result.success(code)
        }
        view.settings.apply {
            javaScriptEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
        }
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.toString() != virtualPage

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val matched = request.isForMainFrame && request.method == "GET" && request.url.toString() == virtualPage
                if (matched) status.set(fixtureHead(endpoint, authorization, "monkey.webview"))
                return WebResourceResponse(
                    "text/html", "utf-8", if (matched) 200 else 403,
                    if (matched) "OK" else "Forbidden",
                    mapOf("Content-Security-Policy" to "default-src 'none'"),
                    "<!doctype html><p>Local fixture</p>".byteInputStream(),
                )
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (url == virtualPage) android.os.Handler(mainLooper).post { finish(status.get()) }
            }
        }
        android.os.Handler(mainLooper).postDelayed({ finish(0) }, 4_000)
        view.loadUrl(virtualPage)
    }

    private fun notificationState(): String {
        if (Build.VERSION.SDK_INT < 33) return "unsupported"
        val permission = Manifest.permission.POST_NOTIFICATIONS
        return when {
            checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED -> "granted"
            shouldShowRequestPermissionRationale(permission) ||
                getSharedPreferences("pilot-example-native-permission", MODE_PRIVATE)
                    .getBoolean("notifications-denied", false) -> "denied"
            else -> "not_determined"
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != requestId) return
        val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        if (grantResults.isNotEmpty() && !granted) {
            getSharedPreferences("pilot-example-native-permission", MODE_PRIVATE)
                .edit().putBoolean("notifications-denied", true).apply()
        }
        pending?.success(notificationState())
        pending = null
    }
}
