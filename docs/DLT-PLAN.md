# Amicure Pharma: DLT Registration Plan

**Status:** Template — awaiting provider selection and stakeholder action

---

## 1. Purpose

This document outlines the plan for registering SMS and WhatsApp templates on India's DLT (Distributed Ledger Technology) platform as required by TRAI (Telecom Regulatory Authority of India) regulations.

---

## 2. Background

- **DLT Registration** is mandatory for sending commercial SMS in India
- **Headers** (sender IDs) must be registered on the DLT platform
- **Templates** must be pre-approved before use
- WhatsApp Business API has its own template approval process through Meta

---

## 3. Required Actions (Human-owned)

| Step | Action | Owner | Status |
|------|--------|-------|--------|
| 3.1 | Choose SMS provider (MessageBird, Twilio, Gupshup, etc.) | Product/Eng | ❌ |
| 3.2 | Register entity on DLT platform | Legal/Compliance | ❌ |
| 3.3 | Register header: `AMICUREPH` (proposed) | Legal/Compliance | ❌ |
| 3.4 | Submit SMS templates for approval | Product | ❌ |
| 3.5 | Apply for WhatsApp Business API | Product/Eng | ❌ |
| 3.6 | Submit WhatsApp templates for approval | Product | ❌ |
| 3.7 | Test end-to-end delivery in staging | Eng | ❌ |

---

## 4. Proposed SMS Templates

### 4.1 Transactional Templates (OTP)

| Template ID | Content | Variables | Type |
|-------------|---------|-----------|------|
| `otp_login` | `Your Amicure Pharma OTP is {otp}. Valid for 10 minutes. Do not share with anyone.` | `otp` | Transactional |
| `otp_signup` | `Welcome to Amicure Pharma! Your verification code is {otp}. Valid for 10 minutes.` | `otp` | Transactional |

### 4.2 Order Templates

| Template ID | Content | Variables | Type |
|-------------|---------|-----------|------|
| `order_confirmed` | `Your Amicure Pharma order {order_id} confirmed. Expected delivery: {delivery_window}. Track: {link}` | `order_id`, `delivery_window`, `link` | Transactional |
| `order_packed` | `Order {order_id} packed and ready. Out for delivery soon.` | `order_id` | Transactional |
| `order_delivered` | `Order {order_id} delivered. Thank you for choosing Amicure Pharma!` | `order_id` | Transactional |
| `order_cancelled` | `Order {order_id} cancelled. Refund initiated if paid online.` | `order_id` | Transactional |

### 4.3 Prescription Templates

| Template ID | Content | Variables | Type |
|-------------|---------|-----------|------|
| `rx_approved` | `Prescription for order {order_id} approved. Payment link: {link}` | `order_id`, `link` | Transactional |
| `rx_rejected` | `Prescription for order {order_id} rejected. Reason: {reason}` | `order_id`, `reason` | Transactional |

### 4.4 COD Templates

| Template ID | Content | Variables | Type |
|-------------|---------|-----------|------|
| `cod_reminder` | `Order {order_id} is COD. Please keep ₹{amount} ready for delivery.` | `order_id`, `amount` | Transactional |
| `cod_collected` | `COD payment of ₹{amount} collected for order {order_id}.` | `order_id`, `amount` | Transactional |

---

## 5. WhatsApp Templates (Meta Approval)

| Name | Category | Content | Variables |
|------|----------|---------|-----------|
| `order_confirmation` | TRANSACTIONAL | `Order {{1}} confirmed. Delivery by {{2}}. Track: {{3}}` | order_id, delivery_window, tracking_link |
| `prescription_approved` | TRANSACTIONAL | `Prescription approved for order {{1}}. Proceed to payment: {{2}}` | order_id, payment_link |
| `delivery_otp` | TRANSACTIONAL | `Your delivery OTP is {{1}}. Share with delivery partner.` | otp |

---

## 6. Provider Comparison (Decision Needed)

| Provider | DLT Support | WhatsApp BSP | India Presence | Cost Estimate |
|----------|-------------|--------------|----------------|---------------|
| **MessageBird** | ✅ | ✅ | Strong | $0.006/SMS |
| **Gupshup** | ✅ | ✅ | Very Strong | $0.005/SMS |
| **Twilio** | ✅ | ✅ | Good | $0.007/SMS |
| **Karix** | ✅ | ❌ | Strong | $0.004/SMS |

**Recommendation:** Gupshup or MessageBird for best India coverage and WhatsApp BSP support.

---

## 7. DLT Registration Checklist

- [ ] Company PAN card
- [ ] Company GST certificate
- [ ] Company address proof
- [ ] Authorized signatory KYC (Aadhaar + PAN)
- [ ] Header request (AMICUREPH)
- [ ] Template content documents
- [ ] Consent proof (opt-in records)

---

## 8. Timeline

| Week | Activity |
|------|----------|
| Week 1 | Choose provider, gather documents |
| Week 2-3 | DLT entity + header registration |
| Week 3-4 | Template submission & approval |
| Week 4-5 | WhatsApp Business API application |
| Week 5-6 | WhatsApp template approval |
| Week 6 | End-to-end testing in staging |

---

## 9. Integration Notes

- SMS provider adapter in `server/src/modules/notifications/providers/sms.ts`
- WhatsApp provider adapter in `server/src/modules/notifications/providers/whatsapp.ts`
- Templates stored in `server/src/modules/notifications/templates/`
- All sends logged to `NotificationLog` collection
- Retries with exponential backoff (max 3 attempts)

---

**Next Step:** Choose SMS/WhatsApp provider and begin DLT registration. This is required before Phase 2 (authentication) can complete integration testing.

---

*Template created 2026-10-06 — Update with actual provider choice and template IDs when available.*

Co‑Authored‑By: Claude Code <noreply@anthropic.com>