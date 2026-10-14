/**
 * Numbers and money, written the same way on every screen whatever the browser's language: 9,999,999 and ₦1,500 (en-NG grouping).
 * Short forms for the header live in Hud.tsx (75.9k).
 */
const int = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });

export function fmtInt(n: number | null | undefined): string {
  return int.format(Math.round(n ?? 0));
}

/** Naira without kobo when whole (₦1,500), with two decimals otherwise (₦1,500.50); other currencies keep their code. */
export function fmtMoney(amount: number | string | null | undefined, currency: string | null | undefined = "NGN"): string {
  const n = Number(amount ?? 0);
  const whole = Number.isInteger(n);
  const digits = new Intl.NumberFormat("en-NG", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(n);
  return !currency || currency.toUpperCase() === "NGN" ? `₦${digits}` : `${currency.toUpperCase()} ${digits}`;
}
