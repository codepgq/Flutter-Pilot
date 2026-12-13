package dev.flutterpilot.flutter_pilot_example

import android.Manifest
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var pending: MethodChannel.Result? = null
    private val requestId = 41002

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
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
