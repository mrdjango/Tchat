# Signing in to Tchat through TensorGrid

Every TensorGrid user can sign in to Tchat with their existing account. There
is no separate Tchat password, and no account to create by hand: the first
successful sign-in provisions the Tchat user automatically, linked by email.

## How it works

TensorGrid is the OpenID Connect provider (mrdjango/TensorGrid#149). Tchat is
a confidential authorization-code client.

```
Tchat "Continue with TensorGrid"
  └─> https://tensorgrid.space/oauth/authorize?client_id=…&redirect_uri=…&state=…&nonce=…
        │  Angular route. Already signed in? straight through.
        │  Not signed in? normal TensorGrid login, then returns here.
        ▼
      POST /sso/authorize/   (the SPA's own access token, in the body)
        │  verifies the JWT, opens a Django session, forwards the OIDC params
        ▼
      GET /o/authorize/      django-oauth-toolkit issues the code
        ▼
  redirect to https://chat.tensorgrid.space/oauth/openid/callback?code=…&state=…
        ▼
      POST /o/token/         code -> id_token (RS256) + access_token
        ▼
      Tchat validates the ID token against /o/.well-known/jwks.json
```

The bridge exists because the TensorGrid frontend is a JWT-based SPA and never
establishes a Django session, while the authorize endpoint needs a
browser-authenticated user. It is the only place the two meet.

### Why the bridge is not CSRF-token protected

It is authenticated by a bearer token in the request body rather than a cookie,
so there is no ambient authority for a CSRF token to protect. The risk that
remains is *login* CSRF — a third-party page posting its own token to sign a
visitor into the attacker's account — so the view validates the initiating
`Origin` (falling back to `Referer`). That is the same check Django's CSRF
middleware performs, and unlike a token it works for a plain form post.

## Endpoints

| Purpose | URL |
| --- | --- |
| Discovery | `https://tensorgrid.space/o/.well-known/openid-configuration` |
| Authorize (entry point Tchat uses) | `https://tensorgrid.space/oauth/authorize` |
| Token | `https://tensorgrid.space/o/token/` |
| Userinfo | `https://tensorgrid.space/o/userinfo/` |
| JWKS | `https://tensorgrid.space/o/.well-known/jwks.json` |

## Claims

| Claim | Use |
| --- | --- |
| `sub` | Stable identifier, stored as the Tchat user's `openidId`. |
| `email` | Account linking and display. |
| `email_verified` | Whether the TensorGrid email is verified. |
| `name`, `preferred_username` | Display name. |
| `gateway_subject_id` | The user's Models Gateway subject. |

`gateway_subject_id` is the one that matters for billing. The broker forwards
`sub` as `X-Tchat-User-Openid`, and `model_hub.tchat._resolve_user` looks a
subject up by that value first — so once tokens carry it, the broker resolves
identity from the token alone and its Django round trip disappears from the
request path. Email lookup remains the fallback.

## Turning it on

**1. Generate a signing key** (2048-bit RSA, never committed):

```bash
openssl genrsa 2048 | doppler secrets set -p tensorgrid-be-fe -c prd_backend OIDC_RSA_PRIVATE_KEY
doppler secrets set -p tensorgrid-be-fe -c prd_backend OIDC_ENABLED=true
doppler secrets set -p tensorgrid-be-fe -c prd_backend OIDC_ISSUER_URL=https://tensorgrid.space/o
```

Until both `OIDC_ENABLED` and a key are set, the provider stays off and the
discovery document is not served — so deploying the code changes nothing.

**2. Register Tchat as a client**, on the production backend:

```bash
docker compose -p tensorgrid exec backend python manage.py register_oidc_client \
  --name Tchat \
  --redirect-uri https://chat.tensorgrid.space/oauth/openid/callback
```

It prints `client_id` and, on first run only, `client_secret`. The command is
idempotent by name: re-running updates redirect URIs in place and leaves the
secret alone unless `--rotate-secret` is passed, so a redirect change never
silently invalidates the deployed client.

**3. Point Tchat at it** (`tchat-be-fe/prd`):

```
OPENID_ISSUER=https://tensorgrid.space/o
OPENID_CLIENT_ID=<from step 2>
OPENID_CLIENT_SECRET=<from step 2>
OPENID_SESSION_SECRET=<openssl rand -hex 32>
OPENID_SCOPE=openid profile email
OPENID_CALLBACK_URL=/oauth/openid/callback
OPENID_BUTTON_LABEL=Continue with TensorGrid
OPENID_EMAIL_CLAIM=email
OPENID_NAME_CLAIM=name
OPENID_USERNAME_CLAIM=email
OPENID_POST_LOGOUT_REDIRECT_URI=https://tensorgrid.space
OPENID_USE_END_SESSION_ENDPOINT=true
ALLOW_SOCIAL_LOGIN=true
ALLOW_SOCIAL_REGISTRATION=true
```

`ALLOW_SOCIAL_REGISTRATION=true` is what auto-provisions the Tchat user on
first sign-in. `librechat.yaml` already carries
`registration.socialLogins: ['openid']`, so nothing changes there.

**4. Cut over in two steps**, so a broken IdP cannot lock everyone out:

1. Deploy with `ALLOW_EMAIL_LOGIN=true` still set and confirm a real user can
   sign in through TensorGrid and send a message.
2. Then set `ALLOW_EMAIL_LOGIN=false` and `OPENID_AUTO_REDIRECT=true`, making
   TensorGrid the only way in — **including from Tchat-Mobile: verify the mobile client signs in
   successfully under `ALLOW_EMAIL_LOGIN=false` before removing the break-glass admin.** A mobile
   OIDC failure is silent from the web side, so step 1 passing there is not evidence step 2 is safe.

Keep one break-glass local admin until step 2 has held.

## Mobile clients

Tchat-Mobile has its own sign-in and sign-up screens and never opens this site to sign in. It uses
the OIDC client above, with no second client and no extra redirect URI to register:

1. The app signs in to TensorGrid (`/api/auth/login/`, `/api/auth/register/`, or Google in the system
   browser) and verifies the email there. TensorGrid sets a new wallet's currency from the phone's time zone.
2. `POST https://tensorgrid.space/api/auth/tchat/` gives the app an authorization code for the client
   named `Tchat`. Its redirect is `/oauth/openid/mobile` on this host, a marker no route serves, so
   the web callback cannot redeem it.
3. `POST /api/tchat/session` redeems the code on the server, finds or creates the user exactly like
   the web callback, and answers like `/api/auth/login`.

The session lasts 60 days from sign-in and renewing it does not extend it; the web session stays at
`REFRESH_TOKEN_EXPIRY` (7 days). App versions up to 2026.12.2 still use the web flow in a WebView, so
that flow must keep working.

`NON_BROWSER_VIOLATION_SCORE=0` (in `env.example`) is required for the mobile client generally.

**Deploy order:** TensorGrid first, then Tchat, then the app.

## Password changes

On every session renewal the API asks TensorGrid, through the broker's `/tchat/account`, when the
password last changed and whether the account is active. A session older than the change ends, on web
and mobile alike, within one access-token lifetime (`SESSION_EXPIRY`). If TensorGrid cannot answer,
the session continues and the next renewal asks again.

## Notes

- **Existing accounts.** LibreChat links an OIDC identity to an existing local
  user by email, so anyone who already has a Tchat account keeps their history
  provided the emails match exactly.
- **No credit, no messages.** Auto-provisioning grants a chat account, not
  spend. Billing still flows through the broker and the reserved `TCHAT`
  gateway token, so a user with no TensorGrid credit signs in fine and gets a
  clear error on send. SSO decides *who* the user is; the broker still decides
  *whose credit* pays.
- **Roles.** `OPENID_ADMIN_ROLE` with `OPENID_ADMIN_ROLE_PARAMETER_PATH` can
  promote TensorGrid staff to Tchat admins from a token claim. Generic role
  sync deliberately cannot grant ADMIN.
- **Key rotation.** Replacing `OIDC_RSA_PRIVATE_KEY` invalidates outstanding ID
  tokens; users re-authenticate silently if their TensorGrid session is live.
