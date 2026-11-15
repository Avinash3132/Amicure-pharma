import { Router } from "express";
import { AuthService } from "./service";
import { RequestOtpSchema, VerifyOtpSchema } from "@amicure/shared";

const router = Router();

router.post("/request-otp", async (req, res, next) => {
  try {
    const { phone } = RequestOtpSchema.parse(req.body);
    const result = await AuthService.requestOtp(phone, req.ip ?? "unknown");
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/verify-otp", async (req, res, next) => {
  try {
    const { phone, otp } = VerifyOtpSchema.parse(req.body);
    const { user, accessToken, refreshToken } = await AuthService.verifyOtp(
      phone,
      otp,
    );

    res.cookie("refreshToken", refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/v1/auth",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    res.status(200).json({ user, accessToken });
  } catch (error) {
    next(error);
  }
});

router.post("/refresh", async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken;
    if (typeof token !== "string" || token.length === 0) {
      return res.status(401).json({
        error: {
          code: "REFRESH_TOKEN_REQUIRED",
          message: "A refresh session is required",
        },
      });
    }

    const { accessToken, refreshToken } =
      await AuthService.refreshSession(token);
    res.cookie("refreshToken", refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/v1/auth",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.status(200).json({ accessToken });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", async (req, res, next) => {
  try {
    await AuthService.revokeRefreshToken(req.cookies?.refreshToken);
    res.clearCookie("refreshToken", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/v1/auth",
    });
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
