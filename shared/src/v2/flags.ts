import { z } from "zod";

/**
 * Per-zone feature flags.
 *
 * Every flag defaults OFF. Flags are enforced server-side as well as in the UI, and
 * unavailable unfinished features stay hidden rather than erroring.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const ZoneFlagSchema = z.enum([
  "FLAG_REALTIME",
  "FLAG_RIDERS",
  "FLAG_EXPRESS",
  "FLAG_EMERGENCY",
  "FLAG_TEMPLATES",
  "FLAG_REMINDERS",
  "FLAG_SHORTAGE",
]);
export type ZoneFlag = z.infer<typeof ZoneFlagSchema>;

export const ZONE_FLAGS = ZoneFlagSchema.options;

/** Default state for every flag, everywhere: OFF. */
export const DEFAULT_ZONE_FLAGS: Readonly<Record<ZoneFlag, boolean>> = Object.freeze({
  FLAG_REALTIME: false,
  FLAG_RIDERS: false,
  FLAG_EXPRESS: false,
  FLAG_EMERGENCY: false,
  FLAG_TEMPLATES: false,
  FLAG_REMINDERS: false,
  FLAG_SHORTAGE: false,
});

/**
 * Stored overrides per zone. Only explicit `true` turns a flag on; anything missing,
 * null or malformed resolves to the default OFF.
 */
export const ZoneFlagOverridesSchema = z.object({
  FLAG_REALTIME: z.boolean().optional(),
  FLAG_RIDERS: z.boolean().optional(),
  FLAG_EXPRESS: z.boolean().optional(),
  FLAG_EMERGENCY: z.boolean().optional(),
  FLAG_TEMPLATES: z.boolean().optional(),
  FLAG_REMINDERS: z.boolean().optional(),
  FLAG_SHORTAGE: z.boolean().optional(),
});
export type ZoneFlagOverrides = z.infer<typeof ZoneFlagOverridesSchema>;

export function resolveZoneFlags(
  overrides: ZoneFlagOverrides | null | undefined,
): Record<ZoneFlag, boolean> {
  const resolved = { ...DEFAULT_ZONE_FLAGS } as Record<ZoneFlag, boolean>;
  if (!overrides) return resolved;
  for (const flag of ZONE_FLAGS) {
    if (overrides[flag] === true) resolved[flag] = true;
  }
  return resolved;
}

/**
 * Flags that must remain OFF until an external prerequisite is satisfied.
 * Recorded so the server can refuse to enable them even if an override exists.
 */
export const FLAG_RELEASE_BLOCKERS: Partial<Record<ZoneFlag, string>> = {
  FLAG_EMERGENCY: "Legal review outstanding (PLAN-CONSUMER.md blocker B7).",
  FLAG_TEMPLATES: "Depends on Guide-defined template limits (blocker B1).",
  FLAG_REMINDERS: "Depends on FCM WhatsApp/DLT approvals and consent text (blocker B8).",
  FLAG_EXPRESS: "Depends on Guide-defined express gates (blocker B1).",
  FLAG_RIDERS: "Depends on the Delivery Partner portal (separate prompt).",
  FLAG_SHORTAGE: "Depends on the Pharmacist shortage-aggregation module (separate prompt).",
};

export function isFlagReleasable(flag: ZoneFlag): boolean {
  return !(flag in FLAG_RELEASE_BLOCKERS);
}
