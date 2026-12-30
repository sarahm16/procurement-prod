// services/nteRequests.js
//
// NTE increase requests on a work order (WorkOrderNteRequests). Shared by the
// ops routes (routes/workOrderNteRoutes.js) and the vendor portal
// (routes/portal/workOrderNte.js).
//
// Every amount is an INCREASE: "$50 more", never "the new total is $350".
//
// Two ways a request starts:
//   source "vendor"  the vendor asks for more in the portal       → pending
//   source "ops"     our team asks the client for more (no vendor) → with_client
//
// Status:
//   pending      waiting on our team (approve, deny, or send to the client)
//   with_client  sent to the client; waiting on their answer
//   approved     the increase is on the work order (a service line was added)
//   denied       not happening (deny_reason says why)
//
// The client's answer is recorded by our team for now; the client portal will
// record it itself later. If the client says no to a vendor's request, it goes
// back to pending so we decide whether to approve it anyway or deny it.
//
// Approving adds one WorkOrderServices line, "NTE increase #12", with the
// vendor increase as its vendor price and (if the client agreed to pay more)
// the client increase as its client price. Totals, the vendor's pay and the
// QuickBooks documents all follow from the lines, as they already do.

export const WORK_ORDER = 4;
export const OPEN_STATUSES = ["pending", "with_client"];
export const MAX_AMOUNT = 1_000_000;
export const MAX_REASON = 2000;

export class NteError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export const num = (v) => (v == null || v === "" ? null : Number(v));
export const money = (n) =>
  n == null ? "" : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** A positive amount with at most 2 decimals, or a NteError. */
export function amountOf(raw, field, label = "the amount") {
  const s = String(raw ?? "").replace(/[$,\s]/g, "");
  const n = Number(s);
  if (!s || !Number.isFinite(n) || n <= 0) throw new NteError(400, `Enter ${label}, more than $0`, field);
  if (n > MAX_AMOUNT) throw new NteError(400, `That's more than ${money(MAX_AMOUNT)}. Check ${label}.`, field);
  return Math.round(n * 100) / 100;
}

export function textOf(raw, field, label, { required = true, max = MAX_REASON } = {}) {
  const s = String(raw ?? "").trim();
  if (required && !s) throw new NteError(400, `Add ${label}`, field);
  if (s.length > max) throw new NteError(400, `Keep ${label} under ${max} characters`, field);
  return s || null;
}

/** Client increase that keeps a margin: vendor / (1 − margin). */
export const clientAmountFor = (vendorAmount, marginPercent) =>
  Math.round((vendorAmount / (1 - marginPercent / 100)) * 100) / 100;

/** Margin (%) between a vendor and a client amount, or null. */
export const marginOf = (vendorAmount, clientAmount) =>
  vendorAmount != null && clientAmount ? Math.round(((clientAmount - vendorAmount) / clientAmount) * 1000) / 10 : null;

/**
 * The trade a new "NTE increase" line goes under: the one asked for, else the
 * work order's first service, else (program work orders) the program's first
 * rate item's trade.
 */
export async function tradeFor(tx, workOrderId, requested) {
  if (requested) return Number(requested);
  const first = await tx.workOrderServices.findFirst({ where: { work_order_id: workOrderId }, orderBy: { id: "asc" }, select: { trade_id: true } });
  if (first?.trade_id) return first.trade_id;
  const pwo = await tx.programWorkOrders.findUnique({ where: { work_order_id: workOrderId }, select: { program_id: true } });
  if (pwo) {
    // RateItems.trade_id is required, so no null filter (Prisma rejects one).
    const item = await tx.rateItems.findFirst({ where: { program_id: pwo.program_id }, orderBy: [{ sort_order: "asc" }, { id: "asc" }], select: { trade_id: true } });
    if (item?.trade_id) return item.trade_id;
  }
  return null;
}

