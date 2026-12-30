import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

/**
 * In-memory MongoDB harness for integration tests.
 *
 * These suites exercise the real models — real unique indexes, real atomic `findOneAndUpdate`
 * semantics — against an ephemeral mongod. That is deliberately *not* a mock: the invariants
 * under test (one payment row per order, a reservation that cannot oversell, an append-only
 * audit store) only exist inside the database.
 *
 * The binary version is pinned to the one already present in the local cache, so a test run
 * never depends on a network download.
 */

const BINARY_VERSION = process.env.MONGOMS_VERSION ?? "8.2.6";

// `mongod` normally answers "waiting for connections" in well under two seconds. Occasionally a
// spawn never delivers that line back to the harness even though the child started, so each boot
// is given a short deadline and retried a few times rather than one long one: a hung attempt is
// abandoned quickly and a fresh child is almost always ready immediately.
const LAUNCH_TIMEOUT_MS = Number(process.env.MONGOMS_LAUNCH_TIMEOUT ?? 45_000);
const MAX_LAUNCH_ATTEMPTS = 4;

export async function startInMemoryMongo(): Promise<MongoMemoryServer> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_LAUNCH_ATTEMPTS; attempt += 1) {
    try {
      const server = await MongoMemoryServer.create({
        binary: { version: BINARY_VERSION },
        // Windows + on-access AV makes the first mongod boot slower than the 10s default.
        instance: { dbName: "amicure_test", launchTimeout: LAUNCH_TIMEOUT_MS, args: ["--nounixsocket"] },
      });
      await mongoose.connect(server.getUri("amicure_test"));
      return server;
    } catch (error) {
      lastError = error;
      // A timed-out attempt leaves nothing connected; make sure the next one starts clean.
      await mongoose.disconnect().catch(() => undefined);
    }
  }

  throw lastError;
}

export async function stopInMemoryMongo(server: MongoMemoryServer | undefined): Promise<void> {
  await mongoose.disconnect();
  if (server) await server.stop();
}

/** Drops every document so a test starts from a known-empty database. */
export async function clearDatabase(): Promise<void> {
  const collections = await mongoose.connection.db?.collections();
  for (const collection of collections ?? []) {
    await collection.deleteMany({});
  }
}
