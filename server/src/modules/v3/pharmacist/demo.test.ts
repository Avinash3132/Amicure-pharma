import { beforeEach, expect, it } from "vitest";
import type { ReviewDecision } from "@amicure/shared";
import { ClinicalDemo } from "./demo";
import type { PharmacyActor } from "../../v2/pharmacist/common";
const actor: PharmacyActor = {
  id: "training-actor-1",
  storeId: "training-store",
  role: "pharmacist",
  owner: false,
  correlationId: "test",
};
const peer = { ...actor, id: "training-actor-2" };
const fields = {
  name: "Sample A",
  composition: "Training compound",
  strength: "10",
  unit: "mg",
  form: "tablet",
  directions: "Training directions A",
};
let now = 0,
  demo: ClinicalDemo;
beforeEach(() => {
  now = 0;
  demo = new ClinicalDemo(actor.storeId, () => now);
});
function input(id = "RX-201"): ReviewDecision {
  const r = demo.claim(actor, id, 1);
  return {
    version: r.version,
    decision: "APPROVED",
    fields: { ...fields },
    candidate: "training-a10",
    reason: "Corrected from original",
    confirmed: true,
    ddiChecked: true,
    dataset: r.dataset,
  };
}
it("lists only task metadata, denies staff and another pharmacy", () => {
  expect(demo.queue(actor)[0]).not.toHaveProperty("patient");
  expect(() => demo.queue({ ...actor, role: "store_staff" })).toThrow();
  expect(() =>
    demo.claim({ ...actor, storeId: "elsewhere" }, "RX-201", 1),
  ).toThrow();
  expect(() => demo.detail(actor, "RX-201")).toThrow();
});
it("serializes two claims and expires a previous review", () => {
  const approved = input();
  expect(() => demo.claim(peer, "RX-201", 1)).toThrow();
  now += 300001;
  demo.claim(peer, "RX-201", 2);
  expect(() => demo.decide(actor, "RX-201", approved)).toThrow();
});
it.each([
  "candidate",
  "strength",
  "unit",
  "form",
  "composition",
  "directions",
  "reason",
  "ddi",
  "dataset",
  "confirmation",
  "version",
])("blocks incomplete or conflicting approval: %s", (k) => {
  const d = input();
  if (k === "candidate") d.candidate = "training-a20";
  else if (k === "ddi") d.ddiChecked = false;
  else if (k === "dataset") d.dataset = "outdated";
  else if (k === "confirmation") d.confirmed = false;
  else if (k === "version") d.version--;
  else if (k === "reason") d.reason = "";
  else d.fields[k as keyof typeof fields] = "";
  expect(() => demo.decide(actor, "RX-201", d)).toThrow();
  expect(demo.queue(actor)[0].status).toBe("PENDING_REVIEW");
});
it("keeps OCR failure manually reviewable and requires explicit sign-off", () => {
  const d = input("RX-202");
  expect(demo.detail(actor, "RX-202").ocr).toBe("FAILED");
  expect(demo.decide(actor, "RX-202", d).status).toBe("APPROVED");
  expect(() => demo.decide(actor, "RX-202", d)).toThrow();
});
it("keeps illegible instructions unresolved until clarification", () => {
  const d = input("RX-203");
  expect(() => demo.decide(actor, "RX-203", d)).toThrow();
  expect(
    demo.decide(actor, "RX-203", {
      ...d,
      decision: "NEEDS_CLARIFICATION",
      candidate: "",
      reason: "Please resend legible directions.",
    }).status,
  ).toBe("NEEDS_CLARIFICATION");
});
it("invalidates a prior decision on a provider amendment and deduplicates fixture delivery", () => {
  const d = input("RX-204");
  demo.decide(actor, "RX-204", d);
  const revised = { ...fields, directions: "Revised training instruction" };
  expect(demo.amendProviderFixture("evt-1", 2, revised)).toBe(2);
  expect(demo.amendProviderFixture("evt-1", 2, revised)).toBe(2);
  expect(() => demo.amendProviderFixture("evt-1", 2, fields)).toThrow();
  const row = demo.queue(actor).find((x) => x.id === "RX-204")!;
  expect(row).toMatchObject({
    sourceRevision: 2,
    status: "PENDING_REVIEW",
    version: 4,
  });
  expect(demo.claim(actor, row.id, row.version).original).toContain(
    revised.directions,
  );
  expect(() => demo.decide(actor, row.id, d)).toThrow();
});
it("requires current purpose-specific consent and assignment", () => {
  input();
  expect(demo.context(actor, "RX-201").purpose).toBe("Dispensing review");
  expect(() => demo.context(peer, "RX-201")).toThrow();
  demo.revokeFixtureConsent("RX-201");
  expect(() => demo.context(actor, "RX-201")).toThrow();
  input("RX-202");
  expect(() => demo.context(actor, "RX-202")).toThrow();
});
it("enforces consent expiry independently from a new assignment", () => {
  now = 3600001;
  input();
  expect(() => demo.context(actor, "RX-201")).toThrow();
});
it("allows one handoff claimant, deduplicates sends, removes access on requeue", () => {
  demo.handoff(actor, "H-101", 1, "accept", "");
  expect(() => demo.handoff(peer, "H-101", 1, "accept", "")).toThrow();
  expect(() => demo.handoff(actor, "H-102", 1, "accept", "")).toThrow();
  expect(() => demo.attachment(peer, "H-101")).toThrow();
  expect(() => demo.send(peer, "H-101", "key", "Hello")).toThrow();
  const message = demo.send(actor, "H-101", "key", "Hello");
  expect(demo.send(actor, "H-101", "key", "Hello")).toEqual(message);
  expect(() => demo.send(actor, "H-101", "key", "Changed")).toThrow();
  demo.handoff(actor, "H-101", 2, "requeue", "Language handoff");
  expect(() => demo.thread(actor, "H-101")).toThrow();
  expect(() => demo.attachment(actor, "H-101")).toThrow();
  demo.handoff(peer, "H-101", 3, "accept", "");
  expect(demo.thread(peer, "H-101").messages).toHaveLength(2);
});
it("pages original messages, tracks unread, and removes expired summaries", () => {
  demo.handoff(actor, "H-101", 1, "accept", "");
  expect(demo.inbox(actor)[0].unread).toBe(1);
  for (let i = 0; i < 25; i++)
    demo.send(actor, "H-101", String(i), "Message " + i);
  now = 3600001;
  const page = demo.thread(actor, "H-101");
  expect(page.messages).toHaveLength(20);
  expect(page.summary).toBeNull();
  expect(demo.thread(actor, "H-101", page.earlier!).messages).toHaveLength(6);
  expect(demo.inbox(actor)[0].unread).toBe(0);
});
it("returns operational counts without clinical text", () => {
  const d = input();
  demo.decide(actor, "RX-201", d);
  demo.handoff(actor, "H-101", 1, "accept", "");
  expect(demo.metrics(actor)).toEqual({
    reviewed: 1,
    meanReviewMinutes: 34,
    correctedFields: 1,
    extractedFields: 6,
    unresolvedReviewedItems: 0,
    meanPickupMinutes: 22,
    dispatchAttempts: null,
  });
});
