/**
 * Phase 9 / V1-801 + V1-802: audit viewer and statutory export.
 *
 * The writer's guarantees are covered in `service.test.ts` with a mocked collection. Here the
 * real model is exercised, because the properties that matter only exist inside the database:
 * the store rejects modification at the driver level, the viewer returns the console's field
 * names, and the CSV export is a bounded, RFC-4180 document.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { AuditRecord } from "./model";
import {
  AUDIT_EXPORT_MAX_ROWS,
  auditRecordsToCsv,
  csvField,
  fetchAuditRecordsForExport,
  queryAuditRecords,
  recordAudit,
} from "./service";

let mongo: MongoMemoryServer | undefined;
let seq = 0;

beforeAll(async () => {
  mongo = await startInMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
  seq = 0;
});

/** Insert a row directly, so `at` can be controlled for range and ordering tests. */
async function seedRow(overrides: Record<string, unknown> = {}) {
  seq += 1;
  return AuditRecord.create({
    portal: "admin",
    actorId: "64b7f1c2a1d3e4f5a6b7c8d9",
    actorRole: "admin",
    action: "order.update",
    resource: "order",
    resourceId: "64b7f1c2a1d3e4f5a6b7c8da",
    reason: null,
    correlationId: `req-${seq}`,
    at: new Date(),
    ...overrides,
  });
}

describe("audit viewer", () => {
  it("writes a row the console can read under its own field names", async () => {
    await recordAudit({
      portal: "admin",
      actorId: "64b7f1c2a1d3e4f5a6b7c8d9",
      actorRole: "admin",
      action: "admin.action",
      resource: "order",
      resourceId: "64b7f1c2a1d3e4f5a6b7c8da",
      reason: "manual refund",
      correlationId: "req-1",
      meta: { note: "ok" },
    });

    const page = await queryAuditRecords({});
    expect(page.meta.total).toBe(1);
    const [row] = page.data;
    expect(row).toMatchObject({
      actorId: "64b7f1c2a1d3e4f5a6b7c8d9",
      actorRole: "admin",
      action: "admin.action",
      entityType: "order",
      entityId: "64b7f1c2a1d3e4f5a6b7c8da",
      correlationId: "req-1",
      reason: "manual refund",
    });
    expect(row!.details).toEqual({ note: "ok" });
    expect(typeof row!.createdAt).toBe("string");
  });

  it("filters by action, entity type, entity id and actor role", async () => {
    await seedRow({ action: "order.update", resource: "order", resourceId: "aaaa", actorRole: "admin" });
    await seedRow({
      action: "prescription.reviewed",
      resource: "prescription",
      resourceId: "bbbb",
      actorRole: "pharmacist",
    });

    expect((await queryAuditRecords({ action: "order.update" })).meta.total).toBe(1);
    expect((await queryAuditRecords({ entityType: "prescription" })).meta.total).toBe(1);
    expect((await queryAuditRecords({ entityId: "aaaa" })).meta.total).toBe(1);
    expect((await queryAuditRecords({ actorRole: "pharmacist" })).meta.total).toBe(1);
    expect((await queryAuditRecords({ actorRole: "nobody" })).meta.total).toBe(0);
  });

  it("filters by the at date range", async () => {
    await seedRow({ at: new Date("2026-04-01T00:00:00Z") });
    await seedRow({ at: new Date("2026-04-15T00:00:00Z") });
    await seedRow({ at: new Date("2026-04-30T00:00:00Z") });

    const mid = await queryAuditRecords({
      fromDate: "2026-04-10T00:00:00Z",
      toDate: "2026-04-20T00:00:00Z",
    });
    expect(mid.meta.total).toBe(1);
    expect(mid.data[0]!.createdAt.startsWith("2026-04-15")).toBe(true);
  });

  it("paginates newest-first with a stable total", async () => {
    for (let i = 0; i < 5; i += 1) await seedRow({ at: new Date(Date.UTC(2026, 3, i + 1)) });

    const page1 = await queryAuditRecords({ page: 1, limit: 2 });
    expect(page1.data).toHaveLength(2);
    expect(page1.meta).toMatchObject({ total: 5, page: 1, limit: 2, totalPages: 3 });
    expect(page1.data[0]!.createdAt.startsWith("2026-04-05")).toBe(true);
    expect(page1.data[1]!.createdAt.startsWith("2026-04-04")).toBe(true);
  });
});

describe("append-only store", () => {
  it("refuses modification or deletion through the model", async () => {
    await seedRow();

    await expect(AuditRecord.updateOne({}, { $set: { reason: "tampered" } })).rejects.toThrow(
      /append-only/,
    );
    await expect(AuditRecord.deleteMany({})).rejects.toThrow(/append-only/);

    // The guard fired before the write, so the row is untouched.
    expect(await AuditRecord.countDocuments({})).toBe(1);
  });
});

describe("statutory CSV export", () => {
  it("quotes a field only when it contains a separator, quote or newline", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("has, comma")).toBe('"has, comma"');
    expect(csvField('has "quote"')).toBe('"has ""quote"""');
    expect(csvField("line\nbreak")).toBe('"line\nbreak"');
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
  });

  it("serialises the export as RFC-4180 with a header and CRLF terminator", async () => {
    await seedRow({ reason: 'imported, "urgent"' });

    const rows = await fetchAuditRecordsForExport({});
    const csv = auditRecordsToCsv(rows);
    const lines = csv.split("\r\n");

    expect(lines[0]).toBe(
      "timestamp,actorId,actorRole,action,entityType,entityId,reason,correlationId,details",
    );
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv).toContain('"imported, ""urgent"""');
  });

  it("returns every matching row and is bounded by the export cap", async () => {
    for (let i = 0; i < 3; i += 1) await seedRow({ action: "order.update" });
    await seedRow({ action: "admin.action" });

    const rows = await fetchAuditRecordsForExport({ action: "order.update" });

    expect(rows).toHaveLength(3);
    expect(AUDIT_EXPORT_MAX_ROWS).toBe(50_000);
  });
});
