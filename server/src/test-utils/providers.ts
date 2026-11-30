import {
  registerNotificationProvider,
  registerPaymentProvider,
  registerStorageProvider,
} from "../providers";
import type {
  NotificationMessage,
  NotificationProvider,
  PaymentIntentInput,
  PaymentIntentResult,
  PaymentProvider,
  ProviderPaymentSnapshot,
  ProviderRefundInput,
  ProviderRefundResult,
  StorageProvider,
} from "../providers/types";

/**
 * Deterministic provider doubles for integration tests.
 *
 * They are bound through the *real* registry, so the code under test resolves them exactly the
 * way it resolves Razorpay in production. That keeps the seam honest: the test proves the
 * registry wiring and the surrounding ledger logic, and it is explicitly a double — the
 * Razorpay adapter itself is only exercised by the live sandbox, which this environment cannot
 * reach.
 *
 * Every call is recorded so a test can assert the exact provider interaction (receipt,
 * amount in paise, idempotency key) rather than merely that "something was called".
 */

export interface FakePaymentProvider extends PaymentProvider {
  intents: PaymentIntentInput[];
  refunds: ProviderRefundInput[];
  /** Controls `verifyWebhookSignature`; set false to simulate a forgery. */
  webhookSignatureValid: boolean;
  /** Controls `verifyCheckoutSignature`; null means "always verify as genuine". */
  checkoutSignatureValid: boolean | null;
  /** What `fetchPayment` reports. */
  snapshotStatus: ProviderPaymentSnapshot["status"];
  reset(): void;
}

export function bindFakePaymentProvider(): FakePaymentProvider {
  const provider: FakePaymentProvider = {
    name: "fake",
    intents: [],
    refunds: [],
    webhookSignatureValid: true,
    checkoutSignatureValid: null,
    snapshotStatus: "captured",

    async createIntent(input): Promise<PaymentIntentResult> {
      provider.intents.push(input);
      return {
        providerOrderId: `order_test_${provider.intents.length}`,
        providerPaymentId: null,
        amountPaise: input.amountPaise,
        currency: "INR",
        status: "created",
      };
    },

    async fetchPayment(providerPaymentId): Promise<ProviderPaymentSnapshot> {
      return {
        providerPaymentId,
        amountPaise: 0,
        currency: "INR",
        status: provider.snapshotStatus,
        capturedAt: provider.snapshotStatus === "captured" ? new Date().toISOString() : null,
      };
    },

    async refund(input): Promise<ProviderRefundResult> {
      provider.refunds.push(input);
      return {
        providerRefundId: `rfnd_test_${provider.refunds.length}`,
        amountPaise: input.amountPaise,
        status: "processed",
      };
    },

    verifyWebhookSignature() {
      return provider.webhookSignatureValid;
    },

    verifyCheckoutSignature() {
      return provider.checkoutSignatureValid ?? true;
    },

    reset() {
      provider.intents = [];
      provider.refunds = [];
      provider.webhookSignatureValid = true;
      provider.checkoutSignatureValid = null;
      provider.snapshotStatus = "captured";
    },
  };

  registerPaymentProvider(provider);
  return provider;
}

export interface FakeNotificationProvider extends NotificationProvider {
  messages: NotificationMessage[];
}

export function bindFakeNotificationProvider(): FakeNotificationProvider {
  const provider: FakeNotificationProvider = {
    name: "fake",
    messages: [],
    async send(message) {
      provider.messages.push(message);
      return { providerMessageId: `msg_test_${provider.messages.length}`, channel: message.channel };
    },
  };
  registerNotificationProvider(provider);
  return provider;
}

export interface FakeStorageProvider extends StorageProvider {
  objects: Map<string, { body: Buffer; contentType: string }>;
}

/**
 * In-memory private object store, bound through the real registry.
 *
 * The prescription flow must be exercised without an S3 account, but the seam under test is the
 * *storage provider*, so the double records exactly which key was written and returns a
 * deterministic signed URL. The real adapter is only exercised against the live bucket.
 */
export function bindFakeStorageProvider(): FakeStorageProvider {
  const provider: FakeStorageProvider = {
    name: "fake",
    objects: new Map(),
    async putObject({ key, body, contentType }) {
      provider.objects.set(key, { body, contentType });
      return { key };
    },
    async getObject(key) {
      const stored = provider.objects.get(key);
      if (!stored) throw new Error(`Object not found: ${key}`);
      return stored.body;
    },
    async deleteObject(key) {
      provider.objects.delete(key);
    },
    async createSignedDownloadUrl({ key }) {
      return `https://storage.test/${key}?signed=test`;
    },
  };
  registerStorageProvider(provider);
  return provider;
}

