# Amicure Pharma

This repository owns the consumer app, the Express API and the shared contracts for all four portals. The API integrates the V4 admin and pharmacist work from `aa0804e` with the customer and rider baseline. Use one migrated MongoDB replica set and Redis for coordinated development. Separate training demos create disposable data and cannot exchange orders.

| Portal | UI source | Local browser | API prefix |
| --- | --- | --- | --- |
| Consumer | `client/` | http://localhost:5173 | `/api/v2/customer` |
| Pharmacist | [Pharmacist](https://github.com/ARSHIL20/Amicure-Pharma-Pharmacist) | http://localhost:5174 | `/api/v2/pharmacist` |
| Delivery | [Delivery](https://github.com/ARSHIL20/Amicure-Pharma-Delivery) | http://localhost:5175 | `/api/v2/rider` |
| Admin | [Admin](https://github.com/Avinash3132/Amicure-pharma-admin) | http://localhost:5176 | `/api/v2/admin` |

The copies in `apps/` support local integration checks. Use the dedicated portal repositories for independent UI changes. Until the partner repositories have the standalone fixes, use the local copies here. The public consumer router excludes admin pages.

## Build and verify

Use Node.js 22.13 or later and npm. From the repository root, run

```sh
npm ci
npm run build
npm run check:boundaries
npm run typecheck
npm test
npm --prefix apps/rider ci
npm --prefix apps/rider run build
```

The root build compiles shared contracts, the consumer, the API and both staff reference apps. It also checks that plain Node can load the compiled Express app in each portal mode. The rider PWA has its own lockfile. Tests use temporary MongoDB instances. Set MONGOMS_SYSTEM_BINARY to an available compatible mongod if downloads are restricted. Start Redis locally to exercise distributed rate limiting.

## Development

Copy `.env.example` to `.env` and configure only local values. Never commit credentials. Run `npm run build:shared` first. Use `npm run dev:server` with a persistent database or `npx tsx scripts/dev-memory-mongo.ts` for a disposable catalog. Run `npm run dev:client` in another terminal with VITE_DEV_AUTH_MOCK=off to use the API. The rider UI runs with `npm --prefix apps/rider run dev`. The rider preview mock is opt-in through VITE_DEV_AUTH_MOCK=on.

For isolated synthetic walkthroughs, run `npm run demo:pharmacist:v4` or `npm run demo:admin:v4`. For a shared database configure the examples in `deploy/admin` and `deploy/pharmacist` and run the separate `dev:admin-api` and `dev:pharmacist-api` scripts. Keep each browser's original Host header when proxying the API and Socket.IO.

## Operational limits

Production requires an explicit PORTAL_HOST_MAP, separate PORTAL_MODE processes, independent keys, private admin access, and configured services. A local demo does not establish private network access. Do not expose the admin UI or API publicly. The general server startup guard still requires working provider registrations, including storage and notifications. Credentials alone cannot install those adapters. Use synthetic data until integrations and operational controls are verified.

- [Consumer V4](docs/v4/CONSUMER.md)
- [Pharmacist V4](docs/v4/PHARMACIST.md)
- [Delivery V4](docs/v4/RIDER.md)
- [Admin V4](docs/v4/ADMIN.md)
- [Admin runbook](docs/admin/RUNBOOK.md)
- [Shared backend contract](docs/v2/SHARED-BACKEND-CONTRACT.md)

## License

MIT
