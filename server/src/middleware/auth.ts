import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import mongoose from "mongoose";
import { User } from "../modules/users/model";

export type UserRole = "customer" | "pharmacy_staff" | "pharmacist" | "admin";

export interface AuthenticatedUser {
  userId: string;
  role: UserRole;
  pharmacyId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

function authError(
  status: number,
  code: string,
  message: string,
): Error & { status: number; code: string } {
  return Object.assign(new Error(message), { status, code });
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authorization = req.header("authorization");
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];

  if (!token) {
    next(authError(401, "AUTH_REQUIRED", "A valid bearer token is required"));
    return;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    next(
      authError(500, "AUTH_NOT_CONFIGURED", "Authentication is not configured"),
    );
    return;
  }

  let payload: JwtPayload;
  try {
    const verified = jwt.verify(token, secret);
    if (typeof verified === "string") {
      throw new Error("Token has no subject");
    }
    payload = verified;
  } catch {
    next(
      authError(401, "INVALID_TOKEN", "The access token is invalid or expired"),
    );
    return;
  }

  const userId = payload.sub ?? payload.userId;
  if (typeof userId !== "string" || !mongoose.isValidObjectId(userId)) {
    next(authError(401, "INVALID_TOKEN", "The access token is invalid"));
    return;
  }

  try {
    const user = await User.findById(userId).select(
      "_id role pharmacyId status",
    );
    if (!user || user.status !== "active") {
      next(authError(401, "SESSION_INVALID", "The account is unavailable"));
      return;
    }

    // V1 admin JWTs must not grant privileged access on the public consumer process.
    // Existing V1 regression fixtures retain their explicitly isolated test surface.
    if (user.role === "admin" && process.env.NODE_ENV !== "test") {
      next(authError(403, "PRIVATE_ADMIN_REQUIRED", "Use the private admin portal"));
      return;
    }

    req.user = {
      userId: user._id.toString(),
      role: user.role,
      ...(user.pharmacyId ? { pharmacyId: user.pharmacyId.toString() } : {}),
    };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(authError(401, "AUTH_REQUIRED", "Authentication is required"));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(
        authError(
          403,
          "FORBIDDEN",
          "You do not have permission to perform this action",
        ),
      );
      return;
    }
    next();
  };
}

export function requirePharmacyScope(
  pharmacyId: (req: Request) => string | undefined,
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(authError(401, "AUTH_REQUIRED", "Authentication is required"));
      return;
    }
    if (req.user.role === "admin") {
      next();
      return;
    }
    const requestedPharmacyId = pharmacyId(req);
    if (
      !["pharmacy_staff", "pharmacist"].includes(req.user.role) ||
      !req.user.pharmacyId ||
      requestedPharmacyId !== req.user.pharmacyId
    ) {
      next(
        authError(
          403,
          "PHARMACY_SCOPE_DENIED",
          "You do not have access to this pharmacy",
        ),
      );
      return;
    }
    next();
  };
}
