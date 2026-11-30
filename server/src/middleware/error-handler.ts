import { Request, Response, NextFunction } from "express";
import { logger } from "../utils/logger";

/**
 * A raw Zod validation failure from a `.parse()` call in a V1 route is a client fault, not a
 * server fault. Detected structurally so the terminal does not need to import zod.
 */
function zodIssues(err: unknown): unknown[] | null {
  if (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "ZodError" &&
    Array.isArray((err as { issues?: unknown }).issues)
  ) {
    return (err as { issues: unknown[] }).issues;
  }
  return null;
}

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  const invalid = zodIssues(err);
  const status = invalid ? 400 : err.status || 500;
  const message = invalid
    ? "The request is not valid."
    : err.message || "Internal Server Error";
  const code = invalid ? "VALIDATION_ERROR" : err.code || "INTERNAL_ERROR";
  const details = invalid ?? err.details ?? {};

  if (status >= 500) {
    logger.error({
      err,
      requestId: req.headers["x-request-id"],
      method: req.method,
      url: req.url,
    });
  }

  res.status(status).json({
    error: {
      code,
      message,
      details,
    },
  });
}
