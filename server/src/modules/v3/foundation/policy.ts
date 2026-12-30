import { healthModes, type healthFeatures, PortalError } from "@amicure/shared";
import { Rollout } from "./models";
export type Feature = (typeof healthFeatures)[number];
export type Mode = (typeof healthModes)[number];
export function operatingMode(): Mode {
  const value = process.env.HEALTH_V3_MODE;
  if (!healthModes.some((m) => m === value)) return "disabled";
  if (
    value === "development-demo" &&
    !["test", "development"].includes(process.env.NODE_ENV ?? "")
  )
    return "disabled";
  return value as Mode;
}
export const dependencies: Record<Feature, string> = {
  ocr: "Private storage, OCR worker and clinical accuracy evaluation",
  assistant: "Approved clinical corpus and per-language safety evaluation",
  voice: "Validated ASR and TTS per language",
  handoffs: "Staffed clinical queue and durable messaging",
  consultations:
    "Verified consultation partner, real availability and authenticated callbacks",
  records: "Scoped consent and access auditing",
  abha: "ABDM sandbox approval and validated exchange profiles",
  dispatch: "All rider transitions integrated with the revision gate",
};
export function permittedMode(feature: Feature, mode: Mode) {
  if (mode === "disabled") return true;
  if (mode !== operatingMode()) return false;
  return (
    mode === "development-demo" &&
    ["records", "handoffs", "assistant", "ocr"].includes(feature)
  );
}
export async function requireFeature(feature: Feature) {
  if (operatingMode() === "disabled")
    throw new PortalError(
      "FLAG_DISABLED",
      "Healthcare workflows are disabled.",
    );
  const config = await Rollout.findById(feature).lean();
  if (
    !config ||
    config.mode === "disabled" ||
    !permittedMode(feature, config.mode as Mode)
  )
    throw new PortalError("PROVIDER_NOT_CONFIGURED", dependencies[feature]);
}
export const changed = () =>
  new PortalError(
    "VERSION_CONFLICT",
    "This record changed or the transition is unavailable. Refresh before retrying.",
  );
export const denied = () =>
  new PortalError(
    "FORBIDDEN",
    "This operation requires an active, scoped assignment.",
  );
