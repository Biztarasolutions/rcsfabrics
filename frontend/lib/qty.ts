/**
 * How a fabric is sold:
 *  - METRE (default): any length from the minimum, in 0.5 m steps
 *  - FIXED: ready-cut pieces of a fixed length (e.g. 2.5 m); customers choose how many pieces
 * Cart and orders always store METRES (pieces × piece length), so prices, stock and bills stay the same.
 */
export type SellRules = { fixed: boolean; step: number; min: number; pieceLength: number };

export function sellRules(p: any): SellRules {
  const len = Number(p?.fixedLength || 0);
  if (p?.sellMode === 'FIXED' && len > 0) return { fixed: true, step: len, min: len, pieceLength: len };
  const min = Number(p?.minOrderQty || 0) || 0.5;
  return { fixed: false, step: 0.5, min, pieceLength: 0 };
}

/** Snap a length to the product's steps (pieces, or 0.5 m) — never below the minimum */
export function snapQty(p: any, metres: number): number {
  const r = sellRules(p);
  if (r.fixed) return Math.max(1, Math.ceil(metres / r.step - 1e-9)) * r.step;
  return Math.max(r.min, Math.round(metres * 2) / 2);
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** "2 pieces (5 m)" or "2.5 m" */
export function qtyLabel(p: any, metres: number): string {
  const r = sellRules(p);
  if (!r.fixed) return `${fmt(metres)} m`;
  const pieces = Math.round(metres / r.step);
  return `${pieces} ${pieces === 1 ? 'piece' : 'pieces'} (${fmt(metres)} m)`;
}
