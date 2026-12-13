import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_pilot_example/pilot_debug_dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('keeps transformed original request and business HTTP response in Dio',
      () async {
    final dio = Dio()
      ..httpClientAdapter = PilotDioAdapter((method, uri,
          {required headers, required body}) async {
        expect(method, 'POST');
        expect(uri, Uri.parse('https://mock.example.test/orders?source=spot'));
        expect(headers.any((pair) => pair.$1.toLowerCase() == 'x-fixture'),
            isTrue);
        expect(jsonDecode(body), {'quantity': '20', 'price': '25000'});
        return (
          status: 409,
          headers: [('Content-Type', 'application/json')],
          body: '{"code":"DUPLICATE"}',
        );
      });
    addTearDown(() => dio.close(force: true));
    final result = await dio.post<Object?>(
      'https://mock.example.test/orders?source=spot',
      data: {'quantity': '20', 'price': '25000'},
      options: Options(
          headers: {'x-fixture': 'test'},
          validateStatus: (status) => status == 409),
    );
    expect(result.statusCode, 409);
    expect(result.data, {'code': 'DUPLICATE'});
  });

  test('does not send another exchange after the adapter is closed', () async {
    var exchanges = 0;
    final adapter =
        PilotDioAdapter((_, __, {required headers, required body}) async {
      exchanges++;
      return (status: 200, headers: <(String, String)>[], body: '');
    });
    adapter.close(force: true);
    await expectLater(
        adapter.fetch(RequestOptions(path: '/orders'), null, null),
        throwsA(isA<DioException>()));
    expect(exchanges, 0);
  });

  test('does not dispatch a body still being collected when cancelled',
      () async {
    var exchanges = 0;
    final adapter =
        PilotDioAdapter((_, __, {required headers, required body}) async {
      exchanges++;
      return (status: 200, headers: <(String, String)>[], body: '');
    });
    final cancel = Completer<void>();
    final body = StreamController<Uint8List>();
    final result = adapter.fetch(
        RequestOptions(path: '/orders'), body.stream, cancel.future);
    cancel.complete();
    body.add(Uint8List.fromList([1, 2, 3]));
    await expectLater(result, throwsA(isA<DioException>()));
    await body.close();
    expect(exchanges, 0);
  });
}
