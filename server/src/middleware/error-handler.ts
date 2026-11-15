import { Request, Response, NextFunction } from "express";
import { logger } from "../utils/logger";

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  const status = err.status || 500;
  const message = err.message || "Internal Server Error";
  const code = err.code || "INTERNAL_ERROR";
  const details = err.details || {};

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
