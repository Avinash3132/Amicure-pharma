# Phase 5: CART, ORDER CREATION & DELIVERY SLOTS

**Phase ID:** phase-05  
**Sprint:** Sprint 4 (V1-401 to V1-405)  
**Date:** 2026-10-08  
**Status:** ✅ **COMPLETE** — Ready to proceed to Phase 6

---

## 1. DONE: All Phase 5 Tickets

### ✅ V1-401: Cart Store & Validation API
- **Client Cart Store (`client/src/store/cart.store.ts`)**:
  - Persistent in `localStorage` under key `amicure_cart`.
  - Scoped to chosen fulfilling pharmacy (`pharmacy` object with name, distance, ETA).
  - Survives authentication token expiration and refresh cycles (FR-AUTH-04).
  - Synchronizes with server before checkout (`validateWithServer`).
- **Server Validation Endpoint (`POST /api/v1/cart/validate`)**:
  - Validates medicine IDs against active catalog.
  - Queries live store inventory for stock availability (`onHandQty - reservedQty`).
  - Evaluates pairwise Drug-Drug Interactions (DDI) via `DdiService`.
  - Flags prescription requirement (`hasRx`) and identifies stock conflicts (`requestedQty > availableQty`).
  - Calculates subtotal, delivery fee (standard ₹30, free over ₹500), and total.

### ✅ V1-402: Cart UI
- **Customer Cart Screen (`client/src/pages/CartPage.tsx`)**:
  - Accessible at `/cart`.
  - Header showcasing fulfilling pharmacy with distance and ETA.
  - Quantity steppers `[-] [qty] [+]` capped at available store inventory.
  - Prominent Drug-Drug Interaction alert card visible directly without tapping (FR-DDI-01/03) with severity tags and disclaimer.
  - Stock conflict banner alerting user to out-of-stock items with one-tap quantity reduction or removal.
  - Bill summary displaying subtotal, delivery fee, and total payable.
  - "Proceed to Checkout" button leading to `/checkout`.

### ✅ V1-403: Order Creation API & Lifecycle
- **Order Creation Endpoint (`POST /api/v1/orders`)**:
  - Idempotent execution using `Idempotency-Key` request header to guarantee double-submit safety.
  - Initial lifecycle status mapping:
    - Rx items present → `PENDING_PRESCRIPTION` (awaits script upload & pharmacist review).
    - Non-Rx items + Cash on Delivery → `PLACED`.
    - Non-Rx items + Online Payment → `PENDING_PAYMENT`.
  - Books delivery slot via `DeliveryService.bookSlot`.
  - Atomically reserves on-hand stock via `InventoryService.reserveStock`.
  - Rollback safety: if stock reservation fails, booked slot capacity is automatically released.
  - Emits audit log `order.create`.
- **Order Retrieval & Cancellation Endpoints**:
  - `GET /api/v1/orders`: Role-scoped query (customers see their own orders, pharmacy staff see store-specific orders, admins see all).
  - `GET /api/v1/orders/:id`: Detailed order breakdown with populated pharmacy and items.
  - `POST /api/v1/orders/:id/cancel`: Customer can cancel prior to packing/dispatch (`PENDING_PRESCRIPTION`, `PENDING_PAYMENT`, `PLACED`), atomically releasing inventory reservation and slot capacity. Emits audit log `order.cancel`.

### ✅ V1-404: Delivery Slots API & SlotPicker Component
- **Delivery Service & API (`GET /api/v1/delivery/slots`)**:
  - Evaluates 2-hour Express delivery option for today with earliest delivery window.
  - Generates 4 daily scheduled windows (`09:00 - 12:00`, `12:00 - 15:00`, `15:00 - 18:00`, `18:00 - 21:00`) across Today, Tomorrow, and Day After.
  - Queries `SlotCapacity` collection for capacity counters (`capacity` vs `booked`).
  - Disables slots that are in the past or at maximum capacity with descriptive feedback.
- **SlotPicker Component (`client/src/components/SlotPicker.tsx`)**:
  - Interactive tabbed date selector with radio option cards.
  - Real-time capacity checks and clear disabled reasons.

### ✅ V1-405: Checkout Screen & Customer Orders
- **Checkout Page (`client/src/pages/CheckoutPage.tsx`)**:
  - Accessible at `/checkout`.
  - Address form with 6-digit pin code validation for the Mumbai pilot zone (`211001`).
  - Embedded `SlotPicker` component.
  - Payment method selector (Cash on Delivery vs Razorpay Online).
  - Double-submit prevention with client-generated idempotency key and button disabling.
  - Stock conflict & slot full re-route modal gracefully redirecting user if inventory shifts during checkout.
- **Customer Orders Screen (`client/src/pages/OrdersPage.tsx`)**:
  - Accessible at `/orders`.
  - Real-time order list with status badges (`PLACED`, `PENDING_PRESCRIPTION`, `PACKED`, etc.).
  - Fulfilling pharmacy details, items breakdown, and cancellation trigger.

---

## 2. QUALITY GATES & VERIFICATION

| Check | Command | Result |
| :--- | :--- | :--- |
| **Typecheck** | `npm run typecheck` | ✅ **0 errors** (client, server, shared) |
| **Lint** | `npm run lint` | ✅ **0 errors** (monorepo clean) |
| **Delivery Tests** | `npx vitest run server/src/modules/delivery/delivery.test.ts` | ✅ **4/4 passed** |
| **Cart Tests** | `npx vitest run server/src/modules/cart/cart.test.ts` | ✅ **4/4 passed** |
| **Orders Tests** | `npx vitest run server/src/modules/orders/orders.test.ts` | ✅ **5/5 passed** |
| **Client Cart Tests** | `npx vitest run client/src/store/cart.store.test.ts` | ✅ **7/7 passed** |
| **Full Test Suite** | `npm run test` | ✅ **All test files passed** |
| **Production Build** | `npm run build` | ✅ **0 errors** (client bundle + server dist) |
| **Brand Compliance** | Brand audit check | ✅ Clean |

---

## 3. NEXT PHASE: Phase 6 (Sprint 5)

Phase 6 will deliver **Prescription Upload and Pharmacist Queue**:
- **V1-501**: Prescription upload API (type & size validation, private S3/MinIO bucket, queued record).
- **V1-502**: PrescriptionUploader UI (camera, gallery, PDF, ~1600px compression, progress).
- **V1-503**: Pharmacist queue UI (oldest first, age badge, 15s poll, active review lock).
- **V1-504**: Pharmacist review screen (zoomable image, item checklist, DDI flags, approve/reject).
