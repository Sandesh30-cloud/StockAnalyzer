# Sign in with Google

QUANTARA works in guest mode until both settings are present. The Google
button appears inside **Sign in** when configured. The app uses the Google
Identity Services popup and verifies the returned ID token on the Next.js server.

## Setup

1. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), set the app name to **QUANTARA** under Branding and configure the audience, then create or select an **OAuth client** of type **Web application**. For a project in testing, add the relevant test users.
2. Register the exact **Authorized JavaScript origins** you use, including the port. For local development, add `http://localhost` and `http://localhost:3000`. If you browse at `http://127.0.0.1:3000`, also register that origin or open the app through localhost. Use HTTPS for deployment. The popup callback requires no redirect URI.
3. Set `GOOGLE_CLIENT_ID` and `AUTH_SECRET` in `frontend/.env.local` or your deployment's secret settings. The client ID ends in `.apps.googleusercontent.com`. Use an independent, high-entropy session secret of at least 32 random bytes. Keep that secret private and identical across deployment replicas. The Google client secret is unnecessary.
4. Restart Next.js. In **Sign in**, choose a Google account, then check that your initial and account name appear. Save a symbol, reload and sign out. Verify the guest list returns and the signed-in list reappears on the next sign-in.

For origin and browser policy details, see [Google's setup guide](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid). If account verification fails, check the browser origin, cookies, client ID and server access to Google's public signing keys. On a reverse proxy, preserve the public host and protocol.

## Session and storage

The browser requests a short-lived sign-in challenge on demand. The server
checks the request origin and [verifies the Google ID token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token),
including its signature, issuer, audience, expiration and matching nonce. The
signed app session uses a seven-day HTTP-only cookie. Signing out clears this
browser's session. Rotating the session secret invalidates outstanding sessions.

The watchlist stays in local storage under a key derived from the verified Google
account ID. Guest and account lists stay separate on the same browser. Signing in
does not sync symbols across devices. Anyone with access to that browser's local
storage can see saved symbols. Market pages and data APIs remain public.

## Offline checks

From `frontend`, run `node --test tests/google-auth.test.mjs` on Node 22.18+
or Node 24+. The tests use temporary signing keys in memory and make no calls
to Google.
