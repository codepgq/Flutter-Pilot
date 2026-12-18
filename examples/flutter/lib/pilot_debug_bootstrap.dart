import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'pilot_debug_dio.dart';

// Permit only the exact fixture socket on Dart HttpClients created in this
// isolate. Native SDKs, raw sockets and separately spawned isolates must be
// disabled or instrumented by the host; this is not a device firewall.
final class _FixtureNetwork extends HttpOverrides {
  _FixtureNetwork(this.allowed);
  final Uri allowed;
  int blocked = 0;

  @override
  HttpClient createHttpClient(SecurityContext? context) {
    final client = super.createHttpClient(context);
    client.findProxy = (_) => 'DIRECT';
    client.connectionFactory = (uri, proxyHost, proxyPort) async {
      if (uri.scheme != allowed.scheme ||
          uri.host != allowed.host ||
          uri.port != allowed.port ||
          proxyHost != null ||
          proxyPort != null) {
        blocked++;
        throw StateError('Network outside the Pilot fixture was blocked');
      }
      return Socket.startConnect(InternetAddress(allowed.host), allowed.port);
    };
    return client;
  }
}

/// Test-only configuration. Host repositories use [runId] to select a private
/// test namespace, never the default database, preferences or secure storage.
final class PilotFixtures {
  PilotFixtures._(this.runId, this.generation, this._url, this._token,
      this.permissions, this.wsEnabled);

  final String runId;
  final String generation;
  final Map<String, String> permissions;
  final bool wsEnabled;
  final Uri _url;
  final String _token;
  final HttpClient _client = HttpClient()..findProxy = ((_) => 'DIRECT');
  bool _closed = false;
  final _work = <Future<void>>{};
  final _sockets = <WebSocket>{};

  /// Track host work that can write into this case's storage. Teardown shuts
  /// the transport first, then waits for tracked work before removing storage.
  Future<void> track(Future<void> Function() task) async {
    if (_closed) throw StateError('Test scope closed');
    final done = Completer<void>();
    _work.add(done.future);
    try {
      await task();
    } finally {
      done.complete();
      _work.remove(done.future);
    }
  }

  /// Send original request metadata and UTF-8 body to the authenticated
  /// loopback fixture. No connection to [uri] is opened by this method.
  Future<PilotFixtureReply> exchange(
    String method,
    Uri uri, {
    required Iterable<(String, String)> headers,
    required String body,
  }) async {
    if (_closed) throw StateError('Test HTTP channel closed');
    final request = await _client.postUrl(_url);
    request.followRedirects = false;
    request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $_token');
    request.headers.contentType = ContentType.json;
    request.write(jsonEncode({
      'method': method,
      'url': uri.toString(),
      'headers': [
        for (final (name, value) in headers) [name, value]
      ],
      'body': body,
    }));
    final response = await request.close();
    final contents = await response.transform(utf8.decoder).join();
    if (_closed || response.statusCode != 200) {
      throw StateError('Pilot fixture unavailable');
    }
    final mock = jsonDecode(contents) as Map<String, dynamic>;
    return (
      status: mock['status'] as int,
      headers: (mock['headers'] as List)
          .map((pair) => ((pair as List)[0] as String, pair[1] as String)),
      body: mock['body'] as String,
    );
  }

  /// Probe headers for a declared host-owned channel. Pass this callback
  /// through the actual client factory/side isolate or native test adapter;
  /// acknowledging from an unrelated client does not prove its coverage.
  Future<bool> probeChannel(String channel,
      {Future<int> Function(Uri, Map<String, String>)? sendHead}) async {
    if (_closed) return false;
    final endpoint = _url.replace(path: '/fixture-channel');
    final headers = <String, String>{
      HttpHeaders.authorizationHeader: 'Bearer $_token',
      'x-pilot-channel': channel,
    };
    if (sendHead != null) return await sendHead(endpoint, headers) == 204;
    final request = await _client.headUrl(endpoint);
    request.followRedirects = false;
    headers.forEach(request.headers.set);
    final response = await request.close();
    await response.drain<void>();
    return response.statusCode == HttpStatus.noContent;
  }

