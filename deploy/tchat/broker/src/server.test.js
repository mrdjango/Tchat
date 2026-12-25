import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { test } from 'node:test';

const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};

/** Stands in for Django and the Gateway. Inference is left to `infer`. */
const startUpstream = async (infer) => {
  const server = createServer(async (req, res) => {
    req.resume();
    const json = (data) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: true, data }));
    };
    if (req.url.endsWith('/subjects/resolve')) {
      return json({ subject_id: '11111111-2222-3333-4444-555555555555', status: 'active' });
    }
    if (req.url.includes('/tokens?')) return json({ total: 0, items: [] });
    if (req.url.endsWith('/tokens')) return json({ id: '1', name: 'TCHAT', key: 'sk-user' });
    return infer(req, res);
  });
  return { server, origin: `http://127.0.0.1:${await listen(server)}` };
};

const startBroker = async (origin) => {
  const probe = createServer();
  const port = await listen(probe);
  probe.close();
  await once(probe, 'close');
  const child = spawn(process.execPath, [new URL('./server.js', import.meta.url).pathname], {
    env: {
      TCHAT_BROKER_PORT: String(port),
      TCHAT_BROKER_SHARED_KEY: 'shared',
      TCHAT_INTEGRATION_SECRET: 'tchat-broker-test-secret-32-bytes-minimum',
      TENSORGRID_INTEGRATION_SECRET: 'gateway-test-secret-32-bytes-minimum-value',
      DJANGO_INTERNAL_BASE_URL: origin,
      MODELS_GATEWAY_INTERNAL_BASE_URL: origin,
      TENSORGRID_API_BASE_URL: origin,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(child.stdout, 'data');
  return { child, port };
};

const chat = (port) => {
  const req = request({
    port,
    host: '127.0.0.1',
    method: 'POST',
    path: '/v1/chat/completions',
    headers: { Authorization: 'Bearer shared', 'X-Tchat-User-Email': 'chat-user@example.com' },
  });
  req.on('error', () => {});
  req.end('{"model":"m","stream":true,"messages":[]}');
  return req;
};

for (const [when, sendsFirst] of [
  ['mid-answer', true],
  ['before the first token', false],
]) {
  test(`stopping a chat ${when} ends the Gateway request`, { timeout: 15_000 }, async (t) => {
    let arrived;
    const inference = new Promise((resolve) => (arrived = resolve));
    const { server, origin } = await startUpstream((_req, res) => {
      if (sendsFirst) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"a":1}\n\n');
      }
      arrived({ closed: once(res, 'close') });
    });
    const { child, port } = await startBroker(origin);
    t.after(() => {
      child.kill('SIGKILL');
      server.closeAllConnections();
      server.close();
    });

    const req = chat(port);
    const { closed } = await inference;
    if (sendsFirst) {
      const [res] = await once(req, 'response');
      res.on('error', () => {});
      await once(res, 'data');
    }
    req.destroy();
    await closed;

    // The broker survives the cut stream and keeps serving.
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(await health.text(), 'ok');
  });
}
