# Mediharbor / Amicure Pharma — Phase 1 Development Spikes: Auth & DDI

This document details the implementation and usage instructions for the two Phase 1 development spikes:
1. **Mock OTP Authentication & Session Security Flow**
2. **50-Medicine DDI Demo Dataset & Pairwise Interaction Check Service**

> [!WARNING]
> **DEMO DATA ONLY — NOT A CLINICAL REFERENCE**  
> The medicine catalog fixtures and drug-drug interaction (DDI) rules included in `data/` are strictly demonstration artifacts created for software architecture validation, test coverage, and UI integration. They must never be utilized as a clinically authoritative medical reference.

---

## 1. What Was Implemented

### Part A: Mock OTP Authentication Architecture
- **Provider Abstraction**: Decoupled `OtpProvider` interface (`sendOtp()`) in `server/src/modules/auth/providers/` with provider factory (`getOtpProvider()`).
- **Mock OTP Provider**: In-memory `MockOtpProvider` operating at ₹0 cost without requiring paid SMS gateways (Twilio, MSG91, Kaleyra) or TRAI DLT headers.
- **Request OTP Endpoint (`POST /api/v1/auth/request-otp`)**:
  - Validates Indian phone numbers with `requestOtpSchema`.
  - Rate limiting by phone (max 5 requests per 10 mins; 60s resend cooldown) and IP.
  - Generates cryptographically secure 6-digit OTPs (`crypto.randomInt`).
  - Stores only bcrypt salt/hash in `OtpChallenge` collection with 5-minute TTL.
  - Resend support: invalidates previous OTP upon resend.
  - Exposes `devOtp` in API response **strictly when `NODE_ENV=development`**. In `production`, `devOtp` is omitted.
- **Verify OTP Endpoint (`POST /api/v1/auth/verify-otp`)**:
  - Validates 6-digit OTP against bcrypt hash.
  - Tracks failed attempts; locks out verification after 5 consecutive failures for 15 minutes.
  - Finds or provisions `User` with role (`customer`, `pharmacy_staff`, `pharmacist`, `admin`).
  - Issues short-lived Access JWT (15 minutes).
  - Issues rotating Refresh Token (30 days) stored as SHA-256 hash in `Session` collection.
  - Sets refresh token in `httpOnly`, `Secure` (production), `SameSite=lax` cookie.
- **Session Security & Rotation (`POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`)**:
  - Automatic token rotation on every refresh request.
  - **Token Reuse Detection**: If an already-revoked refresh token is presented, the system flags the breach and revokes the **entire token family** (`userId`) immediately.
  - Logout revokes the session and clears cookies.
- **Frontend 401 Interception Client (`client/src/api/client.ts`)**:
  - Keeps Access Token in memory.
  - Queues in-flight requests on 401.
  - Executes single `/api/v1/auth/refresh` attempt.
  - Replays requests upon success; on failure, preserves local cart state (`cart` / `amicure_cart`) and redirects to `/login`.

### Part B: 50-Medicine DDI Demo Dataset & Interaction Service
- **50-Medicine Demo Catalog (`data/medicines.demo.json`)**:
  - Exactly 50 sample medicines adhering to the `Medicine` schema.
  - Distribution: **35 covered (`ddiCovered=true`)**, **15 uncovered (`ddiCovered=false`)**.
  - All records tagged with `isTestData: true`.
- **DDI Rules Dataset (`data/ddi-rules.demo.json`)**:
  - Pairwise relationships tagged with severity (`mild`, `moderate`, `severe`), source (`DEMO_DATA`), and testing notes.
  - Includes severe clinical interactions (e.g. Warfarin + Aspirin, Sildenafil + Nitroglycerin), moderate interactions, mild interactions, and safe combinations without interactions.
- **DDI Evaluation Service (`server/src/modules/ddi/service.ts`)**:
  - Method: `DdiService.checkInteractions(medicineIds: string[])`.
  - Performs pairwise combination checks across all supplied medicines.
  - Evaluates severities and identifies severe interactions.
  - Evaluates DDI coverage across the catalog.
  - Flags mandatory pharmacist verification when criteria are met.
- **DDI Routes (`server/src/modules/ddi/routes.ts`)**:
  - `POST /api/v1/ddi/check`: Evaluates interaction matrix for given medicine IDs.
  - `GET /api/v1/ddi/rules`: Retrieves cataloged demo rules.

---

## 2. Configuration & Running Mock OTP

In `.env`, configure:
```env
NODE_ENV=development
OTP_PROVIDER=mock
JWT_ACCESS_SECRET=amicure-dev-access-secret-min-32-chars
JWT_REFRESH_SECRET=amicure-dev-refresh-secret-min-32-chars
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=30d
```

### Requesting an OTP
```bash
curl -X POST http://localhost:3000/api/v1/auth/request-otp \
  -H "Content-Type: application/json" \
  -d '{"phone": "+919876543210"}'
```

**Development Response (`NODE_ENV=development`):**
```json
{
  "success": true,
  "message": "OTP generated and sent successfully.",
  "devOtp": "648291"
}
```
*(The OTP is also logged to development console output)*

**Production Response (`NODE_ENV=production`):**
```json
{
  "success": true,
  "message": "OTP generated and sent successfully."
}
```

