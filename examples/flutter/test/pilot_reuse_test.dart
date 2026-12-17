import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_pilot_example/pilot_debug_bootstrap.dart';

void main() {
  test(
      'resident session drains tracked work, rotates credentials and rejects stale clients',
      () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() async {
      HttpOverrides.global = null;
      await server.close(force: true);
    });
    final seen = <String>[];
    server.listen((request) async {
      await request.drain<void>();
      final auth = request.headers.value(HttpHeaders.authorizationHeader)!;
      seen.add(auth);
      if (request.method == 'HEAD') {
        request.response.statusCode = 204;
      } else {
        request.response.write(jsonEncode({
          'headers': <String>[],
          'status': 200,
          'body': auth.endsWith('one') ? 'full' : 'empty'
        }));
      }
      await request.response.close();
    });
    late developer.ServiceExtensionHandler handle;
    late PilotFixtures current;
    int starts = 0;
    int finishes = 0;
    bool drained = false;
    registerPilotBootstrap(
        register: (_, handler) => handle = handler,
        start: (scope) async {
          starts++;
          current = scope;
        },
        suspend: (scope) async {
          expect(drained, isTrue);
          expect(scope, same(current));
        },
        resume: (scope) async {
          current = scope;
        },
        finish: (_) async {
          finishes++;
        });
    Future<String> call(String op,
        [Map<String, String> params = const {}]) async {
      final reply =
          await handle('ext.flutterPilot.bootstrap', {'op': op, ...params});
      final result = jsonDecode(reply.result!);
      expect(result['residentReuse'], true);
      return result['state'] as String;
    }

    Future<void> waitFor(String phase) async {
      final limit = Stopwatch()..start();
      while (limit.elapsed.inSeconds < 5) {
        final state = await call('status');
        if (state == phase) return;
        expect(state, isNot('error'));
        await Future<void>.delayed(Duration.zero);
      }
      fail('Missing phase $phase');
    }

    Map<String, String> args(int number, String token) => {
          'runId': 'case-$number',
          'generation': '$number',
          'url': 'http://127.0.0.1:${server.port}/fixture',
          'permissions': '{}',
          'token': token,
          if (number > 1) 'resume': 'true'
        };
    Future<String> load(PilotFixtures scope) async =>
        (await scope.exchange('GET', Uri.https('api.example.test', '/assets'),
                headers: [], body: ''))
            .body;
    expect(await call('prepare', args(1, 'one')), 'preparing');
    await waitFor('adapter_ready');
    expect(await call('start'), 'starting');
    await waitFor('ready');
    final old = current;
    expect(await load(old), 'full');
    final gate = Completer<void>();
    final pending = old.track(() async {
      await gate.future;
      drained = true;
    });
    expect(await call('suspend', args(2, 'two')), 'ready');
    final stopping = call('suspend', args(1, 'one'));
    expect(await call('status'), 'suspending');
    expect(await call('prepare', args(2, 'two')), 'suspending');
    gate.complete();
    await pending;
    expect(await stopping, 'suspended');
    expect(await call('prepare', args(2, 'one')), 'suspended');
    expect(await call('prepare', args(2, 'two')), 'preparing');
    await waitFor('adapter_ready');
    expect(await call('start'), 'starting');
    await waitFor('ready');
    expect(starts, 1);
    expect(await call('finish', args(1, 'one')), 'ready');
    expect(await call('quiesce', args(1, 'one')), 'ready');
    expect(await call('finish', {'runId': 'case-2'}), 'ready');
    expect(finishes, 0);
    await expectLater(load(old), throwsStateError);
    expect(await load(current), 'empty');
    expect(seen, ['Bearer one', 'Bearer one', 'Bearer two', 'Bearer two']);
    expect(await call('finish', args(2, 'two')), 'closed');
    expect(finishes, 1);
  });
}
