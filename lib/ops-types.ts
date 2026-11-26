// lib/ops-types.ts
// Types shared by the server (lib/ops.ts) and the browser (cards and panel).
// Kept in its own file because lib/ops.ts is server-only and must never be
// bundled into browser code.

export type StepView = {
  action: string;
  label: string;
  status: string; // pending | processing | done | failed
  attempts: number;
  error: string | null;
};

/** ok = everything delivered, problem = a step failed, pending = still running */
export type OrderState = "ok" | "problem" | "pending";

export type OrderView = {
  id: string;
  ref: string; // short reference such as 3FA9B2C1
  product: string;
  productId: string;
  buyer: string;
  quantity: number;
  amountLabel: string;
  completedAt: string | null;
  state: OrderState;
  steps: StepView[];
};

export type AttentionItem = {
  kind: "delivery_failed" | "delivery_stuck" | "payment_failed" | "missing_link" | "warning" | "installment_overdue" | "shop_order_waiting";
  message: string;
  orderRef?: string;
  /** true when "retry" can help */
  retryable?: boolean;
  /** set for overdue installments: the plan reference, and whether a reminder can be sent */
  planRef?: string;
  remindable?: boolean;
};

// ---------- payment plans (deposits and installments) ----------
export type PlanInstallmentView = {
  seq: number;
  label: string;
  amountLabel: string;
  dueAt: string;
  status: "paid" | "pending" | "canceled";
  overdue: boolean;
};

export type PlanView = {
  id: string;
  ref: string; // short reference such as 9C41D0AA
  product: string;
  productId: string;
  buyer: string;
  totalLabel: string;
  paidLabel: string;
  remainingLabel: string;
  remainingCents: number;
  paidCount: number;
  count: number;
  /** overdue = at least one part is past its due date and unpaid */
  status: "active" | "overdue" | "completed" | "canceled";
  nextDue: { label: string; amountLabel: string; dueAt: string; overdue: boolean } | null;
  installments: PlanInstallmentView[];
  deliverAfter: "first" | "final";
};
