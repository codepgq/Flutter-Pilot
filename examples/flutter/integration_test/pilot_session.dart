import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';

/// Test-only adapter for the local Flutter Pilot Runner fixture.
///
/// Treat a null [connectFromRunner] result as a plain Flutter test. This adapter
/// opens only loopback connections and never performs UI actions or assertions.
class PilotSession {
  PilotSession._(this._port, this._token);

  final int _port;
  final String _token;
  var _sequence = 0;

  /// Returns a session only when the external Runner supplied its handshake.
  static PilotSession? connectFromRunner() {
    const port = int.fromEnvironment('FLUTTER_E2E_PILOT_PORT');
    const token = String.fromEnvironment('FLUTTER_E2E_PILOT_TOKEN');
    if (port == 0 && token.isEmpty) return null;
    if (port < 1 || port > 65535 || token.isEmpty) {
      throw StateError('Incomplete Flutter Pilot Runner configuration.');
    }
    return PilotSession._(port, token);
  }

  Uri _uri(String path, [String scheme = 'http']) =>
      Uri(scheme: scheme, host: '127.0.0.1', port: _port, path: path);

  /// The HTTP endpoint for the enabled fixture rules in this case's Scene.
  Uri get httpFixture => _uri('/pilot-e2e-fixture/http');

  Future<void> _boundary(String phase, String name, {Uri? endpoint}) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final request = await client.postUrl(_uri('/control/$phase'));
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $_token');
      request.write(jsonEncode({
        'name': name,
        'pid': pid,
        if (endpoint != null) 'endpoint': endpoint.toString(),
      }));
      final response =
          await request.close().timeout(const Duration(seconds: 65));
      await response.drain<void>().timeout(const Duration(seconds: 5));
      if (response.statusCode != HttpStatus.noContent) {
        throw StateError(
            'Pilot $phase failed (${response.statusCode}); see case evidence.');
      }
    } finally {
      client.close(force: true);
    }
  }

  /// Runs [exercise] only after Pilot confirms the current case is isolated.
  ///
  /// Create the test's Dio before calling this method. Record the mounted page
  /// and explicitly exercise the HTTP and WS fixtures inside [exercise].
  Future<void> runCase(
    String name,
    Future<void> Function(WebSocket socket) exercise,
  ) async {
    final endpoint = (await developer.Service.getInfo()).serverUri;
    if (endpoint == null) {
      throw StateError('Flutter VM Service is unavailable.');
    }
    await _boundary('prepare', name, endpoint: endpoint);
    final socket = await WebSocket.connect(
      _uri('/pilot-e2e-fixture/ws/${++_sequence}', 'ws').toString(),
    ).timeout(const Duration(seconds: 10));
    try {
      await _boundary('ready', name);
      try {
        await exercise(socket);
      } finally {
        await _boundary('finish', name);
      }
    } finally {
      await socket.close().timeout(const Duration(seconds: 5));
    }
  }

  /// Requests the one inbound message that the Scene should replace.
  Future<Object?> readWsFixture(WebSocket socket) {
    final reply = socket.first.timeout(const Duration(seconds: 8));
    socket.add('pilot-e2e-snapshot');
    return reply;
  }

  /// Records lifecycle evidence for the actual mounted and reset test page.
  void recordPage({
    required Object binding,
    required Object pageState,
    required bool previousPageVisible,
  }) {
    // The Dart JSON reporter associates this diagnostic with the current test.
    // ignore: avoid_print
    print('FLUTTER_E2E_LIFECYCLE ${jsonEncode({
          'pid': pid,
          'binding': identityHashCode(binding),
          'sequence': _sequence,
          'previousPageVisible': previousPageVisible,
          'pageState': identityHashCode(pageState),
        })}');
  }
}
