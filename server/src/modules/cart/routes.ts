import { Router, type Request, type Response } from "express";
import { cartService } from "./service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 cart routes (Phase 5 / V1-401).
 *
 * `POST /api/v1/cart/validate` is the endpoint `client/src/store/cart.store.ts`
 * (`validateWithServer`) calls before checkout and whenever the cart or pharmacy changes. It uses
 * the client's `{ data }` envelope; errors fall through to the V1 terminal in
 * `middleware/error-handler.ts`.
 */

const router = Router();

router.post(
  "/validate",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const result = await cartService.validate({
        pharmacyId: req.body?.pharmacyId,
        items: Array.isArray(req.body?.items) ? req.body.items : [],
      });
      res.status(200).json({ data: result });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