### Verifying an OTP
```bash
curl -X POST http://localhost:3000/api/v1/auth/verify-otp \
  -H "Content-Type: application/json" \
  -d '{"phone": "+919876543210", "otp": "648291"}' \
  -c cookies.txt
```

**Response:**
```json
{
  "success": true,
  "accessToken": "eyJhbGciOi...",
  "user": {
    "id": "651f...",
    "phone": "+919876543210",
    "role": "customer"
  }
}
```
*(Sets `refreshToken` httpOnly cookie)*

### Refreshing Session
```bash
curl -X POST http://localhost:3000/api/v1/auth/refresh \
  -b cookies.txt \
  -c cookies.txt
```

### Logout
```bash
curl -X POST http://localhost:3000/api/v1/auth/logout \
  -b cookies.txt \
  -c cookies.txt
```

---

## 3. Account Lockout Mechanics

- Each OTP challenge allows up to **5 failed verification attempts**.
- Failed attempts increment the challenge's `attempts` counter.
- On the 5th failed attempt:
  - `lockedUntil` timestamp is set to `Date.now() + 15 minutes`.
  - The endpoint responds with `HTTP 429 Too Many Requests`:
    ```json
    { "error": "Too many failed attempts. Verification locked for 15 minutes." }
    ```
- Resend cooldown enforces a **60-second delay** between successive OTP generation requests for the same phone number.

---

## 4. Running the 50-Medicine Database Seed

Run the seed script:
```bash
npm run seed
```

**Output Summary:**
```
==========================================
Mediharbor Demo Seed
--------------------
Medicines inserted: 50
DDI rules inserted: 18
DDI-covered medicines: 35
DDI-uncovered medicines: 15
Status: SUCCESS
==========================================
```
- **Idempotency**: Running `npm run seed` repeatedly updates existing records in place without creating duplicates.
- **Connection Safety**: If MongoDB is unreachable, the script aborts immediately with an explanatory error and makes zero partial modifications.

---

## 5. DDI Behavior & Pharmacist Verification

### What `ddiCovered=false` Means
The V1 scope covers curated DDI rules for the top 2,000 standard formulations. Specialty compounds, rare herbs, and select OTC ayurvedic products are marked `ddiCovered=false`. 

The software **never silently passes** an uncovered item. If any medicine in an order or cart has `ddiCovered=false`, the system requires **Pharmacist Verification**.

### What Triggers Pharmacist Verification?
`DdiService.checkInteractions(medicineIds)` returns `requiresPharmacistVerification: true` when **ANY** of the following occur:
1. **Severe Interaction**: A pair with severity `severe` is detected (e.g. Warfarin + Aspirin, Sildenafil + Nitroglycerin). Pharmacist must clinically acknowledge and approve prior to dispatch.
2. **Uncovered Medicine (`ddiCovered=false`)**: Order contains an unindexed SKU requiring human pharmacological review.
3. **Unrecognized / Unknown Medicine**: Identifier cannot be matched against the medicine catalog.

### Checking Interactions via API
```bash
curl -X POST http://localhost:3000/api/v1/ddi/check \
  -H "Content-Type: application/json" \
  -d '{"medicineIds": ["med-007", "med-008"]}'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "totalMedicines": 2,
    "coveredMedicinesCount": 2,
    "uncoveredMedicinesCount": 0,
    "unknownMedicines": [],
    "uncoveredMedicines": [],
    "interactions": [
      {
        "medicineA": "med-007",
        "medicineB": "med-008",
        "medicineAName": "Warfarin 5mg Tablet",
        "medicineBName": "Aspirin 75mg Tablet",
        "severity": "severe",
        "note": "Severe bleeding risk. Concurrent anticoagulants and antiplatelet salicylates markedly escalate systemic and gastrointestinal hemorrhage danger.",
        "source": "DEMO_DATA"
      }
    ],
    "hasSevereInteraction": true,
    "requiresPharmacistVerification": true,
    "pharmacistVerificationReasons": [
      "One or more SEVERE drug interactions detected. Pharmacist clinical review and acknowledgement required prior to order acceptance."
    ],
    "disclaimer": "DEMO ONLY — NOT A CLINICAL REFERENCE. Pairwise interaction testing dataset for software validation only."
  }
}
```

---

## 6. How to Switch to a Production SMS Provider Later

1. Implement `OtpProvider` interface in `server/src/modules/auth/providers/`:
   ```typescript
   export class ProductionSmsProvider implements OtpProvider {
     readonly name = 'production'
     async sendOtp(phone: string, otp: string): Promise<SendOtpResult> {
       // Call SMS Gateway API (e.g., Kaleyra, MSG91, Twilio) with registered DLT template
     }
   }
   ```
2. Update the factory in `server/src/modules/auth/providers/index.ts` to return the new provider when `OTP_PROVIDER=production`.
3. Set environment variable: `OTP_PROVIDER=production`.
4. No changes are required in `AuthService`, route controllers, or frontend clients.

---

## 7. Running Automated Tests

Run the complete test suite (both Auth and DDI suites):
```bash
npm run test:server
```
or:
```bash
npx vitest run
```
Both test suites (28 tests total) run in isolated mode with zero dependencies on external third-party SMS providers.
