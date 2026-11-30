import {
  redact,
  type DeviceRegistrationResult,
  type DeviceTokenDto,
} from "@amicure/shared";
import { logger } from "../../../utils/logger";
import { CUSTOMER_PORTAL, V2DeviceToken, type IV2DeviceToken } from "./models";

/**
 * Push device tokens (V2-C-07).
 *
 * A push token identifies an *installation*, not a person: the same browser or phone can be signed
 * into a different account tomorrow. Registration therefore upserts by `token` (the unique index)
 * and reassigns the owner to the current session's customer — otherwise a signed-out account would
 * keep receiving that device's notifications. The token value is a secret and never reaches a log
 * line (`token` is a `REDACTED_FIELD_NAMES` entry, and it is never passed to the logger anyway).
 *
 * A token the platform never sees again is a dead target. `deactivateStaleDeviceTokens` retires it
 * so delivery stops selecting it. The Guide defines no staleness window (B1/B8), so the window below
 * is a defensive hygiene bound, explicitly *not* a product rule.
 *
 * Contract: shared/src/v2/reminder.ts · PLAN-CONSUMER.md §3 Phase 7
 */

/** The Guide defines no token TTL; this is an operational hygiene ceiling. */
export const DEVICE_TOKEN_STALE_DAYS = 90;

export interface RegisterDeviceInput {
  token: string;
  platform: "web" | "android" | "ios";
}

function toDeviceDto(device: IV2DeviceToken): DeviceTokenDto {
  return {
    id: device._id.toString(),
    platform: device.platform,
    active: device.active,
    lastSeenAt: device.lastSeenAt.toISOString(),
  };
}

/** A log line about a device registration. The token value is deliberately absent. */
function logDeviceMutation(action: string, device: IV2DeviceToken): void {
  logger.info(
    redact({
      action,
      deviceId: device._id.toString(),
      platform: device.platform,
      active: device.active,
    }) as Record<string, unknown>,
    "device mutation",
  );
}

/**
 * Register (or re-register) a device token. Re-registering the same token is not an error: the row
 * is updated in place, the owner is set to the caller and `lastSeenAt` is refreshed.
 */
export async function registerDevice(
  customerId: string,
  input: RegisterDeviceInput,
): Promise<DeviceRegistrationResult> {
  const now = new Date();

  const device = await V2DeviceToken.findOneAndUpdate(
    { token: input.token },
    {
      $set: {
        portal: CUSTOMER_PORTAL,
        customerId,
        token: input.token,
        platform: input.platform,
        active: true,
        lastSeenAt: now,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  logDeviceMutation("device.registered", device);
  return { success: true, device: toDeviceDto(device) };
}

/**
 * Retire tokens the platform has not seen within `DEVICE_TOKEN_STALE_DAYS`. Returns how many rows
 * were deactivated; a sweep with nothing to do is a no-op rather than an error.
 */
export async function deactivateStaleDeviceTokens(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - DEVICE_TOKEN_STALE_DAYS * 24 * 60 * 60 * 1000);

  const result = await V2DeviceToken.updateMany(
    { active: true, lastSeenAt: { $lt: cutoff } },
    { $set: { active: false } },
  );

  return result.modifiedCount ?? 0;
}
