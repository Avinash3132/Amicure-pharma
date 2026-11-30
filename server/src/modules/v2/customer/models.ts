import mongoose, { Schema, type Document } from "mongoose";
import { CUSTOMER_REFRESH_TTL_DAYS } from "@amicure/shared";

/**
 * V2 customer collections.
 *
 * Portal scoping lives here, not in the legacy `users` collection. Adding a `portal` column and
 * a unique `(phone, portal)` index to `users` is blocked on B4 (`pharmacyScope` `'all'`
 * least-privilege decision), and the frozen identity contract says the same
 * (`shared/src/v2/identity.ts`): "the portal scoping implemented here lives in the V2
 * collections and in the token authority rather than in the legacy `users` collection."
 *
 * Every document therefore carries `portal: "customer"` and every uniqueness constraint is
 * portal-qualified, so a sibling collection per portal can be added later without a migration
 * of these documents.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md §2, shared/src/v2/identity.ts
 */

export const CUSTOMER_PORTAL = "customer" as const;

// ─── Account ─────────────────────────────────────────────────────────────────

export interface IV2Customer extends Document {
  portal: typeof CUSTOMER_PORTAL;
  phone: string;
  name?: string | null;
  email?: string | null;
  status: "active" | "suspended";
  suspensionReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const V2CustomerSchema = new Schema<IV2Customer>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    phone: { type: String, required: true },
    name: { type: String, default: null },
    email: { type: String, default: null },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    suspensionReason: { type: String, default: null },
  },
  { timestamps: true },
);

// One account per phone *per portal* — the index B4 blocks on `users`.
V2CustomerSchema.index({ phone: 1, portal: 1 }, { unique: true });

export const V2Customer = mongoose.model<IV2Customer>("V2Customer", V2CustomerSchema);

// ─── OTP challenges ──────────────────────────────────────────────────────────

export interface IV2CustomerOtpChallenge extends Document {
  portal: typeof CUSTOMER_PORTAL;
  phone: string;
  otpHash: string;
  expiresAt: Date;
  attempts: number;
  lastAttemptAt?: Date | null;
  lockedUntil?: Date | null;
}

const V2CustomerOtpChallengeSchema = new Schema<IV2CustomerOtpChallenge>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    phone: { type: String, required: true },
    // Only the hash is stored; the plaintext OTP exists in the response and nowhere else.
    otpHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);

V2CustomerOtpChallengeSchema.index({ phone: 1, portal: 1 }, { unique: true });
// TTL index: an expired challenge is reclaimed by Mongo rather than left to be rejected later.
V2CustomerOtpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const V2CustomerOtpChallenge = mongoose.model<IV2CustomerOtpChallenge>(
  "V2CustomerOtpChallenge",
  V2CustomerOtpChallengeSchema,
);

// ─── Refresh sessions ────────────────────────────────────────────────────────

export interface IV2CustomerSession extends Document {
  /** Session id is also the JWT `sid` claim and the head of the token family. */
  _id: mongoose.Types.ObjectId;
  portal: typeof CUSTOMER_PORTAL;
  customerId: mongoose.Types.ObjectId;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt?: Date | null;
  revokedAt?: Date | null;
}

const V2CustomerSessionSchema = new Schema<IV2CustomerSession>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

V2CustomerSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Reuse revocation and logout both act on the whole family, so it is indexed with `portal`.
V2CustomerSessionSchema.index({ familyId: 1, portal: 1, revokedAt: 1 });

export const V2CustomerSession = mongoose.model<IV2CustomerSession>(
  "V2CustomerSession",
  V2CustomerSessionSchema,
);

export const CUSTOMER_REFRESH_TTL_MS = CUSTOMER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000;

// ─── Addresses ───────────────────────────────────────────────────────────────

export interface IV2CustomerAddress extends Document {
  portal: typeof CUSTOMER_PORTAL;
  customerId: mongoose.Types.ObjectId;
  label: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  zipCode: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const V2CustomerAddressSchema = new Schema<IV2CustomerAddress>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    label: { type: String, required: true },
    line1: { type: String, required: true },
    line2: { type: String, default: null },
    city: { type: String, required: true },
    state: { type: String, required: true },
    zipCode: { type: String, required: true },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// Every address read and write is owner-scoped; this index serves that access path.
V2CustomerAddressSchema.index({ customerId: 1, portal: 1, createdAt: 1 });

export const V2CustomerAddress = mongoose.model<IV2CustomerAddress>(
  "V2CustomerAddress",
  V2CustomerAddressSchema,
);

// ─── Saved medicine templates ────────────────────────────────────────────────

export interface IV2CustomerTemplateItem {
  medicineId: mongoose.Types.ObjectId;
  quantity: number;
  /** True when the line is a regular (non-Rx) medicine, which needs explicit consent to store. */
  regularMedicine: boolean;
}

export interface IV2CustomerTemplate extends Document {
  portal: typeof CUSTOMER_PORTAL;
  customerId: mongoose.Types.ObjectId;
  name: string;
  items: IV2CustomerTemplateItem[];
  /** Consent captured for storing a regular-medicine list (`FLAG_TEMPLATES`). */
  regularMedicineConsent: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const V2CustomerTemplateSchema = new Schema<IV2CustomerTemplate>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    name: { type: String, required: true },
    items: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
        quantity: { type: Number, required: true, min: 1 },
        regularMedicine: { type: Boolean, default: false },
      },
    ],
    regularMedicineConsent: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// Every template read and write is owner-scoped; this index serves that access path.
