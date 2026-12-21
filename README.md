# Amicure Pharma

Hyperlocal pharmacy ordering platform for India - Hard V1 (pilot-ready)

## Overview

Amicure Pharma enables customers to order medicines from nearby verified pharmacies with prescription review, Razorpay/COD payments, and 2-hour or scheduled delivery slots.

**Tech Stack:**
- **Frontend**: React + Vite + TypeScript, Tailwind CSS, shadcn/ui, Zustand, TanStack Query
- **Backend**: Node.js + Express + TypeScript (modular monolith), MongoDB Atlas, Redis + BullMQ
- **Dev**: Docker, GitHub Actions, ESLint, Prettier, Vitest, Playwright

## Prerequisites

- Node.js >=20.0.0
- npm >=9.0.0
- Docker and Docker Compose (for local development)
- Git

## Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/Avinash3132/Amicure-pharma.git
   cd amicure-pharma
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Start development services**
   ```bash
   # Start MongoDB, Redis, and MinIO
   docker-compose up -d

   # Start the application
   npm run dev
   ```

4. **Environment variables**
   Copy `.env.example` to `.env` and configure:
   ```bash
   cp .env.example .env
   # Edit .env with your configuration
   ```

## Development

- `npm run dev` - Start both client and server in development mode
- `npm run dev:client` - Start only the frontend (Vite dev server)
- `npm run dev:server` - Start only the backend (TSX watch)
- `npm run seed` - Seed 50 demo medicines and DDI interaction rules
- `npm run test:mongo` - Verify MongoDB connection and operations
- `npm run lint` - Run ESLint across all workspaces
- `npm run typecheck` - Run TypeScript type checking
- `npm run test` - Run Vitest tests
- `npm run build` - Build all packages for production
- `npm run check-brand` - Verify no retired brand names appear

For details on the Phase-1 Mock OTP authentication flow and 50-medicine DDI demo dataset, see [docs/phase1-auth-ddi.md](docs/phase1-auth-ddi.md).

## Testing

- Unit and integration tests: `npm run test`
- End-to-end tests: `npm run test:e2e` (Playwright)
- Accessibility checks: Part of CI pipeline

## Docker Development

All required services for local development:
```bash
# Start all services
docker-compose up -d

# Stop and remove
docker-compose down

# With volumes cleanup
docker-compose down -v
```

Services exposed:
- MongoDB: localhost:27017
- Redis: localhost:6379
- MinIO Console: localhost:9001 (access key: amicure, secret key: amicure123456)
- MinIO API: localhost:9000

## Production Deployment

See `docs/deployment/` for production deployment guides.

## License

MIT

---
*Built with Claude Code*

## Private admin portal (V2)

A separate app now lives in `apps/admin` and uses the existing shared backend/database.
Start with [the admin setup guide](docs/admin/README.md), [phase status](docs/admin/PHASE_REPORTS.md)
and [verification report](docs/admin/VERIFICATION.md). Private deployment infrastructure is required;
refund/dispatch/cash/emergency integrations retain explicit release gates.
