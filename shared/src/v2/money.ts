/**
 * Money contract: all persisted and transmitted amounts are integer paise.
 *
 * Rationale: floating-point rupees produce rounding drift in totals, refunds and
 * reconciliation. Rupees exist only at the presentation edge.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const PAISE_PER_RUPEE = 100;

/** Largest amount we accept, in paise. Guards against 2^53 drift. */
export const MAX_PAISE = 100_000_000_00; // ₹10,00,00,000

export function assertIntegerPaise(value: number, label = "amount"): void {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`${label} must be an integer number of paise, received ${value}`);
  }
  if (value < 0) {
    throw new TypeError(`${label} must not be negative, received ${value}`);
  }
}

/**
 * Convert a rupee amount to integer paise. Validates the input is finite and the result
 * is a safe integer, so a caller can never silently persist a fractional amount.
 */
export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new TypeError(`rupees must be finite, received ${rupees}`);
  }
  const paise = Math.round(rupees * PAISE_PER_RUPEE);
  if (!Number.isSafeInteger(paise)) {
    throw new TypeError(`rupees amount is out of range: ${rupees}`);
  }
  return paise;
}

export function toRupees(paise: number): number {
  assertIntegerPaise(paise, "paise");
  return paise / PAISE_PER_RUPEE;
}

export function sumPaise(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    assertIntegerPaise(value, "paise");
    total += value;
  }
  return total;
}

/** Multiply a paise unit amount by a quantity, rejecting non-integer quantities. */
export function multiplyPaise(unitPaise: number, quantity: number): number {
  assertIntegerPaise(unitPaise, "unitPaise");
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new TypeError(`quantity must be a positive integer, received ${quantity}`);
  }
  return unitPaise * quantity;
}

/** Render paise for display. Grouping follows the Indian digit convention. */
export function formatPaise(paise: number): string {
  assertIntegerPaise(paise, "paise");
  const rupees = Math.floor(paise / PAISE_PER_RUPEE);
  const remainder = (paise % PAISE_PER_RUPEE).toString().padStart(2, "0");
  return `₹${groupIndian(rupees)}.${remainder}`;
}

function groupIndian(value: number): string {
  const digits = value.toString();
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}`;
}
