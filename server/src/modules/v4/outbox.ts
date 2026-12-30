import { randomUUID } from "node:crypto";
import { Outbox } from "./models";
export type Envelope = {
  eventId: string;
  schemaVersion: 4;
  entityId: string;
  revision: number;
  type: string;
  occurredAt: Date;
};
export type Deliver = (
  recipient: string,
  event: Envelope,
  signal: AbortSignal,
) => Promise<void>;
// An idempotent transport must deduplicate by eventId. A timeout can occur after receipt.
export async function dispatchOne(deliver: Deliver, now = new Date()) {
  const token = randomUUID();
  await Outbox.updateMany(
    {
      deliveryState: "LEASED",
      leaseUntil: { $lte: now },
      attempts: { $gte: 4 },
    },
    { $set: { deliveryState: "FAILED" }, $unset: { leaseUntil: 1, token: 1 } },
  );
  const row = await Outbox.findOneAndUpdate(
    {
      attempts: { $lt: 4 },
      $or: [
        { deliveryState: "PENDING", availableAt: { $lte: now } },
        { deliveryState: "LEASED", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        deliveryState: "LEASED",
        token,
        leaseUntil: new Date(+now + 30000),
      },
      $inc: { attempts: 1 },
    },
    { new: true, sort: { occurredAt: 1 } },
  );
  if (!row) return false;
  const filter = { _id: row._id, token, deliveryState: "LEASED" };
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const event: Envelope = {
      eventId: row.eventId,
      schemaVersion: 4,
      entityId: row.entityId,
      type: row.type,
      revision: row.revision,
      occurredAt: row.occurredAt!,
    };
    await Promise.race([
      deliver(row.recipient, event, abort.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(Error("Delivery timeout"));
        }, 5000);
      }),
    ]);
    await Outbox.updateOne(filter, {
      $set: { deliveryState: "DELIVERED" },
      $unset: { token: 1, leaseUntil: 1 },
    });
  } catch {
    await Outbox.updateOne(filter, {
      $set: {
        deliveryState: (row.attempts ?? 0) >= 4 ? "FAILED" : "PENDING",
        availableAt: new Date(+now + 1000 * 2 ** (row.attempts ?? 1)),
      },
      $unset: { token: 1, leaseUntil: 1 },
    });
  } finally {
    clearTimeout(timer);
  }
  return true;
}
