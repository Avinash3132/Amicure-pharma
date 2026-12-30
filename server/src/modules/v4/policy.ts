import { PortalError } from "@amicure/shared";
import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import { History, Outbox, Zone } from "./models";
export const simulation = () =>
  ["test", "development"].includes(process.env.NODE_ENV ?? "") &&
  process.env.COMMUNITY_V4_MODE === "local_simulation";
export const unavailable = () =>
  new PortalError(
    "FLAG_DISABLED",
    "This pilot is unavailable in this environment.",
  );
export const denied = () =>
  new PortalError(
    "FORBIDDEN",
    "Current permission and assignment are required.",
  );
export const stale = () =>
  new PortalError(
    "VERSION_CONFLICT",
    "The case changed or this transition is unavailable. Refresh the queue.",
  );
export async function enabled(zone: string, pilot: string, s: ClientSession) {
  if (
    !simulation() ||
    !(await Zone.exists({ _id: zone, pilots: pilot }).session(s))
  )
    throw unavailable();
}
export async function note(
  s: ClientSession,
  actor: string,
  entityId: string,
  revision: number,
  type: string,
  reason: string,
  recipient: string,
) {
  await History.create([{ actor, entityId, revision, action: type, reason }], {
    session: s,
  });
  await Outbox.create(
    [{ eventId: randomUUID(), entityId, revision, type, recipient }],
    { session: s },
  );
}
