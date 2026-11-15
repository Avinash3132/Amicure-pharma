# Amicure Pharma: Frontend Specification

Hard V1 (pilot-ready) | Draft v0.1 | 2 October 2026 | Companion to the Technical Architecture Document

[Scope](#scope)[Stack](#stack)[Design tokens](#tokens)[Routes](#routes)[Screens](#screens)[Components](#components)[State and data](#data)[UX rules](#rules)[Quality](#quality)[Open items](#open)

## 1. Scope

One React single-page app with four role workspaces: **Customer** (mobile-first), **Pharmacy** (tablet and desktop), **Pharmacist** (review console) and **Admin**. It covers every Hard V1 feature: OTP login, medicine search, nearby pharmacies, cart, prescription upload, checkout with Razorpay or COD, delivery slots, order tracking by polling, pharmacy dashboard, pharmacist review, and admin management.

**Not in V1:** chatbot, voice, video, SOS, reminders UI, health records, barcode scan, live map tracking, and multilingual UI. Items marked *(proposed)* are my recommendations, not taken from your PDFs.

## 2. Stack and conventions

| Concern | Choice |
| --- | --- |
| Core | React + Vite + TypeScript (strict mode) |
| Styling / UI | Tailwind CSS + shadcn/ui (Radix primitives), Lucide icons |
| Client state | Zustand: auth, cart, UI |
| Server state | TanStack Query: caching, polling, invalidation |
| Routing, forms *(proposed)* | React Router; React Hook Form + Zod, sharing schemas with the API |
| Tests | Vitest + Testing Library, MSW for API mocks, Playwright for E2E, axe for accessibility |

```
client/src/
  pages/        route components, one folder per workspace
  layouts/      CustomerLayout (bottom tabs), ConsoleLayout (sidebar)
  features/     auth cart catalog orders prescriptions pharmacy pharmacist admin
  components/   ui/ (shadcn)  shared/ (domain components)
  hooks/  services/ (API client)  store/  types/  lib/
```

## 3. Design tokens

### 3.1 Color (from your palettes)

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `background` | #F7F5E8 | #0E2418 | Page |
| `surface` | #FFFFFF *(proposed)* | #16341F | Cards, sheets, tables |
| `foreground` | #22332B | #EAF2EC | Body text |
| `primary` | #1B5E3B | #7FB98A | Buttons, links, active states |
| `primary-foreground` | #FFFFFF | #0E2418 | Text on primary |
| `secondary` | #4E9A51 | #4E7A58 *(alias of accent)* | Icons, fills, progress |
| `accent` | #A8C6A2 | #4E7A58 | Subtle fills, borders, selected rows |
| `muted-foreground` | #53665B *(proposed)* | #A7BDAE *(proposed)* | Secondary text |
| `border` | #D9D6BF *(proposed)* | #2B4C37 *(proposed)* | Dividers, inputs |

Two gaps in the palettes: the light palette has no surface color and the dark palette has no secondary. The values above fill them; confirm or replace.

### 3.2 Status colors *(proposed, not in your palettes)*

A pharmacy app needs clear warning and error colors. Suggested: danger `#B3261E` light / `#F2A097` dark; warning `#8A5A00` light / `#E8BE6A` dark; success reuses `primary`. Always pair color with an icon and text.

### 3.3 Contrast notes (approximate, verify before sign-off)

- Body text and `primary` on `background` pass AA for normal text in both themes (about 7:1 or better).
- Light `secondary` (#4E9A51) is roughly 3.2:1 on cream and 3.5:1 against white text. Use it for icons, large elements and fills, never for body text or small button labels. Buttons use `primary`.
- Dark `accent` (#4E7A58) is about 3.3:1 on the dark background: fine for borders and icons, not for text.

### 3.4 CSS variables

```
:root {
  --background:#F7F5E8; --surface:#FFFFFF; --foreground:#22332B;
  --primary:#1B5E3B; --primary-foreground:#FFFFFF;
  --secondary:#4E9A51; --accent:#A8C6A2;
  --muted-foreground:#53665B; --border:#D9D6BF;
  --radius:12px; --radius-card:16px;
}
.dark {
  --background:#0E2418; --surface:#16341F; --foreground:#EAF2EC;
  --primary:#7FB98A; --primary-foreground:#0E2418;
  --secondary:#4E7A58; --accent:#4E7A58;
  --muted-foreground:#A7BDAE; --border:#2B4C37;
}
```

Map these to the shadcn/Tailwind theme names (`background`, `card`, `primary`, and so on). Theme choice: light, dark or system, default system, stored in the UI store and applied as a `dark` class on `html`.

### 3.5 Type, spacing, shape *(proposed)*

- **Type:** IBM Plex Sans for UI, Bricolage Grotesque for headings, tabular numerals for prices and quantities. Scale 12, 14, 16, 18, 20, 24, 30 px. Inputs are at least 16px so iOS does not zoom.
- **Spacing:** 4px grid. **Radius:** 16px cards (echoing the rounded swatches in your palettes), 12px buttons and inputs.
- **Depth:** light mode uses borders and a faint shadow; dark mode uses borders only.

## 4. Workspaces and routes

| Workspace | Routes | Layout / device |
| --- | --- | --- |
| Public | `/login` | Centered form |
| Customer | `/`, `/medicines/:id`, `/cart`, `/checkout`, `/prescriptions/new`, `/orders`, `/orders/:id`, `/profile` | Bottom tab bar (Home, Orders, Cart, Profile); phone first |
| Pharmacy | `/pharmacy/orders`, `/pharmacy/orders/:id`, `/pharmacy/inventory` | Sidebar + tables; tablet and desktop |
| Pharmacist | `/pharmacist/queue`, `/pharmacist/review/:id` | Sidebar; desktop and tablet |
| Admin | `/admin/pharmacies`, `/admin/pharmacies/:id`, `/admin/medicines`, `/admin/orders` | Sidebar + tables; desktop |

Each workspace is a lazy-loaded chunk. A role guard sends signed-out users to `/login` (returning them afterwards) and blocks cross-role URLs.

## 5. Screen specifications

### 5.1 Customer

| Screen | Contents | States and rules |
| --- | --- | --- |
| Login | Phone field, 6-digit OTP input, resend timer | Inline errors for wrong or expired code; resend countdown; lockout message after repeated attempts. |
| Home / search | Search bar, results list of MedicineCards | Debounced text search; skeletons; empty state suggests a different spelling or the generic name. |
| Medicine detail | Name, composition, pack, MRP, Rx badge, nearby pharmacies with price and stock | Pharmacies sorted by distance; unverified or out-of-service pharmacies never appear. |
| Cart | Items, quantity steppers, chosen pharmacy, DDI alerts, delivery fee, totals | Stock re-checked on open; Rx items tagged and need a prescription; out-of-stock item offers a swap or removal. |
| Prescription upload | Camera or gallery or PDF, preview, retake, submit | Type and size checks; client-side image compression; clear "awaiting pharmacist review" confirmation. |
| Checkout | Address, SlotPicker (2-hour or scheduled), payment method (UPI/card via Razorpay, or COD), summary | Rx orders show "pay after approval"; double-submit disabled; stock conflict opens a re-route sheet. |
| Orders list / detail | OrderStatusStepper, items, pharmacy, slot, payment status, rejection reason if any | Polls while the order is active; cancel allowed until packed. |
| Profile | Name, addresses, sign out, theme | Address validation via map search. |

### 5.2 Pharmacy, pharmacist, admin

| Screen | Contents | States and rules |
| --- | --- | --- |
| Pharmacy orders | Tabs: New, Accepted, Packed, Out for delivery, Done; slot and age on each row | Polls; in-tab sound and title badge for new orders *(proposed)*; only valid next actions shown. |
| Pharmacy order detail | Items, prescription link, customer address, accept/reject, mark packed, out for delivery, delivered, COD collected | Reject requires a reason; delivered on a COD order requires the collected confirmation. |
| Pharmacy inventory | Searchable table, inline quantity and price edit, last-verified time | Shows on-hand and reserved; edits below the reserved quantity are blocked with an explanation. |
| Pharmacist queue | Waiting prescriptions, oldest first, age badge | Polls; shows who is reviewing to avoid double work. |
| Pharmacist review | Zoomable prescription image, requested items checklist, DDI flags, approve/reject | Reject requires a reason code and note; approval confirms the reviewed items. |
| Admin pharmacies | List, detail with verification data, approve/suspend | Verification fields required before approve; suspension confirmed. |
| Admin medicines / orders | Medicine CRUD with Rx and DDI-coverage flags; order list with exception filters | Bulk import validates before saving; exceptions: payment mismatch, stuck order, rejected prescription. |

## 6. Shared components

| Component | Behavior |
| --- | --- |
| MedicineCard, PharmacyCard | Price from, Rx badge, distance, ETA, verified mark, StockBadge. |
| RxBadge, StockBadge | Rx always visible. Stock shows In stock, Low, or Out; customers never see exact counts. |
| CartItemRow, DdiAlert | Quantity stepper with stock cap; severity-coded interaction alert that states when data is missing and a pharmacist will verify. |
| SlotPicker | 2-hour option with earliest window; scheduled windows by day; full windows disabled with a reason. |
| PrescriptionUploader | Capture, preview, compress (about 1600px longest side, *proposed*), progress, retry. |
| OrderStatusStepper | Placed, Accepted, Packed, Out for delivery, Delivered, with terminal states Rejected, Cancelled, Expired shown distinctly; live region announces changes. |
| PaymentStatusChip | Separate from order status: Pending, Paid, Failed, Refunded, COD due, COD collected. |
| DataTable, ReviewPanel, OtpInput | Sortable, filterable tables with keyboard support; image review with checklist; auto-advancing OTP boxes that accept paste. |
| EmptyState, ErrorState, Skeleton | Every list and detail view implements all three, with a clear next action. |

## 7. State and data layer

- **Auth store:** access token in memory only. The refresh token is an httpOnly cookie handled by the API. The API client queues requests, runs one refresh on 401, then retries.
- **Cart store:** items and chosen pharmacy persisted in local storage; revalidated against the server on load and before checkout.
- **UI store:** theme, open sheets, last-seen order counts.
- **Query keys:** a factory per feature (`['orders', id]`, `['pharmacy','orders',tab]`, and so on). Catalog data stays fresh for minutes; stock and orders are always revalidated.
- **Polling:** order detail every 10 seconds while the status is not terminal; pharmacy and pharmacist queues every 15 seconds *(proposed intervals)*. Pause in hidden tabs, back off on errors.
- **Mutations:** no optimistic updates for payment or order status. Quantity steppers may update optimistically.
- **Idempotency:** the client generates an `Idempotency-Key` per checkout attempt and reuses it on retry.
- **Errors:** API error codes map to plain messages. Stock conflict (409) opens the re-route sheet; validation errors attach to fields.

## 8. UX rules for a medicine app

1. Rx-required items carry the Rx badge in search, cart and checkout.
2. Rx orders cannot be paid or placed until a pharmacist approves; the UI always shows the next step in a banner.
3. Copy says a registered pharmacist reviews the prescription. Never imply automatic verification.
4. Re-check stock on cart open and at checkout; handle conflicts with a re-route offer, not a dead end.
5. DDI warnings are visible in the cart and never hidden behind a tap.
6. After the Razorpay window closes, show "Confirming payment" and poll the order. Trust only the server status, and survive a page refresh in that state.
7. Prices in rupees using `Intl.NumberFormat`; show MRP and selling price; times in IST.
8. Reject, cancel and suspend actions confirm and require a reason.
9. Session expiry keeps the cart and returns the person to where they were.
10. Button labels name the action ("Place order", "Approve prescription") and keep the same name in toasts.

## 9. Accessibility, responsiveness, performance, testing

- **Accessibility:** target WCAG 2.2 AA; visible focus ring in `primary`; touch targets at least 44px; labelled fields; status changes in `aria-live` regions; reduced-motion respected.
- **Responsive:** breakpoints 640, 768, 1024. Customer views are designed at 360px first. Consoles switch to sidebar and tables at 1024 and stay usable at 768.
- **Copy:** English only in V1, held in string constants so translation can be added later.
- **Performance *(proposed targets)*:** route-level code splitting, lazy images, customer entry bundle under about 200 KB gzipped, LCP under 2.5s on a mid-range phone over 4G.
- **Testing:** component tests with Testing Library and MSW; the golden-path Playwright test (search, cart, prescription, approval, checkout, fulfilment, delivered) on a phone and a desktop viewport, in both themes; axe checks in CI.

## 10. Open items

- Logo: supplied as `logo.png` in the project root; used in the login screen, customer header, console sidebar and favicon. The palette images still carry an older title and should be re-exported as Amicure Pharma.
- Confirm the proposed surface, status, muted and border colors, and the font pair.
- Sprint 0 wireframes for the customer flow and pharmacy console, which this spec should be checked against.
- Which devices pharmacies will use (tablet or desktop), and whether the pharmacist reviews inside the partner pharmacy or centrally.
- Whether the customer's order screen should show a map in V1 or only the status stepper (this spec assumes the stepper).