import { isTensorGridSessionEnded } from './account';

jest.mock('@librechat/data-schemas', () => ({
  logger: { warn: jest.fn() },
}));

const openedAt = Date.parse('2026-12-24T10:00:00Z');
const sessionId = (openedAt / 1000).toString(16) + '0'.repeat(16);
const user = { provider: 'openid', email: 'a@b.co', openidId: '42' };

const answers = (body: unknown, ok = true) =>
  jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 503, json: async () => body });

describe('isTensorGridSessionEnded', () => {
  const env = { ...process.env };

  beforeEach(() => {
    process.env.TCHAT_BROKER_ORIGIN = 'http://tchat-broker:8081/';
    process.env.TCHAT_BROKER_SHARED_KEY = 'shared-key';
    process.env.TCHAT_BROKER_BASE_URL = 'http://tchat-broker:8081/v1';
  });

  afterAll(() => {
    process.env = env;
  });

  it.each([
    ['the password changed later', { password_changed_at: '2026-12-24T10:00:05Z' }, true],
    ['the password changed earlier', { password_changed_at: '2026-12-24T09:59:59Z' }, false],
    ['they fall in the same second', { password_changed_at: '2026-12-24T10:00:00.9Z' }, false],
    ['the password never changed', { password_changed_at: null }, false],
    ['the account is disabled', { status: 'disabled', password_changed_at: null }, true],
  ])('when %s', async (_name, body, ended) => {
    const fetchImpl = answers({ status: 'active', ...body });

    await expect(isTensorGridSessionEnded(user, sessionId, fetchImpl)).resolves.toBe(ended);
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://tchat-broker:8081/tchat/account',
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-Tchat-User-Openid': '42' }),
      }),
    );
  });

  it('keeps the session when TensorGrid cannot answer', async () => {
    await expect(isTensorGridSessionEnded(user, sessionId, answers({}, false))).resolves.toBe(
      false,
    );
    await expect(
      isTensorGridSessionEnded(user, sessionId, jest.fn().mockRejectedValue(new Error('down'))),
    ).resolves.toBe(false);
  });

  it('asks nothing about an account TensorGrid does not own', async () => {
    const fetchImpl = answers({ status: 'disabled' });

    await expect(
      isTensorGridSessionEnded({ ...user, provider: 'local' }, sessionId, fetchImpl),
    ).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
