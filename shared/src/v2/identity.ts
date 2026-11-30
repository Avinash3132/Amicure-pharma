import { z } from "zod";
import { MongoIdSchema } from "./base";

/**
 * Consumer identity contract.
 *
 * Sessions are per portal: a customer refresh cookie is a host-only `__Host-` cookie whose name
 * is portal-specific, and the access token it exchanges for is signed with the customer key.
 * Nothing here may be reused by another portal.
 *
 * Account-level migration (`portal` column, unique `(phone, portal)`) is blocked on B4, so the
 * portal scoping implemented here lives in the V2 collections and in the token authority rather
 * than in the legacy `users` collection.
 *
 * Contract owner: Consumer (V2-C-03). Frozen after Phase 3.
 */

/** Host-only cookie name. The `__Host-` prefix forbids a Domain attribute and requires Path=/. */
export const CUSTOMER_REFRESH_COOKIE = "__Host-amicure_customer_rt";

export const CUSTOMER_REFRESH_TTL_DAYS = 30;

export const CUSTOMER_OTP_TTL_MINUTES = 10;
export const CUSTOMER_MAX_OTP_ATTEMPTS = 5;
export const CUSTOMER_OTP_LOCKOUT_MINUTES = 15;
export const CUSTOMER_OTP_LENGTH = 6;

/** Cookie attributes shared by issue and clear so they can never drift apart. */
export const CUSTOMER_REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/",
} as const;

const CustomerPhoneSchema = z
  .string()
  .regex(/^\+91[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number");

export const RequestCustomerOtpSchema = z.object({
  phone: CustomerPhoneSchema,
});
export type RequestCustomerOtp = z.infer<typeof RequestCustomerOtpSchema>;

/**
 * The OTP-request response. It deliberately does not reveal whether the phone already has an
 * account, so the endpoint cannot be used to enumerate customers.
 */
export const CustomerOtpRequestedDtoSchema = z.object({
  success: z.literal(true),
  expiresInSeconds: z.number().int().positive(),
  resendAfterSeconds: z.number().int().nonnegative(),
  /**
   * Present only outside production, where no SMS provider is bound. Mirrors the V1 dev
   * bypass so the flow is usable locally without pretending a message was delivered.
   */
  devOtp: z.string().length(CUSTOMER_OTP_LENGTH).optional(),
});
export type CustomerOtpRequestedDto = z.infer<typeof CustomerOtpRequestedDtoSchema>;

export const VerifyCustomerOtpSchema = z.object({
  phone: CustomerPhoneSchema,
  otp: z.string().length(CUSTOMER_OTP_LENGTH, "OTP must be exactly 6 digits"),
  /**
   * Where to send the user back after a session expires mid-flow. Only a relative path inside
   * the customer app is accepted — an absolute or protocol-relative URL is an open redirect.
   */
  returnTo: z.string().max(300).optional(),
});
export type VerifyCustomerOtp = z.infer<typeof VerifyCustomerOtpSchema>;

/**
 * A return path is safe only when it is a same-app relative path: it must start with a single
 * `/`, must not start with `//` (protocol-relative) and must not contain a scheme or backslash.
 */
export const CUSTOMER_SAFE_RETURN_PATTERN = /^\/(?!\/)[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#[\]{}]*$/;

export function isSafeCustomerReturnPath(value: string): boolean {
  if (!value.startsWith("/")) return false;
  if (value.startsWith("//")) return false;
  if (value.includes("\\")) return false;
  if (/^\/+[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return CUSTOMER_SAFE_RETURN_PATTERN.test(value);
}

/** Never return a full phone number to the client. */
export function maskPhone(phone: string): string {
  if (phone.length < 4) return "****";
  return `${"*".repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}`;
}

export const CustomerProfileDtoSchema = z.object({
  userId: MongoIdSchema,
  phoneMasked: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  createdAt: z.string(),
});
export type CustomerProfileDto = z.infer<typeof CustomerProfileDtoSchema>;

/** The response to a successful OTP verification. The refresh token never appears here. */
export const CustomerSessionDtoSchema = z.object({
  accessToken: z.string(),
  expiresInSeconds: z.number().int().positive(),
  /** Echoed back only when it was accepted, so the client can resume after re-authentication. */
  returnTo: z.string().nullable(),
  profile: CustomerProfileDtoSchema,
});
export type CustomerSessionDto = z.infer<typeof CustomerSessionDtoSchema>;

export const UpdateCustomerProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  email: z.string().email().max(160).optional(),
});
export type UpdateCustomerProfile = z.infer<typeof UpdateCustomerProfileSchema>;

// ─── Addresses ───────────────────────────────────────────────────────────────

export const CustomerAddressDtoSchema = z.object({
  id: MongoIdSchema,
  label: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  zipCode: z.string().regex(/^\d{6}$/),
  isDefault: z.boolean(),
});
export type CustomerAddressDto = z.infer<typeof CustomerAddressDtoSchema>;

/** Addresses are owner-scoped: every read and write filters by the authenticated customer. */
export const UpsertCustomerAddressSchema = z.object({
  label: z.string().min(1).max(40),
  line1: z.string().min(1).max(160),
  line2: z.string().max(160).optional(),
  city: z.string().min(1).max(80),
  state: z.string().min(1).max(80),
  zipCode: z.string().regex(/^\d{6}$/, "Invalid 6-digit pin code"),
  isDefault: z.boolean().default(false),
});
export type UpsertCustomerAddress = z.infer<typeof UpsertCustomerAddressSchema>;
