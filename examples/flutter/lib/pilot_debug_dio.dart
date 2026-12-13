import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

/// The reply from the loopback fixture, not a response from the business host.
typedef PilotFixtureReply = ({
  int status,
  Iterable<(String, String)> headers,
  String body,
});

typedef PilotFixtureExchange = Future<PilotFixtureReply> Function(
  String method,
  Uri uri, {
  required Iterable<(String, String)> headers,
  required String body,
});

/// A fail-closed adapter for hosts whose Dio APIs use UTF-8 request bodies.
/// Keep the host's normal options and interceptors, but replace the transport
/// on *every* debug client factory, including factories called after startup.
final class PilotDioAdapter implements HttpClientAdapter {
  PilotDioAdapter(this._exchange);

  final PilotFixtureExchange _exchange;
  bool _closed = false;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? stream,
      Future<void>? cancelFuture) async {
    var cancelled = false;
    final cancellation = cancelFuture?.then<ResponseBody>((_) {
      cancelled = true;
      throw DioException.requestCancelled(
          requestOptions: options, reason: 'Pilot Dio request cancelled');
    });
    void checkScope() {
      if (_closed || cancelled) {
        throw DioException.requestCancelled(
            requestOptions: options, reason: 'Pilot Dio scope closed');
      }
    }

    Future<ResponseBody> run() async {
      checkScope();
      final bytes = BytesBuilder(copy: false);
      if (stream != null) {
        await for (final chunk in stream) {
          checkScope();
          if (bytes.length + chunk.length > 512 * 1024) {
            throw StateError('Pilot fixture request exceeds 512 KiB');
          }
          bytes.add(chunk);
        }
      }
      checkScope();
      final reply = await _exchange(options.method, options.uri,
          headers: [
            for (final entry in options.headers.entries)
              if (entry.value != null)
                if (entry.value is Iterable)
                  for (final value in entry.value as Iterable)
                    (entry.key, value.toString())
                else
                  (entry.key, entry.value.toString()),
          ],
          body: utf8.decode(bytes.takeBytes()));
      checkScope();
      final headers = <String, List<String>>{};
      for (final (name, value) in reply.headers) {
        (headers[name.toLowerCase()] ??= []).add(value);
      }
      return ResponseBody.fromString(reply.body, reply.status,
          headers: headers);
    }

    return Future.any([run(), if (cancellation != null) cancellation]);
  }

  @override
  void close({bool force = false}) => _closed = true;
}
