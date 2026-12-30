import {
  DEFAULT_V4_CONSUMER_FLAGS,
  PortalError,
  V4_CONSUMER_FLAGS,
  V4_MISSING_FOUNDATION_DEPENDENCIES,
  type V4ConsumerFlag,
  type V4FlagDescriptor,
  type V4Mode,
} from "@amicure/shared";
import { isProduction, optionalEnv } from "../../../../config/env";

/**
 * V4 Feature Flags & Local Simulation Boundary.
 *
 * Every external V4 pilot defaults OFF (`false`). In `NODE_ENV=production`, unconfigured
 * external partner flags remain `disabled` and refuse with `FLAG_DISABLED` rather than
 * falling back to local simulation.
 */

export function isV4FlagEnabled(flag: V4ConsumerFlag): boolean {
  if (isProduction()) {
    // Require explicit verified external configuration + opt-in in production.
    return false;
  }

  const perFlag = optionalEnv(flag);
  if (perFlag === "true") return true;
  if (perFlag === "false") return false;

  return optionalEnv("V4_ENABLE_ALL_SIMULATIONS") === "true"
    ? true
    : DEFAULT_V4_CONSUMER_FLAGS[flag];
}

export function getV4FlagMode(flag: V4ConsumerFlag): V4Mode {
  const enabled = isV4FlagEnabled(flag);
  if (!enabled) return "disabled";
  if (isProduction()) return "production";

  return "local_simulation";
}

export function getV4FeatureDescriptors(): V4FlagDescriptor[] {
  return V4_CONSUMER_FLAGS.map((flag) => ({
    flag,
    enabled: isV4FlagEnabled(flag),
    mode: getV4FlagMode(flag),
    dependency: V4_MISSING_FOUNDATION_DEPENDENCIES[flag],
  }));
}

export function requireV4Flag(flag: V4ConsumerFlag): void {
  if (!isV4FlagEnabled(flag)) {
    throw new PortalError(
      "FLAG_DISABLED",
      `${flag} is disabled. ${V4_MISSING_FOUNDATION_DEPENDENCIES[flag]}.`,
    );
  }
}
