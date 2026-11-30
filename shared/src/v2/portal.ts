import { z } from "zod";

/**
 * Portal and role contract.
 *
 * Consumer↔customer and Delivery Partner↔rider are label mappings, not additional roles.
 * `store_staff` must never inherit `pharmacist` clinical permissions.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const PortalSchema = z.enum(["customer", "pharmacist", "rider", "admin"]);
export type Portal = z.infer<typeof PortalSchema>;

export const V2RoleSchema = z.enum([
  "customer",
  "store_staff",
  "pharmacist",
  "rider",
  "admin",
  "super_admin",
]);
export type V2Role = z.infer<typeof V2RoleSchema>;

/** Roles permitted to obtain a session on each portal. */
export const PORTAL_ROLES: Record<Portal, readonly V2Role[]> = {
  customer: ["customer"],
  pharmacist: ["store_staff", "pharmacist"],
  rider: ["rider"],
  admin: ["admin", "super_admin"],
};

/** One human may hold accounts on several portals; privileges never transfer between them. */
export function portalForRole(role: V2Role): Portal | null {
  for (const portal of PortalSchema.options) {
    if (PORTAL_ROLES[portal].includes(role)) return portal;
  }
  return null;
}

export function isRoleAllowedInPortal(role: V2Role, portal: Portal): boolean {
  return PORTAL_ROLES[portal].includes(role);
}

/** Socket.IO namespace per portal. Tokens are valid only in their own namespace. */
export const SOCKET_NAMESPACE_BY_PORTAL: Record<Portal, string> = {
  customer: "/customer",
  pharmacist: "/pharmacist",
  rider: "/rider",
  admin: "/admin",
};

/** API facade prefix per portal. */
export const API_PREFIX_BY_PORTAL: Record<Portal, string> = {
  customer: "/api/v2/customer",
  pharmacist: "/api/v2/pharmacist",
  rider: "/api/v2/rider",
  admin: "/api/v2/admin",
};

/**
 * Clinical capabilities that must never be granted to `store_staff`.
 * Enforced in the permission check, not only in routing.
 */
export const PHARMACIST_ONLY_CAPABILITIES = [
  "prescription.review",
  "prescription.approve",
  "prescription.reject",
  "ddi.acknowledge",
  "emergency.confirm",
] as const;
export type PharmacistOnlyCapability = (typeof PHARMACIST_ONLY_CAPABILITIES)[number];

export const CAPABILITIES = [
  "order.read.own",
  "order.create",
  "cart.validate",
  "profile.manage.own",
  "address.manage.own",
  "prescription.upload",
  "prescription.review",
  "prescription.approve",
  "prescription.reject",
  "ddi.acknowledge",
  "inventory.read.store",
  "inventory.edit.store",
  "inventory.freshness.store",
  "emergency.confirm",
  "delivery.transition",
  "delivery.cod.collect",
  "store.application.review",
  "zone.flags.configure",
  "audit.read",
  "reconciliation.execute",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const CUSTOMER_CAPABILITIES: readonly Capability[] = [
  "order.read.own",
  "order.create",
  "cart.validate",
  "profile.manage.own",
  "address.manage.own",
  "prescription.upload",
];

const STORE_STAFF_CAPABILITIES: readonly Capability[] = [
  "inventory.read.store",
  "inventory.edit.store",
  "inventory.freshness.store",
];

const PHARMACIST_CAPABILITIES: readonly Capability[] = [
  ...STORE_STAFF_CAPABILITIES,
  "prescription.review",
  "prescription.approve",
  "prescription.reject",
  "ddi.acknowledge",
  "emergency.confirm",
];

const RIDER_CAPABILITIES: readonly Capability[] = ["delivery.transition", "delivery.cod.collect"];

const ADMIN_CAPABILITIES: readonly Capability[] = [
  "store.application.review",
  "audit.read",
  "reconciliation.execute",
];

const SUPER_ADMIN_CAPABILITIES: readonly Capability[] = [
  ...ADMIN_CAPABILITIES,
  "zone.flags.configure",
];

export const ROLE_CAPABILITIES: Record<V2Role, readonly Capability[]> = {
  customer: CUSTOMER_CAPABILITIES,
  store_staff: STORE_STAFF_CAPABILITIES,
  pharmacist: PHARMACIST_CAPABILITIES,
  rider: RIDER_CAPABILITIES,
  admin: ADMIN_CAPABILITIES,
  super_admin: SUPER_ADMIN_CAPABILITIES,
};

export function can(role: V2Role, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}

/**
 * Data-minimization rules the server must apply when shaping DTOs.
 * Listed here so every portal reads the same list.
 */
export const DTO_MINIMIZATION = {
  /** Riders never receive medicine names, prescriptions, DDI or reminder data. */
  riderHiddenFields: ["items[].name", "items[].genericName", "prescription", "ddi", "reminders"],
  /** Pharmacists never receive customer phone or full delivery address. */
  pharmacistHiddenFields: ["customer.phone", "delivery.fullAddress", "delivery.geo"],
  /** Customers receive stock buckets, never exact counts. */
  customerHiddenFields: ["inventory.onHandQty", "inventory.reservedQty"],
} as const;

/** Access-token TTL policy. Public portals 15 minutes; privileged portal shorter. */
export const ACCESS_TOKEN_TTL_SECONDS: Record<Portal, number> = {
  customer: 15 * 60,
  pharmacist: 15 * 60,
  rider: 15 * 60,
  admin: 10 * 60,
};

/** Admin session limits (private ingress only). */
export const ADMIN_SESSION_LIMITS = {
  idleSeconds: 15 * 60,
  absoluteSeconds: 8 * 60 * 60,
} as const;
