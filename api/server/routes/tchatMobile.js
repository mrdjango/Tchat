const express = require('express');
const { logger } = require('@librechat/data-schemas');
const {
  resolveAuthMethod,
  createSetBalanceConfig,
  getAzureResponseEndpoint,
  requirePreAuthTenantContext,
  sanitizeUserForAuthResponse,
} = require('@librechat/api');
const { authenticateMobileCode } = require('~/strategies/openidStrategy');
const { findBalanceByUser, upsertBalanceFields } = require('~/models');
const { setAuthTokens } = require('~/server/services/AuthService');
const { getAppConfig } = require('~/server/services/Config');
const middleware = require('~/server/middleware');

/** Fixed from sign-in: renewing a session keeps its first expiry. The web app stays at 7 days. */
const MOBILE_SESSION_MS = 60 * 24 * 60 * 60 * 1000;

const setBalanceConfig = createSetBalanceConfig({
  getAppConfig,
  findBalanceByUser,
  upsertBalanceFields,
});

/** Trades the app's TensorGrid authorization code for the user, leaving the session to the next step. */
const authenticate = async (req, res, next) => {
  const code = req.body?.code;
  if (typeof code !== 'string' || !code || code.length > 255) {
    return res.status(400).json({ message: 'A sign-in code is required' });
  }
  try {
    const {
      tokenset: _tokenset,
      federatedTokens: _tokens,
      ...user
    } = await authenticateMobileCode(code);
    req.user = user;
  } catch (error) {
    logger.warn(`[tchat] mobile sign-in refused: ${error?.error ?? error?.message ?? error}`);
    return res.status(401).json({ message: 'Sign-in failed' });
  }
  next();
};

/** Same answer as `/api/auth/login`: token and user in the body, refresh token in a cookie. */
const startSession = async (req, res) => {
  try {
    const { user } = req;
    const token = await setAuthTokens(user._id, res, null, req, {
      authMethod: resolveAuthMethod(user.provider),
      expiresIn: MOBILE_SESSION_MS,
    });
    res.set('Cache-Control', 'no-store').json({
      token,
      user: {
        ...sanitizeUserForAuthResponse(user, getAzureResponseEndpoint(process.env)),
        id: user._id.toString(),
      },
    });
  } catch (error) {
    logger.error('[tchat] mobile session could not start:', error);
    res.status(500).json({ message: 'Something went wrong' });
  }
};

const router = express.Router();

router.post(
  '/',
  requirePreAuthTenantContext,
  middleware.logHeaders,
  middleware.loginLimiter,
  authenticate,
  middleware.checkBan,
  setBalanceConfig,
  startSession,
);

module.exports = router;
