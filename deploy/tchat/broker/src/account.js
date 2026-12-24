import { BrokerError, noIdentity } from './errors.js';
import { lookupAccount } from './identity.js';

/**
 * What Tchat checks before renewing a session: whether the TensorGrid account is still active
 * and when its password last changed. Never cached, or a stolen session would outlive the change.
 */
export const ACCOUNT_PATH = '/tchat/account';

export const createAccount =
  ({ config, fetchImpl = fetch }) =>
  async (request, url) => {
    if (url.pathname !== ACCOUNT_PATH || request.method !== 'GET') {
      throw new BrokerError({
        status: 404,
        code: 'unsupported_path',
        message: `The TensorGrid broker does not serve ${url.pathname}.`,
      });
    }
    const email = (request.headers.get('x-tchat-user-email') ?? '').trim();
    const openidSub = (request.headers.get('x-tchat-user-openid') ?? '').trim();
    if (!email && !openidSub) {
      throw noIdentity();
    }
    const { status, password_changed_at = null } = await lookupAccount({
      config,
      fetchImpl,
      email,
      openidSub,
    });
    return new Response(JSON.stringify({ status, password_changed_at }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  };
