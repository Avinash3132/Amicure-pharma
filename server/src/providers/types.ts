/**
 * External provider interfaces.
 *
 * Domain code depends on these interfaces, never on an SDK. Phase 2 publishes the seams and
 * the configuration guards; the concrete adapters (Razorpay, S3-compatible storage, Maps,
 * push/WhatsApp/SMS) are bound by the phase that first needs them. An unbound provider throws
 * PROVIDER_NOT_CONFIGURED — it never returns a fabricated success.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md §6
 */

export type ProviderKind = "payment" | "storage" | "maps" | "notification";

// ─── Payments ────────────────────────────────────────────────────────────────

export type ProviderPaymentStatus =
  | "created"
  | "authorized"
  | "captured"
  | "failed"
  | "refunded";

export interface PaymentIntentInput {
  /** Internal order id; also the provider receipt reference. */
  orderId: string;
  amountPaise: number;
  currency: "INR";
  notes?: Record<string, string>;
}

export interface PaymentIntentResult {
  providerOrderId: string;
  providerPaymentId: string | null;
  amountPaise: number;
  currency: "INR";
  status: ProviderPaymentStatus;
}

export interface ProviderPaymentSnapshot {
  providerPaymentId: string;
  amountPaise: number;
  currency: "INR";
  status: ProviderPaymentStatus;
  capturedAt: string | null;
}

export interface ProviderRefundInput {
  providerPaymentId: string;
  amountPaise: number;
  /** Provider-side deduplication key. Must be derived from the internal refund id. */
  idempotencyKey: string;
  notes?: Record<string, string>;
}

export interface ProviderRefundResult {
  providerRefundId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
}

export interface PaymentProvider {
  readonly name: string;
  createIntent(input: PaymentIntentInput): Promise<PaymentIntentResult>;
  fetchPayment(providerPaymentId: string): Promise<ProviderPaymentSnapshot>;
  refund(input: ProviderRefundInput): Promise<ProviderRefundResult>;
  /**
   * Verifies the webhook signature over the *raw* request body. Returning false must make the
   * caller reject the event; the browser callback is never an authority on payment state.
   */
  verifyWebhookSignature(input: { rawBody: Buffer; signature: string }): boolean;
  /**
   * Verifies the Checkout callback signature (`order_id|payment_id` HMAC), which is the
   * provider's own cryptographic proof that the browser hand-off was authentic. Optional so a
   * provider without a hosted checkout simply does not offer the seam; the caller must treat
   * its absence as "cannot confirm" rather than as success.
   */
  verifyCheckoutSignature?(input: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean;
}

// ─── Private file storage ────────────────────────────────────────────────────

export interface StorageProvider {
  readonly name: string;
  putObject(input: { key: string; body: Buffer; contentType: string }): Promise<{ key: string }>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  /** Short-lived, authorization-gated download URL. Prescription objects stay private. */
  createSignedDownloadUrl(input: { key: string; expiresInSeconds: number }): Promise<string>;
}

// ─── Maps and geo ────────────────────────────────────────────────────────────

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface MapsProvider {
  readonly name: string;
  /** Great-circle or routed distance in whole metres. */
  distanceMeters(from: GeoPoint, to: GeoPoint): Promise<number>;
  etaSeconds(input: { from: GeoPoint; to: GeoPoint; mode: "TWO_WHEELER" }): Promise<number>;
}

// ─── Notifications ───────────────────────────────────────────────────────────

export type NotificationChannel = "push" | "whatsapp" | "sms";

export interface NotificationMessage {
  channel: NotificationChannel;
  /** Device token, phone number or WhatsApp id, depending on the channel. */
  to: string;
  title?: string;
  body: string;
  data?: Record<string, string>;
}

export interface NotificationProvider {
  readonly name: string;
  send(message: NotificationMessage): Promise<{ providerMessageId: string; channel: NotificationChannel }>;
}
