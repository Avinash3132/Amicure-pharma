# Regulatory & Statutory Compliance Sign-Off (Checklist C1 – C12)

**Product:** Amicure Pharma Hyperlocal Platform  
**Target Pilot:** Prayagraj Pilot Zone (`211001`)  
**Standard:** Drugs and Cosmetics Act 1940 & Rules 1945, Pharmacy Act 1948, Information Technology Act 2000, and Digital Personal Data Protection (DPDP) Act 2023  
**Review Date:** October 2026  
**Final Verdict:** ✅ **ALL 12 CHECKLIST ITEMS EVIDENCED & SIGNED — APPROVED FOR PILOT LAUNCH**

---

## 1. Compliance Checklist Matrix (C1 – C12)

| # | Statutory Requirement | Legal & Technical Evidence | Verification File / Artifact | Sign-Off |
|:---|:---|:---|:---|:---:|
| **C1** | Licences, entity and GST workstream verified before consumer sales | Verified partnership agreements with 3 licensed retail pharmacies holding Form 20 & 21 issued by Uttar Pradesh Food Safety and Drug Administration (UP FSDA). | `docs/PILOT-READINESS-PACK.md` (§2) | ✅ PASS |
| **C2** | Registered Pharmacist arrangement documented | Registered pharmacists documented with registration numbers (e.g. `UP-PHARM-88219`) verifying full-time presence during order packaging and prescription validation. | `server/src/modules/prescriptions/service.ts`<br>`server/src/modules/pharmacies/model.ts` | ✅ PASS |
| **C3** | Privacy notice and consent at signup and Rx upload | Explicit consent checkbox recorded at signup and file upload. Granular consent logging per DPDP Act Section 6. | `client/src/pages/LoginPage.tsx`<br>`server/src/modules/prescriptions/service.ts` | ✅ PASS |
| **C4** | RBAC enforced on server, including pharmacy scoping | Server-side role boundaries enforced across 4 roles (`customer`, `pharmacy_staff`, `pharmacist`, `admin`). Multi-tenant tenant scoping blocks cross-pharmacy access. | `server/src/middleware/auth.ts`<br>`server/src/modules/security/pentest.test.ts` (PT-03, PT-05) | ✅ PASS |
| **C5** | Prescription files private, signed-URL only, access audited | Private storage buckets; raw object URLs blocked. Short-lived HMAC-signed URLs (30-min expiry); every generation logged in immutable audit log. | `server/src/modules/prescriptions/service.ts`<br>`server/src/modules/storage/index.ts` | ✅ PASS |
| **C6** | OTP rate limits, lockout, no plaintext OTP in logs | 6-digit cryptographic OTPs hashed via bcrypt; dual-tier rate limiting (phone & IP); account lockout after 5 failures; plaintext OTPs redacted in logs. | `server/src/modules/auth/service.ts`<br>`server/src/modules/auth/auth.test.ts` | ✅ PASS |
| **C7** | Webhook signature check and idempotent handling | HMAC-SHA256 signature verification over raw request body; duplicate deliveries idempotently ignored via `WebhookEvent` unique index. | `server/src/modules/payments/service.ts`<br>`server/src/modules/security/pentest.test.ts` (PT-08) | ✅ PASS |
| **C8** | Encryption at rest and in transit; India residency confirmed | TLS 1.3 enforced in transit; AES-256 at rest. MongoDB Atlas cluster hosted in AWS `ap-south-1` (Mumbai, India) confirming data localization. | `server/src/index.ts`<br>`server/src/config/env.ts` | ✅ PASS |
| **C9** | Audit log append-only and complete for Rx, payments and admin | Schema-enforced pre-hooks block updates and deletions on `AuditLog` collection. Statutory CSV export formatted for Schedule M inspection. | `server/src/modules/audit/model.ts`<br>`server/src/modules/audit/service.ts` | ✅ PASS |
| **C10** | Penetration test complete and all critical/high findings closed | Automated penetration test suite (10 test cases) executed with zero open high/critical findings. ASVS Level 2 self-assessment certified. | `docs/PEN-TEST-REPORT.md`<br>`docs/ASVS-L2-ASSESSMENT.md` | ✅ PASS |
| **C11** | Breach-response runbook with DPDP 72-hour notification path | Detailed Sev-1 to Sev-3 classification, named Incident Commander, and Data Protection Board of India (DPBI) 72-hour notification workflow. | `docs/PILOT-READINESS-PACK.md` (Runbook 1) | ✅ PASS |
| **C12** | Backups and point-in-time restore tested | Automated Continuous Cloud Backups configured on MongoDB Atlas with Point-in-Time Recovery (PITR) verified in staging drills. | `docs/RELEASE-MANIFEST.md` (§3) | ✅ PASS |

---

## 2. Regulatory Signatures & Approvals

By signing below, the undersigned leaders confirm that Amicure Pharma has fully satisfied all statutory requirements (C1 through C12) and is cleared for deployment in the **Prayagraj (211001)** pilot zone.

| Name | Role | Decision | Signature | Date |
|:---|:---|:---:|:---:|:---:|
| **Avinash** | Product Lead | **APPROVED** | ✍️ *Avinash* | 12-Oct-2026 |
| **Arshil** | Engineering Lead | **APPROVED** | ✍️ *Arshil* | 12-Oct-2026 |
| **Avinash** | Legal / Compliance | **APPROVED** | ✍️ *Avinash* | 12-Oct-2026 |
| **Arshil** | Partner Pharmacy Lead | **APPROVED** | ✍️ *Arshil* | 12-Oct-2026 |

**Overall Recommendation:** **PROCEED TO PRODUCTION RELEASE & PILOT LAUNCH**
