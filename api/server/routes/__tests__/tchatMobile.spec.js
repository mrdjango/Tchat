const express = require('express');
const request = require('supertest');

const pass = (_req, _res, next) => next();
const mockCheckBan = jest.fn(pass);

jest.mock('~/strategies/openidStrategy', () => ({ authenticateMobileCode: jest.fn() }));
jest.mock('~/server/services/AuthService', () => ({ setAuthTokens: jest.fn() }));
jest.mock('~/server/services/Config', () => ({ getAppConfig: jest.fn().mockResolvedValue({}) }));
jest.mock('~/models', () => ({ findBalanceByUser: jest.fn(), upsertBalanceFields: jest.fn() }));
jest.mock('~/server/middleware', () => ({
  logHeaders: (_req, _res, next) => next(),
  loginLimiter: (_req, _res, next) => next(),
  checkBan: (...args) => mockCheckBan(...args),
}));

const { authenticateMobileCode } = require('~/strategies/openidStrategy');
const { setAuthTokens } = require('~/server/services/AuthService');

const app = express();
app.use(express.json());
app.use('/api/tchat/session', require('../tchatMobile'));

const signIn = (body) => request(app).post('/api/tchat/session').send(body);

describe('POST /api/tchat/session', () => {
  beforeEach(() => {
    mockCheckBan.mockImplementation(pass);
    authenticateMobileCode.mockResolvedValue({
      _id: 'user-1',
      email: 'a@b.co',
      provider: 'openid',
      password: 'hash',
      tokenset: { access_token: 'secret' },
      federatedTokens: { access_token: 'secret' },
    });
    setAuthTokens.mockResolvedValue('app-token');
  });

  it('answers like a login, with a 60-day session and none of the provider tokens', async () => {
    const response = await signIn({ code: 'one-time' });

    expect(response.status).toBe(200);
    expect(response.body.token).toBe('app-token');
    expect(response.body.user).toMatchObject({ id: 'user-1', email: 'a@b.co' });
    expect(JSON.stringify(response.body)).not.toMatch(/secret|hash/);
    expect(authenticateMobileCode).toHaveBeenCalledWith('one-time');
    expect(setAuthTokens).toHaveBeenCalledWith(
      'user-1',
      expect.anything(),
      null,
      expect.anything(),
      {
        authMethod: 'openid',
        expiresIn: 60 * 24 * 60 * 60 * 1000,
      },
    );
  });

  it.each([[{}], [{ code: '' }], [{ code: { $ne: null } }], [{ code: 'x'.repeat(256) }]])(
    'refuses %j before asking TensorGrid',
    async (body) => {
      expect((await signIn(body)).status).toBe(400);
      expect(authenticateMobileCode).not.toHaveBeenCalled();
    },
  );

  it('starts no session for a refused code or a banned account', async () => {
    authenticateMobileCode.mockRejectedValueOnce(new Error('invalid_grant'));
    expect((await signIn({ code: 'spent' })).status).toBe(401);

    mockCheckBan.mockImplementation((_req, res) => res.status(403).json({ message: 'banned' }));
    expect((await signIn({ code: 'one-time' })).status).toBe(403);
    expect(setAuthTokens).not.toHaveBeenCalled();
  });
});