  /// Open the local test peer for an explicitly declared business endpoint.
  /// The original URI is metadata only and is never connected to.
  Future<WebSocket> connectWebSocket(Uri original, {String? connectionKey}) =>
      _connectSocket(original, connectionKey: connectionKey);

  Future<WebSocket> _connectSocket(Uri? original, {String? connectionKey}) async {
    if (_closed || !wsEnabled) throw StateError('Test WS channel closed');
    final socket = await WebSocket.connect(
      _url.replace(scheme: 'ws', path: '/fixture-ws').toString(),
      customClient: _client,
      compression: CompressionOptions.compressionOff,
      headers: {
        HttpHeaders.authorizationHeader: 'Bearer $_token',
        if (original != null) 'x-pilot-original-url': original.toString(),
        if (connectionKey != null) 'x-pilot-connection-key': connectionKey,
        if (original == null) 'x-pilot-probe': '1',
      },
    );
    if (_closed) {
      await socket.close(WebSocketStatus.goingAway);
      throw StateError('Test WS channel closed');
    }
    _sockets.add(socket);
    unawaited(socket.done.then<void>((_) => _sockets.remove(socket),
        onError: (Object _) => _sockets.remove(socket)));
    return socket;
  }

  Future<Set<String>> _probe() async {
    final request = await _client.headUrl(_url);
    request.followRedirects = false;
    request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $_token');
    final response = await request.close();
    await response.drain<void>();
    if (response.statusCode != HttpStatus.noContent) {
      throw StateError('Test HTTP probe refused');
    }
    if (!wsEnabled) return {'http'};
    final probe = await _connectSocket(null);
    await probe.drain<void>();
    return {'http', 'ws'};
  }

  Future<void> _close() async {
    _closed = true;
    _client.close(force: true);
    await Future.wait(_sockets
        .toList()
        .map((socket) => socket.close(WebSocketStatus.goingAway)));
  }
}

