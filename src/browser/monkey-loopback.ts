import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import type { LookupFunction } from 'node:net';

const localhost: LookupFunction = (hostname, options, callback) => {
  if (hostname !== 'localhost') {
    callback(new Error('Only loopback is supported.'), '', 0);
    return;
  }
  const addresses = [
    { address: '127.0.0.1', family: 4 },
    { address: '::1', family: 6 },
  ].filter(({ family }) => !options.family || options.family === family);
  if (!addresses.length) callback(new Error('No matching loopback address.'), '', 0);
  else if (options.all) callback(null, addresses);
  else callback(null, addresses[0].address, addresses[0].family);
};

/** Static asset and readiness requests are direct; no environment proxy, DNS or redirect. */
export async function getMonkeyLoopback(value: URL | string, signal: AbortSignal): Promise<IncomingMessage> {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw new Error('Expected an isolated loopback URL.');
  return new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? httpsGet : httpGet;
    const request = get(
      url,
      { agent: false, lookup: localhost, signal, headers: { 'accept-encoding': 'identity' } },
      (response) => {
        // The request may outlive the header receipt. The response consumer also
        // observes stream errors; destroying an unread response must not crash Node.
        response.on('error', () => {});
        resolve(response);
      },
    );
    request.on('error', reject);
  });
}