/** Add the approved increase to the work order as its own service line. */
export async function addIncreaseLine(tx, req, { vendorAmount, clientAmount, tradeId }) {
  if (!tradeId) throw new NteError(400, "Pick which service this increase is for", "trade_id");
  const line = await tx.workOrderServices.create({
    data: {
      work_order_id: req.work_order_id,
      trade_id: tradeId,
      vendor_price: vendorAmount ?? null,
      client_price: clientAmount ?? null,
      description: `NTE increase #${req.id}`,
      is_upsell: false,
    },
  });
  return line.id;
}

/** Names for the employee / vendor user ids on a set of requests. */
export async function namesFor(prisma, rows) {
  const ids = (keys) => [...new Set(rows.flatMap((r) => keys.map((k) => r[k])).filter(Boolean))];
  const empIds = ids(["requested_by", "sent_to_client_by", "decided_by", "client_response_recorded_by"]);
  const vuIds = ids(["requested_by_vendor_user_id"]);
  const cuIds = ids(["client_responded_by_client_user_id"]);
  const [emps, vus, cus] = await Promise.all([
    empIds.length ? prisma.employees.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [],
    vuIds.length ? prisma.vendorUsers.findMany({ where: { id: { in: vuIds } }, select: { id: true, name: true, email: true } }) : [],
    cuIds.length ? prisma.clientUsers.findMany({ where: { id: { in: cuIds } }, select: { id: true, name: true } }) : [],
  ]);
  return {
    employee: (id) => emps.find((e) => e.id === id)?.name ?? null,
    vendorUser: (id) => vus.find((v) => v.id === id) ?? null,
    clientUser: (id) => cus.find((c) => c.id === id)?.name ?? null,
  };
}

const fileView = (a) => ({ id: a.id, file_name: a.file_name, url: a.blob_url, audience: a.audience, created_at: a.created_at });

/** A request as our team sees it. */
export function opsView(r, names) {
  const vendorAmount = num(r.vendor_amount);
  const clientAmount = num(r.client_amount);
  return {
    id: r.id,
    source: r.source,
    status: r.status,
    vendor_amount: vendorAmount,
    reason: r.reason,
    requested_by: r.requested_by_vendor_user_id
      ? { name: names.vendorUser(r.requested_by_vendor_user_id)?.name ?? "The vendor", by_vendor: true }
      : { name: names.employee(r.requested_by), by_vendor: false },
    created_at: r.created_at,
    client: r.sent_to_client_at
      ? {
          amount: clientAmount,
          margin: marginOf(vendorAmount, clientAmount),
          reason: r.client_reason,
          sent_at: r.sent_to_client_at,
          sent_by: names.employee(r.sent_to_client_by),
          response: r.client_response,
          responded_at: r.client_responded_at,
          deny_reason: r.client_deny_reason,
          recorded_by: names.employee(r.client_response_recorded_by),
          // Set when the client answered in the client portal themselves.
          answered_by_client: r.client_responded_by_client_user_id ? names.clientUser(r.client_responded_by_client_user_id) ?? "The client" : null,
        }
      : null,
    approved_vendor_amount: num(r.approved_vendor_amount),
    decided_at: r.decided_at,
    decided_by: names.employee(r.decided_by),
    deny_reason: r.deny_reason,
    service_line_id: r.service_line_id,
    attachments: (r.Attachments ?? []).map(fileView),
  };
}

/**
 * A request as the vendor sees it: their amount and our answer only. Never
 * the client amount, margin or what we told the client.
 */
export function vendorView(r) {
  const status = OPEN_STATUSES.includes(r.status) ? "waiting" : r.status;
  return {
    id: r.id,
    amount: num(r.vendor_amount),
    approved_amount: r.status === "approved" ? num(r.approved_vendor_amount) : null,
    reason: r.reason,
    status, // waiting | approved | denied
    deny_reason: r.status === "denied" ? r.deny_reason : null,
    created_at: r.created_at,
    decided_at: r.decided_at,
    attachments: (r.Attachments ?? []).filter((a) => a.audience === "vendor").length,
  };
}
