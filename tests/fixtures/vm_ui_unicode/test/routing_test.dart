import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'keyed_gestures_test.dart' show GestureFixture;

void main() {
  testWidgets('Navigator reports registered names and does not push twice', (
    tester,
  ) async {
    final f = GestureFixture(tester);
    await tester.pumpWidget(
      MaterialApp(
        home: const Text('initial'),
        routes: {'/desk': (_) => const Text('desk')},
      ),
    );
    expect((await f.invoke('get_router_info'))['currentPath'], '/');
    expect(
      (await f.invoke('list_routes'))['routes'],
      contains(containsPair('path', '/desk')),
    );
    expect(
      await f.invoke('navigate', args: {'path': '/missing'}),
      containsPair('code', 'ROUTE_NOT_FOUND'),
    );
    expect(
      await f.invoke('navigate', args: {'path': '/desk'}),
      containsPair('currentPath', '/desk'),
    );
    expect(find.text('desk'), findsOneWidget);
    expect(
      await f.invoke('navigate', args: {'path': '/desk'}),
      containsPair('dispatched', false),
    );
    await f.dispose();
  });
  testWidgets('GoRouter preserves redirects and discovers nested parameters', (
    tester,
  ) async {
    final f = GestureFixture(tester);
    final router = GoRouter(
      routes: [
        GoRoute(
          path: '/',
          builder: (_, s) => const Text('home'),
          routes: [
            GoRoute(
              path: 'order/:id',
              builder: (_, s) => Text(s.pathParameters['id']!),
            ),
            GoRoute(path: 'account', redirect: (_, s) => '/login'),
            GoRoute(path: 'login', builder: (_, s) => const Text('login')),
          ],
        ),
      ],
    );
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));
    await tester.pumpAndSettle();
    expect(
      await f.invoke('get_router_info'),
      containsPair('router', 'go_router'),
    );
    expect(
      (await f.invoke('list_routes'))['routes'],
      contains(
        equals({
          'path': '/order/:id',
          'parameters': ['id'],
        }),
      ),
    );
    expect(
      await f.invoke('navigate', args: {'path': '/order/42?x=1'}),
      containsPair('currentPath', '/order/42'),
    );
    await tester.pumpAndSettle();
    expect(find.text('42'), findsOneWidget);
    router.push<void>('/order/78');
    await tester.pumpAndSettle();
    expect((await f.invoke('get_router_info'))['currentPath'], '/order/78');
    expect(
      await f.invoke('navigate', args: {'path': '/order/78'}),
      containsPair('dispatched', false),
    );
    expect(
      await f.invoke('navigate', args: {'path': '/order/42?x=1'}),
      containsPair('dispatched', true),
    );
    await tester.pumpAndSettle();
    expect(find.text('78'), findsNothing);
    expect(find.text('42'), findsOneWidget);
    expect(
      await f.invoke('navigate', args: {'path': '/account'}),
      containsPair('code', 'ROUTE_REDIRECTED'),
    );
    await tester.pumpAndSettle();
    expect(find.text('login'), findsOneWidget);
    expect(
      await f.invoke('navigate', args: {'path': '/missing'}),
      containsPair('dispatched', false),
    );
    await f.dispose();
    router.dispose();
  });
}
