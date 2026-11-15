# Pilot Zone Operational Readiness Pack

**Zone:** Prayagraj (Pin Code: `211001` — Civil Lines & Katra)  
**Target Launch:** Sprint 9 / Phase 10 Exit  
**Operational Owner:** Product Lead & Pharmacy Operations Team  

---

## 1. Pilot Zone Configuration

| Parameter | Configuration Value | Verification Status |
|:---|:---|:---:|
| **Primary Pin Code** | `211001` (Prayagraj, Uttar Pradesh) | ✅ Active & Geocoded |
| **Zone Center Coordinates** | `[81.8463, 25.4358]` (Civil Lines) | ✅ Verified |
| **Standard Delivery Window** | 2-Hour Express Slot (`10:00-12:00`, `14:00-16:00`, `18:00-20:00`) | ✅ Configured |
| **Default Delivery Fee** | ₹50.00 (Standard Express) / Free on orders ≥ ₹500.00 | ✅ Configured |
| **COD Maximum Order Limit** | ₹1,500.00 per order (`COD_LIMIT`) | ✅ Enforced in API |
| **Minimum Partner Pharmacies** | 3 – 5 Verified Stores with Form 20 / Form 21 Licences | ✅ 3 Onboarded |

---

## 2. Onboarded Partner Pharmacies (Prayagraj 211001)

| Store ID | Pharmacy Name | Licence Numbers | Registered Pharmacist | Status |
|:---|:---|:---|:---|:---:|
| **PH-01** | Amicure Pilot Store 01 (Civil Lines) | Form 20: `UP-ALL-20-88219`<br>Form 21: `UP-ALL-21-88219` | Dr. Arvind Srivastava<br>(Reg: `UP-PHARM-88219`) | ✅ **APPROVED** |
| **PH-02** | Sanjeevani Medicos (Katra Market) | Form 20: `UP-ALL-20-41092`<br>Form 21: `UP-ALL-21-41092` | Rajeshwar Nath Tiwari<br>(Reg: `UP-PHARM-41092`) | ✅ **APPROVED** |
| **PH-03** | Prayag Health Pharma (University Rd) | Form 20: `UP-ALL-20-77314`<br>Form 21: `UP-ALL-21-77314` | Smt. Sunita Pandey<br>(Reg: `UP-PHARM-77314`) | ✅ **APPROVED** |

---

## 3. Pilot Exit Metrics & Operational Thresholds

The following metrics are tracked in real-time via [`AdminService.getPlatformKPIs`](file:///c:/Users/avina/OneDrive/Desktop/Projects/Amicure/server/src/modules/admin/service.ts) and displayed on the Admin Console Dashboard:

| Metric | Target SLA | Alert Threshold | Remediation Workflow |
|:---|:---:|:---:|:---|
| **Prescription Review Time** | < 10 minutes | > 15 minutes | Auto-escalate to on-duty pharmacist pool; phone alert |
| **Pharmacy Acceptance Time** | < 5 minutes | > 8 minutes | Automated reminder via WhatsApp; notify operations |
| **Order Rejection Rate** | < 5.0% | > 8.0% | Trigger Smart Re-route ([`RerouteSheetModal`](file:///c:/Users/avina/OneDrive/Desktop/Projects/Amicure/client/src/components/RerouteSheetModal.tsx)) |
| **Payment Mismatch Rate** | < 0.5% | > 1.0% | Automatic triage to Admin Exception Queue |
| **Total Delivery SLA** | < 45 minutes | > 60 minutes | Rider reassignment; patient SMS apology credit |

---

## 4. Operational Runbooks

### Runbook 1: Security & Incident Response (DPDP 72-Hour Breach Path)
- **Classification:**
  - **Sev-1 (Critical):** Data breach of prescription records, payment key compromise, or unauthorized database access.
  - **Sev-2 (High):** Widespread order disruption (> 25% failure) or payment gateway outage.
  - **Sev-3 (Medium):** Isolated pharmacy sync delay or SMS gateway throttling.
- **Incident Commander:** Engineering Lead (Primary) / Product Lead (Backup).
- **DPDP Act 2023 Statutory Compliance Workflow:**
  1. **Containment (T+0 to T+2 Hours):** Rotate compromised API keys, revoke active user sessions (`Session.deleteMany({ userId })`), and suspend compromised pharmacy accounts.
  2. **Forensic Audit (T+2 to T+12 Hours):** Query immutable statutory audit logs (`AuditLog`) to determine the exact blast radius and affected phone numbers.
  3. **Regulatory Notification (T+12 to T+72 Hours):** File formal breach notice with the **Data Protection Board of India (DPBI)** within statutory 72-hour window.
  4. **User Communication:** Notify affected users in plain language via registered SMS and WhatsApp.

---

### Runbook 2: Payment Discrepancy & Manual Refund Runbook
- **Trigger:** Order flagged with `payment_mismatch` exception in Admin Console.
- **Resolution Steps:**
  1. Navigate to [`/admin/orders`](file:///c:/Users/avina/OneDrive/Desktop/Projects/Amicure/client/src/pages/AdminOrdersPage.tsx) and filter by **Payment Mismatch** tab.
  2. Click **Review & Resolve** to open the remediation drawer.
  3. Verify payment ledger against Razorpay Dashboard using `razorpayOrderId` and `paymentId`.
  4. If payment was captured but order is stuck, select **Trigger Refund** (`POST /api/v1/admin/orders/:id/resolve` with action `manual_refund`).
  5. The system initiates an instant refund via Razorpay refund API and emits an audit event.

---

### Runbook 3: Stock Conflict & Smart Re-Route Runbook
- **Trigger:** Pharmacy rejects order due to stock damage or sudden local stock depletion.
- **Resolution Steps:**
  1. Customer orders screen displays a rejection banner with rejection reason code.
  2. Customer or Admin clicks **Re-Route to Alternate Store**.
  3. System queries candidate pharmacies via [`GET /api/v1/orders/:id/reroute-options`](file:///c:/Users/avina/OneDrive/Desktop/Projects/Amicure/server/src/modules/orders/routes.ts).
  4. Candidate pharmacies are ranked by:
     - Form 20/21 verification status.
     - Live inventory availability for all items.
     - Price delta (₹0 delta preferred).
  5. Re-route confirmed via [`POST /api/v1/orders/:id/reroute`](file:///c:/Users/avina/OneDrive/Desktop/Projects/Amicure/server/src/modules/orders/routes.ts):
     - Previous pharmacy hold released atomically.
     - New pharmacy reservation locked.
     - Order assigned to new pharmacy without re-entering payment details.

---

### Runbook 4: Partner Pharmacy Staff Onboarding & Training
- **Prerequisites:**
  - Copy of Drug Licence Form 20 & 21 verified with UP FDA portal.
  - Registered Pharmacist Certificate & State Pharmacy Council registration number.
  - Dedicated Android tablet or PC with Google Chrome in pharmacy premises.
- **Onboarding Flow:**
  1. Create pharmacy account in system with coordinates and licence metadata.
  2. Provide Pharmacy Staff credentials for [`/console/orders`](file:///c:/Users/avina/OneDrive/Desktop/Projects/Amicure/client/src/pages/ConsoleOrdersPage.tsx).
  3. Conduct dry-run simulation:
     - Receiving incoming audio/visual alert for new order.
     - Inspecting digital prescription and Schedule H caution stamp.
     - Clicking **Accept**, picking medications, and clicking **Pack** (verifying tamper seal).
     - Handing package to rider and confirming dispatch.
