# Amicure Pharma: Provider & Infrastructure Guidance

**Status:** Guidance document — for stakeholder decisions

---

## 1. DDI (Drug-Drug Interaction) Data Source

### Why I Can't "Do It Myself"

**DDI data is licensed clinical data**, not something I can fabricate or scrape. The PRD explicitly states:
> "Interaction rules, medicine records and dosage-related content come only from a source I provide; any fixture you create is clearly fake, flagged `isTestData`, and the production seed loader refuses it."

### Options for DDI Data (Choose One)

| Source | Description | Cost | Coverage | Notes |
|--------|-------------|------|----------|-------|
| **NIC e-Prescribing DDI Master** | Government of India's National Informatics Centre dataset | Govt/unknown | 2,000+ SKUs | Official Indian source; may require MoU |
| **CDSCO Drug Database** | Central Drugs Standard Control Organisation | Govt | Licensed drugs only | Not DDI-specific; would need enrichment |
| **Medex / PharmaGuide India** | Commercial Indian drug database | ₹5-15L/year | 10,000+ brands | Comprehensive but paid |
| **DrugBank / First Databank** | International clinical databases | $$$ | Global | US-focused; may miss Indian brands |
| **OpenFDA / DailyMed** | Free US FDA data | Free | US drugs | Incomplete for Indian market |

### Recommendation

**For V1 pilot:** Use a **small curated test fixture** (the `isTestData: true` medicines I seeded) with **20-30 known interactions** to prove the DDI logic works. Then replace with licensed data before pilot launch.

**Action required:** You need to decide which licensed DDI source to procure for production.

---

## 2. Storage: Firebase vs. S3/MinIO

### Why Not Firebase?

| Aspect | Firebase Storage | S3/MinIO (Chosen) |
|--------|------------------|-------------------|
| **Private files** | Requires Firebase Auth + Security Rules | Native signed URLs, IAM policies |
| **Prescription privacy** | Complex rules for health data | Private bucket, short-lived signed URLs |
| **Audit logging** | Limited | Full S3 access logs + custom audit |
| **Cost at scale** | $0.026/GB + $0.12/GB egress | $0.023/GB + $0.09/GB egress |
| **India data residency** | Limited regions | Mumbai region available |
| **Vendor lock-in** | High (Google) | Low (S3-compatible standard) |

### Architecture Decision (AD7)

The Technical Architecture Document specifies:
> **AD7: Prescription files live in a private bucket and are served by short-lived signed URLs (proposed: S3, Mumbai region).**

### Implementation Pattern (Storage Adapter)

```
server/src/modules/storage/
├── interface.ts        # StorageAdapter interface
├── s3-adapter.ts       # AWS S3 / MinIO implementation
├── gcs-adapter.ts      # Google Cloud Storage (future)
└── factory.ts          # Provider selection by env
```

**In code:**
```typescript
// Private bucket - never public
const STORAGE_BUCKET = 'amicure-prescriptions'
const SIGNED_URL_EXPIRY = 15 * 60 // 15 minutes

// Upload returns server-generated key
const fileKey = await storage.upload(buffer, { contentType, maxSize: 5MB })

// View/download - signed URL after role check
const url = await storage.getSignedUrl(fileKey, { expiresIn: 900 })
```

### For Development: MinIO (Local S3-Compatible)

```yaml
# docker-compose.yml already includes:
minio:
  image: minio/minio:latest
  ports:
    - "9000:9000"   # S3 API
    - "9001:9001"   # MinIO Console
  environment:
    MINIO_ROOT_USER: amicure
    MINIO_ROOT_PASSWORD: amicure123456
  command: server /data --console-address ":9001"
```

**Access MinIO Console:** http://localhost:9001 (user: `amicure`, pass: `amicure123456`)

### For Production: Choose One

| Option | Pros | Cons |
|--------|------|------|
| **AWS S3 (ap-south-1 Mumbai)** | Native, mature, IAM, lifecycle policies, compliance | AWS account needed |
| **Google Cloud Storage (Mumbai)** | If already on GCP | Not S3-compatible without adapter |
| **Wasabi / Backblaze B2** | Cheaper storage | Less enterprise features |
| **MinIO on Kubernetes** | Self-hosted, full control | Operational overhead |

**Recommendation:** **AWS S3 in Mumbai region** for production (data residency + compliance).

---

## 3. Hosting & Infrastructure Guidance

### Required Infrastructure

| Component | Development | Staging | Production |
|-----------|-------------|---------|------------|
| **Compute** | Docker Compose (local) | Kubernetes (EKS/GKE) | Kubernetes (EKS/GKE) |
| **Database** | MongoDB (Docker) | MongoDB Atlas (M30+) | MongoDB Atlas (M50+, replica set) |
| **Cache/Queue** | Redis (Docker) | Redis (ElastiCache/Managed) | Redis Cluster (ElastiCache) |
| **File Storage** | MinIO (Docker) | MinIO / S3 | AWS S3 (Mumbai) |
| **Secrets** | .env file | GitHub Secrets / Vault | AWS Secrets Manager / HashiCorp Vault |
| **Monitoring** | Console logs | Sentry + CloudWatch | Sentry + CloudWatch + PagerDuty |
| **CDN** | None | CloudFront / Cloudflare | CloudFront + WAF |
| **SSL** | Self-signed / mkcert | ACM / Let's Encrypt | ACM |

