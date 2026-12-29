import 'dart:async';
import 'dart:io';
import 'dart:isolate';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'pilot_debug_bootstrap.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  registerPilotBootstrap(
    install: (fixtures) async {
      const native = bool.fromEnvironment('MONKEY_CANARY_NATIVE');
      const isolate = bool.fromEnvironment('MONKEY_CANARY_ISOLATE');
      const webview = bool.fromEnvironment('MONKEY_CANARY_WEBVIEW');
      const rejected = String.fromEnvironment('MONKEY_CANARY_NATIVE_DENIED');
      if (rejected.isNotEmpty) {
        final endpoint = Uri.parse(rejected);
        const synthetic = {
          HttpHeaders.authorizationHeader: 'Bearer test-fixture-not-a-secret',
        };
        if ((native && await _sendFromNative(endpoint, synthetic) != 0) ||
            (webview && await _sendFromWebView(endpoint, synthetic) != 0)) {
          throw StateError('Native fixture accepted an undeclared path');
        }
      }
      return {
        if (native &&
            await fixtures.probeChannel('monkey.native',
                sendHead: _sendFromNative))
          'monkey.native',
        if (isolate &&
            await fixtures.probeChannel('monkey.background',
                sendHead: _sendFromWorker))
          'monkey.background',
        if (webview &&
            await fixtures.probeChannel('monkey.webview',
                sendHead: _sendFromWebView))
          'monkey.webview',
      };
    },
    start: (fixtures) async {
      await fixtures.exchange(
        'GET',
        Uri.https('api.example.test', '/v1/session'),
        headers: const [],
        body: '',
      );
      const canary = String.fromEnvironment('MONKEY_CANARY_LOCAL_URL');
      if (canary.isNotEmpty) {
        final client = HttpClient();
        try {
          final request = await client.getUrl(Uri.parse(canary));
          await (await request.close()).drain<void>();
        } catch (_) {
          // Strict Mock reports the attempted egress at the startup barrier.
        } finally {
          client.close(force: true);
        }
      }
      runApp(MaterialApp(
          debugShowCheckedModeBanner: false,
          routes: {
            '/monkey-device-detail': (context) => Scaffold(
                  body: Center(
                    child: TextButton(
                      key: const ValueKey('monkey.device-detail'),
                      onPressed: () => Navigator.of(context).maybePop(),
                      child: const Text('Return from the fixture route'),
                    ),
                  ),
                ),
          },
          home: MonkeyFixturePage(fixtures: fixtures)));
      await WidgetsBinding.instance.endOfFrame;
    },
    finish: (_) async {},
  );
}

Future<int> _sendFromWorker(Uri endpoint, Map<String, String> headers) =>
    Isolate.run(() => _probeFromWorker(endpoint, headers));

Future<int> _sendFromNative(Uri endpoint, Map<String, String> headers) async =>
    _sendFromPlatform('probe', endpoint, headers);

Future<int> _sendFromWebView(Uri endpoint, Map<String, String> headers) async =>
    _sendFromPlatform('probeWebView', endpoint, headers);

Future<int> _sendFromPlatform(
        String method, Uri endpoint, Map<String, String> headers) async =>
    await const MethodChannel('dev.flutterpilot.example/monkey')
        .invokeMethod<int>(method, {
      'url': endpoint.toString(),
      'authorization': headers[HttpHeaders.authorizationHeader],
    }) ??
    0;

Future<int> _probeFromWorker(Uri endpoint, Map<String, String> headers) async {
  if (endpoint.scheme != 'http' ||
      !const ['127.0.0.1', '10.0.2.2'].contains(endpoint.host) ||
      endpoint.path != '/fixture-channel' ||
      endpoint.hasQuery) {
    throw StateError('Not a loopback probe');
  }
  final client = HttpClient()..findProxy = (_) => 'DIRECT';
  try {
    final request = await client.headUrl(endpoint);
    request.followRedirects = false;
    headers.forEach(request.headers.set);
    final response = await request.close();
    await response.drain<void>();
    return response.statusCode;
  } finally {
    client.close(force: true);
  }
}

