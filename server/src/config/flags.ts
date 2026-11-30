import mongoose, { Schema, type Document } from "mongoose";
import {
  DEFAULT_ZONE_FLAGS,
  FLAG_RELEASE_BLOCKERS,
  PortalError,
  ZoneFlagOverridesSchema,
  resolveZoneFlags,
  type ZoneFlag,
  type ZoneFlagOverrides,
} from "@amicure/shared";

/**
 * Per-zone feature flags.
 *
 * Every flag defaults OFF. Flags are enforced server-side and in the UI, and a flag with
 * an outstanding external prerequisite is refused even if an override row turns it on.
 */

export interface IZone extends Document {
  /** Canonical zone key. Zone identity is unresolved (blocker B6) so the key is the pin code. */
  zoneId: string;
  name: string;
  flagOverrides: ZoneFlagOverrides;
  createdAt: Date;
  updatedAt: Date;
}

const ZoneSchema = new Schema<IZone>(
  {
    zoneId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    flagOverrides: {
      FLAG_REALTIME: { type: Boolean },
      FLAG_RIDERS: { type: Boolean },
      FLAG_EXPRESS: { type: Boolean },
      FLAG_EMERGENCY: { type: Boolean },
      FLAG_TEMPLATES: { type: Boolean },
      FLAG_REMINDERS: { type: Boolean },
      FLAG_SHORTAGE: { type: Boolean },
    },
  },
  { timestamps: true },
);

export const Zone = mongoose.model<IZone>("Zone", ZoneSchema);

/**
 * Resolve the effective flags for a zone.
 *
 * Overrides for flags with an outstanding blocker are ignored and reported, so enabling
 * `FLAG_EMERGENCY` in the database cannot silently ship an unreviewed feature.
 */
export async function getZoneFlags(
  zoneId: string,
): Promise<{ flags: Record<ZoneFlag, boolean>; ignoredOverrides: ZoneFlag[] }> {
  const zone = await Zone.findOne({ zoneId }).lean<IZone | null>();
  if (!zone) {
    return { flags: { ...DEFAULT_ZONE_FLAGS }, ignoredOverrides: [] };
  }

  const parsed = ZoneFlagOverridesSchema.safeParse(zone.flagOverrides ?? {});
  const overrides: ZoneFlagOverrides = parsed.success ? parsed.data : {};
  const resolved = resolveZoneFlags(overrides);

  const ignoredOverrides: ZoneFlag[] = [];
  for (const flag of Object.keys(FLAG_RELEASE_BLOCKERS) as ZoneFlag[]) {
    if (resolved[flag]) {
      resolved[flag] = false;
      ignoredOverrides.push(flag);
    }
  }

  return { flags: resolved, ignoredOverrides };
}

/** Throws FLAG_DISABLED when the zone has not enabled the capability. */
export async function requireZoneFlag(zoneId: string, flag: ZoneFlag): Promise<void> {
  const { flags } = await getZoneFlags(zoneId);
  if (!flags[flag]) {
    const blocker = FLAG_RELEASE_BLOCKERS[flag];
    throw new PortalError(
      "FLAG_DISABLED",
      blocker ? `${flag} is disabled: ${blocker}` : `${flag} is not enabled for this zone.`,
    );
  }
}
