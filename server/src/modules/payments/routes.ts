import { Router, Request, Response } from "express";
import { PaymentService, type PaymentActor } from "./service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 payment routes (Phase 8).
 *
 * These are the endpoints `client/src/pages/{CheckoutPage,PaymentConfirmPage}.tsx` already call.
 * Every Razorpay call behind them goes through the shared `PaymentProvider` registry, so there
 * is exactly one Razorpay integration in the repository.
 *
 * Responses use the client's `{ data }` envelope; errors fall through to the V1
 * `{ error: { code, message, details } }` terminal in `middleware/error-handler.ts`.
 */

const router = Router();

function actor(req: Request): PaymentActor {
  return { userId: req.user!.userId, role: req.user!.role };
}

/** Raw body captured by the `express.json({ verify })` hook in `app.ts`. */
interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

function correlationId(req: Request): string {
  return String(req.headers["x-request-id"] ?? "unknown");
}

/**
 * POST /api/v1/payments/create-order
 * Create (or reuse) the Razorpay order for an online order awaiting payment.
 */
router.post(
  "/create-order",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const result = await PaymentService.createPaymentOrder(req.body?.orderId, actor(req));
      res.status(200).json({ data: result });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * POST /api/v1/payments/verify
 * Verify the Checkout callback signature and, only then, confirm the order as paid.
 */
router.post(
  "/verify",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const status = await PaymentService.verifyPayment(
        {
          orderId: req.body?.orderId,
          razorpayOrderId: req.body?.razorpayOrderId,
          razorpayPaymentId: req.body?.razorpayPaymentId,
          razorpaySignature: req.body?.razorpaySignature,
        },
        actor(req),
      );
      res.status(200).json({ data: status });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * GET /api/v1/payments/order/:orderId/status
 * Polling payload for the payment confirmation screen.
 */
router.get(
  "/order/:orderId/status",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const status = await PaymentService.getPaymentStatus(req.params.orderId, actor(req));
      res.status(200).json({ data: status });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * POST /api/v1/payments/webhook
 * Razorpay delivery endpoint. Unauthenticated by design — the raw-body HMAC is the credential.
 * Always answers 200 for an event that verifies but is not actionable, so Razorpay stops
 * retrying; a signature failure is a 403 and a malformed payload a 400.
 */
router.post("/webhook", async (req: Request, res: Response, next) => {
  try {
    const { outcome, event } = await PaymentService.handleWebhook({
      rawBody: (req as RawBodyRequest).rawBody ?? Buffer.from(""),
      signature: req.header("x-razorpay-signature") ?? undefined,
      body: req.body,
      correlationId: correlationId(req),
    });
    res.status(200).json({ data: { outcome, event } });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/v1/payments/reconcile
 * Read-only comparison of the payment ledger against the order ledger. Manual trigger for the
 * nightly sweep; remediation is a separate admin action.
 */
router.post(
  "/reconcile",
  authenticate,
  requireRoles("admin"),
  async (_req: Request, res: Response, next) => {
    try {
      res.status(200).json({ data: await PaymentService.reconcilePayments() });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
