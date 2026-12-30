import type { Request, Response, RequestHandler } from "express";
import { z } from "zod";
import { PortalError } from "@amicure/shared";
export const route =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };
export function checked<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new PortalError("VALIDATION_ERROR", "Check the submitted fields.");
  return result.data;
}
