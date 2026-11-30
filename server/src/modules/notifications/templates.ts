import { optionalEnv } from "../../config/env";

/**
 * Statutory notification template catalog (Phase 9 / V1-804).
 *
 * The copy here is the catalog from `docs/DLT-PLAN.md`, which is the project's own record of
 * what was submitted for approval. It is data, not a claim of approval: DLT entity/header and
 * per-template ids are read from the environment, and a template reports
 * `approvalStatus: "PENDING_DLT_APPROVAL"` until the operator supplies them.
 *
 * Nothing in this module sends a message. Delivery runs through `NotificationProvider`
 * (`server/src/providers`), which is unbound until an SMS/WhatsApp vendor is chosen — that is
 * recorded as a blocker in the phase report rather than papered over with a stub.
 */

/** A single approved-or-pending template across the order lifecycle. */
export interface NotificationTemplateItem {
  id: string;
  dlt: {
    entityId: string;
    senderId: string;
    dltTemplateId: string;
    templateName: string;
  };
  smsPattern: string;
  whatsapp: {
    namespace: string;
    templateName: string;
    language: string;
    parameterCount: number;
    buttonType?: string;
    buttonUrl?: string;
  };
  whatsappBody: string;
  /** `DLT_APPROVED` only when an entity, a header and a template id are all configured. */
  approvalStatus: "DLT_APPROVED" | "PENDING_DLT_APPROVAL";
  whatsappApprovalStatus: "APPROVED" | "PENDING_META_APPROVAL";
}

interface TemplateSeed {
  id: string;
  sms: string;
  whatsapp: string;
  whatsappApproved: boolean;
  button?: { type: string; url: string };
}

/** The catalog. Copy is from docs/DLT-PLAN.md §4 and §5. */
const TEMPLATE_SEEDS: readonly TemplateSeed[] = [
  {
    id: "otp_login",
    sms: "Your Amicure Pharma OTP is {otp}. Valid for 10 minutes. Do not share with anyone.",
    whatsapp: "Your Amicure Pharma verification code is {{1}}. Valid for 10 minutes.",
    whatsappApproved: false,
  },
  {
    id: "otp_signup",
    sms: "Welcome to Amicure Pharma! Your verification code is {otp}. Valid for 10 minutes.",
    whatsapp: "Welcome to Amicure Pharma! Your verification code is {{1}}.",
    whatsappApproved: false,
  },
  {
    id: "order_confirmed",
    sms: "Your Amicure Pharma order {order_id} confirmed. Expected delivery: {delivery_window}. Track: {link}",
    whatsapp: "Order {{1}} confirmed. Delivery by {{2}}. Track: {{3}}",
    whatsappApproved: true,
    button: { type: "URL", url: "https://amicure.pharmacy/track/{{1}}" },
  },
  {
    id: "order_packed",
    sms: "Order {order_id} packed and ready. Out for delivery soon.",
    whatsapp: "Order {{1}} is packed and will be dispatched shortly.",
    whatsappApproved: false,
  },
  {
    id: "order_delivered",
    sms: "Order {order_id} delivered. Thank you for choosing Amicure Pharma!",
    whatsapp: "Order {{1}} delivered. Thank you for choosing Amicure Pharma!",
    whatsappApproved: false,
  },
  {
    id: "order_cancelled",
    sms: "Order {order_id} cancelled. Refund initiated if paid online.",
    whatsapp: "Order {{1}} cancelled. A refund has been initiated if it was paid online.",
    whatsappApproved: false,
  },
  {
    id: "rx_approved",
    sms: "Prescription for order {order_id} approved. Payment link: {link}",
    whatsapp: "Prescription approved for order {{1}}. Proceed to payment: {{2}}",
    whatsappApproved: true,
    button: { type: "URL", url: "https://amicure.pharmacy/pay/{{1}}" },
  },
  {
    id: "rx_rejected",
    sms: "Prescription for order {order_id} rejected. Reason: {reason}",
    whatsapp: "Prescription for order {{1}} could not be approved. Reason: {{2}}",
    whatsappApproved: false,
  },
  {
    id: "cod_reminder",
    sms: "Order {order_id} is COD. Please keep Rs.{amount} ready for delivery.",
    whatsapp: "Order {{1}} is cash on delivery. Please keep Rs.{{2}} ready.",
    whatsappApproved: false,
  },
  {
    id: "cod_collected",
    sms: "COD payment of Rs.{amount} collected for order {order_id}.",
    whatsapp: "Cash of Rs.{{1}} collected for order {{2}}. Thank you!",
    whatsappApproved: false,
  },
  {
    id: "delivery_otp",
    sms: "Your delivery OTP is {otp}. Share with delivery partner.",
    whatsapp: "Your delivery OTP is {{1}}. Share with delivery partner.",
    whatsappApproved: true,
  },
];

/** The 6-character DLT header. `SMS_SENDER` is the value `.env.example` ships. */
function senderId(): string {
  return optionalEnv("DLT_SENDER_ID") ?? optionalEnv("SMS_SENDER") ?? "";
}

function entityId(): string {
  return optionalEnv("DLT_ENTITY_ID") ?? "";
}

/**
 * Per-template DLT ids, supplied as `DLT_TEMPLATE_IDS="order_confirmed=1107...,otp_login=1107..."`.
 * Absent means the template has not been approved yet.
 */
function templateIdMap(): Map<string, string> {
  const raw = optionalEnv("DLT_TEMPLATE_IDS");
  const map = new Map<string, string>();
  if (!raw) return map;
  for (const entry of raw.split(",")) {
    const [key, value] = entry.split("=");
    if (key && value) map.set(key.trim(), value.trim());
  }
  return map;
}

/** Number of positional parameters a WhatsApp HSM template expects. */
function parameterCount(body: string): number {
  const matches = body.match(/\{\{\d+\}\}/g);
  if (!matches) return 0;
  return new Set(matches).size;
}

/** The catalog with DLT metadata resolved from the environment. */
export function notificationTemplates(): NotificationTemplateItem[] {
  const entity = entityId();
  const sender = senderId();
  const ids = templateIdMap();

  return TEMPLATE_SEEDS.map((seed) => {
    const dltTemplateId = ids.get(seed.id) ?? "";
    const approved = Boolean(entity && sender && dltTemplateId);
    return {
      id: seed.id,
      dlt: {
        entityId: entity,
        senderId: sender,
        dltTemplateId,
        templateName: seed.id,
      },
      smsPattern: seed.sms,
      whatsapp: {
        namespace: optionalEnv("WHATSAPP_BUSINESS_NAME") ?? "Amicure Pharma",
        templateName: seed.id,
        language: "en",
        parameterCount: parameterCount(seed.whatsapp),
        ...(seed.button ? { buttonType: seed.button.type, buttonUrl: seed.button.url } : {}),
      },
      whatsappBody: seed.whatsapp,
      approvalStatus: approved ? "DLT_APPROVED" : "PENDING_DLT_APPROVAL",
      whatsappApprovalStatus: seed.whatsappApproved ? "APPROVED" : "PENDING_META_APPROVAL",
    };
  });
}

/** The lifecycle event ids the catalog covers. */
export function notificationTemplateIds(): string[] {
  return TEMPLATE_SEEDS.map((seed) => seed.id);
}
