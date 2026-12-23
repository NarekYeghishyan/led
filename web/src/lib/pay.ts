/** An order with a product dearer than this can't be paid in cash (owner's rule; same constant in backend/src/orders.ts). */
export const CASH_MAX = 300_000;
export const cashOk = (prices: number[]) => prices.every((p) => p <= CASH_MAX);
