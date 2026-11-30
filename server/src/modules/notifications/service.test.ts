/**
 * Phase 9 / V1-804: notification templates and delivery ledger.
 *
 * Two claims must hold for the admin console to be trustworthy: a template is only ever reported
 * as DLT-approved when the operator has actually supplied the entity, header and template id, and
 * the ledger never stores a contactable phone number. Both are exercised against the real model,
 * with delivery going through the real provider registry.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import {
  bindFakeNotificationProvider,
  type FakeNotificationProvider,
} from "../../test-utils/providers";
import { NotificationLog } from "./model";
import { maskRecipient, queryNotificationLogs, sendNotification } from "./service";
import { notificationTemplateIds, notificationTemplates } from "./templates";

let mongo: MongoMemoryServer | undefined;
let provider: FakeNotificationProvider;

/** Env keys the catalog and the sender read; cleared per test so a developer .env cannot leak in. */
const DLT_KEYS = [
  "DLT_ENTITY_ID",
  "DLT_SENDER_ID",
  "DLT_TEMPLATE_IDS",
  "SMS_SENDER",
  "WHATSAPP_BUSINESS_NAME",
] as const;

let savedEnv: Record<string, string | undefined>;

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  provider = bindFakeNotificationProvider();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

beforeEach(() => {
  savedEnv = {};
  for (const key of DLT_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(async () => {
  await clearDatabase();
  provider.messages.length = 0;
  for (const key of DLT_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("notificationTemplates", () => {
  it("reports every template as pending DLT approval until ids are configured", () => {
    const templates = notificationTemplates();

    expect(templates).toHaveLength(notificationTemplateIds().length);
    expect(notificationTemplateIds()).toContain("order_confirmed");
    expect(templates.every((item) => item.approvalStatus === "PENDING_DLT_APPROVAL")).toBe(true);
    expect(templates.every((item) => item.dlt.dltTemplateId === "")).toBe(true);
  });

  it("marks only the templates whose DLT ids are supplied as approved", () => {
    process.env.DLT_ENTITY_ID = "1100000000000000000";
    process.env.DLT_SENDER_ID = "AMICUR";
    process.env.DLT_TEMPLATE_IDS = "order_confirmed=1107161000000000000";

    const templates = notificationTemplates();
    const approved = templates.filter((item) => item.approvalStatus === "DLT_APPROVED");

    expect(approved.map((item) => item.id)).toEqual(["order_confirmed"]);
    expect(approved[0]!.dlt.dltTemplateId).toBe("1107161000000000000");
    expect(templates.find((item) => item.id === "otp_login")!.approvalStatus).toBe(
      "PENDING_DLT_APPROVAL",
    );
  });

  it("falls back to SMS_SENDER for the DLT header", () => {
    process.env.SMS_SENDER = "AMICUR";

    expect(notificationTemplates()[0]!.dlt.senderId).toBe("AMICUR");
  });

  it("derives the WhatsApp parameter count and approval from the catalog", () => {
    const confirmed = notificationTemplates().find((item) => item.id === "order_confirmed")!;

    expect(confirmed.whatsapp.parameterCount).toBe(3);
    expect(confirmed.whatsappApprovalStatus).toBe("APPROVED");
    expect(confirmed.whatsapp.buttonType).toBe("URL");
  });
});

describe("maskRecipient", () => {
  it("keeps only the last four digits of a phone number", () => {
    expect(maskRecipient("+919876543210")).toBe("+91******3210");
  });

  it("never echoes a short or malformed value", () => {
    expect(maskRecipient("1234")).toBe("****");
    expect(maskRecipient("abc")).toBe("****");
  });
});

describe("sendNotification", () => {
  it("sends through the provider and records a masked, sent ledger row", async () => {
    const result = await sendNotification({
      channel: "sms",
      templateId: "order_confirmed",
      to: "+919876543210",
      body: "Your order is confirmed.",
    });

    expect(result.status).toBe("sent");
    expect(result.providerMessageId).toBe("msg_test_1");
    expect(provider.messages).toHaveLength(1);

    const log = await NotificationLog.findOne({});
    expect(log!.status).toBe("sent");
    expect(log!.recipientMasked).toBe("+91******3210");
    expect(log!.attempts).toBe(1);
    expect(log!.sentAt).toBeInstanceOf(Date);
  });

  it("rejects an unknown template id before the provider is ever called", async () => {
    await expect(
      sendNotification({
        channel: "sms",
        templateId: "not_a_template",
        to: "+919876543210",
        body: "x",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(provider.messages).toHaveLength(0);
    expect(await NotificationLog.countDocuments({})).toBe(0);
  });

  it("records a failed attempt rather than throwing when the vendor fails", async () => {
    const original = provider.send;
    provider.send = async () => {
      throw new Error("vendor down");
    };
    try {
      const result = await sendNotification({
        channel: "sms",
        templateId: "order_confirmed",
        to: "+919876543210",
        body: "x",
      });

      expect(result.status).toBe("failed");
      expect(result.error).toContain("vendor down");
    } finally {
      provider.send = original;
    }

    const log = await NotificationLog.findOne({});
    expect(log!.status).toBe("failed");
    expect(log!.error).toContain("vendor down");
    expect(log!.sentAt).toBeNull();
  });

  it("stamps the DLT entity and header from the environment", async () => {
    process.env.DLT_ENTITY_ID = "1100000000000000000";
    process.env.DLT_SENDER_ID = "AMICUR";

    await sendNotification({
      channel: "sms",
      templateId: "otp_login",
      to: "+919876543210",
      body: "x",
    });

    const log = await NotificationLog.findOne({});
    expect(log!.dlt.entityId).toBe("1100000000000000000");
    expect(log!.dlt.senderId).toBe("AMICUR");
  });
});

describe("queryNotificationLogs", () => {
  it("filters by channel and status and always returns masked recipients", async () => {
    await sendNotification({
      channel: "sms",
      templateId: "otp_login",
      to: "+919876543210",
      body: "x",
    });
    await sendNotification({
      channel: "whatsapp",
      templateId: "otp_login",
      to: "+919876543211",
      body: "x",
    });

    const sms = await queryNotificationLogs({ channel: "sms" });
    expect(sms.meta.total).toBe(1);
    expect(sms.data).toHaveLength(1);
    expect(sms.data[0]!.channel).toBe("sms");

    const all = await queryNotificationLogs({});
    expect(all.meta.total).toBe(2);
    expect(all.data.every((row) => row.recipient.includes("******"))).toBe(true);

    const none = await queryNotificationLogs({ status: "failed" });
    expect(none.meta.total).toBe(0);
  });
});
