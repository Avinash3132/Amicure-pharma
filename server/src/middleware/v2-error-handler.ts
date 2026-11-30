import type { NextFunction, Request, Response } from "express";
import { toErrorBody } from "@amicure/shared";
import { logger } from "../utils/logger";

/**
 * Error terminal for `/api/v2`.
 *
 * Mounted inside the V2 router so the frozen V1 error shape is untouched. Every V2 failure is
 * rendered through the shared `toErrorBody`, which guarantees the
 * `{ error: { code, message, details, requestId? } }` contract and never leaks an internal
 * message for unexpected failures.
 */
export function v2ErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = (req.headers["x-request-id"] as string | undefined) ?? undefined;
  const body = toErrorBody(err, requestId);

  if (res.headersSent) {
    logger.error({ err, requestId, url: req.originalUrl }, "V2 error after response started");
    return;
  }

  if (body.error.code === "INTERNAL_ERROR") {
    logger.error(
      { err, requestId, method: req.method, url: req.originalUrl },
      "Unhandled V2 error",
    );
  }

  const status = (err as { status?: unknown })?.status;
  const resolvedStatus =
    typeof status === "number" && status >= 400 && status <= 599
      ? status
      : body.error.code === "INTERNAL_ERROR"
        ? 500
        : 400;

  res.status(resolvedStatus).json(body);
}
