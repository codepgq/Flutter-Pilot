import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_pilot_example/main.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'pilot_session.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  final pilot = PilotSession.connectFromRunner();
  const urlKey = Key('request-url');
  const sendKey = Key('send-request');
  const resultKey = Key('response-result');

  void requestCase(String name, String method, String marker) {
    testWidgets(name, (tester) async {
      final dio = Dio(BaseOptions(receiveTimeout: const Duration(seconds: 8)));
      addTearDown(() => dio.close(force: true));
      final page = find.byType(Scaffold);
      final previous = page.evaluate().isNotEmpty;
      Future<void> mount() async =>
          tester.pumpWidget(FlutterPilotExample(dio: dio));
      Future<void> send(String url) async {
        if (method == 'POST') await tester.tap(find.text('POST'));
        await tester.enterText(find.byKey(urlKey), url);
        FocusManager.instance.primaryFocus?.unfocus();
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.byKey(sendKey));
        await tester.tap(find.byKey(sendKey));
        await tester.pumpAndSettle();
      }

      final session = pilot;
      if (session == null) {
        await mount();
        await send('invalid-local-url');
        final result = tester.widget<SelectableText>(find.byKey(resultKey));
        expect(result.data, contains('请输入完整的 HTTP 或 HTTPS 地址'));
        return;
      }
      await session.runCase(name, (socket) async {
        await mount();
        session.recordPage(
          binding: binding,
          pageState: tester.state(page),
          previousPageVisible: previous,
        );
        await send(session.httpFixture.toString());
        final reply = await session.readWsFixture(socket);
        await tester.pumpAndSettle();
        final result = tester.widget<SelectableText>(find.byKey(resultKey));
        expect(result.data, contains('HTTP 200'));
        expect(result.data, contains(marker));
        expect(reply, marker);
      });
    });
  }

  group('Example requests', () {
    requestCase('GET shows the mock response', 'GET', 'local-read-ok');
    requestCase('POST shows the mock response', 'POST', 'local-write-ok');
  });
}
