import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCache } from './cache.js';
import { createApp } from './app.js';

const config = {
  sharedKey: 'broker-shared-key-value',
  tchatSecret: 'tchat-secret',
  djangoBaseUrl: 'http://backend:8000',
  upstreamBaseUrl: 'https://api.tensorgrid.space',
  requestTimeoutMs: 5000,
  subjectCacheSeconds: 300,
};

const changed = '2026-12-24T10:00:00Z';

test('account asks Django every time and returns only status and password change', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({
      data: {
        subject_id: 's-1',
        status: 'disabled',
        email_verified: true,
        password_changed_at: changed,
      },
    });
  };
  const app = createApp({ config, cache: createCache(), fetchImpl, logger: { error() {} } });
  const ask = (headers = { 'X-Tchat-User-Openid': '42' }) =>
    app(
      new Request('http://broker.internal/tchat/account', {
        headers: { Authorization: `Bearer ${config.sharedKey}`, ...headers },
      }),
    );

  assert.deepEqual(await (await ask()).json(), {
    status: 'disabled',
    password_changed_at: changed,
  });
  await ask();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'http://backend:8000/api/internal/tchat/v1/subjects/resolve');
  assert.match(calls[0].init.headers['X-TensorGrid-Signature'], /^sha256=/);
  assert.equal((await ask({})).status, 401);
});
