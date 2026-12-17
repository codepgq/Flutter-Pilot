import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'pilot_debug_bootstrap.dart';
import 'pilot_debug_dio.dart';

Directory namespace(PilotFixtures scope) =>
    Directory('${Directory.systemTemp.path}/pilot-example-${scope.runId}');

const permissions = MethodChannel('dev.flutterpilot.example/permissions');

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final clients = <Dio>[];
  Dio clientFor(PilotFixtures scope) {
    final client = Dio()..httpClientAdapter = PilotDioAdapter(scope.exchange);
    clients.add(client);
    return client;
  }

  final page = GlobalKey<_DeskState>();
  Future<void> mount(PilotFixtures scope, {required bool initial}) async {
    final trading = clientFor(scope);
    if (initial) {
      final session = await trading
          .getUri<Object?>(Uri.https('api.example.test', '/v1/session'));
      if (session.statusCode != 200) {
        throw StateError('Startup fixture rejected');
      }
    } else if (page.currentState == null) {
      throw StateError('Resident desk is no longer mounted');
    }
    final storage = namespace(scope);
    await storage.create();
    final file = File('${storage.path}/order.json');
    final order = await file.exists()
        ? (jsonDecode(await file.readAsString()) as Map).cast<String, String>()
        : null;
    final updates = scope.wsEnabled
        ? await scope
            .connectWebSocket(Uri.parse('wss://api.example.test/orders'))
        : null;
    Dio? deposits;
    runApp(MaterialApp(
        home: Desk(
      key: page,
      scope: scope,
      order: order,
      file: file,
      updates: updates,
      trading: trading,
      depositClient: () => deposits ??= clientFor(scope),
    )));
    await WidgetsBinding.instance.endOfFrame;
  }

  void closeClients() {
    for (final client in clients) {
      client.close(force: true);
    }
    clients.clear();
  }

  Future<void> removeStorage(PilotFixtures scope) async {
    final storage = namespace(scope);
    if (await storage.exists()) await storage.delete(recursive: true);
  }

  registerPilotBootstrap(
      residentReset: true,
      readPermission: (id) async {
        return await permissions.invokeMethod<String>('status', id) ??
            'unsupported';
      },
      start: (scope) => mount(scope, initial: true),
      suspend: (scope) async {
        final desk = page.currentState;
        if (desk == null || desk.widget.scope != scope) {
          throw StateError('Unexpected desk');
        }
        await desk.pauseCase();
        closeClients();
        await removeStorage(scope);
      },
      resume: (scope) => mount(scope, initial: false),
      quiesce: (_) async {
        runApp(const SizedBox.shrink());
        await WidgetsBinding.instance.endOfFrame;
        closeClients();
      },
      finish: removeStorage);
}

class Desk extends StatefulWidget {
  const Desk(
      {super.key,
      required this.scope,
      required this.file,
      required this.trading,
      required this.depositClient,
      this.order,
      this.updates});
  final PilotFixtures scope;
  final Dio trading;
  final Dio Function() depositClient;
  final File file;
  final WebSocket? updates;
  final Map<String, String>? order;

  @override
  State<Desk> createState() => _DeskState();
}

class _DeskState extends State<Desk> {
  final qty = TextEditingController();
  final price = TextEditingController();
  late Map<String, String>? order = widget.order;
  String? depositId;
  var busy = false;
  var failed = false;
  var depositDenied = false;
  String? notificationState;

  Future<void> askNotifications() => update(() async {
        final state =
            await permissions.invokeMethod<String>('request', 'notifications');
        if (mounted) setState(() => notificationState = state);
      });
  StreamSubscription<dynamic>? subscription;

  @override
  void initState() {
    super.initState();
    listenForUpdates();
  }

  Future<void> pauseCase() async {
    await subscription?.cancel();
    subscription = null;
    if (!mounted || busy) throw StateError('Desk not idle');
    FocusScope.of(context).unfocus();
    qty.clear();
    price.clear();
    setState(() {
      order = null;
      depositId = null;
      failed = false;
      depositDenied = false;
      notificationState = null;
    });
    await WidgetsBinding.instance.endOfFrame;
  }

