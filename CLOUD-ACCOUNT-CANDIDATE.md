# Account edition candidate (not production)

This variant is opt-in. The existing offline, LAN, serial-account and public trial paths are not migrated or replaced. The implementation is a single-node foundation; **do not enable for paying customers** until actual Google identity, browser lifecycle, database backup/restore, real devices and Taiwan WAN load tests pass. No private keys or live orders belong in this repository.

## Configuration

- SIM_CLOUD_ACCOUNTS=1; SIM_PUBLIC_ORIGIN=https://your-separate-test-host
- SIM_GOOGLE_CLIENT_ID: Google Identity Services OAuth web client ID for this exact HTTPS origin.
- SIM_LEAGUE_OPERATOR_TOKEN and SIM_CREATOR_OPERATOR_TOKEN: unrelated random secrets (32+ characters); inject server-side only. Never include these in browser code, links, or logs.
- SIM_CLOUD_ACCOUNT_FILE: private persistent path, separate from existing account/licence data; default data/cloud-accounts.json.
- Forward WSS /room from the same origin. No cross-origin WSS. Do not expose operator API token to public client code.
- Single app instance. Room and lease ownership are in memory; restarting clears rooms and sessions; persistent accounts and orders remain. Use one instance until shared transactional ownership and room affinity exist.
- For loopback-only test, set SIM_CLOUD_LOOPBACK_QA=1, NODE_ENV=test, SIM_HOST=127.0.0.1 and a loopback HTTP origin; this exception is rejected in production.

## API contract

JSON POST operations require Origin matching configured origin. Sessions use a Secure, HttpOnly, SameSite=Strict cookie over HTTPS. The login callback receives a Google ID token and must send it to /api/cloud/login as credential. First request /api/cloud/nonce; use the returned nonce in Google Identity Services initialization. The server consumes the nonce once before checking JWT signature and claims against Google's fixed public-key endpoint. Use Google sub-derived ID, not mutable email. For verification requirements see [Google](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

- GET /api/cloud/session: account ID, active brand entitlements, play occupancy, client ID.
- POST /api/cloud/play/start: {brand: "league"|"creator", takeOver: false}. Returns a random play lease, features, expiry. If another browser or tab has an active lease, returns 409; only explicit confirmation should set takeOver=true.
- POST /api/cloud/play/heartbeat: {lease}; every 15 sec; up to 75 sec lease lifetime, never beyond entitlement or session expiry.
- POST /api/cloud/play/stop: {lease}; releases the active session. POST /api/cloud/logout removes login.
- /room: WSS subprotocol sim-play.<lease>, same-origin session cookie. Duplicate connections, invalid leases, and trial/learning plans are refused. The server validates each message and periodically closes expired/replaced connections. Room namespaces are separated by brand. Tournament persistence/rankings remain out of scope. Current competitive room engine supports its existing room size; new formats need further QA.
- POST /api/cloud/admin/grant with brand-scoped bearer secret: {accountId, brand, orderId, plan: "learning"|"player"}. Only call after human operations approval of receipt and order. One year from current expiry or now, same brand/order replay returns original grant without extension. POST /api/cloud/admin/revoke: {accountId, brand}. A production operator login/audit and trusted reconciled order integration remain acceptance requirements; these test interfaces do not independently verify payment or authorize an AI agent to mark payment.
- A fresh account has a one-time 15 minute trial per brand beginning when first used; trial expires by wall clock. Trial and learning cannot access the WSS room service. Existing paid offline licences are independent.

## QA

`node --test test/cloud-access.test.mjs test/cloud-room.test.mjs`

Synthetic RSA keys and temporary account data only. No real Google account or service is contacted by the integration test. Verify the UI actually stops play on lost heartbeat, explicit takeover, logout and expiry. Browser-side controls are not tamper-proof DRM; this candidate enforces server resources and online room authority, not an offline executable. Strict global concurrent control requires network access. Do not claim indefinitely offline account concurrency. Existing offline licence terms remain unchanged.
