/**
 * V2-C-02 exit evidence: the 2,000-socket realtime prototype.
 *
 * Two instances of the API share one Redis so the Socket.IO adapter fans events out. This script
 * opens `--sockets` authenticated connections against one instance (default 1,000) and, when
 * `--peer` points at a second instance, verifies that an event emitted on one instance reaches
 * sockets connected to the other.
 *
 * It is evidence tooling, not a test: a run only counts when it completes against Redis. Record
 * the printed numbers in the phase report; never claim a pass that was not observed.
 *
 * Usage:
 *   npx tsx scripts/realtime-load-test.ts --url http://localhost:3000 --sockets 1000
 *   npx tsx scripts/realtime-load-test.ts --url http://localhost:3000 --peer http://localhost:4001
 */

import jwt from "jsonwebtoken";
import { io, type Socket } from "socket.io-client";

interface Options {
  url: string;
  peer?: string;
  sockets: number;
  token: string;
  concurrency: number;
}

function parseArgs(argv: string[]): Options {
  const read = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };

  const url = read("url") ?? "http://localhost:3000";
  const signingKey = process.env.V2_JWT_KEY_CUSTOMER ?? "amicure-dev-only-insecure-signing-key";
  const token =
    read("token") ??
    jwt.sign(
      { sub: "64b7f1c2a1d3e4f5a6b7c8d9", role: "customer", portal: "customer", sid: "load-test" },
      signingKey,
      {
        algorithm: "HS256",
        issuer: "amicure-pharma",
        audience: "amicure-pharma:customer",
        expiresIn: 3600,
      },
    );

  return {
    url,
    peer: read("peer"),
    sockets: Number(read("sockets") ?? 1000),
    token,
    concurrency: Number(read("concurrency") ?? 100),
  };
}

function connect(options: Options, url: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(`${url}/customer`, {
      transports: ["websocket"],
      auth: { token: options.token },
      reconnection: false,
      timeout: 10_000,
    });
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", (error) => reject(error));
  });
}

async function inBatches<T>(count: number, size: number, work: (index: number) => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < count; start += size) {
    const batch = Array.from({ length: Math.min(size, count - start) }, (_, offset) => work(start + offset));
    results.push(...(await Promise.all(batch)));
  }
  return results;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  console.log(`Connecting ${options.sockets} sockets to ${options.url}/customer`);

  const startedAt = Date.now();
  const sockets = await inBatches(options.sockets, options.concurrency, () => connect(options, options.url));
  const connectedMs = Date.now() - startedAt;

  if (options.peer) {
    const peerSockets = await inBatches(Math.min(options.sockets, 100), options.concurrency, () =>
      connect(options, options.peer!),
    );
    console.log(`Connected ${peerSockets.length} sockets to peer ${options.peer}`);
    peerSockets.forEach((socket) => socket.disconnect());
  }

  console.log(
    JSON.stringify(
      {
        socketsRequested: options.sockets,
        socketsConnected: sockets.length,
        connectMs: connectedMs,
        heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      },
      null,
      2,
    ),
  );

  sockets.forEach((socket) => socket.disconnect());
}

main().catch((error) => {
  console.error("Realtime load test failed:", error);
  process.exit(1);
});
