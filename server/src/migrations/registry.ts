import type { Migration } from "./types";

/**
 * Registered migrations, ordered by id. Each phase appends its own migration here; the runner
 * never invents one.
 */
const registered: Migration[] = [];

export function registerMigration(migration: Migration): void {
  if (registered.some((entry) => entry.id === migration.id)) {
    throw new Error(`Migration ${migration.id} is already registered.`);
  }
  registered.push(migration);
  registered.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

export function listMigrations(): readonly Migration[] {
  return registered;
}
