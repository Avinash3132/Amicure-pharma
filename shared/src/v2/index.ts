/**
 * Amicure Pharma V2 contracts.
 *
 * This barrel is the single import surface for every portal. Names here are canonical
 * once published (Phase 2); later work reads the contract rather than redefining
 * endpoints, collections or payloads.
 *
 * Full narrative contract: docs/v2/SHARED-BACKEND-CONTRACT.md
 * Readiness tracking:      docs/v2/DEPENDENCIES.md
 */

export * from "./base";
export * from "./errors";
export * from "./money";
export * from "./portal";
export * from "./flags";
export * from "./order";
export * from "./prescription";
export * from "./payment";
export * from "./realtime";
export * from "./commerce";
export * from "./reminder";
export * from "./audit";
// Frozen by Consumer Phase 3 (V2-C-03).
export * from "./identity";
export * from "./catalog";
// Frozen by Consumer Phase 4 (V2-C-04).
export * from "./checkout";
// Frozen by Consumer Phase 5 (V2-C-05).
export * from "./tracking";
// Frozen by Consumer Phase 6 (V2-C-06).
export * from "./templates";
export * from "./ddi";
export * from "./admin";

export * from "./pharmacist";
