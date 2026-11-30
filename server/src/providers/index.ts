import { PortalError } from "@amicure/shared";
import { isProduction, optionalEnv } from "../config/env";
import type {
  MapsProvider,
  NotificationProvider,
  PaymentProvider,
  ProviderKind,
  StorageProvider,
} from "./types";

export * from "./types";

/**
 * Provider registry and configuration guards.
 *
 * Two things must be true before a provider is usable:
 *  1. the adapter is registered by the owning phase, and
 *  2. every required environment variable is present.
 *
 * In production, a missing provider makes startup fail loudly (`assertProvidersConfiguredInProduction`)
 * instead of failing later on a customer's checkout. In development an unconfigured provider
 * throws PROVIDER_NOT_CONFIGURED when called, so a mock can never be mistaken for a working
 * integration.
 */

const REQUIRED_ENV: Record<ProviderKind, readonly string[]> = {
  payment: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
  storage: ["STORAGE_ENDPOINT", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"],
  maps: ["GOOGLE_MAPS_API_KEY"],
  // Notification channels are resolved by `envNames` below, since any one channel suffices.
  notification: [],
};

const PROVIDER_LABEL: Record<ProviderKind, string> = {
  payment: "Razorpay",
  storage: "S3-compatible object storage",
  maps: "Google Maps",
  notification: "Push / WhatsApp / SMS",
};

export interface ProviderReadiness {
  kind: ProviderKind;
  provider: string;
  registered: boolean;
  missingEnv: string[];
}

let paymentProvider: PaymentProvider | undefined;
let storageProvider: StorageProvider | undefined;
let mapsProvider: MapsProvider | undefined;
let notificationProvider: NotificationProvider | undefined;

function envNames(kind: ProviderKind): readonly string[] {
  // Notifications are fallback-based: any one channel is enough to be useful, so they are
  // reported separately rather than gating startup on a single provider.
  if (kind === "notification") {
    return ["SMS_API_KEY", "WHATSAPP_API_KEY", "FCM_SERVICE_ACCOUNT"];
  }
  return REQUIRED_ENV[kind];
}

function missingEnvFor(kind: ProviderKind): string[] {
  return envNames(kind).filter((name) => !optionalEnv(name));
}

function isRegistered(kind: ProviderKind): boolean {
  switch (kind) {
    case "payment":
      return paymentProvider !== undefined;
    case "storage":
      return storageProvider !== undefined;
    case "maps":
      return mapsProvider !== undefined;
    case "notification":
      return notificationProvider !== undefined;
  }
}

export function providerReadiness(): ProviderReadiness[] {
  return (Object.keys(REQUIRED_ENV) as ProviderKind[]).map((kind) => ({
    kind,
    provider: PROVIDER_LABEL[kind],
    registered: isRegistered(kind),
    missingEnv: missingEnvFor(kind),
  }));
}

/**
 * Called during server startup. In production an unconfigured provider is fatal; elsewhere it
 * is only reported, so the portal shells still boot for development and contract tests.
 */
export function assertProvidersConfiguredInProduction(): void {
  if (!isProduction()) return;
  const unconfigured = providerReadiness().filter((entry) => !entry.registered);
  if (unconfigured.length > 0) {
    const summary = unconfigured
      .map((entry) => `${entry.provider} (missing: ${entry.missingEnv.join(", ") || "adapter"})`)
      .join("; ");
    throw new Error(`Production providers are not configured: ${summary}`);
  }
}

function notConfigured(kind: ProviderKind): never {
  const missing = missingEnvFor(kind);
  throw new PortalError(
    "PROVIDER_NOT_CONFIGURED",
    `${PROVIDER_LABEL[kind]} is not configured.${
      missing.length > 0 ? ` Missing: ${missing.join(", ")}.` : ""
    }`,
  );
}

export function registerPaymentProvider(provider: PaymentProvider): void {
  paymentProvider = provider;
}
export function registerStorageProvider(provider: StorageProvider): void {
  storageProvider = provider;
}
export function registerMapsProvider(provider: MapsProvider): void {
  mapsProvider = provider;
}
export function registerNotificationProvider(provider: NotificationProvider): void {
  notificationProvider = provider;
}

export function getPaymentProvider(): PaymentProvider {
  return paymentProvider ?? notConfigured("payment");
}
export function getStorageProvider(): StorageProvider {
  return storageProvider ?? notConfigured("storage");
}
export function getMapsProvider(): MapsProvider {
  return mapsProvider ?? notConfigured("maps");
}
export function getNotificationProvider(): NotificationProvider {
  return notificationProvider ?? notConfigured("notification");
}
