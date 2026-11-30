/**
 * Migration scaffolding.
 *
 * Migrations are additive, idempotent and dry-run by default. They never drop a collection or
 * rewrite a document in a way that cannot be reversed, and nothing here runs automatically on
 * boot — an operator runs the runner explicitly, and never against production without a backup
 * and an explicit authorization (plan guardrail 5).
 */

export interface MigrationLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
}

export interface MigrationContext {
  /** When true the migration must inspect and report without writing. */
  dryRun: boolean;
  appliedIds: ReadonlySet<string>;
  log: MigrationLogger;
}

export interface MigrationStepResult {
  /** Number of documents the step would change (dry run) or did change. */
  changed: number;
  details?: string;
}

export interface Migration {
  /** Stable, sortable id, e.g. `2026-11-20-account-portal-field`. */
  id: string;
  description: string;
  up(context: MigrationContext): Promise<MigrationStepResult>;
  down?(context: MigrationContext): Promise<MigrationStepResult>;
}
