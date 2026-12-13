import Flutter
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    #if DEBUG
    guard let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "PilotExamplePermissions") else { return }
    let channel = FlutterMethodChannel(name: "dev.flutterpilot.example/permissions", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { call, result in
      guard call.arguments as? String == "notifications" else {
        result("unsupported")
        return
      }
      let center = UNUserNotificationCenter.current()
      func status() {
        center.getNotificationSettings { settings in
          let value: String
          switch settings.authorizationStatus {
          case .notDetermined: value = "not_determined"
          case .denied: value = "denied"
          case .authorized, .provisional, .ephemeral: value = "granted"
          @unknown default: value = "unsupported"
          }
          DispatchQueue.main.async { result(value) }
        }
      }
      switch call.method {
      case "status": status()
      case "request":
        center.requestAuthorization(options: [.alert, .badge, .sound]) { _, error in
          if error == nil { status() }
          else { DispatchQueue.main.async { result("unsupported") } }
        }
      default: result(FlutterMethodNotImplemented)
      }
    }
    #endif
  }
}
