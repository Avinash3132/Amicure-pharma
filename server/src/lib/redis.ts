import Redis from "ioredis";

let client: Redis | undefined;

function getClient(): Redis {
  client ??= new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
    lazyConnect: true,
    connectTimeout: 2000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  return client;
}

const RATE_LIMIT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
return {count, redis.call("PTTL", KEYS[1])}
`;

const inMemoryLimits = new Map<string, { count: number; expiresAt: number }>();

export async function consumeRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  try {
    const result = (await getClient().eval(
      RATE_LIMIT_SCRIPT,
      1,
      `rate-limit:${key}`,
      String(windowSeconds * 1000),
    )) as [number, number];
    const [count, ttlMs] = result;

    if (count > limit) {
      throw Object.assign(
        new Error("Too many requests. Please try again later."),
        {
          status: 429,
          code: "RATE_LIMITED",
          details: { retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) },
        },
      );
    }
  } catch (error: any) {
    if (error?.code === "RATE_LIMITED" || error?.status === 429) {
      throw error;
    }

    // In-memory fallback if Redis is unavailable
    const now = Date.now();
    const memKey = `rate-limit:${key}`;
    const record = inMemoryLimits.get(memKey);

    if (!record || now > record.expiresAt) {
      inMemoryLimits.set(memKey, { count: 1, expiresAt: now + windowSeconds * 1000 });
      return;
    }

    record.count += 1;
    if (record.count > limit) {
      const ttlMs = record.expiresAt - now;
      throw Object.assign(
        new Error("Too many requests. Please try again later."),
        {
          status: 429,
          code: "RATE_LIMITED",
          details: { retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) },
        },
      );
    }
  }
}

export async function checkRedisReady(): Promise<boolean> {
  try {
    return (await getClient().ping()) === "PONG";
  } catch {
    return false;
  }
}
