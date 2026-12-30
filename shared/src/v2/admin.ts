import { z } from "zod";

export const AdminReasonSchema = z.string().trim().min(8).max(300);
export const AdminLoginSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((s) => s.toLowerCase()),
    password: z.string().min(1).max(256),
    code: z.string().min(6).max(64),
  })
  .strict();
export const AdminInviteSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((s) => s.toLowerCase()),
    name: z.string().trim().min(2).max(80),
    role: z.enum(["admin", "super_admin"]),
  })
  .strict();
export const AdminMedicineSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    genericName: z.string().trim().max(150).default(""),
    composition: z.array(z.string().trim().min(1).max(100)).max(15).default([]),
    manufacturer: z.string().trim().max(150).default(""),
    packSize: z.string().trim().max(80).default(""),
    mrpPaise: z.number().int().min(0).max(100_000_000),
    rxRequired: z.boolean(),
    ddiCovered: z.boolean(),
    status: z.enum(["active", "retired"]).default("active"),
    provenance: z.string().trim().min(5).max(300),
    isTestData: z.literal(false).default(false),
  })
  .strict();
export type AdminMedicineInput = z.infer<typeof AdminMedicineSchema>;
export interface AdminIdentity {
  healthCapabilities?: import("../healthcare-v3").HealthCapability[];
  id: string;
  email: string;
  name: string;
  role: "admin" | "super_admin";
  status: string;
  version: number;
}
export interface AdminPage<T> {
  data: T[];
  meta: { nextCursor: string | null; hasMore: boolean; total: number };
}
export interface AdminCapabilityStatus {
  id: string;
  label: string;
  available: boolean;
  reason: string;
}
export interface AdminOverview {
  counts: {
    orders: number;
    activeOrders: number;
    delivered: number;
    pendingStores: number;
    refundDue: number;
    reviewRequests: number;
  };
  finance: { capturedPaise: number; refundedPaise: number; netPaise: number };
  series: { day: string; orders: number }[];
  capabilities: AdminCapabilityStatus[];
  generatedAt: string;
}
export const ADMIN_CONTRACT_VERSION = "v2-admin-1";
