/**
 * Typed environment access.
 *
 * Secrets stay outside git; `.env.example` is the only file updated when a new variable
 * is introduced. Nothing here logs a value.
 */

export type NodeEnv = "development" | "test" | "production";

export function getNodeEnv(): NodeEnv {
  const value = process.env.NODE_ENV;
  if (value === "production" || value === "test") return value;
  return "development";
}

export function isProduction(): boolean {
  return getNodeEnv() === "production";
}

export function optionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value : undefined;
}

export function requireEnv(name: string): string {
  const value = optionalEnv(name);
  if (!value) {
    throw Object.assign(new Error(`${name} is not configured`), {
      status: 503,
      code: "PROVIDER_NOT_CONFIGURED",
    });
  }
  return value;
}

export function requireEnvInProduction(name: string): string | undefined {
  if (isProduction()) return requireEnv(name);
  return optionalEnv(name);
}

export function intEnv(name: string, fallback: number): number {
  const raw = optionalEnv(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${name} must be an integer, received "${raw}"`);
  }
  return parsed;
}
