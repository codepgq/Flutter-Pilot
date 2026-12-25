import Flutter
import Network
import UIKit
import UserNotifications
import WebKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  #if DEBUG
  private var monkeyWebProbe: MonkeyWebProbe?
  #endif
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
    let monkey = FlutterMethodChannel(name: "dev.flutterpilot.example/monkey", binaryMessenger: registrar.messenger())
    monkey.setMethodCallHandler { [weak self] call, result in
      guard call.method == "probe" || call.method == "probeWebView" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let arguments = call.arguments as? [String: String],
            let raw = arguments["url"], let endpoint = URLComponents(string: raw),
            endpoint.scheme == "http", endpoint.host == "127.0.0.1",
            endpoint.percentEncodedPath == "/fixture-channel",
            endpoint.query == nil, endpoint.fragment == nil,
            endpoint.user == nil, endpoint.password == nil,
            let number = endpoint.port, let number16 = UInt16(exactly: number),
            number16 > 0, let port = NWEndpoint.Port(rawValue: number16),
            let auth = arguments["authorization"],
            auth.range(of: #"\ABearer [A-Za-z0-9_-]{16,200}\z"#, options: .regularExpression) != nil
      else {
        result(0)
        return
      }
      if call.method == "probeWebView" {
        guard let self, self.monkeyWebProbe == nil else {
          result(0)
          return
        }
        let driver = MonkeyWebProbe(port: port, authorization: auth) { [weak self] status in
          self?.monkeyWebProbe = nil
          result(status)
        }
        self.monkeyWebProbe = driver
        driver.start()
      } else {
        Self.probe(port: port, authorization: auth, channel: "monkey.native", result: result)
      }
    }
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

  #if DEBUG
  // The synthetic native adapter opens one direct loopback socket. It cannot
  // access arbitrary native URLs, use a proxy, or follow redirects.
  private static func probe(port: NWEndpoint.Port, authorization: String, channel: String,
                            result: @escaping FlutterResult) {
    let connection = NWConnection(host: "127.0.0.1", port: port, using: .tcp)
    let queue = DispatchQueue(label: "dev.flutterpilot.example.monkey-probe")
    var done = false
    var response = Data()
    func finish(_ status: Int) {
      if done { return }
      done = true
      connection.stateUpdateHandler = nil
      connection.cancel()
      DispatchQueue.main.async { result(status) }
    }
    func receive() {
      connection.receive(minimumIncompleteLength: 1, maximumLength: 1024) { data, _, complete, error in
        if done { return }
        if let data { response.append(data) }
        if let end = response.range(of: Data([13, 10])) {
          let line = String(decoding: response[..<end.lowerBound], as: UTF8.self)
          finish(line.hasPrefix("HTTP/1.1 204 ") || line.hasPrefix("HTTP/1.0 204 ") ? 204 : 0)
        } else if complete || error != nil || response.count >= 2048 {
          finish(0)
        } else {
          receive()
        }
      }
    }
    connection.stateUpdateHandler = { state in
      switch state {
      case .ready:
        let request = "HEAD /fixture-channel HTTP/1.1\r\nHost: 127.0.0.1:\(port.rawValue)\r\nAuthorization: \(authorization)\r\nX-Pilot-Channel: \(channel)\r\nConnection: close\r\n\r\n"
        connection.send(content: Data(request.utf8), completion: .contentProcessed { error in
          if error == nil { receive() } else { finish(0) }
        })
      case .failed, .cancelled:
        finish(0)
      default:
        break
      }
    }
    queue.asyncAfter(deadline: .now() + 2) { finish(0) }
    connection.start(queue: queue)
  }

  // Only the local virtual page is provided. Scripts are disabled, and the
  // embedded view never receives business HTML or a native network credential.
  private final class MonkeyWebProbe: NSObject, WKURLSchemeHandler, WKNavigationDelegate {
    private let url = URL(string: "pilot-fixture://renderer/probe")!
    private let port: NWEndpoint.Port
    private let authorization: String
    private var reply: ((Int) -> Void)?
    private var view: WKWebView?
    private var status = 0
    private var task: (any WKURLSchemeTask)?

    init(port: NWEndpoint.Port, authorization: String, reply: @escaping (Int) -> Void) {
      self.port = port
      self.authorization = authorization
      self.reply = reply
    }

    func start() {
      let config = WKWebViewConfiguration()
      config.websiteDataStore = .nonPersistent()
      config.defaultWebpagePreferences.allowsContentJavaScript = false
      config.setURLSchemeHandler(self, forURLScheme: "pilot-fixture")
      let view = WKWebView(frame: .zero, configuration: config)
      self.view = view
      view.navigationDelegate = self
      view.load(URLRequest(url: url))
      DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.finish(0) }
    }

    private func finish(_ status: Int) {
      guard let reply else { return }
      self.reply = nil
      task = nil
      view?.stopLoading()
      view = nil
      reply(status)
    }

    func webView(_ view: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
      guard urlSchemeTask.request.url == url, urlSchemeTask.request.httpMethod == "GET", task == nil,
            reply != nil else {
        urlSchemeTask.didFailWithError(URLError(.unsupportedURL))
        return
      }
      task = urlSchemeTask
      AppDelegate.probe(port: port, authorization: authorization, channel: "monkey.webview") { [weak self] value in
        guard let self, let task = self.task, self.reply != nil else { return }
        self.task = nil
        self.status = value as? Int ?? 0
        guard let response = HTTPURLResponse(url: self.url, statusCode: 200, httpVersion: "HTTP/1.1",
          headerFields: ["Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'"])
        else {
          task.didFailWithError(URLError(.badServerResponse))
          self.finish(0)
          return
        }
        task.didReceive(response)
        task.didReceive(Data("<!doctype html><p>Local fixture</p>".utf8))
        task.didFinish()
      }
    }

    func webView(_ view: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
      if let task, task === urlSchemeTask { self.task = nil }
    }

    func webView(_ view: WKWebView, decidePolicyFor navigation: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
      decisionHandler(navigation.request.url == url && navigation.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) { finish(status) }
  }
  #endif
}
