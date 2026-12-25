# Account edition candidate (not production)

This variant is opt-in. The existing offline, LAN, serial-account and public trial paths are not migrated or replaced. The implementation is a single-node foundation; **do not enable for paying customers** until actual Google identity, browser lifecycle, database backup/restore, real devices and Taiwan WAN load tests pass. No private keys or live orders belong in this repository.

## Configuration

- SIM_CLOUD_ACCOUNTS=1; SIM_PUBLIC_ORIGIN=https://your-separate-test-host
- SIM_GOOGLE_CLIENT_ID: Google Identity Services OAuth web client ID for this exact HTTPS origin.
- The operator UI and endpoints are OFF by default outside loopback QA. To test the workbench on the separately authorized HTTPS origin set SIM_CLOUD_OPERATOR_WORKBENCH=1 and SIM_CLOUD_OPERATORS_JSON to a JSON array of named `{brand,id,secret}` entries, e.g. one league and one creator operator (all secrets distinct, 32+ characters). Inject server-side only. Never commit, store in browser JavaScript, or log secrets. Loopback QA alone may use SIM_LEAGUE_OPERATOR_TOKEN and SIM_CREATOR_OPERATOR_TOKEN as fallback for named league-qa / creator-qa logins.
- SIM_CLOUD_ACCOUNT_FILE: private persistent path, separate from existing account/licence data; default data/cloud-accounts.json.
- Forward WSS /room from the same origin. No cross-origin WSS. Do not expose operator API token to public client code.
- Single app instance. Room and lease ownership are in memory; restarting clears rooms and sessions; persistent accounts and orders remain. Use one instance until shared transactional ownership and room affinity exist.
- For loopback-only test, set SIM_CLOUD_LOOPBACK_QA=1, NODE_ENV=test, SIM_HOST=127.0.0.1 and a loopback HTTP origin; this exception is rejected in production.

## API contract

JSON POST operations require Origin matching configured origin. Sessions use a Secure, HttpOnly, SameSite=Strict cookie over HTTPS. The login callback receives a Google ID token and must send it to /api/cloud/login as credential. First request /api/cloud/nonce; use the returned nonce in Google Identity Services initialization. The server consumes the nonce once before checking JWT signature and claims against Google's fixed public-key endpoint. Use Google sub-derived ID, not mutable email. For verification requirements see [Google](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

- GET /api/cloud/session: account ID, active brand entitlements, unused trial brands, play occupancy, client ID. GET /api/cloud/orders: signed-in buyer's own orders only, sanitized status/plan/price/date fields, cursor pagination. No internal receipt references, notes, operators, or other buyer IDs.
- POST /api/cloud/play/start: {brand: "league"|"creator", takeOver: false}. Returns a random play lease, features, expiry. If another browser or tab has an active lease, returns 409; only explicit confirmation should set takeOver=true.
- POST /api/cloud/play/heartbeat: {lease}; every 15 sec; up to 75 sec lease lifetime, never beyond entitlement or session expiry.
- POST /api/cloud/play/stop: {lease}; releases the active session. POST /api/cloud/logout removes login.
- /room: WSS subprotocol sim-play.<lease>, same-origin session cookie. Duplicate connections, invalid leases, and trial/learning plans are refused. The server validates each message and periodically closes expired/replaced connections. Room namespaces are separated by brand. Tournament persistence/rankings remain out of scope. Current competitive room engine supports its existing room size; new formats need further QA.
- Legacy direct /api/cloud/admin/* bypass is disabled by default. Only explicit SIM_CLOUD_LEGACY_ADMIN_QA=1 plus loopback QA allows old synthetic direct-grant tests. Never enable it in a production environment.
- Authenticated `/cloud-operator.html` workbench: named human signs in with brand role, creates auto-numbered order (buyer account ID, plan, integer NTD price); separately confirms actual received amount and non-sensitive receipt reference; separately confirms entitlement activation. No automatic bank verification, online payment, invoice or refund. Manual confirmation is the human operator's responsibility, never the AI's. An active different plan requires a separately approved upgrade policy before payment/order creation. Unpaid cancellation and explicit revocation are audited; paid cancellation/refund is out of scope.
- Operator session is memory-only, 30 minutes, HttpOnly SameSite cookie, no browser storage for the login secret. Commerce records, receipt confirmations, authorization and audit events are stored atomically in the private account file. Order IDs are sequential per brand/Taipei date; request replays, receipt retries and activation retries don't double-create or extend. Operators view only their brand. Buyer sees exact own order IDs, never private receipt data. Existing older paid entitlements are preserved; old grants without actual receipt/price data are not presented as newly confirmed orders.
- Backup/restore, named operator rotation and phishing-resistant MFA, actual payment reconciliation, refund process and independent audit review are production gates.
- A fresh account has a one-time 15 minute trial per brand beginning when first used; trial expires by wall clock. Trial and learning cannot access the WSS room service. Existing paid offline licences are independent.

## QA

`node --test test/cloud-access.test.mjs test/cloud-room.test.mjs test/cloud-orders.test.mjs`

Synthetic RSA keys and temporary account data only. No real Google account or service is contacted by the integration test. Verify the UI actually stops play on lost heartbeat, explicit takeover, logout and expiry. Browser-side controls are not tamper-proof DRM; this candidate enforces server resources and online room authority, not an offline executable. Strict global concurrent control requires network access. Do not claim indefinitely offline account concurrency. Existing offline licence terms remain unchanged.