class _DisposedStateFixture extends StatefulWidget {
  const _DisposedStateFixture({required this.remove});
  final VoidCallback remove;

  @override
  State<_DisposedStateFixture> createState() => _DisposedStateFixtureState();
}

class _DisposedStateFixtureState extends State<_DisposedStateFixture> {
  @override
  Widget build(BuildContext context) => TextButton(
        key: const ValueKey('monkey.home'),
        onPressed: () {
          widget.remove();
          // The dedicated fixture reproduces an actual stale callback after unmount.
          WidgetsBinding.instance.addPostFrameCallback((_) {
            setState(() {});
          });
        },
        child: const Text('Remove fixture before its callback'),
      );
}

class MonkeyFixturePage extends StatefulWidget {
  const MonkeyFixturePage({required this.fixtures, super.key});
  final PilotFixtures fixtures;

  @override
  State<MonkeyFixturePage> createState() => _MonkeyFixturePageState();
}

class _MonkeyFixturePageState extends State<MonkeyFixturePage>
    with WidgetsBindingObserver {
  static const fault = String.fromEnvironment('MONKEY_CANARY_FAULT');
  static const lifecycle = bool.fromEnvironment('MONKEY_CANARY_LIFECYCLE');
  static const unexpectedBackground =
      bool.fromEnvironment('MONKEY_CANARY_UNEXPECTED_BACKGROUND');
  int count = 0;
  bool faultVisible = false;
  bool awaitingFixture = false;
  String? fixtureResult;
  Timer? heapTimer;
  final retainedLists = <List<int>>[];
  bool wasPaused = false;
  bool returnedFromBackground = false;

  @override
  void initState() {
    super.initState();
    if (lifecycle) WidgetsBinding.instance.addObserver(this);
    if (const bool.fromEnvironment('MONKEY_CANARY_HANDOFF')) {
      // A synthetic test page, not a login bypass for an application.
      signedIn = true;
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) wasPaused = true;
    if (state == AppLifecycleState.resumed &&
        wasPaused &&
        !returnedFromBackground) {
      setState(() => returnedFromBackground = true);
    }
  }

  @override
  void dispose() {
    if (lifecycle) WidgetsBinding.instance.removeObserver(this);
    heapTimer?.cancel();
    super.dispose();
  }

  Future<void> triggerFault() async {
    switch (fault) {
      case 'overflow':
      case 'blank':
      case 'loading':
        setState(() => faultVisible = true);
      case 'hang':
        await Future<void>.delayed(const Duration(milliseconds: 20));
        final time = Stopwatch()..start();
        while (time.elapsedMilliseconds < 2300) {
          // Deliberately occupy the UI isolate in this dedicated test fixture.
        }
      case 'exit':
        await Future<void>.delayed(const Duration(milliseconds: 100));
        exit(17);
      case 'unhandled':
        // Let the platform dispatcher receive this Dart error, rather than
        // synthesizing a Flutter framework report from the test.
        unawaited(Future<void>.delayed(const Duration(milliseconds: 100), () {
          throw StateError('Synthetic unhandled Dart exception');
        }));
      case 'ws-close':
        if (count > 1) return;
        final socket = await widget.fixtures.connectWebSocket(
          Uri.parse('wss://example.test/monkey-socket'),
        );
        socket.listen((_) {});
        socket.add('synthetic-frame');
        await socket.close(4001, 'synthetic close reason');
      case 'heap':
        heapTimer ??= Timer.periodic(const Duration(seconds: 3), (timer) {
          retainedLists
              .add(List<int>.filled(2000000, timer.tick, growable: false));
          if (retainedLists.length >= 20) timer.cancel();
        });
      case 'network-volume':
        if (count > 1) return;
        setState(() => awaitingFixture = true);
        try {
          for (var i = 0; i < 40; i++) {
            final result = await widget.fixtures.exchange(
              'GET',
              Uri.https('api.example.test', '/monkey-response'),
              headers: const [],
              body: '',
            );
            if (result.status != 200 || result.body.length < 512000) {
              throw StateError('Large loopback fixture not delivered');
            }
          }
          if (mounted) setState(() => fixtureResult = 'volume');
        } finally {
          if (mounted) setState(() => awaitingFixture = false);
        }
      case 'loop':
      case 'missing':
      case 'expected':
        final path =
            fault == 'missing' ? '/monkey-missing' : '/monkey-response';
        try {
          await Future.wait(List.generate(
            fault == 'loop' ? 20 : 1,
            (_) => widget.fixtures.exchange(
                'GET', Uri.https('api.example.test', path),
                headers: const [], body: ''),
          ));
        } catch (_) {
          // The test runner, not the Flutter UI, owns the Mock failure verdict.
        }
      case 'matrix':
        setState(() => awaitingFixture = true);
        try {
          final response = await widget.fixtures.exchange(
              'GET', Uri.https('api.example.test', '/monkey-response'),
              headers: const [], body: '');
          if (!mounted) return;
          setState(() => fixtureResult = response.status == 503
              ? 'error'
              : response.body == '[]'
                  ? 'empty'
                  : 'normal');
        } finally {
          if (mounted) setState(() => awaitingFixture = false);
        }
    }
  }

  bool signedIn = false;
  bool panned = false;
  bool pinched = false;
  bool rotated = false;
  bool details = false;
  bool restored = false;
  bool inRecoveryDeadEnd = false;
  int recoveryTaps = 0;
  bool deleted = false;
  int temporaryGeneration = 0;
  bool occludedTapped = false;
  int submissions = 0;

  Widget lifecycleFixture(BuildContext context) => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (unexpectedBackground)
            TextButton(
              key: const ValueKey('monkey.home'),
              onPressed: () async {
                await const MethodChannel('dev.flutterpilot.example/monkey')
                    .invokeMethod<bool>('backgroundFixture');
              },
              child: const Text('Check the fixture task'),
            )
          else
            TextButton(
              key: const ValueKey('monkey.home'),
              onPressed: () =>
                  Navigator.of(context).pushNamed('/monkey-device-detail'),
              child: const Text('Open a named fixture route'),
            ),
          if (returnedFromBackground)
            OutlinedButton(
              key: const ValueKey('monkey.device-resumed'),
              onPressed: () {},
              child: const Text('Flutter observed paused and resumed'),
            ),
          if (MediaQuery.orientationOf(context) == Orientation.landscape)
            OutlinedButton(
              key: const ValueKey('monkey.device-landscape'),
              onPressed: () {},
              child: const Text('Flutter observed the landscape layout'),
            ),
        ],
      );

  Widget maintenanceFixture() => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextButton(
            key: const ValueKey('monkey.home'),
            onPressed: () => setState(() => count++),
            child: Text('Fixture count: $count'),
          ),
          if (const bool.fromEnvironment('MONKEY_CANARY_REDUCE'))
            TextButton(
              key: const ValueKey('monkey.fail'),
              onPressed: () {
                setState(() => count++);
                if (!const bool.fromEnvironment(
                    'MONKEY_CANARY_REDUCTION_FIXED')) {
                  FlutterError.reportError(FlutterErrorDetails(
                    exception: StateError('Synthetic replay fault'),
                    library: 'Monkey example',
                  ));
                }
              },
              child: const Text('Report synthetic fault'),
            )
          else ...[
            TextButton(
              key: const ValueKey('monkey.restore'),
              onPressed: () => setState(() {
                count = 0;
                restored = true;
              }),
              child: const Text('Restore fixture'),
            ),
            if (restored)
              const Text('Reset observed', key: ValueKey('monkey.restored')),
          ],
        ],
      );

  Widget recoveryFixture() => inRecoveryDeadEnd
      ? TextButton(
          key: const ValueKey('monkey.restore'),
          onPressed: () {
            if (++recoveryTaps >= 3) {
              setState(() {
                restored = true;
                inRecoveryDeadEnd = false;
              });
            }
          },
          child: const Text('Restore fixture'),
        )
      : Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextButton(
              key: const ValueKey('monkey.home'),
              onPressed: () {
                if (!restored) setState(() => inRecoveryDeadEnd = true);
              },
              child: const Text('Open fixture branch'),
            ),
            TextButton(
              key: const ValueKey('monkey.recovery-marker'),
              onPressed: () {},
              child: const Text('Other fixture control'),
            ),
            Text(
              restored ? 'Reset observed' : 'Waiting for reset',
              key: const ValueKey('monkey.restored'),
            ),
          ],
        );

  Widget businessFixture() => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextButton(
            key: const ValueKey('monkey.home'),
            onPressed: () => setState(() => details = !details),
            child: Text(details ? 'Back to home' : 'Open details ($count)'),
          ),
          if (details) ...[
            if (temporaryGeneration == 0)
              TextButton(
                onPressed: () => setState(() => temporaryGeneration = 1),
                child: const Text('Temporary control'),
              )
            else if (temporaryGeneration == 1)
              Padding(
                padding: const EdgeInsets.only(left: 24),
                child: OutlinedButton(
                  onPressed: () => setState(() => temporaryGeneration = 2),
                  child: const Text('Replacement control'),
                ),
              ),
            if (temporaryGeneration >= 2)
              TextButton(
                key: const ValueKey('monkey.temporary-observed'),
                onPressed: () {},
                child: const Text('Temporary control observed'),
              ),
            Stack(
              children: [
                TextButton(
                  key: const ValueKey('monkey.occluded'),
                  onPressed: () => setState(() => occludedTapped = true),
                  child: const Text('Occluded'),
                ),
                Positioned.fill(child: ColoredBox(color: Colors.grey)),
              ],
            ),
            const TextButton(
              key: ValueKey('monkey.disabled'),
              onPressed: null,
              child: Text('Disabled'),
            ),
            if (occludedTapped)
              TextButton(
                key: const ValueKey('monkey.occlusion-failed'),
                onPressed: () {},
                child: const Text('Occluded control executed'),
              ),
            if (!deleted)
              TextButton(
                key: const ValueKey('monkey.delete'),
                onPressed: () async {
                  final confirmed = await showDialog<bool>(
                    context: context,
                    builder: (context) => AlertDialog(
                      title: const Text('Delete synthetic record?'),
                      actions: [
                        TextButton(
                            key: const ValueKey('monkey.confirm-delete'),
                            onPressed: () => Navigator.pop(context, true),
                            child: const Text('Confirm')),
                      ],
                    ),
                  );
                  if (mounted && confirmed == true) {
                    setState(() => deleted = true);
                  }
                },
                child: const Text('Delete synthetic record'),
              )
            else
              TextButton(
                key: const ValueKey('monkey.delete-observed'),
                onPressed: () {},
                child: const Text('Deletion observed'),
              ),
          ] else ...[
            TextButton(
              key: const ValueKey('monkey.submit'),
              onPressed: () => setState(() => submissions++),
              child: Text('Submit synthetic order ($submissions)'),
            ),
            if (submissions >= 2)
              TextButton(
                key: const ValueKey('monkey.repeat-observed'),
                onPressed: () {},
                child: const Text('Repeated submit observed'),
              ),
            TextButton(
              key: const ValueKey('monkey.logout'),
              onPressed: () => setState(() => signedIn = false),
              child: const Text('Sign out'),
            ),
          ],
        ],
      );

  Widget gestureFixture() => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextButton(
            key: const ValueKey('monkey.home'),
            onPressed: () => setState(() => count++),
            child: Text('Fixture controls ($count)'),
          ),
          const SizedBox(
            width: 230,
            child: TextField(
              key: ValueKey('monkey.gesture-input'),
              decoration: InputDecoration(labelText: 'Synthetic note'),
            ),
          ),
          GestureDetector(
            key: const ValueKey('monkey.pan'),
            onPanUpdate: (_) {
              if (!panned) setState(() => panned = true);
            },
            child: Container(width: 130, height: 84, color: Colors.lightBlue),
          ),
          GestureDetector(
            key: const ValueKey('monkey.scale'),
            onScaleUpdate: (details) {
              if (details.pointerCount != 2) return;
              final rotate = details.rotation.abs() > 0.12;
              final pinch = !rotate && (details.scale - 1).abs() > 0.12;
              if ((!rotated && rotate) || (!pinched && pinch)) {
                setState(() {
                  rotated |= rotate;
                  pinched |= pinch;
                });
              }
            },
            child: Container(width: 130, height: 100, color: Colors.orange),
          ),
          if (panned)
            OutlinedButton(
              key: const ValueKey('monkey.pan-observed'),
              onPressed: () {},
              child: const Text('Pan observed'),
            ),
          if (pinched)
            OutlinedButton(
              key: const ValueKey('monkey.pinch-observed'),
              onPressed: () {},
              child: const Text('Pinch observed'),
            ),
          if (rotated)
            OutlinedButton(
              key: const ValueKey('monkey.rotation-observed'),
              onPressed: () {},
              child: const Text('Rotation observed'),
            ),
        ],
      );

  @override
  Widget build(BuildContext context) {
    if (fault == 'dispose' && signedIn) {
      return Scaffold(
        body: Center(
          child: faultVisible
              ? TextButton(
                  key: const ValueKey('monkey.home'),
                  onPressed: () => setState(() => count++),
                  child: Text('Fixture remains responsive ($count)'),
                )
              : _DisposedStateFixture(
                  remove: () => setState(() => faultVisible = true),
                ),
        ),
      );
    }
    if (faultVisible) {
      if (fault == 'blank') return const Scaffold(body: SizedBox.expand());
      if (fault == 'loading') {
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      }
      return const Scaffold(
          body: Center(
              child: SizedBox(
                  width: 30,
                  child: Row(children: [
                    Text('Fixture render overflow'),
                  ]))));
    }
    return Scaffold(
      body: Center(
        child: !signedIn
            ? TextButton(
                key: const ValueKey('monkey.sign-in'),
                onPressed: () {
                  setState(() {
                    signedIn = true;
                    awaitingFixture = fault == 'startup';
                  });
                  if (fault == 'startup') {
                    Timer(const Duration(milliseconds: 450), () {
                      if (mounted) {
                        FlutterError.reportError(FlutterErrorDetails(
                            exception: StateError('synthetic startup error')));
                        setState(() => awaitingFixture = false);
                      }
                    });
                  }
                },
                child: const Text('Sign in with fixture account'),
              )
            : lifecycle
                ? lifecycleFixture(context)
                : const bool.fromEnvironment('MONKEY_CANARY_RECOVER')
                    ? recoveryFixture()
                    : const bool.fromEnvironment('MONKEY_CANARY_REDUCE')
                        ? maintenanceFixture()
                        : const bool.fromEnvironment('MONKEY_CANARY_BUSINESS')
                            ? businessFixture()
                            : const bool.fromEnvironment(
                                    'MONKEY_CANARY_GESTURES')
                                ? gestureFixture()
                                : awaitingFixture
                                    ? const CircularProgressIndicator()
                                    : fixtureResult != null
                                        ? OutlinedButton(
                                            key: ValueKey(
                                                'monkey.result-$fixtureResult'),
                                            onPressed: () =>
                                                setState(() => count++),
                                            child: Text(
                                                'Fixture result: $fixtureResult'),
                                          )
                                        : TextButton(
                                            key: const ValueKey('monkey.home'),
                                            onPressed: () {
                                              setState(() => count++);
                                              if (fault.isNotEmpty) {
                                                unawaited(triggerFault());
                                                return;
                                              }
                                              if (const bool.fromEnvironment(
                                                  'MONKEY_CANARY_ERROR')) {
                                                FlutterError.reportError(
                                                    FlutterErrorDetails(
                                                  exception: StateError(
                                                      'Monkey example runtime failure'),
                                                  library: 'Monkey example',
                                                ));
                                              }
                                            },
                                            child: Text(
                                                'Submit synthetic order ($count)'),
                                          ),
      ),
    );
  }
}
