import { describe, it, expect } from "vitest";
import { cn, formatPrice, formatPhone, maskPhone, getErrorMessage } from "./utils";
import { getRoleDashboard } from "../components/RoleGuard";

describe("Client Utils", () => {
  describe("cn", () => {
    it("merges class names correctly", () => {
      expect(cn("px-2", "py-1")).toBe("px-2 py-1");
      expect(cn("px-2", false && "hidden", "px-4")).toBe("px-4");
    });
  });

  describe("formatPrice", () => {
    it("formats Indian rupee amounts", () => {
      const formatted = formatPrice(150);
      expect(formatted).toContain("150");
      expect(formatted).toMatch(/₹|Rs/);
    });
  });

  describe("formatPhone", () => {
    it("formats 10 digit Indian number", () => {
      expect(formatPhone("9876543210")).toBe("+91 98765 43210");
      expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    });
  });

  describe("maskPhone", () => {
    it("masks middle digits for privacy", () => {
      expect(maskPhone("9876543210")).toBe("+91 98765 ****10");
    });
  });

  describe("getErrorMessage", () => {
    it("extracts message from Error object", () => {
      expect(getErrorMessage(new Error("Test failure"))).toBe("Test failure");
    });

    it("returns string errors directly", () => {
      expect(getErrorMessage("Direct error")).toBe("Direct error");
    });

    it("returns default fallback for unknown errors", () => {
      expect(getErrorMessage(null)).toBe("An unexpected error occurred");
    });
  });

  describe("getRoleDashboard", () => {
    it("returns correct dashboard route for each role", () => {
      expect(getRoleDashboard("customer")).toBe("/");
      expect(getRoleDashboard("pharmacy_staff")).toBe("/console/orders");
      expect(getRoleDashboard("pharmacist")).toBe("/console/prescriptions");
      expect(getRoleDashboard("admin")).toBe("/admin");
    });
  });
});