### Cloud Provider Decision

| Provider | Pros | Cons | Recommended For |
|----------|------|------|-----------------|
| **AWS** | Best India region (Mumbai), mature services, S3, ElastiCache, ALB, ACM | Complex pricing | **Recommended** — matches S3 Mumbai + Atlas Mumbai |
| **GCP** | Good k8s, Cloud Run, competitive pricing | No Mumbai region (nearest: Singapore/Mumbai via partner) | If team prefers GCP |
| **Azure** | Enterprise integration, India regions | Less mature managed MongoDB/Redis | If enterprise Microsoft stack |
| **DigitalOcean / Linode** | Simple, cheap | No managed MongoDB Atlas equivalent, no Mumbai | Not recommended for health data |

### Recommended Production Stack (AWS Mumbai)

```
┌─────────────────────────────────────────────────────────┐
│                    AWS Mumbai (ap-south-1)              │
├─────────────────────────────────────────────────────────┤
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌────────┐  │
│  │  ALB     │  │  EKS     │  │  Elasti  │  │  S3    │  │
│  │  (WAF)   │──│  (API)   │──│  Cache   │  │  (Rx)  │  │
│  └──────────┘  └──────────┘  └──────────┘  └────────┘  │
│        │                                                    │
│  ┌──────────┐  ┌──────────────────┐                       │
│  │  Route53 │  │  MongoDB Atlas   │                       │
│  │  (DNS)   │  │  (Mumbai, RS)    │                       │
│  └──────────┘  └──────────────────┘                       │
└─────────────────────────────────────────────────────────┘
```

### Secrets Management

| Environment | Solution |
|-------------|----------|
| **Dev** | `.env` file (gitignored) |
| **Staging** | GitHub Environment Secrets + `docker-compose --env-file` |
| **Production** | **AWS Secrets Manager** or **HashiCorp Vault** |

**Never commit secrets.** The CI pipeline validates `.env.example` exists but `.env` is gitignored.

---

## 4. Remaining Decisions Needed

| Decision | Options | Recommendation | Deadline |
|----------|---------|----------------|----------|
| **DDI Data Source** | NIC / Medex / DrugBank / Custom | Start with test fixture; procure Medex for production | Before Phase 3 |
| **SMS/WhatsApp Provider** | Gupshup / MessageBird / Twilio | Gupshup (best India DLT + WhatsApp BSP) | Before Phase 2 |
| **Production Cloud** | AWS / GCP / Azure | **AWS Mumbai** (data residency + S3 + Atlas) | Before Phase 8 |
| **File Storage (Prod)** | AWS S3 / GCS / Wasabi / MinIO-K8s | **AWS S3 Mumbai** | Before Phase 6 |
| **Secrets Manager** | AWS SM / Vault / Doppler | **AWS Secrets Manager** (integrates with EKS) | Before Phase 8 |

---

## 5. Quick Start for You

### Immediate Actions (This Week)

1. **Choose SMS/WhatsApp provider** → Begin DLT registration (takes 2-4 weeks)
2. **Decide DDI source** → If using test fixture for now, note that in DECISIONS.md
3. **Create AWS account** (if not exists) → Set up Mumbai region
4. **Create MongoDB Atlas cluster** (M30+ for staging, M50+ for prod) in Mumbai
5. **Apply for Razorpay** test/live keys

### What I'll Build Next (Phase 2)

Once you confirm the above:
- Frontend shell (Tailwind, shadcn, React Bits, Aura, Lucide)
- Backend foundation (middleware, BullMQ, audit write service, event bus)
- Auth API (OTP request/verify, JWT, refresh rotation)
- Login screen with Aura background

---

## 6. Firebase Alternative (If You Still Prefer It)

If you **must** use Firebase:

```typescript
// Firebase Storage Adapter (alternative to S3)
import { getStorage, ref, uploadBytes, getSignedUrl } from 'firebase/storage'

class FirebaseStorageAdapter implements StorageAdapter {
  private storage = getStorage()
  private bucket = 'amicure-prescriptions.appspot.com'

  async upload(buffer: Buffer, opts: UploadOptions): Promise<string> {
    const key = `prescriptions/${crypto.randomUUID()}`
    const fileRef = ref(this.storage, `${this.bucket}/${key}`)
    await uploadBytes(fileRef, buffer, { contentType: opts.contentType })
    return key
  }

  async getSignedUrl(key: string, opts: SignedUrlOptions): Promise<string> {
    const fileRef = ref(this.storage, `${this.bucket}/${key}`)
    return getSignedUrl(fileRef, { expiresIn: opts.expiresIn })
  }
}
```

**But you lose:** Native audit logs, IAM policies for health data, S3-compatible tooling, and the architecture alignment with AD7.

---

**Summary:** The architecture is designed around **S3-compatible storage (MinIO dev → AWS S3 Mumbai prod)** and **MongoDB Atlas + Redis + Kubernetes on AWS Mumbai**. Firebase is not the right fit for prescription file handling in a health data context.

---

*Guidance document — Update with actual decisions as made.*

Co‑Authored‑By: Claude Code <noreply@anthropic.com>