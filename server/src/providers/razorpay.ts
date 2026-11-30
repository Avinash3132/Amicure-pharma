/**
 * Razorpay adapter — the single Razorpay integration surface in the codebase.
 *
 * Both the V1 order surface (`/api/v1/payments/*`) and the V2 consumer surface resolve their
 * provider through the registry, so the SDK is only ever touched here. The adapter never invents
 * a payment state: every value it returns comes from a Razorpay API response or an HMAC result.
 *
 * Signature policy:
 *  - `verifyWebhookSignature` is the authority on asynchronous payment state.
 *  - `verifyCheckoutSignature` proves the browser hand-off was authentic, but a failure is treated
 *    as "cannot confirm", never as success.
 * When `RAZORPAY_WEBHOOK_SECRET` is absent the webhook cannot be verified and the adapter returns
 * `false`, which makes the caller reject the delivery rather than accept an unverified event.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md §6
 */

import Razorpay from "razorpay";
import { createHmac, timingSafeEqual } from "node:crypto";
import { optionalEnv } from "../config/env";
import { registerPaymentProvider } from "./index";
import type {
  PaymentIntentInput,
  PaymentIntentResult,
  PaymentProvider,
  ProviderPaymentSnapshot,
  ProviderPaymentStatus,
  ProviderRefundInput,
  ProviderRefundResult,
} from "./types";

/** Razorpay reports the same status vocabulary the provider seam declares. */
function toProviderStatus(status: string): ProviderPaymentStatus {
  switch (status) {
    case "authorized":
      return "authorized";
    case "captured":
      return "captured";
    case "refunded":
      return "refunded";
    case "failed":
      return "failed";
    default:
      // `created` and anything unknown map to the pre-settlement state.
      return "created";
  }
}

function toRefundStatus(status: string): ProviderRefundResult["status"] {
  if (status === "processed") return "processed";
  if (status === "failed") return "failed";
  return "pending";
}

let cachedClient: Razorpay | undefined;

function razorpayClient(): Razorpay {
  if (cachedClient) return cachedClient;
  const keyId = optionalEnv("RAZORPAY_KEY_ID");
  const keySecret = optionalEnv("RAZORPAY_KEY_SECRET");
  if (!keyId || !keySecret) {
    const missing = [
      ...(keyId ? [] : ["RAZORPAY_KEY_ID"]),
      ...(keySecret ? [] : ["RAZORPAY_KEY_SECRET"]),
    ];
    throw new Error(`Razorpay is not configured. Missing: ${missing.join(", ")}.`);
  }
  cachedClient = new Razorpay({ key_id: keyId, key_secret: keySecret });
  return cachedClient;
}

/** Constant-time hex comparison so a signature check cannot be probed byte by byte. */
function signaturesMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export const razorpayPaymentProvider: PaymentProvider = {
  name: "razorpay",

  async createIntent(input: PaymentIntentInput): Promise<PaymentIntentResult> {
    const order = await razorpayClient().orders.create({
      amount: input.amountPaise,
      currency: input.currency,
      // Receipt is the internal order id, so a Razorpay order always joins back to ours.
      receipt: input.orderId,
      ...(input.notes ? { notes: input.notes } : {}),
    });

    return {
      providerOrderId: order.id,
      providerPaymentId: null,
      amountPaise: Number(order.amount ?? input.amountPaise),
      currency: "INR",
      status: toProviderStatus(String(order.status)),
    };
  },

  async fetchPayment(providerPaymentId: string): Promise<ProviderPaymentSnapshot> {
    const payment = await razorpayClient().payments.fetch(providerPaymentId);
    const status = toProviderStatus(String(payment.status));
    return {
      providerPaymentId: payment.id,
      amountPaise: Number(payment.amount ?? 0),
      currency: "INR",
      status,
      capturedAt:
        status === "captured" && typeof payment.created_at === "number"
          ? new Date(payment.created_at * 1000).toISOString()
          : null,
    };
  },

  async refund(input: ProviderRefundInput): Promise<ProviderRefundResult> {
    const refund = await razorpayClient().payments.refund(input.providerPaymentId, {
      amount: input.amountPaise,
      // A stable internal reference makes a retried refund traceable to the same internal id.
      receipt: input.idempotencyKey,
      ...(input.notes ? { notes: input.notes } : {}),
    });

    return {
      providerRefundId: refund.id,
      amountPaise: Number(refund.amount ?? input.amountPaise),
      status: toRefundStatus(String(refund.status)),
    };
  },

  verifyWebhookSignature(input: { rawBody: Buffer; signature: string }): boolean {
    const secret = optionalEnv("RAZORPAY_WEBHOOK_SECRET");
    if (!secret) return false;
    try {
      return Razorpay.validateWebhookSignature(
        input.rawBody.toString("utf8"),
        input.signature,
        secret,
      );
    } catch {
      return false;
    }
  },

  verifyCheckoutSignature(input: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean {
    const secret = optionalEnv("RAZORPAY_KEY_SECRET");
    if (!secret) return false;
    try {
      const expected = createHmac("sha256", secret)
        .update(`${input.providerOrderId}|${input.providerPaymentId}`)
        .digest("hex");
      return signaturesMatch(expected, input.signature);
    } catch {
      return false;
    }
  },
};

/**
 * Registers the adapter only when Razorpay credentials are present.
 *
 * Leaving it unregistered when unconfigured is deliberate: `getPaymentProvider()` then throws
 * `PROVIDER_NOT_CONFIGURED`, which is the honest answer, and `assertProvidersConfiguredInProduction`
 * makes a misconfigured production start fail loudly instead of failing at a customer's checkout.
 */
export function registerRazorpayProviderIfConfigured(): boolean {
  if (!optionalEnv("RAZORPAY_KEY_ID") || !optionalEnv("RAZORPAY_KEY_SECRET")) {
    return false;
  }
  registerPaymentProvider(razorpayPaymentProvider);
  return true;
}
