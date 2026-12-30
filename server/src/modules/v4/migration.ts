import type { Migration } from "../../migrations/types";
import { communityModels } from "./models";
export const communityMigration: Migration = {
  id: "2026-12-28-community-v4",
  description:
    "Add scoped community queues, partner and zone governance and transactional outbox",
  async up({ dryRun }) {
    if (!dryRun)
      for (const m of communityModels) {
        await m.createCollection();
        await m.createIndexes();
      }
    return {
      changed: 0,
      details:
        "Provision V4 indexes without changing historical patient or order data.",
    };
  },
  async down() {
    return {
      changed: 0,
      details: "Disable intake and retain case, grant and audit history.",
    };
  },
};