  @override
  void didUpdateWidget(Desk oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.scope != widget.scope) {
      order = widget.order;
      listenForUpdates();
    }
  }

  void listenForUpdates() {
    subscription = widget.updates?.listen((message) {
      unawaited(update(() async {
        final event = jsonDecode(message as String) as Map<String, dynamic>;
        if (event['topic'] != 'order.filled') return;
        final current = order;
        final data = (event['order'] as Map).cast<String, String>();
        if (current == null || current['orderId'] != data['orderId']) return;
        final next = {...current, ...data};
        await widget.file.writeAsString(jsonEncode(next), flush: true);
        if (mounted) setState(() => order = next);
      }));
    }, onError: (Object _) {
      if (mounted) setState(() => failed = true);
    });
  }

  Future<void> update(Future<void> Function() work) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await widget.scope.track(work);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> buy() => update(() async {
        final response = await widget.trading.postUri<Object?>(
            Uri.https('api.example.test', '/v1/orders'),
            data: {
              'symbol': 'BTC-USDT',
              'side': 'buy',
              'type': 'limit',
              'quantity': qty.text,
              'price': price.text,
            });
        final data = response.data as Map<String, dynamic>;
        if (response.statusCode != 200 || data['code'] != 'OK') {
          throw StateError('Order rejected');
        }
        final next = (data['data'] as Map).cast<String, String>();
        await widget.file.writeAsString(jsonEncode(next), flush: true);
        if (mounted) setState(() => order = next);
      });

  Future<void> settle() => update(() async {
        final current = order;
        final result = await widget.trading.getUri<Object?>(
            Uri.https('api.example.test', '/v1/orders/current'));
        final body = result.data as Map<String, dynamic>;
        final next = (body['data'] as Map).cast<String, String>();
        if (result.statusCode != 200 ||
            body['code'] != 'OK' ||
            next['orderId'] != current?['orderId']) {
          throw StateError('Order update mismatch');
        }
        await widget.file.writeAsString(jsonEncode(next), flush: true);
        if (mounted) setState(() => order = next);
      });

  Future<void> deposit() => update(() async {
        if (widget.scope.permissions['deposit'] == 'denied') {
          if (mounted) setState(() => depositDenied = true);
          return;
        }
        final result = await widget
            .depositClient()
            .getUri<Object?>(Uri.https('api.example.test', '/v1/deposit'));
        if (result.statusCode != 200) throw StateError('Deposit unavailable');
        if (mounted) {
          setState(
              () => depositId = (result.data as Map)['depositId'] as String);
        }
      });

  @override
  void dispose() {
    unawaited(subscription?.cancel());
    qty.dispose();
    price.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final current = order;
    return Scaffold(
      appBar: AppBar(title: const Text('Pilot Debug example')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(
            key: const ValueKey('order.qty'),
            controller: qty,
            decoration: const InputDecoration(labelText: 'Quantity')),
        TextField(
            key: const ValueKey('order.price'),
            controller: price,
            decoration: const InputDecoration(labelText: 'Limit price')),
        FilledButton(
            key: const ValueKey('order.submit'),
            onPressed: busy ? null : () => unawaited(buy()),
            child: const Text('Buy BTC')),
        OutlinedButton(
            key: const ValueKey('deposit.open'),
            onPressed: busy ? null : () => unawaited(deposit()),
            child: const Text('Deposit')),
        OutlinedButton(
            key: const ValueKey('permission.notifications'),
            onPressed: busy ? null : () => unawaited(askNotifications()),
            child: const Text('Ask for notifications')),
        if (notificationState != null)
          Text(notificationState!, key: const ValueKey('permission.result')),
        if (failed) const Text('Fixture failed'),
        if (depositDenied)
          const Text('Permission denied',
              key: ValueKey('deposit-permission-denied')),
        if (depositId != null)
          Text('Deposit ready', key: ValueKey('deposit-$depositId')),
        if (current?['status'] == 'pending')
          OutlinedButton(
              key: const ValueKey('order.settle'),
              onPressed: busy ? null : () => unawaited(settle()),
              child: const Text('Refresh order')),
        if (current != null)
          KeyedSubtree(
              key: const ValueKey('example-order-panel'),
              child: Column(
                key: ValueKey(
                    '${current['status']}-order-${current['orderId']}'),
                children: [
                  for (final field in [
                    'symbol',
                    'quantity',
                    'price',
                    'status',
                    'filledQuantity',
                    'avgPrice'
                  ])
                    if (current[field] != null)
                      Text(current[field]!, key: ValueKey('order.$field'))
                ],
              )),
      ]),
    );
  }
}
