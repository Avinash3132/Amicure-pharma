# Phase 7 Report — Sprint 6: Pharmacy Dashboard, Order Lifecycle & Notifications

**Author:** Pair Programming Session  
**Date:** 2026-10-10  
**Phase Status:** ✅ **COMPLETE**

---

## 1. Executive Summary

Sprint 6 (Phase 7) establishes the end-to-end fulfillment pipeline for Amicure Pharma, linking pharmacy staff operations with real-time customer tracking and asynchronous notification workflows.

Key achievements:
1. **Pharmacy Fulfillment Dashboard (V1-601):** Implemented `ConsoleOrdersPage.tsx` with 5 canonical lifecycle tabs (*New*, *Accepted*, *Packed*, *Out for delivery*, *Done*), 15-second background polling, elapsed age badges with aging alerts, and delivery slot badges (⚡ 2-Hour Express vs 📅 Scheduled).
2. **Order Lifecycle State Machine & Optimistic Concurrency (V1-602):** Implemented server-side endpoints for `accept`, `reject` (with mandatory 5+ character reason), `pack` (permanently committing inventory reservations), `dispatch` (with delivery agent details), and `deliver` (with COD collection confirmation). All mutations enforce optimistic locking via `version` to prevent concurrent staff conflicts (throwing 409 `ORDER_VERSION_CONFLICT`).
3. **Customer Order Tracking (V1-603):** Created `OrderStatusStepper.tsx` with visual stage indicators, 10-second active polling on `OrdersPage.tsx`, rejection reason banners, and strict cancellation locks once an order reaches `PACKED`.
4. **Multi-Channel Notifications (V1-604):** `NotificationService` dispatches through the bound `NotificationProvider` registry (the SMS/WhatsApp vendor is a seam that is doubled in tests) and records every attempt — payload, channel and outcome — in the append-only `NotificationLog`. There is no `DomainEventBus`: order code calls the notifier and `recordAudit` directly.
5. **Hold Expiry & Sweeper (V1-605):** `OrderService.expireHolds` (a conditional, idempotent state change) releases the reserved stock when a 15-minute online-payment hold lapses. It is driven at runtime by `orders/sweeper.ts` (a plain `setInterval`, `unref`'d and disabled under `NODE_ENV=test`) and can be run once by hand with `scripts/sweep-holds.ts`.

---

## 2. Delivered Tickets

| Ticket | Description | Files Modified / Created | Status |
|---|---|---|---|
| **V1-601** | Pharmacy orders dashboard UI (5 canonical tabs, 15s polling, age & slot badges, contextual action buttons) | `client/src/pages/ConsoleOrdersPage.tsx` | ✅ DONE |
| **V1-602** | Order detail actions API (`accept`, `reject`, `pack`, `dispatch`, `deliver`, optimistic locking `version`) | `server/src/modules/orders/routes.ts`, `server/src/modules/orders/service.ts`, `shared/src/schemas.ts`, `server/src/modules/audit/model.ts` | ✅ DONE |
| **V1-603** | Customer order tracking screen (`OrderStatusStepper`, 10s active polling, cancellation restriction once PACKED) | `client/src/components/OrderStatusStepper.tsx`, `client/src/pages/OrdersPage.tsx` | ✅ DONE |
| **V1-604** | Notifications dispatch via the `NotificationProvider` registry, `NotificationLog` multi-channel audit | `server/src/modules/notifications/service.ts`, `server/src/modules/notifications/model.ts`, `server/src/index.ts` | ✅ DONE |
| **V1-605** | Unpaid hold reservation expiry (15-min timeout) via runtime sweeper, stock release | `server/src/modules/orders/service.ts`, `server/src/modules/orders/sweeper.ts`, `server/src/index.ts`, `scripts/sweep-holds.ts` | ✅ DONE |

---

## 3. Inventory & Concurrency Invariants

1. **Reservation vs Permanent Commitment**:
   - On order creation: Stock is reserved (`InventoryService.reserveStock` increments `reservedQuantity`; `stockQuantity` is untouched).
   - On order packing (`applyConsoleTransition` → `PACKED`): `InventoryService.commitStock` runs an atomic `$inc: { stockQuantity: -qty, reservedQuantity: -qty }`, so the reservation becomes a sale (FR-INV-04).
   - On rejection / cancellation / expiry: `InventoryService.releaseStock` and `DeliveryService.releaseSlotLoad` decrement `reservedQuantity` / `currentLoad` and release booked capacity.
2. **Cancellation Immutability**:
   - Orders can be cancelled while in `PENDING_PRESCRIPTION`, `PENDING_PAYMENT`, `PLACED`, or `ACCEPTED`.
   - Once marked `PACKED`, cancellation is strictly rejected with `ORDER_NOT_CANCELLABLE` (400), protecting pharmacy dispensing labor.
3. **Optimistic Locking**:
   - Order mutations require matching document `version` and execute `$inc: { version: 1 }`. Conflicting staff actions fail with 409 conflict.

---

## 4. Verification & Quality Gates

| Check | Result | Details |
|---|---|---|
| **Unit & Integration Tests** | ✅ PASSED | **141/141 passed** across monorepo (including 8 new tests in `orders-lifecycle.test.ts`) |
| **TypeScript Typecheck** | ✅ PASSED | 0 errors across `client`, `server`, `shared`, and `scripts` |
| **ESLint Quality** | ✅ PASSED | 0 errors across monorepo |
| **Client Bundle Build** | ✅ PASSED | Vite production bundle built in 11.94s |
| **Server Dist Build** | ✅ PASSED | `tsc` compiled server dist cleanly |
| **Shared Dist Build** | ✅ PASSED | `tsc` compiled shared dist cleanly |

---

## 5. Next Phase Preview: Phase 8 (Sprint 7)
- **V1-701**: Razorpay integration (`/api/v1/payments/razorpay/order`, SDK client, signature verification).
- **V1-702**: Razorpay webhook handler with idempotency, signature validation (`X-Razorpay-Signature`), and order transition to `PLACED`.
- **V1-703**: Cash on Delivery (COD) workflow with OTP confirmation on high-value orders and collection reconciliation.
- **V1-704**: Nightly payment reconciliation sweeper (`ReconciliationWorker`) matching Amicure orders against Razorpay settlements.