V2CustomerTemplateSchema.index({ customerId: 1, portal: 1, createdAt: -1 });

export const V2CustomerTemplate = mongoose.model<IV2CustomerTemplate>(
  "V2CustomerTemplate",
  V2CustomerTemplateSchema,
);

// ─── Consents (V2-C-07) ──────────────────────────────────────────────────────

export interface IV2Consent extends Document {
  portal: typeof CUSTOMER_PORTAL;
  customerId: mongoose.Types.ObjectId;
  purpose: string;
  granted: boolean;
  /** The exact text version the customer agreed to, stored verbatim for audit. */
  consentTextVersion: string;
  grantedAt: Date;
  revokedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const V2ConsentSchema = new Schema<IV2Consent>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    purpose: { type: String, required: true },
    granted: { type: Boolean, required: true },
    consentTextVersion: { type: String, required: true },
    grantedAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One consent record per customer per purpose — an upsert never forks a second row.
V2ConsentSchema.index({ customerId: 1, portal: 1, purpose: 1 }, { unique: true });

export const V2Consent = mongoose.model<IV2Consent>("V2Consent", V2ConsentSchema);

// ─── Device tokens (V2-C-07) ─────────────────────────────────────────────────

export interface IV2DeviceToken extends Document {
  portal: typeof CUSTOMER_PORTAL;
  customerId: mongoose.Types.ObjectId;
  token: string;
  platform: "web" | "android" | "ios";
  active: boolean;
  lastSeenAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const V2DeviceTokenSchema = new Schema<IV2DeviceToken>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    token: { type: String, required: true },
    platform: { type: String, required: true, enum: ["web", "android", "ios"] },
    active: { type: Boolean, default: true },
    lastSeenAt: { type: Date, required: true },
  },
  { timestamps: true },
);

/**
 * A push token identifies an installation, not a customer. The index is global and the
 * registration upserts by token, reassigning the owner to the current session's customer —
 * otherwise a signed-out account would keep receiving that device's notifications.
 */
V2DeviceTokenSchema.index({ token: 1 }, { unique: true });
V2DeviceTokenSchema.index({ customerId: 1, portal: 1, active: 1 });

export const V2DeviceToken = mongoose.model<IV2DeviceToken>("V2DeviceToken", V2DeviceTokenSchema);

// ─── Reminders (V2-C-07) ─────────────────────────────────────────────────────

export interface IV2ReminderSchedule {
  type: "daily" | "weekday" | "every_n_days";
  times: string[];
  weekdays?: number[];
  intervalDays?: number;
  startDate: Date;
  endDate?: Date | null;
}

export interface IV2Reminder extends Document {
  portal: typeof CUSTOMER_PORTAL;
  customerId: mongoose.Types.ObjectId;
  medicineId: mongoose.Types.ObjectId;
  label: string;
  schedule: IV2ReminderSchedule;
  refillReminderEnabled: boolean;
  paused: boolean;
  /** The consent record that covers the channels this reminder may use. */
  consentId: mongoose.Types.ObjectId;
  /** Precomputed next fire instant (UTC); `null` once the schedule has ended. */
  nextFireAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ReminderScheduleSubSchema = new Schema<IV2ReminderSchedule>(
  {
    type: { type: String, required: true, enum: ["daily", "weekday", "every_n_days"] },
    times: { type: [String], required: true },
    weekdays: { type: [Number], default: undefined },
    intervalDays: { type: Number, default: undefined },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
  },
  { _id: false },
);

const V2ReminderSchema = new Schema<IV2Reminder>(
  {
    portal: { type: String, required: true, enum: [CUSTOMER_PORTAL], default: CUSTOMER_PORTAL },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
    label: { type: String, required: true },
    schedule: { type: ReminderScheduleSubSchema, required: true },
    refillReminderEnabled: { type: Boolean, default: false },
    paused: { type: Boolean, default: false },
    consentId: { type: Schema.Types.ObjectId, ref: "V2Consent", required: true },
    nextFireAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Every reminder read and write is owner-scoped; this index serves the list.
V2ReminderSchema.index({ customerId: 1, portal: 1, createdAt: -1 });
// The sweeper's access path: due, unpaused reminders only.
V2ReminderSchema.index({ paused: 1, nextFireAt: 1 });

export const V2Reminder = mongoose.model<IV2Reminder>("V2Reminder", V2ReminderSchema);

// ─── Reminder events (V2-C-07) ───────────────────────────────────────────────

export interface IV2ReminderEvent extends Document {
  reminderId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  /** The scheduled instant this event belongs to. */
  fireAt: Date;
  state: string;
  channel?: string | null;
  reason?: string | null;
  at: Date;
  createdAt: Date;
  updatedAt: Date;
}

const V2ReminderEventSchema = new Schema<IV2ReminderEvent>(
  {
    reminderId: { type: Schema.Types.ObjectId, ref: "V2Reminder", required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true },
    fireAt: { type: Date, required: true },
    state: { type: String, required: true },
    channel: { type: String, default: null },
    reason: { type: String, default: null },
    at: { type: Date, required: true },
  },
  { timestamps: true },
);

/**
 * The durable idempotency key for one fire, identical to `reminderFireKey(reminderId, fireAt)`.
 * A restart or a retry finds the row already inserted and drops the duplicate instead of
 * sending twice.
 */
V2ReminderEventSchema.index({ reminderId: 1, fireAt: 1 }, { unique: true });

export const V2ReminderEvent = mongoose.model<IV2ReminderEvent>(
  "V2ReminderEvent",
  V2ReminderEventSchema,
);
