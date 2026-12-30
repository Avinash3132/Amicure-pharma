# Amicure Pharma — private administration

See [V3 healthcare operations](V3.md) for the runnable clinical operations demo, permission setup and release status.
A separate React app in `apps/admin`, backed by additive `/api/v2/admin` routes in the existing Express backend. It uses the **same MongoDB database** as the consumer portal. There is no second commerce, payment, clinical or delivery engine.

Built from `04_Admin_Private_Prompt.pdf` (eight phases) against the consumer implementation at commit `3181fe4`. The latest request authorizes this implementation across the phases. The original prompt's production approvals are still release gates.

## What is available

- Invitation-only administrators and super administrators; password plus authenticator TOTP, one-use recovery codes, refresh rotation, revocation, 15-minute idle / eight-hour absolute sessions.
- A private dashboard using real shared order, payment and pharmacy records, with a 14-day IST chart.
- Pharmacy licence-review confirmation, approval and suspension. Suspension also disables associated legacy pharmacy staff.
- Shared medicine CRUD and bounded CSV preview/import, provenance notes, paise validation and licensed-DDI gating.
- Order inspection, minimized timeline/payment DTOs, stale-order and refund-due filters, and audited escalation/refund/cancellation **review requests**.
- Shared payment ledger and read-only provider comparison. No funds move from the comparison button.
- Audit browsing/CSV export, session revocation, invitations, account suspension and recovery requiring two other active super admins.
- Super-admin zone flags with server-side release blockers; a readiness page exposes missing integrations.
- Responsive light/dark UI, native modal focus handling, empty/loading/error states, independent build and CI.

## Deliberate limits

This is an implementation candidate, **not a certified production release**. A private name, login page or `robots.txt` does not make deployment private. Enforce a VPN/private network or authenticated access proxy on the frontend AND API, and verify that publicly from outside the network.

The owning services for rider onboarding/dispatch, COD cash settlement, emergency sourcing and shortage aggregation are absent from this repository. They remain unavailable. Refund/cancellation requests are persisted but do **not** execute financial or order transitions. No clinical approval or delivery OTP override is supplied. Individual store-staff administration and complete rider credential governance remain dependent work; the existing staff account migration is not silently redesigned.

External sign-in email alerts, production observability/retention approval, an independent security assessment, verified provider credentials and rollout approval remain outstanding. The application exposes no admin Socket.IO namespace; it polls REST every 60 seconds, and background polling does not extend idle sessions. No mock data, production credentials or public registration are bundled in the app.

## Run locally

Use Node 22 or newer, npm, and a local or authorized shared **MongoDB replica set**. Transactions are required; a standalone MongoDB instance cannot perform admin mutations. Do not point local testing at a live database.

```bash
npm ci
npm run build:shared
cp deploy/admin/env.example .env.admin
```

Edit `.env.admin`: set the shared `MONGODB_URI`, generate independent `ADMIN_ENCRYPTION_KEY` (64 hex characters) and `V2_JWT_KEY_ADMIN`, and configure the origin. Keep this ignored file private. A simple local replica set can be started with `mongod --replSet rs0 --bind_ip 127.0.0.1 --port 27017 --dbpath <local-data-directory>` and initialized through `mongosh` using `rs.initiate()`.

In two terminals:

```bash
npm run dev:admin-api   # private API on 127.0.0.1:4001; same backend source
npm run dev:admin       # frontend at http://localhost:5176
```

Bootstrap the first super administrator once, from an authorized operator's terminal:

```bash
npm run admin:bootstrap -- operator@example.com "Operator Name"
```

Open the one-time enrollment link printed by that command through the private origin. Manually add the displayed setup key to an authenticator, choose a password of at least 15 characters, verify its TOTP and save the eight recovery codes. Then sign in with the **next** authenticator code; the enrollment code has already been consumed. No default login is created. Later administrators must be invited from Access & security. Provision enough independently controlled super-admin accounts for two-person recovery; there is no hidden recovery bypass.

Cookies always use `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` and the `__Host-` prefix. Use `localhost` for development; for browsers that require local HTTPS, supply trusted `ADMIN_DEV_TLS_CERT` and `ADMIN_DEV_TLS_KEY` to Vite and change `ADMIN_ORIGIN` to `https://localhost:5176`.

## Production layout

1. Keep the consumer process in `PORTAL_MODE=customer`; it cannot mount admin routes. The consumer build contains no admin route imports or nav links.
2. Run the same backend source in a separate private process using `PORTAL_MODE=admin`, `NODE_ENV=production`, port 4001, and **the same database**. Domain workers remain owned by the public/domain process, not duplicated here.
3. Set a distinct signing key/kid, encryption key, explicit `PORTAL_HOST_MAP`, HTTPS `ADMIN_ORIGIN`, trusted immediate-peer `ADMIN_ALLOWED_CIDRS`, and `ADMIN_PRIVATE_INGRESS=confirmed` only after configuring the actual network gate.
4. Build with `npm run build`. Serve `apps/admin/dist` behind the private proxy. `deploy/admin/nginx.conf.example` is a template, not a verified deployment. Replace its VPN interface, CIDRs, hostname, certificates and paths.
5. Bind the API to loopback when proxying on the same machine. The API checks the **socket peer**, not `X-Forwarded-For`; a trusted reverse proxy must itself reject untrusted clients. Do not permit arbitrary public clients through a loopback proxy.
6. Do not route any public hostname to this app/API. Do not use Vite's dev or preview server as a production private-access gate.
7. Verify rejection from a public network, cross-portal JWT rejection, session expiry, proxy TLS and logs before release. The source repository remains public; security must not depend on hiding source code.

For a compiled API process, export the admin environment before running `node server/dist/index.js`. `npm run dev:admin-api` is a local convenience launcher, not a process supervisor.

## Tests and packaging

```bash
npm run lint
npm run typecheck
npm run build
npm run check:boundaries
MONGOMS_VERSION=7.0.24 npm run test:admin
npm run test:client
npm run test:shared
npx playwright-core install chromium
npm run test:admin:browser
npm run zip:admin
```

Admin integration tests use an ephemeral replica set and actual HTTP handlers. Browser smoke tests use explicitly isolated network fixtures to test the UI; they are not evidence of provider execution. See `VERIFICATION.md` for results and limits. `.github/workflows/admin-ci.yml` runs the feature checks on this branch.

The ZIP includes this admin frontend, the required shared/backend source and private deployment instructions; it excludes the consumer frontend, credentials, uploads, installed modules and generated data. It continues to connect to the shared backend/database. It is not an independent replacement database.
