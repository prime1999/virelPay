// lib/plan-math.ts
//
// Turns what a seller says ("a 50% deposit, balance in 30 days", "3 monthly
// payments") into exact amounts in cents that add up to the price. Pure maths,
// no database, so both the AI tools and any screen can use it.
//
// Rules (each part must be at least $1.00, and the parts must add up exactly):
//   deposit       the deposit is a percentage or a dollar amount; the balance is the rest
//   installments  2 to 12 equal payments, with any leftover cent on the first one,
//                 or a custom first payment with the rest split evenly
import { toCents, type PaymentPlan, type PlanPart } from "@/lib/products";

export type PlanInput = {
  kind: "deposit" | "installments";
  // deposit
  depositPercent?: number; // 1 to 99
  depositUsd?: number;
  balanceDueInDays?: number; // days after the deposit
  balanceDueDate?: string; // YYYY-MM-DD (fixed date instead of days)
  // installments
  installments?: number; // 2 to 12
  firstPaymentUsd?: number;
  intervalDays?: number; // days between payments, 7 to 90
  // both
  deliverAfter?: "first" | "final";
};

const MIN_PART = 100; // $1.00

type Result = { ok: true; plan: PaymentPlan } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });

export function buildPlan(totalCents: number, o: PlanInput): Result {
  const deliverAfter = o.deliverAfter ?? "final";

  // ---------- deposit + balance ----------
  if (o.kind === "deposit") {
    const deposit =
      o.depositUsd !== undefined
        ? toCents(o.depositUsd)
        : Math.round((totalCents * (o.depositPercent ?? 50)) / 100);

    if (deposit < MIN_PART) return fail("The deposit must be at least $1.00.");
    if (totalCents - deposit < MIN_PART) return fail("The balance after the deposit must be at least $1.00. Use a smaller deposit.");

    const balance: PlanPart = { label: "Balance", cents: totalCents - deposit };
    if (o.balanceDueDate) {
      const due = new Date(`${o.balanceDueDate}T12:00:00Z`);
      if (Number.isNaN(due.getTime()) || due.getTime() <= Date.now()) {
        return fail("The balance due date must be a real date in the future.");
      }
      balance.dueAt = due.toISOString();
    } else {
      const days = o.balanceDueInDays ?? 30;
      if (days < 1 || days > 365) return fail("The balance must be due between 1 and 365 days after the deposit.");
      balance.dueInDays = days;
    }

    return { ok: true, plan: { kind: "deposit", deliverAfter, parts: [{ label: "Deposit", cents: deposit, dueInDays: 0 }, balance] } };
  }

  // ---------- installments ----------
  const n = o.installments ?? 0;
  if (!Number.isInteger(n) || n < 2 || n > 12) return fail("Use between 2 and 12 payments.");
  const interval = o.intervalDays ?? 30;
  if (interval < 7 || interval > 90) return fail("Payments must be 7 to 90 days apart.");

  const amounts: number[] = [];
  if (o.firstPaymentUsd !== undefined) {
    // A custom first payment; the rest is split evenly (leftover cents go to the last payment).
    const first = toCents(o.firstPaymentUsd);
    const rest = totalCents - first;
    const base = Math.floor(rest / (n - 1));
    amounts.push(first, ...Array.from({ length: n - 1 }, () => base));
    amounts[n - 1] += rest - base * (n - 1);
  } else {
    // Equal payments; leftover cents go to the first payment.
    const base = Math.floor(totalCents / n);
    amounts.push(...Array.from({ length: n }, () => base));
    amounts[0] += totalCents - base * n;
  }

  if (amounts.some((a) => a < MIN_PART)) return fail("Each payment must be at least $1.00. Use fewer payments or a smaller first payment.");
  if (amounts.reduce((sum, a) => sum + a, 0) !== totalCents) return fail("The payments don't add up to the price.");

  const parts: PlanPart[] = amounts.map((cents, i) => ({ label: `Payment ${i + 1} of ${n}`, cents, dueInDays: i * interval }));
  return { ok: true, plan: { kind: "installments", deliverAfter, parts } };
}
