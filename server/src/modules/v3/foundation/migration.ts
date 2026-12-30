import type { Migration } from "../../../migrations/types";
import { foundationModels } from "./models";
export const healthFoundationMigration: Migration = {
  id: "2026-12-27-healthcare-foundation-v3",
  description:
    "Provision V3 collections and unique indexes without modifying V2 documents",
  async up({ dryRun }) {
    if (!dryRun)
      for (const model of foundationModels) {
        await model.createCollection();
        await model.createIndexes();
      }
    return {
      changed: 0,
      details: `Provision ${foundationModels.length} collections and their indexes. No legacy records are backfilled.`,
    };
  },
  async down() {
    return {
      changed: 0,
      details:
        "Disable V3 writers and retain clinical records and uniqueness indexes for re-enable.",
    };
  },
};
