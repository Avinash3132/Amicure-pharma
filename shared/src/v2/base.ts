import { z } from "zod";

/**
 * Primitive schemas shared by every V2 contract module.
 *
 * Kept in its own module so `v2/*` never has to import from the package root, which
 * would create a circular dependency with `src/index.ts`.
 */

export const MongoIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid ObjectId");

/** UTC ISO-8601 timestamp. Storage is UTC; Asia/Kolkata is a display concern only. */
export const UtcTimestampSchema = z.string().datetime();

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});

export const PaginatedSchema = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    data: z.array(item),
    meta: z.object({
      nextCursor: z.string().nullable(),
      hasMore: z.boolean(),
      total: z.number().int().nonnegative(),
    }),
  });
