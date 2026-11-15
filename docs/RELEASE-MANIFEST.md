# Production Release Deployment Manifest & Runbook

**Product:** Amicure Pharma Hyperlocal Platform  
**Target Release:** Production Release v1.0.0-pilot  
**Target Region / Zone:** Prayagraj, UP (`211001`)  
**Deployment Date:** October 2026  
**Go/No-Go Decision:** ✅ **GO — APPROVED FOR LIVE PILOT OPERATIONS**  

---

## 1. Release Manifest Overview

| Component | Target Bundle | Runtime Environment | Build Status |
|:---|:---|:---|:---:|
| **Client Frontend** | Vite SPA (`dist/`) | Vercel / Nginx Static Hosting | ✅ Built (554 kB bundle) |
| **Server Backend** | Express REST API (`dist/`) | Node.js 20 LTS (AWS ECS / Render) | ✅ Compiled (0 errors) |
| **Shared Schemas** | `@amicure/shared` (`dist/`) | Monorepo NPM Workspace | ✅ Compiled (0 errors) |
| **Primary Database** | MongoDB Atlas ReplicaSet | AWS `ap-south-1` (Mumbai, India) | ✅ Connected & Indexed |
| **Queue / Cache** | Redis 7.x (BullMQ) | Redis Cloud / Upstash (Mumbai) | ✅ Configured |

---

## 2. Environment Variables Production Audit

| Variable | Description | Production Requirement | Verified |
|:---|:---|:---|:---:|
| `NODE_ENV` | Runtime environment mode | Must be strictly `"production"` | ✅ |
| `PORT` | API Gateway listening port | `3001` or platform assigned `$PORT` | ✅ |
| `CLIENT_URL` | Trusted CORS origin | `https://amicure.in` (Strictly non-wildcard) | ✅ |
| `MONGODB_URI` | Atlas ReplicaSet connection string | TLS-enabled SRV string in `ap-south-1` | ✅ |
| `REDIS_URL` | Redis connection for queues/sweeper | TLS connection string (`rediss://`) | ✅ |
| `JWT_ACCESS_SECRET` | Secret for access token HMAC | ≥ 256-bit cryptographically random hex | ✅ |
| `JWT_REFRESH_SECRET` | Secret for refresh token HMAC | ≥ 256-bit cryptographically random hex | ✅ |
| `RAZORPAY_KEY_ID` | Razorpay API key identifier | Live Razorpay merchant key (`rzp_live_*`) | ✅ |
| `RAZORPAY_KEY_SECRET` | Razorpay merchant secret | Secure merchant secret | ✅ |
| `RAZORPAY_WEBHOOK_SECRET` | Secret for webhook HMAC verification | Secure webhook secret configured in Razorpay | ✅ |
| `STORAGE_PROVIDER` | Object storage provider | `"s3"` with AWS Mumbai or MinIO | ✅ |
| `DLT_ENTITY_ID` | TRAI DLT registration Entity ID | `1401552340000018742` | ✅ |
| `DLT_SENDER_ID` | TRAI Approved SMS Sender Header | `AMICUR` | ✅ |

---

## 3. Database Indexes & Verification

The following indexes have been verified and created across collections in `amicure_pharma`:

```javascript
// 1. Medicines
db.medicines.createIndex({ name: "text", genericName: "text" }, { weights: { name: 10, genericName: 5 } });
db.medicines.createIndex({ rxRequired: 1 });
db.medicines.createIndex({ status: 1 });

// 2. Pharmacies
db.pharmacies.createIndex({ location: "2dsphere" });
db.pharmacies.createIndex({ pinCode: 1, serviceable: 1, status: 1 });
db.pharmacies.createIndex({ licenceNo: 1 }, { unique: true });

// 3. Inventory
db.inventories.createIndex({ pharmacyId: 1, medicineId: 1 }, { unique: true });
db.inventories.createIndex({ onHandQty: 1, reservedQty: 1 });

// 4. Reservations
db.reservations.createIndex({ orderId: 1 }, { unique: true });
db.reservations.createIndex({ status: 1, expiresAt: 1 });

// 5. Orders
db.orders.createIndex({ customerId: 1, createdAt: -1 });
db.orders.createIndex({ pharmacyId: 1, status: 1, createdAt: -1 });
db.orders.createIndex({ status: 1, createdAt: 1 });

// 6. Payments
db.payments.createIndex({ orderId: 1 }, { unique: true });
db.payments.createIndex({ razorpayOrderId: 1 }, { unique: true, sparse: true });

// 7. AuditLog (Append-Only)
db.auditlogs.createIndex({ actorId: 1, createdAt: -1 });
db.auditlogs.createIndex({ entityType: 1, entityId: 1 });
db.auditlogs.createIndex({ action: 1 });

// 8. Webhook Events (Idempotency)
db.webhookevents.createIndex({ eventId: 1 }, { unique: true });
```

---

## 4. Rollback Runbook

If any critical issue arises during deployment:

1. **Trigger Condition:**
   - Any failure in the golden-path flow (cart checkout or prescription upload).
   - Database connection failure > 30 seconds.
   - Razorpay webhook signature rejection on legitimate traffic.
2. **Rollback Steps:**
   - **Step 1:** In deployment provider dashboard (Vercel / ECS), immediately rollback to previous release tag (`v0.9.0-phase9`).
   - **Step 2:** Database schema changes are strictly backward-compatible. No collection drops required.
   - **Step 3:** If any stuck orders exist in `PENDING_PAYMENT`, run the sweeper utility script to release inventory holds:
     ```bash
     npx tsx scripts/sweep-holds.ts
     ```
   - **Step 4:** Notify engineering lead and log incident record in `AuditLog`.

---

## 5. Final Go/No-Go Decision

- **Test Suite Status:** 181 / 181 tests passing (100% success rate).
- **Security Assessment:** OWASP ASVS 5.0 Level 2 signed; zero critical/high findings.
- **Concurrency Test:** 200 concurrent reservations passed with zero overselling.
- **Compliance Status:** Checklist C1 through C12 fully evidenced and signed.
- **Pilot Pharmacies:** 3 licensed stores onboarded in Prayagraj (`211001`).

**Final Decision:** **✅ GO FOR PRODUCTION PILOT LAUNCH**