/// Register a Debug-only startup barrier. [install] attaches host channels
/// without starting business work. [start] runs only after runner verification.
/// [finish] cleans the current data namespace and must report cleanup errors.
/// [suspend] stops the previous session's timers and subscriptions, keeps
/// only the approved page/session, and releases the previous case storage.
/// [resume] attaches new case resources to that page after channel probes.
void registerPilotBootstrap({
  void Function(String, developer.ServiceExtensionHandler) register =
      developer.registerExtension,
  Future<void> Function(PilotFixtures)? suspend,
  Future<void> Function(PilotFixtures)? resume,
  bool residentReset = false,
  Future<Set<String>> Function(PilotFixtures)? install,
  Future<String> Function(String)? readPermission,
  Future<void> Function(PilotFixtures)? quiesce,
  required Future<void> Function(PilotFixtures) start,
  required Future<void> Function(PilotFixtures) finish,
}) {
  if (!kDebugMode) throw StateError('Pilot bootstrap requires Debug mode');
  if ((suspend == null) != (resume == null)) {
    throw ArgumentError('Supply both suspend and resume for resident reuse');
  }
  final reusable = suspend != null && resume != null;
  var resuming = false;
  PilotFixtures? fixtures;
  var state = 'waiting';
  Future<void>? work;
  _FixtureNetwork? network;
  final channels = <String>{};
  register('ext.flutterPilot.bootstrap', (_, args) async {
    String? permissionState;
    switch (args['op']) {
      case 'permission':
        try {
          permissionState =
              await readPermission?.call(args['permission']!) ?? 'unsupported';
        } catch (_) {
          permissionState = 'unsupported';
        }
      case 'prepare':
        final reuse = args['resume'] == 'true';
        if (reuse) {
          if (!reusable ||
              state != 'suspended' ||
              fixtures?.runId == args['runId'] ||
              args['generation'] !=
                  (int.parse(fixtures!.generation) + 1).toString() ||
              fixtures!._token == args['token']) {
            break;
          }
        } else if (state != 'waiting' &&
            !(residentReset && state == 'closed')) {
          break;
        }
        resuming = reuse;
        if ((network?.blocked ?? 0) > 0) {
          state = 'error';
          break;
        }
        channels.clear();
        final url = Uri.parse(args['url']!);
        if (url.scheme != 'http' ||
            !['127.0.0.1', '10.0.2.2'].contains(url.host) ||
            url.path != '/fixture' ||
            url.hasQuery ||
            url.hasFragment ||
            url.userInfo.isNotEmpty) {
          state = 'error';
          break;
        }
        network = _FixtureNetwork(url);
        HttpOverrides.global = network;
        final scope = PilotFixtures._(
            args['runId']!,
            args['generation']!,
            url,
            args['token']!,
            Map<String, String>.unmodifiable(
                (jsonDecode(args['permissions']!) as Map)
                    .cast<String, String>()),
            args['wsEnabled'] == 'true');
        fixtures = scope;
        state = 'preparing';
        work = Future<void>(() async {
          try {
            channels.addAll(await scope._probe());
            final attached = await install?.call(scope) ?? {};
            channels.addAll(attached.difference({'http', 'ws'}));
            if (state == 'preparing') state = 'adapter_ready';
          } catch (_) {
            if (state == 'preparing') state = 'error';
          }
        });
      case 'start':
        if (state != 'adapter_ready') break;
        final required = (jsonDecode(args['requiredChannels'] ?? '[]') as List)
            .cast<String>();
        if (!channels.containsAll(required)) break;
        state = 'starting';
        work = Future<void>(() async {
          try {
            if (resuming) {
              await resume!(fixtures!);
            } else {
              await start(fixtures!);
            }
            if (state == 'starting') state = 'ready';
          } catch (_) {
            if (state == 'starting') state = 'error';
          }
        });
      case 'suspend':
        final old = fixtures;
        if (!reusable ||
            state != 'ready' ||
            old == null ||
            args['runId'] != old.runId ||
            args['generation'] != old.generation) {
          break;
        }
        state = 'suspending';
        try {
          await old._close();
          await work;
          await Future.wait(old._work.toList());
          await suspend(old);
          channels.clear();
          state = 'suspended';
        } catch (_) {
          state = 'error';
        }
      case 'quiesce':
      case 'finish':
        // Older runners may omit both fields. Never accept a partial or stale identity.
        if ((args.containsKey('runId') || args.containsKey('generation')) &&
            (args['runId'] != fixtures?.runId ||
                args['generation'] != fixtures?.generation)) {
          break;
        }
        if (state == 'closed' || state == 'closing' || state == 'suspending') {
          break;
        }
        final previous = state;
        final retainStorage = args['op'] == 'quiesce';
        state = 'closing';
        final scope = fixtures;
        try {
          if (previous != 'quiesced' && scope != null) {
            await scope._close();
            await quiesce?.call(scope);
          }
          await work;
          if (scope != null) {
            await Future.wait(scope._work.toList());
            if (!retainStorage) await finish(scope);
          }
          state = retainStorage ? 'quiesced' : 'closed';
        } catch (_) {
          state = 'error';
        }
    }
    return developer.ServiceExtensionResponse.result(jsonEncode({
      'state': state,
      'runId': fixtures?.runId,
      'generation': fixtures?.generation,
      'channels': channels.toList(),
      if (residentReset) 'residentReset': true,
      if (reusable) 'residentReuse': true,
      'locale': Platform.localeName,
      if (permissionState != null) 'permissionState': permissionState,
      'blockedEgress': network?.blocked ?? 0,
    }));
  });
}
