import { operatingMode } from "../../v3/foundation/policy";
import { Router } from "express";
import { z } from "zod";
import { PortalError, maskPhone } from "@amicure/shared";
import { PharmacyAccount, PharmacySession, PartnerApplication } from "./models";
import { getStorageProvider } from "../../../providers";
import { mutate } from "../admin/service";
import { audit } from "../admin/auth";
import { readIdempotencyKey } from "../../idempotency/service";
import { objectId } from "./common";
/** Mounted only AFTER private admin authentication; never callable from pharmacist facade. */
export function pharmacyAdminHandoff() {
  const r = Router();
  r.get("/pharmacist-accounts", async (_req, res, next) => {
    try {
      if (
        operatingMode() !== "disabled" &&
        !res.locals.admin?.healthCapabilities?.includes("verify")
      )
        throw new PortalError("FORBIDDEN", "Verification capability required.");
      const rows = await PharmacyAccount.find()
        .sort({ _id: -1 })
        .limit(100)
        .select(
          "name phone storeId role status clinicalApproved pharmacistRegistration version",
        );
      res.json({
        data: rows.map((x) => ({
          id: String(x._id),
          name: x.name,
          phoneMasked: maskPhone(x.phone),
          storeId: String(x.storeId),
          role: x.role,
          status: x.status,
          clinicalApproved: x.clinicalApproved,
          registration: x.pharmacistRegistration,
          version: x.version,
        })),
      });
    } catch (e) {
      next(e);
    }
  });
  r.patch("/pharmacist-accounts/:id/credentials", async (req, res, next) => {
    try {
      if (operatingMode() !== "disabled")
        throw new PortalError(
          "FORBIDDEN",
          "Use the independent V3 verification workflow.",
        );
      if (req.portalIdentity?.role !== "super_admin")
        throw new PortalError(
          "FORBIDDEN",
          "Super admin required for credential governance.",
        );
      const inputResult = z
        .object({
          version: z.number().int().positive(),
          clinicalApproved: z.boolean(),
          evidenceVerified: z.boolean(),
          reason: z.string().trim().min(8).max(300),
        })
        .strict()
        .safeParse(req.body);
      if (!inputResult.success)
        throw new PortalError(
          "VALIDATION_ERROR",
          "Check credential approval fields.",
        );
      const input = inputResult.data;
      if (input.clinicalApproved && !input.evidenceVerified)
        throw new PortalError(
          "VALIDATION_ERROR",
          "Independently verify pharmacist registration evidence.",
        );
      const actor = {
        userId: req.portalIdentity.userId,
        role: req.portalIdentity.role,
        correlationId: String(req.headers["x-request-id"]),
      };
      res.json(
        await mutate(
          actor,
          readIdempotencyKey(req),
          `pharmacist-credential:${req.params.id}`,
          input,
          async (s) => {
            const row = await PharmacyAccount.findOne({
              _id: objectId(req.params.id),
              version: input.version,
              status: "active",
            }).session(s);
            if (!row)
              throw new PortalError(
                "VERSION_CONFLICT",
                "Account changed or is not active.",
              );
            if (input.clinicalApproved && !row.pharmacistRegistration)
              throw new PortalError(
                "VALIDATION_ERROR",
                "Registration details have not been submitted.",
              );
            if (row.credentialGoverned)
              throw new PortalError(
                "FORBIDDEN",
                "Use the credential verification workflow for this account.",
              );
            row.clinicalApproved = input.clinicalApproved;
            row.role = input.clinicalApproved ? "pharmacist" : "store_staff";
            row.version++;
            await row.save({ session: s });
            await PharmacySession.updateMany(
              { accountId: row._id },
              { $set: { revokedAt: new Date() } },
              { session: s },
            );
            await audit(
              actor,
              "admin.pharmacist_credentials_reviewed",
              String(row._id),
              input.reason,
              s,
            );
            return {
              id: String(row._id),
              role: row.role,
              version: row.version,
            };
          },
        ),
      );
    } catch (e) {
      next(e);
    }
  });
  r.post("/partner-applications/:storeId/evidence", async (req, res, next) => {
    try {
      if (
        operatingMode() !== "disabled" &&
        !res.locals.admin?.healthCapabilities?.includes("verify")
      )
        throw new PortalError("FORBIDDEN", "Verification capability required.");
      const app = await PartnerApplication.findOne({
        storeId: objectId(req.params.storeId),
      }).select("+documentKey");
      if (!app?.documentKey)
        throw new PortalError(
          "NOT_FOUND",
          "No verification document was uploaded.",
        );
      await audit(
        {
          userId: req.portalIdentity!.userId,
          role: req.portalIdentity!.role,
          correlationId: String(req.headers["x-request-id"]),
        },
        "admin.partner_evidence_viewed",
        req.params.storeId,
      );
      res.json({
        url: await getStorageProvider().createSignedDownloadUrl({
          key: app.documentKey,
          expiresInSeconds: 300,
        }),
        mimeType: app.documentMime,
        expiresInSeconds: 300,
      });
    } catch (e) {
      next(e);
    }
  });
  return r;
}
