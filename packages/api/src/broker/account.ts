import { logger } from '@librechat/data-schemas';
import type { IUser } from '@librechat/data-schemas';
import { brokerUserHeaders } from './headers';

const TIMEOUT_MS = 3_000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Whether TensorGrid ended this session: the account was disabled, or its password changed after the
 * session was opened. Dated by the session's own id, because every renewal makes a newer token.
 * `false` when TensorGrid cannot be asked: an outage there must not sign everyone out.
 */
export async function isTensorGridSessionEnded(
  user: Partial<Pick<IUser, 'provider' | 'email' | 'openidId'>>,
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  const origin = (process.env.TCHAT_BROKER_ORIGIN ?? '').trim().replace(/\/+$/, '');
  const key = (process.env.TCHAT_BROKER_SHARED_KEY ?? '').trim();
  if (user.provider !== 'openid' || !origin || !key) {
    return false;
  }
  try {
    const response = await fetchImpl(`${origin}/tchat/account`, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        ...brokerUserHeaders({ user }, process.env.TCHAT_BROKER_BASE_URL),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`broker answered ${response.status}`);
    }
    const { status, password_changed_at } = (await response.json()) ?? {};
    if (status === 'disabled') {
      return true;
    }
    /** An ObjectId starts with its creation time in whole seconds, so compare whole seconds. */
    const openedAt = parseInt(sessionId.slice(0, 8), 16);
    const changedAt = Math.floor(Date.parse(password_changed_at ?? '') / 1000);
    return openedAt < changedAt;
  } catch (error) {
    logger.warn(`[tchat] account check unavailable: ${(error as Error)?.message ?? error}`);
    return false;
  }
}
