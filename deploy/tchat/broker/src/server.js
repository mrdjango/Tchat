import { createServer } from 'node:http';
import { Readable, pipeline } from 'node:stream';

import { createApp } from './app.js';
import { createCache } from './cache.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const cache = createCache();
const app = createApp({ config, cache });

const toWebRequest = (req, signal) => {
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(new URL(req.url, 'http://broker.internal'), {
    method: req.method,
    headers: req.headers,
    body: hasBody ? Readable.toWeb(req) : undefined,
    duplex: hasBody ? 'half' : undefined,
    signal,
  });
};

const server = createServer(async (req, res) => {
  // Stop in the chat closes this connection. The Gateway only ends the model's
  // answer, and its bill, when its own client goes away, so pass that on.
  const client = new AbortController();
  res.once('close', () => client.abort());

  let response;
  try {
    response = await app(toWebRequest(req, client.signal));
  } catch (error) {
    console.error(`tchat-broker: request failed: ${error?.stack ?? error}`);
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end('{"error":{"message":"broker failure","type":"api_error","code":"broker_failure"}}');
    return;
  }

  if (res.destroyed) {
    return;
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) {
    res.end();
    return;
  }
  // Piped rather than buffered: SSE token streams must reach the browser as
  // the Gateway emits them. An aborted stream ends in an error here, which
  // needs no handling: the client is gone and `pipeline` has closed both ends.
  pipeline(Readable.fromWeb(response.body), res, () => {});
});

server.headersTimeout = 0;
server.requestTimeout = 0;
server.listen(config.port, '0.0.0.0', () => {
  console.log(`tchat-broker listening on ${config.port} → ${config.upstreamBaseUrl}`);
});

const shutdown = () => {
  server.close(async () => {
    await cache.close();
    process.exit(0);
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
